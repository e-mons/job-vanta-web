import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/services/admin/adminAuthService";
import { getQASettings, updateQASettings } from "@/services/admin/qaSettingsService";
import { qaSettingsUpdateSchema } from "@/utils/adminOpsHelpers";
import { getAdminHttpStatus } from "@/utils/adminRbac";

export async function GET() {
  try {
    await requireAdminPermission("qa.view_health");
    const settings = await getQASettings();
    return NextResponse.json({ success: true, data: settings });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: (err as Error)?.message || "Failed to load settings" },
      { status: getAdminHttpStatus(err) }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdminPermission("qa.manage_settings");
    const body = await req.json().catch(() => ({}));
    const { updates, reason } = body || {};

    const parsed = qaSettingsUpdateSchema.safeParse(updates);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Valid settings updates object required",
        },
        { status: 400 }
      );
    }

    const updated = await updateQASettings(
      parsed.data,
      { adminId: admin.userId, adminEmail: admin.email },
      typeof reason === "string" ? reason.trim().slice(0, 500) : undefined
    );

    return NextResponse.json({ success: true, data: updated });
  } catch (err: unknown) {
    const status = getAdminHttpStatus(err);
    return NextResponse.json(
      { success: false, error: (err as Error)?.message || "Failed to update settings" },
      { status: status === 500 ? 400 : status }
    );
  }
}
