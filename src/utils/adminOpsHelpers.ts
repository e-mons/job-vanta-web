import { z } from "zod";
import { APPROVED_GEMINI_MODELS, type ApprovedGeminiModel } from "@shared/types/adminQa";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidOpsUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

/**
 * Strips PostgREST `.or()` / `.ilike()` metacharacters from search inputs.
 */
export function sanitizeOpsSearchTerm(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .replace(/[,()*%\\'"]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

/**
 * Strict schema for PATCH /api/admin/support/tickets/[id]
 */
export const adminSupportTicketUpdateSchema = z
  .object({
    claim: z.boolean().optional(),
    unassign: z.boolean().optional(),
    assignedAgentId: z
      .string()
      .trim()
      .refine((v) => isValidOpsUuid(v), "Invalid agent UUID")
      .nullable()
      .optional(),
    status: z
      .enum(["open", "in_progress", "waiting_user", "resolved", "closed"])
      .optional(),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  })
  .refine(
    (d) =>
      d.claim !== undefined ||
      d.unassign !== undefined ||
      d.assignedAgentId !== undefined ||
      d.status !== undefined ||
      d.priority !== undefined,
    { message: "At least one ticket update field must be provided." }
  );

export type AdminSupportTicketUpdateInput = z.infer<
  typeof adminSupportTicketUpdateSchema
>;

/**
 * Strict schema for POST /api/admin/support/canned-responses
 */
export const cannedResponseCreateSchema = z.object({
  title: z.string().trim().min(2, "Title must be at least 2 characters").max(80),
  category: z
    .enum([
      "general",
      "interview_prep",
      "resume_tools",
      "billing_subscription",
      "technical",
    ])
    .default("general"),
  content: z
    .string()
    .trim()
    .min(5, "Response content must be at least 5 characters")
    .max(2000),
  shortcut: z
    .string()
    .trim()
    .max(24)
    .regex(/^!?[a-zA-Z0-9_-]*$/, "Shortcut must be alphanumeric (optional leading !)")
    .optional()
    .nullable(),
});

export type CannedResponseCreateInput = z.infer<
  typeof cannedResponseCreateSchema
>;

const approvedModelEnum = z.enum(
  APPROVED_GEMINI_MODELS as [ApprovedGeminiModel, ...ApprovedGeminiModel[]]
);

/**
 * Strict schema for POST /api/admin/qa/settings — eliminates mass-assignment risk
 * and validates live Gemini model allowlist + operational guardrail bounds.
 */
export const qaSettingsUpdateSchema = z
  .object({
    is_qa_enabled: z.boolean().optional(),
    is_voice_practice_enabled: z.boolean().optional(),
    is_5min_refresh_enabled: z.boolean().optional(),
    is_story_bank_enabled: z.boolean().optional(),
    is_interview_learning_enabled: z.boolean().optional(),
    active_gemini_model: approvedModelEnum.optional(),
    generation_timeout_ms: z.coerce.number().int().min(5000).max(120000).optional(),
    max_retries: z.coerce.number().int().min(0).max(5).optional(),
    audio_retention_hours: z.coerce.number().int().min(1).max(720).optional(),
    rate_limit_per_hour: z.coerce.number().int().min(5).max(500).optional(),
    prompt_version: z.coerce.number().int().min(1).max(100).optional(),
    cost_alert_threshold_daily_usd: z.coerce
      .number()
      .finite()
      .min(1)
      .max(10000)
      .optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: "At least one Q&A setting field must be provided.",
  });

export type QASettingsUpdateInput = z.infer<typeof qaSettingsUpdateSchema>;

/**
 * Strict schemas for POST /api/admin/qa/incidents (create & update)
 */
export const qaIncidentCreateSchema = z.object({
  title: z.string().trim().min(3, "Incident title is required").max(160),
  description: z.string().trim().min(5, "Incident description is required").max(2000),
  severity: z.enum(["low", "medium", "high", "critical"]),
  status: z
    .enum(["investigating", "identified", "monitoring", "resolved"])
    .optional(),
  impactedSubsystems: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
  userNotice: z.string().trim().max(500).nullable().optional(),
});

export const qaIncidentUpdateSchema = z
  .object({
    title: z.string().trim().min(3).max(160).optional(),
    description: z.string().trim().min(5).max(2000).optional(),
    severity: z.enum(["low", "medium", "high", "critical"]).optional(),
    status: z
      .enum(["investigating", "identified", "monitoring", "resolved"])
      .optional(),
    impacted_subsystems: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
    user_notice: z.string().trim().max(500).nullable().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: "At least one incident update field must be provided.",
  });

/**
 * Strict schema for POST /api/admin/qa/quality/[id]/resolve
 */
export const qaQualityResolveSchema = z.object({
  status: z.enum(["open", "investigating", "resolved", "dismissed"]).default("resolved"),
  notes: z.string().trim().max(1000).optional(),
});

/**
 * Computes the top reported quality issue from real `reasonBreakdown` counts
 * instead of displaying hardcoded placeholder strings.
 */
export function summarizeQualityReasonBreakdown(
  reasonBreakdown: Record<string, number> | null | undefined
): { topReasonLabel: string; topReasonCount: number; totalReports: number } {
  if (!reasonBreakdown) {
    return { topReasonLabel: "No reports yet", topReasonCount: 0, totalReports: 0 };
  }

  let topKey: string | null = null;
  let topCount = 0;
  let total = 0;

  for (const [key, rawCount] of Object.entries(reasonBreakdown)) {
    const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;
    total += count;
    if (count > topCount) {
      topCount = count;
      topKey = key;
    }
  }

  if (!topKey || topCount === 0) {
    return { topReasonLabel: "No reports yet", topReasonCount: 0, totalReports: 0 };
  }

  const label = topKey
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());

  return {
    topReasonLabel: label,
    topReasonCount: topCount,
    totalReports: total,
  };
}

/**
 * Evaluates live daily AI spend against configured `cost_alert_threshold_daily_usd`.
 */
export function evaluateCostAlertStatus(
  estimatedDailyCostUsd: number | null | undefined,
  thresholdDailyUsd: number | null | undefined
): {
  level: "normal" | "warning" | "exceeded";
  label: string;
  utilizationPct: number;
} {
  const cost =
    typeof estimatedDailyCostUsd === "number" &&
    Number.isFinite(estimatedDailyCostUsd) &&
    estimatedDailyCostUsd > 0
      ? estimatedDailyCostUsd
      : 0;
  const threshold =
    typeof thresholdDailyUsd === "number" &&
    Number.isFinite(thresholdDailyUsd) &&
    thresholdDailyUsd > 0
      ? thresholdDailyUsd
      : 50;

  const pct = Math.round((cost / threshold) * 100);
  if (cost >= threshold) {
    return { level: "exceeded", label: "Threshold Exceeded", utilizationPct: pct };
  }
  if (cost >= threshold * 0.8) {
    return { level: "warning", label: "Approaching Limit", utilizationPct: pct };
  }
  return { level: "normal", label: "Normal Range", utilizationPct: pct };
}

/**
 * Extracts safe job context from `job_applications` JSONB `metadata` & `filled_fields`
 * (matching live schema where `job_title`, `company_name`, `job_description`, and `job_id`
 * are NOT top-level columns on `public.job_applications`).
 */
export function buildJobApplicationContextSummary(app: {
  id?: string | null;
  status?: string | null;
  crm_stage?: string | null;
  metadata?: Record<string, unknown> | null;
  filled_fields?: unknown;
} | null | undefined): {
  title: string;
  company: string;
  location: string | null;
  status: string;
  jobDescriptionLength: number;
  applicationAnswersCount: number;
} {
  const meta =
    app?.metadata && typeof app.metadata === "object" && !Array.isArray(app.metadata)
      ? app.metadata
      : {};

  const pickString = (...keys: string[]): string | null => {
    for (const k of keys) {
      const val = meta[k];
      if (typeof val === "string" && val.trim().length > 0) {
        return val.trim();
      }
    }
    return null;
  };

  const description = pickString("description", "job_description", "jobDescription") || "";

  let answersCount = 0;
  if (Array.isArray(app?.filled_fields)) {
    answersCount = app.filled_fields.length;
  } else if (
    app?.filled_fields &&
    typeof app.filled_fields === "object"
  ) {
    answersCount = Object.keys(app.filled_fields as Record<string, unknown>).length;
  }

  return {
    title: pickString("title", "job_title", "jobTitle", "role") || "Target Position",
    company: pickString("company", "company_name", "companyName") || "Company",
    location: pickString("location", "job_location"),
    status: app?.crm_stage || app?.status || "Applied",
    jobDescriptionLength: description.length,
    applicationAnswersCount: answersCount,
  };
}
