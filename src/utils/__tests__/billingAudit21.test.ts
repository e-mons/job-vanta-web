import { describe, expect, it } from "vitest";
import { PLAN_PRODUCT_IDS } from "../../config/planCatalog";
import {
  doesDodoRecordBelongToUser,
  isAllowedCheckoutProductId,
  mapDodoSubscriptionStatus,
  sanitizeMobileCallbackUrl,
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
});
