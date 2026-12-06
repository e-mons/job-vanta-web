import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/services/admin/adminAuthService";
import { SupportTicketService } from "@/services/support/supportTicketService";
import { recordAdminAuditLog } from "@/services/admin/qaAuditService";
import { getAdminHttpStatus } from "@/utils/adminRbac";
import {
  cannedResponseCreateSchema,
  isValidOpsUuid,
} from "@/utils/adminOpsHelpers";

export async function GET() {
  try {
    await requireAdminPermission("support.manage_tickets");
    const cannedResponses = await SupportTicketService.getCannedResponses();
    return NextResponse.json({ success: true, cannedResponses });
  } catch (err: unknown) {
    console.error("Canned responses error:", err);
    return NextResponse.json(
      { error: (err as Error)?.message || "Failed to fetch canned responses" },
      { status: getAdminHttpStatus(err) }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const adminContext = await requireAdminPermission("support.manage_tickets");
    const rawBody = await req.json().catch(() => null);
    const parsed = cannedResponseCreateSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid canned response payload" },
        { status: 400 }
      );
    }

    const created = await SupportTicketService.createCannedResponse({
      ...parsed.data,
      createdBy: adminContext.userId,
    });

    await recordAdminAuditLog({
      adminId: adminContext.userId,
      adminEmail: adminContext.email,
      action: "support.canned_response_created",
      targetType: "support_canned_responses",
      targetId: created.id,
      details: {
        title: created.title,
        category: created.category,
        shortcut: created.shortcut,
      },
      reason: "Created support canned response template",
    });

    return NextResponse.json({ success: true, cannedResponse: created }, { status: 201 });
  } catch (err: unknown) {
    console.error("Create canned response error:", err);
    return NextResponse.json(
      { error: (err as Error)?.message || "Failed to create canned response" },
      { status: getAdminHttpStatus(err) }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const adminContext = await requireAdminPermission("support.manage_tickets");
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!isValidOpsUuid(id)) {
      return NextResponse.json({ error: "Valid canned response ID required" }, { status: 400 });
    }

    await SupportTicketService.deleteCannedResponse(id);

    await recordAdminAuditLog({
      adminId: adminContext.userId,
      adminEmail: adminContext.email,
      action: "support.canned_response_deleted",
      targetType: "support_canned_responses",
      targetId: id,
      reason: "Deleted support canned response template",
    });

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error("Delete canned response error:", err);
    return NextResponse.json(
      { error: (err as Error)?.message || "Failed to delete canned response" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
