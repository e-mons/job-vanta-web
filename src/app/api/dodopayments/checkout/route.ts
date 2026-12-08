import { NextResponse } from "next/server";
import { z } from "zod";
import { dodo } from "@/utils/dodo/server";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  evaluateCheckoutEligibility,
  isAllowedCheckoutProductId,
  resolveTrustedSiteUrl,
  sanitizeMobileCallbackUrl,
  sanitizeWebRedirectPath,
  validatePromoCodeRecord,
} from "@/utils/billingHelpers";
import { resolvePlanTier } from "@/config/planCatalog";

export const dynamic = "force-dynamic";

const checkoutLimiter = createUserRateLimiter(10, 60_000);

const CheckoutRequestSchema = z.object({
  productId: z.string().trim().min(2).max(120),
  redirectUrl: z.string().trim().max(500).optional().nullable(),
  redirectPath: z.string().trim().max(300).optional().nullable(),
  discountCode: z.string().trim().max(64).optional().nullable(),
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

    const limit = checkoutLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many checkout attempts. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = CheckoutRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "A valid subscription plan is required." }, { status: 400 });
    }

    const { productId, redirectUrl, redirectPath, discountCode } = parsed.data;

    if (!isAllowedCheckoutProductId(productId)) {
      return NextResponse.json({ error: "Invalid subscription product selected." }, { status: 400 });
    }

    const adminSupabase = createAdminClient();

    // Prevent double-billing: check if user already holds an active paid subscription
    const { data: existingSub } = await adminSupabase
      .from("subscriptions")
      .select("plan_id, status, current_period_end, dodo_subscription_id, payment_provider")
      .eq("user_id", user.id)
      .maybeSingle();

    const eligibility = evaluateCheckoutEligibility(existingSub, productId);
    if (!eligibility.allowed) {
      return NextResponse.json(
        {
          error: eligibility.message,
          code: eligibility.code,
          currentTier: eligibility.currentTier,
          targetTier: eligibility.targetTier,
        },
        { status: 409 }
      );
    }

    // Validate promo code against public.promo_codes if defined in JobVanta DB
    let cleanDiscountCode: string | undefined;
    if (discountCode && discountCode.trim().length > 0) {
      const normalizedCode = discountCode.trim().toUpperCase();
      const { data: promoRow } = await adminSupabase
        .from("promo_codes")
        .select("id, code, discount_type, discount_value, plan_id, max_redemptions, redemptions_count, is_active, expires_at")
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
        // Allow Dodo-native discount codes not mirrored in local promo_codes
        cleanDiscountCode = normalizedCode;
      }
    }

    const safePath = sanitizeWebRedirectPath(
      redirectPath || (typeof redirectUrl === "string" && redirectUrl.startsWith("/") ? redirectUrl : null),
      "/dashboard"
    );

    const siteUrl = resolveTrustedSiteUrl(req);
    let return_url = `${siteUrl}/payment-callback?redirect=${encodeURIComponent(safePath)}`;

    // Strict mobile deep-link allowlist (only jobvanta:// in prod; exp:// in dev)
    const safeMobileUrl = sanitizeMobileCallbackUrl(redirectUrl);
    if (safeMobileUrl) {
      return_url = `${siteUrl}/payment-callback?redirect_to_mobile=${encodeURIComponent(safeMobileUrl)}`;
    }

    const sessionPayload: any = {
      product_cart: [
        {
          product_id: productId,
          quantity: 1,
        },
      ],
      ...(user.email
        ? {
            customer: {
              email: user.email,
            },
          }
        : {}),
      return_url,
      metadata: {
        userId: user.id,
        targetPlanTier: resolvePlanTier(productId),
        productId,
        return_path: safePath,
        ...(safeMobileUrl ? { mobileRedirectUrl: safeMobileUrl } : {}),
        ...(cleanDiscountCode ? { promoCode: cleanDiscountCode } : {}),
      },
    };

    if (cleanDiscountCode) {
      sessionPayload.discount_code = cleanDiscountCode;
    }

    const session = await dodo.checkoutSessions.create(sessionPayload);

    return NextResponse.json({ url: session.checkout_url });
  } catch (err: any) {
    console.error("[Dodo Checkout] Error:", {
      status: err?.status,
      message: err?.message,
    });
    const status = typeof err?.status === "number" && err.status >= 400 && err.status < 500 ? err.status : 500;
    const safeMsg =
      status < 500
        ? "Could not start checkout with the provided plan or promo code. Please verify and try again."
        : "Unable to initialize checkout right now. Please try again shortly.";
    return NextResponse.json({ error: safeMsg }, { status });
  }
}
