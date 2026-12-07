export type PushNotificationType =
  | "job_match"
  | "application_update"
  | "interview_reminder"
  | "coach_nudge"
  | "test";

export interface ExpoPushPayload {
  to: string;
  title: string;
  body: string;
  sound?: "default" | null;
  priority?: "default" | "normal" | "high";
  channelId?: string;
  data?: Record<string, any>;
}

export interface SendPushToUserParams {
  userId: string;
  notificationType: PushNotificationType;
  title: string;
  body: string;
  deepLink?: string;
  dedupeKey?: string | null;
  data?: Record<string, any>;
  bypassPreferences?: boolean;
  /**
   * When true (default for non-test notifications), persists an `in_app` cloud inbox log
   * even if the user has zero active mobile push tokens so Web & Mobile Inboxes stay complete.
   */
  recordInAppWhenNoDevice?: boolean;
}

export interface SendPushResult {
  sent: number;
  failed: number;
  inAppRecorded?: boolean;
  skipped: boolean;
  reason?: string;
  ticketIds: string[];
}

const EXPO_PUSH_ENDPOINT = "https://exp.host/--/api/v2/push/send";
const EXPO_PUSH_TIMEOUT_MS = 10_000;

const ALLOWED_DEEP_LINK_PREFIXES = [
  "/(tabs)",
  "/dashboard",
  "/builder",
  "/jobs",
  "/applications",
  "/cover-letter",
  "/resumes",
  "/coach",
  "/notifications",
  "/subscription",
  "/billing",
  "/pricing",
  "/support",
];

export function isValidExpoPushToken(token: unknown): token is string {
  if (typeof token !== "string") return false;
  const trimmed = token.trim();
  return /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/.test(trimmed);
}

/**
 * Validates an IANA timezone identifier (e.g., "America/New_York", "Europe/London", "UTC").
 */
export function isValidIanaTimezone(tz: unknown): tz is string {
  if (typeof tz !== "string") return false;
  const trimmed = tz.trim();
  if (!trimmed || trimmed.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

/**
 * Ensures push notification deep links are strictly internal allowlisted paths.
 * Blocks external URLs (`https://...`), protocol-relative (`//evil.com`), and control chars.
 */
export function sanitizeNotificationDeepLink(route?: string | null): string | null {
  if (!route || typeof route !== "string") return null;
  const trimmed = route.trim();
  if (!trimmed || trimmed.length > 240) return null;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return null;
  }
  if (/[\r\n\t]/.test(trimmed)) return null;

  const qIdx = trimmed.indexOf("?");
  const rawPath = (qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed).replace(/\/+$/, "") || "/";

  const allowed = ALLOWED_DEEP_LINK_PREFIXES.some(
    (prefix) => rawPath === prefix || rawPath.startsWith(`${prefix}/`)
  );
  return allowed ? trimmed : null;
}

/**
 * Checks whether `now` falls inside the user's quiet hours window in their IANA timezone.
 * Supports overnight windows (e.g. 22:00 -> 08:00) and daytime windows (e.g. 13:00 -> 15:00).
 */
export function isWithinQuietHours(
  start?: string | null,
  end?: string | null,
  timezone?: string | null,
  now: Date = new Date()
): boolean {
  if (!start || !end) return false;
  const startMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(start.trim());
  const endMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(end.trim());
  if (!startMatch || !endMatch) return false;

  const startMins = Number(startMatch[1]) * 60 + Number(startMatch[2]);
  const endMins = Number(endMatch[1]) * 60 + Number(endMatch[2]);
  if (startMins === endMins) return false;

  let currentMins = now.getUTCHours() * 60 + now.getUTCMinutes();
  try {
    const tz = timezone?.trim() || "UTC";
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const hh = Number(parts.find((p) => p.type === "hour")?.value);
    const mm = Number(parts.find((p) => p.type === "minute")?.value);
    if (Number.isFinite(hh) && Number.isFinite(mm)) {
      currentMins = (hh % 24) * 60 + mm;
    }
  } catch {
    // Invalid timezone falls back safely to UTC
  }

  if (startMins < endMins) {
    return currentMins >= startMins && currentMins < endMins;
  }
  // Overnight window (e.g. 22:00 -> 08:00)
  return currentMins >= startMins || currentMins < endMins;
}

export function getChannelIdForType(type: PushNotificationType): string {
  switch (type) {
    case "job_match":
      return "job-matches";
    case "application_update":
      return "application-updates";
    case "interview_reminder":
      return "interview-reminders";
    default:
      return "job-matches";
  }
}

export async function sendExpoPushBatch(messages: ExpoPushPayload[]): Promise<{
  tickets: any[];
  error?: string;
}> {
  if (messages.length === 0) return { tickets: [] };

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
    "Content-Type": "application/json",
  };
  const expoAccessToken = process.env.EXPO_ACCESS_TOKEN?.trim();
  if (expoAccessToken) {
    headers.Authorization = `Bearer ${expoAccessToken}`;
  }

  const allTickets: any[] = [];

  // Expo Push API accepts up to 100 messages per request
  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    try {
      const res = await fetch(EXPO_PUSH_ENDPOINT, {
        method: "POST",
        headers,
        body: JSON.stringify(chunk),
        signal: AbortSignal.timeout(EXPO_PUSH_TIMEOUT_MS),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const rawErr = json?.errors?.[0]?.message || `Expo Push API HTTP ${res.status}`;
        if (res.status === 401) {
          console.error(
            "[ExpoPush] HTTP 401 from Expo Push API. Enhanced Push Security may be enabled — configure EXPO_ACCESS_TOKEN in your web server environment."
          );
          return {
            tickets: allTickets,
            error:
              "Push service authentication failed (EXPO_ACCESS_TOKEN missing or invalid on server).",
          };
        }
        return {
          tickets: allTickets,
          error: rawErr,
        };
      }
      if (Array.isArray(json?.data)) {
        allTickets.push(...json.data);
      }
    } catch (err: any) {
      return {
        tickets: allTickets,
        error: err?.message || "Network error sending Expo push batch",
      };
    }
  }

  return { tickets: allTickets };
}

async function insertNotificationLog(
  supabaseAdmin: any,
  entry: {
    userId: string;
    notificationType: PushNotificationType;
    dedupeKey: string | null;
    title: string;
    body: string;
    deepLink: string | null;
    payload: Record<string, any>;
    status: "sent" | "failed" | "in_app";
    expoTicketId?: string | null;
    errorMessage?: string | null;
    sentAt?: string | null;
  }
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const insertOp = supabaseAdmin.from("push_notification_logs").insert({
    user_id: entry.userId,
    notification_type: entry.notificationType,
    dedupe_key: entry.dedupeKey,
    title: entry.title.slice(0, 200),
    body: entry.body.slice(0, 500),
    deep_link: entry.deepLink,
    payload: entry.payload,
    status: entry.status,
    expo_ticket_id: entry.expoTicketId ?? null,
    error_message: entry.errorMessage ?? null,
    sent_at: entry.sentAt ?? null,
  });

  const { data, error } =
    typeof insertOp?.select === "function"
      ? await insertOp.select("id").maybeSingle()
      : await insertOp;

  if (error) {
    if (!String(error.message || "").includes("duplicate")) {
      console.warn("[ExpoPush] Audit log insert warning:", error.message);
    }
    return { ok: false, error: error.message };
  }
  return { ok: true, id: data?.id ? String(data.id) : undefined };
}

export interface RecordInAppNotificationParams {
  userId: string;
  notificationType: PushNotificationType;
  title: string;
  body: string;
  deepLink?: string;
  dedupeKey?: string | null;
  data?: Record<string, any>;
}

/**
 * Persists a cloud-synced `in_app` notification directly into `push_notification_logs`
 * so Web & Mobile Alerts Feeds receive it immediately even without a registered mobile device.
 */
export async function recordInAppNotification(
  supabaseAdmin: any,
  params: RecordInAppNotificationParams
): Promise<{ recorded: boolean; id?: string; error?: string }> {
  const safeDeepLink = sanitizeNotificationDeepLink(params.deepLink) || "/dashboard/notifications";
  const channelId = getChannelIdForType(params.notificationType);
  const res = await insertNotificationLog(supabaseAdmin, {
    userId: params.userId,
    notificationType: params.notificationType,
    dedupeKey: params.dedupeKey ?? null,
    title: params.title,
    body: params.body,
    deepLink: safeDeepLink,
    payload: {
      ...(params.data || {}),
      channelId,
      deliveryChannel: "in_app",
      ...(params.dedupeKey ? { dedupeKey: params.dedupeKey } : {}),
    },
    status: "in_app",
    sentAt: new Date().toISOString(),
  });
  return { recorded: res.ok, id: res.id, error: res.error };
}

/**
 * High-level push dispatcher with preference checks, quiet hours, deduplication,
 * dead-token cleanup (`DeviceNotRegistered`), Web/Mobile in-app inbox fallback, and
 * `push_notification_logs` auditing.
 * Expects a Supabase client with service_role privileges (or appropriate RLS context).
 */
export async function sendPushToUser(
  supabaseAdmin: any,
  params: SendPushToUserParams
): Promise<SendPushResult> {
  const {
    userId,
    notificationType,
    title,
    body,
    deepLink,
    dedupeKey = null,
    data = {},
    bypassPreferences = false,
    recordInAppWhenNoDevice = notificationType !== "test",
  } = params;

  const safeDeepLink = sanitizeNotificationDeepLink(deepLink) || "/(tabs)";
  const channelId = getChannelIdForType(notificationType);

  // 1. Check deduplication first
  if (dedupeKey) {
    const { data: existingLog } = await supabaseAdmin
      .from("push_notification_logs")
      .select("id")
      .eq("user_id", userId)
      .eq("dedupe_key", dedupeKey)
      .maybeSingle();

    if (existingLog?.id) {
      return { sent: 0, failed: 0, skipped: true, reason: "duplicate", ticketIds: [] };
    }
  }

  // 2. Check user alert preferences & quiet hours unless bypassed (e.g., manual test)
  let pushAllowed = true;
  let pushSkipReason: string | undefined;

  if (!bypassPreferences) {
    const { data: prefs } = await supabaseAdmin
      .from("job_alert_preferences")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();

    if (prefs) {
      if (notificationType === "job_match" && !prefs.job_matches_enabled) {
        return { sent: 0, failed: 0, skipped: true, reason: "job_matches_disabled", ticketIds: [] };
      }
      if (notificationType === "application_update" && !prefs.application_updates_enabled) {
        return { sent: 0, failed: 0, skipped: true, reason: "application_updates_disabled", ticketIds: [] };
      }
      if (notificationType === "interview_reminder" && !prefs.interview_reminders_enabled) {
        return { sent: 0, failed: 0, skipped: true, reason: "interview_reminders_disabled", ticketIds: [] };
      }
      if (!prefs.push_enabled) {
        pushAllowed = false;
        pushSkipReason = "push_disabled";
      } else if (isWithinQuietHours(prefs.quiet_hours_start, prefs.quiet_hours_end, prefs.timezone)) {
        pushAllowed = false;
        pushSkipReason = "quiet_hours";
      }
    }
  }

  // If category is enabled but push is paused/disabled, still record in-app cloud inbox for Web users if requested
  if (!pushAllowed) {
    if (recordInAppWhenNoDevice && pushSkipReason === "push_disabled") {
      const logResult = await insertNotificationLog(supabaseAdmin, {
        userId,
        notificationType,
        dedupeKey,
        title,
        body,
        deepLink: safeDeepLink,
        payload: { ...data, channelId, deliveryChannel: "in_app", dedupeKey },
        status: "in_app",
        sentAt: new Date().toISOString(),
      });
      return {
        sent: 0,
        failed: 0,
        inAppRecorded: logResult.ok,
        skipped: !logResult.ok,
        reason: pushSkipReason,
        ticketIds: [],
      };
    }
    return { sent: 0, failed: 0, skipped: true, reason: pushSkipReason, ticketIds: [] };
  }

  // 3. Load active Expo push tokens for this user
  const { data: tokenRows, error: tokenErr } = await supabaseAdmin
    .from("user_push_tokens")
    .select("id, expo_push_token, platform")
    .eq("user_id", userId)
    .eq("is_active", true);

  if (tokenErr) {
    console.error("[ExpoPush] Failed loading user tokens:", tokenErr.message);
    return { sent: 0, failed: 0, skipped: true, reason: "token_lookup_error", ticketIds: [] };
  }

  const validTokens = (tokenRows || []).filter((r: any) => isValidExpoPushToken(r.expo_push_token));
  if (validTokens.length === 0) {
    if (recordInAppWhenNoDevice) {
      const logResult = await insertNotificationLog(supabaseAdmin, {
        userId,
        notificationType,
        dedupeKey,
        title,
        body,
        deepLink: safeDeepLink,
        payload: { ...data, channelId, deliveryChannel: "in_app", dedupeKey },
        status: "in_app",
        sentAt: new Date().toISOString(),
      });
      return {
        sent: 0,
        failed: 0,
        inAppRecorded: logResult.ok,
        skipped: !logResult.ok,
        reason: "no_active_device_tokens",
        ticketIds: [],
      };
    }
    return { sent: 0, failed: 0, skipped: true, reason: "no_active_device_tokens", ticketIds: [] };
  }

  const messages: ExpoPushPayload[] = validTokens.map((row: any) => ({
    to: row.expo_push_token,
    title,
    body,
    sound: "default",
    priority: "high",
    channelId,
    data: {
      ...data,
      type: notificationType,
      deepLink: safeDeepLink,
      ...(dedupeKey ? { dedupeKey } : {}),
    },
  }));

  // 4. Dispatch via Expo Push API
  const { tickets, error: batchError } = await sendExpoPushBatch(messages);

  let sent = 0;
  let failed = 0;
  const ticketIds: string[] = [];
  const deadTokenIds: string[] = [];
  let firstErrorMessage: string | null = batchError || null;

  tickets.forEach((ticket, idx) => {
    if (ticket?.status === "ok") {
      sent++;
      if (ticket.id) ticketIds.push(String(ticket.id));
    } else {
      failed++;
      const errCode = ticket?.details?.error;
      let errMsg = ticket?.message || errCode || "Unknown Expo push ticket error";
      if (errCode === "InvalidCredentials") {
        console.error(
          "[ExpoPush] InvalidCredentials from Expo Push API — verify Android FCM v1 Service Account Key and iOS APNs Push Key in EAS credentials for @jobvanta_user/jobvanta."
        );
        errMsg =
          "Push delivery credentials (Android FCM v1 or iOS APNs) are missing or invalid in Expo EAS settings.";
      }
      if (!firstErrorMessage) firstErrorMessage = errMsg;
      if (errCode === "DeviceNotRegistered" && validTokens[idx]?.id) {
        deadTokenIds.push(validTokens[idx].id);
      }
    }
  });

  if (batchError && tickets.length === 0) {
    failed = validTokens.length;
  }

  // 5. Auto-deactivate dead tokens
  if (deadTokenIds.length > 0) {
    await supabaseAdmin
      .from("user_push_tokens")
      .update({ is_active: false })
      .in("id", deadTokenIds);
  }

  // 6. Audit log into `push_notification_logs`
  const logStatus = sent > 0 ? "sent" : "failed";
  await insertNotificationLog(supabaseAdmin, {
    userId,
    notificationType,
    dedupeKey,
    title,
    body,
    deepLink: safeDeepLink,
    payload: {
      ...data,
      channelId,
      tokenCount: validTokens.length,
      deliveryChannel: "push",
      ...(dedupeKey ? { dedupeKey } : {}),
    },
    status: logStatus,
    expoTicketId: ticketIds[0] || null,
    errorMessage: firstErrorMessage,
    sentAt: sent > 0 ? new Date().toISOString() : null,
  });

  return {
    sent,
    failed,
    skipped: false,
    reason: firstErrorMessage || undefined,
    ticketIds,
  };
}
