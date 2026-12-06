import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { callGeminiWithFallback } from "@/utils/gemini";
import { assertAIEnabled, isAIKillSwitchError } from "@/utils/systemGuard";
import {
  ImproveRequestSchema,
  ImproveMode,
  parseGeneratedBulletLines,
  createUserRateLimiter,
} from "@/utils/resumeEditorAi";

export const maxDuration = 45;
export const dynamic = "force-dynamic";

const improveRateLimiter = createUserRateLimiter(30, 15 * 60 * 1000);

function buildModeInstructions(mode: ImproveMode): string {
  switch (mode) {
    case "quantify":
      return `Focus on measurable impact:
- Highlight any numbers, percentages, scale, or timeframes already present in the input.
- If the input lacks a concrete metric, structure the sentence for impact and insert a clear bracketed placeholder like [X%], [N users], or [$Y] where the candidate should add their real number — NEVER invent fake statistics.`;
    case "concise":
      return `Focus on tight executive brevity:
- Trim filler words and passive phrasing down to a punchy, high-impact single sentence (12–22 words for a bullet point, or 2–3 tight sentences for a summary).
- Keep all real facts intact.`;
    case "generate_bullets":
      return `Generate exactly 3 distinct, ATS-friendly achievement bullet points for this role.
- Start each bullet with a strong action verb (Led, Built, Reduced, Automated, Designed, Delivered).
- Use clear bracketed placeholders like [X%] or [N+] wherever concrete metrics depend on the candidate's own numbers — NEVER invent fabricated metrics.
- Output ONLY the 3 bullet lines separated by newlines (no numbering, no intro text, no markdown).`;
    case "draft_summary":
      return `Draft a crisp, 2–3 sentence executive professional summary tailored to the candidate's role and skills.
- Keep it grounded in the provided background; do NOT invent degrees, years of experience, or employers not mentioned.
- Return ONLY the summary paragraph with no quotes or labels.`;
    case "polish":
    default:
      return `Refine the text into polished, ATS-ready resume language:
- Lead with a strong active verb, sharpen clarity, and improve recruiter readability.
- Preserve every factual claim, company, tool, and number accurately — NEVER invent new metrics or credentials.`;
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

    const rateCheck = improveRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: `AI polish rate limit reached. Please wait ${Math.ceil(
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
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const parsed = ImproveRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Missing text or section",
        },
        { status: 400 }
      );
    }

    const { text, section, mode, role, company, skills } = parsed.data;

    const contextLines = [
      role ? `Role: ${role}` : null,
      company ? `Company: ${company}` : null,
      skills && skills.length > 0 ? `Key Skills: ${skills.slice(0, 10).join(", ")}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    const prompt = `You are an elite, ethical ATS resume writer.
Target section: "${section}"
${contextLines ? `Candidate Context:\n${contextLines}\n` : ""}
Input:
"""
${text}
"""

Instructions:
${buildModeInstructions(mode)}

Output Format:
- Return ONLY the refined text itself — no surrounding quotes, no markdown headers, no explanations.`;

    const improvedRaw = await callGeminiWithFallback(prompt, {
      timeoutMs: 30000,
      telemetry: { feature: "resume_improve", userId: user.id },
    });
    const improvedText = improvedRaw
      .trim()
      .replace(/^["'`]+|["'`]+$/g, "")
      .trim();

    if (mode === "generate_bullets") {
      const bullets = parseGeneratedBulletLines(improvedText);
      return NextResponse.json({
        improvedText: bullets.join("\n"),
        bullets,
      });
    }

    return NextResponse.json({ improvedText });
  } catch (error: any) {
    if (isAIKillSwitchError(error)) {
      return NextResponse.json(
        { error: error.message, code: "AI_TEMPORARILY_PAUSED" },
        { status: 503 }
      );
    }

    console.error("[Resume Improve] Error:", error?.message || error);
    return NextResponse.json(
      { error: error?.message || "Failed to improve content" },
      { status: 500 }
    );
  }
}
