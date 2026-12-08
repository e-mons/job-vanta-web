import { NextResponse } from "next/server";
import { z } from "zod";
import { dodo } from "@/utils/dodo/server";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  resolveTrustedSiteUrl,
  sanitizePortalReturnUrl,
} from "@/utils/billingHelpers";

export const dynamic = "force-dynamic";

const portalLimiter = createUserRateLimiter(10, 60_000);

const PortalRequestSchema = z.object({
  returnUrl: z.string().trim().max(500).optional().nullable(),
});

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

    const limit = portalLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many billing portal requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsedBody = PortalRequestSchema.safeParse(rawBody);
    const requestedReturnUrl = parsedBody.success ? parsedBody.data.returnUrl : null;

    const { data: subscription } = await supabase
      .from("subscriptions")
      .select("dodo_customer_id, status, plan_id, payment_provider")
      .eq("user_id", user.id)
      .maybeSingle();

    const provider = String(subscription?.payment_provider || "").trim().toLowerCase();
    if (
      !subscription?.dodo_customer_id &&
      (provider === "apple_iap" || provider === "google_play" || provider === "revenuecat")
    ) {
      return NextResponse.json(
        {
          error:
            "Your subscription is managed via Apple App Store or Google Play. Manage renewals and invoices in your device subscription settings.",
          code: "MANAGED_BY_EXTERNAL_STORE",
        },
        { status: 400 }
      );
    }

    let customerId = subscription?.dodo_customer_id;

    // Fallback: If no customer ID saved yet, attempt verified lookup by user email
    if (!customerId && user.email) {
      try {
        const customersList = await dodo.customers.list({ email: user.email });
        const matched = customersList.items?.find(
          (c: any) => c.email?.toLowerCase() === user.email?.toLowerCase()
        );
        if (matched?.customer_id) {
          customerId = matched.customer_id;
          // Use service-role admin client because `subscriptions` has no authenticated UPDATE policy
          const adminSupabase = createAdminClient();
          await adminSupabase
            .from("subscriptions")
            .update({ dodo_customer_id: customerId, updated_at: new Date().toISOString() })
            .eq("user_id", user.id);
        }
      } catch (lookupErr: any) {
        console.warn("[Dodo Portal] Customer lookup warning:", lookupErr?.message);
      }
    }

    if (!customerId) {
      return NextResponse.json(
        {
          error:
            "No active billing profile found. Subscribe to Job Hunter Pro or Career Accelerator first to access invoices and payment settings.",
        },
        { status: 400 }
      );
    }

    const siteUrl = resolveTrustedSiteUrl(req);
    const safeReturnUrl = sanitizePortalReturnUrl(requestedReturnUrl, siteUrl);
    const portalSession = await dodo.customers.customerPortal.create(customerId, {
      return_url: safeReturnUrl,
    });

    return NextResponse.json({ url: portalSession.link });
  } catch (err: any) {
    console.error("[Dodo Portal] Error:", err?.message || err);
    return NextResponse.json(
      { error: "Unable to open the billing portal right now. Please try again shortly." },
      { status: 500 }
    );
  }
}
