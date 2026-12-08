import { NextResponse } from "next/server";
import { dodo } from "@/utils/dodo/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { getPlanDisplayName, resolvePlanTier } from "@/config/planCatalog";
import {
  resolvePaidPlanTierFromDodoRecord,
  resolveWebhookSubscriptionState,
} from "@/utils/billingHelpers";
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

async function redeemPromoAtomicallyIfPresent(
  supabase: ReturnType<typeof createAdminClient>,
  promoCode: string | null | undefined,
  userId: string,
  paymentId: string
) {
  if (!promoCode || typeof promoCode !== "string" || !promoCode.trim()) return;
  const { error } = await supabase.rpc("redeem_promo_code", {
    p_code: promoCode.trim().toUpperCase(),
    p_user_id: userId,
    p_payment_id: paymentId,
  });
  if (error) {
    console.warn("[Dodo Webhook] Atomic promo redemption warning:", error.message);
  }
}

async function resolveAuthoritativePlanForEvent(
  eventData: any,
  existingPlanId?: string | null
): Promise<{ planTier: "pro" | "unlimited" | null; fetchedSub: any | null }> {
  const direct = resolvePaidPlanTierFromDodoRecord(eventData);
  if (direct) return { planTier: direct, fetchedSub: null };

  // If product_id was omitted on a payment/subscription webhook, fetch the authoritative subscription from Dodo
  const subId = eventData?.subscription_id || null;
  if (subId) {
    try {
      const liveSub = await dodo.subscriptions.retrieve(subId);
      const fromLive = resolvePaidPlanTierFromDodoRecord(liveSub);
      if (fromLive) return { planTier: fromLive, fetchedSub: liveSub };
    } catch (e: any) {
      console.warn(`[Dodo Webhook] Could not retrieve subscription ${subId} for product resolution:`, e?.message);
    }
  }

  const metaTier = resolvePlanTier(eventData?.metadata?.targetPlanTier || eventData?.metadata?.productId);
  if (metaTier === "pro" || metaTier === "unlimited") {
    return { planTier: metaTier, fetchedSub: null };
  }

  const existingTier = resolvePlanTier(existingPlanId);
  if (existingTier === "pro" || existingTier === "unlimited") {
    return { planTier: existingTier, fetchedSub: null };
  }

  return { planTier: null, fetchedSub: null };
}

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
    eventData.payment_id ||
    eventData.subscription_id ||
    eventData.refund_id ||
    eventData.dispute_id ||
    null;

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
      subscription_id: eventData.subscription_id ?? null,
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

    if (!userId) {
      return NextResponse.json({ received: true, unresolvedUser: true });
    }

    const { data: existingSub } = await supabase
      .from("subscriptions")
      .select(
        "plan_id, status, current_period_end, cancel_at_period_end, dodo_customer_id, dodo_subscription_id, dodo_payment_id, daily_ai_applies_count, daily_manual_applies_count, daily_usage_date"
      )
      .eq("user_id", userId)
      .maybeSingle();

    const todayDate = new Date().toISOString().split("T")[0];
    const counters = preserveTodayCounters(existingSub, todayDate);

    switch (eventType) {
      case "payment.succeeded": {
        const incomingSubId = eventData.subscription_id || null;
        const incomingCustomerId = eventData.customer_id || eventData.customer?.customer_id || null;
        const incomingPaymentId = eventData.payment_id || null;

        // Guard against out-of-order delayed payment.succeeded resurrecting an already-canceled subscription
        if (
          incomingSubId &&
          existingSub?.dodo_subscription_id === incomingSubId &&
          existingSub?.status === "canceled"
        ) {
          try {
            const liveSub = await dodo.subscriptions.retrieve(incomingSubId);
            const liveState = resolveWebhookSubscriptionState(liveSub, "subscription.updated");
            if (liveState.status === "canceled") {
              console.info(
                `[Dodo Webhook] Ignoring out-of-order payment.succeeded for already-canceled sub ${incomingSubId}`
              );
              break;
            }
          } catch {
            // Continue cautiously if lookup unavailable
          }
        }

        const { planTier, fetchedSub } = await resolveAuthoritativePlanForEvent(
          eventData,
          existingSub?.plan_id
        );

        if (!planTier) {
          console.error("[Dodo Webhook] Could not resolve paid plan tier on payment.succeeded", {
            userId,
            webhookId: effectiveWebhookId,
          });
          break;
        }

        const nextBilling =
          eventData.next_billing_date ||
          fetchedSub?.next_billing_date ||
          existingSub?.current_period_end ||
          new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

        const cancelAtPeriodEnd = Boolean(
          fetchedSub?.cancel_at_next_billing_date ?? eventData?.cancel_at_next_billing_date ?? false
        );

        const { error } = await supabase.from("subscriptions").upsert(
          {
            user_id: userId,
            dodo_customer_id: incomingCustomerId || existingSub?.dodo_customer_id || null,
            dodo_subscription_id: incomingSubId || existingSub?.dodo_subscription_id || null,
            dodo_payment_id: incomingPaymentId || existingSub?.dodo_payment_id || null,
            last_payment_details: eventData,
            plan_id: planTier,
            status: "active",
            cancel_at_period_end: cancelAtPeriodEnd,
            payment_provider: "dodo",
            daily_ai_applies_count: counters.daily_ai_applies_count,
            daily_manual_applies_count: counters.daily_manual_applies_count,
            daily_usage_date: todayDate,
            current_period_end: nextBilling,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" }
        );

        if (error) throw error;

        await redeemPromoAtomicallyIfPresent(
          supabase,
          eventData?.metadata?.promoCode,
          userId,
          incomingPaymentId || effectiveWebhookId
        );
        break;
      }

      case "subscription.active":
      case "subscription.renewed":
      case "subscription.plan_changed":
      case "subscription.updated": {
        const { planTier } = await resolveAuthoritativePlanForEvent(eventData, existingSub?.plan_id);
        const state = resolveWebhookSubscriptionState(eventData, eventType);
        const incomingCustomerId = eventData.customer_id || eventData.customer?.customer_id || null;
        const incomingSubId = eventData.subscription_id || null;

        // If status became active/trialing, we require a valid resolved paid plan
        const finalPlanId = planTier || existingSub?.plan_id || "free";

        const { error } = await supabase.from("subscriptions").upsert(
          {
            user_id: userId,
            dodo_customer_id: incomingCustomerId || existingSub?.dodo_customer_id || null,
            dodo_subscription_id: incomingSubId || existingSub?.dodo_subscription_id || null,
            dodo_payment_id: existingSub?.dodo_payment_id || null,
            last_payment_details: eventData,
            plan_id: finalPlanId,
            status: state.status,
            cancel_at_period_end: state.cancelAtPeriodEnd,
            payment_provider: "dodo",
            daily_ai_applies_count: counters.daily_ai_applies_count,
            daily_manual_applies_count: counters.daily_manual_applies_count,
            daily_usage_date: todayDate,
            current_period_end:
              eventData.next_billing_date ||
              existingSub?.current_period_end ||
              new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" }
        );

        if (error) throw error;

        if (eventType === "subscription.plan_changed" && planTier) {
          await sendPushToUser(supabase, {
            userId,
            notificationType: "application_update",
            title: "Plan Updated",
            body: `Your JobVanta subscription is now active on ${getPlanDisplayName(planTier)}. Your updated daily quotas are ready immediately.`,
            deepLink: "/dashboard/billing",
            dedupeKey: `billing_plan_changed:${effectiveWebhookId}`,
            recordInAppWhenNoDevice: true,
          }).catch(() => {});
        }
        break;
      }

      case "subscription.on_hold":
      case "subscription.failed":
      case "payment.failed": {
        const state = resolveWebhookSubscriptionState(eventData, eventType);
        await supabase
          .from("subscriptions")
          .update({
            status: state.status,
            cancel_at_period_end: false,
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
      case "subscription.cancelled": {
        const state = resolveWebhookSubscriptionState(eventData, eventType);
        const patch: Record<string, any> = {
          status: state.status,
          cancel_at_period_end: state.cancelAtPeriodEnd,
          updated_at: new Date().toISOString(),
        };
        if (eventData.next_billing_date) {
          patch.current_period_end = eventData.next_billing_date;
        }
        await supabase.from("subscriptions").update(patch).eq("user_id", userId);

        await sendPushToUser(supabase, {
          userId,
          notificationType: "application_update",
          title: state.cancelAtPeriodEnd
            ? "Cancellation Scheduled"
            : "Subscription Canceled",
          body: state.cancelAtPeriodEnd
            ? "Your subscription will remain active until the end of your current billing period. You can resume anytime in Billing & Plans."
            : "Your JobVanta paid subscription is no longer active. You can re-subscribe anytime from Billing & Plans.",
          deepLink: "/dashboard/billing",
          dedupeKey: `billing_canceled:${effectiveWebhookId}`,
          recordInAppWhenNoDevice: true,
        }).catch(() => {});
        break;
      }

      case "subscription.expired":
      case "refund.succeeded":
      case "dispute.opened":
      case "dispute.lost":
      case "dispute.accepted": {
        const state = resolveWebhookSubscriptionState(eventData, eventType);
        const patch: Record<string, any> = {
          status: state.status,
          cancel_at_period_end: false,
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
              : eventType.startsWith("dispute.")
                ? "Payment Dispute Received"
                : "Subscription Ended",
          body: "Your JobVanta paid subscription is no longer active. You can re-subscribe anytime from Billing & Plans.",
          deepLink: "/dashboard/billing",
          dedupeKey: `billing_revoked:${effectiveWebhookId}`,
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
