import crypto from "crypto";
import { isSubscriptionExpired, resolvePlanTier, type PlanTier } from "@/config/planCatalog";
import type { MappedSubscriptionStatus, PaidPlanTier } from "@/utils/billingHelpers";

export type RevenueCatPaymentProvider = "apple_iap" | "google_play" | "revenuecat";

export interface RevenueCatProductConfig {
  proProductIds: string[];
  unlimitedProductIds: string[];
  proEntitlementIds: string[];
  unlimitedEntitlementIds: string[];
}

export interface RevenueCatWebhookEvent {
  id?: string;
  type?: string;
  app_user_id?: string;
  original_app_user_id?: string;
  aliases?: string[];
  product_id?: string;
  new_product_id?: string;
  entitlement_id?: string | null;
  entitlement_ids?: string[] | null;
  store?: string;
  environment?: string;
  period_type?: string;
  purchased_at_ms?: number | null;
  expiration_at_ms?: number | null;
  grace_period_expiration_at_ms?: number | null;
  cancel_reason?: string | null;
  expiration_reason?: string | null;
  transaction_id?: string | null;
  original_transaction_id?: string | null;
}

export interface RevenueCatWebhookTransition {
  action: "upsert_active" | "update_status" | "ignore";
  planTier: PaidPlanTier | null;
  status: MappedSubscriptionStatus;
  cancelAtPeriodEnd: boolean;
  paymentProvider: RevenueCatPaymentProvider;
  currentPeriodEnd: string | null;
  externalSubscriptionId: string | null;
  revenueCatCustomerId: string | null;
  shouldNotify?: "plan_changed" | "cancel_scheduled" | "canceled" | "billing_issue" | "refunded";
}

export interface ExistingSubForCrossProviderCheck {
  plan_id?: string | null;
  status?: string | null;
  current_period_end?: string | null;
  payment_provider?: string | null;
  external_subscription_id?: string | null;
}

export interface RevenueCatSubscriberSyncState {
  hasActiveEntitlement: boolean;
  planTier: PaidPlanTier | null;
  status: MappedSubscriptionStatus;
  cancelAtPeriodEnd: boolean;
  paymentProvider: RevenueCatPaymentProvider;
  currentPeriodEnd: string | null;
  externalSubscriptionId: string | null;
  rawProductId: string | null;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DEFAULT_PRO_PRODUCT_IDS = [
  "jobvanta_pro_monthly",
  "com.jobvanta.app.pro.monthly",
  "pro_monthly",
];

const DEFAULT_UNLIMITED_PRODUCT_IDS = [
  "jobvanta_accelerator_monthly",
  "jobvanta_unlimited_monthly",
  "com.jobvanta.app.accelerator.monthly",
  "accelerator_monthly",
  "unlimited_monthly",
];

const DEFAULT_PRO_ENTITLEMENT_IDS = ["pro", "job_hunter_pro"];
const DEFAULT_UNLIMITED_ENTITLEMENT_IDS = ["unlimited", "accelerator", "career_accelerator"];

function parseCsvEnv(value?: string | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Strips Google Play Billing v5+ `:base-plan-id` suffix (e.g. `jobvanta_pro_monthly:monthly` -> `jobvanta_pro_monthly`)
 * so exact product ID matching works uniformly across Apple StoreKit and Google Play Billing.
 */
export function normalizeStoreProductId(raw?: string | null): string {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim().toLowerCase();
  const colonIdx = trimmed.indexOf(":");
  return colonIdx > 0 ? trimmed.slice(0, colonIdx) : trimmed;
}

export function getRevenueCatProductConfig(): RevenueCatProductConfig {
  return {
    proProductIds: Array.from(
      new Set([
        ...DEFAULT_PRO_PRODUCT_IDS,
        ...parseCsvEnv(process.env.REVENUECAT_PRODUCT_PRO),
        ...parseCsvEnv(process.env.EXPO_PUBLIC_REVENUECAT_PRODUCT_PRO),
      ])
    ),
    unlimitedProductIds: Array.from(
      new Set([
        ...DEFAULT_UNLIMITED_PRODUCT_IDS,
        ...parseCsvEnv(process.env.REVENUECAT_PRODUCT_UNLIMITED),
        ...parseCsvEnv(process.env.EXPO_PUBLIC_REVENUECAT_PRODUCT_UNLIMITED),
      ])
    ),
    proEntitlementIds: Array.from(
      new Set([
        ...DEFAULT_PRO_ENTITLEMENT_IDS,
        ...parseCsvEnv(process.env.REVENUECAT_ENTITLEMENT_PRO),
        ...parseCsvEnv(process.env.EXPO_PUBLIC_REVENUECAT_ENTITLEMENT_PRO),
      ])
    ),
    unlimitedEntitlementIds: Array.from(
      new Set([
        ...DEFAULT_UNLIMITED_ENTITLEMENT_IDS,
        ...parseCsvEnv(process.env.REVENUECAT_ENTITLEMENT_UNLIMITED),
        ...parseCsvEnv(process.env.EXPO_PUBLIC_REVENUECAT_ENTITLEMENT_UNLIMITED),
      ])
    ),
  };
}

/**
 * Constant-time authorization header verification for RevenueCat webhooks.
 * Supports both `Authorization: Bearer <secret>` and raw `Authorization: <secret>` formats
 * configured in RevenueCat's webhook dashboard.
 */
export function verifyRevenueCatWebhookAuth(
  authHeader: string | null | undefined,
  expectedSecret: string | null | undefined
): boolean {
  const secret = (expectedSecret || "").trim();
  const rawHeader = (authHeader || "").trim();
  if (!secret || !rawHeader) return false;

  const candidate = rawHeader.toLowerCase().startsWith("bearer ")
    ? rawHeader.slice(7).trim()
    : rawHeader;

  const secretBuf = Buffer.from(secret, "utf8");
  const candidateBuf = Buffer.from(candidate, "utf8");
  if (secretBuf.length !== candidateBuf.length) return false;

  return crypto.timingSafeEqual(secretBuf, candidateBuf);
}

/**
 * Maps RevenueCat `store` strings (`APP_STORE`, `PLAY_STORE`, etc.) to canonical DB `payment_provider` values.
 */
export function mapRevenueCatStoreToProvider(store?: string | null): RevenueCatPaymentProvider {
  const normalized = String(store || "").trim().toLowerCase();
  if (normalized === "app_store" || normalized === "mac_app_store") {
    return "apple_iap";
  }
  if (normalized === "play_store" || normalized === "amazon") {
    return "google_play";
  }
  return "revenuecat";
}

export function isValidUuid(value?: string | null): boolean {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

/**
 * Extracts the Supabase `auth.users.id` UUID from a RevenueCat webhook event.
 * Ignores anonymous `$RCAnonymousID:...` identifiers.
 */
export function extractRevenueCatUserId(event: RevenueCatWebhookEvent): string | null {
  const candidates: Array<string | undefined> = [
    event.app_user_id,
    event.original_app_user_id,
    ...(Array.isArray(event.aliases) ? event.aliases : []),
  ];

  for (const candidate of candidates) {
    if (typeof candidate === "string" && isValidUuid(candidate)) {
      return candidate.trim();
    }
  }
  return null;
}

/**
 * Strictly resolves a paid tier (`"pro"` | `"unlimited"`) from RevenueCat entitlement IDs and/or
 * App Store / Google Play product IDs. Never blindly guesses `"pro"` on unrecognized IDs.
 * When both entitlements/products are present, `"unlimited"` takes precedence over `"pro"`.
 */
export function resolvePaidTierFromRevenueCatIdentifiers(
  params: {
    entitlementIds?: Array<string | null | undefined>;
    productIds?: Array<string | null | undefined>;
  },
  config: RevenueCatProductConfig = getRevenueCatProductConfig()
): PaidPlanTier | null {
  const entSet = new Set(
    (params.entitlementIds || [])
      .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      .map((x) => x.trim().toLowerCase())
  );

  const prodList = (params.productIds || [])
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    .map((x) => normalizeStoreProductId(x));

  // Highest tier wins if both are active
  for (const ent of entSet) {
    if (config.unlimitedEntitlementIds.includes(ent)) return "unlimited";
  }
  for (const prod of prodList) {
    if (config.unlimitedProductIds.includes(prod)) return "unlimited";
  }

  for (const ent of entSet) {
    if (config.proEntitlementIds.includes(ent)) return "pro";
  }
  for (const prod of prodList) {
    if (config.proProductIds.includes(prod)) return "pro";
  }

  return null;
}

export function resolvePaidTierFromRevenueCatEvent(
  event: RevenueCatWebhookEvent,
  config: RevenueCatProductConfig = getRevenueCatProductConfig()
): PaidPlanTier | null {
  // For PRODUCT_CHANGE events, `new_product_id` represents the target plan
  const isProductChange = String(event.type || "").trim().toUpperCase() === "PRODUCT_CHANGE";
  const productIds = isProductChange
    ? [event.new_product_id, event.product_id]
    : [event.product_id, event.new_product_id];

  const entitlementIds = [
    ...(Array.isArray(event.entitlement_ids) ? event.entitlement_ids : []),
    event.entitlement_id,
  ];

  // For PRODUCT_CHANGE, prioritize new_product_id first before existing entitlement_ids
  if (isProductChange && event.new_product_id) {
    const fromNewProduct = resolvePaidTierFromRevenueCatIdentifiers(
      { productIds: [event.new_product_id] },
      config
    );
    if (fromNewProduct) return fromNewProduct;
  }

  return resolvePaidTierFromRevenueCatIdentifiers({ entitlementIds, productIds }, config);
}

/**
 * Cross-provider safety guard: prevents stale/canceled RevenueCat webhook events
 * from clobbering a user's currently active Web Dodo Payments or admin-granted subscription.
 */
export function canRevenueCatMutateExistingSubscription(
  existingSub: ExistingSubForCrossProviderCheck | null | undefined,
  transitionAction: RevenueCatWebhookTransition["action"],
  now: Date = new Date()
): boolean {
  if (!existingSub) return true;
  if (transitionAction === "ignore") return false;

  const currentProvider = String(existingSub.payment_provider || "").trim().toLowerCase();
  const isManagedByStore =
    currentProvider === "apple_iap" ||
    currentProvider === "google_play" ||
    currentProvider === "revenuecat" ||
    currentProvider === "none" ||
    currentProvider === "";

  if (isManagedByStore) return true;

  // Existing subscription is managed by Dodo or Admin Grant.
  // If it is NOT currently active (expired/canceled), RevenueCat may take over cleanly.
  const currentTier: PlanTier = resolvePlanTier(
    existingSub.plan_id,
    existingSub.status,
    existingSub.current_period_end,
    now
  );
  if (currentTier === "free") return true;

  // If the user has an active Dodo/admin subscription:
  // - Never let a RevenueCat downgrade/cancellation revoke their active Dodo plan!
  // - Only allow an active RevenueCat grant if it genuinely activates a paid plan.
  return transitionAction === "upsert_active";
}

function msToIso(ms?: number | null): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms).toISOString();
}

/**
 * Resolves the canonical DB state transition for any RevenueCat webhook event type.
 */
export function resolveRevenueCatWebhookTransition(
  event: RevenueCatWebhookEvent,
  now: Date = new Date(),
  config: RevenueCatProductConfig = getRevenueCatProductConfig()
): RevenueCatWebhookTransition {
  const evtType = String(event.type || "").trim().toUpperCase();
  const paymentProvider = mapRevenueCatStoreToProvider(event.store);
  const currentPeriodEnd = msToIso(event.expiration_at_ms);
  const externalSubscriptionId =
    (event.original_transaction_id || event.transaction_id || "").trim() || null;
  const revenueCatCustomerId =
    (event.app_user_id || event.original_app_user_id || "").trim() || null;
  const planTier = resolvePaidTierFromRevenueCatEvent(event, config);
  const isTrial = String(event.period_type || "").trim().toUpperCase() === "TRIAL";

  switch (evtType) {
    case "INITIAL_PURCHASE":
    case "RENEWAL":
    case "UNCANCELLATION":
    case "NON_RENEWING_PURCHASE":
    case "TEMPORARY_ENTITLEMENT_GRANT": {
      if (!planTier) {
        return {
          action: "ignore",
          planTier: null,
          status: "canceled",
          cancelAtPeriodEnd: false,
          paymentProvider,
          currentPeriodEnd,
          externalSubscriptionId,
          revenueCatCustomerId,
        };
      }
      return {
        action: "upsert_active",
        planTier,
        status: isTrial ? "trialing" : "active",
        cancelAtPeriodEnd: false,
        paymentProvider,
        currentPeriodEnd,
        externalSubscriptionId,
        revenueCatCustomerId,
      };
    }

    case "PRODUCT_CHANGE": {
      if (!planTier) {
        return {
          action: "ignore",
          planTier: null,
          status: "canceled",
          cancelAtPeriodEnd: false,
          paymentProvider,
          currentPeriodEnd,
          externalSubscriptionId,
          revenueCatCustomerId,
        };
      }
      return {
        action: "upsert_active",
        planTier,
        status: isTrial ? "trialing" : "active",
        cancelAtPeriodEnd: false,
        paymentProvider,
        currentPeriodEnd,
        externalSubscriptionId,
        revenueCatCustomerId,
        shouldNotify: "plan_changed",
      };
    }

    case "CANCELLATION": {
      // In RevenueCat, `CANCELLATION` with `cancel_reason === "CUSTOMER_SUPPORT"` means an Apple/Google
      // refund was issued and access must be revoked immediately.
      // Otherwise, the user turned off auto-renew and keeps paid access until `expiration_at_ms`.
      const cancelReason = String(event.cancel_reason || "").trim().toUpperCase();
      const isRefund = cancelReason === "CUSTOMER_SUPPORT";
      const alreadyExpired = currentPeriodEnd ? isSubscriptionExpired(currentPeriodEnd, now) : false;

      if (isRefund || alreadyExpired) {
        return {
          action: "update_status",
          planTier,
          status: "canceled",
          cancelAtPeriodEnd: false,
          paymentProvider,
          currentPeriodEnd,
          externalSubscriptionId,
          revenueCatCustomerId,
          shouldNotify: isRefund ? "refunded" : "canceled",
        };
      }

      return {
        action: "update_status",
        planTier,
        status: isTrial ? "trialing" : "active",
        cancelAtPeriodEnd: true,
        paymentProvider,
        currentPeriodEnd,
        externalSubscriptionId,
        revenueCatCustomerId,
        shouldNotify: "cancel_scheduled",
      };
    }

    case "BILLING_ISSUE": {
      const graceEndIso = msToIso(event.grace_period_expiration_at_ms);
      const graceStillActive =
        graceEndIso !== null && new Date(graceEndIso).getTime() > now.getTime();

      return {
        action: "update_status",
        planTier,
        status: graceStillActive ? "active" : "past_due",
        cancelAtPeriodEnd: false,
        paymentProvider,
        currentPeriodEnd: graceStillActive ? graceEndIso : currentPeriodEnd,
        externalSubscriptionId,
        revenueCatCustomerId,
        shouldNotify: "billing_issue",
      };
    }

    case "EXPIRATION":
    case "SUBSCRIPTION_PAUSED": {
      return {
        action: "update_status",
        planTier,
        status: "canceled",
        cancelAtPeriodEnd: false,
        paymentProvider,
        currentPeriodEnd,
        externalSubscriptionId,
        revenueCatCustomerId,
        shouldNotify: "canceled",
      };
    }

    default:
      return {
        action: "ignore",
        planTier,
        status: "canceled",
        cancelAtPeriodEnd: false,
        paymentProvider,
        currentPeriodEnd,
        externalSubscriptionId,
        revenueCatCustomerId,
      };
  }
}

/**
 * Evaluates a RevenueCat REST API v1 `GET /v1/subscribers/{app_user_id}` JSON payload
 * into the authoritative JobVanta subscription state.
 */
export function evaluateRevenueCatSubscriberPayload(
  payload: any,
  now: Date = new Date(),
  config: RevenueCatProductConfig = getRevenueCatProductConfig()
): RevenueCatSubscriberSyncState {
  const subscriber = payload?.subscriber || {};
  const entitlements: Record<string, any> = subscriber.entitlements || {};
  const subscriptions: Record<string, any> = subscriber.subscriptions || {};

  interface CandidateEntitlement {
    tier: PaidPlanTier;
    entitlementId: string;
    productId: string;
    expiresDate: string | null;
    subRecord: any;
  }

  const activeCandidates: CandidateEntitlement[] = [];

  for (const [entId, entData] of Object.entries(entitlements)) {
    if (!entData || typeof entData !== "object") continue;
    const expiresDate: string | null = entData.expires_date || null;
    const graceExpiresDate: string | null = entData.grace_period_expires_date || null;
    const effectiveEnd = graceExpiresDate || expiresDate;

    // Null expires_date means lifetime/non-expiring entitlement; otherwise verify it has not expired
    const isStillValid =
      effectiveEnd === null ||
      (Number.isFinite(new Date(effectiveEnd).getTime()) &&
        new Date(effectiveEnd).getTime() > now.getTime());

    if (!isStillValid) continue;

    const productId = String(entData.product_identifier || "");
    const tier = resolvePaidTierFromRevenueCatIdentifiers(
      { entitlementIds: [entId], productIds: [productId] },
      config
    );
    if (!tier) continue;

    const subRecord = productId ? subscriptions[productId] || null : null;
    // If RevenueCat explicitly recorded a refund on this subscription record, skip it
    if (subRecord?.refunded_at) continue;

    activeCandidates.push({
      tier,
      entitlementId: entId,
      productId,
      expiresDate: effectiveEnd,
      subRecord,
    });
  }

  // Fallback: check active `subscriber.subscriptions` directly if entitlements weren't mapped yet
  if (activeCandidates.length === 0) {
    for (const [prodId, subRecord] of Object.entries(subscriptions)) {
      if (!subRecord || typeof subRecord !== "object") continue;
      if (subRecord.refunded_at) continue;

      const expiresDate: string | null =
        subRecord.grace_period_expires_date || subRecord.expires_date || null;
      const isStillValid =
        expiresDate === null ||
        (Number.isFinite(new Date(expiresDate).getTime()) &&
          new Date(expiresDate).getTime() > now.getTime());
      if (!isStillValid) continue;

      const tier = resolvePaidTierFromRevenueCatIdentifiers({ productIds: [prodId] }, config);
      if (!tier) continue;

      activeCandidates.push({
        tier,
        entitlementId: tier,
        productId: prodId,
        expiresDate,
        subRecord,
      });
    }
  }

  if (activeCandidates.length === 0) {
    return {
      hasActiveEntitlement: false,
      planTier: null,
      status: "canceled",
      cancelAtPeriodEnd: false,
      paymentProvider: "revenuecat",
      currentPeriodEnd: null,
      externalSubscriptionId: null,
      rawProductId: null,
    };
  }

  // Prefer `unlimited` over `pro`, and latest expiry within the same tier
  activeCandidates.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier === "unlimited" ? -1 : 1;
    const aMs = a.expiresDate ? new Date(a.expiresDate).getTime() : Number.MAX_SAFE_INTEGER;
    const bMs = b.expiresDate ? new Date(b.expiresDate).getTime() : Number.MAX_SAFE_INTEGER;
    return bMs - aMs;
  });

  const best = activeCandidates[0];
  const subRecord = best.subRecord || {};
  const provider = mapRevenueCatStoreToProvider(subRecord.store);
  const isTrial = String(subRecord.period_type || "").trim().toLowerCase() === "trial";
  const cancelAtPeriodEnd = Boolean(subRecord.unsubscribe_detected_at);
  const externalSubId =
    (subRecord.store_transaction_id || subRecord.original_purchase_date || best.productId || "")
      .toString()
      .trim() || null;

  return {
    hasActiveEntitlement: true,
    planTier: best.tier,
    status: isTrial ? "trialing" : "active",
    cancelAtPeriodEnd,
    paymentProvider: provider,
    currentPeriodEnd: best.expiresDate,
    externalSubscriptionId: externalSubId,
    rawProductId: best.productId || null,
  };
}
