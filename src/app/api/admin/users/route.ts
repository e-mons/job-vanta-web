import { NextRequest, NextResponse } from "next/server";
import { requireAdminRole } from "@/services/admin/adminAuthService";
import { AdminFinancialService } from "@/services/admin/adminFinancialService";
import { ADMIN_SECTION_ROLES, getAdminHttpStatus } from "@/utils/adminRbac";
import { adminUserActionSchema } from "@/utils/adminCommercialHelpers";

export async function GET(req: NextRequest) {
  try {
    await requireAdminRole(ADMIN_SECTION_ROLES.users);

    const { searchParams } = new URL(req.url);
    const search = searchParams.get("search") || undefined;
    const rawLimit = searchParams.get("limit") ? Number(searchParams.get("limit")) : 50;
    const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.floor(rawLimit))) : 50;

    const { users, totalCount } = await AdminFinancialService.listCandidateUsersWithCount({
      search,
      limit,
    });

    return NextResponse.json({
      success: true,
      users,
      totalCount,
    });
  } catch (err: any) {
    console.error("Admin list users error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to list candidate users" },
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

    const parsed = adminUserActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid user action payload." },
        { status: 400 }
      );
    }

    if (parsed.data.action === "reset_limits") {
      await AdminFinancialService.resetUserDailyUsage(
        parsed.data.userId,
        adminContext.userId,
        adminContext.email
      );
      return NextResponse.json({
        success: true,
        message: "User daily AI applies and resume limits reset successfully.",
      });
    }

    await AdminFinancialService.overrideUserSubscription({
      userId: parsed.data.userId,
      planId: parsed.data.planId,
      status: "active",
      durationDays: parsed.data.durationDays,
      reason: parsed.data.reason || "Admin gift plan",
      adminUserId: adminContext.userId,
      adminEmail: adminContext.email,
    });

    return NextResponse.json({
      success: true,
      message: `Plan ${parsed.data.planId.toUpperCase()} successfully granted for ${parsed.data.durationDays} days.`,
    });
  } catch (err: any) {
    console.error("Admin user action error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to perform user action" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
