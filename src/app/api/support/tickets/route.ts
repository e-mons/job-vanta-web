import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { SupportTicketService } from "@/services/support/supportTicketService";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  SUPPORT_TICKET_CATEGORIES,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_SOURCES,
  sanitizeContextSnapshot,
} from "@/utils/supportHelpers";

const listTicketsLimiter = createUserRateLimiter(60, 60_000);
const createTicketLimiter = createUserRateLimiter(6, 60_000);

const createTicketSchema = z.object({
  subject: z.string().trim().min(1).max(200).optional(),
  category: z.enum(SUPPORT_TICKET_CATEGORIES).optional(),
  priority: z.enum(SUPPORT_TICKET_PRIORITIES).optional(),
  source: z.enum(SUPPORT_TICKET_SOURCES).optional(),
  contextSnapshot: z.unknown().optional(),
  initialMessage: z.string().trim().min(1).max(4000).optional(),
});

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rate = listTicketsLimiter.check(user.id);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
      );
    }

    const tickets = await SupportTicketService.getUserTickets(user.id);

    return NextResponse.json({ success: true, tickets });
  } catch (err: unknown) {
    console.error("Fetch candidate tickets error:", err);
    return NextResponse.json(
      { error: "Failed to fetch support tickets" },
      { status: 500 }
    );
  }
}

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

    const rate = createTicketLimiter.check(user.id);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `Please wait ${rate.retryAfterSec}s before creating another ticket.` },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = createTicketSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid support ticket details provided" },
        { status: 400 }
      );
    }

    const { subject, category, priority, source, contextSnapshot, initialMessage } =
      parsed.data;

    // Candidates cannot self-escalate tickets to 'urgent'
    const safePriority = priority === "urgent" ? "high" : priority || "normal";

    const result = await SupportTicketService.createTicket({
      userId: user.id,
      subject: subject || "Live Human Support Request",
      category: category || "general",
      priority: safePriority,
      source: source || "ai_assistant_handoff",
      contextSnapshot: sanitizeContextSnapshot(contextSnapshot),
      initialMessage,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err: unknown) {
    console.error("Support ticket creation error:", err);
    return NextResponse.json(
      { error: "Failed to create support ticket" },
      { status: 500 }
    );
  }
}
