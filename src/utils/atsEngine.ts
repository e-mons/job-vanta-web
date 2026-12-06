import type { ResumeData } from "@/store/useResumeStore";
import { computeResumeReadiness, deduplicateStrings } from "@/utils/resumeHelpers";

export interface AtsScoreBreakdown {
  keywordScore: number;
  impactScore: number;
  completenessScore: number;
  clarityScore: number;
}

export interface AtsAnalysisReport {
  score: number;
  feedback: string;
  keywordsMatched: string[];
  keywordsMissing: string[];
  improvements: string[];
  breakdown: AtsScoreBreakdown;
  targetJobTitle: string;
  scannedAt: string;
}

export interface OptimizationDiff {
  summaryUpdated: boolean;
  bulletsImproved: number;
  skillsAdded: number;
  preservedFacts: boolean;
  summaryLines: string[];
}

const STRONG_ACTION_VERBS = new Set([
  "accelerated",
  "architected",
  "automated",
  "built",
  "collaborated",
  "created",
  "delivered",
  "designed",
  "developed",
  "directed",
  "drove",
  "engineered",
  "established",
  "expanded",
  "generated",
  "grew",
  "implemented",
  "improved",
  "increased",
  "launched",
  "led",
  "managed",
  "mentored",
  "migrated",
  "optimized",
  "orchestrated",
  "owned",
  "pioneered",
  "reduced",
  "redesigned",
  "refactored",
  "resolved",
  "scaled",
  "shipped",
  "spearheaded",
  "streamlined",
  "transformed",
]);

function clampScore(val: number): number {
  return Math.max(0, Math.min(100, Math.round(val)));
}

/**
 * Flattens all textual fields of a resume into a single normalized lowercase corpus.
 */
export function flattenResumeText(
  resumeData: Partial<ResumeData> | null | undefined
): string {
  if (!resumeData) return "";
  const parts: string[] = [];

  const p = resumeData.personalInfo;
  if (p) {
    parts.push(p.fullName || "", p.summary || "", p.location || "", p.website || "");
  }

  for (const exp of resumeData.experience || []) {
    parts.push(exp.role || "", exp.company || "", exp.dates || "");
    if (Array.isArray(exp.bullets)) parts.push(...exp.bullets);
  }

  for (const edu of resumeData.education || []) {
    parts.push(edu.degree || "", edu.school || "", edu.year || "");
  }

  if (Array.isArray(resumeData.skills)) {
    parts.push(...resumeData.skills);
  }

  for (const proj of resumeData.projects || []) {
    parts.push(proj.name || "", proj.description || "");
    if (Array.isArray(proj.technologies)) parts.push(...proj.technologies);
  }

  for (const cert of resumeData.certifications || []) {
    parts.push(cert.name || "", cert.issuer || "");
  }

  return parts.join(" ").toLowerCase();
}

/**
 * Checks whether a keyword/skill appears genuinely in the resume corpus.
 * Handles punctuation-heavy skills like C++, C#, Node.js, CI/CD accurately.
 */
export function keywordPresentInCorpus(keyword: string, corpus: string): boolean {
  const kw = keyword.trim().toLowerCase();
  if (!kw || !corpus) return false;

  const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const startsWord = /^[a-z0-9]/.test(kw);
  const endsWord = /[a-z0-9]$/.test(kw);
  const pattern = `${startsWord ? "\\b" : ""}${escaped}${endsWord ? "\\b" : ""}`;

  try {
    return new RegExp(pattern, "i").test(corpus);
  } catch {
    return corpus.includes(kw);
  }
}

/**
 * Removes false-positive "missing" keywords that are already present in the resume.
 */
export function filterTrueMissingKeywords(
  candidates: string[],
  resumeData: Partial<ResumeData> | null | undefined
): string[] {
  const corpus = flattenResumeText(resumeData);
  const deduped = deduplicateStrings(candidates);
  return deduped.filter((kw) => !keywordPresentInCorpus(kw, corpus));
}

/**
 * Keeps only matched keywords that genuinely appear in the resume corpus.
 */
export function verifyMatchedKeywords(
  candidates: string[],
  resumeData: Partial<ResumeData> | null | undefined
): string[] {
  const corpus = flattenResumeText(resumeData);
  const deduped = deduplicateStrings(candidates);
  return deduped.filter((kw) => keywordPresentInCorpus(kw, corpus));
}

/**
 * Computes a transparent, deterministic 4-pillar ATS breakdown and calibrated
 * hybrid score blending deterministic resume signals (55%) with AI semantic fit (45%).
 */
export function computeAtsBreakdown(
  resumeData: Partial<ResumeData> | null | undefined,
  matchedKeywordsCount: number,
  missingKeywordsCount: number,
  aiSemanticScore?: number
): { score: number; breakdown: AtsScoreBreakdown } {
  const completenessScore = computeResumeReadiness(resumeData).score;

  // 1. Keyword Match Score
  const totalKeywords = matchedKeywordsCount + missingKeywordsCount;
  const skillsCount = (resumeData?.skills || []).filter((s) => String(s || "").trim()).length;
  const keywordScore =
    totalKeywords > 0
      ? clampScore((matchedKeywordsCount / totalKeywords) * 100)
      : clampScore(Math.min(100, skillsCount * 12));

  // 2. Impact & Action Verbs Score
  const allBullets = (resumeData?.experience || []).flatMap((e) =>
    Array.isArray(e.bullets) ? e.bullets.filter((b) => String(b || "").trim().length >= 8) : []
  );
  let impactScore = 25;
  if (allBullets.length > 0) {
    const verbHits = allBullets.filter((b) => {
      const firstWord = b.trim().toLowerCase().replace(/[^a-z]/g, " ").split(/\s+/)[0];
      return STRONG_ACTION_VERBS.has(firstWord);
    }).length;
    const metricHits = allBullets.filter((b) =>
      /(?:\d+%|\$\d+|\d+\+|\d+[kmb]\b|\b\d{2,}\b)/i.test(b)
    ).length;

    const verbRatio = verbHits / allBullets.length;
    const metricRatio = Math.min(1, metricHits / Math.max(2, allBullets.length * 0.5));
    const volumeBonus = Math.min(20, allBullets.length * 4);
    impactScore = clampScore(20 + verbRatio * 35 + metricRatio * 25 + volumeBonus);
  }

  // 3. Clarity & ATS Formatting Score
  const summaryLen = (resumeData?.personalInfo?.summary || "").trim().length;
  let clarityScore = 40;
  if (summaryLen >= 60 && summaryLen <= 600) clarityScore += 25;
  else if (summaryLen >= 25) clarityScore += 12;

  if (skillsCount >= 5 && skillsCount <= 25) clarityScore += 20;
  else if (skillsCount >= 3) clarityScore += 10;

  const avgBulletLen =
    allBullets.length > 0
      ? allBullets.reduce((sum, b) => sum + b.trim().length, 0) / allBullets.length
      : 0;
  if (avgBulletLen >= 35 && avgBulletLen <= 200) clarityScore += 15;
  else if (allBullets.length > 0) clarityScore += 8;

  clarityScore = clampScore(clarityScore);

  const deterministicScore = clampScore(
    keywordScore * 0.4 +
      impactScore * 0.25 +
      completenessScore * 0.2 +
      clarityScore * 0.15
  );

  const score =
    typeof aiSemanticScore === "number" && !Number.isNaN(aiSemanticScore)
      ? clampScore(deterministicScore * 0.55 + clampScore(aiSemanticScore) * 0.45)
      : deterministicScore;

  return {
    score,
    breakdown: {
      keywordScore,
      impactScore,
      completenessScore,
      clarityScore,
    },
  };
}

/**
 * Safely merges AI-optimized prose back onto the candidate's original ResumeData,
 * strictly preserving all IDs, contact details, photo, companies, schools, and dates.
 */
export function mergeOptimizedResumeSafely(
  original: ResumeData,
  optimized: any
): ResumeData {
  const safeOpt = optimized && typeof optimized === "object" ? optimized : {};

  const experience = (original.experience || []).map((origExp, idx) => {
    const optExp = Array.isArray(safeOpt.experience)
      ? safeOpt.experience.find((e: any) => e?.id && e.id === origExp.id) ||
        safeOpt.experience[idx]
      : null;

    const improvedBullets =
      optExp && Array.isArray(optExp.bullets) && optExp.bullets.length > 0
        ? optExp.bullets
            .map((b: any) => String(b || "").trim())
            .filter((b: string) => b.length > 0)
        : origExp.bullets;

    return {
      ...origExp,
      // Strictly preserve factual company, role, dates, and ID
      id: origExp.id,
      company: origExp.company,
      role: origExp.role,
      dates: origExp.dates,
      bullets: improvedBullets,
    };
  });

  const projects = (original.projects || []).map((origProj, idx) => {
    const optProj = Array.isArray(safeOpt.projects)
      ? safeOpt.projects.find((p: any) => p?.id && p.id === origProj.id) ||
        safeOpt.projects[idx]
      : null;

    return {
      ...origProj,
      id: origProj.id,
      name: origProj.name,
      link: origProj.link,
      description:
        typeof optProj?.description === "string" && optProj.description.trim()
          ? optProj.description.trim()
          : origProj.description,
      technologies: origProj.technologies,
    };
  });

  const summary =
    typeof safeOpt.personalInfo?.summary === "string" &&
    safeOpt.personalInfo.summary.trim().length > 0
      ? safeOpt.personalInfo.summary.trim()
      : original.personalInfo.summary;

  return {
    ...original,
    personalInfo: {
      ...original.personalInfo,
      summary,
    },
    experience,
    projects,
    // Keep original factual skills intact (no fabricated skills injected silently)
    skills: deduplicateStrings(original.skills || []),
  };
}

/**
 * Computes a clear, honest diff summarizing what 1-Tap AI Optimization changed.
 */
export function computeOptimizationDiff(
  before: ResumeData,
  after: ResumeData
): OptimizationDiff {
  const summaryUpdated =
    (before.personalInfo?.summary || "").trim() !==
    (after.personalInfo?.summary || "").trim();

  let bulletsImproved = 0;
  for (let i = 0; i < (before.experience || []).length; i++) {
    const prevBullets = before.experience[i]?.bullets || [];
    const nextBullets = after.experience[i]?.bullets || [];
    const maxLen = Math.max(prevBullets.length, nextBullets.length);
    for (let j = 0; j < maxLen; j++) {
      if ((prevBullets[j] || "").trim() !== (nextBullets[j] || "").trim()) {
        bulletsImproved++;
      }
    }
  }

  const prevSkillSet = new Set((before.skills || []).map((s) => s.toLowerCase().trim()));
  const skillsAdded = (after.skills || []).filter(
    (s) => !prevSkillSet.has(s.toLowerCase().trim())
  ).length;

  const preservedFacts =
    (before.experience || []).every(
      (exp, i) =>
        exp.company === after.experience[i]?.company &&
        exp.dates === after.experience[i]?.dates
    ) &&
    (before.education || []).every(
      (edu, i) =>
        edu.school === after.education[i]?.school &&
        edu.degree === after.education[i]?.degree
    );

  const summaryLines: string[] = [];
  if (summaryUpdated) summaryLines.push("Sharpened professional summary for target role");
  if (bulletsImproved > 0) {
    summaryLines.push(
      `Strengthened ${bulletsImproved} experience bullet${bulletsImproved === 1 ? "" : "s"} with stronger action verbs`
    );
  }
  if (skillsAdded > 0) {
    summaryLines.push(`Added ${skillsAdded} skill${skillsAdded === 1 ? "" : "s"}`);
  }
  if (summaryLines.length === 0) {
    summaryLines.push("Reviewed wording — your resume bullets were already well-structured.");
  }

  return {
    summaryUpdated,
    bulletsImproved,
    skillsAdded,
    preservedFacts,
    summaryLines,
  };
}
