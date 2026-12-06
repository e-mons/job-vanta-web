import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/services/admin/adminAuthService";
import { safeAdminRetryGeneration } from "@/services/admin/qaDiagnosticsService";
import { isValidOpsUuid } from "@/utils/adminOpsHelpers";
import { getAdminHttpStatus } from "@/utils/adminRbac";

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdminPermission("qa.retry_failed_generation");
    const body = await req.json().catch(() => ({}));
    const { workspaceId, reason } = body || {};

    if (!isValidOpsUuid(workspaceId)) {
      return NextResponse.json(
        { success: false, error: "Valid Workspace ID UUID required" },
        { status: 400 }
      );
    }

    const result = await safeAdminRetryGeneration(
      workspaceId,
      { adminId: admin.userId, adminEmail: admin.email },
      typeof reason === "string" ? reason.trim().slice(0, 500) : undefined
    );

    return NextResponse.json({
      success: true,
      message: "Workspace preparation retried successfully",
      workspaceId: result.workspace.id,
      status: result.workspace.status,
      questionCount: result.questions.length,
    });
  } catch (err: unknown) {
    const msg = (err as Error)?.message || "Retry failed";
    const status = msg.startsWith("Workspace not found")
      ? 404
      : getAdminHttpStatus(err);
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
