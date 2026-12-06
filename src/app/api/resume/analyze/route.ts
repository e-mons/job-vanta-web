import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { callGeminiWithFallback } from "@/utils/gemini";
import { assertAIEnabled, isAIKillSwitchError } from "@/utils/systemGuard";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  computeAtsBreakdown,
  filterTrueMissingKeywords,
  verifyMatchedKeywords,
  AtsAnalysisReport,
} from "@/utils/atsEngine";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const analyzeRateLimiter = createUserRateLimiter(20, 15 * 60 * 1000);

const AnalyzeRequestSchema = z.object({
  resumeData: z.record(z.string(), z.any()),
  targetJobTitle: z.string().trim().max(160).optional(),
  jobDescription: z.string().trim().max(20_000).optional(),
  resumeId: z.string().uuid().optional(),
});

const nullableString = z.preprocess(
  (val) => (val === null || val === undefined ? "" : String(val).trim()),
  z.string().default("")
);

const ATSAIOutputSchema = z.object({
  score: z.preprocess(
    (v) => (typeof v === "string" ? Number(v) : v),
    z.number().min(0).max(100).default(50)
  ),
  feedback: nullableString,
  keywordsMatched: z.array(z.string()).default([]),
  keywordsMissing: z.array(z.string()).default([]),
  improvements: z.array(z.string()).default([]),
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

    const rateCheck = analyzeRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: `ATS scan rate limit reached. Please wait ${Math.ceil(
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

    const parsedReq = AnalyzeRequestSchema.safeParse(rawBody);
    if (!parsedReq.success) {
      return NextResponse.json(
        { error: parsedReq.error.issues[0]?.message || "Invalid analysis request" },
        { status: 400 }
      );
    }

    const { resumeData, targetJobTitle, jobDescription, resumeId } = parsedReq.data;
    const effectiveJobTitle = targetJobTitle || "Professional";

    // Sanitize large base64 photo before sending to Gemini
    const sanitizedResumeData = { ...resumeData };
    if (sanitizedResumeData.personalInfo) {
      sanitizedResumeData.personalInfo = {
        ...sanitizedResumeData.personalInfo,
        photo: sanitizedResumeData.personalInfo.photo
          ? "[PHOTO_ATTACHED]"
          : "",
      };
    }

    const jobDescriptionSection = jobDescription
      ? `\nFull Job Description:\n"""\n${jobDescription}\n"""\nExtract exact technical tools, domain keywords, and role requirements directly from this job description.`
      : "";

    const prompt = `You are a strict Fortune 500 ATS (Applicant Tracking System) evaluator.
Analyze the candidate resume below for the target role: "${effectiveJobTitle}".${jobDescriptionSection}

Resume JSON:
${JSON.stringify(sanitizedResumeData, null, 2)}

Provide an honest, evidence-based ATS evaluation:
1. "score": realistic 0-100 semantic match score (do NOT inflate scores when key role skills or quantified impact are missing).
2. "feedback": concise 2-sentence honest summary of strengths and the #1 gap.
3. "keywordsMatched": 4-10 important role/JD skills or keywords that ARE genuinely present in this resume.
4. "keywordsMissing": 4-8 important role/JD skills or keywords that are NOT currently present anywhere in this resume.
5. "improvements": 3-5 concrete, specific improvements tailored to this resume.

Respond ONLY with raw valid JSON (no markdown fences):
{
  "score": 0,
  "feedback": "",
  "keywordsMatched": [""],
  "keywordsMissing": [""],
  "improvements": [""]
}`;

    const content = await callGeminiWithFallback(prompt, {
      timeoutMs: 45000,
      telemetry: { feature: "resume_analyze", userId: user.id },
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

    let parsedData: unknown;
    try {
      parsedData = JSON.parse(cleanedContent);
    } catch {
      console.error("[ATS Analyze] Invalid AI JSON:", content.substring(0, 400));
      throw new Error("Invalid response format from AI. Please try again.");
    }

    const aiValidated = ATSAIOutputSchema.parse(parsedData);

    // Deterministically verify matched & missing keywords against the real resume corpus
    const keywordsMatched = verifyMatchedKeywords(
      aiValidated.keywordsMatched,
      resumeData as any
    );
    const keywordsMissing = filterTrueMissingKeywords(
      aiValidated.keywordsMissing,
      resumeData as any
    );

    const { score, breakdown } = computeAtsBreakdown(
      resumeData as any,
      keywordsMatched.length,
      keywordsMissing.length,
      aiValidated.score
    );

    const scannedAt = new Date().toISOString();
    const report: AtsAnalysisReport = {
      score,
      feedback: aiValidated.feedback,
      keywordsMatched,
      keywordsMissing,
      improvements: aiValidated.improvements.filter((s) => s.trim().length > 0),
      breakdown,
      targetJobTitle: effectiveJobTitle,
      scannedAt,
    };

    // Persist latest ATS score & report to `public.resumes` if resumeId was supplied
    if (resumeId) {
      const { error: persistErr } = await supabase
        .from("resumes")
        .update({
          ats_score: score,
          ats_target_job: effectiveJobTitle,
          ats_report: report,
          ats_last_scanned_at: scannedAt,
        })
        .eq("id", resumeId)
        .eq("user_id", user.id);

      if (persistErr) {
        console.warn("[ATS Analyze] Failed to persist ATS report:", persistErr.message);
      }
    }

    return NextResponse.json({ success: true, data: report });
  } catch (error: any) {
    if (isAIKillSwitchError(error)) {
      return NextResponse.json(
        { error: error.message, code: "AI_TEMPORARILY_PAUSED" },
        { status: 503 }
      );
    }

    console.error("[ATS Analyze] Error:", error?.message || error);
    return NextResponse.json(
      { error: error?.message || "Failed to analyze resume" },
      { status: 500 }
    );
  }
}
