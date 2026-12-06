import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { buildApplicationQAContext, QAAuthorizationError, QANotFoundError } from "@/services/qa/qaContextBuilder";
import { summarizeRiskRadar } from "@/services/qa/questionRiskRadarService";
import { buildApplicationMemory } from "@/services/qa/applicationMemoryService";
import { mapApplicationStatusToStageType } from "@/services/qa/qaStageMapper";
import type { QAQuestion, QAAnswer, QAStageType } from "@shared/types/qa";

const radarRateLimiter = createUserRateLimiter(60, 60_000);

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ applicationId: string }> }
) {
  try {
    const { applicationId } = await params;
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = radarRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many radar requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    if (!applicationId) {
      return NextResponse.json({ error: "Missing applicationId" }, { status: 400 });
    }

    // 1. Authoritative context check
    const context = await buildApplicationQAContext(applicationId, user.id, supabase);

    // 2. Fetch Workspace (with user_id defense-in-depth)
    const { data: workspace } = await supabase
      .from("application_qa_workspaces")
      .select("id")
      .eq("application_id", applicationId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (!workspace) {
      return NextResponse.json({
        success: true,
        data: null,
      });
    }

    // 3. Resolve Active Stage (optional ?stageId=, then live is_active = true, then canonical stage)
    const requestedStageId = req.nextUrl.searchParams.get("stageId");
    const { data: stages } = await supabase
      .from("qa_preparation_stages")
      .select("id, stage_type, is_active, stage_order")
      .eq("workspace_id", workspace.id)
      .order("stage_order", { ascending: true });

    const allStages = stages || [];
    const canonicalStageType = mapApplicationStatusToStageType(context.status);
    const activeStage =
      (requestedStageId ? allStages.find((s: any) => s.id === requestedStageId) : undefined) ||
      allStages.find((s: any) => s.is_active === true) ||
      allStages.find((s: any) => s.stage_type === canonicalStageType) ||
      allStages[allStages.length - 1] ||
      null;

    const stageType: QAStageType = (activeStage?.stage_type as QAStageType) || canonicalStageType;

    // 4. Fetch questions and answers scoped strictly to the active stage
    let questionsQuery = supabase
      .from("qa_questions")
      .select(`
        *,
        answer:qa_answers(*)
      `)
      .eq("workspace_id", workspace.id)
      .eq("user_id", user.id);

    if (activeStage?.id) {
      questionsQuery = questionsQuery.eq("stage_id", activeStage.id);
    }

    const { data: rawQuestions } = await questionsQuery.order("order_index", { ascending: true });

    const questionsWithAnswers: (QAQuestion & { answer: QAAnswer | null })[] = (rawQuestions || []).map((q: any) => ({
      ...q,
      answer: Array.isArray(q.answer) ? q.answer[0] || null : q.answer || null,
    }));

    // 5. Load memory for background context & salary-divergence risk checks
    let memory = null;
    try {
      memory = await buildApplicationMemory(applicationId, user.id, supabase);
    } catch {}

    const radarSummary = summarizeRiskRadar(questionsWithAnswers, workspace.id, stageType, memory);

    return NextResponse.json({
      success: true,
      data: radarSummary,
    });
  } catch (err: any) {
    console.error("[API /api/qa/[applicationId]/radar Error]:", err);

    if (err instanceof QAAuthorizationError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof QANotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }

    return NextResponse.json(
      { error: "Failed to load Question Risk Radar" },
      { status: 500 }
    );
  }
}
