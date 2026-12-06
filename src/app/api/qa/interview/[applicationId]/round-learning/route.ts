import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { getRoundLearningSummary } from "@/services/qa/qaInterviewLearningService";

const roundLearningLimiter = createUserRateLimiter(60, 60_000);

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ applicationId: string }> }
) {
  try {
    const { applicationId } = await params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = roundLearningLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const summary = await getRoundLearningSummary(applicationId, user.id, supabase);

    return NextResponse.json({
      success: true,
      data: summary,
    });
  } catch (err: any) {
    console.error("[API /api/qa/interview/[applicationId]/round-learning GET Error]:", err);
    return NextResponse.json({ error: "Failed to load round learning" }, { status: 500 });
  }
}
