import { describe, it, expect, afterEach } from "vitest";
import {
  DEFAULT_SYSTEM_QUOTAS,
  PLAN_DISPLAY_NAMES,
  PLAN_PRICING_MONTHLY_USD,
  PLAN_PRODUCT_IDS,
  getPlanMonthlyPrice,
  isPaidPlanTier,
  normalizePlanIdForStorage,
  resolvePlanTier,
} from "@/config/planCatalog";
import { PLANS } from "@/config/plans";
import {
  AITemporarilyPausedError,
  assertAIEnabled,
  invalidateSystemQuotasCache,
  isAIKillSwitchError,
  setCachedSystemQuotasForTest,
} from "@/utils/systemGuard";

describe("Audit #1 — Production Spine (Plan Catalog & System Guard)", () => {
  afterEach(() => {
    invalidateSystemQuotasCache();
  });

  it("resolves live and legacy Dodo product IDs and slugs accurately", () => {
    expect(resolvePlanTier(PLAN_PRODUCT_IDS.pro.live, "active")).toBe("pro");
    expect(resolvePlanTier(PLAN_PRODUCT_IDS.pro.legacy[0], "active")).toBe("pro");
    expect(resolvePlanTier("pro", "trialing")).toBe("pro");

    expect(resolvePlanTier(PLAN_PRODUCT_IDS.unlimited.live, "active")).toBe("unlimited");
    expect(resolvePlanTier(PLAN_PRODUCT_IDS.unlimited.legacy[0], "active")).toBe("unlimited");
    expect(resolvePlanTier("unlimited", "active")).toBe("unlimited");
    expect(resolvePlanTier("enterprise", "active")).toBe("unlimited");
  });

  it("downgrades inactive, canceled, past_due, or expired subscriptions to free", () => {
    expect(resolvePlanTier(PLAN_PRODUCT_IDS.pro.live, "canceled")).toBe("free");
    expect(resolvePlanTier(PLAN_PRODUCT_IDS.unlimited.live, "past_due")).toBe("free");
    expect(resolvePlanTier("pro", "none")).toBe("free");
    expect(resolvePlanTier(null, "active")).toBe("free");

    const now = new Date("2026-12-08T12:00:00Z");
    // Still active within 24h webhook grace window
    expect(resolvePlanTier("pro", "active", "2026-12-08T00:00:00Z", now)).toBe("pro");
    // Downgraded to free once >24h past current_period_end
    expect(resolvePlanTier("pro", "active", "2026-12-07T11:00:00Z", now)).toBe("free");
    expect(resolvePlanTier("unlimited", "active", "2026-12-01T00:00:00Z", now)).toBe("free");
    // Future period_end stays active
    expect(resolvePlanTier("unlimited", "active", "2027-01-08T00:00:00Z", now)).toBe("unlimited");
  });

  it("normalizes raw Dodo product IDs into canonical slugs for DB storage", () => {
    expect(normalizePlanIdForStorage(PLAN_PRODUCT_IDS.pro.live, "pro")).toBe("pro");
    expect(normalizePlanIdForStorage(PLAN_PRODUCT_IDS.unlimited.live, "pro")).toBe("unlimited");
    expect(normalizePlanIdForStorage("free")).toBe("free");
    expect(isPaidPlanTier("free")).toBe(false);
    expect(isPaidPlanTier("pro")).toBe(true);
    expect(isPaidPlanTier("unlimited")).toBe(true);
  });

  it("computes canonical monthly MRR prices ($0 / $19 / $49) across slugs and Dodo IDs", () => {
    expect(getPlanMonthlyPrice("free")).toBe(0);
    expect(getPlanMonthlyPrice("pro")).toBe(19);
    expect(getPlanMonthlyPrice(PLAN_PRODUCT_IDS.pro.live, "active")).toBe(19);
    expect(getPlanMonthlyPrice("unlimited")).toBe(49);
    expect(getPlanMonthlyPrice(PLAN_PRODUCT_IDS.unlimited.live, "active")).toBe(49);
    expect(getPlanMonthlyPrice(PLAN_PRODUCT_IDS.unlimited.live, "canceled")).toBe(0);
  });

  it("keeps UI PLANS array strictly synchronized with canonical catalog and defaults", () => {
    const starter = PLANS.find((p) => p.id === "free");
    const pro = PLANS.find((p) => p.id === "pro");
    const accelerator = PLANS.find((p) => p.id === "unlimited");

    expect(starter?.name).toBe(PLAN_DISPLAY_NAMES.free);
    expect(starter?.price).toBe(String(PLAN_PRICING_MONTHLY_USD.free));
    expect(pro?.price).toBe("19");
    expect(pro?.priceId).toBe(PLAN_PRODUCT_IDS.pro.live);
    expect(accelerator?.price).toBe("49");
    expect(accelerator?.priceId).toBe(PLAN_PRODUCT_IDS.unlimited.live);

    expect(DEFAULT_SYSTEM_QUOTAS.free_daily_ai_applies).toBe(0);
    expect(DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies).toBe(10);
    expect(DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies).toBe(35);
    expect(DEFAULT_SYSTEM_QUOTAS.free_daily_manual_applies).toBe(0);
    expect(DEFAULT_SYSTEM_QUOTAS.pro_daily_manual_applies).toBe(20);
    expect(DEFAULT_SYSTEM_QUOTAS.unlimited_daily_manual_applies).toBe(100);
    expect(DEFAULT_SYSTEM_QUOTAS.free_max_resumes).toBe(1);
    expect(DEFAULT_SYSTEM_QUOTAS.pro_max_resumes).toBe(5);
  });

  it("enforces global ai_kill_switch via assertAIEnabled()", async () => {
    setCachedSystemQuotasForTest({
      id: "global",
      free_daily_ai_applies: 0,
      pro_daily_ai_applies: 10,
      unlimited_daily_ai_applies: 35,
      free_daily_manual_applies: 0,
      pro_daily_manual_applies: 20,
      unlimited_daily_manual_applies: 100,
      free_max_resumes: 1,
      pro_max_resumes: 5,
      ai_kill_switch: false,
      updated_at: new Date().toISOString(),
    });
    await expect(assertAIEnabled()).resolves.toBeUndefined();

    setCachedSystemQuotasForTest({
      id: "global",
      free_daily_ai_applies: 0,
      pro_daily_ai_applies: 10,
      unlimited_daily_ai_applies: 35,
      free_daily_manual_applies: 0,
      pro_daily_manual_applies: 20,
      unlimited_daily_manual_applies: 100,
      free_max_resumes: 1,
      pro_max_resumes: 5,
      ai_kill_switch: true,
      updated_at: new Date().toISOString(),
    });

    let caught: unknown;
    try {
      await assertAIEnabled();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AITemporarilyPausedError);
    expect(isAIKillSwitchError(caught)).toBe(true);
    expect((caught as AITemporarilyPausedError).status).toBe(503);
    expect((caught as AITemporarilyPausedError).code).toBe("AI_TEMPORARILY_PAUSED");
  });
});
