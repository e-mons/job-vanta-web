import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { CreateManualApplicationSchema } from "@/utils/applicationCrmHelpers";
import {
  computeTodayUsageCounts,
  detectPlatform,
  evaluateJobApplicationAccess,
  validateSafeExternalJobUrl,
} from "@/services/automation/applyHelpers";
import { resolvePlanTier } from "@/config/planCatalog";
import { getCachedSystemQuotas } from "@/utils/systemGuard";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";

const createAppLimiter = createUserRateLimiter(30, 15 * 60 * 1000);

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = createAppLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    // Enforce paid subscription & daily manual apply quota before logging a new application
    const todayUtcDate = new Date().toISOString().split("T")[0];
    const [{ data: subData }, { data: usageRows }, quotas] = await Promise.all([
      supabase
        .from("subscriptions")
        .select(
          "plan_id, status, current_period_end, daily_ai_applies_count, daily_manual_applies_count, daily_usage_date"
        )
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase
        .from("user_daily_usage")
        .select("usage_date, ai_applies_count, manual_applies_count")
        .eq("user_id", user.id)
        .eq("usage_date", todayUtcDate),
      getCachedSystemQuotas(),
    ]);

    const tier = resolvePlanTier(subData?.plan_id, subData?.status, subData?.current_period_end);
    const { aiAppliesUsedToday, manualAppliesUsedToday } = computeTodayUsageCounts(
      subData,
      usageRows,
      todayUtcDate
    );

    const access = evaluateJobApplicationAccess({
      tier,
      applicationType: "manual",
      quotas,
      aiAppliesUsedToday,
      manualAppliesUsedToday,
    });

    if (!access.allowed) {
      return NextResponse.json(
        {
          error: access.error,
          code: access.code,
          requiredTier: access.requiredTier,
        },
        { status: access.httpStatus || 403 }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = CreateManualApplicationSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid application details." },
        { status: 400 }
      );
    }

    const {
      title,
      company,
      location,
      applyLink,
      salary,
      resumeId,
      crmStage,
      notes,
      nextInterviewAt,
      followUpAt,
      recruiterName,
      recruiterEmail,
    } = parsed.data;

    let normalizedUrl = "";
    if (applyLink && applyLink.trim()) {
      const check = validateSafeExternalJobUrl(applyLink.trim());
      if (!check.valid) {
        return NextResponse.json(
          { error: check.error || "Invalid job application URL." },
          { status: 400 }
        );
      }
      normalizedUrl = check.normalizedUrl;
    }

    let resumeSnapshot: any = null;
    let verifiedResumeId: string | null = null;
    if (resumeId) {
      const { data: resumeRow, error: resumeErr } = await supabase
        .from("resumes")
        .select("id, content")
        .eq("id", resumeId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (resumeErr || !resumeRow) {
        return NextResponse.json(
          { error: "Selected resume not found or access denied." },
          { status: 404 }
        );
      }
      verifiedResumeId = resumeRow.id;
      resumeSnapshot = resumeRow.content || null;
    }

    const nowIso = new Date().toISOString();
    const platform = normalizedUrl ? detectPlatform(normalizedUrl) : "generic";

    const { data: inserted, error } = await supabase
      .from("job_applications")
      .insert({
        user_id: user.id,
        resume_id: verifiedResumeId,
        status: "submitted",
        application_type: "manual",
        crm_stage: crmStage,
        notes: notes || null,
        next_interview_at: nextInterviewAt ? new Date(nextInterviewAt).toISOString() : null,
        follow_up_at: followUpAt ? new Date(followUpAt).toISOString() : null,
        recruiter_name: recruiterName || null,
        recruiter_email: recruiterEmail || null,
        salary_offered: salary || null,
        submitted_at: nowIso,
        confirmation_text: "Logged manually in JobVanta CRM.",
        resume_snapshot: resumeSnapshot,
        metadata: {
          title,
          company,
          location: location || null,
          salary: salary || null,
          applyLink: normalizedUrl || undefined,
          platform,
        },
      })
      .select("*, resumes(id, title)")
      .single();

    if (error) {
      console.error("[POST /api/applications] Insert error:", error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (access.shouldIncrementQuota) {
      try {
        const adminSupabase = createAdminClient();
        await adminSupabase.rpc("increment_daily_manual_apply", { p_user_id: user.id });
      } catch (rpcErr: any) {
        console.warn("[POST /api/applications] Warning incrementing manual quota:", rpcErr?.message);
      }
    }

    return NextResponse.json({ success: true, data: inserted }, { status: 201 });
  } catch (err: any) {
    console.error("[POST /api/applications] Unexpected error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to log application." },
      { status: 500 }
    );
  }
}
