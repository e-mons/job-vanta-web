import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/services/admin/adminAuthService";
import { SupportTicketService } from "@/services/support/supportTicketService";
import { StaffManagementService } from "@/services/support/staffManagementService";
import { createAdminClient } from "@/utils/supabase/admin";
import { getAdminHttpStatus } from "@/utils/adminRbac";
import { isValidOpsUuid } from "@/utils/adminOpsHelpers";

const VALID_STATUSES = new Set([
  "all",
  "open",
  "in_progress",
  "waiting_user",
  "resolved",
  "closed",
]);

export async function GET(req: NextRequest) {
  try {
    const adminContext = await requireAdminPermission("support.manage_tickets");

    const { searchParams } = new URL(req.url);
    const rawStatus = searchParams.get("status") || "all";
    const status = VALID_STATUSES.has(rawStatus) ? rawStatus : "all";
    const rawAgentId = searchParams.get("agentId") || undefined;
    const agentId = rawAgentId && isValidOpsUuid(rawAgentId) ? rawAgentId : undefined;
    const unassignedOnly = searchParams.get("unassigned") === "true";
    const search = searchParams.get("search") || undefined;

    const adminClient = createAdminClient();

    const [tickets, metrics, staffRes] = await Promise.all([
      SupportTicketService.listAdminTickets({
        status,
        agentId,
        unassignedOnly,
        search,
      }),
      StaffManagementService.getSupportMetrics(),
      adminClient
        .from("support_staff_profiles")
        .select("id, display_name, is_online, is_active")
        .eq("is_active", true)
        .order("display_name", { ascending: true }),
    ]);

    return NextResponse.json({
      success: true,
      tickets,
      metrics,
      staffRoster: staffRes.data || [],
      currentAgentId: adminContext.userId,
    });
  } catch (err: unknown) {
    console.error("Admin tickets list error:", err);
    return NextResponse.json(
      { error: (err as Error)?.message || "Failed to list tickets" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
