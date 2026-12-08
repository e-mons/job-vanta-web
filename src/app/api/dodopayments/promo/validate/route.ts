import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  isAllowedCheckoutProductId,
  validatePromoCodeRecord,
} from "@/utils/billingHelpers";

export const dynamic = "force-dynamic";

const promoValidateLimiter = createUserRateLimiter(20, 60_000);

const ValidatePromoSchema = z.object({
  code: z.string().trim().min(2).max(64),
  productId: z.string().trim().min(2).max(120),
});

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ valid: false, error: "Unauthorized" }, { status: 401 });
    }

    const limit = promoValidateLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { valid: false, error: "Too many promo checks. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = ValidatePromoSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { valid: false, error: "Please enter a valid promo code and plan." },
        { status: 400 }
      );
    }

    const normalizedCode = parsed.data.code.trim().toUpperCase();
    const productId = parsed.data.productId.trim();

    if (!isAllowedCheckoutProductId(productId)) {
      return NextResponse.json(
        { valid: false, error: "Invalid subscription plan selected." },
        { status: 400 }
      );
    }

    const adminSupabase = createAdminClient();
    const { data: promo, error: dbErr } = await adminSupabase
      .from("promo_codes")
      .select("id, code, discount_type, discount_value, plan_id, max_redemptions, redemptions_count, is_active, expires_at")
      .ilike("code", normalizedCode)
      .maybeSingle();

    if (dbErr) {
      console.error("[Promo Validate] DB error:", dbErr.message);
      return NextResponse.json(
        { valid: false, error: "Could not verify promo code right now." },
        { status: 500 }
      );
    }

    const result = validatePromoCodeRecord(promo as any, productId);
    if (!result.valid) {
      return NextResponse.json(
        {
          valid: false,
          reason: result.reason,
          error: result.message,
        },
        { status: 200 }
      );
    }

    // Prevent showing a promo code as usable if this user already redeemed it
    if (promo?.id) {
      const { data: priorRedemption } = await adminSupabase
        .from("promo_redemptions")
        .select("id")
        .eq("promo_code_id", promo.id)
        .eq("user_id", user.id)
        .maybeSingle();

      if (priorRedemption) {
        return NextResponse.json(
          {
            valid: false,
            reason: "already_redeemed",
            error: "You have already redeemed this promo code.",
          },
          { status: 200 }
        );
      }
    }

    return NextResponse.json(result);
  } catch (err: any) {
    console.error("[Promo Validate] Exception:", err?.message || err);
    return NextResponse.json(
      { valid: false, error: "Could not verify promo code right now." },
      { status: 500 }
    );
  }
}
