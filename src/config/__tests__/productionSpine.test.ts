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

  it("downgrades inactive, canceled, or past_due subscriptions to free when status is provided", () => {
    expect(resolvePlanTier(PLAN_PRODUCT_IDS.pro.live, "canceled")).toBe("free");
    expect(resolvePlanTier(PLAN_PRODUCT_IDS.unlimited.live, "past_due")).toBe("free");
    expect(resolvePlanTier("pro", "none")).toBe("free");
    expect(resolvePlanTier(null, "active")).toBe("free");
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

    expect(DEFAULT_SYSTEM_QUOTAS.free_daily_ai_applies).toBe(3);
    expect(DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies).toBe(15);
    expect(DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies).toBe(50);
    expect(DEFAULT_SYSTEM_QUOTAS.free_max_resumes).toBe(1);
    expect(DEFAULT_SYSTEM_QUOTAS.pro_max_resumes).toBe(5);
  });

  it("enforces global ai_kill_switch via assertAIEnabled()", async () => {
    setCachedSystemQuotasForTest({
      id: "global",
      free_daily_ai_applies: 3,
      pro_daily_ai_applies: 15,
      unlimited_daily_ai_applies: 50,
      free_max_resumes: 1,
      pro_max_resumes: 5,
      ai_kill_switch: false,
      updated_at: new Date().toISOString(),
    });
    await expect(assertAIEnabled()).resolves.toBeUndefined();

    setCachedSystemQuotasForTest({
      id: "global",
      free_daily_ai_applies: 3,
      pro_daily_ai_applies: 15,
      unlimited_daily_ai_applies: 50,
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
