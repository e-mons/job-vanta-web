import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { createSignedPracticeAudioUrl } from "@/services/qa/qaPracticeService";

const attemptsRateLimiter = createUserRateLimiter(60, 60_000);

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ questionId: string }> }
) {
  try {
    const { questionId } = await params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = attemptsRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    if (!questionId) {
      return NextResponse.json({ error: "Missing questionId" }, { status: 400 });
    }

    const { data: attempts, error } = await supabase
      .from("qa_practice_attempts")
      .select("*")
      .eq("question_id", questionId)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) {
      throw new Error(`Failed to load attempts: ${error.message}`);
    }

    const hydrated = await Promise.all(
      (attempts || []).map(async (attempt: any) => ({
        ...attempt,
        audio_url: attempt.audio_storage_path
          ? await createSignedPracticeAudioUrl(supabase, attempt.audio_storage_path)
          : null,
      }))
    );

    return NextResponse.json({
      success: true,
      data: hydrated,
    });
  } catch (err: any) {
    console.error("[API /api/qa/practice/[questionId]/attempts Error]:", err);
    return NextResponse.json(
      { error: "Failed to load practice attempts" },
      { status: 500 }
    );
  }
}
