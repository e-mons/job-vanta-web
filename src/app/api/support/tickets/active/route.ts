import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { SupportTicketService } from "@/services/support/supportTicketService";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";

const activeTicketLimiter = createUserRateLimiter(60, 60_000);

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

    const rate = activeTicketLimiter.check(user.id);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
      );
    }

    const { ticket, messages } = await SupportTicketService.getActiveUserTicket(user.id);

    return NextResponse.json({
      success: true,
      ticket,
      messages,
    });
  } catch (err: unknown) {
    console.error("Fetch active support ticket error:", err);
    return NextResponse.json(
      { error: "Failed to fetch active ticket" },
      { status: 500 }
    );
  }
}
