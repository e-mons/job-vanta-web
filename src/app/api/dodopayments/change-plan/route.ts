import { NextResponse } from "next/server";
import { z } from "zod";
import { dodo } from "@/utils/dodo/server";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  getPlanDisplayName,
  resolvePlanTier,
} from "@/config/planCatalog";
import {
  doesDodoRecordBelongToUser,
  isAllowedCheckoutProductId,
  mapDodoSubscriptionStatus,
  resolvePaidPlanTierFromDodoRecord,
  validatePromoCodeRecord,
} from "@/utils/billingHelpers";

export const dynamic = "force-dynamic";

const changePlanLimiter = createUserRateLimiter(8, 60_000);

const ChangePlanRequestSchema = z.object({
  productId: z.string().trim().min(2).max(120),
  discountCode: z.string().trim().max(64).optional().nullable(),
});

/**
 * POST /api/dodopayments/change-plan
 *
 * Performs an in-place prorated Dodo Payments subscription switch (`Pro <-> Accelerator`)
 * for an existing active subscriber so they are NEVER double-billed with two subscriptions.
 * Uses `on_payment_failure: "prevent_change"` so failed upgrade charges do not grant free access.
 */
export async function POST(req: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const limit = changePlanLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many plan change requests. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = ChangePlanRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "A valid target subscription plan is required." },
        { status: 400 }
      );
    }

    const { productId, discountCode } = parsed.data;
    if (!isAllowedCheckoutProductId(productId)) {
      return NextResponse.json(
        { error: "Invalid subscription product selected." },
        { status: 400 }
      );
    }

    const targetTier = resolvePlanTier(productId);
    if (targetTier !== "pro" && targetTier !== "unlimited") {
      return NextResponse.json(
        { error: "Target plan must be a paid subscription tier." },
        { status: 400 }
      );
    }

    const adminSupabase = createAdminClient();
    const { data: existingSub, error: subErr } = await adminSupabase
      .from("subscriptions")
      .select(
        "plan_id, status, current_period_end, dodo_subscription_id, dodo_customer_id, payment_provider, daily_ai_applies_count, daily_manual_applies_count, daily_usage_date"
      )
      .eq("user_id", user.id)
      .maybeSingle();

    if (subErr) {
      console.error("[Dodo ChangePlan] DB lookup error:", subErr.message);
      return NextResponse.json(
        { error: "Unable to load your current subscription." },
        { status: 500 }
      );
    }

    const currentTier = resolvePlanTier(
      existingSub?.plan_id,
      existingSub?.status,
      existingSub?.current_period_end
    );

    if (currentTier === "free") {
      return NextResponse.json(
        {
          error: "You do not have an active paid subscription to switch. Please start a new checkout.",
          code: "NO_ACTIVE_SUBSCRIPTION",
        },
        { status: 400 }
      );
    }

    if (currentTier === targetTier) {
      return NextResponse.json(
        {
          error: `You are already subscribed to ${getPlanDisplayName(targetTier)}.`,
          code: "ALREADY_ON_PLAN",
        },
        { status: 409 }
      );
    }

    const provider = String(existingSub?.payment_provider || "").trim().toLowerCase();
    if (provider === "apple_iap" || provider === "google_play" || provider === "revenuecat") {
      return NextResponse.json(
        {
          error:
            "Your subscription is managed by Apple App Store or Google Play. Please change plans in your device subscription settings.",
          code: "MANAGED_BY_EXTERNAL_STORE",
        },
        { status: 409 }
      );
    }

    const dodoSubId = existingSub?.dodo_subscription_id;
    if (!dodoSubId) {
      return NextResponse.json(
        {
          error:
            "Your current plan is not linked to a self-serve Dodo subscription. Please contact support or use checkout once your grant expires.",
          code: "NO_DODO_SUBSCRIPTION",
        },
        { status: 400 }
      );
    }

    // Verify live subscription ownership and status in Dodo before mutating
    const liveSub = await dodo.subscriptions.retrieve(dodoSubId);
    const liveCustomerId =
      (liveSub as any)?.customer?.customer_id || (liveSub as any)?.customer_id || null;
    const belongsToUser =
      doesDodoRecordBelongToUser(liveSub, user.id, user.email) ||
      Boolean(
        existingSub?.dodo_customer_id &&
          liveCustomerId &&
          existingSub.dodo_customer_id === liveCustomerId
      );

    if (!belongsToUser) {
      return NextResponse.json(
        { error: "Subscription ownership verification failed." },
        { status: 403 }
      );
    }

    const liveStatus = mapDodoSubscriptionStatus(liveSub?.status);
    if (liveStatus !== "active" && liveStatus !== "trialing") {
      return NextResponse.json(
        {
          error:
            "Your subscription is no longer active in Dodo Payments. Please start a fresh checkout instead.",
          code: "SUBSCRIPTION_NOT_ACTIVE",
        },
        { status: 409 }
      );
    }

    // Optional promo validation
    let cleanDiscountCode: string | undefined;
    if (discountCode && discountCode.trim().length > 0) {
      const normalizedCode = discountCode.trim().toUpperCase();
      const { data: promoRow } = await adminSupabase
        .from("promo_codes")
        .select(
          "id, code, discount_type, discount_value, plan_id, max_redemptions, redemptions_count, is_active, expires_at"
        )
        .ilike("code", normalizedCode)
        .maybeSingle();

      if (promoRow) {
        const promoCheck = validatePromoCodeRecord(promoRow as any, productId);
        if (!promoCheck.valid) {
          return NextResponse.json({ error: promoCheck.message }, { status: 400 });
        }
        const { data: priorRedemption } = await adminSupabase
          .from("promo_redemptions")
          .select("id")
          .eq("promo_code_id", promoRow.id)
          .eq("user_id", user.id)
          .maybeSingle();
        if (priorRedemption) {
          return NextResponse.json(
            { error: "You have already used this promo code on a previous order." },
            { status: 400 }
          );
        }
        cleanDiscountCode = promoCheck.code;
      } else {
        cleanDiscountCode = normalizedCode;
      }
    }

    // Perform prorated in-place plan switch; prevent_change guarantees failed charges do NOT upgrade
    const isUpgrade = currentTier === "pro" && targetTier === "unlimited";
    await dodo.subscriptions.changePlan(dodoSubId, {
      product_id: productId,
      proration_billing_mode: isUpgrade ? "difference_immediately" : "prorated_immediately",
      quantity: 1,
      effective_at: "immediately",
      on_payment_failure: "prevent_change",
      ...(cleanDiscountCode ? { discount_codes: [cleanDiscountCode] } : {}),
      metadata: {
        userId: user.id,
        targetPlanTier: targetTier,
        productId,
        ...(cleanDiscountCode ? { promoCode: cleanDiscountCode } : {}),
      },
    });

    // Re-fetch authoritative state from Dodo to confirm payment & plan change succeeded
    const updatedSub = await dodo.subscriptions.retrieve(dodoSubId);
    const verifiedTier = resolvePaidPlanTierFromDodoRecord(updatedSub);
    const verifiedStatus = mapDodoSubscriptionStatus(updatedSub?.status);
    const cancelAtPeriodEnd = Boolean((updatedSub as any)?.cancel_at_next_billing_date);

    if (verifiedTier !== targetTier) {
      return NextResponse.json(
        {
          error:
            "Your payment method could not be charged for the plan change, so your existing plan remains active. Please update your card in the Billing Portal and try again.",
          code: "PLAN_CHANGE_PAYMENT_FAILED",
          currentTier: verifiedTier || currentTier,
        },
        { status: 402 }
      );
    }

    const nextBilling =
      (updatedSub as any)?.next_billing_date ||
      existingSub?.current_period_end ||
      new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const { error: upsertErr } = await adminSupabase
      .from("subscriptions")
      .update({
        plan_id: verifiedTier,
        status: verifiedStatus,
        cancel_at_period_end: cancelAtPeriodEnd,
        payment_provider: "dodo",
        dodo_customer_id: liveCustomerId || existingSub?.dodo_customer_id || null,
        current_period_end: nextBilling,
        last_payment_details: updatedSub as any,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", user.id);

    if (upsertErr) {
      console.error("[Dodo ChangePlan] DB update warning:", upsertErr.message);
      throw upsertErr;
    }

    return NextResponse.json({
      success: true,
      planId: verifiedTier,
      planName: getPlanDisplayName(verifiedTier),
      status: verifiedStatus,
      cancelAtPeriodEnd,
      currentPeriodEnd: nextBilling,
      message: `Switched to ${getPlanDisplayName(verifiedTier)} successfully!`,
    });
  } catch (err: any) {
    console.error("[Dodo ChangePlan] Error:", {
      status: err?.status,
      message: err?.message,
    });
    const status =
      typeof err?.status === "number" && err.status >= 400 && err.status < 500
        ? err.status
        : 500;
    const safeMsg =
      status < 500
        ? "Could not complete the plan change with your current billing details. Please check your payment method in the Billing Portal."
        : "Unable to switch plans right now. Please try again shortly.";
    return NextResponse.json({ error: safeMsg }, { status });
  }
}
