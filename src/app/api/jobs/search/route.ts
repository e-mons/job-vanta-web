import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { v4 as uuidv4 } from "uuid";
import crypto from "crypto";
import {
  buildJobKey,
  computeLightweightCompatibilityScore,
  extractResumeProfile,
  ExtractedResumeProfile,
} from "@/utils/jobCompatibility";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  JobSearchRequestSchema,
  SUPPORTED_PLATFORMS,
  type SupportedPlatform,
  buildRoleAnchoredFallbackQueries,
  cleanSnippetText,
  extractExperienceLevelFromListing,
  extractJobTypeFromListing,
  extractLocationFromListing,
  extractSalary,
  isValidAtsJobUrl,
} from "@/utils/jobSearchHelpers";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const MIN_INTERVAL_MS = parseInt(process.env.BRAVE_SEARCH_MIN_INTERVAL_MS || "1100", 10);
const searchRateLimiter = createUserRateLimiter(25, 15 * 60 * 1000);

// Global timestamp to guarantee rate-limit spacing across sequential Brave API calls
let lastBraveCallTime = 0;

async function throttleBraveCall(): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastBraveCallTime;
  if (elapsed < MIN_INTERVAL_MS) {
    await new Promise((resolve) => setTimeout(resolve, MIN_INTERVAL_MS - elapsed));
  }
  lastBraveCallTime = Date.now();
}

export type { SupportedPlatform };

interface BraveSearchResultItem {
  title: string;
  url: string;
  description?: string;
  age?: string;
  page_age?: string;
  profile?: {
    name?: string;
    long_name?: string;
    img?: string;
  };
}

/**
 * Parse clean Job Title and Company Name from platform-specific search titles
 */
function parseTitleAndCompany(
  rawTitle: string,
  platform: SupportedPlatform,
  url: string
): { title: string; company: string } {
  const clean = cleanSnippetText(rawTitle);

  if (platform === "greenhouse") {
    const m1 = clean.match(/^Job Application for (.+?) at (.+?)(?: - Greenhouse)?$/i);
    if (m1) return { title: m1[1].trim(), company: m1[2].trim() };

    const m2 = clean.match(/^(.+?)\s*-\s*(.+?)(?: \| Greenhouse)?$/i);
    if (m2 && !m2[1].toLowerCase().includes("job application")) {
      return { company: m2[1].trim(), title: m2[2].trim() };
    }

    const m3 = clean.match(/^(.+?)\s+at\s+(.+?)(?: \| Greenhouse)?$/i);
    if (m3) return { title: m3[1].trim(), company: m3[2].trim() };
  } else if (platform === "lever") {
    const parts = clean.split(" - ");
    if (parts.length >= 2) {
      const company = parts[0].trim();
      const role = parts.slice(1).join(" - ").replace(/\s*\|.*$/, "").trim();
      return { company, title: role };
    }
  } else if (platform === "workable") {
    const cleaned = clean
      .replace(/\s*-\s*Application$/i, "")
      .replace(/\s*-\s*Workable$/i, "");
    const parts = cleaned.split(" - ");
    if (parts.length >= 2) {
      return { title: parts[0].trim(), company: parts[1].trim() };
    }
  } else if (platform === "wellfound") {
    const cleaned = clean.replace(/\s*\|\s*Wellfound$/i, "");
    const bulletParts = cleaned.split(" • ");
    const mainPart = bulletParts[0] || cleaned;
    const m = mainPart.match(/^(.+?)\s+at\s+(.+)$/i);
    if (m) {
      return { title: m[1].trim(), company: m[2].trim() };
    }
    const dashParts = cleaned.split(" - ");
    if (dashParts.length >= 2) {
      return { company: dashParts[0].trim(), title: dashParts[1].trim() };
    }
  }

  const dashSplit = clean.split(" - ");
  if (dashSplit.length >= 2) {
    return {
      title: dashSplit[0].trim(),
      company: dashSplit[1].replace(/\|.*$/, "").trim(),
    };
  }

  try {
    const parsedUrl = new URL(url);
    const pathParts = parsedUrl.pathname.split("/").filter(Boolean);
    const guessedCompany = pathParts[0] || "Hiring Company";
    return {
      title: clean.replace(/\s*\|.*$/, "").trim() || "Open Role",
      company: guessedCompany.charAt(0).toUpperCase() + guessedCompany.slice(1),
    };
  } catch {
    return { title: clean || "Open Role", company: "Hiring Company" };
  }
}

/**
 * Load valid cached AI compatibility scores for the user so job search cards
 * reflect any deep Gemini analyses already computed.
 */
async function loadCachedAiScores(
  supabase: any,
  userId: string,
  resumeId: string | null,
  jobs: any[]
): Promise<Map<string, { score: number; verdict: string }>> {
  const scoreMap = new Map<string, { score: number; verdict: string }>();
  if (!userId || jobs.length === 0) return scoreMap;

  const jobKeys = Array.from(
    new Set(
      jobs.map((j) =>
        buildJobKey({
          id: j.id,
          job_url: j.job_url,
          applyLink: j.applyLink,
          title: j.title,
          company: j.company,
          location: j.location,
        })
      )
    )
  );

  if (jobKeys.length === 0) return scoreMap;

  let q = supabase
    .from("job_compatibility_analyses")
    .select("job_key, overall_score, verdict, updated_at")
    .eq("user_id", userId)
    .in("job_key", jobKeys)
    .gt("expires_at", new Date().toISOString())
    .order("updated_at", { ascending: false });

  if (resumeId) {
    q = q.eq("resume_id", resumeId);
  }

  const { data } = await q;
  if (Array.isArray(data)) {
    for (const row of data) {
      if (!scoreMap.has(row.job_key)) {
        scoreMap.set(row.job_key, {
          score: row.overall_score,
          verdict: row.verdict,
        });
      }
    }
  }

  return scoreMap;
}

/**
 * Call Brave Search API with throttling, bounded timeout, and query formatting
 */
async function searchBravePlatform(
  siteQuery: string,
  keywords: string,
  freshness = "pm",
  count = 15
): Promise<BraveSearchResultItem[]> {
  const apiKey = process.env.BRAVE_SEARCH_API_KEY?.trim() || "";
  if (!apiKey) {
    console.warn("[JobSearch] BRAVE_SEARCH_API_KEY is not configured!");
    return [];
  }

  await throttleBraveCall();

  const fullQuery = `${siteQuery} ${keywords}`.trim();
  const params = new URLSearchParams({
    q: fullQuery,
    count: count.toString(),
    freshness,
  });

  const url = `https://api.search.brave.com/res/v1/web/search?${params.toString()}`;

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "X-Subscription-Token": apiKey,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      console.warn(`[JobSearch] Brave API returned HTTP ${res.status} for query: ${fullQuery}`);
      return [];
    }

    const data = await res.json();
    return data.web?.results || [];
  } catch (err: any) {
    console.error("[JobSearch] Brave Search error:", err?.message || err);
    return [];
  }
}

const PLATFORM_SITES: Record<SupportedPlatform, string> = {
  greenhouse: "site:job-boards.greenhouse.io OR site:boards.greenhouse.io",
  lever: "site:jobs.lever.co",
  workable: "site:apply.workable.com",
  wellfound: "site:wellfound.com/jobs",
};

/**
 * Record search in `job_search_history` (deduped against immediate identical repeat).
 */
async function recordSearchHistory(
  supabase: any,
  userId: string,
  searchQuery: string,
  location: string
): Promise<void> {
  const q = searchQuery.trim();
  if (!q) return;
  try {
    const { data: latest } = await supabase
      .from("job_search_history")
      .select("search_query, location")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (
      latest &&
      latest.search_query?.toLowerCase() === q.toLowerCase() &&
      (latest.location || "").toLowerCase() === (location || "").toLowerCase()
    ) {
      return;
    }

    await supabase.from("job_search_history").insert({
      user_id: userId,
      search_query: q,
      location: location.trim() || null,
    });
  } catch {
    // Non-blocking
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
      return NextResponse.json(
        { success: false, jobs: [], error: "Unauthorized. Please sign in to search jobs." },
        { status: 401 }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, jobs: [], error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    const parsed = JobSearchRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          jobs: [],
          error: parsed.error.issues[0]?.message || "Invalid search parameters.",
        },
        { status: 400 }
      );
    }

    const {
      resumeId,
      resumeData,
      skills,
      filters,
      platforms,
      query,
      forceRefresh,
      freshness,
    } = parsed.data;

    const explicitQuery = (query || filters?.query || "").trim();

    // 1. Resolve Resume Data (requested resume, or user's primary resume for authentic scoring)
    let candidateSkills: string[] = Array.isArray(skills) ? [...skills] : [];
    let candidateRole = explicitQuery;
    let candidateLocation = filters?.location || "";
    let resumeRecord: any = null;
    let resolvedResumeId: string | null = resumeId || null;

    if (resumeId) {
      const { data: dbResume } = await supabase
        .from("resumes")
        .select("*")
        .eq("id", resumeId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (dbResume) {
        resumeRecord = dbResume;
        resolvedResumeId = dbResume.id;
      }
    } else {
      const { data: primaryResume } = await supabase
        .from("resumes")
        .select("*")
        .eq("user_id", user.id)
        .order("is_primary", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (primaryResume) {
        resumeRecord = primaryResume;
        resolvedResumeId = primaryResume.id;
      }
    }

    const resumeProfile: ExtractedResumeProfile | null = resumeRecord
      ? extractResumeProfile(resumeRecord)
      : resumeData?.content
      ? extractResumeProfile({
          id: resumeId || "",
          title: resumeData.title || "Resume",
          content: resumeData.content,
        })
      : null;

    if (resumeProfile) {
      if (candidateSkills.length === 0 && resumeProfile.skills.length > 0) {
        candidateSkills = resumeProfile.skills;
      }
      if (!candidateRole && resumeProfile.roles[0]) {
        candidateRole = resumeProfile.roles[0];
      }
      if (!candidateLocation && resumeProfile.location) {
        candidateLocation = resumeProfile.location;
      }
    }

    if (!candidateRole && candidateSkills.length > 0) {
      candidateRole = candidateSkills[0];
    }
    if (!candidateRole) {
      candidateRole = "Software Engineer";
    }

    // 2. Compute Deterministic Search Fingerprint
    const selectedPlatforms: SupportedPlatform[] = Array.from(
      new Set(platforms && platforms.length > 0 ? platforms : [...SUPPORTED_PLATFORMS])
    ).sort();

    const sortedSkills = [...candidateSkills]
      .map((s) => s.trim())
      .filter(Boolean)
      .sort();

    const fingerprintPayload = {
      resumeId: resolvedResumeId || "no_resume",
      scoringVersion: "v3_truthful",
      platforms: selectedPlatforms,
      skills: sortedSkills,
      location: (filters?.location || candidateLocation || "").toLowerCase(),
      radius: filters?.radius || "25",
      isRemote: Boolean(filters?.isRemote),
      jobType: filters?.jobType || "All Types",
      experienceLevel: filters?.experienceLevel || "All Levels",
      query: explicitQuery.toLowerCase(),
    };

    const searchFingerprint = crypto
      .createHash("sha256")
      .update(JSON.stringify(fingerprintPayload))
      .digest("hex");

    // 3. Check Supabase 6-Hour Cache (Cached responses do NOT consume live search rate limit!)
    if (!forceRefresh) {
      const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();

      let cacheQuery = supabase
        .from("jobs")
        .select("*")
        .eq("user_id", user.id)
        .eq("search_fingerprint", searchFingerprint)
        .gte("fetched_at", sixHoursAgo)
        .order("match_score", { ascending: false, nullsFirst: false });

      if (resolvedResumeId) {
        cacheQuery = cacheQuery.eq("resume_id", resolvedResumeId);
      }

      const { data: cachedJobs, error: cacheError } = await cacheQuery;

      if (!cacheError && cachedJobs && cachedJobs.length > 0) {
        const aiScoreMap = await loadCachedAiScores(
          supabase,
          user.id,
          resolvedResumeId,
          cachedJobs
        );
        const enriched = cachedJobs.map((j: any) => {
          const jk = buildJobKey(j);
          const aiHit = aiScoreMap.get(jk);
          return formatDbJobToStoreJob(
            aiHit
              ? {
                  ...j,
                  match_score: aiHit.score,
                  compatibility_verdict: aiHit.verdict,
                  is_ai_scored: true,
                }
              : j
          );
        });

        return NextResponse.json({
          success: true,
          jobs: enriched,
          cached: true,
          fetchedAt: cachedJobs[0].fetched_at,
          total: enriched.length,
          query: candidateRole,
        });
      }
    }

    // Rate-limit live external Brave API searches (25 per 15 minutes per user)
    const rateCheck = searchRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          jobs: [],
          error: `Live search rate limit reached. Please wait ${Math.ceil(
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

    // Clean only stale rows (>24h old) or exact same fingerprint on forceRefresh so open /jobs/[id] deep links stay valid
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await supabase
      .from("jobs")
      .delete()
      .eq("user_id", user.id)
      .lt("fetched_at", twentyFourHoursAgo);

    if (forceRefresh) {
      await supabase
        .from("jobs")
        .delete()
        .eq("user_id", user.id)
        .eq("search_fingerprint", searchFingerprint);
    }

    // 4. Role-Anchored Progressive Search via Brave Search API
    const queryTiers = buildRoleAnchoredFallbackQueries({
      role: candidateRole,
      skills: candidateSkills,
      location: filters?.location || candidateLocation || "",
      isRemote: Boolean(filters?.isRemote),
      experienceLevel: filters?.experienceLevel,
      jobType: filters?.jobType,
    });

    const rawResults: { item: BraveSearchResultItem; platform: SupportedPlatform }[] = [];
    const seenRawUrls = new Set<string>();

    const pushUniqueValid = (items: BraveSearchResultItem[], platform: SupportedPlatform) => {
      for (const item of items) {
        if (!item?.url || seenRawUrls.has(item.url)) continue;
        if (!isValidAtsJobUrl(item.url, platform)) continue;
        seenRawUrls.add(item.url);
        rawResults.push({ item, platform });
      }
    };

    // Tier 1: Exact role + top skill + location
    for (const p of selectedPlatforms) {
      const site = PLATFORM_SITES[p];
      const items = await searchBravePlatform(site, queryTiers.tier1, freshness, 20);
      pushUniqueValid(items, p);

      const platformCount = rawResults.filter((r) => r.platform === p).length;
      if (platformCount < 5 && queryTiers.tier1Relaxed !== queryTiers.tier1) {
        const relaxedItems = await searchBravePlatform(
          site,
          queryTiers.tier1Relaxed,
          freshness,
          20
        );
        pushUniqueValid(relaxedItems, p);
      }
    }

    // Tier 2: Drop quotes & broaden location while staying anchored to candidateRole
    if (rawResults.length < 18) {
      for (const p of selectedPlatforms) {
        const site = PLATFORM_SITES[p];
        const items = await searchBravePlatform(site, queryTiers.tier2, freshness, 20);
        pushUniqueValid(items, p);
      }
    }

    // Tier 3: Broaden with candidate's own role + top skills (never hardcoded Software Engineer)
    if (rawResults.length < 12 && queryTiers.tier3 !== queryTiers.tier2) {
      for (const p of selectedPlatforms) {
        const site = PLATFORM_SITES[p];
        const items = await searchBravePlatform(site, queryTiers.tier3, "py", 20);
        pushUniqueValid(items, p);
      }
    }

    // 5. Normalize Results Truthfully (NO fabricated salaries, real location extraction)
    const userSavedUrlSet = new Set<string>();
    const userAppliedUrlSet = new Set<string>();

    const [{ data: savedEntries }, { data: appEntries }] = await Promise.all([
      supabase.from("saved_jobs").select("job_url, metadata").eq("user_id", user.id),
      supabase.from("job_applications").select("metadata").eq("user_id", user.id),
    ]);

    savedEntries?.forEach((s: any) => {
      if (s.job_url) userSavedUrlSet.add(s.job_url);
      if (s.metadata?.applyLink) userSavedUrlSet.add(s.metadata.applyLink);
    });

    appEntries?.forEach((a: any) => {
      if (a.metadata?.applyLink) userAppliedUrlSet.add(a.metadata.applyLink);
      if (a.metadata?.job_url) userAppliedUrlSet.add(a.metadata.job_url);
    });

    const fetchedAtIso = new Date().toISOString();
    const normalizedJobs: any[] = [];

    for (const { item, platform } of rawResults) {
      const snippet = cleanSnippetText(item.description || "");
      const { title, company } = parseTitleAndCompany(item.title, platform, item.url);
      const salary = extractSalary(`${item.title} ${snippet}`);
      const { location: extractedLocation, isRemote: detectedRemote } =
        extractLocationFromListing(
          item.title,
          snippet,
          platform,
          filters?.location || candidateLocation,
          Boolean(filters?.isRemote)
        );
      const jobType = extractJobTypeFromListing(title, snippet, filters?.jobType);
      const experienceLevel = extractExperienceLevelFromListing(
        title,
        snippet,
        filters?.experienceLevel
      );

      const { score, tags } = computeLightweightCompatibilityScore(
        {
          title,
          description: snippet,
          experience_level: experienceLevel,
        },
        resumeProfile,
        candidateSkills,
        candidateRole
      );

      const companyDomain = company
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "")
        .concat(".com");
      const companyLogo = item.profile?.img || `https://icon.horse/icon/${companyDomain}`;

      const isSaved = userSavedUrlSet.has(item.url);
      const isApplied = userAppliedUrlSet.has(item.url);

      normalizedJobs.push({
        id: uuidv4(),
        user_id: user.id,
        resume_id: resolvedResumeId || null,
        search_fingerprint: searchFingerprint,
        platform,
        title,
        company,
        company_logo: companyLogo,
        location: extractedLocation,
        salary, // Honest: null when undisclosed
        job_type: jobType,
        experience_level: experienceLevel,
        description:
          snippet ||
          "Open the listing on the official employer board to inspect full responsibilities and requirements.",
        tags,
        match_score: score,
        job_url: item.url,
        source_url: item.url,
        applied_status: isApplied ? "applied" : "not_applied",
        saved_status: isSaved,
        fetched_at: fetchedAtIso,
        created_at: fetchedAtIso,
        _detected_remote: detectedRemote,
      });
    }

    // Overlay any cached deep AI compatibility scores for this user
    if (normalizedJobs.length > 0) {
      const aiScoreMap = await loadCachedAiScores(
        supabase,
        user.id,
        resolvedResumeId,
        normalizedJobs
      );
      for (const j of normalizedJobs) {
        const aiHit = aiScoreMap.get(buildJobKey(j));
        if (aiHit) {
          j.match_score = aiHit.score;
          j.compatibility_verdict = aiHit.verdict;
          j.is_ai_scored = true;
        }
      }
    }

    // Sort jobs by match_score descending
    normalizedJobs.sort((a, b) => (b.match_score ?? -1) - (a.match_score ?? -1));

    // 6. Persist to Supabase `jobs` Table + Record Search History
    if (normalizedJobs.length > 0) {
      const recordsToInsert = normalizedJobs.map((j) => {
        const {
          compatibility_verdict: _v,
          is_ai_scored: _a,
          _detected_remote: _r,
          ...dbCols
        } = j;
        return {
          ...dbCols,
          user_id: user.id,
        };
      });

      const { error: insertError } = await supabase.from("jobs").insert(recordsToInsert);
      if (insertError) {
        console.error("[JobSearch] Error persisting jobs to Supabase:", insertError.message);
      }
    }

    await recordSearchHistory(
      supabase,
      user.id,
      explicitQuery || candidateRole,
      filters?.isRemote ? "Remote" : filters?.location || candidateLocation || ""
    );

    return NextResponse.json({
      success: true,
      jobs: normalizedJobs.map(formatDbJobToStoreJob),
      cached: false,
      fetchedAt: fetchedAtIso,
      total: normalizedJobs.length,
      query: candidateRole,
    });
  } catch (error: any) {
    console.error("[JobSearch] Route exception:", error);
    return NextResponse.json(
      {
        success: false,
        jobs: [],
        error: error?.message || "Failed to discover matching jobs. Please try again.",
      },
      { status: 500 }
    );
  }
}

function formatDbJobToStoreJob(dbJob: any) {
  const isRemote =
    typeof dbJob._detected_remote === "boolean"
      ? dbJob._detected_remote
      : Boolean(dbJob.location?.toLowerCase().includes("remote"));

  return {
    id: dbJob.id,
    title: dbJob.title,
    company: dbJob.company,
    companyLogo: dbJob.company_logo,
    company_logo: dbJob.company_logo,
    location: dbJob.location || "Location on listing",
    isRemote,
    salary: dbJob.salary || null,
    applyLink: dbJob.job_url,
    job_url: dbJob.job_url,
    source_url: dbJob.source_url,
    description: dbJob.description,
    type: dbJob.job_type || "Full-time",
    job_type: dbJob.job_type || "Full-time",
    employmentType: dbJob.job_type || "Full-time",
    experience_level: dbJob.experience_level || null,
    source: dbJob.platform
      ? `${dbJob.platform.charAt(0).toUpperCase() + dbJob.platform.slice(1)} Verified`
      : "Direct Verified",
    platform: dbJob.platform,
    postedAt: dbJob.fetched_at || dbJob.created_at || new Date().toISOString(),
    fetched_at: dbJob.fetched_at,
    skills: Array.isArray(dbJob.tags) ? dbJob.tags : [],
    tags: Array.isArray(dbJob.tags) ? dbJob.tags : [],
    match_score:
      typeof dbJob.match_score === "number" && dbJob.match_score > 0
        ? dbJob.match_score
        : null,
    matchScore:
      typeof dbJob.match_score === "number" && dbJob.match_score > 0
        ? dbJob.match_score
        : null,
    compatibilityVerdict: dbJob.compatibility_verdict || null,
    isAiScored: Boolean(dbJob.is_ai_scored),
    applied_status: dbJob.applied_status || "not_applied",
    saved_status: dbJob.saved_status || false,
  };
}
