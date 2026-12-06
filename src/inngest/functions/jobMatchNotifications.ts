import { inngest } from "@/inngest/client";
import { createClient } from "@supabase/supabase-js";
import {
  buildJobKey,
  computeLightweightCompatibilityScore,
  extractResumeProfile,
} from "@/utils/jobCompatibility";
import { isWithinQuietHours, sendPushToUser } from "@/utils/expoPush";
import { isEmailDigestConfigured, sendJobMatchDigestEmail } from "@/utils/emailDigest";

export function isFrequencyDue(
  frequency: string,
  lastNotifiedAt: string | null | undefined,
  nowMs: number
): boolean {
  if (!lastNotifiedAt) return true;
  const elapsedMs = nowMs - new Date(lastNotifiedAt).getTime();
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return true;

  switch (frequency) {
    case "instant":
      return elapsedMs >= 60 * 60 * 1000; // at most once/hour for instant alerts
    case "weekly":
      return elapsedMs >= 6.5 * 24 * 60 * 60 * 1000;
    case "daily":
    default:
      return elapsedMs >= 22 * 60 * 60 * 1000;
  }
}

export function matchesLocationAndRoleFilters(
  job: any,
  prefs: {
    remote_only?: boolean;
    preferred_locations?: string[];
    target_roles?: string[];
    target_keywords?: string[];
  }
): boolean {
  const locationLower = String(job.location || "").toLowerCase();
  const textLower = `${job.title || ""} ${job.description || ""} ${(job.tags || []).join(" ")}`.toLowerCase();

  if (prefs.remote_only && !locationLower.includes("remote")) {
    return false;
  }

  const locations = Array.isArray(prefs.preferred_locations)
    ? prefs.preferred_locations.filter((l) => typeof l === "string" && l.trim())
    : [];
  if (locations.length > 0 && !locationLower.includes("remote")) {
    const locationMatched = locations.some((loc) =>
      locationLower.includes(loc.trim().toLowerCase())
    );
    if (!locationMatched) return false;
  }

  const targetRoles = Array.isArray(prefs.target_roles)
    ? prefs.target_roles.filter((r) => typeof r === "string" && r.trim())
    : [];
  const targetKeywords = Array.isArray(prefs.target_keywords)
    ? prefs.target_keywords.filter((k) => typeof k === "string" && k.trim())
    : [];

  if (targetRoles.length > 0 || targetKeywords.length > 0) {
    const terms = [...targetRoles, ...targetKeywords].map((t) => t.trim().toLowerCase());
    const hasTermHit = terms.some((t) => {
      if (textLower.includes(t)) return true;
      const parts = t.split(/\s+/).filter((p) => p.length >= 4);
      return parts.length > 0 && parts.some((p) => textLower.includes(p));
    });
    if (!hasTermHit) return false;
  }

  return true;
}

/**
 * Scheduled personalised job match push, cloud inbox, and email digest engine.
 * Runs every 6 hours and can also be triggered on demand via event `notifications.job-matches.run`.
 */
export const jobMatchNotificationsFunction = inngest.createFunction(
  {
    id: "dispatch-job-match-notifications",
    triggers: [
      { cron: "0 */6 * * *" },
      { event: "notifications.job-matches.run" },
    ],
  },
  async ({ step }: { event: any; step: any }) => {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

    if (!supabaseUrl || !serviceRoleKey) {
      return { skipped: true, reason: "Missing Supabase service credentials" };
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);
    const now = new Date();
    const nowMs = now.getTime();
    const emailConfigured = isEmailDigestConfigured();

    const eligibleUsers = await step.run("fetch-eligible-alert-users", async () => {
      // Order by last_notified_at ASC NULLS FIRST so longest-waiting users are always served fairly
      const { data: prefRows, error } = await supabase
        .from("job_alert_preferences")
        .select("*")
        .eq("job_matches_enabled", true)
        .or("push_enabled.eq.true,email_digest_enabled.eq.true")
        .order("last_notified_at", { ascending: true, nullsFirst: true })
        .limit(200);

      if (error || !prefRows) {
        console.warn("[JobMatchPush] Failed loading preferences:", error?.message);
        return [];
      }

      return prefRows.filter((prefs: any) => {
        const pushDue =
          Boolean(prefs.push_enabled) &&
          isFrequencyDue(prefs.frequency, prefs.last_notified_at, nowMs) &&
          !isWithinQuietHours(prefs.quiet_hours_start, prefs.quiet_hours_end, prefs.timezone, now);

        const emailDue =
          emailConfigured &&
          Boolean(prefs.email_digest_enabled) &&
          isFrequencyDue(prefs.frequency, prefs.last_email_digest_at, nowMs);

        return pushDue || emailDue;
      });
    });

    let notifiedUsers = 0;
    let totalSent = 0;
    let totalInApp = 0;
    let totalEmailsSent = 0;

    for (const prefs of eligibleUsers) {
      const result = await step.run(`match-and-notify-${prefs.user_id}`, async () => {
        const pushDue =
          Boolean(prefs.push_enabled) &&
          isFrequencyDue(prefs.frequency, prefs.last_notified_at, nowMs) &&
          !isWithinQuietHours(prefs.quiet_hours_start, prefs.quiet_hours_end, prefs.timezone, now);

        const emailDue =
          emailConfigured &&
          Boolean(prefs.email_digest_enabled) &&
          isFrequencyDue(prefs.frequency, prefs.last_email_digest_at, nowMs);

        if (!pushDue && !emailDue) {
          return { sent: 0, inApp: 0, emailSent: 0 };
        }

        const [{ data: primaryResume }, { data: recentJobs }, { data: profile }] = await Promise.all([
          supabase
            .from("resumes")
            .select("id, title, content")
            .eq("user_id", prefs.user_id)
            .order("is_primary", { ascending: false })
            .order("updated_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from("jobs")
            .select("*")
            .eq("user_id", prefs.user_id)
            .or("applied_status.is.null,applied_status.eq.not_applied")
            .gte("fetched_at", new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString())
            .order("fetched_at", { ascending: false })
            .limit(35),
          supabase
            .from("profiles")
            .select("full_name, email")
            .eq("id", prefs.user_id)
            .maybeSingle(),
        ]);

        if (!recentJobs || recentJobs.length === 0) {
          return { sent: 0, inApp: 0, emailSent: 0 };
        }

        const resumeProfile = primaryResume ? extractResumeProfile(primaryResume) : null;
        const minScore = Number(prefs.min_match_score || 75);

        const scoredCandidates = recentJobs
          .filter((job: any) => matchesLocationAndRoleFilters(job, prefs))
          .map((job: any) => {
            let score = typeof job.match_score === "number" && job.match_score > 0 ? job.match_score : null;
            if (score === null && resumeProfile) {
              const computed = computeLightweightCompatibilityScore(
                {
                  title: job.title,
                  description: job.description,
                  tags: Array.isArray(job.tags) ? job.tags : [],
                  experience_level: job.experience_level,
                },
                resumeProfile,
                prefs.target_keywords || [],
                prefs.target_roles?.[0] || ""
              );
              score = computed.score;
            }
            return {
              job,
              score: score ?? 0,
              dedupeKey: `job_match:${buildJobKey(job)}`,
            };
          })
          .filter((c: any) => c.score >= minScore)
          .sort((a: any, b: any) => b.score - a.score);

        if (scoredCandidates.length === 0) {
          return { sent: 0, inApp: 0, emailSent: 0 };
        }

        // Deduplicate against already sent push/inbox logs
        const candidateKeys = scoredCandidates.map((c: any) => c.dedupeKey);
        const { data: priorLogs } = await supabase
          .from("push_notification_logs")
          .select("dedupe_key")
          .eq("user_id", prefs.user_id)
          .in("dedupe_key", candidateKeys);

        const alreadySent = new Set((priorLogs || []).map((l: any) => l.dedupe_key));
        const freshMatches = scoredCandidates.filter((c: any) => !alreadySent.has(c.dedupeKey));

        if (freshMatches.length === 0) {
          return { sent: 0, inApp: 0, emailSent: 0 };
        }

        const top = freshMatches[0];
        const extraCount = freshMatches.length - 1;
        const title = `${top.score}% Match: ${top.job.title}`;
        const body =
          extraCount > 0
            ? `${top.job.company} (${top.job.location || "Remote"}) + ${extraCount} more high-fit role${extraCount > 1 ? "s" : ""} matched your resume.`
            : `${top.job.company} (${top.job.location || "Remote"}) closely matches your resume skills. Tap to view your AI Compatibility breakdown.`;

        let sent = 0;
        let inApp = 0;
        let emailSent = 0;
        const prefPatch: Record<string, any> = {};

        // 1. Push + Cloud Inbox delivery (records in_app even for Web-only users)
        if (pushDue || emailDue) {
          const dispatchRes = await sendPushToUser(supabase, {
            userId: prefs.user_id,
            notificationType: "job_match",
            title,
            body,
            deepLink: `/jobs/${top.job.id}`,
            dedupeKey: top.dedupeKey,
            recordInAppWhenNoDevice: true,
            data: {
              jobId: top.job.id,
              matchScore: top.score,
              company: top.job.company,
            },
          });

          sent = dispatchRes.sent;
          if (dispatchRes.inAppRecorded) inApp = 1;
          if (dispatchRes.sent > 0 || dispatchRes.inAppRecorded) {
            prefPatch.last_notified_at = new Date().toISOString();
          }
        }

        // 2. Email Digest delivery via Resend when opted in & configured
        if (emailDue && profile?.email) {
          const emailRes = await sendJobMatchDigestEmail({
            to: profile.email,
            recipientName: profile.full_name,
            frequency: prefs.frequency || "daily",
            matches: freshMatches.slice(0, 5).map((m: any) => ({
              id: m.job.id,
              title: m.job.title,
              company: m.job.company,
              location: m.job.location,
              score: m.score,
              salary: m.job.salary || null,
            })),
          });
          if (emailRes.sent) {
            emailSent = 1;
            prefPatch.last_email_digest_at = new Date().toISOString();
          }
        }

        if (Object.keys(prefPatch).length > 0) {
          await supabase
            .from("job_alert_preferences")
            .update(prefPatch)
            .eq("user_id", prefs.user_id);
        }

        return { sent, inApp, emailSent };
      });

      if (result.sent > 0 || result.inApp > 0 || result.emailSent > 0) {
        notifiedUsers++;
        totalSent += result.sent;
        totalInApp += result.inApp;
        totalEmailsSent += result.emailSent;
      }
    }

    return {
      processedUsers: eligibleUsers.length,
      notifiedUsers,
      totalSent,
      totalInApp,
      totalEmailsSent,
    };
  }
);
