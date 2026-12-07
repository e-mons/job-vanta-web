import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { isAIKillSwitchError } from "@/utils/systemGuard";
import { saveCareerStory, structureCareerStoryWithAI } from "@/services/qa/qaStoryBankService";
import { buildApplicationMemory } from "@/services/qa/applicationMemoryService";

export const maxDuration = 45;

const storiesRateLimiter = createUserRateLimiter(40, 60_000);

const CreateStorySchema = z.object({
  title: z.string().max(120).optional(),
  situation: z.string().max(4000).optional(),
  action: z.string().max(4000).optional(),
  result: z.string().max(4000).optional(),
  rawDraft: z.string().max(6000).optional(),
  supportedCompetencies: z.array(z.string().max(60)).max(12).optional(),
  evidenceReferences: z.array(z.string().max(120)).max(20).optional(),
  metrics: z.array(z.any()).max(20).optional(),
  sourceType: z
    .enum(["user_created", "qa_answer", "practice_attempt", "resume_evidence", "clarification"])
    .optional(),
  sourceId: z.string().max(120).nullable().optional(),
  applicationId: z.string().max(120).nullable().optional(),
});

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

    const rateCheck = storiesRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many story requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const { data: stories, error } = await supabase
      .from("user_career_stories")
      .select("*")
      .eq("user_id", user.id)
      .order("is_favorite", { ascending: false })
      .order("created_at", { ascending: false });

    if (error) {
      throw new Error(`Failed to load stories: ${error.message}`);
    }

    return NextResponse.json({
      success: true,
      data: stories || [],
    });
  } catch (err: any) {
    console.error("[API /api/qa/stories GET Error]:", err);
    return NextResponse.json({ error: "Failed to fetch career stories" }, { status: 500 });
  }
}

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

    const rateCheck = storiesRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many story saves. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = CreateStorySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid career story payload." },
        { status: 400 }
      );
    }

    const {
      title,
      situation,
      action,
      result,
      rawDraft,
      supportedCompetencies,
      evidenceReferences,
      metrics,
      sourceType,
      sourceId,
      applicationId,
    } = parsed.data;

    let finalTitle = title?.trim() || "";
    let finalSituation = situation?.trim() || "";
    let finalAction = action?.trim() || "";
    let finalResult = result?.trim() || "";
    let finalCompetencies = supportedCompetencies || [];

    // If raw draft provided, structure it with AI first
    if (rawDraft?.trim() && (!finalSituation || !finalAction || !finalResult)) {
      const structured = await structureCareerStoryWithAI(rawDraft.trim());
      finalTitle = finalTitle || structured.title;
      finalSituation = finalSituation || structured.situation;
      finalAction = finalAction || structured.action;
      finalResult = finalResult || structured.result;
      finalCompetencies = Array.from(
        new Set([...finalCompetencies, ...structured.supportedCompetencies])
      );
    }

    if (!finalTitle || !finalSituation || !finalAction || !finalResult) {
      return NextResponse.json(
        { error: "Title, Situation, Action, and Result are required (or provide a Quick Draft)." },
        { status: 400 }
      );
    }

    // Optional Application Memory for Truth Lock check
    let memory = null;
    if (applicationId) {
      memory = await buildApplicationMemory(applicationId, user.id, supabase).catch(() => null);
    }

    const story = await saveCareerStory({
      userId: user.id,
      title: finalTitle,
      situation: finalSituation,
      action: finalAction,
      result: finalResult,
      supportedCompetencies: finalCompetencies,
      evidenceReferences: evidenceReferences || [],
      metrics: metrics || [],
      sourceType: sourceType || "user_created",
      sourceId: sourceId || null,
      memory,
      clientSupabase: supabase,
    });

    return NextResponse.json({
      success: true,
      data: story,
    });
  } catch (err: any) {
    console.error("[API /api/qa/stories POST Error]:", err);
    if (isAIKillSwitchError(err)) {
      return NextResponse.json(
        { error: "AI story structuring is temporarily unavailable. Fill in Situation, Action, and Result directly to save." },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: "Failed to save career story" }, { status: 500 });
  }
}
