import { sendPushToUser, type SendPushResult } from "@/utils/expoPush";
import {
  isEmailDigestConfigured,
  sendApplicationStatusEmail,
  type ApplicationEmailStatus,
  type EmailSendResult,
} from "@/utils/emailDigest";

export interface NotifyApplicationStatusParams {
  userId: string;
  applicationId: string;
  status: ApplicationEmailStatus;
  roleTitle?: string | null;
  companyName?: string | null;
  location?: string | null;
  applicationType?: "automated" | "manual";
  confirmationText?: string | null;
  errorMessage?: string | null;
  missingFields?: Array<{ label?: string; field?: string; question?: string } | string>;
  applyUrl?: string | null;
  /** Optional pre-resolved recipient email (e.g., from active Supabase auth session). */
  recipientEmail?: string | null;
  /** Optional pre-resolved recipient name. */
  recipientName?: string | null;
  /**
   * Optional attempt discriminator (e.g., Inngest event ID or timestamp bucket) so retries of the
   * same worker step never duplicate, while a brand-new user retry still notifies cleanly.
   */
  attemptKey?: string | null;
  /** When false, skips mobile push/in-app notification and sends email only (default: true except for `checking`). */
  sendPush?: boolean;
}

export interface NotifyApplicationStatusResult {
  skipped: boolean;
  reason?: string;
  push?: SendPushResult;
  email?: EmailSendResult;
}

export function buildApplicationStatusPushCopy(params: {
  applicationId: string;
  status: ApplicationEmailStatus;
  roleTitle: string;
  companyName: string;
  missingCount?: number;
  applicationType?: "automated" | "manual";
}): { title: string; body: string; deepLink: string } {
  const { applicationId, status, roleTitle, companyName, missingCount, applicationType } = params;

  switch (status) {
    case "submitted":
      return {
        title:
          applicationType === "manual"
            ? "Application Tracked"
            : "Application Verified & Submitted",
        body:
          applicationType === "manual"
            ? `Your application for ${roleTitle} at ${companyName} is now tracked. Tap to prepare for interviews!`
            : `Your application for ${roleTitle} at ${companyName} was confirmed. Tap to prepare for interviews!`,
        deepLink: `/applications/${applicationId}/prepare`,
      };
    case "needs_info":
      return {
        title: "Quick Details Needed",
        body: `${companyName} asked ${missingCount || "a few"} quick question(s) for ${roleTitle}. Tap to answer and continue!`,
        deepLink: "/(tabs)/applications",
      };
    case "action_required":
      return {
        title: "Action Needed on Application",
        body: `${companyName} needs a quick manual step to finish your ${roleTitle} application (no quota used).`,
        deepLink: "/(tabs)/applications",
      };
    case "failed":
      return {
        title: "Application Could Not Be Completed",
        body: `Your automated application for ${roleTitle} at ${companyName} couldn't finish (no quota used). Tap to retry or apply manually.`,
        deepLink: "/(tabs)/applications",
      };
    case "checking":
    default:
      return {
        title: "AI Auto-Apply Started",
        body: `JobVanta started applying for ${roleTitle} at ${companyName}. We'll update you shortly!`,
        deepLink: "/(tabs)/applications",
      };
  }
}

async function resolveCandidateRecipient(
  supabaseClient: any,
  userId: string,
  providedEmail?: string | null,
  providedName?: string | null
): Promise<{ email: string | null; name: string | null }> {
  let email = providedEmail?.trim() || null;
  let name = providedName?.trim() || null;

  if (!email || !name) {
    try {
      const { data: profile } = await supabaseClient
        .from("profiles")
        .select("email, full_name")
        .eq("id", userId)
        .maybeSingle();

      if (!email && profile?.email) {
        email = String(profile.email).trim();
      }
      if (!name && profile?.full_name) {
        name = String(profile.full_name).trim();
      }
    } catch {
      // Non-blocking fallback
    }
  }

  // Fallback to Supabase Auth Admin user lookup when service-role client is available
  if (!email && supabaseClient?.auth?.admin?.getUserById) {
    try {
      const { data: authRes } = await supabaseClient.auth.admin.getUserById(userId);
      const authUser = authRes?.user;
      if (authUser?.email) {
        email = String(authUser.email).trim();
      }
      if (!name && authUser?.user_metadata) {
        const metaName =
          authUser.user_metadata.full_name || authUser.user_metadata.name || "";
        if (metaName) name = String(metaName).trim();
      }
    } catch {
      // Non-blocking fallback
    }
  }

  return { email, name };
}

/**
 * Unified application status notifier:
 * - Respects `job_alert_preferences.application_updates_enabled` (defaults to `true` when unset)
 * - Dispatches native Expo Push + Cloud Inbox log (when applicable)
 * - Dispatches transactional Resend status email so applicants always know what happened
 *   when JobVanta applies on their behalf
 * Never throws; safe to call inside API routes and Inngest workers.
 */
export async function notifyApplicationStatus(
  supabaseClient: any,
  params: NotifyApplicationStatusParams
): Promise<NotifyApplicationStatusResult> {
  const roleTitle = params.roleTitle?.trim() || "your target role";
  const companyName = params.companyName?.trim() || "the employer";
  const shouldSendPush =
    typeof params.sendPush === "boolean"
      ? params.sendPush
      : params.status !== "checking";

  try {
    // 1. Check user's application update opt-out preference (defaults to enabled)
    let updatesEnabled = true;
    try {
      const { data: prefs } = await supabaseClient
        .from("job_alert_preferences")
        .select("application_updates_enabled")
        .eq("user_id", params.userId)
        .maybeSingle();

      if (prefs && prefs.application_updates_enabled === false) {
        updatesEnabled = false;
      }
    } catch {
      // Default to true if preference check fails
    }

    if (!updatesEnabled) {
      return { skipped: true, reason: "application_updates_disabled" };
    }

    const dedupeSuffix =
      params.status === "submitted"
        ? params.applicationId
        : params.attemptKey
        ? `${params.applicationId}:${params.attemptKey}`
        : params.applicationId;
    const pushDedupeKey = `app_${params.status}:${dedupeSuffix}`;

    // 2. Push + Cloud Inbox delivery (for non-checking states unless explicitly requested)
    let pushResult: SendPushResult | undefined;
    if (shouldSendPush) {
      const copy = buildApplicationStatusPushCopy({
        applicationId: params.applicationId,
        status: params.status,
        roleTitle,
        companyName,
        missingCount: params.missingFields?.length,
        applicationType: params.applicationType,
      });

      try {
        pushResult = await sendPushToUser(supabaseClient, {
          userId: params.userId,
          notificationType: "application_update",
          title: copy.title,
          body: copy.body,
          deepLink: copy.deepLink,
          dedupeKey: pushDedupeKey,
          recordInAppWhenNoDevice: true,
          data: {
            applicationId: params.applicationId,
            status: params.status,
            company: companyName,
          },
        });
      } catch (pushErr: any) {
        console.warn("[ApplicationNotifications] Push warning:", pushErr?.message || pushErr);
      }
    }

    // Avoid sending a duplicate email if this exact push+status event was already processed
    if (pushResult?.reason === "duplicate") {
      return {
        skipped: true,
        reason: "duplicate",
        push: pushResult,
        email: { sent: false, skipped: true, reason: "duplicate" },
      };
    }

    // 3. Transactional Email delivery via Resend
    if (!isEmailDigestConfigured()) {
      return {
        skipped: false,
        push: pushResult,
        email: { sent: false, skipped: true, reason: "resend_not_configured" },
      };
    }

    const recipient = await resolveCandidateRecipient(
      supabaseClient,
      params.userId,
      params.recipientEmail,
      params.recipientName
    );

    if (!recipient.email) {
      return {
        skipped: false,
        push: pushResult,
        email: { sent: false, skipped: true, reason: "missing_recipient_email" },
      };
    }

    const emailResult = await sendApplicationStatusEmail({
      to: recipient.email,
      recipientName: recipient.name,
      applicationId: params.applicationId,
      status: params.status,
      roleTitle,
      companyName,
      location: params.location,
      applicationType: params.applicationType,
      confirmationText: params.confirmationText,
      errorMessage: params.errorMessage,
      missingFields: params.missingFields,
      applyUrl: params.applyUrl,
    });

    return {
      skipped: false,
      push: pushResult,
      email: emailResult,
    };
  } catch (err: any) {
    console.warn("[ApplicationNotifications] Unexpected warning:", err?.message || err);
    return {
      skipped: true,
      reason: err?.message || "notification_error",
    };
  }
}
