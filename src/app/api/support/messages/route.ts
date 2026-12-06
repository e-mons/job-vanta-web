import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import {
  SupportTicketError,
  SupportTicketService,
} from "@/services/support/supportTicketService";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { sendPushToUser } from "@/utils/expoPush";
import {
  isValidSupportUuid,
  sanitizeSupportAttachments,
} from "@/utils/supportHelpers";
import { ROLE_DEFAULT_PERMISSIONS } from "@/utils/adminRbac";
import type { AdminRole } from "@shared/types/adminQa";

const postMessageLimiter = createUserRateLimiter(30, 60_000);

const postMessageSchema = z.object({
  ticketId: z.string().trim().min(1),
  content: z.string().trim().min(1).max(4000),
  isInternalNote: z.boolean().optional(),
  attachments: z.unknown().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rate = postMessageLimiter.check(user.id);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `You're sending messages too quickly. Please wait ${rate.retryAfterSec}s.` },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = postMessageSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Ticket ID and message content (1–4,000 chars) are required" },
        { status: 400 }
      );
    }

    const { ticketId, content, isInternalNote, attachments } = parsed.data;
    if (!isValidSupportUuid(ticketId)) {
      return NextResponse.json({ error: "Invalid ticket ID" }, { status: 400 });
    }

    const attachmentCheck = sanitizeSupportAttachments(attachments);
    if (!attachmentCheck.valid) {
      return NextResponse.json(
        { error: attachmentCheck.error || "Invalid attachment" },
        { status: 400 }
      );
    }

    // Verify active support staff with `support.manage_tickets` permission (reject deactivated/non-support admins)
    const adminClient = createAdminClient();
    const [adminRes, staffProfileRes] = await Promise.all([
      adminClient
        .from("admin_users")
        .select("role, permissions")
        .eq("user_id", user.id)
        .maybeSingle(),
      adminClient
        .from("support_staff_profiles")
        .select("is_active")
        .eq("id", user.id)
        .maybeSingle(),
    ]);

    const adminRecord = adminRes.data;
    const isStaffActive = staffProfileRes.data?.is_active !== false;
    const rolePerms = adminRecord?.role
      ? ROLE_DEFAULT_PERMISSIONS[adminRecord.role as AdminRole] || []
      : [];
    const customPerms = Array.isArray(adminRecord?.permissions)
      ? (adminRecord.permissions as string[])
      : [];

    const isStaff = Boolean(
      adminRecord &&
        isStaffActive &&
        (adminRecord.role === "super_admin" ||
          rolePerms.includes("support.manage_tickets") ||
          customPerms.includes("support.manage_tickets"))
    );

    const { data: ticket } = await adminClient
      .from("support_tickets")
      .select("id, user_id, status, ticket_number, subject")
      .eq("id", ticketId)
      .maybeSingle();

    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    if (!isStaff) {
      if (ticket.user_id !== user.id) {
        return NextResponse.json({ error: "Forbidden: Not your ticket" }, { status: 403 });
      }
      if (isInternalNote) {
        return NextResponse.json(
          { error: "Only staff can post internal notes" },
          { status: 403 }
        );
      }
    }

    const message = await SupportTicketService.postMessage({
      ticketId,
      senderId: user.id,
      senderType: isStaff ? "agent" : "user",
      content,
      isInternalNote: isStaff ? Boolean(isInternalNote) : false,
      attachments: attachmentCheck.attachments,
    });

    // Notify candidate via Push + Cloud Notification Inbox when support staff replies publicly
    if (isStaff && !isInternalNote && ticket.user_id && ticket.user_id !== user.id) {
      const preview =
        content.length > 110 ? `${content.slice(0, 107).trim()}...` : content;
      void sendPushToUser(adminClient, {
        userId: ticket.user_id,
        notificationType: "application_update",
        title: `Support reply on ${ticket.ticket_number || "your ticket"}`,
        body: preview,
        deepLink: `/dashboard/support`,
        data: {
          ticketId: ticket.id,
          mobileRoute: `/support/${ticket.id}`,
        },
        recordInAppWhenNoDevice: true,
      }).catch((notifyErr) => {
        console.warn("[SupportMessages] Failed to send agent reply notification:", notifyErr);
      });
    }

    return NextResponse.json({ success: true, message });
  } catch (err: unknown) {
    if (err instanceof SupportTicketError) {
      const status = err.code === "TICKET_NOT_FOUND" ? 404 : 400;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }
    console.error("Support message error:", err);
    return NextResponse.json(
      { error: "Failed to send message" },
      { status: 500 }
    );
  }
}
