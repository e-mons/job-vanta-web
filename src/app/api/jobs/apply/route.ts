import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { inngest } from "@/inngest/client";
import {
  detectPlatform,
  getPlatformAutomationCapability,
  validateSafeExternalJobUrl,
  ApplyJobRequestSchema,
  IN_FLIGHT_APPLICATION_STATUSES,
  MAX_CONCURRENT_INFLIGHT_PER_USER,
} from "@/services/automation/applyHelpers";
import {
  PLAN_PRICING_MONTHLY_USD,
  resolvePlanTier,
} from "@/config/planCatalog";
import {
  assertAIEnabled,
  getCachedSystemQuotas,
  isAIKillSwitchError,
} from "@/utils/systemGuard";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { notifyApplicationStatus } from "@/utils/applicationNotifications";

const applyRateLimiter = createUserRateLimiter(20, 15 * 60 * 1000);

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized. Please log in to apply." },
        { status: 401 }
      );
    }

    const rateCheck = applyRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: "Too many application requests. Please wait a few minutes and try again.",
          code: "RATE_LIMIT_EXCEEDED",
        },
        {
          status: 429,
          headers: { "Retry-After": String(rateCheck.retryAfterSec) },
        }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = ApplyJobRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid application payload.",
          code: "INVALID_PAYLOAD",
        },
        { status: 400 }
      );
    }

    const { jobId, resumeId, applicationType, jobMetadata } = parsed.data;
    const rawApplyUrl = jobMetadata.applyLink || jobMetadata.job_url || "";
    const urlCheck = validateSafeExternalJobUrl(rawApplyUrl);
    if (!urlCheck.valid) {
      return NextResponse.json(
        { error: urlCheck.error || "No valid job URL provided.", code: "INVALID_JOB_URL" },
        { status: 400 }
      );
    }

    const applyUrl = urlCheck.normalizedUrl;
    const platform = detectPlatform(applyUrl);

    // Fetch existing application record (safely picking latest row even if historical duplicates exist)
    const { data: existingRows } = await supabase
      .from("job_applications")
      .select("id, status, resume_id, resume_snapshot, filled_fields")
      .eq("user_id", user.id)
      .eq("metadata->>applyLink", applyUrl)
      .order("created_at", { ascending: false })
      .limit(1);

    const existingApp = existingRows?.[0] || null;

    // Fetch and verify owned resume if resumeId provided; otherwise preserve existing snapshot on retry
    let resolvedResumeId: string | null = resumeId || existingApp?.resume_id || null;
    let resumeSnapshot: any = existingApp?.resume_snapshot || null;

    if (resumeId) {
      const { data: resume, error: resumeErr } = await supabase
        .from("resumes")
        .select("id, content")
        .eq("id", resumeId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (resumeErr || !resume) {
        return NextResponse.json(
          { error: "Selected resume not found or access denied.", code: "RESUME_NOT_FOUND" },
          { status: 404 }
        );
      }
      resolvedResumeId = resume.id;
      resumeSnapshot = resume.content || null;
    }

    // 1. MANUAL APPLICATION FLOW (Always Free)
    if (applicationType === "manual") {
      const nowIso = new Date().toISOString();
      let applicationId = existingApp?.id;

      if (existingApp) {
        const { error: updateErr } = await supabase
          .from("job_applications")
          .update({
            status: "submitted",
            application_type: "manual",
            resume_id: resolvedResumeId,
            resume_snapshot: resumeSnapshot,
            submitted_at: nowIso,
            confirmation_text: "Tracked manual application on employer site.",
            error_message: null,
            updated_at: nowIso,
          })
          .eq("id", existingApp.id)
          .eq("user_id", user.id);

        if (updateErr) {
          console.error("[JobApply] Error updating manual application:", updateErr.message);
          return NextResponse.json({ error: updateErr.message }, { status: 500 });
        }
      } else {
        const { data: application, error: appError } = await supabase
          .from("job_applications")
          .insert({
            user_id: user.id,
            resume_id: resolvedResumeId,
            status: "submitted",
            application_type: "manual",
            metadata: {
              ...jobMetadata,
              platform,
              applyLink: applyUrl,
            },
            resume_snapshot: resumeSnapshot,
            submitted_at: nowIso,
            confirmation_text: "Tracked manual application on employer site.",
          })
          .select("id")
          .single();

        if (appError) {
          console.error("[JobApply] Error creating manual application:", appError.message);
          return NextResponse.json({ error: appError.message }, { status: 500 });
        }
        applicationId = application.id;
      }

      if (jobId) {
        await supabase
          .from("jobs")
          .update({ applied_status: "submitted" })
          .eq("id", jobId)
          .eq("user_id", user.id);
      }

      if (applicationId) {
        await notifyApplicationStatus(supabase, {
          userId: user.id,
          applicationId,
          status: "submitted",
          roleTitle: jobMetadata.title,
          companyName: jobMetadata.company,
          location: jobMetadata.location,
          applicationType: "manual",
          confirmationText: "Tracked manual application on employer site.",
          applyUrl,
          recipientEmail: user.email,
          recipientName:
            (user.user_metadata as any)?.full_name ||
            (user.user_metadata as any)?.name ||
            null,
          sendPush: false,
        });
      }

      return NextResponse.json({
        success: true,
        applicationId,
        status: "submitted",
        redirectUrl: applyUrl,
      });
    }

    // 2. AUTOMATED AI AGENT APPLICATION FLOW
    await assertAIEnabled();

    // Honest platform capability gate: do NOT launch doomed unauthenticated sessions on login-walled portals
    const capability = getPlatformAutomationCapability(applyUrl);
    if (!capability.canAutoApply) {
      return NextResponse.json(
        {
          error: capability.reason,
          code: "PLATFORM_LOGIN_REQUIRED",
          platform: capability.platform,
          redirectUrl: applyUrl,
        },
        { status: 422 }
      );
    }

    if (!resolvedResumeId || !resumeSnapshot) {
      return NextResponse.json(
        {
          error: "Please select a valid resume before launching 1-Tap AI Auto-Apply.",
          code: "RESUME_REQUIRED",
        },
        { status: 400 }
      );
    }

    // Idempotency: already submitted or actively running
    if (existingApp?.status === "submitted") {
      return NextResponse.json({
        success: true,
        applicationId: existingApp.id,
        status: "submitted",
        message: "You have already submitted an application for this job.",
      });
    }

    if (
      existingApp &&
      (existingApp.status === "checking" ||
        existingApp.status === "queued" ||
        existingApp.status === "applying")
    ) {
      return NextResponse.json({
        success: true,
        applicationId: existingApp.id,
        status: existingApp.status,
        platform,
        message: "An automated application is already in progress for this job.",
      });
    }

    const [
      { data: subData },
      { count: userResumeCount },
      { data: usageRows },
      { count: inFlightCount },
      quotas,
    ] = await Promise.all([
      supabase
        .from("subscriptions")
        .select("status, plan_id, daily_ai_applies_count, daily_usage_date")
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase
        .from("resumes")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id),
      supabase
        .from("user_daily_usage")
        .select("usage_date, ai_applies_count")
        .eq("user_id", user.id),
      supabase
        .from("job_applications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("application_type", "automated")
        .in("status", [...IN_FLIGHT_APPLICATION_STATUSES]),
      getCachedSystemQuotas(),
    ]);

    const tier = resolvePlanTier(subData?.plan_id, subData?.status);
    const activeInFlight = inFlightCount || 0;

    if (activeInFlight >= MAX_CONCURRENT_INFLIGHT_PER_USER) {
      return NextResponse.json(
        {
          error: `You already have ${activeInFlight} automated applications in progress. Please let one finish or resolve any pending questions first.`,
          code: "CONCURRENCY_LIMIT_REACHED",
        },
        { status: 429 }
      );
    }

    // Check 1: Resume limits
    const totalResumes = userResumeCount || 0;
    if (tier === "free" && totalResumes > quotas.free_max_resumes) {
      return NextResponse.json(
        {
          error: `You have exceeded the ${quotas.free_max_resumes} resume limit on the Starter plan. Please upgrade to Job Hunter Pro ($${PLAN_PRICING_MONTHLY_USD.pro}/mo) to continue with AI applies.`,
          code: "RESUME_LIMIT_EXCEEDED",
          requiredTier: "pro",
        },
        { status: 403 }
      );
    }
    if (tier === "pro" && totalResumes > quotas.pro_max_resumes) {
      return NextResponse.json(
        {
          error: `You have exceeded the ${quotas.pro_max_resumes} resume limit on the Pro plan. Please upgrade to Career Accelerator ($${PLAN_PRICING_MONTHLY_USD.unlimited}/mo) to continue with AI applies.`,
          code: "RESUME_LIMIT_EXCEEDED",
          requiredTier: "unlimited",
        },
        { status: 403 }
      );
    }

    // Check 2: AI Apply quota (accounting for active in-flight runs to prevent concurrent bypass)
    const freeMaxApplies = quotas.free_daily_ai_applies;
    const proMaxApplies = quotas.pro_daily_ai_applies;
    const unlimitedMaxApplies = quotas.unlimited_daily_ai_applies;

    const today = new Date().toISOString().split("T")[0];
    const usageDateStr = subData?.daily_usage_date
      ? String(subData.daily_usage_date).split("T")[0]
      : null;
    const subTodayCount =
      usageDateStr === today && typeof subData?.daily_ai_applies_count === "number"
        ? subData.daily_ai_applies_count
        : 0;

    const allUsageRows = usageRows || [];
    const todayRowCount =
      allUsageRows.find((r) => String(r.usage_date).split("T")[0] === today)
        ?.ai_applies_count || 0;
    const appliesUsedToday = Math.max(subTodayCount, todayRowCount);
    const lifetimeTrialAppliesUsed = Math.max(
      allUsageRows.reduce((sum, r) => sum + (r.ai_applies_count || 0), 0),
      subTodayCount
    );

    // Exclude current existingApp from activeInFlight if retrying a needs_info row
    const otherInFlight =
      existingApp && existingApp.status === "needs_info"
        ? Math.max(0, activeInFlight - 1)
        : activeInFlight;

    if (tier === "free" && lifetimeTrialAppliesUsed + otherInFlight >= freeMaxApplies) {
      return NextResponse.json(
        {
          error: `You have used your ${freeMaxApplies} free trial AI applications! Upgrade to Job Hunter Pro ($${PLAN_PRICING_MONTHLY_USD.pro}/mo) for ${proMaxApplies} applications every day.`,
          code: "DAILY_LIMIT_EXCEEDED",
          requiredTier: "pro",
        },
        { status: 403 }
      );
    }

    if (tier === "pro" && appliesUsedToday + otherInFlight >= proMaxApplies) {
      return NextResponse.json(
        {
          error: `You have reached your daily limit of ${proMaxApplies} AI applications on the Pro plan. Upgrade to Career Accelerator ($${PLAN_PRICING_MONTHLY_USD.unlimited}/mo) for ${unlimitedMaxApplies} applications per day!`,
          code: "DAILY_LIMIT_EXCEEDED",
          requiredTier: "unlimited",
        },
        { status: 403 }
      );
    }

    if (tier === "unlimited" && appliesUsedToday + otherInFlight >= unlimitedMaxApplies) {
      return NextResponse.json(
        {
          error: `You have reached your daily fair-use limit of ${unlimitedMaxApplies} AI applications. Your quota will reset tonight at midnight UTC!`,
          code: "DAILY_LIMIT_EXCEEDED",
          requiredTier: "unlimited",
        },
        { status: 429 }
      );
    }

    // Create or retry application record
    const nowIso = new Date().toISOString();
    let application: any = null;

    if (existingApp) {
      const { data: updatedApp, error: updateErr } = await supabase
        .from("job_applications")
        .update({
          status: "checking",
          application_type: "automated",
          resume_id: resolvedResumeId,
          resume_snapshot: resumeSnapshot,
          error_message: null,
          missing_fields: [],
          updated_at: nowIso,
        })
        .eq("id", existingApp.id)
        .eq("user_id", user.id)
        .select("id, filled_fields")
        .single();

      if (updateErr) throw updateErr;
      application = updatedApp;
    } else {
      const { data: newApp, error: appError } = await supabase
        .from("job_applications")
        .insert({
          user_id: user.id,
          resume_id: resolvedResumeId,
          status: "checking",
          application_type: "automated",
          metadata: {
            ...jobMetadata,
            platform,
            applyLink: applyUrl,
          },
          resume_snapshot: resumeSnapshot,
        })
        .select("id, filled_fields")
        .single();

      if (appError) {
        console.error("[JobApply] Error creating automated application:", appError.message);
        return NextResponse.json({ error: appError.message }, { status: 500 });
      }
      application = newApp;
    }

    if (jobId) {
      await supabase
        .from("jobs")
        .update({ applied_status: "checking" })
        .eq("id", jobId)
        .eq("user_id", user.id);
    }

    // Dispatch Inngest field inspection event — NEVER swallow failures silently
    try {
      await inngest.send({
        name: "job.application.detect_fields",
        data: {
          applicationId: application.id,
          jobUrl: applyUrl,
          resumeId: resolvedResumeId,
          userId: user.id,
          filledFields: application.filled_fields || {},
        },
      });
    } catch (inngestErr: any) {
      const dispatchMsg =
        "Automation worker queue is temporarily unavailable. Please retry in a moment or apply manually.";
      console.error("[JobApply] Inngest dispatch failed:", inngestErr?.message || inngestErr);

      await supabase
        .from("job_applications")
        .update({
          status: "failed",
          error_message: dispatchMsg,
          updated_at: new Date().toISOString(),
        })
        .eq("id", application.id)
        .eq("user_id", user.id);

      if (jobId) {
        await supabase
          .from("jobs")
          .update({ applied_status: "failed" })
          .eq("id", jobId)
          .eq("user_id", user.id);
      }

      await notifyApplicationStatus(supabase, {
        userId: user.id,
        applicationId: application.id,
        status: "failed",
        roleTitle: jobMetadata.title,
        companyName: jobMetadata.company,
        location: jobMetadata.location,
        applicationType: "automated",
        errorMessage: dispatchMsg,
        applyUrl,
        recipientEmail: user.email,
        recipientName:
          (user.user_metadata as any)?.full_name ||
          (user.user_metadata as any)?.name ||
          null,
        sendPush: false,
      });

      return NextResponse.json(
        {
          error: dispatchMsg,
          code: "AUTOMATION_QUEUE_UNAVAILABLE",
          applicationId: application.id,
        },
        { status: 503 }
      );
    }

    await notifyApplicationStatus(supabase, {
      userId: user.id,
      applicationId: application.id,
      status: "checking",
      roleTitle: jobMetadata.title,
      companyName: jobMetadata.company,
      location: jobMetadata.location,
      applicationType: "automated",
      applyUrl,
      recipientEmail: user.email,
      recipientName:
        (user.user_metadata as any)?.full_name ||
        (user.user_metadata as any)?.name ||
        null,
      sendPush: false,
    });

    return NextResponse.json({
      success: true,
      applicationId: application.id,
      status: "checking",
      platform,
    });
  } catch (err: any) {
    if (isAIKillSwitchError(err)) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    console.error("[JobApply] Handler error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to initiate job application." },
      { status: 500 }
    );
  }
}
