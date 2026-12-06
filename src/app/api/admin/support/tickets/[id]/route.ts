import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/services/admin/adminAuthService";
import {
  SupportTicketError,
  SupportTicketService,
} from "@/services/support/supportTicketService";
import { recordAdminAuditLog } from "@/services/admin/qaAuditService";
import { getAdminHttpStatus } from "@/utils/adminRbac";
import {
  adminSupportTicketUpdateSchema,
  isValidOpsUuid,
} from "@/utils/adminOpsHelpers";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdminPermission("support.manage_tickets");
    const { id } = await params;

    if (!isValidOpsUuid(id)) {
      return NextResponse.json({ error: "Invalid ticket ID" }, { status: 400 });
    }

    const data = await SupportTicketService.getAdminTicketDetails(id);
    return NextResponse.json({ success: true, ...data });
  } catch (err: unknown) {
    if (err instanceof SupportTicketError && err.code === "TICKET_NOT_FOUND") {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    console.error("Admin ticket detail error:", err);
    return NextResponse.json(
      { error: (err as Error)?.message || "Failed to fetch ticket detail" },
      { status: getAdminHttpStatus(err) }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const adminContext = await requireAdminPermission("support.manage_tickets");
    const { id } = await params;

    if (!isValidOpsUuid(id)) {
      return NextResponse.json({ error: "Invalid ticket ID" }, { status: 400 });
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = adminSupportTicketUpdateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid ticket update payload" },
        { status: 400 }
      );
    }

    const { assignedAgentId, status, priority, claim, unassign } = parsed.data;

    let targetAgentId: string | null | undefined = assignedAgentId;
    if (claim) {
      targetAgentId = adminContext.userId;
    } else if (unassign) {
      targetAgentId = null;
    }

    const updated = await SupportTicketService.updateTicket({
      ticketId: id,
      assignedAgentId: targetAgentId,
      status,
      priority,
    });

    await recordAdminAuditLog({
      adminId: adminContext.userId,
      adminEmail: adminContext.email,
      action: claim
        ? "support.ticket_claimed"
        : unassign
          ? "support.ticket_unassigned"
          : "support.ticket_updated",
      targetType: "support_tickets",
      targetId: id,
      details: {
        ticketNumber: updated.ticket_number,
        assignedAgentId: targetAgentId,
        status: updated.status,
        priority: updated.priority,
      },
      reason: claim
        ? "Agent claimed support ticket"
        : unassign
          ? "Agent unassigned support ticket"
          : "Support ticket metadata updated",
    });

    return NextResponse.json({ success: true, ticket: updated });
  } catch (err: unknown) {
    console.error("Admin ticket update error:", err);
    return NextResponse.json(
      { error: (err as Error)?.message || "Failed to update ticket" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
