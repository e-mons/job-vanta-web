import { NextResponse } from "next/server";
import { dodo } from "@/utils/dodo/server";
import { createAdminClient } from "@/utils/supabase/admin";

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.text();
  
  const signature = req.headers.get('webhook-signature') || '';
  const timestamp = req.headers.get('webhook-timestamp') || '';
  const id = req.headers.get('webhook-id') || '';

  let event: any;

  try {
    event = dodo.webhooks.unwrap(body, {
      headers: {
        'webhook-id': id,
        'webhook-signature': signature,
        'webhook-timestamp': timestamp,
      },
      key: process.env.DODO_WEBHOOK_SECRET,
    });
  } catch (err: any) {
    console.error(`Webhook signature verification failed: ${err.message}`);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  const supabase = createAdminClient();
  console.log(`[Dodo Webhook] Received event: ${event.type}`, { 
    id: event.data?.payment_id || event.data?.subscription_id,
    customer: event.data?.customer_id 
  });

  try {
    switch (event.type) {
      case "payment.succeeded": {
        // Dodo Payments exposes payment success logic
        // We can extract metadata assuming it was passed in checkout session
        const metadata = event.data.metadata;
        const userId = metadata?.userId;
        const customerId = event.data.customer_id;
        const subscriptionId = event.data.subscription_id;

        if (!userId) break;

        // Note: Dodo uses slightly different objects, assuming standard subscription event shape
        const rawPlanId = event.data.product_id || (event.data.product_cart && event.data.product_cart[0]?.product_id);
        let resolvedPlanId = "pro";
        if (
          rawPlanId === "pdt_0NqOHdBLk0mXOwlVKsvuu" ||
          rawPlanId === "pdt_0NewgKeXYMkBEofXpxy9Z" ||
          rawPlanId === "unlimited" ||
          rawPlanId === "enterprise"
        ) {
          resolvedPlanId = "unlimited";
        } else if (
          rawPlanId === "pdt_0NqOH0eHaZwO6jYa8QIrG" ||
          rawPlanId === "pdt_0Newfu26VwAPCKJBoT8z5" ||
          rawPlanId === "pro"
        ) {
          resolvedPlanId = "pro";
        } else if (rawPlanId) {
          resolvedPlanId = rawPlanId;
        }

        const todayDate = new Date().toISOString().split("T")[0];
        
        // Handle subscription upsert
        if (subscriptionId || userId) {
          const { error } = await supabase
            .from("subscriptions")
            .upsert({
              user_id: userId,
              dodo_customer_id: customerId || null,
              dodo_subscription_id: subscriptionId || null,
              dodo_payment_id: event.data.payment_id || null,
              last_payment_details: event.data,
              plan_id: resolvedPlanId,
              status: "active",
              daily_ai_applies_count: 0,
              daily_usage_date: todayDate,
              current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(), // fallback
              updated_at: new Date().toISOString(),
            }, { onConflict: 'user_id' });

          if (error) throw error;
        }
        break;
      }

      case "subscription.active":
      case "subscription.renewed":
      case "subscription.canceled": {
        const subscription = event.data;
        
        // Find user by dodo_subscription_id for exact match, fallback to dodo_customer_id if missing
        const { data: subData } = await supabase
          .from("subscriptions")
          .select("user_id")
          .eq(subscription.subscription_id ? "dodo_subscription_id" : "dodo_customer_id", subscription.subscription_id || subscription.customer_id)
          .single();

        if (subData) {
          await supabase
            .from("subscriptions")
            .update({
              status: subscription.status, // active, canceled, etc
              plan_id: subscription.product_id,
              current_period_end: subscription.next_billing_date || new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq("user_id", subData.user_id);
        }
        break;
      }
    }

    return NextResponse.json({ received: true });
  } catch (err: any) {
    console.error(`Webhook handler failed: ${err.message}`);
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 });
  }
}
