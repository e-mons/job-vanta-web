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
 * Free (Starter) accounts cannot apply for jobs (0 AI auto-applies, 0 manual applies);
 * users must subscribe to Job Hunter Pro or Career Accelerator to submit applications.
 */
export const DEFAULT_SYSTEM_QUOTAS = {
  id: "global",
  free_daily_ai_applies: 0, // Free tier cannot submit automated applications
  pro_daily_ai_applies: 10, // Daily AI auto-applies on Pro (~300/mo)
  unlimited_daily_ai_applies: 35, // Daily fair-use AI auto-applies on Accelerator (~1,050/mo)
  free_daily_manual_applies: 0, // Free tier cannot submit manual applications
  pro_daily_manual_applies: 20, // Daily manual applies on Pro (~600/mo)
  unlimited_daily_manual_applies: 100, // Unlimited manual applies (100/day anti-abuse cap)
  free_max_resumes: 1,
  pro_max_resumes: 5,
  free_trial_qa_sessions: 1,
  ai_kill_switch: false,
} as const;

/**
 * 24-hour grace window past `current_period_end` to tolerate delayed renewal webhooks
 * before automatically downgrading an expired subscription to `free`.
 */
export const SUBSCRIPTION_EXPIRY_GRACE_MS = 24 * 60 * 60 * 1000;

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

export function isSubscriptionExpired(
  currentPeriodEnd?: string | Date | null,
  now: Date = new Date()
): boolean {
  if (!currentPeriodEnd) return false;
  const parsedMs =
    currentPeriodEnd instanceof Date
      ? currentPeriodEnd.getTime()
      : new Date(currentPeriodEnd).getTime();
  if (!Number.isFinite(parsedMs)) return false;
  return parsedMs < now.getTime() - SUBSCRIPTION_EXPIRY_GRACE_MS;
}

/**
 * Maps any raw `plan_id` (Dodo live product ID, legacy product ID, or slug)
 * into a canonical `PlanTier`.
 *
 * When `status` is provided, inactive/canceled subscriptions always resolve to `"free"`.
 * When `currentPeriodEnd` is provided, subscriptions expired beyond the 24-hour renewal
 * webhook grace window also resolve to `"free"`.
 */
export function resolvePlanTier(
  planId?: string | null,
  status?: string | null,
  currentPeriodEnd?: string | Date | null,
  now: Date = new Date()
): PlanTier {
  if (status !== undefined && !isActiveSubscriptionStatus(status)) {
    return "free";
  }

  if (currentPeriodEnd !== undefined && isSubscriptionExpired(currentPeriodEnd, now)) {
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
