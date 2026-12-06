import { inngest } from "@/inngest/client";
import { createClient } from "@supabase/supabase-js";
import { sendPushToUser } from "@/utils/expoPush";
import { isEmailDigestConfigured, sendInterviewReminderEmail } from "@/utils/emailDigest";

const EXCLUDED_CRM_STAGES = new Set(["rejected", "withdrawn", "offer"]);

/**
 * Scheduled Interview Prep Reminder engine.
 * Runs every 2 hours and triggers deduplicated 24h ("Prepare Me") and 2h ("5-Min Refresh Mode")
 * notifications across Push, Cloud Inbox, and Resend Email for upcoming scheduled interviews.
 */
export const interviewReminderNotificationsFunction = inngest.createFunction(
  {
    id: "dispatch-interview-reminder-notifications",
    triggers: [
      { cron: "0 */2 * * *" },
      { event: "notifications.interview-reminders.run" },
    ],
  },
  async ({ step }: { event: any; step: any }) => {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

    if (!supabaseUrl || !serviceRoleKey) {
      return { skipped: true, reason: "Missing Supabase service credentials" };
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const windowEndIso = new Date(nowMs + 26 * 60 * 60 * 1000).toISOString();
    const emailConfigured = isEmailDigestConfigured();

    const upcomingApps = await step.run("fetch-upcoming-interviews", async () => {
      const { data, error } = await supabase
        .from("job_applications")
        .select("id, user_id, next_interview_at, crm_stage, metadata")
        .not("next_interview_at", "is", null)
        .gte("next_interview_at", nowIso)
        .lte("next_interview_at", windowEndIso)
        .order("next_interview_at", { ascending: true })
        .limit(200);

      if (error || !data) {
        console.warn("[InterviewReminders] Query warning:", error?.message);
        return [];
      }

      return data.filter((row: any) => !EXCLUDED_CRM_STAGES.has(String(row.crm_stage || "").toLowerCase()));
    });

    let pushSent = 0;
    let inAppRecorded = 0;
    let emailsSent = 0;

    for (const app of upcomingApps) {
      const interviewMs = new Date(app.next_interview_at).getTime();
      if (!Number.isFinite(interviewMs)) continue;

      const hoursUntil = (interviewMs - nowMs) / (60 * 60 * 1000);
      let windowLabel: "24h" | "2h" | null = null;
      if (hoursUntil > 0 && hoursUntil <= 2.5) {
        windowLabel = "2h";
      } else if (hoursUntil >= 18 && hoursUntil <= 26) {
        windowLabel = "24h";
      }

      if (!windowLabel) continue;

      const outcome = await step.run(`remind-${app.id}-${windowLabel}`, async () => {
        const [{ data: prefs }, { data: profile }] = await Promise.all([
          supabase
            .from("job_alert_preferences")
            .select("interview_reminders_enabled, push_enabled, email_digest_enabled")
            .eq("user_id", app.user_id)
            .maybeSingle(),
          supabase
            .from("profiles")
            .select("full_name, email")
            .eq("id", app.user_id)
            .maybeSingle(),
        ]);

        if (prefs && prefs.interview_reminders_enabled === false) {
          return { sent: 0, inApp: 0, email: 0 };
        }

        const roleTitle = app.metadata?.title || "your upcoming role";
        const companyName = app.metadata?.company || "the employer";
        const dateBucket = new Date(interviewMs).toISOString().slice(0, 13); // YYYY-MM-DDTHH
        const dedupeKey = `interview_${windowLabel}:${app.id}:${dateBucket}`;

        const isUrgent = windowLabel === "2h";
        const deepLink = isUrgent
          ? `/applications/${app.id}/prepare?tab=refresh`
          : `/applications/${app.id}/prepare`;

        const title = isUrgent
          ? `Interview Soon: ${roleTitle}`
          : `Interview Tomorrow: ${roleTitle}`;
        const body = isUrgent
          ? `Your interview with ${companyName} is coming up shortly. Open 5-Min Refresh Mode to lock in your top STAR stories!`
          : `Prepare for ${companyName}: review your Question Risk Radar & run a quick Voice Mock Interview.`;

        const pushRes = await sendPushToUser(supabase, {
          userId: app.user_id,
          notificationType: "interview_reminder",
          title,
          body,
          deepLink,
          dedupeKey,
          recordInAppWhenNoDevice: true,
          data: {
            applicationId: app.id,
            windowLabel,
            company: companyName,
          },
        });

        let emailCount = 0;
        const emailOptedIn = prefs ? Boolean(prefs.email_digest_enabled) : true;
        if (
          emailConfigured &&
          emailOptedIn &&
          profile?.email &&
          pushRes.reason !== "duplicate"
        ) {
          const emailRes = await sendInterviewReminderEmail({
            to: profile.email,
            recipientName: profile.full_name,
            applicationId: app.id,
            roleTitle,
            companyName,
            interviewAtIso: app.next_interview_at,
            windowLabel,
          });
          if (emailRes.sent) emailCount = 1;
        }

        return {
          sent: pushRes.sent,
          inApp: pushRes.inAppRecorded ? 1 : 0,
          email: emailCount,
        };
      });

      pushSent += outcome.sent;
      inAppRecorded += outcome.inApp;
      emailsSent += outcome.email;
    }

    return {
      scannedInterviews: upcomingApps.length,
      pushSent,
      inAppRecorded,
      emailsSent,
    };
  }
);
