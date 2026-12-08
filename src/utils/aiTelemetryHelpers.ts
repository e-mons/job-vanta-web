import { z } from "zod";

export const AI_USAGE_FEATURES = [
  "resume_parse",
  "resume_generate",
  "resume_analyze",
  "resume_optimize",
  "resume_improve",
  "cover_letter",
  "job_compatibility",
  "career_coach",
  "interview_qa",
  "voice_practice",
  "support_chat",
  "auto_apply",
  "other",
] as const;

export type AIUsageFeature = (typeof AI_USAGE_FEATURES)[number];

export type TelemetryCostBucket =
  | "resumeOptimization"
  | "coverLetters"
  | "voicePractice"
  | "interviewQa";

/**
 * Estimates Gemini API USD cost from real token usage metadata using per-model pricing tiers.
 * Safely clamps invalid/negative counts to 0 and returns a 6-decimal USD value.
 */
export function estimateGeminiCostUsd(
  modelName: string | null | undefined,
  promptTokens: number | null | undefined,
  completionTokens: number | null | undefined
): number {
  const safePrompt =
    typeof promptTokens === "number" && Number.isFinite(promptTokens) && promptTokens > 0
      ? promptTokens
      : 0;
  const safeCompletion =
    typeof completionTokens === "number" &&
    Number.isFinite(completionTokens) &&
    completionTokens > 0
      ? completionTokens
      : 0;

  if (safePrompt === 0 && safeCompletion === 0) return 0;

  const normalized = (modelName || "").trim().toLowerCase();

  let inputPerMillion = 0.10;
  let outputPerMillion = 0.40;

  if (normalized.includes("lite")) {
    inputPerMillion = 0.075;
    outputPerMillion = 0.30;
  } else if (normalized.includes("pro")) {
    inputPerMillion = 1.25;
    outputPerMillion = 5.0;
  }

  const usd =
    (safePrompt / 1_000_000) * inputPerMillion +
    (safeCompletion / 1_000_000) * outputPerMillion;

  return Number(usd.toFixed(6));
}

/**
 * Maps any feature slug from either `qa_generation_logs` or `ai_usage_logs`
 * into the 4 executive AI cost distribution buckets.
 */
export function classifyTelemetryFeatureBucket(
  feature: string | null | undefined
): TelemetryCostBucket {
  const feat = (feature || "").trim().toLowerCase();
  if (
    feat.includes("resume") ||
    feat.includes("analyze") ||
    feat.includes("optimize") ||
    feat.includes("ats") ||
    feat.includes("compatibility") ||
    feat.includes("auto_apply")
  ) {
    return "resumeOptimization";
  }
  if (feat.includes("cover") || feat.includes("letter")) {
    return "coverLetters";
  }
  if (
    feat.includes("voice") ||
    feat.includes("audio") ||
    feat.includes("speech") ||
    feat.includes("practice")
  ) {
    return "voicePractice";
  }
  return "interviewQa";
}

/**
 * Strict Zod schema for `POST /api/admin/system/quotas`.
 * Prevents mass-assignment and enforces safe operational bounds for every quota field.
 */
export const systemQuotasUpdateSchema = z
  .object({
    free_daily_ai_applies: z.coerce.number().int().min(0).max(50).optional(),
    pro_daily_ai_applies: z.coerce.number().int().min(1).max(200).optional(),
    unlimited_daily_ai_applies: z.coerce.number().int().min(10).max(500).optional(),
    free_daily_manual_applies: z.coerce.number().int().min(0).max(50).optional(),
    pro_daily_manual_applies: z.coerce.number().int().min(1).max(500).optional(),
    unlimited_daily_manual_applies: z.coerce.number().int().min(10).max(1000).optional(),
    free_max_resumes: z.coerce.number().int().min(1).max(20).optional(),
    pro_max_resumes: z.coerce.number().int().min(1).max(50).optional(),
    ai_kill_switch: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: "At least one quota or kill-switch field must be provided.",
  });

export type SystemQuotasUpdateInput = z.infer<typeof systemQuotasUpdateSchema>;
