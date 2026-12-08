import { NextResponse } from "next/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { getPlanDisplayName } from "@/config/planCatalog";
import {
  canRevenueCatMutateExistingSubscription,
  extractRevenueCatUserId,
  resolveRevenueCatWebhookTransition,
  verifyRevenueCatWebhookAuth,
  type RevenueCatWebhookEvent,
} from "@/utils/revenueCatHelpers";
import { sendPushToUser } from "@/utils/expoPush";

export const dynamic = "force-dynamic";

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

async function resolveUserIdForRevenueCatEvent(
  supabase: ReturnType<typeof createAdminClient>,
  event: RevenueCatWebhookEvent
): Promise<string | null> {
  const directUuid = extractRevenueCatUserId(event);
  if (directUuid) return directUuid;

  const rcCustomer = (event.app_user_id || event.original_app_user_id || "").trim();
  if (rcCustomer) {
    const { data: byRc } = await supabase
      .from("subscriptions")
      .select("user_id")
      .eq("revenuecat_customer_id", rcCustomer)
      .maybeSingle();
    if (byRc?.user_id) return byRc.user_id;
  }

  const extSubId = (event.original_transaction_id || event.transaction_id || "").trim();
  if (extSubId) {
    const { data: byExt } = await supabase
      .from("subscriptions")
      .select("user_id")
      .eq("external_subscription_id", extSubId)
      .maybeSingle();
    if (byExt?.user_id) return byExt.user_id;
  }

  return null;
}

/**
 * POST /api/revenuecat/webhook
 *
 * Receives Apple App Store (StoreKit 2) and Google Play Billing subscription lifecycle events
 * from RevenueCat and synchronizes them into the unified `public.subscriptions` table.
 */
export async function POST(req: Request) {
  const expectedSecret = process.env.REVENUECAT_WEBHOOK_SECRET?.trim();
  if (!expectedSecret || expectedSecret.startsWith("YOUR_")) {
    console.error("[RevenueCat Webhook] REVENUECAT_WEBHOOK_SECRET is not configured");
    return NextResponse.json({ error: "Webhook configuration error" }, { status: 500 });
  }

  const authHeader = req.headers.get("authorization");
  if (!verifyRevenueCatWebhookAuth(authHeader, expectedSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const event: RevenueCatWebhookEvent | undefined = body?.event;
  if (!event || typeof event !== "object") {
    return NextResponse.json({ error: "Missing event payload" }, { status: 400 });
  }

  const eventType = String(event.type || "").trim().toUpperCase();
  if (eventType === "TEST") {
    return NextResponse.json({ received: true, test: true });
  }

  const supabase = createAdminClient();
  const effectiveWebhookId = `rc:${
    (event.id || "").trim() ||
    `${eventType}:${event.original_transaction_id || event.transaction_id || "unknown"}:${
      event.purchased_at_ms || Date.now()
    }`
  }`;

  const { error: idempErr } = await supabase.from("billing_webhook_events").insert({
    webhook_id: effectiveWebhookId,
    event_type: `revenuecat.${eventType.toLowerCase()}`,
    dodo_resource_id: event.original_transaction_id || event.transaction_id || null,
    payload_summary: {
      provider: "revenuecat",
      store: event.store ?? null,
      environment: event.environment ?? null,
      product_id: event.product_id ?? null,
      new_product_id: event.new_product_id ?? null,
      entitlement_ids: event.entitlement_ids ?? null,
      cancel_reason: event.cancel_reason ?? null,
    },
  });

  if (idempErr) {
    if (idempErr.code === "23505" || String(idempErr.message || "").includes("duplicate")) {
      return NextResponse.json({ received: true, duplicate: true });
    }
    console.warn("[RevenueCat Webhook] Idempotency log warning:", idempErr.message);
  }

  try {
    const userId = await resolveUserIdForRevenueCatEvent(supabase, event);
    if (userId) {
      await supabase
        .from("billing_webhook_events")
        .update({ user_id: userId })
        .eq("webhook_id", effectiveWebhookId);
    }

    if (!userId) {
      return NextResponse.json({ received: true, unresolvedUser: true });
    }

    const { data: existingSub } = await supabase
      .from("subscriptions")
      .select(
        "plan_id, status, current_period_end, cancel_at_period_end, payment_provider, dodo_customer_id, dodo_subscription_id, dodo_payment_id, revenuecat_customer_id, external_subscription_id, daily_ai_applies_count, daily_manual_applies_count, daily_usage_date"
      )
      .eq("user_id", userId)
      .maybeSingle();

    const transition = resolveRevenueCatWebhookTransition(event);
    if (transition.action === "ignore") {
      return NextResponse.json({ received: true, ignored: true, eventType });
    }

    if (!canRevenueCatMutateExistingSubscription(existingSub, transition.action)) {
      console.info(
        `[RevenueCat Webhook] Preserving active non-store subscription (${existingSub?.payment_provider}) for user ${userId} during ${eventType}`
      );
      return NextResponse.json({ received: true, skippedCrossProvider: true });
    }

    const todayDate = new Date().toISOString().split("T")[0];
    const counters = preserveTodayCounters(existingSub, todayDate);

    if (transition.action === "upsert_active" && transition.planTier) {
      const nextPeriodEnd =
        transition.currentPeriodEnd ||
        existingSub?.current_period_end ||
        new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

      const { error } = await supabase.from("subscriptions").upsert(
        {
          user_id: userId,
          plan_id: transition.planTier,
          status: transition.status,
          cancel_at_period_end: transition.cancelAtPeriodEnd,
          payment_provider: transition.paymentProvider,
          revenuecat_customer_id:
            transition.revenueCatCustomerId || existingSub?.revenuecat_customer_id || userId,
          external_subscription_id:
            transition.externalSubscriptionId || existingSub?.external_subscription_id || null,
          // Preserve existing Dodo identifiers for historical audit continuity
          dodo_customer_id: existingSub?.dodo_customer_id || null,
          dodo_subscription_id: existingSub?.dodo_subscription_id || null,
          dodo_payment_id: existingSub?.dodo_payment_id || null,
          last_payment_details: event as any,
          daily_ai_applies_count: counters.daily_ai_applies_count,
          daily_manual_applies_count: counters.daily_manual_applies_count,
          daily_usage_date: todayDate,
          current_period_end: nextPeriodEnd,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );

      if (error) throw error;

      if (transition.shouldNotify === "plan_changed") {
        await sendPushToUser(supabase, {
          userId,
          notificationType: "application_update",
          title: "Plan Updated",
          body: `Your JobVanta subscription is now active on ${getPlanDisplayName(transition.planTier)}. Your updated daily quotas are ready immediately.`,
          deepLink: "/subscription",
          dedupeKey: `rc_plan_changed:${effectiveWebhookId}`,
          recordInAppWhenNoDevice: true,
        }).catch(() => {});
      }
    } else if (transition.action === "update_status") {
      if (existingSub) {
        const patch: Record<string, any> = {
          status: transition.status,
          cancel_at_period_end: transition.cancelAtPeriodEnd,
          payment_provider: transition.paymentProvider,
          revenuecat_customer_id:
            transition.revenueCatCustomerId || existingSub.revenuecat_customer_id || userId,
          external_subscription_id:
            transition.externalSubscriptionId || existingSub.external_subscription_id || null,
          last_payment_details: event as any,
          updated_at: new Date().toISOString(),
        };
        if (transition.currentPeriodEnd) {
          patch.current_period_end = transition.currentPeriodEnd;
        }
        const { error } = await supabase
          .from("subscriptions")
          .update(patch)
          .eq("user_id", userId);
        if (error) throw error;
      }

      if (transition.shouldNotify === "cancel_scheduled") {
        await sendPushToUser(supabase, {
          userId,
          notificationType: "application_update",
          title: "Cancellation Scheduled",
          body: "Auto-renew is turned off. Your paid job application quotas remain active until the end of your current store billing period.",
          deepLink: "/subscription",
          dedupeKey: `rc_cancel_sched:${effectiveWebhookId}`,
          recordInAppWhenNoDevice: true,
        }).catch(() => {});
      } else if (transition.shouldNotify === "billing_issue") {
        await sendPushToUser(supabase, {
          userId,
          notificationType: "application_update",
          title: "Payment Action Needed",
          body: "Your App Store or Google Play renewal payment failed. Update your payment method in your device subscription settings to keep full access.",
          deepLink: "/subscription",
          dedupeKey: `rc_billing_issue:${effectiveWebhookId}`,
          recordInAppWhenNoDevice: true,
        }).catch(() => {});
      } else if (transition.shouldNotify === "refunded" || transition.shouldNotify === "canceled") {
        await sendPushToUser(supabase, {
          userId,
          notificationType: "application_update",
          title:
            transition.shouldNotify === "refunded"
              ? "Subscription Refunded"
              : "Subscription Ended",
          body: "Your JobVanta paid subscription is no longer active. You can re-subscribe anytime from Billing & Plans.",
          deepLink: "/subscription",
          dedupeKey: `rc_ended:${effectiveWebhookId}`,
          recordInAppWhenNoDevice: true,
        }).catch(() => {});
      }
    }

    return NextResponse.json({ received: true, eventType, action: transition.action });
  } catch (err: any) {
    console.error(`[RevenueCat Webhook] Handler failed for ${eventType}:`, err?.message || err);
    // Roll back idempotency row on transient failure so RevenueCat retries cleanly
    await supabase.from("billing_webhook_events").delete().eq("webhook_id", effectiveWebhookId);
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 });
  }
}
