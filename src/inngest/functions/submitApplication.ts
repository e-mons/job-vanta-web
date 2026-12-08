import { inngest } from "@/inngest/client";
import { createClient } from "@supabase/supabase-js";
import { fillAndSubmitApplication } from "@/services/automation/browserbaseService";
import { resolvePlanTier } from "@/config/planCatalog";
import { assertAIEnabled, isAIKillSwitchError } from "@/utils/systemGuard";
import { notifyApplicationStatus } from "@/utils/applicationNotifications";

export const submitJobApplicationFunction = inngest.createFunction(
  {
    id: "submit-job-application",
    triggers: [{ event: "job.application.submit" }],
    concurrency: [
      {
        limit: 1,
        key: "event.data.userId",
      },
    ],
  },
  async ({ event, step }: { event: any; step: any }) => {
    const {
      applicationId,
      jobUrl,
      originalJobUrl,
      resumeId,
      userId,
      sessionId,
      filledFields = {},
    } = event.data;

    const canonicalJobUrl = originalJobUrl || jobUrl;
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    try {
      // Step 0: Enforce AI Kill Switch before launching cloud browser
      await step.run("check-ai-kill-switch", async () => {
        await assertAIEnabled();
      });

      // Step 0b: Re-verify active paid subscription before launching cloud browser submission
      const hasPaidPlan = await step.run("verify-active-subscription", async () => {
        const { data: subRow } = await supabase
          .from("subscriptions")
          .select("plan_id, status, current_period_end")
          .eq("user_id", userId)
          .maybeSingle();

        const tier = resolvePlanTier(subRow?.plan_id, subRow?.status, subRow?.current_period_end);
        if (tier === "free") {
          const msg =
            "An active paid subscription is required to submit automated applications. Please upgrade or renew your plan in Billing & Plans.";
          await supabase
            .from("job_applications")
            .update({
              status: "failed",
              error_message: msg,
              updated_at: new Date().toISOString(),
            })
            .eq("id", applicationId);

          await supabase
            .from("jobs")
            .update({ applied_status: "failed" })
            .eq("user_id", userId)
            .eq("job_url", canonicalJobUrl);

          return false;
        }
        return true;
      });

      if (!hasPaidPlan) {
        return {
          success: false,
          status: "failed",
          reason: "SUBSCRIPTION_REQUIRED",
        };
      }

      // Step 1: Mark status as applying
      await step.run("mark-status-applying", async () => {
        await supabase
          .from("job_applications")
          .update({
            status: "applying",
            updated_at: new Date().toISOString(),
          })
          .eq("id", applicationId);

        await supabase
          .from("jobs")
          .update({ applied_status: "applying" })
          .eq("user_id", userId)
          .eq("job_url", canonicalJobUrl);
      });

      // Step 2: Fetch resume (with snapshot fallback & templateId) + application details
      const {
        resumeData,
        resumeTemplateId,
        resumeTitle,
        userAppDetails,
        existingLogs,
        mergedFilledFields,
      } = await step.run("fetch-candidate-context", async () => {
        const [{ data: appRow }, { data: appDetails }] = await Promise.all([
          supabase
            .from("job_applications")
            .select("resume_snapshot, execution_logs, filled_fields")
            .eq("id", applicationId)
            .maybeSingle(),
          supabase
            .from("user_application_details")
            .select("*")
            .eq("user_id", userId)
            .maybeSingle(),
        ]);

        let resumeContent: any = appRow?.resume_snapshot || {};
        let templateId: string | null = "modern";
        let title: string | null = null;

        if (resumeId) {
          const { data: resume } = await supabase
            .from("resumes")
            .select("content, template_id, title")
            .eq("id", resumeId)
            .maybeSingle();
          if (resume?.content) {
            resumeContent = resume.content;
            templateId = resume.template_id || "modern";
            title = resume.title || null;
          }
        }

        return {
          resumeData: resumeContent,
          resumeTemplateId: templateId,
          resumeTitle: title,
          userAppDetails: appDetails || null,
          existingLogs: Array.isArray(appRow?.execution_logs) ? appRow.execution_logs : [],
          mergedFilledFields: {
            ...(appRow?.filled_fields || {}),
            ...filledFields,
          },
        };
      });

      // Step 3: Execute real Browserbase PDF upload, form fill, submit click & strict verification
      const submitResult = await step.run("execute-application-submission", async () => {
        try {
          return await fillAndSubmitApplication({
            jobUrl,
            sessionId,
            resumeData,
            resumeTemplateId,
            resumeTitle,
            userAppDetails,
            filledFields: mergedFilledFields,
            applicationId,
          });
        } catch (err: any) {
          return {
            success: false,
            verifiedSubmission: false,
            sessionId: sessionId || "",
            error: err.message || "Failed to complete form submission",
            executionLogs: [],
          };
        }
      });

      const combinedLogs = [
        ...existingLogs,
        ...(Array.isArray(submitResult.executionLogs) ? submitResult.executionLogs : []),
      ].slice(-40);

      const isVerifiedSubmitted = Boolean(
        submitResult.success && submitResult.verifiedSubmission === true
      );

      // Step 4: Finalize database status & increment quota ONLY on verified submission
      await step.run("finalize-application-status", async () => {
        const nowIso = new Date().toISOString();

        if (isVerifiedSubmitted) {
          await supabase
            .from("job_applications")
            .update({
              status: "submitted",
              browserbase_session_id: submitResult.sessionId || null,
              filled_fields: mergedFilledFields,
              error_message: null,
              submitted_at: nowIso,
              confirmation_text:
                submitResult.confirmationMessage || "Verified employer submission confirmation.",
              submission_receipt: submitResult.receipt || {},
              execution_logs: combinedLogs,
              updated_at: nowIso,
            })
            .eq("id", applicationId);

          await supabase
            .from("jobs")
            .update({ applied_status: "submitted" })
            .eq("user_id", userId)
            .eq("job_url", canonicalJobUrl);

          // Atomically increment user's quota ONLY after verified employer confirmation
          try {
            const { data: newDailyCount, error: countErr } = await supabase.rpc(
              "increment_daily_ai_apply",
              { p_user_id: userId }
            );
            if (countErr) {
              console.warn("[Inngest Submit] Warning incrementing daily usage:", countErr.message);
            } else {
              console.log(
                `[Inngest Submit] Verified submission — incremented usage for ${userId}: ${newDailyCount}`
              );
            }
          } catch (rpcErr: any) {
            console.warn("[Inngest Submit] Error calling increment_daily_ai_apply:", rpcErr.message);
          }
        } else if (submitResult.actionRequired) {
          await supabase
            .from("job_applications")
            .update({
              status: "action_required",
              browserbase_session_id: submitResult.sessionId || null,
              error_message:
                submitResult.actionRequiredReason ||
                "Action required to complete application on employer site.",
              execution_logs: combinedLogs,
              updated_at: nowIso,
            })
            .eq("id", applicationId);

          await supabase
            .from("jobs")
            .update({ applied_status: "action_required" })
            .eq("user_id", userId)
            .eq("job_url", canonicalJobUrl);
        } else {
          await supabase
            .from("job_applications")
            .update({
              status: "failed",
              browserbase_session_id: submitResult.sessionId || null,
              error_message:
                submitResult.error || "Application submission could not be completed.",
              execution_logs: combinedLogs,
              updated_at: nowIso,
            })
            .eq("id", applicationId);

          await supabase
            .from("jobs")
            .update({ applied_status: "failed" })
            .eq("user_id", userId)
            .eq("job_url", canonicalJobUrl);
        }
      });

      // Step 5: Deliver Push, Cloud Inbox & Email status notification (submitted, action_required, or failed)
      await step.run("send-application-status-push", async () => {
        const { data: appRow } = await supabase
          .from("job_applications")
          .select("metadata")
          .eq("id", applicationId)
          .maybeSingle();

        const finalStatus = isVerifiedSubmitted
          ? "submitted"
          : submitResult.actionRequired
          ? "action_required"
          : "failed";

        await notifyApplicationStatus(supabase, {
          userId,
          applicationId,
          status: finalStatus,
          roleTitle: appRow?.metadata?.title,
          companyName: appRow?.metadata?.company,
          location: appRow?.metadata?.location,
          applicationType: "automated",
          confirmationText: isVerifiedSubmitted
            ? submitResult.confirmationMessage ||
              "Verified employer submission confirmation."
            : null,
          errorMessage: isVerifiedSubmitted
            ? null
            : submitResult.actionRequired
            ? submitResult.actionRequiredReason ||
              "Action required to complete application on employer site."
            : submitResult.error ||
              "Application submission could not be completed.",
          applyUrl: appRow?.metadata?.applyLink || canonicalJobUrl,
          attemptKey: event?.id || null,
        });
      });

      return { success: isVerifiedSubmitted, applicationId };
    } catch (err: any) {
      const errMessage = isAIKillSwitchError(err)
        ? err.message
        : err?.message || "Submission failed unexpectedly";
      console.error("[Inngest SubmitApplication] Unhandled error:", errMessage);

      try {
        const { data: appRow } = await supabase
          .from("job_applications")
          .select("metadata")
          .eq("id", applicationId)
          .maybeSingle();

        await supabase
          .from("job_applications")
          .update({
            status: "failed",
            error_message: errMessage,
            updated_at: new Date().toISOString(),
          })
          .eq("id", applicationId);

        await supabase
          .from("jobs")
          .update({ applied_status: "failed" })
          .eq("user_id", userId)
          .eq("job_url", canonicalJobUrl);

        await notifyApplicationStatus(supabase, {
          userId,
          applicationId,
          status: "failed",
          roleTitle: appRow?.metadata?.title,
          companyName: appRow?.metadata?.company,
          location: appRow?.metadata?.location,
          applicationType: "automated",
          errorMessage: errMessage,
          applyUrl: appRow?.metadata?.applyLink || canonicalJobUrl,
          attemptKey: event?.id ? `${event.id}:catch` : null,
        });
      } catch (innerErr: any) {
        console.warn("[Inngest SubmitApplication] Could not record failed status:", innerErr.message);
      }

      if (isAIKillSwitchError(err)) {
        return { success: false, applicationId, reason: errMessage };
      }
      throw err;
    }
  }
);
