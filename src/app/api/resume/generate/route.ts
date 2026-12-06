import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { callGeminiWithFallback } from "@/utils/gemini";
import { assertAIEnabled, isAIKillSwitchError } from "@/utils/systemGuard";
import { deduplicateStrings } from "@/utils/resumeHelpers";
import {
  GenerateResumeRequestSchema,
  GeneratedResumeOutputSchema,
  mergePreservedPersonalInfo,
  createUserRateLimiter,
} from "@/utils/resumeEditorAi";
import { v4 as uuidv4 } from "uuid";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const generateRateLimiter = createUserRateLimiter(12, 15 * 60 * 1000);

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: "Unauthorized. Please log in to generate resumes." },
        { status: 401 }
      );
    }

    const rateCheck = generateRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: `Too many resume generation requests. Please wait ${Math.ceil(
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

    const parsedReq = GenerateResumeRequestSchema.safeParse(rawBody);
    if (!parsedReq.success) {
      return NextResponse.json(
        {
          error:
            parsedReq.error.issues[0]?.message ||
            "Please describe your background and target role.",
        },
        { status: 400 }
      );
    }

    const { prompt: userPrompt, existingPersonalInfo } = parsedReq.data;

    const systemPrompt = `You are an expert, ethical ATS resume writer and career strategist.
Build a clean, recruiter-ready structured resume draft based strictly on the candidate's input below.

Candidate Input:
"""
${userPrompt}
"""

TRUTH & QUALITY RULES (MANDATORY):
1. Preserve EVERY real company name, job title, school, date, metric, skill, and achievement mentioned by the candidate.
2. NEVER fabricate fake employers, fake universities, fake certifications, or fake statistics that the candidate did not claim.
3. If the candidate described a target role or experience level without naming specific employers/dates/numbers, create realistic editable draft structure using clear bracketed placeholders such as "[Add Company Name]", "[YYYY – Present]", "[X%]", or "[Add University]" so the candidate can fill in their own true facts before applying.
4. Write 3 concise, strong action-verb achievement bullets per experience entry.
5. Keep skills as a flat deduplicated list of relevant technical & domain skills (6-12 items).
6. Only include certifications, projects, languages, interests, or references if mentioned or directly relevant as optional empty arrays ([]).
7. Return ONLY raw valid JSON matching the exact schema below — no markdown fences, no commentary.

{
  "personalInfo": {
    "fullName": "",
    "email": "",
    "phone": "",
    "location": "",
    "website": "",
    "summary": ""
  },
  "experience": [
    {
      "company": "",
      "role": "",
      "dates": "",
      "bullets": [""]
    }
  ],
  "education": [
    {
      "school": "",
      "degree": "",
      "year": ""
    }
  ],
  "skills": [""],
  "projects": [
    {
      "name": "",
      "description": "",
      "technologies": [""],
      "link": ""
    }
  ],
  "certifications": [
    {
      "name": "",
      "issuer": "",
      "date": "",
      "link": ""
    }
  ],
  "languages": [
    {
      "name": "",
      "fluency": ""
    }
  ],
  "interests": [""],
  "references": []
}`;

    const content = await callGeminiWithFallback(systemPrompt, {
      timeoutMs: 45000,
      telemetry: { feature: "resume_generate", userId: user.id },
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

    let rawParsed: unknown;
    try {
      rawParsed = JSON.parse(cleanedContent);
    } catch {
      console.error(
        "[Resume Generate] Invalid JSON output:",
        content.substring(0, 400)
      );
      throw new Error("Invalid response format from AI. Please try again.");
    }

    const validated = GeneratedResumeOutputSchema.parse(rawParsed);

    const generatedData = {
      personalInfo: mergePreservedPersonalInfo(
        validated.personalInfo,
        existingPersonalInfo,
        user.email || ""
      ),
      experience: validated.experience
        .filter((exp) => exp.company || exp.role || exp.bullets.length > 0)
        .map((exp) => ({
          id: uuidv4(),
          company: exp.company,
          role: exp.role,
          dates: exp.dates,
          bullets: exp.bullets.map((b) => b.trim()).filter(Boolean),
        })),
      education: validated.education
        .filter((edu) => edu.school || edu.degree)
        .map((edu) => ({
          id: uuidv4(),
          school: edu.school,
          degree: edu.degree,
          year: edu.year || edu.dates || "",
        })),
      skills: deduplicateStrings(validated.skills),
      projects: validated.projects
        .filter((proj) => proj.name || proj.description)
        .map((proj) => ({
          id: uuidv4(),
          name: proj.name,
          description: proj.description,
          technologies: deduplicateStrings(proj.technologies),
          link: proj.link || "",
        })),
      certifications: validated.certifications
        .filter((cert) => cert.name || cert.issuer)
        .map((cert) => ({
          id: uuidv4(),
          name: cert.name,
          issuer: cert.issuer,
          date: cert.date || "",
          link: cert.link || "",
        })),
      languages: validated.languages
        .filter((lang) => lang.name)
        .map((lang) => ({
          id: uuidv4(),
          name: lang.name,
          fluency: lang.fluency || "Fluent",
        })),
      interests: deduplicateStrings(validated.interests),
      references: validated.references
        .filter((ref) => ref.name)
        .map((ref) => ({
          id: uuidv4(),
          name: ref.name,
          position: ref.position,
          company: ref.company,
          contactInfo: ref.contactInfo,
        })),
    };

    return NextResponse.json({ data: generatedData });
  } catch (error: any) {
    if (isAIKillSwitchError(error)) {
      return NextResponse.json(
        { error: error.message, code: "AI_TEMPORARILY_PAUSED" },
        { status: 503 }
      );
    }

    console.error("[Resume Generate] Error:", error?.message || error);
    return NextResponse.json(
      {
        error:
          error?.message || "Failed to generate resume. Please try again.",
      },
      { status: 500 }
    );
  }
}
