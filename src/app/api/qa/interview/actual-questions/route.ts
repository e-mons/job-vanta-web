import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { recordActualInterviewQuestion } from "@/services/qa/qaInterviewLearningService";
import { QAAuthorizationError, QANotFoundError } from "@/services/qa/qaContextBuilder";

const actualQuestionLimiter = createUserRateLimiter(40, 60_000);
const ActualQuestionSchema = z.object({
  applicationId: z.string().min(1).max(120),
  stageId: z.string().max(120).nullable().optional(),
  questionText: z.string().trim().min(3).max(1000),
  difficultyRating: z.enum(["handled_well", "neutral", "struggled"]).default("neutral"),
  notes: z.string().max(2000).nullable().optional(),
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

    const rateCheck = actualQuestionLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many submissions. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = ActualQuestionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "applicationId and questionText (3+ chars) are required" },
        { status: 400 }
      );
    }

    const { applicationId, stageId, questionText, difficultyRating, notes } = parsed.data;
    const question = await recordActualInterviewQuestion({
      applicationId,
      stageId: stageId || null,
      userId: user.id,
      questionText,
      difficultyRating,
      notes: notes?.trim() || null,
      clientSupabase: supabase,
    });

    return NextResponse.json({
      success: true,
      data: question,
    });
  } catch (err: any) {
    console.error("[API /api/qa/interview/actual-questions POST Error]:", err);
    if (err instanceof QAAuthorizationError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof QANotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    return NextResponse.json({ error: "Failed to record actual question" }, { status: 500 });
  }
}
