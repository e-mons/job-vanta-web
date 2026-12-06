import { NextResponse } from "next/server";
import { z } from "zod";
import { dodo } from "@/utils/dodo/server";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { normalizePlanIdForStorage } from "@/config/planCatalog";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  doesDodoRecordBelongToUser,
  mapDodoSubscriptionStatus,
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

async function syncPaymentForUser(
  userId: string,
  userEmail: string | null | undefined,
  paymentId?: string | null,
  subscriptionId?: string | null
) {
  const adminSupabase = createAdminClient();
  let foundPayment: any = null;
  let foundSubscription: any = null;

  // 1. Direct payment lookup with strict user ownership check (blocks IDOR)
  if (paymentId) {
    try {
      const payment = await dodo.payments.retrieve(paymentId);
      if (
        payment &&
        payment.status === "succeeded" &&
        doesDodoRecordBelongToUser(payment, userId, userEmail)
      ) {
        foundPayment = payment;
      }
    } catch (e: any) {
      console.warn(`[Dodo Verify] Could not retrieve payment ${paymentId}:`, e?.message);
    }
  }

  // 2. Direct subscription lookup with strict user ownership check & honest status validation
  if (!foundPayment && subscriptionId) {
    try {
      const sub = await dodo.subscriptions.retrieve(subscriptionId);
      const mapped = mapDodoSubscriptionStatus(sub?.status);
      if (
        sub &&
        (mapped === "active" || mapped === "trialing") &&
        doesDodoRecordBelongToUser(sub, userId, userEmail)
      ) {
        foundSubscription = sub;
      }
    } catch (e: any) {
      console.warn(`[Dodo Verify] Could not retrieve subscription ${subscriptionId}:`, e?.message);
    }
  }

  // 3. Fallback: scan recent payments strictly belonging to this user
  if (!foundPayment && !foundSubscription) {
    try {
      const payments = dodo.payments.list({ page_size: 20 });
      for await (const payment of payments) {
        if (
          payment.status === "succeeded" &&
          doesDodoRecordBelongToUser(payment, userId, userEmail)
        ) {
          foundPayment = payment;
          break;
        }
      }
    } catch (listErr: any) {
      console.warn("[Dodo Verify] Error scanning recent payments:", listErr?.message);
    }
  }

  // 4. Fallback: scan recent active subscriptions strictly belonging to this user
  if (!foundPayment && !foundSubscription) {
    try {
      const subs = dodo.subscriptions.list({ page_size: 20 });
      for await (const sub of subs) {
        const mapped = mapDodoSubscriptionStatus(sub?.status);
        if (
          (mapped === "active" || mapped === "trialing") &&
          doesDodoRecordBelongToUser(sub, userId, userEmail)
        ) {
          foundSubscription = sub;
          break;
        }
      }
    } catch (listErr: any) {
      console.warn("[Dodo Verify] Error scanning recent subscriptions:", listErr?.message);
    }
  }

  if (!foundPayment && !foundSubscription) {
    return { success: false, reason: "no_payment_found" };
  }

  // Resolve canonical plan tier from Dodo product_id
  const rawProductId = foundPayment
    ? foundPayment.product_id || (foundPayment.product_cart && foundPayment.product_cart[0]?.product_id)
    : foundSubscription?.product_id;

  const resolvedPlanId = normalizePlanIdForStorage(rawProductId, "pro");
  const resolvedStatus = foundSubscription
    ? mapDodoSubscriptionStatus(foundSubscription.status)
    : "active";

  const customerId = foundPayment
    ? foundPayment.customer?.customer_id || (foundPayment as any).customer_id
    : foundSubscription?.customer?.customer_id || (foundSubscription as any).customer_id;
  const resolvedSubId = foundPayment?.subscription_id || foundSubscription?.subscription_id || null;
  const resolvedPayId = foundPayment?.payment_id || null;
  const nextBilling =
    foundSubscription?.next_billing_date ||
    new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  // Preserve existing daily_ai_applies_count & daily_usage_date so re-verifying cannot reset quotas
  const { data: existingSub } = await adminSupabase
    .from("subscriptions")
    .select("daily_ai_applies_count, daily_usage_date")
    .eq("user_id", userId)
    .maybeSingle();

  const todayDate = new Date().toISOString().split("T")[0];
  const preserveCount =
    existingSub?.daily_usage_date &&
    String(existingSub.daily_usage_date).split("T")[0] === todayDate &&
    typeof existingSub.daily_ai_applies_count === "number"
      ? existingSub.daily_ai_applies_count
      : 0;

  const { error } = await adminSupabase
    .from("subscriptions")
    .upsert(
      {
        user_id: userId,
        dodo_customer_id: customerId || null,
        dodo_subscription_id: resolvedSubId,
        dodo_payment_id: resolvedPayId,
        last_payment_details: foundPayment || foundSubscription,
        plan_id: resolvedPlanId,
        status: resolvedStatus,
        daily_ai_applies_count: preserveCount,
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
    success: true,
    planId: resolvedPlanId,
    status: resolvedStatus,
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

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user && verifyLimiter.check(user.id).allowed) {
      await syncPaymentForUser(user.id, user.email, paymentId, subscriptionId);
    }
  } catch (err: any) {
    console.warn("[Dodo Verify GET] Warning syncing payment:", err?.message);
  }

  if (isMobile) {
    return NextResponse.redirect(
      `jobvanta://payment/callback?status=success&returnPath=${encodeURIComponent(safeRedirect)}`
    );
  }

  const separator = safeRedirect.includes("?") ? "&" : "?";
  return NextResponse.redirect(`${origin}${safeRedirect}${separator}payment=success`);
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
      const adminSupabase = createAdminClient();
      const { data: existingSub } = await adminSupabase
        .from("subscriptions")
        .select("status, plan_id")
        .eq("user_id", user.id)
        .maybeSingle();

      if (existingSub && (existingSub.status === "active" || existingSub.status === "trialing")) {
        return NextResponse.json({
          status: "already_active",
          planId: existingSub.plan_id,
        });
      }

      return NextResponse.json({ status: "no_payment_found" });
    }

    return NextResponse.json({
      status: "synced",
      planId: result.planId,
    });
  } catch (err: any) {
    console.error("[Dodo Verify POST] Error:", err?.message || err);
    return NextResponse.json(
      { error: "Unable to verify payment status right now. Please try again shortly." },
      { status: 500 }
    );
  }
}
