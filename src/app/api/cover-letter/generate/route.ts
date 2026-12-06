import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { callGeminiWithFallback } from "@/utils/gemini";
import { assertAIEnabled, isAIKillSwitchError } from "@/utils/systemGuard";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  CoverLetterGenerateSchema,
  CoverLetterMode,
  buildCoverLetterResumeContext,
  cleanGeneratedCoverLetter,
  normalizeCoverLetterTone,
} from "@/utils/coverLetterHelpers";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const coverLetterRateLimiter = createUserRateLimiter(15, 15 * 60 * 1000);

function buildRewriteInstructions(mode: CoverLetterMode, tone: string): string {
  switch (mode) {
    case "shorter":
      return `Rewrite the existing cover letter to be tighter, crisper, and easier for a busy recruiter to skim:
- Target 180–240 words across 3 punchy paragraphs.
- Cut filler phrases while keeping every genuine achievement, tool, and role connection intact.
- Maintain a "${tone}" voice.`;
    case "stronger":
      return `Elevate the existing cover letter for maximum persuasion and recruiter impact:
- Open with a sharper hook connecting the candidate's verified results to the target role.
- Highlight concrete outcomes and relevant skills already supported by the candidate's background (NEVER invent fake metrics, employers, or credentials).
- End with a confident, specific call to action.
- Maintain a "${tone}" voice.`;
    case "formal":
      return `Refine the existing cover letter into an executive, boardroom-ready formal register:
- Use polished, authoritative phrasing suited for senior/enterprise hiring managers.
- Preserve every factual detail accurately without adding unverified claims.`;
    case "polish":
    default:
      return `Polish the existing cover letter for flow, clarity, grammar, and strong natural phrasing:
- Smooth transitions, eliminate awkward repetition, and keep an authentic "${tone}" voice.
- Preserve every factual claim, employer, tool, and number accurately — NEVER invent new facts.`;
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

    const rateCheck = coverLetterRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: `Cover letter AI rate limit reached. Please wait ${Math.ceil(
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

    if (!process.env.GEMINI_API_KEY?.trim()) {
      return NextResponse.json(
        { error: "AI service is not configured on the server." },
        { status: 500 }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const parsed = CoverLetterGenerateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid cover letter request.",
        },
        { status: 400 }
      );
    }

    const {
      jobTitle: rawJobTitle,
      targetJobTitle,
      company: rawCompany,
      companyName,
      recipientName,
      jobDescription,
      tone: rawTone,
      mode,
      existingContent,
      resumeData,
    } = parsed.data;

    const jobTitle = (rawJobTitle || targetJobTitle || "").trim();
    const company = (rawCompany || companyName || "").trim();
    const tone = normalizeCoverLetterTone(rawTone);

    if (mode === "generate" && !jobTitle) {
      return NextResponse.json(
        { error: "Target job title is required." },
        { status: 400 }
      );
    }

    if (mode !== "generate" && !existingContent?.trim()) {
      return NextResponse.json(
        { error: "Existing cover letter text is required to rewrite." },
        { status: 400 }
      );
    }

    const resumeContext = buildCoverLetterResumeContext(resumeData);
    const salutationTarget = recipientName?.trim()
      ? `Dear ${recipientName.trim()},`
      : company
      ? `Dear ${company} Hiring Team,`
      : "Dear Hiring Manager,";

    let prompt: string;

    if (mode === "generate") {
      prompt = `You are an expert career coach and ethical professional cover letter writer.
Write a tailored, recruiter-ready cover letter for the position of "${jobTitle}"${
        company ? ` at "${company}"` : ""
      }.

Tone & Voice: ${tone}
Preferred Salutation: ${salutationTarget}

<candidate_resume>
${resumeContext}
</candidate_resume>
${
  jobDescription?.trim()
    ? `\n<job_description>\n${jobDescription.trim()}\n</job_description>\n`
    : ""
}
STRICT TRUTHFULNESS & QUALITY RULES:
1. Ground EVERY achievement, employer, project, and skill strictly in <candidate_resume>. NEVER fabricate years of experience, companies, degrees, certifications, or numerical metrics that are not present.
2. ${
        jobDescription?.trim()
          ? "Directly connect the candidate's verified achievements and skills to the top priorities in <job_description>."
          : "Highlight the candidate's most relevant verified achievements and skills for this target role."
      }
3. Keep the letter concise and impactful: 3–4 well-structured paragraphs (roughly 230–330 words).
4. Write in natural first person with zero clichés ("I am writing to express my interest...", "passionate self-starter"). Open with an engaging hook and close with a confident call to action.
5. Sign off with the candidate's actual name from <candidate_resume> if provided (otherwise end cleanly with "Sincerely," and no fake name). Do NOT leave placeholders like [Your Name] or [Company Name].
6. Output ONLY the plain cover letter text itself — no markdown, no code fences, no JSON wrapping, no subject-line commentary.`;
    } else {
      prompt = `You are an expert career coach and ethical cover letter editor.
Target Role: ${jobTitle || "Specified in letter"}${company ? ` at ${company}` : ""}

<candidate_resume>
${resumeContext}
</candidate_resume>
${
  jobDescription?.trim()
    ? `\n<job_description>\n${jobDescription.trim()}\n</job_description>\n`
    : ""
}
<existing_cover_letter>
${existingContent}
</existing_cover_letter>

REWRITE INSTRUCTIONS:
${buildRewriteInstructions(mode, tone)}

OUTPUT FORMAT:
- Output ONLY the rewritten cover letter plain text — no markdown, no code fences, no JSON, no explanations.`;
    }

    const rawOutput = await callGeminiWithFallback(prompt, {
      timeoutMs: 35000,
      telemetry: { feature: "cover_letter", userId: user.id },
    });
    const finalContent = cleanGeneratedCoverLetter(rawOutput);

    if (!finalContent) {
      return NextResponse.json(
        { error: "AI returned an empty cover letter. Please try again." },
        { status: 502 }
      );
    }

    return NextResponse.json({
      content: finalContent,
      mode,
      tone,
    });
  } catch (error: any) {
    if (isAIKillSwitchError(error)) {
      return NextResponse.json(
        {
          error: error.message,
          code: "AI_TEMPORARILY_PAUSED",
        },
        { status: 503 }
      );
    }
    console.error("Cover letter generation error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to generate cover letter" },
      { status: 500 }
    );
  }
}
