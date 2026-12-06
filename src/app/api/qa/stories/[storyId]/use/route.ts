import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { recordStoryUsage } from "@/services/qa/qaStoryBankService";
import { QAAuthorizationError, QANotFoundError } from "@/services/qa/qaContextBuilder";

const storyUseLimiter = createUserRateLimiter(40, 60_000);
const StoryUseSchema = z.object({
  applicationId: z.string().max(120).nullable().optional(),
  questionId: z.string().max(120).nullable().optional(),
  stageId: z.string().max(120).nullable().optional(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ storyId: string }> }
) {
  try {
    const { storyId } = await params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = storyUseLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = StoryUseSchema.safeParse(rawBody);
    const { applicationId, questionId, stageId } = parsed.success ? parsed.data : {};

    const usage = await recordStoryUsage({
      storyId,
      userId: user.id,
      applicationId: applicationId || null,
      questionId: questionId || null,
      stageId: stageId || null,
      clientSupabase: supabase,
    });

    return NextResponse.json({
      success: true,
      data: usage,
    });
  } catch (err: any) {
    console.error("[API /api/qa/stories/[storyId]/use POST Error]:", err);
    if (err instanceof QAAuthorizationError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof QANotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    return NextResponse.json({ error: "Failed to record story usage" }, { status: 500 });
  }
}
