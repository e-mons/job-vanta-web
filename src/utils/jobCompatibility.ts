import crypto from "crypto";
import { z } from "zod";

export type CompatibilityVerdict = "Strong Match" | "Good Fit" | "Stretch Role" | "Low Match";

export const CompatibilityRequestSchema = z.object({
  job: z.object({
    id: z.string().max(120).optional(),
    title: z.string().trim().min(1, "A valid job title is required.").max(300),
    company: z.string().max(200).nullable().optional(),
    location: z.string().max(200).nullable().optional(),
    salary: z.string().max(120).nullable().optional(),
    type: z.string().max(80).nullable().optional(),
    job_type: z.string().max(80).nullable().optional(),
    experience_level: z.string().max(80).nullable().optional(),
    description: z.string().max(12000).nullable().optional(),
    responsibilities: z.array(z.string().max(500)).max(25).optional(),
    qualifications: z.array(z.string().max(500)).max(25).optional(),
    skills: z.array(z.string().max(100)).max(40).optional(),
    tags: z.array(z.string().max(100)).max(40).optional(),
    applyLink: z.string().max(1000).nullable().optional(),
    job_url: z.string().max(1000).nullable().optional(),
    source_url: z.string().max(1000).nullable().optional(),
    isRemote: z.boolean().optional(),
  }),
  resumeId: z.string().trim().max(80).nullable().optional(),
  forceRefresh: z.boolean().optional().default(false),
});

export interface CompatibilitySubScores {
  skillsMatch: number;
  experienceMatch: number;
  roleAlignment: number;
  atsKeywordReadiness: number;
}

export interface JobCompatibilityAnalysis {
  overallScore: number;
  subScores: CompatibilitySubScores;
  verdict: CompatibilityVerdict;
  matchedSkills: string[];
  missingSkills: string[];
  strengths: string[];
  gapRecommendations: string[];
  summary: string;
}

export interface JobInput {
  id?: string;
  title: string;
  company?: string;
  location?: string;
  salary?: string | null;
  type?: string;
  job_type?: string;
  experience_level?: string | null;
  description?: string;
  responsibilities?: string[];
  qualifications?: string[];
  skills?: string[];
  tags?: string[];
  applyLink?: string;
  job_url?: string;
  source_url?: string | null;
  isRemote?: boolean;
}

export interface ExtractedResumeProfile {
  resumeId: string;
  resumeTitle: string;
  fullName: string;
  location: string;
  summary: string;
  skills: string[];
  roles: string[];
  experienceItems: {
    role: string;
    company: string;
    duration: string;
    highlights: string[];
  }[];
  education: string[];
  certifications: string[];
  projects: string[];
  estimatedYearsExperience: number;
  fullTextLower: string;
}

const KNOWN_SKILLS_DICTIONARY = [
  "React", "React Native", "Next.js", "TypeScript", "JavaScript", "Node.js", "Python",
  "Go", "Rust", "Java", "C#", ".NET", "Kotlin", "Swift", "SQL", "PostgreSQL", "MySQL",
  "MongoDB", "Redis", "GraphQL", "REST API", "AWS", "GCP", "Azure", "Docker", "Kubernetes",
  "Terraform", "CI/CD", "Git", "Tailwind", "CSS", "HTML", "Vue", "Angular", "Svelte",
  "Django", "FastAPI", "Flask", "Spring Boot", "Express", "Supabase", "Firebase",
  "Machine Learning", "AI", "LLM", "Data Analysis", "Tableau", "Power BI", "Excel",
  "Figma", "UI/UX", "Product Management", "Agile", "Scrum", "Jira", "Salesforce",
  "HubSpot", "SEO", "SEM", "Content Strategy", "Accounting", "Financial Modeling",
  "Customer Success", "B2B Sales", "Project Management", "System Design", "Microservices",
  "Cybersecurity", "DevOps", "Linux", "Testing", "Jest", "Cypress", "Playwright",
];

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "your", "have", "will", "are",
  "you", "our", "who", "role", "team", "work", "job", "looking", "seeking", "join",
  "about", "more", "than", "into", "over", "such", "also", "other", "including",
  "experience", "years", "strong", "ability", "skills", "using", "across", "within",
  "build", "building", "develop", "developing", "manage", "managing", "support",
  "remote", "hybrid", "onsite", "full", "time", "part", "contract", "company",
  "position", "opportunity", "apply", "click", "view", "complete",
]);

export function clampScore(val: unknown, fallback = 50): number {
  const num = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function verdictFromScore(score: number): CompatibilityVerdict {
  if (score >= 82) return "Strong Match";
  if (score >= 68) return "Good Fit";
  if (score >= 50) return "Stretch Role";
  return "Low Match";
}

export function normalizeVerdict(val: unknown, overallScore: number): CompatibilityVerdict {
  const allowed: CompatibilityVerdict[] = ["Strong Match", "Good Fit", "Stretch Role", "Low Match"];
  if (typeof val === "string") {
    const match = allowed.find((v) => v.toLowerCase() === val.trim().toLowerCase());
    if (match) return match;
  }
  return verdictFromScore(overallScore);
}

export function sanitizeStringArray(val: unknown, maxItems = 10): string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of val) {
    const text = typeof item === "string" ? item.trim() : "";
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * Deterministic job key stable across job search, saved_jobs, and job details.
 */
export function buildJobKey(job: Pick<JobInput, "id" | "applyLink" | "job_url" | "source_url" | "title" | "company" | "location">): string {
  const rawUrl = (job.applyLink || job.job_url || job.source_url || "").trim();
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const normalizedUrl = `${parsed.hostname.toLowerCase()}${parsed.pathname.replace(/\/+$/, "").toLowerCase()}`;
      return `url_${crypto.createHash("sha256").update(normalizedUrl).digest("hex").slice(0, 32)}`;
    } catch {
      const normalizedUrl = rawUrl.toLowerCase().replace(/\/+$/, "");
      return `url_${crypto.createHash("sha256").update(normalizedUrl).digest("hex").slice(0, 32)}`;
    }
  }

  const fallbackComposite = `${(job.title || "").trim().toLowerCase()}|${(job.company || "").trim().toLowerCase()}|${(job.location || "").trim().toLowerCase()}`;
  return `job_${crypto.createHash("sha256").update(fallbackComposite || job.id || "unknown").digest("hex").slice(0, 32)}`;
}

/**
 * Extracts a normalized, rich profile from any JobVanta resume DB row.
 */
export function extractResumeProfile(resumeRow: any): ExtractedResumeProfile {
  const content = resumeRow?.content || {};
  const personal = content.personalInfo || {};

  const rawSkills: unknown[] = Array.isArray(content.skills) ? content.skills : [];
  const skills = sanitizeStringArray(
    rawSkills.map((s) => {
      if (typeof s === "string") return s;
      if (s && typeof s === "object") {
        const obj = s as Record<string, unknown>;
        return String(obj.name || obj.skill || obj.label || "").trim();
      }
      return "";
    }),
    40
  );

  const rawExp: any[] = Array.isArray(content.experience) ? content.experience : [];
  const experienceItems = rawExp
    .map((exp) => {
      const role = String(exp?.role || exp?.title || exp?.position || "").trim();
      const company = String(exp?.company || exp?.organization || "").trim();
      const duration = String(
        exp?.dates ||
          exp?.duration ||
          [exp?.startDate, exp?.current ? "Present" : exp?.endDate].filter(Boolean).join(" - ")
      ).trim();
      const bullets: string[] = [];
      if (Array.isArray(exp?.bullets)) {
        bullets.push(...exp.bullets.map((b: unknown) => String(b || "").trim()).filter(Boolean));
      }
      if (typeof exp?.description === "string" && exp.description.trim()) {
        bullets.push(exp.description.trim());
      }
      return { role, company, duration, highlights: bullets.slice(0, 5) };
    })
    .filter((e) => e.role || e.company || e.highlights.length > 0);

  const roles = sanitizeStringArray(experienceItems.map((e) => e.role), 10);

  const rawEdu: any[] = Array.isArray(content.education) ? content.education : [];
  const education = sanitizeStringArray(
    rawEdu.map((ed) =>
      [ed?.degree, ed?.field, ed?.school || ed?.institution].filter(Boolean).join(" — ")
    ),
    6
  );

  const rawCerts: any[] = Array.isArray(content.certifications) ? content.certifications : [];
  const certifications = sanitizeStringArray(
    rawCerts.map((c) => (typeof c === "string" ? c : String(c?.name || c?.title || ""))),
    10
  );

  const rawProjects: any[] = Array.isArray(content.projects) ? content.projects : [];
  const projects = sanitizeStringArray(
    rawProjects.map((p) =>
      typeof p === "string"
        ? p
        : [p?.name || p?.title, p?.description].filter(Boolean).join(": ")
    ),
    8
  );

  // Estimate years of experience from dates or role count
  let estimatedYearsExperience = 0;
  const yearMatches = experienceItems
    .map((e) => e.duration)
    .join(" ")
    .match(/\b(19|20)\d{2}\b/g);
  if (yearMatches && yearMatches.length > 0) {
    const years = yearMatches.map(Number).filter((y) => y >= 1980 && y <= new Date().getFullYear() + 1);
    if (years.length > 0) {
      const earliest = Math.min(...years);
      const latest = experienceItems.some((e) => /present|current/i.test(e.duration))
        ? new Date().getFullYear()
        : Math.max(...years);
      estimatedYearsExperience = Math.max(1, Math.min(30, latest - earliest));
    }
  } else if (experienceItems.length > 0) {
    estimatedYearsExperience = Math.min(12, experienceItems.length * 2);
  }

  const summary = String(personal.summary || "").trim();
  const fullTextLower = [
    resumeRow?.title || "",
    summary,
    skills.join(" "),
    experienceItems.map((e) => `${e.role} ${e.company} ${e.highlights.join(" ")}`).join(" "),
    education.join(" "),
    certifications.join(" "),
    projects.join(" "),
  ]
    .join(" ")
    .toLowerCase();

  return {
    resumeId: String(resumeRow?.id || ""),
    resumeTitle: String(resumeRow?.title || "Primary Resume"),
    fullName: String(personal.fullName || "").trim(),
    location: String(personal.location || "").trim(),
    summary,
    skills,
    roles,
    experienceItems,
    education,
    certifications,
    projects,
    estimatedYearsExperience,
    fullTextLower,
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function containsTerm(haystackLower: string, term: string): boolean {
  const clean = term.trim().toLowerCase();
  if (!clean || !haystackLower) return false;
  // Use strict non-alphanumeric boundary checks so "Java" never matches "JavaScript"
  // and "SQL" never matches "NoSQL", while accurately matching "C++", "C#", ".NET", "Node.js".
  const startsAlnum = /^[a-z0-9]/.test(clean);
  const endsAlnum = /[a-z0-9]$/.test(clean);
  const escaped = escapeRegExp(clean);
  const prefix = startsAlnum ? "(?:^|[^a-z0-9])" : "(?:^|\\s|[,;/(\\[])";
  const suffix = endsAlnum ? "(?:[^a-z0-9]|$)" : "(?:$|\\s|[,;/)\\].])";
  try {
    return new RegExp(`${prefix}${escaped}${suffix}`, "i").test(haystackLower);
  } catch {
    return haystackLower.includes(clean);
  }
}

function tokenizeSignificantWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function extractJobSkills(job: JobInput): string[] {
  const combined = [
    job.title || "",
    job.description || "",
    ...(job.responsibilities || []),
    ...(job.qualifications || []),
  ]
    .join(" ")
    .toLowerCase();

  const found: string[] = [];
  const seed = [...(job.skills || []), ...(job.tags || [])];
  for (const s of seed) {
    if (typeof s === "string" && s.trim()) found.push(s.trim());
  }
  for (const dictSkill of KNOWN_SKILLS_DICTIONARY) {
    if (containsTerm(combined, dictSkill)) {
      found.push(dictSkill);
    }
  }
  return sanitizeStringArray(found, 14);
}

export function detectSeniorityLevel(text: string): number {
  const lower = (text || "").toLowerCase();
  // Check explicit junior/entry/intern/associate signals first so "Associate Product Manager" isn't scored as Level 3
  if (
    /\b(intern|internship|junior|jr\.?|entry[\s-]?level|new grad|graduate|associate)\b/.test(lower) ||
    /\b(?:engineer|developer|analyst|designer|scientist|level)\s+i\b/.test(lower)
  ) {
    return 0;
  }
  if (/\b(vp|vice president|director|head of|cto|cio|ceo|cfo|coo|chief\s+\w+\s+officer)\b/.test(lower)) {
    return 4;
  }
  if (/\b(principal|staff|architect|lead|engineering manager|product manager|manager)\b/.test(lower)) {
    return 3;
  }
  if (/\b(senior|sr\.?|iii)\b/.test(lower) || /\b(?:engineer|developer|level)\s+3\b/.test(lower)) {
    return 2;
  }
  return 1; // mid-level default
}

/**
 * Fast, realistic resume-vs-job compatibility score for batch job search results.
 */
export function computeLightweightCompatibilityScore(
  job: Pick<JobInput, "title" | "description" | "skills" | "tags" | "experience_level" | "responsibilities" | "qualifications">,
  resumeProfile: ExtractedResumeProfile | null,
  fallbackSkills: string[] = [],
  fallbackTargetRole = ""
): { score: number | null; tags: string[]; matchedSkills: string[]; missingSkills: string[] } {
  const jobCombined = [
    job.title || "",
    job.description || "",
    ...(job.responsibilities || []),
    ...(job.qualifications || []),
  ]
    .join(" ")
    .toLowerCase();

  const jobSkills = extractJobSkills(job);
  const candidateSkills = resumeProfile?.skills?.length ? resumeProfile.skills : fallbackSkills;
  const hasCandidateContext = Boolean(
    resumeProfile && (resumeProfile.skills.length > 0 || resumeProfile.roles.length > 0 || resumeProfile.summary.length > 10)
  ) || candidateSkills.length > 0;

  // Build tags list for display on job cards
  const cardTags = sanitizeStringArray(
    [
      ...candidateSkills.filter((s) => containsTerm(jobCombined, s)),
      ...jobSkills,
    ],
    6
  );

  if (!hasCandidateContext) {
    return {
      score: null,
      tags: cardTags,
      matchedSkills: [],
      missingSkills: jobSkills.slice(0, 6),
    };
  }

  const candidateTextLower = resumeProfile?.fullTextLower || candidateSkills.join(" ").toLowerCase();
  const candidateRoles = resumeProfile?.roles?.length ? resumeProfile.roles : (fallbackTargetRole ? [fallbackTargetRole] : []);

  // 1. Skills match (40% weight)
  const matchedSkills: string[] = [];
  const missingSkills: string[] = [];

  for (const s of candidateSkills) {
    if (containsTerm(jobCombined, s)) {
      matchedSkills.push(s);
    }
  }
  for (const js of jobSkills) {
    if (containsTerm(candidateTextLower, js)) {
      matchedSkills.push(js);
    } else {
      missingSkills.push(js);
    }
  }

  const cleanMatched = sanitizeStringArray(matchedSkills, 10);
  const cleanMissing = sanitizeStringArray(
    missingSkills.filter((ms) => !cleanMatched.some((m) => m.toLowerCase() === ms.toLowerCase())),
    10
  );

  let skillsRatio = 0.5;
  const totalSignalSkills = cleanMatched.length + cleanMissing.length;
  if (totalSignalSkills > 0) {
    skillsRatio = cleanMatched.length / totalSignalSkills;
  } else if (cleanMatched.length > 0) {
    skillsRatio = Math.min(1, 0.55 + cleanMatched.length * 0.12);
  }
  const skillsScore = Math.round(32 + skillsRatio * 66);

  // 2. Role & title alignment (30% weight)
  const jobTitleTokens = tokenizeSignificantWords(job.title || "");
  const roleTokens = new Set(
    [...candidateRoles, fallbackTargetRole]
      .filter(Boolean)
      .flatMap((r) => tokenizeSignificantWords(r))
  );
  let titleOverlap = 0;
  for (const tok of jobTitleTokens) {
    if (roleTokens.has(tok) || containsTerm(candidateTextLower, tok)) {
      titleOverlap++;
    }
  }
  const titleRatio = jobTitleTokens.length > 0 ? titleOverlap / jobTitleTokens.length : 0.4;
  const roleScore = Math.round(35 + titleRatio * 62);

  // 3. Experience seniority alignment (15% weight)
  const jobLevel = detectSeniorityLevel(`${job.title || ""} ${job.experience_level || ""}`);
  const candLevel = resumeProfile
    ? Math.max(
        detectSeniorityLevel(resumeProfile.roles.join(" ")),
        resumeProfile.estimatedYearsExperience >= 7 ? 3 : resumeProfile.estimatedYearsExperience >= 4 ? 2 : resumeProfile.estimatedYearsExperience >= 2 ? 1 : 0
      )
    : 1;
  const levelDiff = Math.abs(jobLevel - candLevel);
  const expScore = levelDiff === 0 ? 92 : levelDiff === 1 ? 76 : levelDiff === 2 ? 56 : 38;

  // 4. General keyword overlap between job text and resume (15% weight)
  const jobKeywords = Array.from(new Set(tokenizeSignificantWords(jobCombined))).slice(0, 40);
  let keywordHits = 0;
  for (const kw of jobKeywords) {
    if (candidateTextLower.includes(kw)) keywordHits++;
  }
  const kwRatio = jobKeywords.length > 0 ? Math.min(1, keywordHits / Math.min(jobKeywords.length, 18)) : 0.45;
  const keywordScore = Math.round(35 + kwRatio * 63);

  const weighted = Math.round(
    skillsScore * 0.40 +
    roleScore * 0.30 +
    expScore * 0.15 +
    keywordScore * 0.15
  );

  return {
    score: clampScore(weighted, 55),
    tags: cardTags,
    matchedSkills: cleanMatched,
    missingSkills: cleanMissing,
  };
}

/**
 * Structured fallback deep analysis if Gemini fails or times out.
 */
export function computeFallbackDeepAnalysis(
  job: JobInput,
  resumeProfile: ExtractedResumeProfile
): JobCompatibilityAnalysis {
  const light = computeLightweightCompatibilityScore(job, resumeProfile);
  const overallScore = clampScore(light.score ?? 62, 62);

  const jobTitleTokens = tokenizeSignificantWords(job.title || "");
  const roleMatches = jobTitleTokens.filter((t) => resumeProfile.fullTextLower.includes(t)).length;
  const roleAlignment = clampScore(
    jobTitleTokens.length > 0 ? 40 + (roleMatches / jobTitleTokens.length) * 56 : overallScore
  );

  const skillsMatch = clampScore(
    light.matchedSkills.length + light.missingSkills.length > 0
      ? 35 + (light.matchedSkills.length / (light.matchedSkills.length + light.missingSkills.length)) * 63
      : overallScore
  );

  const jobLevel = detectSeniorityLevel(`${job.title || ""} ${job.experience_level || ""}`);
  const candLevel = Math.max(
    detectSeniorityLevel(resumeProfile.roles.join(" ")),
    resumeProfile.estimatedYearsExperience >= 7 ? 3 : resumeProfile.estimatedYearsExperience >= 4 ? 2 : resumeProfile.estimatedYearsExperience >= 2 ? 1 : 0
  );
  const diff = Math.abs(jobLevel - candLevel);
  const experienceMatch = diff === 0 ? 88 : diff === 1 ? 74 : diff === 2 ? 55 : 40;
  const atsKeywordReadiness = clampScore(Math.round((skillsMatch + roleAlignment) / 2));

  const strengths: string[] = [];
  if (light.matchedSkills.length > 0) {
    strengths.push(`Direct skill overlap in ${light.matchedSkills.slice(0, 4).join(", ")}.`);
  }
  if (resumeProfile.roles[0]) {
    strengths.push(`Relevant background as ${resumeProfile.roles[0]} aligns with core responsibilities.`);
  }
  if (strengths.length === 0) {
    strengths.push("Your resume provides transferable experience that can be positioned for this role.");
  }

  const gapRecommendations: string[] = [];
  if (light.missingSkills.length > 0) {
    gapRecommendations.push(
      `Highlight hands-on exposure or projects involving ${light.missingSkills.slice(0, 3).join(", ")} if applicable.`
    );
  }
  gapRecommendations.push(
    `Mirror key phrases from the "${job.title}" job description in your summary and top 3 experience bullets.`
  );
  gapRecommendations.push(
    "Quantify outcomes (metrics, scale, speed, revenue) to strengthen ATS and recruiter screening."
  );

  const verdict = verdictFromScore(overallScore);
  const summary =
    light.matchedSkills.length > 0
      ? `Your resume shows a ${overallScore}% compatibility score (${verdict}) for ${job.title} at ${job.company || "this company"}, backed by matching skills in ${light.matchedSkills.slice(0, 3).join(", ")}. Tailoring your bullet points around the remaining role keywords will boost ATS readiness.`
      : `Your resume scores ${overallScore}% (${verdict}) for ${job.title}. Customizing your summary and skills section to directly address the job's core requirements will significantly improve your screening odds.`;

  return {
    overallScore,
    subScores: {
      skillsMatch,
      experienceMatch,
      roleAlignment,
      atsKeywordReadiness,
    },
    verdict,
    matchedSkills: light.matchedSkills,
    missingSkills: light.missingSkills,
    strengths,
    gapRecommendations,
    summary,
  };
}

/**
 * Safely parses, cross-verifies against the candidate's actual resume corpus,
 * and calibrates Gemini JSON output into a valid, honest JobCompatibilityAnalysis.
 */
export function normalizeGeminiCompatibilityOutput(
  rawText: string,
  fallback: JobCompatibilityAnalysis,
  resumeProfile?: ExtractedResumeProfile | null
): JobCompatibilityAnalysis {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  let parsed: any;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return fallback;
      }
    } else {
      return fallback;
    }
  }

  const sub = parsed?.subScores || parsed?.sub_scores || {};
  const skillsMatch = clampScore(sub.skillsMatch ?? sub.skills_score, fallback.subScores.skillsMatch);
  const experienceMatch = clampScore(sub.experienceMatch ?? sub.experience_score, fallback.subScores.experienceMatch);
  const roleAlignment = clampScore(sub.roleAlignment ?? sub.role_alignment_score, fallback.subScores.roleAlignment);
  const atsKeywordReadiness = clampScore(
    sub.atsKeywordReadiness ?? sub.ats_readiness_score,
    fallback.subScores.atsKeywordReadiness
  );

  const computedWeighted = Math.round(
    skillsMatch * 0.35 +
    experienceMatch * 0.25 +
    roleAlignment * 0.20 +
    atsKeywordReadiness * 0.20
  );

  // Calibrate overallScore so Gemini cannot return an overall score wildly contradicting its own sub-scores
  const rawOverall = clampScore(
    parsed?.overallScore ?? parsed?.overall_score ?? computedWeighted,
    computedWeighted
  );
  const overallScore = clampScore(
    Math.max(computedWeighted - 8, Math.min(computedWeighted + 8, rawOverall)),
    computedWeighted
  );

  // Derive verdict deterministically from the calibrated score so badge and score always agree
  const verdict = verdictFromScore(overallScore);

  let matchedSkills = sanitizeStringArray(parsed?.matchedSkills ?? parsed?.matched_skills, 12);
  let missingSkills = sanitizeStringArray(parsed?.missingSkills ?? parsed?.missing_skills, 10);

  // Cross-verify skills deterministically against the candidate's real resume text
  if (resumeProfile?.fullTextLower) {
    const corpus = resumeProfile.fullTextLower;

    // Remove false-positive "missing" skills that are actually present on the resume
    const rescuedToMatched: string[] = [];
    missingSkills = missingSkills.filter((skill) => {
      if (containsTerm(corpus, skill)) {
        rescuedToMatched.push(skill);
        return false;
      }
      return true;
    });

    // Filter out hallucinated "matched" skills that don't appear anywhere on the resume
    // (keep phrases with 3+ words if at least half their significant words appear in resume)
    matchedSkills = sanitizeStringArray(
      [
        ...matchedSkills.filter((skill) => {
          if (containsTerm(corpus, skill)) return true;
          const words = tokenizeSignificantWords(skill);
          if (words.length >= 2) {
            const hits = words.filter((w) => containsTerm(corpus, w)).length;
            return hits >= Math.ceil(words.length * 0.6);
          }
          return false;
        }),
        ...rescuedToMatched,
      ],
      12
    );

    // Ensure no overlap between matched and missing
    const matchedLower = new Set(matchedSkills.map((s) => s.toLowerCase()));
    missingSkills = missingSkills.filter((s) => !matchedLower.has(s.toLowerCase()));
  }

  const strengths = sanitizeStringArray(parsed?.strengths, 5);
  const gapRecommendations = sanitizeStringArray(
    parsed?.gapRecommendations ?? parsed?.recommendations,
    5
  );
  const summary =
    typeof parsed?.summary === "string" && parsed.summary.trim().length > 10
      ? parsed.summary.trim()
      : fallback.summary;

  return {
    overallScore,
    subScores: {
      skillsMatch,
      experienceMatch,
      roleAlignment,
      atsKeywordReadiness,
    },
    verdict,
    matchedSkills: matchedSkills.length > 0 ? matchedSkills : fallback.matchedSkills,
    missingSkills: missingSkills.length > 0 ? missingSkills : fallback.missingSkills,
    strengths: strengths.length > 0 ? strengths : fallback.strengths,
    gapRecommendations: gapRecommendations.length > 0 ? gapRecommendations : fallback.gapRecommendations,
    summary,
  };
}
