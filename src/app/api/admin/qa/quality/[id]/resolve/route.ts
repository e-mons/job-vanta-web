import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/services/admin/adminAuthService";
import { createAdminClient } from "@/utils/supabase/admin";
import { recordAdminAuditLog } from "@/services/admin/qaAuditService";
import {
  isValidOpsUuid,
  qaQualityResolveSchema,
} from "@/utils/adminOpsHelpers";
import { getAdminHttpStatus } from "@/utils/adminRbac";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAdminPermission("qa.view_quality_samples");
    const { id } = await context.params;

    if (!isValidOpsUuid(id)) {
      return NextResponse.json(
        { success: false, error: "Invalid quality report ID" },
        { status: 400 }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = qaQualityResolveSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid quality report status payload",
        },
        { status: 400 }
      );
    }

    const { status, notes } = parsed.data;
    const adminClient = createAdminClient();

    // Preserve the candidate's existing safe_notes instead of blindly overwriting them
    const { data: existing, error: fetchError } = await adminClient
      .from("qa_quality_reports")
      .select("id, safe_notes")
      .eq("id", id)
      .maybeSingle();

    if (fetchError || !existing) {
      return NextResponse.json(
        { success: false, error: "Quality report not found" },
        { status: 404 }
      );
    }

    const nextSafeNotes = notes
      ? existing.safe_notes
        ? `${existing.safe_notes}\n[Admin]: ${notes}`
        : `[Admin]: ${notes}`
      : existing.safe_notes;

    const { data, error } = await adminClient
      .from("qa_quality_reports")
      .update({
        status,
        safe_notes: nextSafeNotes,
        resolved_at:
          status === "resolved" || status === "dismissed"
            ? new Date().toISOString()
            : null,
      })
      .eq("id", id)
      .select()
      .single();

    if (error || !data) {
      throw new Error(`Failed to update quality report: ${error?.message || "Update failed"}`);
    }

    await recordAdminAuditLog({
      adminId: admin.userId,
      adminEmail: admin.email,
      action: "resolve_quality_report",
      targetType: "qa_quality_reports",
      targetId: id,
      details: { newStatus: status, adminNoteProvided: Boolean(notes) },
      reason: `Quality report marked ${status} by administrator`,
    });

    return NextResponse.json({ success: true, data });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: (err as Error)?.message || "Failed to update quality report" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
