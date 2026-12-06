import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { submitClarification } from "@/services/qa/qaClarificationService";
import { QAAuthorizationError, QANotFoundError } from "@/services/qa/qaContextBuilder";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";

const clarificationLimiter = createUserRateLimiter(40, 15 * 60 * 1000);

const SubmitClarificationSchema = z.object({
  clarificationId: z.string().trim().min(1, "Missing or invalid clarificationId"),
  responseValue: z.string().trim().min(1, "Clarification response cannot be empty").max(1000),
  scope: z.enum(["application", "global"]).optional().default("application"),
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

    const rateCheck = clarificationLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many clarification submissions. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = SubmitClarificationSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid clarification payload." },
        { status: 400 }
      );
    }

    const { clarificationId, responseValue, scope } = parsed.data;

    const result = await submitClarification(clarificationId, responseValue, user.id, {
      scope,
      supabaseClient: supabase,
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    console.error("[API /api/qa/clarifications/submit Error]:", err);

    if (err instanceof QAAuthorizationError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof QANotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }

    return NextResponse.json(
      { error: err.message || "Failed to submit clarification" },
      { status: 400 }
    );
  }
}
