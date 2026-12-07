import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import {
  prepareApplicationQA,
  QAGenerationInProgressError,
  QAInvalidAIOutputError,
  QAGenerationFailedError,
} from "@/services/qa/qaEngineService";
import { QAAuthorizationError, QANotFoundError } from "@/services/qa/qaContextBuilder";
import {
  DEFAULT_SYSTEM_QUOTAS,
  PLAN_PRICING_MONTHLY_USD,
  isPaidPlanTier,
  resolvePlanTier,
} from "@/config/planCatalog";
import { isAIKillSwitchError } from "@/utils/systemGuard";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";

export const maxDuration = 60;

const prepareRateLimiter = createUserRateLimiter(10, 15 * 60 * 1000);

const PrepareQASchema = z.object({
  applicationId: z.string().trim().min(1, "Invalid or missing 'applicationId'"),
  stageType: z
    .enum([
      "application",
      "recruiter_screening",
      "phone_screen",
      "technical_interview",
      "hiring_manager",
      "final_interview",
      "offer_discussion",
      "general",
    ])
    .optional(),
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

    const rateCheck = prepareRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many preparation requests. Please wait a few minutes and try again." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = PrepareQASchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid preparation request." },
        { status: 400 }
      );
    }

    const { applicationId, stageType, forceRegenerate } = parsed.data;

    // Check plan access: Paid plans get unlimited QA preparation; Starter ($0) gets 1 Free Interview Practice Session
    const { data: subData } = await supabase
      .from("subscriptions")
      .select("status, plan_id")
      .eq("user_id", user.id)
      .maybeSingle();

    const tier = resolvePlanTier(subData?.plan_id, subData?.status);
    const isPaidTier = isPaidPlanTier(tier);

    if (!isPaidTier) {
      const { data: existingWorkspace } = await supabase
        .from("application_qa_workspaces")
        .select("id")
        .eq("application_id", applicationId)
        .maybeSingle();

      if (!existingWorkspace) {
        const { count: totalWorkspaces } = await supabase
          .from("application_qa_workspaces")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id);

        if ((totalWorkspaces || 0) >= DEFAULT_SYSTEM_QUOTAS.free_trial_qa_sessions) {
          return NextResponse.json(
            {
              error: `You have used your ${DEFAULT_SYSTEM_QUOTAS.free_trial_qa_sessions} Free Interview Practice Session included with the Starter plan. Upgrade to Job Hunter Pro ($${PLAN_PRICING_MONTHLY_USD.pro}/mo) for full AI questions, answers, and interview practice across all your applications.`,
              code: "PLAN_UPGRADE_REQUIRED",
              requiredTier: "pro",
            },
            { status: 403 }
          );
        }
      }
    }

    const result = await prepareApplicationQA(applicationId, user.id, {
      stageType,
      forceRegenerate,
      customSupabaseClient: supabase,
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    console.error("[API /api/qa/prepare Error]:", err);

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
    if (err instanceof QAInvalidAIOutputError) {
      return NextResponse.json({ error: err.message }, { status: 422 });
    }
    if (err instanceof QAGenerationFailedError) {
      return NextResponse.json({ error: err.message }, { status: 500 });
    }

    return NextResponse.json(
      { error: err.message || "An unexpected error occurred while preparing Q&A" },
      { status: 500 }
    );
  }
}
