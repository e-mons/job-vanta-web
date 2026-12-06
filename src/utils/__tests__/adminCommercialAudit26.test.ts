import { describe, it, expect } from "vitest";
import {
  adminUserActionSchema,
  billingOverrideSchema,
  calculatePaidMrrSummary,
  createPromoSchema,
  filterSubscriptionsByQuery,
  getStartOfCurrentUtcMonthIso,
  sanitizePostgrestSearchTerm,
  togglePromoSchema,
} from "../adminCommercialHelpers";
import { PLAN_PRICING_MONTHLY_USD, PLAN_PRODUCT_IDS } from "@/config/planCatalog";
import type { AdminSubscriptionRecord } from "@shared/types";

describe("Audit #26 (F28 + F29) — Executive Financials, Billing, Promos & Users", () => {
  it("computes canonical MRR/ARR ($19/$49) and excludes active free & canceled subscriptions", () => {
    const summary = calculatePaidMrrSummary([
      { plan_id: "pro", status: "active" },
      { plan_id: PLAN_PRODUCT_IDS.unlimited.live, status: "active" },
      { plan_id: "free", status: "active" }, // Starter active row MUST NOT inflate MRR!
      { plan_id: "pro", status: "canceled" },
      { plan_id: "unlimited", status: "past_due" },
      { plan_id: "pro", status: "trialing" },
    ]);

    expect(summary.proCount).toBe(2);
    expect(summary.unlimitedCount).toBe(1);
    expect(summary.activePaidCount).toBe(3);
    expect(summary.mrr).toBe(
      PLAN_PRICING_MONTHLY_USD.pro * 2 + PLAN_PRICING_MONTHLY_USD.unlimited
    );
    expect(summary.arr).toBe(summary.mrr * 12);
  });

  it("filters subscriptions accurately by email, name, plan, or Dodo ID and strips PostgREST filter injection", () => {
    const subs: AdminSubscriptionRecord[] = [
      {
        id: "sub-1",
        userId: "u-1",
        userEmail: "alice@example.com",
        userName: "Alice Mercer",
        planId: "pro",
        status: "active",
        amountMonthly: 19,
        currentPeriodEnd: null,
        dodoSubscriptionId: "dodo_sub_991",
        dodoPaymentId: "pay_111",
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
      },
      {
        id: "sub-2",
        userId: "u-2",
        userEmail: "bob@example.com",
        userName: "Bob Chen",
        planId: "unlimited",
        status: "active",
        amountMonthly: 49,
        currentPeriodEnd: null,
        dodoSubscriptionId: "dodo_sub_882",
        dodoPaymentId: "pay_222",
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
      },
    ];

    expect(filterSubscriptionsByQuery(subs, "alice")).toHaveLength(1);
    expect(filterSubscriptionsByQuery(subs, "dodo_sub_882")[0].userId).toBe("u-2");
    expect(filterSubscriptionsByQuery(subs, "   ")).toHaveLength(2);

    // Strips PostgREST .or() injection characters
    expect(sanitizePostgrestSearchTerm("bob,id.eq.1,(evil)%*")).toBe("bob id.eq.1 evil");
    expect(getStartOfCurrentUtcMonthIso(new Date("2026-12-19T14:22:00Z"))).toBe(
      "2026-12-01T00:00:00.000Z"
    );
  });

  it("validates billing overrides, promo creation bounds, and user actions strictly with Zod", () => {
    const validUuid = "550e8400-e29b-41d4-a716-446655440000";

    expect(
      billingOverrideSchema.safeParse({
        userId: validUuid,
        planId: "pro",
        status: "active",
        durationDays: 30,
        reason: "VIP grant",
      }).success
    ).toBe(true);
    expect(
      billingOverrideSchema.safeParse({
        userId: "not-a-uuid",
        planId: "pro",
      }).success
    ).toBe(false);

    // Promo validation blocks percentage > 100 and bad characters
    expect(
      createPromoSchema.safeParse({
        code: "WINTER25",
        discountType: "percentage",
        discountValue: 25,
        planId: "pro",
      }).success
    ).toBe(true);
    expect(
      createPromoSchema.safeParse({
        code: "FREE999",
        discountType: "percentage",
        discountValue: 150,
      }).success
    ).toBe(false);
    expect(
      createPromoSchema.safeParse({
        code: "BAD CODE!",
        discountType: "fixed_amount",
        discountValue: 10,
      }).success
    ).toBe(false);

    expect(togglePromoSchema.safeParse({ id: validUuid, isActive: false }).success).toBe(true);
    expect(
      adminUserActionSchema.safeParse({
        action: "reset_limits",
        userId: validUuid,
      }).success
    ).toBe(true);
  });
});
