import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import {
  SupportTicketError,
  SupportTicketService,
} from "@/services/support/supportTicketService";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { isValidSupportUuid } from "@/utils/supportHelpers";

const rateTicketLimiter = createUserRateLimiter(10, 60_000);

const rateTicketSchema = z.object({
  rating: z.number().int().min(1).max(5),
  feedbackNote: z.string().trim().max(1500).optional(),
});

export async function POST(
  req: NextRequest,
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

    const rate = rateTicketLimiter.check(user.id);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Too many rating attempts. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = rateTicketSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Rating must be a whole number between 1 and 5" },
        { status: 400 }
      );
    }

    await SupportTicketService.rateTicket({
      ticketId: id,
      userId: user.id,
      rating: parsed.data.rating,
      feedbackNote: parsed.data.feedbackNote,
    });

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    if (err instanceof SupportTicketError && err.code === "TICKET_NOT_FOUND") {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }
    console.error("Support rating error:", err);
    return NextResponse.json(
      { error: "Failed to submit rating" },
      { status: 500 }
    );
  }
}
