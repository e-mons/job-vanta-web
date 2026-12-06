import { NextRequest, NextResponse } from "next/server";
import { requireAdminRole } from "@/services/admin/adminAuthService";
import { AdminFinancialService } from "@/services/admin/adminFinancialService";
import { ADMIN_SECTION_ROLES, getAdminHttpStatus } from "@/utils/adminRbac";

export async function GET(_req: NextRequest) {
  try {
    await requireAdminRole(ADMIN_SECTION_ROLES.overview);

    const overview = await AdminFinancialService.getExecutiveOverview();

    return NextResponse.json({
      success: true,
      data: overview,
    });
  } catch (err: any) {
    console.error("Admin financial overview error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to load financial overview" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
