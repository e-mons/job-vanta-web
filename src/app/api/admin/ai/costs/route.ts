import { NextRequest, NextResponse } from "next/server";
import { requireAdminRole } from "@/services/admin/adminAuthService";
import { AdminFinancialService } from "@/services/admin/adminFinancialService";
import { ADMIN_SECTION_ROLES, getAdminHttpStatus } from "@/utils/adminRbac";

export async function GET(_req: NextRequest) {
  try {
    await requireAdminRole(ADMIN_SECTION_ROLES.ai_costs);

    const telemetry = await AdminFinancialService.getAICostTelemetry();

    return NextResponse.json({
      success: true,
      telemetry,
    });
  } catch (err: any) {
    console.error("Admin AI costs error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to load AI cost telemetry" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
