import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { callGeminiWithFallback } from "@/utils/gemini";
import { assertAIEnabled, isAIKillSwitchError } from "@/utils/systemGuard";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  CompatibilityRequestSchema,
  buildJobKey,
  computeFallbackDeepAnalysis,
  extractResumeProfile,
  normalizeGeminiCompatibilityOutput,
  JobCompatibilityAnalysis,
  JobInput,
} from "@/utils/jobCompatibility";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const compatibilityRateLimiter = createUserRateLimiter(20, 15 * 60 * 1000);

function formatDbRowToAnalysis(row: any): JobCompatibilityAnalysis {
  return {
    overallScore: row.overall_score,
    subScores: {
      skillsMatch: row.skills_score,
      experienceMatch: row.experience_score,
      roleAlignment: row.role_alignment_score,
      atsKeywordReadiness: row.ats_readiness_score,
    },
    verdict: row.verdict,
    matchedSkills: Array.isArray(row.matched_skills) ? row.matched_skills : [],
    missingSkills: Array.isArray(row.missing_skills) ? row.missing_skills : [],
    strengths: Array.isArray(row.strengths) ? row.strengths : [],
    gapRecommendations: Array.isArray(row.recommendations) ? row.recommendations : [],
    summary: row.summary || "",
  };
}

function isCacheFreshForResume(
  cachedUpdatedAt?: string | null,
  resumeUpdatedAt?: string | null
): boolean {
  if (!cachedUpdatedAt) return false;
  if (!resumeUpdatedAt) return true;
  const cachedMs = new Date(cachedUpdatedAt).getTime();
  const resumeMs = new Date(resumeUpdatedAt).getTime();
  if (Number.isNaN(cachedMs) || Number.isNaN(resumeMs)) return true;
  // Invalidate cache if the resume was edited after this compatibility analysis ran
  return cachedMs >= resumeMs;
}

export async function GET(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const jobKey = searchParams.get("jobKey")?.trim();
    const resumeId = searchParams.get("resumeId")?.trim();

    if (!jobKey) {
      return NextResponse.json({ success: false, error: "jobKey is required" }, { status: 400 });
    }

    let query = supabase
      .from("job_compatibility_analyses")
      .select("*, resumes(id, title, updated_at)")
      .eq("user_id", user.id)
      .eq("job_key", jobKey)
      .gt("expires_at", new Date().toISOString())
      .order("updated_at", { ascending: false })
      .limit(1);

    if (resumeId && UUID_REGEX.test(resumeId)) {
      query = query.eq("resume_id", resumeId);
    }

    const { data, error } = await query.maybeSingle();

    if (error) {
      console.error("[Compatibility GET] DB error:", error.message);
      return NextResponse.json(
        { success: false, error: "Failed to fetch cached analysis" },
        { status: 500 }
      );
    }

    const resumeUpdatedAt = (data as any)?.resumes?.updated_at;
    if (!data || !isCacheFreshForResume(data.updated_at, resumeUpdatedAt)) {
      return NextResponse.json({ success: true, cached: false, analysis: null });
    }

    return NextResponse.json({
      success: true,
      cached: true,
      source: "gemini",
      jobKey: data.job_key,
      resumeId: data.resume_id,
      resumeTitle: (data as any).resumes?.title || "Resume",
      analyzedAt: data.updated_at,
      expiresAt: data.expires_at,
      analysis: formatDbRowToAnalysis(data),
    });
  } catch (err: any) {
    console.error("[Compatibility GET] Exception:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load compatibility analysis" },
      { status: 500 }
    );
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
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = CompatibilityRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "A valid job object with a title is required.",
        },
        { status: 400 }
      );
    }

    const job: JobInput = {
      id: parsed.data.job.id,
      title: parsed.data.job.title,
      company: parsed.data.job.company ?? undefined,
      location: parsed.data.job.location ?? undefined,
      salary: parsed.data.job.salary ?? null,
      type: parsed.data.job.type ?? undefined,
      job_type: parsed.data.job.job_type ?? undefined,
      experience_level: parsed.data.job.experience_level ?? null,
      description: parsed.data.job.description ?? undefined,
      responsibilities: parsed.data.job.responsibilities,
      qualifications: parsed.data.job.qualifications,
      skills: parsed.data.job.skills,
      tags: parsed.data.job.tags,
      applyLink: parsed.data.job.applyLink ?? undefined,
      job_url: parsed.data.job.job_url ?? undefined,
      source_url: parsed.data.job.source_url ?? null,
      isRemote: parsed.data.job.isRemote,
    };
    const requestedResumeId = parsed.data.resumeId || undefined;
    const forceRefresh = Boolean(parsed.data.forceRefresh);

    // 1. Resolve the user's selected or primary resume
    let resumeRow: any = null;
    if (requestedResumeId && UUID_REGEX.test(requestedResumeId)) {
      const { data } = await supabase
        .from("resumes")
        .select("id, title, content, updated_at")
        .eq("id", requestedResumeId)
        .eq("user_id", user.id)
        .maybeSingle();
      resumeRow = data;
    }

    if (!resumeRow) {
      const { data } = await supabase
        .from("resumes")
        .select("id, title, content, updated_at")
        .eq("user_id", user.id)
        .order("is_primary", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      resumeRow = data;
    }

    if (!resumeRow) {
      return NextResponse.json({
        success: true,
        needsResume: true,
        analysis: null,
        message: "Create or upload a resume to unlock your personalised AI job compatibility score.",
      });
    }

    const jobKey = buildJobKey(job);
    const nowIso = new Date().toISOString();

    // 2. Check 24-hour Supabase cache — automatically invalidated whenever resume was edited more recently!
    if (!forceRefresh) {
      const { data: cachedRow, error: cacheError } = await supabase
        .from("job_compatibility_analyses")
        .select("*")
        .eq("user_id", user.id)
        .eq("resume_id", resumeRow.id)
        .eq("job_key", jobKey)
        .gt("expires_at", nowIso)
        .maybeSingle();

      if (
        !cacheError &&
        cachedRow &&
        isCacheFreshForResume(cachedRow.updated_at, resumeRow.updated_at)
      ) {
        return NextResponse.json({
          success: true,
          cached: true,
          source: "gemini",
          aiPaused: false,
          needsResume: false,
          jobKey,
          resumeId: resumeRow.id,
          resumeTitle: resumeRow.title || "Primary Resume",
          analyzedAt: cachedRow.updated_at,
          expiresAt: cachedRow.expires_at,
          analysis: formatDbRowToAnalysis(cachedRow),
        });
      }
    }

    // Rate limit live compatibility scoring (cached hits above are exempt)
    const rateCheck = compatibilityRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Compatibility scoring rate limit reached. Please wait ${Math.ceil(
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

    // 3. Extract structured resume profile & compute deterministic fallback baseline
    const resumeProfile = extractResumeProfile(resumeRow);
    const fallbackAnalysis = computeFallbackDeepAnalysis(job, resumeProfile);

    // 4. Check AI Kill Switch cleanly — degrade transparently to deterministic local baseline if paused
    let aiPaused = false;
    let finalAnalysis: JobCompatibilityAnalysis = fallbackAnalysis;
    let source: "gemini" | "fallback" = "fallback";

    try {
      await assertAIEnabled();
    } catch (killErr) {
      if (isAIKillSwitchError(killErr)) {
        aiPaused = true;
      }
    }

    if (!aiPaused && process.env.GEMINI_API_KEY?.trim()) {
      const prompt = `You are JobVanta's Senior Technical Recruiter & ATS Evaluation Engine.
Analyze how compatible this candidate's resume is with the target job posting. Be honest, realistic, and specific—NEVER invent skills the candidate does not have, and NEVER mark a skill as missing if it already appears in the resume.

<target_job>
- Title: ${job.title}
- Company: ${job.company || "Not specified"}
- Location: ${job.location || "Not specified"} (${job.isRemote ? "Remote" : "On-site/Hybrid"})
- Type: ${job.job_type || job.type || "Full-time"}
- Experience Level: ${job.experience_level || "Not specified"}
- Salary: ${job.salary || "Not specified"}
- Listed Skills/Tags: ${(job.skills || job.tags || []).slice(0, 15).join(", ") || "None listed"}
- Description: ${(job.description || "").slice(0, 2800)}
${job.responsibilities?.length ? `- Responsibilities:\n  - ${job.responsibilities.slice(0, 8).join("\n  - ")}` : ""}
${job.qualifications?.length ? `- Qualifications:\n  - ${job.qualifications.slice(0, 8).join("\n  - ")}` : ""}
</target_job>

<candidate_resume title="${resumeProfile.resumeTitle}">
- Estimated Experience: ~${resumeProfile.estimatedYearsExperience} years
- Location: ${resumeProfile.location || "Not specified"}
- Summary: ${resumeProfile.summary.slice(0, 600) || "None"}
- Skills: ${resumeProfile.skills.slice(0, 35).join(", ") || "None listed"}
- Experience History:
${resumeProfile.experienceItems.slice(0, 5).map((e) => `  * ${e.role || "Role"} at ${e.company || "Company"} (${e.duration || "N/A"}): ${e.highlights.slice(0, 3).join("; ")}`).join("\n") || "  * None listed"}
- Education: ${resumeProfile.education.slice(0, 3).join("; ") || "None listed"}
- Certifications: ${resumeProfile.certifications.slice(0, 5).join(", ") || "None"}
- Projects: ${resumeProfile.projects.slice(0, 4).join("; ") || "None"}
</candidate_resume>

Return ONLY valid JSON with this exact schema:
{
  "overallScore": <integer 0-100>,
  "subScores": {
    "skillsMatch": <integer 0-100>,
    "experienceMatch": <integer 0-100>,
    "roleAlignment": <integer 0-100>,
    "atsKeywordReadiness": <integer 0-100>
  },
  "verdict": "<exactly one of: Strong Match | Good Fit | Stretch Role | Low Match>",
  "matchedSkills": ["<up to 10 concrete skills actually present in candidate_resume that match this role>"],
  "missingSkills": ["<up to 8 important job requirements genuinely absent from candidate_resume>"],
  "strengths": ["<2-4 concise strengths specific to this candidate and role>"],
  "gapRecommendations": ["<2-4 concrete, actionable resume or prep recommendations to close gaps>"],
  "summary": "<concise 2-sentence personalised assessment mentioning exact strengths and top gap>"
}

Scoring Rubric:
- 82-100 = "Strong Match" (meets almost all core skills & seniority)
- 68-81 = "Good Fit" (solid foundation with minor trainable gaps)
- 50-67 = "Stretch Role" (partial overlap; requires targeted tailoring)
- 0-49 = "Low Match" (major skill or domain mismatch)`;

      try {
        const rawReply = await callGeminiWithFallback(prompt, {
          responseMimeType: "application/json",
          timeoutMs: 35000,
          telemetry: { feature: "job_compatibility", userId: user.id },
        });
        finalAnalysis = normalizeGeminiCompatibilityOutput(
          rawReply,
          fallbackAnalysis,
          resumeProfile
        );
        source = "gemini";
      } catch (aiError: any) {
        if (isAIKillSwitchError(aiError)) {
          aiPaused = true;
        } else {
          console.warn(
            "[Compatibility POST] Gemini failed, using deterministic fallback:",
            aiError?.message
          );
        }
        finalAnalysis = fallbackAnalysis;
        source = "fallback";
      }
    }

    // 5. Persist to Supabase cache (24h for Gemini, 1h for fallback so Gemini retries cleanly once available)
    const ttlHours = source === "gemini" ? 24 : 1;
    const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000).toISOString();
    const jobUrl = job.applyLink || job.job_url || job.source_url || null;

    const { data: savedRow, error: upsertError } = await supabase
      .from("job_compatibility_analyses")
      .upsert(
        {
          user_id: user.id,
          resume_id: resumeRow.id,
          job_key: jobKey,
          job_title: job.title.slice(0, 300),
          job_company: job.company?.slice(0, 200) || null,
          job_url: jobUrl,
          overall_score: finalAnalysis.overallScore,
          skills_score: finalAnalysis.subScores.skillsMatch,
          experience_score: finalAnalysis.subScores.experienceMatch,
          role_alignment_score: finalAnalysis.subScores.roleAlignment,
          ats_readiness_score: finalAnalysis.subScores.atsKeywordReadiness,
          verdict: finalAnalysis.verdict,
          matched_skills: finalAnalysis.matchedSkills,
          missing_skills: finalAnalysis.missingSkills,
          strengths: finalAnalysis.strengths,
          recommendations: finalAnalysis.gapRecommendations,
          summary: finalAnalysis.summary,
          expires_at: expiresAt,
        },
        { onConflict: "user_id,resume_id,job_key" }
      )
      .select("updated_at, expires_at")
      .maybeSingle();

    if (upsertError) {
      console.error("[Compatibility POST] Cache upsert error:", upsertError.message);
    }

    // 6. Keep `public.jobs.match_score` in sync if this job row exists for the user
    if (job.id && UUID_REGEX.test(job.id)) {
      await supabase
        .from("jobs")
        .update({ match_score: finalAnalysis.overallScore })
        .eq("id", job.id)
        .eq("user_id", user.id);
    }

    return NextResponse.json({
      success: true,
      cached: false,
      needsResume: false,
      source,
      aiPaused,
      jobKey,
      resumeId: resumeRow.id,
      resumeTitle: resumeRow.title || "Primary Resume",
      analyzedAt: savedRow?.updated_at || new Date().toISOString(),
      expiresAt: savedRow?.expires_at || expiresAt,
      analysis: finalAnalysis,
    });
  } catch (err: any) {
    console.error("[Compatibility POST] Exception:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to calculate compatibility score" },
      { status: 500 }
    );
  }
}
