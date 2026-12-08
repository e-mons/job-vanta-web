import { describe, expect, it } from "vitest";
import { PLAN_PRODUCT_IDS } from "../../config/planCatalog";
import {
  doesDodoRecordBelongToUser,
  evaluateCheckoutEligibility,
  isAllowedCheckoutProductId,
  isFreshUnrevokedCheckoutPayment,
  isPaymentRevokedOrDisputed,
  mapDodoSubscriptionStatus,
  resolvePaidPlanTierFromDodoRecord,
  resolveWebhookSubscriptionState,
  sanitizeMobileCallbackUrl,
  sanitizePortalReturnUrl,
  sanitizeWebRedirectPath,
  validatePromoCodeRecord,
} from "../billingHelpers";

describe("Audit #21 (F25): Billing, Dodo Payments Security & Promo Validation", () => {
  it("allowlists only canonical live checkout product IDs", () => {
    expect(isAllowedCheckoutProductId(PLAN_PRODUCT_IDS.pro.live)).toBe(true);
    expect(isAllowedCheckoutProductId(PLAN_PRODUCT_IDS.unlimited.live)).toBe(true);
    expect(isAllowedCheckoutProductId(PLAN_PRODUCT_IDS.pro.legacy[0])).toBe(false);
    expect(isAllowedCheckoutProductId("pdt_attacker_fake")).toBe(false);
    expect(isAllowedCheckoutProductId("")).toBe(false);
    expect(isAllowedCheckoutProductId(null)).toBe(false);
  });

  it("blocks open redirects on both web paths and mobile deep-link callbacks", () => {
    expect(sanitizeWebRedirectPath("/dashboard/billing")).toBe("/dashboard/billing");
    expect(sanitizeWebRedirectPath("/jobs/123?apply=1")).toBe("/jobs/123?apply=1");
    expect(sanitizeWebRedirectPath("//evil.com/phish")).toBe("/dashboard");
    expect(sanitizeWebRedirectPath("https://evil.com/subscription")).toBe("/dashboard");
    expect(sanitizeWebRedirectPath("javascript:alert(1)")).toBe("/dashboard");

    // Mobile callback allowlist
    expect(sanitizeMobileCallbackUrl("jobvanta://payment/callback?returnPath=%2F(tabs)", false)).toBe(
      "jobvanta://payment/callback?returnPath=%2F(tabs)"
    );
    expect(sanitizeMobileCallbackUrl("exp://127.0.0.1:8081/--/payment/callback", true)).toBe(
      "exp://127.0.0.1:8081/--/payment/callback"
    );
    expect(sanitizeMobileCallbackUrl("exp://127.0.0.1:8081/--/payment/callback", false)).toBeNull();
    // Blocks previous substring bypass attack
    expect(sanitizeMobileCallbackUrl("https://evil.com/subscription", true)).toBeNull();
    expect(sanitizeMobileCallbackUrl("https://evil.com/payment/callback", true)).toBeNull();
  });

  it("enforces strict ownership on Dodo payment and subscription records (prevents IDOR)", () => {
    expect(
      doesDodoRecordBelongToUser(
        { metadata: { userId: "user-1" }, customer: { email: "other@example.com" } },
        "user-1",
        "alice@example.com"
      )
    ).toBe(true);

    // Mismatched metadata.userId must ALWAYS be rejected even if email matches
    expect(
      doesDodoRecordBelongToUser(
        { metadata: { userId: "user-2" }, customer: { email: "alice@example.com" } },
        "user-1",
        "alice@example.com"
      )
    ).toBe(false);

    // Missing metadata.userId requires exact verified customer email match
    expect(
      doesDodoRecordBelongToUser(
        { metadata: {}, customer: { email: "ALICE@example.com" } },
        "user-1",
        "alice@example.com"
      )
    ).toBe(true);

    expect(
      doesDodoRecordBelongToUser(
        { metadata: {}, customer: { email: "victim@example.com" } },
        "user-1",
        "alice@example.com"
      )
    ).toBe(false);

    expect(doesDodoRecordBelongToUser({ metadata: {} }, "user-1", "alice@example.com")).toBe(false);
  });

  it("maps Dodo subscription statuses and revocation events honestly", () => {
    expect(mapDodoSubscriptionStatus("active", "subscription.active")).toBe("active");
    expect(mapDodoSubscriptionStatus("trialing", "subscription.active")).toBe("trialing");
    expect(mapDodoSubscriptionStatus("on_hold", "subscription.on_hold")).toBe("past_due");
    expect(mapDodoSubscriptionStatus("failed", "payment.failed")).toBe("past_due");
    expect(mapDodoSubscriptionStatus("active", "refund.succeeded")).toBe("canceled");
    expect(mapDodoSubscriptionStatus("active", "dispute.opened")).toBe("canceled");
    expect(mapDodoSubscriptionStatus("expired", "subscription.expired")).toBe("canceled");
    expect(mapDodoSubscriptionStatus("cancelled", "subscription.cancelled")).toBe("canceled");
  });

  it("validates promo codes against active state, expiry, redemption cap, and plan tier", () => {
    const now = new Date("2026-12-05T15:00:00Z");

    const validPct = validatePromoCodeRecord(
      {
        code: "LAUNCH20",
        discount_type: "percentage",
        discount_value: 20,
        plan_id: "all",
        max_redemptions: 100,
        redemptions_count: 10,
        is_active: true,
        expires_at: "2026-12-31T23:59:59Z",
      },
      PLAN_PRODUCT_IDS.pro.live,
      now
    );
    expect(validPct.valid).toBe(true);
    expect(validPct.originalPriceUsd).toBe(19);
    expect(validPct.discountedPriceUsd).toBe(15.2);
    expect(validPct.discountLabel).toBe("20% OFF");

    const expired = validatePromoCodeRecord(
      {
        code: "OLD",
        discount_type: "percentage",
        discount_value: 50,
        plan_id: "all",
        is_active: true,
        expires_at: "2026-11-01T00:00:00Z",
      },
      PLAN_PRODUCT_IDS.pro.live,
      now
    );
    expect(expired.valid).toBe(false);
    expect(expired.reason).toBe("expired");

    const exhausted = validatePromoCodeRecord(
      {
        code: "VIP",
        discount_type: "fixed_amount",
        discount_value: 10,
        plan_id: "unlimited",
        max_redemptions: 5,
        redemptions_count: 5,
        is_active: true,
      },
      PLAN_PRODUCT_IDS.unlimited.live,
      now
    );
    expect(exhausted.valid).toBe(false);
    expect(exhausted.reason).toBe("max_redemptions_reached");

    const wrongTier = validatePromoCodeRecord(
      {
        code: "ACCEL10",
        discount_type: "fixed_amount",
        discount_value: 10,
        plan_id: "unlimited",
        is_active: true,
      },
      PLAN_PRODUCT_IDS.pro.live,
      now
    );
    expect(wrongTier.valid).toBe(false);
    expect(wrongTier.reason).toBe("plan_mismatch");
  });

  it("strictly resolves paid tiers from Dodo records without blindly defaulting unknown products to pro", () => {
    expect(resolvePaidPlanTierFromDodoRecord({ product_id: PLAN_PRODUCT_IDS.pro.live })).toBe("pro");
    expect(
      resolvePaidPlanTierFromDodoRecord({
        product_cart: [{ product_id: PLAN_PRODUCT_IDS.unlimited.live }],
      })
    ).toBe("unlimited");
    expect(resolvePaidPlanTierFromDodoRecord({ product_id: PLAN_PRODUCT_IDS.pro.legacy[0] })).toBe(
      "pro"
    );
    expect(resolvePaidPlanTierFromDodoRecord({ product_id: "pdt_unknown_sku" })).toBeNull();
    expect(resolvePaidPlanTierFromDodoRecord({})).toBeNull();
  });

  it("blocks stale, refunded, or disputed payments from resurrecting canceled subscriptions", () => {
    const now = new Date("2026-12-08T12:00:00Z");

    // Clean fresh payment (<24h)
    expect(
      isFreshUnrevokedCheckoutPayment(
        {
          status: "succeeded",
          created_at: "2026-12-08T11:30:00Z",
          refunds: [],
          disputes: [],
        },
        now
      )
    ).toBe(true);

    // Stale historical payment from 45 days ago MUST be rejected
    expect(
      isFreshUnrevokedCheckoutPayment(
        {
          status: "succeeded",
          created_at: "2026-10-24T11:30:00Z",
          refunds: [],
          disputes: [],
        },
        now
      )
    ).toBe(false);

    // Refunded or disputed payment MUST be rejected
    expect(
      isPaymentRevokedOrDisputed({
        status: "succeeded",
        refund_status: "full",
      })
    ).toBe(true);
    expect(
      isPaymentRevokedOrDisputed({
        status: "succeeded",
        refunds: [{ status: "succeeded" }],
      })
    ).toBe(true);
    expect(
      isPaymentRevokedOrDisputed({
        status: "succeeded",
        disputes: [{ dispute_status: "dispute_opened" }],
      })
    ).toBe(true);
    expect(
      isFreshUnrevokedCheckoutPayment(
        {
          status: "succeeded",
          created_at: "2026-12-08T11:30:00Z",
          refunds: [{ status: "succeeded" }],
          disputes: [],
        },
        now
      )
    ).toBe(false);
  });

  it("prevents double-billing by routing active Dodo subscribers to change-plan and blocking cross-store duplicates", () => {
    const now = new Date("2026-12-08T12:00:00Z");

    // Free or canceled users can start new checkout
    expect(evaluateCheckoutEligibility(null, PLAN_PRODUCT_IDS.pro.live, now).allowed).toBe(true);
    expect(
      evaluateCheckoutEligibility(
        { plan_id: "pro", status: "canceled", dodo_subscription_id: "sub_old" },
        PLAN_PRODUCT_IDS.pro.live,
        now
      ).allowed
    ).toBe(true);

    // Expired active row (>24h past period end) is treated as free and allowed to re-subscribe
    expect(
      evaluateCheckoutEligibility(
        {
          plan_id: "pro",
          status: "active",
          current_period_end: "2026-12-05T00:00:00Z",
          dodo_subscription_id: "sub_expired",
        },
        PLAN_PRODUCT_IDS.unlimited.live,
        now
      ).allowed
    ).toBe(true);

    // Same active plan -> ALREADY_ON_PLAN
    const samePlan = evaluateCheckoutEligibility(
      {
        plan_id: "pro",
        status: "active",
        current_period_end: "2027-01-08T00:00:00Z",
        dodo_subscription_id: "sub_123",
        payment_provider: "dodo",
      },
      PLAN_PRODUCT_IDS.pro.live,
      now
    );
    expect(samePlan.allowed).toBe(false);
    expect(samePlan.code).toBe("ALREADY_ON_PLAN");

    // Active Dodo Pro switching to Accelerator -> USE_CHANGE_PLAN (no double-bill)
    const upgradeSwitch = evaluateCheckoutEligibility(
      {
        plan_id: "pro",
        status: "active",
        current_period_end: "2027-01-08T00:00:00Z",
        dodo_subscription_id: "sub_123",
        payment_provider: "dodo",
      },
      PLAN_PRODUCT_IDS.unlimited.live,
      now
    );
    expect(upgradeSwitch.allowed).toBe(false);
    expect(upgradeSwitch.code).toBe("USE_CHANGE_PLAN");
    expect(upgradeSwitch.existingSubscriptionId).toBe("sub_123");

    // Active Apple IAP subscriber trying to buy Dodo web plan -> MANAGED_BY_EXTERNAL_STORE
    const iapManaged = evaluateCheckoutEligibility(
      {
        plan_id: "pro",
        status: "active",
        current_period_end: "2027-01-08T00:00:00Z",
        payment_provider: "apple_iap",
      },
      PLAN_PRODUCT_IDS.unlimited.live,
      now
    );
    expect(iapManaged.allowed).toBe(false);
    expect(iapManaged.code).toBe("MANAGED_BY_EXTERNAL_STORE");
  });

  it("handles cancel_at_next_billing_date grace period vs immediate revocation in webhooks", () => {
    const now = new Date("2026-12-08T12:00:00Z");

    // Scheduled cancellation at end of current period keeps access active until next_billing_date
    const scheduledCancel = resolveWebhookSubscriptionState(
      {
        status: "active",
        cancel_at_next_billing_date: true,
        next_billing_date: "2027-01-01T00:00:00Z",
      },
      "subscription.cancelled",
      now
    );
    expect(scheduledCancel.status).toBe("active");
    expect(scheduledCancel.cancelAtPeriodEnd).toBe(true);
    expect(scheduledCancel.shouldRevokeImmediately).toBe(false);

    // Immediate cancellation revokes right away
    const immediateCancel = resolveWebhookSubscriptionState(
      {
        status: "cancelled",
        cancel_at_next_billing_date: false,
      },
      "subscription.cancelled",
      now
    );
    expect(immediateCancel.status).toBe("canceled");
    expect(immediateCancel.cancelAtPeriodEnd).toBe(false);
    expect(immediateCancel.shouldRevokeImmediately).toBe(true);

    // Refund & dispute events always revoke immediately
    expect(
      resolveWebhookSubscriptionState({ status: "active" }, "refund.succeeded", now)
    ).toEqual({
      status: "canceled",
      cancelAtPeriodEnd: false,
      shouldRevokeImmediately: true,
    });
    expect(
      resolveWebhookSubscriptionState({ status: "active" }, "dispute.lost", now)
    ).toEqual({
      status: "canceled",
      cancelAtPeriodEnd: false,
      shouldRevokeImmediately: true,
    });

    // Plan changed event keeps active state cleanly
    expect(
      resolveWebhookSubscriptionState(
        { status: "active", cancel_at_next_billing_date: false },
        "subscription.plan_changed",
        now
      )
    ).toEqual({
      status: "active",
      cancelAtPeriodEnd: false,
      shouldRevokeImmediately: false,
    });
  });

  it("sanitizes Customer Portal return URLs for web paths and mobile deep-links", () => {
    const site = "https://www.jobvanta.ai";
    expect(sanitizePortalReturnUrl(null, site, false)).toBe("https://www.jobvanta.ai/dashboard/billing");
    expect(sanitizePortalReturnUrl("/dashboard/settings", site, false)).toBe(
      "https://www.jobvanta.ai/dashboard/settings"
    );
    expect(sanitizePortalReturnUrl("https://evil.com/steal", site, false)).toBe(
      "https://www.jobvanta.ai/dashboard/billing"
    );
    expect(sanitizePortalReturnUrl("jobvanta://subscription", site, false)).toBe(
      "https://www.jobvanta.ai/payment-callback?portal_return=1&redirect_to_mobile=jobvanta%3A%2F%2Fsubscription"
    );
  });
});
