import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { resolvePlanTier } from "@/config/planCatalog";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  canRevenueCatMutateExistingSubscription,
  evaluateRevenueCatSubscriberPayload,
} from "@/utils/revenueCatHelpers";

export const dynamic = "force-dynamic";

const rcSyncLimiter = createUserRateLimiter(12, 60_000);

function preserveTodayCounters(existingSub: any, todayDate: string) {
  const isSameDay =
    Boolean(existingSub?.daily_usage_date) &&
    String(existingSub.daily_usage_date).split("T")[0] === todayDate;

  return {
    daily_ai_applies_count:
      isSameDay && typeof existingSub?.daily_ai_applies_count === "number"
        ? existingSub.daily_ai_applies_count
        : 0,
    daily_manual_applies_count:
      isSameDay && typeof existingSub?.daily_manual_applies_count === "number"
        ? existingSub.daily_manual_applies_count
        : 0,
  };
}

/**
 * POST /api/revenuecat/sync
 *
 * Server-side authoritative verification of the signed-in user's Apple App Store / Google Play
 * subscription via RevenueCat's REST API (`GET /v1/subscribers/{userId}`).
 *
 * Called immediately after an in-app purchase or "Restore Purchases" on mobile so paid quotas
 * unlock instantaneously without waiting for async webhook delivery — and without ever trusting
 * client-supplied entitlement claims.
 */
export async function POST() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const limit = rcSyncLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many sync requests. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const secretApiKey = process.env.REVENUECAT_SECRET_API_KEY?.trim();
    if (!secretApiKey || secretApiKey.startsWith("YOUR_") || secretApiKey.startsWith("sk_YOUR")) {
      return NextResponse.json(
        {
          status: "not_configured",
          error:
            "RevenueCat server verification key (REVENUECAT_SECRET_API_KEY) is not configured yet.",
        },
        { status: 503 }
      );
    }

    const rcResponse = await fetch(
      `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(user.id)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${secretApiKey}`,
          Accept: "application/json",
          "X-Platform": "server",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      }
    );

    if (rcResponse.status === 404) {
      return NextResponse.json({ status: "no_active_entitlement" });
    }

    if (!rcResponse.ok) {
      console.error("[RevenueCat Sync] Upstream API error:", rcResponse.status);
      return NextResponse.json(
        { error: "Could not verify store subscription with RevenueCat right now." },
        { status: 502 }
      );
    }

    const rcPayload = await rcResponse.json();
    const evaluated = evaluateRevenueCatSubscriberPayload(rcPayload);

    const adminSupabase = createAdminClient();
    const { data: existingSub } = await adminSupabase
      .from("subscriptions")
      .select(
        "plan_id, status, current_period_end, cancel_at_period_end, payment_provider, dodo_customer_id, dodo_subscription_id, dodo_payment_id, revenuecat_customer_id, external_subscription_id, daily_ai_applies_count, daily_manual_applies_count, daily_usage_date"
      )
      .eq("user_id", user.id)
      .maybeSingle();

    if (evaluated.hasActiveEntitlement && evaluated.planTier) {
      const todayDate = new Date().toISOString().split("T")[0];
      const counters = preserveTodayCounters(existingSub, todayDate);
      const nextPeriodEnd =
        evaluated.currentPeriodEnd ||
        existingSub?.current_period_end ||
        new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

      const { error: upsertErr } = await adminSupabase.from("subscriptions").upsert(
        {
          user_id: user.id,
          plan_id: evaluated.planTier,
          status: evaluated.status,
          cancel_at_period_end: evaluated.cancelAtPeriodEnd,
          payment_provider: evaluated.paymentProvider,
          revenuecat_customer_id: user.id,
          external_subscription_id:
            evaluated.externalSubscriptionId || existingSub?.external_subscription_id || null,
          dodo_customer_id: existingSub?.dodo_customer_id || null,
          dodo_subscription_id: existingSub?.dodo_subscription_id || null,
          dodo_payment_id: existingSub?.dodo_payment_id || null,
          last_payment_details: {
            source: "revenuecat_sync",
            product_id: evaluated.rawProductId,
            synced_at: new Date().toISOString(),
          },
          daily_ai_applies_count: counters.daily_ai_applies_count,
          daily_manual_applies_count: counters.daily_manual_applies_count,
          daily_usage_date: todayDate,
          current_period_end: nextPeriodEnd,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );

      if (upsertErr) {
        console.error("[RevenueCat Sync] Supabase upsert error:", upsertErr.message);
        throw upsertErr;
      }

      return NextResponse.json({
        status: "synced",
        planId: evaluated.planTier,
        paymentProvider: evaluated.paymentProvider,
        cancelAtPeriodEnd: evaluated.cancelAtPeriodEnd,
        currentPeriodEnd: nextPeriodEnd,
      });
    }

    // No active RevenueCat entitlement found.
    // Self-heal downward ONLY if the stored subscription was managed by Apple/Google/RevenueCat.
    const existingProvider = String(existingSub?.payment_provider || "").trim().toLowerCase();
    const isStoreManaged =
      existingProvider === "apple_iap" ||
      existingProvider === "google_play" ||
      existingProvider === "revenuecat";

    if (
      existingSub &&
      isStoreManaged &&
      canRevenueCatMutateExistingSubscription(existingSub, "update_status")
    ) {
      const existingTier = resolvePlanTier(
        existingSub.plan_id,
        existingSub.status,
        existingSub.current_period_end
      );
      if (existingTier !== "free") {
        await adminSupabase
          .from("subscriptions")
          .update({
            status: "canceled",
            cancel_at_period_end: false,
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", user.id);
      }
      return NextResponse.json({ status: "no_active_entitlement" });
    }

    // If user holds an active Web (Dodo) or admin_grant plan, preserve it and report already_active
    const existingTier = resolvePlanTier(
      existingSub?.plan_id,
      existingSub?.status,
      existingSub?.current_period_end
    );
    if (existingTier !== "free") {
      return NextResponse.json({
        status: "already_active",
        planId: existingTier,
        paymentProvider: existingSub?.payment_provider || "dodo",
      });
    }

    return NextResponse.json({ status: "no_active_entitlement" });
  } catch (err: any) {
    console.error("[RevenueCat Sync] Error:", err?.message || err);
    return NextResponse.json(
      { error: "Unable to synchronize your store subscription right now. Please try again shortly." },
      { status: 500 }
    );
  }
}
