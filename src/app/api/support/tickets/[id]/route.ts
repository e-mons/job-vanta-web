import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import {
  SupportTicketError,
  SupportTicketService,
} from "@/services/support/supportTicketService";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { isValidSupportUuid } from "@/utils/supportHelpers";

const ticketDetailLimiter = createUserRateLimiter(60, 60_000);

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!isValidSupportUuid(id)) {
      return NextResponse.json({ error: "Invalid ticket ID" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rate = ticketDetailLimiter.check(user.id);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
      );
    }

    const { ticket, messages } = await SupportTicketService.getUserTicketDetail(
      user.id,
      id
    );

    return NextResponse.json({ success: true, ticket, messages });
  } catch (err: unknown) {
    if (err instanceof SupportTicketError && err.code === "TICKET_NOT_FOUND") {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }
    console.error("Fetch candidate ticket detail error:", err);
    return NextResponse.json(
      { error: "Failed to fetch ticket detail" },
      { status: 500 }
    );
  }
}
