import {
  PLAN_PRICING_MONTHLY_USD,
  PLAN_PRODUCT_IDS,
  isSubscriptionExpired,
  resolvePlanTier,
  type PlanTier,
} from "@/config/planCatalog";

const ALLOWED_LIVE_CHECKOUT_PRODUCTS = new Set<string>([
  PLAN_PRODUCT_IDS.pro.live,
  PLAN_PRODUCT_IDS.unlimited.live,
]);

export type MappedSubscriptionStatus = "active" | "trialing" | "past_due" | "canceled";
export type PaidPlanTier = "pro" | "unlimited";

export interface ExistingSubscriptionSnapshot {
  plan_id?: string | null;
  status?: string | null;
  current_period_end?: string | null;
  dodo_subscription_id?: string | null;
  payment_provider?: string | null;
}

export interface CheckoutEligibilityResult {
  allowed: boolean;
  code?: "ALREADY_ON_PLAN" | "USE_CHANGE_PLAN" | "MANAGED_BY_EXTERNAL_STORE";
  message?: string;
  currentTier?: PlanTier;
  targetTier?: PlanTier;
  existingSubscriptionId?: string | null;
}

export interface WebhookSubscriptionState {
  status: MappedSubscriptionStatus;
  cancelAtPeriodEnd: boolean;
  shouldRevokeImmediately: boolean;
}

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
 * Extracts a raw product ID from a Dodo payment or subscription object.
 */
export function extractProductIdFromDodoRecord(record: any): string | null {
  if (!record || typeof record !== "object") return null;
  if (typeof record.product_id === "string" && record.product_id.trim()) {
    return record.product_id.trim();
  }
  if (
    Array.isArray(record.product_cart) &&
    typeof record.product_cart[0]?.product_id === "string" &&
    record.product_cart[0].product_id.trim()
  ) {
    return record.product_cart[0].product_id.trim();
  }
  return null;
}

/**
 * Strictly resolves a paid plan tier (`"pro"` or `"unlimited"`) from a Dodo record.
 * Returns `null` if the product ID is missing or unrecognized instead of blindly defaulting to `"pro"`.
 */
export function resolvePaidPlanTierFromDodoRecord(record: any): PaidPlanTier | null {
  const rawProductId = extractProductIdFromDodoRecord(record);
  if (!rawProductId) return null;
  const resolved = resolvePlanTier(rawProductId);
  return resolved === "pro" || resolved === "unlimited" ? resolved : null;
}

/**
 * Checks whether a Dodo payment has any succeeded refund or active/lost dispute.
 */
export function isPaymentRevokedOrDisputed(payment: any): boolean {
  if (!payment || typeof payment !== "object") return true;

  const refundStatus = String(payment.refund_status || "").trim().toLowerCase();
  if (refundStatus === "full" || refundStatus === "partial" || refundStatus === "succeeded") {
    return true;
  }

  if (Array.isArray(payment.refunds)) {
    const hasSucceededRefund = payment.refunds.some((r: any) => {
      const st = String(r?.status || "").trim().toLowerCase();
      return st === "succeeded" || st === "completed";
    });
    if (hasSucceededRefund) return true;
  }

  if (Array.isArray(payment.disputes)) {
    const hasBadDispute = payment.disputes.some((d: any) => {
      const st = String(d?.dispute_status || d?.status || "").trim().toLowerCase();
      return (
        st === "dispute_opened" ||
        st === "opened" ||
        st === "dispute_lost" ||
        st === "lost" ||
        st === "dispute_accepted" ||
        st === "accepted" ||
        st === "dispute_challenged" ||
        st === "challenged"
      );
    });
    if (hasBadDispute) return true;
  }

  return false;
}

/**
 * Determines whether a standalone Dodo payment (without a resolvable active subscription yet)
 * is genuinely fresh and un-revoked. Prevents stale historical payments from resurrecting canceled plans.
 */
export function isFreshUnrevokedCheckoutPayment(
  payment: any,
  now: Date = new Date(),
  maxAgeMs: number = 24 * 60 * 60 * 1000
): boolean {
  if (!payment || String(payment.status || "").trim().toLowerCase() !== "succeeded") {
    return false;
  }
  if (isPaymentRevokedOrDisputed(payment)) {
    return false;
  }
  if (!payment.created_at) return false;
  const createdMs = new Date(payment.created_at).getTime();
  if (!Number.isFinite(createdMs)) return false;
  const ageMs = now.getTime() - createdMs;
  return ageMs >= -5 * 60 * 1000 && ageMs <= maxAgeMs;
}

/**
 * Evaluates whether a user may start a brand-new Dodo checkout session or should use
 * in-place plan switching (`change-plan`) to avoid double-billing.
 */
export function evaluateCheckoutEligibility(
  existingSub: ExistingSubscriptionSnapshot | null | undefined,
  targetProductId: string,
  now: Date = new Date()
): CheckoutEligibilityResult {
  const targetTier = resolvePlanTier(targetProductId);
  if (!existingSub) {
    return { allowed: true, currentTier: "free", targetTier };
  }

  const currentTier = resolvePlanTier(
    existingSub.plan_id,
    existingSub.status,
    existingSub.current_period_end,
    now
  );

  if (currentTier === "free") {
    return { allowed: true, currentTier, targetTier };
  }

  if (currentTier === targetTier) {
    return {
      allowed: false,
      code: "ALREADY_ON_PLAN",
      currentTier,
      targetTier,
      message: "You already have an active subscription on this plan.",
    };
  }

  const provider = String(existingSub.payment_provider || "").trim().toLowerCase();
  if (provider === "apple_iap" || provider === "google_play" || provider === "revenuecat") {
    return {
      allowed: false,
      code: "MANAGED_BY_EXTERNAL_STORE",
      currentTier,
      targetTier,
      message:
        "Your current subscription is billed through Apple App Store or Google Play. Please manage or switch plans from your mobile store subscription settings to avoid double-billing.",
    };
  }

  if (existingSub.dodo_subscription_id) {
    return {
      allowed: false,
      code: "USE_CHANGE_PLAN",
      currentTier,
      targetTier,
      existingSubscriptionId: existingSub.dodo_subscription_id,
      message:
        "You already have an active subscription. Use instant plan switching so your billing is prorated without creating a duplicate charge.",
    };
  }

  return { allowed: true, currentTier, targetTier };
}

/**
 * Sanitizes an optional Customer Portal return URL for both Web paths and Mobile deep-links.
 * Because Dodo Customer Portal expects an HTTPS return URL, allowlisted mobile deep-links
 * are safely bounced through `/payment-callback?portal_return=1&redirect_to_mobile=...`.
 */
export function sanitizePortalReturnUrl(
  rawReturnUrl: string | null | undefined,
  siteUrl: string,
  allowExpInDev = process.env.NODE_ENV !== "production"
): string {
  const fallback = `${siteUrl}/dashboard/billing`;
  if (!rawReturnUrl || typeof rawReturnUrl !== "string") return fallback;

  const safeMobile = sanitizeMobileCallbackUrl(rawReturnUrl, allowExpInDev);
  if (safeMobile) {
    return `${siteUrl}/payment-callback?portal_return=1&redirect_to_mobile=${encodeURIComponent(safeMobile)}`;
  }

  const safePath = sanitizeWebRedirectPath(rawReturnUrl, "/dashboard/billing");
  return `${siteUrl}${safePath}`;
}

/**
 * Maps Dodo Payments subscription statuses and webhook event types to canonical DB status values.
 * Ensures delinquent (`on_hold`, `failed`) and terminated (`expired`, `refund.succeeded`, `dispute.lost`)
 * events cleanly revoke active paid access.
 */
export function mapDodoSubscriptionStatus(
  rawStatus?: string | null,
  eventType?: string | null
): MappedSubscriptionStatus {
  const evt = String(eventType || "").trim().toLowerCase();
  if (
    evt === "refund.succeeded" ||
    evt === "dispute.opened" ||
    evt === "dispute.lost" ||
    evt === "dispute.accepted" ||
    evt === "subscription.expired"
  ) {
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
 * Computes canonical subscription status + `cancelAtPeriodEnd` state for webhook events.
 * Preserves paid access until `next_billing_date` when a customer schedules cancellation at period end
 * (`cancel_at_next_billing_date = true` while subscription is still active and not expired).
 */
export function resolveWebhookSubscriptionState(
  eventData: any,
  eventType: string,
  now: Date = new Date()
): WebhookSubscriptionState {
  const evt = String(eventType || "").trim().toLowerCase();
  const rawStatus = String(eventData?.status || "").trim().toLowerCase();
  const cancelAtNextBilling = Boolean(eventData?.cancel_at_next_billing_date);
  const nextBillingDate = eventData?.next_billing_date || null;

  if (
    evt === "refund.succeeded" ||
    evt === "dispute.opened" ||
    evt === "dispute.lost" ||
    evt === "dispute.accepted" ||
    evt === "subscription.expired"
  ) {
    return { status: "canceled", cancelAtPeriodEnd: false, shouldRevokeImmediately: true };
  }

  if (evt === "subscription.canceled" || evt === "subscription.cancelled") {
    // Only preserve access if Dodo explicitly marks the subscription active with cancel_at_next_billing_date
    // and the billing period end has not passed.
    if (
      cancelAtNextBilling &&
      (rawStatus === "active" || rawStatus === "trialing") &&
      nextBillingDate &&
      !isSubscriptionExpired(nextBillingDate, now)
    ) {
      return {
        status: rawStatus === "trialing" ? "trialing" : "active",
        cancelAtPeriodEnd: true,
        shouldRevokeImmediately: false,
      };
    }
    return { status: "canceled", cancelAtPeriodEnd: false, shouldRevokeImmediately: true };
  }

  if (evt === "subscription.on_hold" || evt === "subscription.failed" || evt === "payment.failed") {
    return { status: "past_due", cancelAtPeriodEnd: false, shouldRevokeImmediately: false };
  }

  const mapped = mapDodoSubscriptionStatus(rawStatus, evt);
  return {
    status: mapped,
    cancelAtPeriodEnd: (mapped === "active" || mapped === "trialing") && cancelAtNextBilling,
    shouldRevokeImmediately: mapped === "canceled",
  };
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
