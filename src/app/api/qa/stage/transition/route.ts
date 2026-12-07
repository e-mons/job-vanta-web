import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { transitionStage } from "@/services/qa/qaJourneyService";
import { QAAuthorizationError, QANotFoundError } from "@/services/qa/qaContextBuilder";
import { QAGenerationInProgressError } from "@/services/qa/qaEngineService";
import { isAIKillSwitchError } from "@/utils/systemGuard";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import type { QAStageType } from "@shared/types/qa";

export const maxDuration = 60;

const transitionRateLimiter = createUserRateLimiter(12, 15 * 60 * 1000);

const TransitionStageSchema = z.object({
  applicationId: z.string().trim().min(1, "Missing or invalid applicationId"),
  targetStageType: z.enum([
    "application",
    "recruiter_screening",
    "phone_screen",
    "technical_interview",
    "hiring_manager",
    "final_interview",
    "offer_discussion",
    "general",
  ]),
  forceRegenerate: z.boolean().optional().default(false),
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

    const rateCheck = transitionRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many stage switches. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = TransitionStageSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid stage transition payload." },
        { status: 400 }
      );
    }

    const { applicationId, targetStageType, forceRegenerate } = parsed.data;

    const result = await transitionStage(
      applicationId,
      targetStageType as QAStageType,
      user.id,
      {
        supabaseClient: supabase,
        forceRegenerate,
      }
    );

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    console.error("[API /api/qa/stage/transition Error]:", err);

    if (isAIKillSwitchError(err)) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    if (err instanceof QAAuthorizationError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof QANotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    if (err instanceof QAGenerationInProgressError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }

    return NextResponse.json(
      { error: err.message || "Failed to transition stage" },
      { status: 500 }
    );
  }
}
