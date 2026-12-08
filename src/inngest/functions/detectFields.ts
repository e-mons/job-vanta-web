import { inngest } from "@/inngest/client";
import { createClient } from "@supabase/supabase-js";
import { detectApplicationFormFields } from "@/services/automation/browserbaseService";
import { resolvePlanTier } from "@/config/planCatalog";
import { assertAIEnabled, isAIKillSwitchError } from "@/utils/systemGuard";
import { notifyApplicationStatus } from "@/utils/applicationNotifications";

export const detectJobApplicationFieldsFunction = inngest.createFunction(
  {
    id: "detect-job-application-fields",
    triggers: [{ event: "job.application.detect_fields" }],
    concurrency: [
      {
        limit: 1,
        key: "event.data.userId",
      },
    ],
  },
  async ({ event, step }: { event: any; step: any }) => {
    const { applicationId, jobUrl, resumeId, userId, filledFields = {} } = event.data;

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    try {
      // Step 0: Enforce AI Kill Switch even for queued workers
      await step.run("check-ai-kill-switch", async () => {
        await assertAIEnabled();
      });

      // Step 0b: Re-verify active paid subscription before launching Browserbase
      const hasPaidPlan = await step.run("verify-active-subscription", async () => {
        const { data: subRow } = await supabase
          .from("subscriptions")
          .select("plan_id, status, current_period_end")
          .eq("user_id", userId)
          .maybeSingle();

        const tier = resolvePlanTier(subRow?.plan_id, subRow?.status, subRow?.current_period_end);
        if (tier === "free") {
          const msg =
            "An active paid subscription is required for automated job applications. Please upgrade or renew your plan in Billing & Plans.";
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
            .eq("job_url", jobUrl);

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

      // Step 1: Mark as checking application
      await step.run("mark-status-checking", async () => {
        await supabase
          .from("job_applications")
          .update({
            status: "checking",
            updated_at: new Date().toISOString(),
          })
          .eq("id", applicationId);
      });

      // Step 2: Fetch resume (with resume_snapshot fallback) & reusable application details
      const { resumeData, userAppDetails, appMeta, persistedFilledFields } = await step.run(
        "fetch-candidate-context",
        async () => {
          const [{ data: appRow }, { data: appDetails }] = await Promise.all([
            supabase
              .from("job_applications")
              .select("resume_snapshot, metadata, filled_fields")
              .eq("id", applicationId)
              .maybeSingle(),
            supabase
              .from("user_application_details")
              .select("*")
              .eq("user_id", userId)
              .maybeSingle(),
          ]);

          let resumeContent: any = appRow?.resume_snapshot || {};
          if (resumeId) {
            const { data: resume } = await supabase
              .from("resumes")
              .select("content")
              .eq("id", resumeId)
              .maybeSingle();
            if (resume?.content) {
              resumeContent = resume.content;
            }
          }

          return {
            resumeData: resumeContent,
            userAppDetails: appDetails || null,
            appMeta: appRow?.metadata || {},
            persistedFilledFields: {
              ...(appRow?.filled_fields || {}),
              ...filledFields,
            },
          };
        }
      );

      // Step 3: Execute live Browserbase DOM form inspection
      const detectionResult = await step.run("detect-form-fields", async () => {
        return await detectApplicationFormFields({
          jobUrl,
          resumeData,
          userAppDetails,
          filledFields: persistedFilledFields,
        });
      });

      // Step 4: Persist findings and branch cleanly
      const outcome = await step.run("update-database-results", async () => {
        const {
          sessionId,
          detectedFields,
          missingFields,
          readyToSubmit,
          actionRequiredReason,
          failedReason,
          resolvedApplyUrl,
          executionLogs = [],
        } = detectionResult;

        if (failedReason) {
          await supabase
            .from("job_applications")
            .update({
              status: "failed",
              browserbase_session_id: sessionId || null,
              error_message: failedReason,
              execution_logs: executionLogs,
              updated_at: new Date().toISOString(),
            })
            .eq("id", applicationId);

          await supabase
            .from("jobs")
            .update({ applied_status: "failed" })
            .eq("user_id", userId)
            .eq("job_url", jobUrl);

          return { status: "failed", reason: failedReason };
        }

        if (actionRequiredReason) {
          await supabase
            .from("job_applications")
            .update({
              status: "action_required",
              browserbase_session_id: sessionId || null,
              error_message: actionRequiredReason,
              execution_logs: executionLogs,
              updated_at: new Date().toISOString(),
            })
            .eq("id", applicationId);

          await supabase
            .from("jobs")
            .update({ applied_status: "action_required" })
            .eq("user_id", userId)
            .eq("job_url", jobUrl);

          return { status: "action_required", reason: actionRequiredReason };
        }

        if (!readyToSubmit && missingFields.length > 0) {
          await supabase
            .from("job_applications")
            .update({
              status: "needs_info",
              browserbase_session_id: sessionId || null,
              detected_fields: detectedFields,
              missing_fields: missingFields,
              execution_logs: executionLogs,
              error_message: null,
              updated_at: new Date().toISOString(),
            })
            .eq("id", applicationId);

          await supabase
            .from("jobs")
            .update({ applied_status: "needs_info" })
            .eq("user_id", userId)
            .eq("job_url", jobUrl);

          return {
            status: "needs_info",
            missingCount: missingFields.length,
            missingFields,
          };
        }

        // All required fields verified -> queue & dispatch submission
        await supabase
          .from("job_applications")
          .update({
            status: "queued",
            browserbase_session_id: sessionId || null,
            detected_fields: detectedFields,
            missing_fields: [],
            execution_logs: executionLogs,
            error_message: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", applicationId);

        await supabase
          .from("jobs")
          .update({ applied_status: "queued" })
          .eq("user_id", userId)
          .eq("job_url", jobUrl);

        await inngest.send({
          name: "job.application.submit",
          data: {
            applicationId,
            jobUrl: resolvedApplyUrl || jobUrl,
            originalJobUrl: jobUrl,
            resumeId,
            userId,
            sessionId,
            filledFields: persistedFilledFields,
          },
        });

        return { status: "queued" };
      });

      // Step 5: Notify user via Push, Cloud Inbox & Email on needs_info, action_required, or failed
      if (
        outcome.status === "needs_info" ||
        outcome.status === "action_required" ||
        outcome.status === "failed"
      ) {
        await step.run("notify-user-action-needed", async () => {
          await notifyApplicationStatus(supabase, {
            userId,
            applicationId,
            status: outcome.status as "needs_info" | "action_required" | "failed",
            roleTitle: appMeta?.title,
            companyName: appMeta?.company,
            location: appMeta?.location,
            applicationType: "automated",
            errorMessage: (outcome as any).reason || null,
            missingFields: Array.isArray((outcome as any).missingFields)
              ? (outcome as any).missingFields
              : undefined,
            applyUrl: appMeta?.applyLink || jobUrl,
            attemptKey: event?.id || null,
          });
        });
      }

      return { success: true, applicationId, status: outcome.status };
    } catch (err: any) {
      const errMessage = isAIKillSwitchError(err)
        ? err.message
        : err?.message || "Failed during employer form inspection.";
      console.error("[Inngest DetectFields] Unhandled detection error:", errMessage);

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
          .eq("job_url", jobUrl);

        await notifyApplicationStatus(supabase, {
          userId,
          applicationId,
          status: "failed",
          roleTitle: appRow?.metadata?.title,
          companyName: appRow?.metadata?.company,
          location: appRow?.metadata?.location,
          applicationType: "automated",
          errorMessage: errMessage,
          applyUrl: appRow?.metadata?.applyLink || jobUrl,
          attemptKey: event?.id ? `${event.id}:catch` : null,
        });
      } catch (innerErr: any) {
        console.warn("[Inngest DetectFields] Could not record failed status:", innerErr.message);
      }

      if (isAIKillSwitchError(err)) {
        return { success: false, applicationId, status: "failed", reason: errMessage };
      }
      throw err;
    }
  }
);
