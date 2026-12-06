import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { callGeminiWithFallback } from "@/utils/gemini";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { isAIKillSwitchError } from "@/utils/systemGuard";
import {
  buildSupportAssistantPrompt,
  chatRequestSchema,
} from "@/utils/supportHelpers";

const chatRateLimiter = createUserRateLimiter(20, 60_000); // 20 chat turns / min per user

export async function POST(req: NextRequest) {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json(
        { error: "AI Assistant is temporarily unavailable. Please try Live Support." },
        { status: 503 }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = chatRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: `You're sending messages too quickly. Please wait ${rateCheck.retryAfterSec}s before trying again.`,
        },
        {
          status: 429,
          headers: { "Retry-After": String(rateCheck.retryAfterSec) },
        }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = chatRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Please provide a valid non-empty message (max 1,500 characters)." },
        { status: 400 }
      );
    }

    const prompt = buildSupportAssistantPrompt(parsed.data.messages);
    const reply = await callGeminiWithFallback(prompt, {
      timeoutMs: 25_000,
      telemetry: { feature: "support_chat", userId: user.id },
    });

    return NextResponse.json({ reply: reply.trim() });
  } catch (error: unknown) {
    if (isAIKillSwitchError(error)) {
      return NextResponse.json(
        {
          error:
            "Our AI Assistant is temporarily paused for maintenance. Click 'Talk to Human Support' to message our team directly.",
          code: "AI_PAUSED",
        },
        { status: 503 }
      );
    }

    console.error("Chat API error:", error);
    return NextResponse.json(
      { error: "Unable to generate a reply right now. Please try again or reach Live Support." },
      { status: 500 }
    );
  }
}
