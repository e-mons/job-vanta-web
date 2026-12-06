import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { toggleQuestionReview } from "@/services/qa/qaJourneyService";
import { QAAuthorizationError, QANotFoundError } from "@/services/qa/qaContextBuilder";

const reviewRateLimiter = createUserRateLimiter(60, 60_000);
const ReviewPayloadSchema = z.object({
  isReviewed: z.boolean().default(true),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ questionId: string }> }
) {
  try {
    const { questionId } = await params;
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = reviewRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many review updates. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    if (!questionId) {
      return NextResponse.json({ error: "Missing questionId" }, { status: 400 });
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = ReviewPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid review payload" },
        { status: 400 }
      );
    }

    const updatedQuestion = await toggleQuestionReview(
      questionId,
      parsed.data.isReviewed,
      user.id,
      supabase
    );

    return NextResponse.json({
      success: true,
      data: updatedQuestion,
    });
  } catch (err: any) {
    console.error("[API /api/qa/questions/[questionId]/review Error]:", err);

    if (err instanceof QAAuthorizationError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof QANotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }

    return NextResponse.json(
      { error: "Failed to update question review state" },
      { status: 500 }
    );
  }
}
