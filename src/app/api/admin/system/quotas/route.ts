import { NextRequest, NextResponse } from "next/server";
import { requireAdminRole } from "@/services/admin/adminAuthService";
import { AdminFinancialService } from "@/services/admin/adminFinancialService";
import { ADMIN_SECTION_ROLES, getAdminHttpStatus } from "@/utils/adminRbac";
import { systemQuotasUpdateSchema } from "@/utils/aiTelemetryHelpers";

export async function GET() {
  try {
    await requireAdminRole(ADMIN_SECTION_ROLES.ai_costs);

    const quotas = await AdminFinancialService.getSystemQuotas();

    return NextResponse.json({
      success: true,
      quotas,
    });
  } catch (err: any) {
    console.error("Admin get quotas error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to load system quotas" },
      { status: getAdminHttpStatus(err) }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const adminContext = await requireAdminRole(["super_admin", "platform_admin", "ai_ops"]);

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
    }

    const parsed = systemQuotasUpdateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid quota configuration." },
        { status: 400 }
      );
    }

    const updated = await AdminFinancialService.updateSystemQuotas(parsed.data, {
      adminUserId: adminContext.userId,
      adminEmail: adminContext.email,
    });

    return NextResponse.json({
      success: true,
      quotas: updated,
    });
  } catch (err: any) {
    console.error("Admin update quotas error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to update system quotas" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
