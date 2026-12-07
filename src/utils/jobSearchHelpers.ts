import { z } from "zod";

export const SUPPORTED_PLATFORMS = [
  "greenhouse",
  "lever",
  "workable",
  "wellfound",
] as const;

export type SupportedPlatform = (typeof SUPPORTED_PLATFORMS)[number];

export const JobSearchFiltersSchema = z
  .object({
    location: z.string().trim().max(120).optional(),
    radius: z.string().trim().max(20).optional(),
    isRemote: z.boolean().optional(),
    jobType: z.string().trim().max(40).optional(),
    experienceLevel: z.string().trim().max(40).optional(),
    query: z.string().trim().max(160).optional(),
  })
  .optional()
  .default({});

export const JobSearchRequestSchema = z.object({
  resumeId: z.string().trim().max(80).nullable().optional(),
  resumeData: z.any().optional(),
  skills: z.array(z.string().trim().max(80)).max(50).optional().default([]),
  filters: JobSearchFiltersSchema,
  platforms: z
    .array(z.enum(SUPPORTED_PLATFORMS))
    .min(1)
    .max(4)
    .optional()
    .default([...SUPPORTED_PLATFORMS]),
  query: z.string().trim().max(160).optional().default(""),
  forceRefresh: z.boolean().optional().default(false),
  freshness: z.enum(["pd", "pw", "pm", "py"]).optional().default("pm"),
});

/**
 * Clean HTML entities and tags returned in search snippets.
 */
export function cleanSnippetText(text: string): string {
  return (text || "")
    .replace(/<[^>]*>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const NON_JOB_PATH_SEGMENTS = new Set([
  "login",
  "signin",
  "sign-in",
  "signup",
  "sign-up",
  "register",
  "privacy",
  "terms",
  "legal",
  "about",
  "contact",
  "pricing",
  "blog",
  "help",
  "support",
  "companies",
  "discover",
  "candidates",
]);

/**
 * Validates that a search result URL points to an actual job posting on the
 * target ATS platform — filtering out root company boards, login walls, and legal pages.
 */
export function isValidAtsJobUrl(
  rawUrl: string,
  platform: SupportedPlatform
): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.some((seg) => NON_JOB_PATH_SEGMENTS.has(seg.toLowerCase()))) {
    return false;
  }

  switch (platform) {
    case "greenhouse": {
      if (!host.includes("greenhouse.io")) return false;
      // Valid: /company/jobs/123456 or /embed/job_app?token=...
      const jobsIdx = segments.findIndex((s) => s.toLowerCase() === "jobs");
      if (jobsIdx >= 1 && segments[jobsIdx + 1]) return true;
      if (parsed.pathname.includes("job_app") && parsed.searchParams.has("token")) return true;
      return false;
    }
    case "lever": {
      if (!host.includes("lever.co")) return false;
      // Valid: /company/<uuid-or-posting-id>
      return segments.length >= 2 && segments[1].length >= 8;
    }
    case "workable": {
      if (!host.includes("workable.com")) return false;
      // Valid: /company/j/<shortcode> or /j/<shortcode>
      const jIdx = segments.findIndex((s) => s.toLowerCase() === "j");
      return jIdx >= 0 && Boolean(segments[jIdx + 1]);
    }
    case "wellfound": {
      if (!host.includes("wellfound.com")) return false;
      // Valid: /jobs/<slug-or-id> (not /jobs root index or /jobs/location/...)
      if (segments[0]?.toLowerCase() !== "jobs" || segments.length < 2) return false;
      const second = segments[1].toLowerCase();
      if (second === "location" || second === "role" || second === "startup") return false;
      return true;
    }
    default:
      return false;
  }
}

/**
 * Extracts a genuine disclosed salary range from a job title or snippet.
 * Supports $, £, €, USD, CAD, AUD formats. Returns `null` when undisclosed — NEVER fabricates salaries.
 */
export function extractSalary(text: string): string | null {
  if (!text) return null;
  const clean = cleanSnippetText(text);

  // Symbol-prefixed currency ranges: $120k - $160k, £65,000 - £85,000, €70k–€90k/yr, $45/hr
  const symbolRegex =
    /(?:[$£€])\s?\d{2,3}(?:,\d{3})*(?:\.\d+)?\s?[kK]?(?:\s*(?:-|–|—|to)\s*(?:[$£€])?\s?\d{2,3}(?:,\d{3})*(?:\.\d+)?\s?[kK]?)?(?:\s*(?:\/|per\s+)?(?:yr|year|annually|hr|hour|mo|month))?/i;

  const symbolMatch = clean.match(symbolRegex);
  if (symbolMatch) {
    const candidate = symbolMatch[0].trim();
    // Avoid matching stray tiny numbers like "$5" or "$10" without /hr or range
    const numericVal = parseFloat(candidate.replace(/[^0-9.]/g, ""));
    const isHourly = /\/?\s*(?:hr|hour)/i.test(candidate);
    const hasK = /[kK]/.test(candidate);
    if (hasK || numericVal >= 1000 || (isHourly && numericVal >= 12)) {
      return candidate.replace(/\s+/g, " ");
    }
  }

  // Code-prefixed currency ranges: USD 120,000 - 150,000, CAD 95k - 115k, GBP 60,000
  const codeRegex =
    /\b(?:USD|CAD|AUD|GBP|EUR)\s?\d{2,3}(?:,\d{3})*\s?[kK]?(?:\s*(?:-|–|—|to)\s*(?:USD|CAD|AUD|GBP|EUR)?\s?\d{2,3}(?:,\d{3})*\s?[kK]?)?/i;
  const codeMatch = clean.match(codeRegex);
  if (codeMatch) {
    return codeMatch[0].trim().replace(/\s+/g, " ");
  }

  return null;
}

/**
 * Extracts the real job location from title/snippet when available, falling back cleanly
 * without fabricating misleading locations.
 */
export function extractLocationFromListing(
  rawTitle: string,
  snippet: string,
  platform: SupportedPlatform,
  fallbackLocation?: string,
  isRemoteFilter?: boolean
): { location: string; isRemote: boolean } {
  const cleanTitle = cleanSnippetText(rawTitle);
  const cleanDesc = cleanSnippetText(snippet);
  const combined = `${cleanTitle} ${cleanDesc}`;
  const mentionsRemote = /\b(100%\s*remote|fully\s*remote|remote\s*only|remote)\b/i.test(combined);
  const mentionsHybrid = /\bhybrid\b/i.test(combined);

  // Wellfound titles often format as: "Role at Company • Santa Monica, CA | Wellfound"
  if (platform === "wellfound") {
    const withoutBrand = cleanTitle.replace(/\s*\|\s*Wellfound$/i, "");
    const bulletParts = withoutBrand.split(" • ").map((s) => s.trim()).filter(Boolean);
    if (bulletParts.length >= 2) {
      const locCandidate = bulletParts[1];
      if (locCandidate.length >= 2 && locCandidate.length <= 60) {
        return {
          location: locCandidate,
          isRemote: /remote/i.test(locCandidate) || mentionsRemote,
        };
      }
    }
  }

  // Explicit "Location: X" pattern in snippet
  const locLabelMatch = cleanDesc.match(
    /\bLocation\s*:\s*([A-Za-z0-9 ,./()-]{2,48}?)(?:\s*[•|;.]|\s+(?:Department|Team|Type|Full-?Time|Part-?Time|Contract|Salary|$))/i
  );
  if (locLabelMatch && locLabelMatch[1].trim().length >= 2) {
    const loc = locLabelMatch[1].trim();
    return {
      location: loc,
      isRemote: /remote/i.test(loc) || mentionsRemote,
    };
  }

  // Parenthetical location in title e.g. "Senior Engineer (San Francisco, CA)" or "(Remote - US)"
  const parenMatch = cleanTitle.match(/\(([^()]{3,42})\)/);
  if (parenMatch) {
    const inner = parenMatch[1].trim();
    if (
      /(?:remote|hybrid|usa|us|uk|eu|canada|germany|london|new york|san francisco|austin|seattle|berlin|toronto|nyc|sf|lagos|bengaluru|dublin|paris|amsterdam|sydney|singapore|,\s*[A-Z]{2}\b)/i.test(
        inner
      )
    ) {
      return {
        location: inner,
        isRemote: /remote/i.test(inner) || mentionsRemote,
      };
    }
  }

  if (mentionsRemote && mentionsHybrid) {
    return {
      location: fallbackLocation ? `${fallbackLocation} (Hybrid / Remote)` : "Hybrid / Remote",
      isRemote: true,
    };
  }

  if (mentionsRemote || isRemoteFilter) {
    return {
      location: "Remote",
      isRemote: true,
    };
  }

  if (fallbackLocation && fallbackLocation.trim()) {
    return {
      location: fallbackLocation.trim(),
      isRemote: /remote/i.test(fallbackLocation),
    };
  }

  return {
    location: "Location on listing",
    isRemote: false,
  };
}

/**
 * Detects job type honestly from title/snippet before falling back to filter or default.
 */
export function extractJobTypeFromListing(
  title: string,
  snippet: string,
  filterJobType?: string
): string {
  const combined = `${title} ${snippet}`.toLowerCase();
  if (/\bintern(ship)?\b/.test(combined)) return "Internship";
  if (/\b(contract|contractor|freelance|c2c|1099)\b/.test(combined)) return "Contract";
  if (/\bpart[\s-]?time\b/.test(combined)) return "Part-time";
  if (filterJobType && filterJobType !== "All Types") return filterJobType;
  return "Full-time";
}

/**
 * Detects experience level honestly from title/snippet before falling back to filter or null.
 */
export function extractExperienceLevelFromListing(
  title: string,
  snippet: string,
  filterExperience?: string
): string | null {
  const lowerTitle = title.toLowerCase();
  const combined = `${lowerTitle} ${snippet.toLowerCase()}`;

  if (
    /\b(vp|vice president|chief\s+\w+\s+officer|cto|cfo|coo|ceo|cmo|cpo|head of|director)\b/.test(
      lowerTitle
    ) ||
    (/\bexecutive\b/.test(lowerTitle) &&
      !/\b(account|sales|business development|client|marketing)\s+executive\b/.test(lowerTitle) &&
      !/\bexecutive\s+assistant\b/.test(lowerTitle))
  ) {
    return "Executive";
  }
  if (/\b(staff|principal|senior|sr\.?|lead|architect)\b/.test(lowerTitle)) {
    return "Senior-level";
  }
  if (/\b(intern|internship|junior|jr\.?|entry[\s-]?level|associate|new grad|graduate)\b/.test(lowerTitle)) {
    return "Entry-level";
  }
  if (/\b(mid[\s-]?level|intermediate)\b/.test(combined)) {
    return "Mid-level";
  }
  if (filterExperience && filterExperience !== "All Levels") {
    return filterExperience;
  }
  return null;
}

/**
 * Builds progressive fallback search queries strictly anchored to the candidate's
 * actual role & skills — NEVER substituting unrelated "Software Engineer" roles for non-tech users.
 */
export function buildRoleAnchoredFallbackQueries(params: {
  role: string;
  skills: string[];
  location: string;
  isRemote: boolean;
  experienceLevel?: string;
  jobType?: string;
}): {
  tier1: string;
  tier1Relaxed: string;
  tier2: string;
  tier3: string;
} {
  const role = params.role.trim() || "Professional";
  const broadRole = role
    .replace(/^(Senior|Junior|Lead|Staff|Principal|Associate|Entry[\s-]?Level|Mid[\s-]?Level)\s+/i, "")
    .trim() || role;

  const cleanExp =
    params.experienceLevel &&
    params.experienceLevel !== "All Levels" &&
    params.experienceLevel !== "Mid-level"
      ? params.experienceLevel.replace(/-level$/i, "").trim()
      : "";
  const expKeyword =
    cleanExp && !role.toLowerCase().includes(cleanExp.toLowerCase()) ? cleanExp : "";

  const jobTypeKeyword =
    params.jobType && params.jobType !== "All Types" && params.jobType !== "Full-time"
      ? `"${params.jobType}"`
      : "";

  const locToken = params.isRemote
    ? "Remote"
    : params.location
    ? params.location.split(",")[0].trim()
    : "";

  const topSkill = params.skills[0]?.trim() ? `"${params.skills[0].trim()}"` : "";
  const topTwoSkills = params.skills
    .slice(0, 2)
    .map((s) => s.trim())
    .filter(Boolean)
    .join(" ");

  const tier1 = `"${role}" ${expKeyword} ${jobTypeKeyword} ${topSkill} ${locToken}`
    .replace(/\s+/g, " ")
    .trim();

  const tier1Relaxed = `"${broadRole}" ${expKeyword} ${locToken}`
    .replace(/\s+/g, " ")
    .trim();

  // Tier 2: Drop exact quotes & widen location (keeping role anchored!)
  const tier2 = `${broadRole} ${params.skills[0]?.trim() || ""} ${params.isRemote ? "Remote" : ""}`
    .replace(/\s+/g, " ")
    .trim();

  // Tier 3: Combine role with top skills (never falls back to hardcoded "Software Engineer"!)
  const tier3 = `${broadRole} ${topTwoSkills}`.replace(/\s+/g, " ").trim() || role;

  return { tier1, tier1Relaxed, tier2, tier3 };
}

const ROLE_TITLE_PATTERN =
  /\b(engineer|developer|architect|manager|director|designer|analyst|consultant|specialist|scientist|researcher|recruiter|coordinator|representative|executive|officer|administrator|technician|editor|writer|counsel|attorney|accountant|strategist|planner|producer|intern|internship|fellow|associate|lead|principal|staff|head\s+of|vp|vice\s+president|cto|cfo|coo|ceo|cmo|cpo|sdet|devops|sre|qa|sales|marketing|product|success|operations|support)\b/i;

const LOCATION_OR_WORKMODE_PATTERN =
  /^(?:remote|hybrid|on-?site|onsite|worldwide|global|anywhere|us|usa|uk|eu|emea|apac|latam|dach|north\s+america|europe|united\s+states|united\s+kingdom|canada|germany|france|spain|italy|netherlands|ireland|australia|india|singapore|nyc|sf|new\s+york|san\s+francisco|london|berlin|munich|toronto|austin|seattle|chicago|boston|los\s+angeles|dublin|paris|amsterdam|sydney)\b|,\s*(?:[A-Z]{2}|USA|UK|Germany|Canada|United\s+States|United\s+Kingdom|Remote)\b|\ball\s+locations\b/i;

function formatCompanySlug(slug: string): string {
  const cleaned = slug
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned
    .split(" ")
    .map((word) => {
      if (word.length <= 2 && /^[a-z]+$/i.test(word)) return word.toUpperCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function normalizeAlnum(value: string): string {
  return (value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Extracts an authoritative company name from a supported ATS URL path when present
 * (e.g. `https://job-boards.greenhouse.io/samsara/jobs/8359152` -> `"Samsara"`).
 */
export function extractCompanyFromAtsUrl(
  rawUrl?: string | null,
  platform?: SupportedPlatform
): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split("/").map((s) => s.trim()).filter(Boolean);
  if (segments.length === 0) return null;

  const isGreenhouse = platform === "greenhouse" || host.includes("greenhouse.io");
  const isLever = platform === "lever" || host.includes("lever.co");
  const isWorkable = platform === "workable" || host.includes("workable.com");

  if (isGreenhouse) {
    const jobsIdx = segments.findIndex((s) => s.toLowerCase() === "jobs");
    const slug = jobsIdx >= 1 ? segments[jobsIdx - 1] : segments[0];
    if (slug && !["embed", "jobs", "boards"].includes(slug.toLowerCase())) {
      return formatCompanySlug(slug);
    }
  } else if (isLever) {
    const slug = segments[0];
    if (slug && !NON_JOB_PATH_SEGMENTS.has(slug.toLowerCase())) {
      return formatCompanySlug(slug);
    }
  } else if (isWorkable) {
    const jIdx = segments.findIndex((s) => s.toLowerCase() === "j");
    const slug = jIdx >= 1 ? segments[jIdx - 1] : null;
    if (slug && !NON_JOB_PATH_SEGMENTS.has(slug.toLowerCase())) {
      return formatCompanySlug(slug);
    }
  }

  return null;
}

/**
 * Detects strings that represent a geographic location or work mode (e.g. `"Remote - Germany"`,
 * `"Remote, United States"`, `"US: All locations"`) rather than a job title or company name.
 */
export function looksLikeLocationOrWorkMode(text?: string | null): boolean {
  const cleaned = cleanSnippetText(text || "");
  if (!cleaned || cleaned.length > 72) return false;
  if (ROLE_TITLE_PATTERN.test(cleaned)) return false;
  return LOCATION_OR_WORKMODE_PATTERN.test(cleaned);
}

/**
 * Detects whether a string contains strong job-title / role keywords.
 */
export function looksLikeJobTitle(text?: string | null): boolean {
  const cleaned = cleanSnippetText(text || "");
  if (!cleaned) return false;
  return ROLE_TITLE_PATTERN.test(cleaned);
}

/**
 * Heals inverted job metadata where a location string landed in `title` and the role title
 * landed in `company` (e.g. `title: "Remote - Germany"`, `company: "Senior Sales Engineer, DACH"`).
 */
export function normalizeJobMetadata(params: {
  title?: string | null;
  company?: string | null;
  location?: string | null;
  applyLink?: string | null;
}): {
  title: string;
  company: string;
  location: string | null;
} {
  let title = cleanSnippetText(params.title || "");
  let company = cleanSnippetText(params.company || "");
  let location = params.location ? cleanSnippetText(params.location) : null;
  const urlCompany = extractCompanyFromAtsUrl(params.applyLink);

  // Strip trailing "| <Company> Careers" / "| Greenhouse" noise from title if present
  const careersMatch = title.match(/^(.+?)\s*\|\s*([^|]+?)\s+Careers$/i);
  if (careersMatch) {
    title = careersMatch[1].trim();
    if (!company || looksLikeJobTitle(company)) {
      // Preserve existing role title if company holds the actual role
      if (looksLikeLocationOrWorkMode(title) && looksLikeJobTitle(company)) {
        location = title;
        title = company;
      }
      company = careersMatch[2].trim();
    }
  }

  // Core inversion guard: title is actually a location/work-mode and company is actually the job title
  if (looksLikeLocationOrWorkMode(title) && looksLikeJobTitle(company)) {
    const recoveredLocation = title;
    title = company;
    company = urlCompany || "Hiring Company";
    if (!location || /^remote\s*\/\s*hybrid$/i.test(location) || /^location on listing$/i.test(location)) {
      location = recoveredLocation;
    }
  } else if (looksLikeLocationOrWorkMode(company) && urlCompany) {
    if (!location || /^remote\s*\/\s*hybrid$/i.test(location) || /^location on listing$/i.test(location)) {
      location = company;
    }
    company = urlCompany;
  }

  return {
    title: title || "Open Role",
    company: company || urlCompany || "Hiring Company",
    location,
  };
}

/**
 * Parses clean Job Title, Company Name, and optional extracted Location from ATS search titles.
 * Uses URL-derived company slugs and location heuristics so Greenhouse `<Role> - <Location>` titles
 * never invert into `title = "Remote - Germany", company = "Senior Sales Engineer"`.
 */
export function parseTitleAndCompany(
  rawTitle: string,
  platform: SupportedPlatform,
  url: string
): { title: string; company: string; extractedLocation?: string } {
  const clean = cleanSnippetText(rawTitle);
  const urlCompany = extractCompanyFromAtsUrl(url, platform);
  const urlCompanyKey = normalizeAlnum(urlCompany || "");

  let title = "";
  let company = "";
  let extractedLocation: string | undefined;

  if (platform === "greenhouse") {
    const m1 = clean.match(/^Job Application for (.+?) at (.+?)(?:\s*[-|]\s*Greenhouse)?$/i);
    if (m1) {
      title = m1[1].trim();
      company = m1[2].trim();
    } else {
      const mAt = clean.match(/^(.+?)\s+at\s+(.+?)(?:\s*[-|]\s*Greenhouse)?$/i);
      if (mAt && !mAt[1].toLowerCase().includes("job application")) {
        title = mAt[1].trim();
        company = mAt[2].trim();
      } else {
        // Check for trailing "| <Company> Careers" or "| Greenhouse"
        let working = clean.replace(/\s*\|\s*Greenhouse$/i, "").trim();
        const careersSuffix = working.match(/^(.+?)\s*\|\s*([^|]+?)\s+Careers$/i);
        let suffixCompany: string | null = null;
        if (careersSuffix) {
          working = careersSuffix[1].trim();
          suffixCompany = careersSuffix[2].trim();
        }

        const dashParts = working.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
        if (dashParts.length >= 2) {
          const first = dashParts[0];
          const rest = dashParts.slice(1).join(" - ");
          const firstKey = normalizeAlnum(first);

          if (urlCompanyKey && firstKey && (firstKey === urlCompanyKey || urlCompanyKey.startsWith(firstKey))) {
            company = first;
            title = rest;
          } else if (looksLikeLocationOrWorkMode(rest)) {
            title = first;
            extractedLocation = rest;
            company = suffixCompany || urlCompany || "Hiring Company";
          } else if (looksLikeJobTitle(first) && !looksLikeJobTitle(rest)) {
            title = first;
            company = suffixCompany || urlCompany || rest;
          } else if (!looksLikeJobTitle(first) && looksLikeJobTitle(rest)) {
            company = first;
            title = rest;
          } else {
            title = first;
            company = suffixCompany || urlCompany || rest;
          }
        } else {
          title = working;
          company = suffixCompany || urlCompany || "Hiring Company";
        }
      }
    }
  } else if (platform === "lever") {
    const parts = clean.split(" - ");
    if (parts.length >= 2) {
      company = parts[0].trim();
      title = parts.slice(1).join(" - ").replace(/\s*\|.*$/, "").trim();
    }
  } else if (platform === "workable") {
    const cleaned = clean
      .replace(/\s*-\s*Application$/i, "")
      .replace(/\s*-\s*Workable$/i, "");
    const parts = cleaned.split(" - ");
    if (parts.length >= 2) {
      title = parts[0].trim();
      company = parts[1].trim();
    }
  } else if (platform === "wellfound") {
    const cleaned = clean.replace(/\s*\|\s*Wellfound$/i, "");
    const bulletParts = cleaned.split(" • ");
    const mainPart = bulletParts[0] || cleaned;
    const m = mainPart.match(/^(.+?)\s+at\s+(.+)$/i);
    if (m) {
      title = m[1].trim();
      company = m[2].trim();
    } else {
      const dashParts = cleaned.split(" - ");
      if (dashParts.length >= 2) {
        company = dashParts[0].trim();
        title = dashParts[1].trim();
      }
    }
  }

  if (!title) {
    const dashSplit = clean.split(" - ");
    if (dashSplit.length >= 2) {
      title = dashSplit[0].trim();
      company = dashSplit[1].replace(/\|.*$/, "").trim();
    } else {
      title = clean.replace(/\s*\|.*$/, "").trim() || "Open Role";
      company = urlCompany || "Hiring Company";
    }
  }

  const normalized = normalizeJobMetadata({
    title,
    company,
    location: extractedLocation || null,
    applyLink: url,
  });

  return {
    title: normalized.title,
    company: normalized.company,
    ...(normalized.location ? { extractedLocation: normalized.location } : {}),
  };
}
