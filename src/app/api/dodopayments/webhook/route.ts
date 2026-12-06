import { NextResponse } from "next/server";
import { dodo } from "@/utils/dodo/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { normalizePlanIdForStorage } from "@/config/planCatalog";
import { mapDodoSubscriptionStatus } from "@/utils/billingHelpers";
import { sendPushToUser } from "@/utils/expoPush";

export const dynamic = "force-dynamic";

async function resolveSubscriptionUserId(
  supabase: ReturnType<typeof createAdminClient>,
  data: any
): Promise<string | null> {
  const metaUserId =
    typeof data?.metadata?.userId === "string" && data.metadata.userId.trim()
      ? data.metadata.userId.trim()
      : null;
  if (metaUserId) return metaUserId;

  const subId = data?.subscription_id || null;
  if (subId) {
    const { data: bySub } = await supabase
      .from("subscriptions")
      .select("user_id")
      .eq("dodo_subscription_id", subId)
      .maybeSingle();
    if (bySub?.user_id) return bySub.user_id;
  }

  const customerId = data?.customer_id || data?.customer?.customer_id || null;
  if (customerId) {
    const { data: byCust } = await supabase
      .from("subscriptions")
      .select("user_id")
      .eq("dodo_customer_id", customerId)
      .maybeSingle();
    if (byCust?.user_id) return byCust.user_id;
  }

  const paymentId = data?.payment_id || null;
  if (paymentId) {
    const { data: byPay } = await supabase
      .from("subscriptions")
      .select("user_id")
      .eq("dodo_payment_id", paymentId)
      .maybeSingle();
    if (byPay?.user_id) return byPay.user_id;
  }

  return null;
}

async function incrementPromoRedemptionIfPresent(
  supabase: ReturnType<typeof createAdminClient>,
  promoCode?: string | null
) {
  if (!promoCode || typeof promoCode !== "string" || !promoCode.trim()) return;
  const code = promoCode.trim().toUpperCase();
  const { data: promo } = await supabase
    .from("promo_codes")
    .select("id, redemptions_count, max_redemptions")
    .ilike("code", code)
    .maybeSingle();

  if (!promo?.id) return;
  const current = Number(promo.redemptions_count || 0);
  if (typeof promo.max_redemptions === "number" && current >= promo.max_redemptions) {
    return;
  }

  await supabase
    .from("promo_codes")
    .update({
      redemptions_count: current + 1,
      updated_at: new Date().toISOString(),
    })
    .eq("id", promo.id)
    .eq("redemptions_count", current);
}

export async function POST(req: Request) {
  const webhookSecret = process.env.DODO_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    console.error("[Dodo Webhook] DODO_WEBHOOK_SECRET is not configured");
    return NextResponse.json({ error: "Webhook configuration error" }, { status: 500 });
  }

  const body = await req.text();
  const signature = req.headers.get("webhook-signature") || "";
  const timestamp = req.headers.get("webhook-timestamp") || "";
  const webhookId = req.headers.get("webhook-id") || "";

  let event: any;
  try {
    event = dodo.webhooks.unwrap(body, {
      headers: {
        "webhook-id": webhookId,
        "webhook-signature": signature,
        "webhook-timestamp": timestamp,
      },
      key: webhookSecret,
    });
  } catch (err: any) {
    console.error(`[Dodo Webhook] Signature verification failed: ${err?.message}`);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  const supabase = createAdminClient();
  const eventType = String(event?.type || "");
  const eventData = event?.data || {};
  const dodoResourceId =
    eventData.payment_id || eventData.subscription_id || eventData.refund_id || eventData.dispute_id || null;

  // Idempotency check via `billing_webhook_events` primary key (`webhook_id`)
  const effectiveWebhookId =
    webhookId.trim() || `${eventType}:${dodoResourceId || "unknown"}:${timestamp || Date.now()}`;

  const { error: idempErr } = await supabase.from("billing_webhook_events").insert({
    webhook_id: effectiveWebhookId,
    event_type: eventType,
    dodo_resource_id: dodoResourceId,
    payload_summary: {
      status: eventData.status ?? null,
      product_id: eventData.product_id ?? null,
      customer_id: eventData.customer_id ?? eventData.customer?.customer_id ?? null,
    },
  });

  if (idempErr) {
    if (idempErr.code === "23505" || String(idempErr.message || "").includes("duplicate")) {
      return NextResponse.json({ received: true, duplicate: true });
    }
    console.warn("[Dodo Webhook] Idempotency log warning:", idempErr.message);
  }

  try {
    const userId = await resolveSubscriptionUserId(supabase, eventData);
    if (userId) {
      await supabase
        .from("billing_webhook_events")
        .update({ user_id: userId })
        .eq("webhook_id", effectiveWebhookId);
    }

    switch (eventType) {
      case "payment.succeeded": {
        if (!userId) break;

        const rawPlanId =
          eventData.product_id ||
          (Array.isArray(eventData.product_cart) && eventData.product_cart[0]?.product_id);
        const resolvedPlanId = normalizePlanIdForStorage(rawPlanId, "pro");
        const customerId = eventData.customer_id || eventData.customer?.customer_id || null;
        const subscriptionId = eventData.subscription_id || null;
        const todayDate = new Date().toISOString().split("T")[0];

        // Preserve today's daily_ai_applies_count instead of wiping it on renewal
        const { data: existingSub } = await supabase
          .from("subscriptions")
          .select("daily_ai_applies_count, daily_usage_date")
          .eq("user_id", userId)
          .maybeSingle();

        const preserveCount =
          existingSub?.daily_usage_date &&
          String(existingSub.daily_usage_date).split("T")[0] === todayDate &&
          typeof existingSub.daily_ai_applies_count === "number"
            ? existingSub.daily_ai_applies_count
            : 0;

        const { error } = await supabase.from("subscriptions").upsert(
          {
            user_id: userId,
            dodo_customer_id: customerId,
            dodo_subscription_id: subscriptionId,
            dodo_payment_id: eventData.payment_id || null,
            last_payment_details: eventData,
            plan_id: resolvedPlanId,
            status: "active",
            daily_ai_applies_count: preserveCount,
            daily_usage_date: todayDate,
            current_period_end:
              eventData.next_billing_date ||
              new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" }
        );

        if (error) throw error;

        // Track local promo code redemptions once per unique webhook
        await incrementPromoRedemptionIfPresent(supabase, eventData?.metadata?.promoCode);
        break;
      }

      case "subscription.active":
      case "subscription.renewed": {
        if (!userId) break;
        const normalizedSubPlanId = normalizePlanIdForStorage(eventData.product_id, "pro");
        const mappedStatus = mapDodoSubscriptionStatus(eventData.status, eventType);
        const customerId = eventData.customer_id || eventData.customer?.customer_id || null;

        const { error } = await supabase.from("subscriptions").upsert(
          {
            user_id: userId,
            dodo_customer_id: customerId,
            dodo_subscription_id: eventData.subscription_id || null,
            plan_id: normalizedSubPlanId,
            status: mappedStatus,
            current_period_end:
              eventData.next_billing_date ||
              new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" }
        );
        if (error) throw error;
        break;
      }

      case "subscription.on_hold":
      case "subscription.failed":
      case "payment.failed": {
        if (!userId) break;
        const mappedStatus = mapDodoSubscriptionStatus(eventData.status, eventType);
        await supabase
          .from("subscriptions")
          .update({
            status: mappedStatus,
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", userId);

        await sendPushToUser(supabase, {
          userId,
          notificationType: "application_update",
          title: "Payment Action Needed",
          body: "Your recent JobVanta subscription payment failed. Update your payment method in Billing to restore full Pro/Accelerator access.",
          deepLink: "/dashboard/billing",
          dedupeKey: `billing_past_due:${effectiveWebhookId}`,
          recordInAppWhenNoDevice: true,
        }).catch(() => {});
        break;
      }

      case "subscription.canceled":
      case "subscription.cancelled":
      case "subscription.expired":
      case "refund.succeeded":
      case "dispute.opened": {
        if (!userId) break;
        const mappedStatus = mapDodoSubscriptionStatus(eventData.status, eventType);
        const patch: Record<string, any> = {
          status: mappedStatus,
          updated_at: new Date().toISOString(),
        };
        if (eventData.next_billing_date) {
          patch.current_period_end = eventData.next_billing_date;
        }
        await supabase.from("subscriptions").update(patch).eq("user_id", userId);

        await sendPushToUser(supabase, {
          userId,
          notificationType: "application_update",
          title:
            eventType === "refund.succeeded"
              ? "Subscription Refunded"
              : "Subscription Canceled",
          body: "Your JobVanta paid subscription is no longer active. You can re-subscribe anytime from Billing & Plans.",
          deepLink: "/dashboard/billing",
          dedupeKey: `billing_canceled:${effectiveWebhookId}`,
          recordInAppWhenNoDevice: true,
        }).catch(() => {});
        break;
      }
    }

    return NextResponse.json({ received: true });
  } catch (err: any) {
    console.error(`[Dodo Webhook] Handler failed for ${eventType}:`, err?.message || err);
    // Remove idempotency record on unexpected transient failure so Dodo can safely retry
    await supabase.from("billing_webhook_events").delete().eq("webhook_id", effectiveWebhookId);
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 });
  }
}
