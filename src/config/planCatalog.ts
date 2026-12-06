/**
 * Canonical Single Source of Truth for JobVanta Subscription Plans,
 * Dodo Payments Product IDs (live + legacy), Pricing, and Default Quotas.
 *
 * All API routes, webhooks, admin financials, and client stores MUST derive
 * plan tiers, prices, and quota defaults from this module.
 */

export type PlanTier = "free" | "pro" | "unlimited";

export const PLAN_PRODUCT_IDS = {
  pro: {
    live: "pdt_0NqOH0eHaZwO6jYa8QIrG",
    legacy: ["pdt_0Newfu26VwAPCKJBoT8z5"],
  },
  unlimited: {
    live: "pdt_0NqOHdBLk0mXOwlVKsvuu",
    legacy: ["pdt_0NewgKeXYMkBEofXpxy9Z"],
  },
} as const;

export const PLAN_PRICING_MONTHLY_USD: Record<PlanTier, number> = {
  free: 0,
  pro: 19,
  unlimited: 49,
};

export const PLAN_DISPLAY_NAMES: Record<PlanTier, string> = {
  free: "Starter",
  pro: "Job Hunter Pro",
  unlimited: "Career Accelerator",
};

/**
 * Canonical fallback quotas matching the live `system_quotas` (`id = 'global'`) row.
 * Note: For `free` tier, `free_daily_ai_applies` is enforced as a LIFETIME TRIAL cap
 * (3 total free AI auto-applies), matching the Starter plan copy.
 */
export const DEFAULT_SYSTEM_QUOTAS = {
  id: "global",
  free_daily_ai_applies: 3, // Lifetime trial AI auto-applies on Starter
  pro_daily_ai_applies: 15, // Daily AI auto-applies on Pro
  unlimited_daily_ai_applies: 50, // Daily fair-use AI auto-applies on Accelerator
  free_max_resumes: 1,
  pro_max_resumes: 5,
  free_trial_qa_sessions: 1,
  ai_kill_switch: false,
} as const;

const ACTIVE_SUBSCRIPTION_STATUSES = new Set(["active", "trialing"]);

const UNLIMITED_IDENTIFIERS = new Set<string>([
  "unlimited",
  "enterprise",
  "accelerator",
  "career_accelerator",
  PLAN_PRODUCT_IDS.unlimited.live.toLowerCase(),
  ...PLAN_PRODUCT_IDS.unlimited.legacy.map((id) => id.toLowerCase()),
]);

const PRO_IDENTIFIERS = new Set<string>([
  "pro",
  "job_hunter_pro",
  PLAN_PRODUCT_IDS.pro.live.toLowerCase(),
  ...PLAN_PRODUCT_IDS.pro.legacy.map((id) => id.toLowerCase()),
]);

export function isActiveSubscriptionStatus(status?: string | null): boolean {
  if (!status) return false;
  return ACTIVE_SUBSCRIPTION_STATUSES.has(status.trim().toLowerCase());
}

/**
 * Maps any raw `plan_id` (Dodo live product ID, legacy product ID, or slug)
 * into a canonical `PlanTier`.
 *
 * When `status` is provided, inactive/canceled subscriptions always resolve to `"free"`.
 */
export function resolvePlanTier(
  planId?: string | null,
  status?: string | null
): PlanTier {
  if (status !== undefined && !isActiveSubscriptionStatus(status)) {
    return "free";
  }

  const normalized = (planId || "").trim().toLowerCase();
  if (!normalized || normalized === "free" || normalized === "starter") {
    return "free";
  }

  if (UNLIMITED_IDENTIFIERS.has(normalized) || normalized.includes("unlimited")) {
    return "unlimited";
  }

  if (PRO_IDENTIFIERS.has(normalized) || normalized.includes("pro")) {
    return "pro";
  }

  return "free";
}

/**
 * Normalizes a raw Dodo product ID or slug before storing it in `subscriptions.plan_id`.
 * Falls back to `"pro"` only if `fallbackTier` is explicitly provided.
 */
export function normalizePlanIdForStorage(
  rawPlanId?: string | null,
  fallbackTier: PlanTier = "free"
): PlanTier {
  const resolved = resolvePlanTier(rawPlanId);
  if (resolved !== "free") return resolved;
  const trimmed = (rawPlanId || "").trim().toLowerCase();
  if (trimmed === "free" || trimmed === "starter" || !trimmed) {
    return fallbackTier;
  }
  return fallbackTier;
}

export function isPaidPlanTier(tier: PlanTier): boolean {
  return tier === "pro" || tier === "unlimited";
}

export function getPlanMonthlyPrice(
  planIdOrTier?: string | null,
  status?: string | null
): number {
  const tier = resolvePlanTier(planIdOrTier, status);
  return PLAN_PRICING_MONTHLY_USD[tier];
}

export function getPlanDisplayName(tier: PlanTier): string {
  return PLAN_DISPLAY_NAMES[tier];
}
