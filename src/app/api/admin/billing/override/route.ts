import { NextRequest, NextResponse } from "next/server";
import { requireAdminRole } from "@/services/admin/adminAuthService";
import { AdminFinancialService } from "@/services/admin/adminFinancialService";
import { getAdminHttpStatus } from "@/utils/adminRbac";
import { billingOverrideSchema } from "@/utils/adminCommercialHelpers";

export async function POST(req: NextRequest) {
  try {
    const adminContext = await requireAdminRole(["super_admin", "platform_admin"]);

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
    }

    const parsed = billingOverrideSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid override parameters." },
        { status: 400 }
      );
    }

    const { userId, planId, status, durationDays, reason } = parsed.data;

    await AdminFinancialService.overrideUserSubscription({
      userId,
      planId,
      status,
      durationDays,
      reason: reason || "Admin manual plan grant",
      adminUserId: adminContext.userId,
      adminEmail: adminContext.email,
    });

    return NextResponse.json({
      success: true,
      message: `Subscription successfully updated for user to ${planId.toUpperCase()}.`,
    });
  } catch (err: any) {
    console.error("Admin subscription override error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to override subscription" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
