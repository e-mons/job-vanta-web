import { describe, expect, it } from "vitest";
import {
  canRevenueCatMutateExistingSubscription,
  evaluateRevenueCatSubscriberPayload,
  extractRevenueCatUserId,
  mapRevenueCatStoreToProvider,
  normalizeStoreProductId,
  resolvePaidTierFromRevenueCatEvent,
  resolvePaidTierFromRevenueCatIdentifiers,
  resolveRevenueCatWebhookTransition,
  verifyRevenueCatWebhookAuth,
} from "@/utils/revenueCatHelpers";

const SAMPLE_UUID = "11111111-2222-4333-8444-555555555555";

describe("RevenueCat Native IAP Security & Lifecycle Audit", () => {
  it("verifies webhook authorization header in constant time (Bearer and raw formats)", () => {
    expect(verifyRevenueCatWebhookAuth("Bearer rc_secret_123", "rc_secret_123")).toBe(true);
    expect(verifyRevenueCatWebhookAuth("rc_secret_123", "rc_secret_123")).toBe(true);
    expect(verifyRevenueCatWebhookAuth("Bearer wrong_secret", "rc_secret_123")).toBe(false);
    expect(verifyRevenueCatWebhookAuth("", "rc_secret_123")).toBe(false);
    expect(verifyRevenueCatWebhookAuth("Bearer rc_secret_123", "")).toBe(false);
    expect(verifyRevenueCatWebhookAuth(null, "rc_secret_123")).toBe(false);
  });

  it("extracts valid Supabase UUIDs and ignores anonymous RevenueCat IDs", () => {
    expect(
      extractRevenueCatUserId({ app_user_id: SAMPLE_UUID })
    ).toBe(SAMPLE_UUID);

    expect(
      extractRevenueCatUserId({
        app_user_id: "$RCAnonymousID:abcdef123456",
        original_app_user_id: "$RCAnonymousID:abcdef123456",
        aliases: ["$RCAnonymousID:999", SAMPLE_UUID],
      })
    ).toBe(SAMPLE_UUID);

    expect(
      extractRevenueCatUserId({
        app_user_id: "$RCAnonymousID:abcdef123456",
      })
    ).toBeNull();
  });

  it("maps RevenueCat store values to canonical payment_provider values", () => {
    expect(mapRevenueCatStoreToProvider("APP_STORE")).toBe("apple_iap");
    expect(mapRevenueCatStoreToProvider("MAC_APP_STORE")).toBe("apple_iap");
    expect(mapRevenueCatStoreToProvider("PLAY_STORE")).toBe("google_play");
    expect(mapRevenueCatStoreToProvider("PROMOTIONAL")).toBe("revenuecat");
    expect(mapRevenueCatStoreToProvider(undefined)).toBe("revenuecat");
  });

  it("normalizes Google Play Billing v5 base-plan suffixes and resolves paid tiers strictly", () => {
    expect(normalizeStoreProductId("jobvanta_pro_monthly:monthly")).toBe("jobvanta_pro_monthly");
    expect(normalizeStoreProductId("jobvanta_accelerator_monthly:base-monthly")).toBe(
      "jobvanta_accelerator_monthly"
    );

    expect(
      resolvePaidTierFromRevenueCatIdentifiers({
        productIds: ["jobvanta_pro_monthly:monthly"],
      })
    ).toBe("pro");

    expect(
      resolvePaidTierFromRevenueCatIdentifiers({
        productIds: ["jobvanta_accelerator_monthly:base-monthly"],
      })
    ).toBe("unlimited");

    // Unlimited takes precedence if both entitlements exist simultaneously
    expect(
      resolvePaidTierFromRevenueCatIdentifiers({
        entitlementIds: ["pro", "unlimited"],
      })
    ).toBe("unlimited");

    // Unrecognized product/entitlement NEVER blindly defaults to "pro"
    expect(
      resolvePaidTierFromRevenueCatIdentifiers({
        entitlementIds: ["mystery_addon"],
        productIds: ["com.example.tip_jar"],
      })
    ).toBeNull();
  });

  it("resolves PRODUCT_CHANGE events using new_product_id rather than old product_id", () => {
    const upgradeTier = resolvePaidTierFromRevenueCatEvent({
      type: "PRODUCT_CHANGE",
      product_id: "jobvanta_pro_monthly",
      new_product_id: "jobvanta_accelerator_monthly",
      entitlement_ids: ["pro"],
    });
    expect(upgradeTier).toBe("unlimited");

    const downgradeTier = resolvePaidTierFromRevenueCatEvent({
      type: "PRODUCT_CHANGE",
      product_id: "jobvanta_accelerator_monthly",
      new_product_id: "jobvanta_pro_monthly",
      entitlement_ids: ["unlimited"],
    });
    expect(downgradeTier).toBe("pro");
  });

  it("handles INITIAL_PURCHASE, CANCELLATION (auto-renew off vs refund), BILLING_ISSUE, and EXPIRATION cleanly", () => {
    const now = new Date("2026-12-08T12:00:00.000Z");
    const futureMs = new Date("2027-01-08T12:00:00.000Z").getTime();
    const pastMs = new Date("2026-11-01T12:00:00.000Z").getTime();

    // 1. Initial iOS purchase
    const initial = resolveRevenueCatWebhookTransition(
      {
        type: "INITIAL_PURCHASE",
        app_user_id: SAMPLE_UUID,
        store: "APP_STORE",
        product_id: "jobvanta_pro_monthly",
        entitlement_ids: ["pro"],
        expiration_at_ms: futureMs,
        original_transaction_id: "orig_tx_1",
      },
      now
    );
    expect(initial.action).toBe("upsert_active");
    expect(initial.planTier).toBe("pro");
    expect(initial.status).toBe("active");
    expect(initial.cancelAtPeriodEnd).toBe(false);
    expect(initial.paymentProvider).toBe("apple_iap");

    // 2. Normal user cancellation (auto-renew off, still paid until futureMs)
    const userCancel = resolveRevenueCatWebhookTransition(
      {
        type: "CANCELLATION",
        app_user_id: SAMPLE_UUID,
        store: "APP_STORE",
        product_id: "jobvanta_pro_monthly",
        cancel_reason: "UNSUBSCRIBE",
        expiration_at_ms: futureMs,
      },
      now
    );
    expect(userCancel.action).toBe("update_status");
    expect(userCancel.status).toBe("active");
    expect(userCancel.cancelAtPeriodEnd).toBe(true);
    expect(userCancel.shouldNotify).toBe("cancel_scheduled");

    // 3. Apple/Google Support Refund (must revoke immediately!)
    const refundCancel = resolveRevenueCatWebhookTransition(
      {
        type: "CANCELLATION",
        app_user_id: SAMPLE_UUID,
        store: "APP_STORE",
        product_id: "jobvanta_pro_monthly",
        cancel_reason: "CUSTOMER_SUPPORT",
        expiration_at_ms: futureMs,
      },
      now
    );
    expect(refundCancel.action).toBe("update_status");
    expect(refundCancel.status).toBe("canceled");
    expect(refundCancel.cancelAtPeriodEnd).toBe(false);
    expect(refundCancel.shouldNotify).toBe("refunded");

    // 4. Billing issue with active grace period vs no grace period
    const billingWithGrace = resolveRevenueCatWebhookTransition(
      {
        type: "BILLING_ISSUE",
        app_user_id: SAMPLE_UUID,
        store: "PLAY_STORE",
        product_id: "jobvanta_pro_monthly:monthly",
        grace_period_expiration_at_ms: futureMs,
      },
      now
    );
    expect(billingWithGrace.status).toBe("active");
    expect(billingWithGrace.paymentProvider).toBe("google_play");

    const billingNoGrace = resolveRevenueCatWebhookTransition(
      {
        type: "BILLING_ISSUE",
        app_user_id: SAMPLE_UUID,
        store: "PLAY_STORE",
        product_id: "jobvanta_pro_monthly:monthly",
        grace_period_expiration_at_ms: pastMs,
      },
      now
    );
    expect(billingNoGrace.status).toBe("past_due");

    // 5. Expiration revokes access
    const expired = resolveRevenueCatWebhookTransition(
      {
        type: "EXPIRATION",
        app_user_id: SAMPLE_UUID,
        store: "APP_STORE",
        product_id: "jobvanta_pro_monthly",
        expiration_at_ms: pastMs,
      },
      now
    );
    expect(expired.status).toBe("canceled");
    expect(expired.cancelAtPeriodEnd).toBe(false);
  });

  it("blocks stale RevenueCat cancellations from overwriting an active Web (Dodo) subscription", () => {
    const now = new Date("2026-12-08T12:00:00.000Z");
    const activeDodoSub = {
      plan_id: "pro",
      status: "active",
      current_period_end: "2027-01-08T12:00:00.000Z",
      payment_provider: "dodo",
    };

    expect(canRevenueCatMutateExistingSubscription(activeDodoSub, "update_status", now)).toBe(false);
    expect(canRevenueCatMutateExistingSubscription(activeDodoSub, "upsert_active", now)).toBe(true);

    // Once Dodo subscription is canceled/expired, RevenueCat may freely update
    const canceledDodoSub = { ...activeDodoSub, status: "canceled" };
    expect(canRevenueCatMutateExistingSubscription(canceledDodoSub, "update_status", now)).toBe(true);
  });

  it("evaluates RevenueCat REST API v1 subscriber payloads accurately (active, refunded, expired)", () => {
    const now = new Date("2026-12-08T12:00:00.000Z");

    const activePayload = {
      subscriber: {
        entitlements: {
          unlimited: {
            expires_date: "2027-01-08T12:00:00Z",
            product_identifier: "jobvanta_accelerator_monthly:monthly",
          },
        },
        subscriptions: {
          "jobvanta_accelerator_monthly:monthly": {
            expires_date: "2027-01-08T12:00:00Z",
            store: "play_store",
            period_type: "normal",
            unsubscribe_detected_at: "2026-12-07T08:00:00Z",
            store_transaction_id: "GPA.1234-5678",
          },
        },
      },
    };

    const synced = evaluateRevenueCatSubscriberPayload(activePayload, now);
    expect(synced.hasActiveEntitlement).toBe(true);
    expect(synced.planTier).toBe("unlimited");
    expect(synced.paymentProvider).toBe("google_play");
    expect(synced.cancelAtPeriodEnd).toBe(true);
    expect(synced.externalSubscriptionId).toBe("GPA.1234-5678");

    // Refunded subscription must NOT grant active entitlement
    const refundedPayload = {
      subscriber: {
        entitlements: {
          pro: {
            expires_date: "2027-01-08T12:00:00Z",
            product_identifier: "jobvanta_pro_monthly",
          },
        },
        subscriptions: {
          jobvanta_pro_monthly: {
            expires_date: "2027-01-08T12:00:00Z",
            store: "app_store",
            refunded_at: "2026-12-08T10:00:00Z",
          },
        },
      },
    };
    const refunded = evaluateRevenueCatSubscriberPayload(refundedPayload, now);
    expect(refunded.hasActiveEntitlement).toBe(false);
    expect(refunded.planTier).toBeNull();

    // Expired subscription must NOT grant active entitlement
    const expiredPayload = {
      subscriber: {
        entitlements: {
          pro: {
            expires_date: "2026-11-01T12:00:00Z",
            product_identifier: "jobvanta_pro_monthly",
          },
        },
        subscriptions: {},
      },
    };
    const expired = evaluateRevenueCatSubscriberPayload(expiredPayload, now);
    expect(expired.hasActiveEntitlement).toBe(false);
  });
});
