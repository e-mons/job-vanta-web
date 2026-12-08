import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { inngest } from "@/inngest/client";
import { MissingFieldsRequestSchema } from "@/services/automation/applyHelpers";
import { resolvePlanTier } from "@/config/planCatalog";
import { assertAIEnabled, isAIKillSwitchError } from "@/utils/systemGuard";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { notifyApplicationStatus } from "@/utils/applicationNotifications";

const missingFieldsRateLimiter = createUserRateLimiter(30, 15 * 60 * 1000);

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = missingFieldsRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many submissions. Please wait a moment and try again." },
        {
          status: 429,
          headers: { "Retry-After": String(rateCheck.retryAfterSec) },
        }
      );
    }

    await assertAIEnabled();

    // Re-verify active paid subscription before resuming automated submission
    const { data: subData } = await supabase
      .from("subscriptions")
      .select("plan_id, status, current_period_end")
      .eq("user_id", user.id)
      .maybeSingle();

    const tier = resolvePlanTier(subData?.plan_id, subData?.status, subData?.current_period_end);
    if (tier === "free") {
      return NextResponse.json(
        {
          error:
            "An active paid subscription is required to submit automated applications. Please choose a plan to continue.",
          code: "SUBSCRIPTION_REQUIRED",
          requiredTier: "pro",
        },
        { status: 403 }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = MissingFieldsRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid missing fields payload.",
          code: "INVALID_PAYLOAD",
        },
        { status: 400 }
      );
    }

    const { applicationId, missingFieldValues, updateResume } = parsed.data;

    // Normalize submitted values to clean bounded strings
    const sanitizedValues: Record<string, string> = {};
    for (const [key, rawVal] of Object.entries(missingFieldValues)) {
      const clean = String(rawVal ?? "").trim().slice(0, 1000);
      if (clean) {
        sanitizedValues[key] = clean;
      }
    }

    // Fetch the application (owned by user)
    const { data: application, error: appErr } = await supabase
      .from("job_applications")
      .select("*, resumes(*)")
      .eq("id", applicationId)
      .eq("user_id", user.id)
      .single();

    if (appErr || !application) {
      return NextResponse.json({ error: "Application not found" }, { status: 404 });
    }

    if (application.status === "submitted") {
      return NextResponse.json({
        success: true,
        status: "submitted",
        message: "This application has already been submitted.",
      });
    }

    // 1. Persist reusable candidate answers to user_application_details (Truth Lock memory)
    const { data: existingDetails } = await supabase
      .from("user_application_details")
      .select("custom_answers, phone_number")
      .eq("user_id", user.id)
      .maybeSingle();

    const existingCustomAnswers =
      existingDetails?.custom_answers && typeof existingDetails.custom_answers === "object"
        ? (existingDetails.custom_answers as Record<string, string>)
        : {};

    const updatedCustomAnswers: Record<string, string> = { ...existingCustomAnswers };
    for (const reusableKey of ["linkedin", "github", "portfolio"]) {
      if (sanitizedValues[reusableKey]) {
        updatedCustomAnswers[reusableKey] = sanitizedValues[reusableKey];
      }
    }

    const reusableUpdates: Record<string, any> = {
      user_id: user.id,
      custom_answers: updatedCustomAnswers,
      updated_at: new Date().toISOString(),
    };

    if (sanitizedValues.workAuthorization) {
      reusableUpdates.work_authorization = sanitizedValues.workAuthorization;
    }
    if (sanitizedValues.sponsorship) {
      reusableUpdates.requires_sponsorship = sanitizedValues.sponsorship;
    }
    if (sanitizedValues.noticePeriod) {
      reusableUpdates.notice_period = sanitizedValues.noticePeriod;
    }
    if (sanitizedValues.salaryExpectation) {
      reusableUpdates.salary_expectation = sanitizedValues.salaryExpectation;
    }
    if (sanitizedValues.willingToRelocate) {
      reusableUpdates.willing_to_relocate = sanitizedValues.willingToRelocate;
    }
    if (sanitizedValues.phone && !existingDetails?.phone_number) {
      reusableUpdates.phone_number = sanitizedValues.phone.slice(0, 40);
    }

    const { error: upsertErr } = await supabase
      .from("user_application_details")
      .upsert(reusableUpdates, { onConflict: "user_id" });

    if (upsertErr) {
      // Retry without phone_number if unique phone constraint collided with another record
      if (reusableUpdates.phone_number && upsertErr.code === "23505") {
        delete reusableUpdates.phone_number;
        await supabase
          .from("user_application_details")
          .upsert(reusableUpdates, { onConflict: "user_id" });
      } else {
        console.warn("[MissingFields] Could not upsert user_application_details:", upsertErr.message);
      }
    }

    // 2. Optionally backfill candidate's resume personalInfo + resume_snapshot if missing
    let updatedResumeSnapshot = application.resume_snapshot;
    if (updateResume && application.resume_id && application.resumes?.content) {
      const content = { ...application.resumes.content };
      const personal = { ...(content.personalInfo || {}) };
      let changed = false;

      if (sanitizedValues.phone && !personal.phone) {
        personal.phone = sanitizedValues.phone;
        changed = true;
      }
      if (sanitizedValues.location && !personal.location) {
        personal.location = sanitizedValues.location;
        changed = true;
      }
      if (sanitizedValues.linkedin && !personal.website) {
        personal.website = sanitizedValues.linkedin;
        changed = true;
      } else if (sanitizedValues.portfolio && !personal.website) {
        personal.website = sanitizedValues.portfolio;
        changed = true;
      }

      if (changed) {
        content.personalInfo = personal;
        updatedResumeSnapshot = content;
        await supabase
          .from("resumes")
          .update({
            content,
            updated_at: new Date().toISOString(),
          })
          .eq("id", application.resume_id)
          .eq("user_id", user.id);
      }
    }

    // 3. Update job_applications filled_fields, clear missing_fields & set status to queued
    const updatedFilled = {
      ...(application.filled_fields || {}),
      ...sanitizedValues,
    };

    const { error: appUpdateErr } = await supabase
      .from("job_applications")
      .update({
        status: "queued",
        filled_fields: updatedFilled,
        missing_fields: [],
        resume_snapshot: updatedResumeSnapshot,
        error_message: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", applicationId)
      .eq("user_id", user.id);

    if (appUpdateErr) throw appUpdateErr;

    const applyUrl = application.metadata?.applyLink || application.metadata?.job_url || "";
    if (applyUrl) {
      await supabase
        .from("jobs")
        .update({ applied_status: "queued" })
        .eq("user_id", user.id)
        .eq("job_url", applyUrl);
    }

    // 4. Trigger Inngest submission — NEVER swallow dispatch failures
    try {
      await inngest.send({
        name: "job.application.submit",
        data: {
          applicationId: application.id,
          jobUrl: applyUrl,
          resumeId: application.resume_id,
          userId: user.id,
          sessionId: application.browserbase_session_id,
          filledFields: updatedFilled,
        },
      });
    } catch (inngestErr: any) {
      const dispatchMsg =
        "Your details were saved, but the submission queue is temporarily unavailable. Please click Retry in a moment.";
      console.error("[MissingFields] Inngest submit dispatch failed:", inngestErr?.message || inngestErr);

      await supabase
        .from("job_applications")
        .update({
          status: "failed",
          error_message: dispatchMsg,
          updated_at: new Date().toISOString(),
        })
        .eq("id", applicationId)
        .eq("user_id", user.id);

      await notifyApplicationStatus(supabase, {
        userId: user.id,
        applicationId: application.id,
        status: "failed",
        roleTitle: application.metadata?.title,
        companyName: application.metadata?.company,
        location: application.metadata?.location,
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
        { error: dispatchMsg, code: "AUTOMATION_QUEUE_UNAVAILABLE" },
        { status: 503 }
      );
    }

    return NextResponse.json({
      success: true,
      status: "queued",
      message: "Information saved successfully. Submitting your application...",
    });
  } catch (err: any) {
    if (isAIKillSwitchError(err)) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    console.error("[JobApply MissingFields Error]:", err);
    return NextResponse.json(
      { error: err.message || "Failed to update missing fields." },
      { status: 500 }
    );
  }
}
