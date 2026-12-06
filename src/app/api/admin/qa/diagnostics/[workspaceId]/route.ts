import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/services/admin/adminAuthService";
import { getPrivacyRedactedContextSummary } from "@/services/admin/qaDiagnosticsService";
import { isValidOpsUuid } from "@/utils/adminOpsHelpers";
import { getAdminHttpStatus } from "@/utils/adminRbac";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ workspaceId: string }> }
) {
  try {
    await requireAdminPermission("qa.view_health");
    const { workspaceId } = await context.params;

    if (!isValidOpsUuid(workspaceId)) {
      return NextResponse.json(
        { success: false, error: "Valid Workspace ID UUID required" },
        { status: 400 }
      );
    }

    const summary = await getPrivacyRedactedContextSummary(workspaceId);
    return NextResponse.json({ success: true, data: summary });
  } catch (err: unknown) {
    const msg = (err as Error)?.message || "Failed to load diagnostic summary";
    const status = msg.startsWith("Workspace not found")
      ? 404
      : getAdminHttpStatus(err);
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
