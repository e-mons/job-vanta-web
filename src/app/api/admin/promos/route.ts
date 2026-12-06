import { NextRequest, NextResponse } from "next/server";
import { requireAdminRole } from "@/services/admin/adminAuthService";
import {
  AdminCommercialError,
  AdminFinancialService,
} from "@/services/admin/adminFinancialService";
import { ADMIN_SECTION_ROLES, getAdminHttpStatus } from "@/utils/adminRbac";
import {
  createPromoSchema,
  togglePromoSchema,
} from "@/utils/adminCommercialHelpers";

export async function GET() {
  try {
    await requireAdminRole(ADMIN_SECTION_ROLES.promos);

    const promos = await AdminFinancialService.listPromoCodes();

    return NextResponse.json({
      success: true,
      promos,
    });
  } catch (err: any) {
    console.error("Admin list promos error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to list promo codes" },
      { status: getAdminHttpStatus(err) }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const adminContext = await requireAdminRole(["super_admin", "platform_admin"]);

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
    }

    const parsed = createPromoSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid promo code details." },
        { status: 400 }
      );
    }

    const { code, discountType, discountValue, planId, maxRedemptions, expiresAt } =
      parsed.data;

    const created = await AdminFinancialService.createPromoCode({
      code,
      discountType,
      discountValue,
      planId,
      maxRedemptions: maxRedemptions ?? null,
      expiresAt: expiresAt ?? null,
      adminUserId: adminContext.userId,
      adminEmail: adminContext.email,
    });

    return NextResponse.json({
      success: true,
      promo: created,
    });
  } catch (err: any) {
    if (err instanceof AdminCommercialError && err.code === "PROMO_DUPLICATE") {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    console.error("Admin create promo error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to create promo code" },
      { status: getAdminHttpStatus(err) }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const adminContext = await requireAdminRole(["super_admin", "platform_admin"]);

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
    }

    const parsed = togglePromoSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid promo toggle payload." },
        { status: 400 }
      );
    }

    const { id, isActive } = parsed.data;
    await AdminFinancialService.togglePromoCode(id, isActive, {
      adminUserId: adminContext.userId,
      adminEmail: adminContext.email,
    });

    return NextResponse.json({
      success: true,
      message: `Promo code ${isActive ? "activated" : "deactivated"} successfully.`,
    });
  } catch (err: any) {
    if (err instanceof AdminCommercialError && err.code === "NOT_FOUND") {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    console.error("Admin toggle promo error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to toggle promo code" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
