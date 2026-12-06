import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { callGeminiWithFallback } from "@/utils/gemini";
import { assertAIEnabled, isAIKillSwitchError } from "@/utils/systemGuard";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  computeAtsBreakdown,
  computeOptimizationDiff,
  filterTrueMissingKeywords,
  mergeOptimizedResumeSafely,
  verifyMatchedKeywords,
} from "@/utils/atsEngine";
import type { ResumeData } from "@/store/useResumeStore";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const optimizeRateLimiter = createUserRateLimiter(12, 15 * 60 * 1000);

const OptimizeRequestSchema = z.object({
  resumeData: z.record(z.string(), z.any()),
  jobTitle: z.string().trim().max(160).optional(),
  jobDescription: z.string().trim().max(20_000).optional(),
  resumeId: z.string().uuid().optional(),
  currentKeywordsMatched: z.array(z.string()).optional(),
  currentKeywordsMissing: z.array(z.string()).optional(),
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

    const rateCheck = optimizeRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: `Optimization rate limit reached. Please wait ${Math.ceil(
            rateCheck.retryAfterSec / 60
          )} minute(s) and try again.`,
          code: "RATE_LIMITED",
        },
        {
          status: 429,
          headers: { "Retry-After": String(rateCheck.retryAfterSec) },
        }
      );
    }

    await assertAIEnabled();

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsedReq = OptimizeRequestSchema.safeParse(rawBody);
    if (!parsedReq.success) {
      return NextResponse.json(
        { error: parsedReq.error.issues[0]?.message || "Invalid optimization request" },
        { status: 400 }
      );
    }

    const {
      resumeData,
      jobTitle,
      jobDescription,
      resumeId,
      currentKeywordsMatched = [],
      currentKeywordsMissing = [],
    } = parsedReq.data;

    const originalResume = resumeData as unknown as ResumeData;
    const originalPhoto = originalResume.personalInfo?.photo || "";
    const sanitizedResumeData = {
      ...originalResume,
      personalInfo: {
        ...(originalResume.personalInfo || {}),
        photo: originalPhoto ? "[PHOTO_ATTACHED]" : "",
      },
    };

    const effectiveJobTitle = jobTitle || "General Professional";
    const jobContext = jobDescription
      ? `Target Job Title: "${effectiveJobTitle}"\nFull Job Description:\n"""\n${jobDescription}\n"""`
      : `Target Job Title: "${effectiveJobTitle}"`;

    const prompt = `You are an ethical, executive ATS resume optimization specialist.
Polish and strengthen the candidate's resume prose below for the target role while maintaining 100% factual truth.

${jobContext}

Current Resume JSON:
${JSON.stringify(sanitizedResumeData, null, 2)}

STRICT RULES:
1. Sharpen "personalInfo.summary" into a crisp 2-3 sentence executive summary aligned to the target role using ONLY the candidate's real background.
2. Elevate existing experience bullets with strong action verbs (Led, Architected, Delivered, Reduced, Built) and clear impact framing.
3. NEVER invent fake metrics, percentages, revenue numbers, employers, job titles, dates, degrees, or skills the candidate did not claim.
4. Keep ALL "id", "company", "role", "dates", "school", "degree", "year", "name", and contact fields IDENTICAL to the input.
5. Do NOT add unverified skills to "skills" — leave "skills" unchanged (the candidate chooses skills explicitly).
6. Return ONLY raw valid JSON matching the exact input structure (no markdown fences, no commentary).`;

    const content = await callGeminiWithFallback(prompt, {
      timeoutMs: 50000,
      telemetry: { feature: "resume_optimize", userId: user.id },
    });

    let cleanedContent = content
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```\s*$/i, "")
      .trim();
    const startIdx = cleanedContent.indexOf("{");
    const endIdx = cleanedContent.lastIndexOf("}");
    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      cleanedContent = cleanedContent.substring(startIdx, endIdx + 1);
    }

    let rawOptimized: unknown;
    try {
      rawOptimized = JSON.parse(cleanedContent);
    } catch {
      console.error("[Resume Optimize] Invalid AI JSON:", content.substring(0, 400));
      throw new Error("Invalid response format from AI. Please try again.");
    }

    // Strictly preserve all factual fields, IDs, and photo while taking improved prose
    const optimizedData = mergeOptimizedResumeSafely(originalResume, rawOptimized);
    const changeSummary = computeOptimizationDiff(originalResume, optimizedData);

    // Compute honest post-optimization ATS breakdown & score (NEVER fake 95+)
    const allTrackedKeywords = [...currentKeywordsMatched, ...currentKeywordsMissing];
    const updatedMatched = verifyMatchedKeywords(allTrackedKeywords, optimizedData);
    const updatedMissing = filterTrueMissingKeywords(allTrackedKeywords, optimizedData);
    const { score: updatedScore, breakdown: updatedBreakdown } = computeAtsBreakdown(
      optimizedData,
      updatedMatched.length,
      updatedMissing.length
    );

    if (resumeId) {
      const nowIso = new Date().toISOString();
      await supabase
        .from("resumes")
        .update({
          ats_score: updatedScore,
          ats_target_job: effectiveJobTitle,
          ats_last_scanned_at: nowIso,
        })
        .eq("id", resumeId)
        .eq("user_id", user.id);
    }

    return NextResponse.json({
      optimizedData,
      changeSummary,
      updatedScore,
      updatedBreakdown,
      keywordsMatched: updatedMatched,
      keywordsMissing: updatedMissing,
    });
  } catch (error: any) {
    if (isAIKillSwitchError(error)) {
      return NextResponse.json(
        { error: error.message, code: "AI_TEMPORARILY_PAUSED" },
        { status: 503 }
      );
    }

    console.error("[Resume Optimize] Error:", error?.message || error);
    return NextResponse.json(
      { error: error?.message || "Failed to optimize resume" },
      { status: 500 }
    );
  }
}
