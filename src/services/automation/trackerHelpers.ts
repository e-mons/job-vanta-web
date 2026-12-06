import {
  AutomationExecutionLog,
  CanonicalApplicationStatus,
  SubmissionReceipt,
  mapToCanonicalStatus,
} from "./types";

export interface TrackerLogEntry {
  id: string;
  timestamp: string;
  message: string;
  type?: "info" | "success" | "warning" | "error";
}

export const HYDRATION_WINDOW_MS = 30 * 60 * 1000; // 30 minutes

const HYDRATABLE_STATUSES = new Set<CanonicalApplicationStatus>([
  "checking",
  "needs_info",
  "queued",
  "applying",
  "action_required",
]);

const TRANSIENT_STATUSES = new Set<CanonicalApplicationStatus>([
  "checking",
  "queued",
  "applying",
]);

export function formatIsoToClock(isoOrClock?: string | null): string {
  if (!isoOrClock) {
    return new Date().toTimeString().split(" ")[0];
  }
  if (/^\d{2}:\d{2}:\d{2}$/.test(isoOrClock.trim())) {
    return isoOrClock.trim();
  }
  const d = new Date(isoOrClock);
  if (Number.isNaN(d.getTime())) {
    return new Date().toTimeString().split(" ")[0];
  }
  return d.toTimeString().split(" ")[0];
}

/**
 * Returns true only when the application is actively running in background workers
 * and benefits from short-interval polling.
 */
export function isTransientTrackingStatus(status?: string | null): boolean {
  if (!status || status === "idle") return false;
  return TRANSIENT_STATUSES.has(mapToCanonicalStatus(status));
}

/**
 * Determines whether a persisted `job_applications` row should be auto-hydrated
 * into the minimized Floating Dock after page reload or app restart.
 */
export function shouldHydrateActiveApplication(
  row: {
    application_type?: string | null;
    status?: string | null;
    updated_at?: string | null;
    created_at?: string | null;
  } | null,
  nowMs: number = Date.now()
): boolean {
  if (!row) return false;
  if (row.application_type !== "automated") return false;
  const canonical = mapToCanonicalStatus(row.status);
  if (!HYDRATABLE_STATUSES.has(canonical)) return false;

  const tsRaw = row.updated_at || row.created_at;
  if (!tsRaw) return false;
  const tsMs = new Date(tsRaw).getTime();
  if (Number.isNaN(tsMs)) return false;

  return nowMs - tsMs <= HYDRATION_WINDOW_MS && nowMs - tsMs >= -5 * 60 * 1000;
}

/**
 * Appends a client-side transition log only if it does not repeat the most recent log message.
 */
export function appendDeduplicatedLog(
  existingLogs: TrackerLogEntry[],
  message: string,
  type: TrackerLogEntry["type"] = "info",
  timestamp?: string
): TrackerLogEntry[] {
  const trimmed = (message || "").trim();
  if (!trimmed) return existingLogs;

  const last = existingLogs[existingLogs.length - 1];
  if (last && last.message.trim() === trimmed && last.type === type) {
    return existingLogs;
  }

  return [
    ...existingLogs,
    {
      id: `log_${Date.now()}_${existingLogs.length}`,
      timestamp: formatIsoToClock(timestamp),
      message: trimmed,
      type,
    },
  ].slice(-40);
}

/**
 * Merges real server-persisted `execution_logs` from `job_applications` into the tracker feed
 * without duplicating entries across Realtime events and poll ticks.
 */
export function mergeServerExecutionLogs(
  currentLogs: TrackerLogEntry[],
  serverLogs?: Array<Partial<AutomationExecutionLog>> | null
): TrackerLogEntry[] {
  if (!Array.isArray(serverLogs) || serverLogs.length === 0) {
    return currentLogs;
  }

  const normalizedServer: TrackerLogEntry[] = serverLogs
    .filter((entry) => entry && typeof entry.message === "string" && entry.message.trim().length > 0)
    .map((entry, idx) => ({
      id: `srv_${idx}_${entry.timestamp || "t"}_${(entry.stage || "s").slice(0, 12)}`,
      timestamp: formatIsoToClock(entry.timestamp),
      message: entry.message!.trim(),
      type:
        entry.level === "success" ||
        entry.level === "warning" ||
        entry.level === "error"
          ? entry.level
          : "info",
    }));

  if (normalizedServer.length === 0) return currentLogs;

  // Keep initial client launch log if not already duplicated, then append deduplicated server trail
  const seen = new Set<string>();
  const merged: TrackerLogEntry[] = [];

  for (const item of normalizedServer) {
    const key = `${item.type}|${item.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }

  return merged.slice(-40);
}

export interface SubmissionReceiptBadge {
  key: string;
  label: string;
}

/**
 * Formats Audit #11 structured `submission_receipt` & `confirmation_text` into concise verification badges.
 */
export function buildSubmissionReceiptBadges(
  receipt?: SubmissionReceipt | Record<string, any> | null,
  confirmationText?: string | null
): { badges: SubmissionReceiptBadge[]; confirmationNote: string | null } {
  const badges: SubmissionReceiptBadge[] = [];

  if (receipt && typeof receipt === "object") {
    if (receipt.resumeUploaded === true) {
      badges.push({ key: "resume", label: "PDF Resume Attached" });
    }
    if (typeof receipt.fieldsFilledCount === "number" && receipt.fieldsFilledCount > 0) {
      badges.push({
        key: "fields",
        label: `${receipt.fieldsFilledCount} Form Field${receipt.fieldsFilledCount === 1 ? "" : "s"} Filled`,
      });
    }
    if (receipt.verifiedAt) {
      badges.push({
        key: "verified",
        label: `Verified ${formatIsoToClock(receipt.verifiedAt)}`,
      });
    }
  }

  const rawNote =
    (typeof confirmationText === "string" && confirmationText.trim()) ||
    (typeof (receipt as any)?.confirmationSnippet === "string" &&
      (receipt as any).confirmationSnippet.trim()) ||
    null;

  return {
    badges,
    confirmationNote: rawNote,
  };
}
