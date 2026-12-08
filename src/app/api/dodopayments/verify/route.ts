import { NextResponse } from "next/server";
import { z } from "zod";
import { dodo } from "@/utils/dodo/server";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { isSubscriptionExpired, resolvePlanTier } from "@/config/planCatalog";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  doesDodoRecordBelongToUser,
  isFreshUnrevokedCheckoutPayment,
  isPaymentRevokedOrDisputed,
  mapDodoSubscriptionStatus,
  resolvePaidPlanTierFromDodoRecord,
  resolveWebhookSubscriptionState,
  sanitizeWebRedirectPath,
} from "@/utils/billingHelpers";

export const dynamic = "force-dynamic";

const verifyLimiter = createUserRateLimiter(10, 60_000);

const VerifyPostSchema = z.object({
  paymentId: z.string().trim().max(120).optional().nullable(),
  payment_id: z.string().trim().max(120).optional().nullable(),
  subscriptionId: z.string().trim().max(120).optional().nullable(),
  subscription_id: z.string().trim().max(120).optional().nullable(),
});

function isDodoSubscriptionActive(sub: any): boolean {
  if (!sub) return false;
  const mapped = mapDodoSubscriptionStatus(sub?.status);
  if (mapped !== "active" && mapped !== "trialing") return false;
  if (sub?.next_billing_date && isSubscriptionExpired(sub.next_billing_date)) {
    return false;
  }
  return resolvePaidPlanTierFromDodoRecord(sub) !== null;
}

async function syncPaymentForUser(
  userId: string,
  userEmail: string | null | undefined,
  paymentId?: string | null,
  subscriptionId?: string | null
) {
  const adminSupabase = createAdminClient();

  const { data: existingSub } = await adminSupabase
    .from("subscriptions")
    .select(
      "plan_id, status, current_period_end, dodo_customer_id, dodo_subscription_id, dodo_payment_id, daily_ai_applies_count, daily_manual_applies_count, daily_usage_date, payment_provider"
    )
    .eq("user_id", userId)
    .maybeSingle();

  let verifiedSubscription: any = null;
  let verifiedPayment: any = null;
  let staleAuthoritativeSub: any = null;

  // 1. Direct subscription lookup (most authoritative source)
  if (subscriptionId) {
    try {
      const sub = await dodo.subscriptions.retrieve(subscriptionId);
      if (sub && doesDodoRecordBelongToUser(sub, userId, userEmail)) {
        if (isDodoSubscriptionActive(sub)) {
          verifiedSubscription = sub;
        } else {
          staleAuthoritativeSub = sub;
        }
      }
    } catch (e: any) {
      console.warn(`[Dodo Verify] Could not retrieve subscription ${subscriptionId}:`, e?.message);
    }
  }

  // 2. Direct payment lookup (strictly requires un-revoked payment + active linked subscription)
  if (!verifiedSubscription && paymentId) {
    try {
      const payment = await dodo.payments.retrieve(paymentId);
      if (
        payment &&
        payment.status === "succeeded" &&
        doesDodoRecordBelongToUser(payment, userId, userEmail) &&
        !isPaymentRevokedOrDisputed(payment)
      ) {
        if (payment.subscription_id) {
          // NEVER trust an old payment alone — verify its linked subscription is still active
          try {
            const linkedSub = await dodo.subscriptions.retrieve(payment.subscription_id);
            if (linkedSub && isDodoSubscriptionActive(linkedSub)) {
              verifiedSubscription = linkedSub;
              verifiedPayment = payment;
            } else if (linkedSub) {
              staleAuthoritativeSub = linkedSub;
            }
          } catch (subErr: any) {
            console.warn(
              `[Dodo Verify] Could not retrieve linked subscription ${payment.subscription_id}:`,
              subErr?.message
            );
          }
        } else if (
          isFreshUnrevokedCheckoutPayment(payment) &&
          resolvePaidPlanTierFromDodoRecord(payment) !== null
        ) {
          // Fresh (<24h) un-refunded checkout payment while subscription object is finalizing
          verifiedPayment = payment;
        }
      }
    } catch (e: any) {
      console.warn(`[Dodo Verify] Could not retrieve payment ${paymentId}:`, e?.message);
    }
  }

  // 3. Re-verify existing stored dodo_subscription_id against Dodo (catches upgrades, renewals & missed cancellations)
  if (!verifiedSubscription && !verifiedPayment && existingSub?.dodo_subscription_id) {
    try {
      const existingLive = await dodo.subscriptions.retrieve(existingSub.dodo_subscription_id);
      if (existingLive) {
        if (isDodoSubscriptionActive(existingLive)) {
          verifiedSubscription = existingLive;
        } else {
          staleAuthoritativeSub = existingLive;
        }
      }
    } catch (e: any) {
      console.warn(
        `[Dodo Verify] Could not re-verify stored subscription ${existingSub.dodo_subscription_id}:`,
        e?.message
      );
    }
  }

  // 4. Fallback: scan ONLY active/trialing Dodo subscriptions belonging to this user.
  //    CRITICAL: We intentionally do NOT scan historical `dodo.payments.list()` so canceled/refunded
  //    users can NEVER resurrect free access from old succeeded payments.
  if (!verifiedSubscription && !verifiedPayment) {
    try {
      const subs = dodo.subscriptions.list({ page_size: 25 });
      for await (const sub of subs) {
        if (doesDodoRecordBelongToUser(sub, userId, userEmail) && isDodoSubscriptionActive(sub)) {
          verifiedSubscription = sub;
          break;
        }
      }
    } catch (listErr: any) {
      console.warn("[Dodo Verify] Error scanning active subscriptions:", listErr?.message);
    }
  }

  // If no active subscription/payment exists, self-heal downward if Dodo reported the stored sub is canceled/past_due
  if (!verifiedSubscription && !verifiedPayment) {
    if (staleAuthoritativeSub && existingSub?.dodo_subscription_id) {
      const state = resolveWebhookSubscriptionState(
        staleAuthoritativeSub,
        `subscription.${String(staleAuthoritativeSub.status || "cancelled").toLowerCase()}`
      );
      await adminSupabase
        .from("subscriptions")
        .update({
          status: state.status,
          cancel_at_period_end: state.cancelAtPeriodEnd,
          ...(staleAuthoritativeSub.next_billing_date
            ? { current_period_end: staleAuthoritativeSub.next_billing_date }
            : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", userId);
    }
    return { success: false, reason: "no_active_subscription" as const };
  }

  // Strictly resolve paid plan tier — never blindly guess "pro"
  const resolvedPlanId =
    resolvePaidPlanTierFromDodoRecord(verifiedSubscription) ||
    resolvePaidPlanTierFromDodoRecord(verifiedPayment);

  if (!resolvedPlanId) {
    console.error("[Dodo Verify] Unrecognized product_id on verified Dodo record", {
      userId,
      subscriptionId: verifiedSubscription?.subscription_id,
      paymentId: verifiedPayment?.payment_id,
    });
    return { success: false, reason: "unrecognized_product" as const };
  }

  const resolvedStatus = verifiedSubscription
    ? mapDodoSubscriptionStatus(verifiedSubscription.status)
    : "active";
  const cancelAtPeriodEnd = Boolean(verifiedSubscription?.cancel_at_next_billing_date);

  const customerId =
    verifiedSubscription?.customer?.customer_id ||
    (verifiedSubscription as any)?.customer_id ||
    verifiedPayment?.customer?.customer_id ||
    (verifiedPayment as any)?.customer_id ||
    existingSub?.dodo_customer_id ||
    null;

  const resolvedSubId =
    verifiedSubscription?.subscription_id ||
    verifiedPayment?.subscription_id ||
    existingSub?.dodo_subscription_id ||
    null;

  const resolvedPayId = verifiedPayment?.payment_id || existingSub?.dodo_payment_id || null;

  const nextBilling =
    verifiedSubscription?.next_billing_date ||
    existingSub?.current_period_end ||
    new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  // Preserve BOTH daily AI and manual apply counters for today (UTC) so re-verifying cannot reset quotas
  const todayDate = new Date().toISOString().split("T")[0];
  const isSameDay =
    Boolean(existingSub?.daily_usage_date) &&
    String(existingSub?.daily_usage_date).split("T")[0] === todayDate;

  const preserveAiCount =
    isSameDay && typeof existingSub?.daily_ai_applies_count === "number"
      ? existingSub.daily_ai_applies_count
      : 0;
  const preserveManualCount =
    isSameDay && typeof existingSub?.daily_manual_applies_count === "number"
      ? existingSub.daily_manual_applies_count
      : 0;

  const { error } = await adminSupabase
    .from("subscriptions")
    .upsert(
      {
        user_id: userId,
        dodo_customer_id: customerId,
        dodo_subscription_id: resolvedSubId,
        dodo_payment_id: resolvedPayId,
        last_payment_details: verifiedSubscription || verifiedPayment,
        plan_id: resolvedPlanId,
        status: resolvedStatus,
        cancel_at_period_end: cancelAtPeriodEnd,
        payment_provider: "dodo",
        daily_ai_applies_count: preserveAiCount,
        daily_manual_applies_count: preserveManualCount,
        daily_usage_date: todayDate,
        current_period_end: nextBilling,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );

  if (error) {
    console.error("[Dodo Verify] Supabase upsert error:", error.message);
    throw error;
  }

  return {
    success: true as const,
    planId: resolvedPlanId,
    status: resolvedStatus,
    cancelAtPeriodEnd,
  };
}

/**
 * GET /api/dodopayments/verify
 * Optional direct redirect return handler from Dodo checkout
 */
export async function GET(req: Request) {
  const { searchParams, origin } = new URL(req.url);
  const paymentId = searchParams.get("payment_id");
  const subscriptionId = searchParams.get("subscription_id");
  const safeRedirect = sanitizeWebRedirectPath(searchParams.get("redirect"), "/dashboard");
  const isMobile = searchParams.get("mobile") === "true";

  let verified = false;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user && verifyLimiter.check(user.id).allowed) {
      const res = await syncPaymentForUser(user.id, user.email, paymentId, subscriptionId);
      verified = res.success;
    }
  } catch (err: any) {
    console.warn("[Dodo Verify GET] Warning syncing payment:", err?.message);
  }

  if (isMobile) {
    const qs = new URLSearchParams({
      status: verified ? "success" : "pending",
      returnPath: safeRedirect,
    });
    if (paymentId) qs.set("payment_id", paymentId);
    if (subscriptionId) qs.set("subscription_id", subscriptionId);
    return NextResponse.redirect(`jobvanta://payment/callback?${qs.toString()}`);
  }

  const separator = safeRedirect.includes("?") ? "&" : "?";
  const flag = verified ? "payment=success" : "payment=pending";
  return NextResponse.redirect(`${origin}${safeRedirect}${separator}${flag}`);
}

/**
 * POST /api/dodopayments/verify
 * Called explicitly after checkout return or manual "Sync / Restore Purchase" action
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

    const limit = verifyLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many verification requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = VerifyPostSchema.safeParse(rawBody);
    const paymentId = parsed.success ? parsed.data.paymentId || parsed.data.payment_id || null : null;
    const subscriptionId = parsed.success
      ? parsed.data.subscriptionId || parsed.data.subscription_id || null
      : null;

    const result = await syncPaymentForUser(user.id, user.email, paymentId, subscriptionId);

    if (!result.success) {
      // Only report `already_active` for valid non-expired non-Dodo entitlements (e.g. admin_grant / IAP)
      const adminSupabase = createAdminClient();
      const { data: existingSub } = await adminSupabase
        .from("subscriptions")
        .select("status, plan_id, current_period_end, payment_provider")
        .eq("user_id", user.id)
        .maybeSingle();

      const resolvedTier = resolvePlanTier(
        existingSub?.plan_id,
        existingSub?.status,
        existingSub?.current_period_end
      );

      if (resolvedTier !== "free" && existingSub?.payment_provider !== "dodo") {
        return NextResponse.json({
          status: "already_active",
          planId: resolvedTier,
        });
      }

      return NextResponse.json({ status: "no_payment_found" });
    }

    return NextResponse.json({
      status: "synced",
      planId: result.planId,
      cancelAtPeriodEnd: result.cancelAtPeriodEnd,
    });
  } catch (err: any) {
    console.error("[Dodo Verify POST] Error:", err?.message || err);
    return NextResponse.json(
      { error: "Unable to verify payment status right now. Please try again shortly." },
      { status: 500 }
    );
  }
}
