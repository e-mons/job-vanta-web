import {
  PLAN_PRICING_MONTHLY_USD,
  PLAN_PRODUCT_IDS,
  resolvePlanTier,
  type PlanTier,
} from "@/config/planCatalog";

const ALLOWED_LIVE_CHECKOUT_PRODUCTS = new Set<string>([
  PLAN_PRODUCT_IDS.pro.live,
  PLAN_PRODUCT_IDS.unlimited.live,
]);

export type MappedSubscriptionStatus = "active" | "trialing" | "past_due" | "canceled";

export interface PromoCodeRecord {
  id?: string;
  code: string;
  discount_type: "percentage" | "fixed_amount" | string;
  discount_value: number | string;
  plan_id: string;
  max_redemptions?: number | null;
  redemptions_count?: number | null;
  is_active: boolean;
  expires_at?: string | null;
}

export interface PromoValidationResult {
  valid: boolean;
  reason?:
    | "not_found"
    | "inactive"
    | "expired"
    | "max_redemptions_reached"
    | "plan_mismatch";
  message: string;
  code?: string;
  discountType?: "percentage" | "fixed_amount";
  discountValue?: number;
  discountLabel?: string;
  originalPriceUsd?: number;
  discountedPriceUsd?: number;
}

/**
 * Only canonical live Dodo Payments product IDs may be passed into checkout creation.
 */
export function isAllowedCheckoutProductId(productId: unknown): productId is string {
  if (typeof productId !== "string") return false;
  return ALLOWED_LIVE_CHECKOUT_PRODUCTS.has(productId.trim());
}

/**
 * Prevents open redirects on Web post-payment paths.
 */
export function sanitizeWebRedirectPath(raw?: string | null, fallback = "/dashboard"): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\r\n\t]/.test(trimmed) ||
    trimmed.toLowerCase().includes("javascript:")
  ) {
    return fallback;
  }
  return trimmed.slice(0, 300);
}

/**
 * Strictly validates mobile post-checkout deep link callbacks.
 * Only permits `jobvanta://` (and `exp://` outside production).
 * Blocks arbitrary `https://evil.com/subscription` open redirects.
 */
export function sanitizeMobileCallbackUrl(
  raw?: string | null,
  allowExpInDev = process.env.NODE_ENV !== "production"
): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500 || /[\r\n\t]/.test(trimmed)) return null;

  const lower = trimmed.toLowerCase();
  if (lower.startsWith("jobvanta://")) {
    return trimmed;
  }
  if (allowExpInDev && lower.startsWith("exp://")) {
    return trimmed;
  }
  return null;
}

/**
 * Resolves a trusted base site URL for payment/portal return callbacks.
 * Prefers `NEXT_PUBLIC_SITE_URL` over client-spoofable headers.
 */
export function resolveTrustedSiteUrl(req?: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fallback below
    }
  }

  if (req) {
    const hostHeader = req.headers.get("x-forwarded-host") || req.headers.get("host");
    const protoHeader = req.headers.get("x-forwarded-proto") || "https";
    if (hostHeader && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(hostHeader.trim())) {
      return `${protoHeader === "http" ? "http" : "https"}://${hostHeader.trim()}`;
    }
  }

  return "http://localhost:3000";
}

/**
 * Strict ownership check for Dodo payment / subscription objects before syncing to a user.
 * Prevents IDOR claims on records missing `metadata.userId` or belonging to another account.
 */
export function doesDodoRecordBelongToUser(
  record: any,
  userId: string,
  userEmail?: string | null
): boolean {
  if (!record || !userId) return false;
  const metaUserId =
    typeof record?.metadata?.userId === "string" ? record.metadata.userId.trim() : "";
  if (metaUserId) {
    return metaUserId === userId;
  }

  // Only allow email match when metadata.userId is absent AND both emails are verified non-empty strings
  const recordEmail =
    typeof record?.customer?.email === "string"
      ? record.customer.email.trim().toLowerCase()
      : typeof record?.customer_email === "string"
        ? record.customer_email.trim().toLowerCase()
        : "";
  const cleanUserEmail = typeof userEmail === "string" ? userEmail.trim().toLowerCase() : "";

  return Boolean(recordEmail && cleanUserEmail && recordEmail === cleanUserEmail);
}

/**
 * Maps Dodo Payments subscription statuses and webhook event types to canonical DB status values.
 * Ensures delinquent (`on_hold`, `failed`) and terminated (`expired`, `refund.succeeded`) events
 * cleanly revoke active paid access.
 */
export function mapDodoSubscriptionStatus(
  rawStatus?: string | null,
  eventType?: string | null
): MappedSubscriptionStatus {
  const evt = String(eventType || "").trim().toLowerCase();
  if (evt === "refund.succeeded" || evt === "dispute.opened" || evt === "subscription.expired") {
    return "canceled";
  }
  if (evt === "subscription.canceled" || evt === "subscription.cancelled") {
    return "canceled";
  }
  if (evt === "subscription.on_hold" || evt === "subscription.failed" || evt === "payment.failed") {
    return "past_due";
  }

  const normalized = String(rawStatus || "").trim().toLowerCase();
  switch (normalized) {
    case "active":
      return "active";
    case "trialing":
      return "trialing";
    case "on_hold":
    case "past_due":
    case "failed":
    case "unpaid":
    case "pending":
      return "past_due";
    case "canceled":
    case "cancelled":
    case "expired":
    case "refunded":
    default:
      return "canceled";
  }
}

/**
 * Validates a `public.promo_codes` record against active state, expiry, redemption cap, and plan tier.
 */
export function validatePromoCodeRecord(
  promo: PromoCodeRecord | null | undefined,
  targetTierOrProductId: string,
  now: Date = new Date()
): PromoValidationResult {
  if (!promo) {
    return {
      valid: false,
      reason: "not_found",
      message: "Promo code not found.",
    };
  }

  if (!promo.is_active) {
    return {
      valid: false,
      reason: "inactive",
      message: "This promo code is no longer active.",
    };
  }

  if (promo.expires_at) {
    const expMs = new Date(promo.expires_at).getTime();
    if (Number.isFinite(expMs) && expMs <= now.getTime()) {
      return {
        valid: false,
        reason: "expired",
        message: "This promo code has expired.",
      };
    }
  }

  const maxRedemptions =
    typeof promo.max_redemptions === "number" ? promo.max_redemptions : null;
  const usedCount = Number(promo.redemptions_count || 0);
  if (maxRedemptions !== null && usedCount >= maxRedemptions) {
    return {
      valid: false,
      reason: "max_redemptions_reached",
      message: "This promo code has reached its redemption limit.",
    };
  }

  const targetTier: PlanTier = resolvePlanTier(targetTierOrProductId);
  const promoPlan = String(promo.plan_id || "all").trim().toLowerCase();
  if (promoPlan !== "all" && promoPlan !== targetTier) {
    return {
      valid: false,
      reason: "plan_mismatch",
      message:
        promoPlan === "unlimited"
          ? "This promo code only applies to the Career Accelerator plan."
          : "This promo code only applies to the Job Hunter Pro plan.",
    };
  }

  const originalPriceUsd = PLAN_PRICING_MONTHLY_USD[targetTier] ?? 0;
  const discountValue = Number(promo.discount_value || 0);
  const discountType = promo.discount_type === "fixed_amount" ? "fixed_amount" : "percentage";

  const discountedPriceUsd =
    discountType === "percentage"
      ? Math.max(0, Number((originalPriceUsd * (1 - Math.min(100, discountValue) / 100)).toFixed(2)))
      : Math.max(0, Number((originalPriceUsd - discountValue).toFixed(2)));

  const discountLabel =
    discountType === "percentage" ? `${discountValue}% OFF` : `$${discountValue} OFF`;

  return {
    valid: true,
    code: promo.code.trim().toUpperCase(),
    discountType,
    discountValue,
    discountLabel,
    originalPriceUsd,
    discountedPriceUsd,
    message: `${discountLabel} applied!`,
  };
}
