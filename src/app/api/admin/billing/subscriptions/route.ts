import { NextRequest, NextResponse } from "next/server";
import { requireAdminRole } from "@/services/admin/adminAuthService";
import { AdminFinancialService } from "@/services/admin/adminFinancialService";
import { ADMIN_SECTION_ROLES, getAdminHttpStatus } from "@/utils/adminRbac";

export async function GET(req: NextRequest) {
  try {
    await requireAdminRole(ADMIN_SECTION_ROLES.billing);

    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status") || "all";
    const search = searchParams.get("search") || undefined;

    const subscriptions = await AdminFinancialService.listSubscriptions({
      status,
      search,
    });

    return NextResponse.json({
      success: true,
      subscriptions,
    });
  } catch (err: any) {
    console.error("Admin subscriptions error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to list subscriptions" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
