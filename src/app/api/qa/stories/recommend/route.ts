import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { findRelevantCareerStories } from "@/services/qa/qaStoryBankService";

const recommendLimiter = createUserRateLimiter(60, 60_000);

export async function GET(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = recommendLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const { searchParams } = new URL(req.url);
    const category = (searchParams.get("category") || "general").slice(0, 80);
    const questionText = (searchParams.get("questionText") || "").slice(0, 500);

    const stories = await findRelevantCareerStories({
      userId: user.id,
      category,
      questionText,
      clientSupabase: supabase,
      limit: 3,
    });

    return NextResponse.json({
      success: true,
      data: stories,
    });
  } catch (err: any) {
    console.error("[API /api/qa/stories/recommend GET Error]:", err);
    return NextResponse.json({ error: "Failed to find stories" }, { status: 500 });
  }
}
