import { z } from "zod";
import {
  PLAN_PRICING_MONTHLY_USD,
  resolvePlanTier,
} from "@/config/planCatalog";
import type { AdminSubscriptionRecord } from "@shared/types";

/**
 * Strips PostgREST `.or(...)` syntax characters (`,`, `(`, `)`, `%`, `*`, `\`)
 * and bounds length so admin search inputs can never inject PostgREST filter predicates.
 */
export function sanitizePostgrestSearchTerm(raw?: string | null): string {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .replace(/[,()%*\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

/**
 * Returns the ISO timestamp for 00:00:00.000 UTC on the 1st of the current month.
 */
export function getStartOfCurrentUtcMonthIso(now: Date = new Date()): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
  ).toISOString();
}

export interface PaidMrrSummary {
  mrr: number;
  arr: number;
  activePaidCount: number;
  proCount: number;
  unlimitedCount: number;
}

/**
 * Computes canonical MRR, ARR, and paid subscriber counts using `planCatalog.ts` ($19 Pro / $49 Accelerator).
 * Strictly ignores inactive rows AND active `'free'` (Starter) rows so Starter users never inflate MRR.
 */
export function calculatePaidMrrSummary(
  subscriptions: Array<{ plan_id?: string | null; planId?: string | null; status?: string | null }>
): PaidMrrSummary {
  let proCount = 0;
  let unlimitedCount = 0;
  let mrr = 0;

  for (const sub of subscriptions) {
    const rawPlan = sub.plan_id ?? sub.planId ?? null;
    const tier = resolvePlanTier(rawPlan, sub.status);
    if (tier === "unlimited") {
      unlimitedCount++;
      mrr += PLAN_PRICING_MONTHLY_USD.unlimited;
    } else if (tier === "pro") {
      proCount++;
      mrr += PLAN_PRICING_MONTHLY_USD.pro;
    }
  }

  return {
    mrr,
    arr: mrr * 12,
    activePaidCount: proCount + unlimitedCount,
    proCount,
    unlimitedCount,
  };
}

/**
 * Filters enriched `AdminSubscriptionRecord` items by free-text search across
 * customer name, email, userId, Dodo subscription/payment references, and plan tier.
 */
export function filterSubscriptionsByQuery(
  records: AdminSubscriptionRecord[],
  rawSearch?: string | null
): AdminSubscriptionRecord[] {
  const q = (rawSearch || "").trim().toLowerCase();
  if (!q) return records;

  return records.filter((rec) => {
    return (
      rec.userEmail?.toLowerCase().includes(q) ||
      rec.userName?.toLowerCase().includes(q) ||
      rec.userId?.toLowerCase().includes(q) ||
      rec.planId?.toLowerCase().includes(q) ||
      rec.dodoSubscriptionId?.toLowerCase().includes(q) ||
      rec.dodoPaymentId?.toLowerCase().includes(q)
    );
  });
}

export const billingOverrideSchema = z.object({
  userId: z.string().trim().uuid("Invalid candidate user ID."),
  planId: z.enum(["free", "pro", "unlimited"]),
  status: z.enum(["active", "canceled", "past_due"]).default("active"),
  durationDays: z.coerce.number().int().min(1).max(3650).default(30),
  reason: z.string().trim().min(2, "Please provide a brief audit reason.").max(300).optional(),
});

export const createPromoSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(
        /^[A-Z0-9_-]{3,32}$/,
        "Promo code must be 3–32 uppercase letters, numbers, hyphens, or underscores."
      ),
    discountType: z.enum(["percentage", "fixed_amount"]),
    discountValue: z.coerce.number().positive("Discount value must be greater than 0."),
    planId: z.enum(["all", "pro", "unlimited"]).default("all"),
    maxRedemptions: z.coerce.number().int().min(1).max(100_000).nullable().optional(),
    expiresAt: z.string().datetime().nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.discountType === "percentage" && data.discountValue > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountValue"],
        message: "Percentage discount cannot exceed 100%.",
      });
    }
    if (data.discountType === "fixed_amount" && data.discountValue > 500) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountValue"],
        message: "Fixed amount discount cannot exceed $500.",
      });
    }
  });

export const togglePromoSchema = z.object({
  id: z.string().trim().uuid("Invalid promo code ID."),
  isActive: z.boolean(),
});

export const adminUserActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("reset_limits"),
    userId: z.string().trim().uuid("Invalid candidate user ID."),
  }),
  z.object({
    action: z.literal("gift_plan"),
    userId: z.string().trim().uuid("Invalid candidate user ID."),
    planId: z.enum(["free", "pro", "unlimited"]),
    durationDays: z.coerce.number().int().min(1).max(3650).default(30),
    reason: z.string().trim().max(300).optional(),
  }),
]);
