import { z } from "zod";
import type { ResumeData } from "@/store/useResumeStore";

export const COVER_LETTER_TONES = [
  "Professional & Confident",
  "Enthusiastic & Passionate",
  "Direct & Concise",
  "Executive & Strategic",
] as const;

export type CoverLetterTone = (typeof COVER_LETTER_TONES)[number];

export const COVER_LETTER_MODES = [
  "generate",
  "polish",
  "shorter",
  "stronger",
  "formal",
] as const;

export type CoverLetterMode = (typeof COVER_LETTER_MODES)[number];

export const MAX_CL_JD_CHARS = 8000;
export const MAX_CL_CONTENT_CHARS = 12000;

export const CoverLetterGenerateSchema = z.object({
  jobTitle: z.string().trim().max(160).optional(),
  targetJobTitle: z.string().trim().max(160).optional(),
  company: z.string().trim().max(160).optional(),
  companyName: z.string().trim().max(160).optional(),
  recipientName: z.string().trim().max(120).optional(),
  jobDescription: z
    .string()
    .trim()
    .max(
      MAX_CL_JD_CHARS,
      `Job description must be at most ${MAX_CL_JD_CHARS.toLocaleString()} characters.`
    )
    .optional(),
  tone: z.string().trim().max(80).optional().default("Professional & Confident"),
  mode: z.enum(COVER_LETTER_MODES).optional().default("generate"),
  existingContent: z
    .string()
    .trim()
    .max(
      MAX_CL_CONTENT_CHARS,
      `Existing cover letter must be at most ${MAX_CL_CONTENT_CHARS.toLocaleString()} characters.`
    )
    .optional(),
  resumeData: z.any().optional(),
});

export interface CoverLetterLetterhead {
  candidateName: string;
  email: string;
  phone: string;
  location: string;
  website: string;
  companyName: string;
  targetJobTitle: string;
  recipientName: string;
  dateLabel: string;
}

/**
 * Normalizes legacy or variant tone strings to clean canonical tone labels.
 */
export function normalizeCoverLetterTone(raw?: string | null): CoverLetterTone {
  const s = (raw || "").trim().toLowerCase();
  if (s.includes("enthusiastic") || s.includes("passionate") || s.includes("friendly")) {
    return "Enthusiastic & Passionate";
  }
  if (s.includes("concise") || s.includes("direct") || s.includes("short")) {
    return "Direct & Concise";
  }
  if (s.includes("executive") || s.includes("strategic") || s.includes("formal")) {
    return "Executive & Strategic";
  }
  return "Professional & Confident";
}

/**
 * Builds a rich, grounded candidate dossier from ResumeData (including quantified
 * bullets, projects, certifications, and skills) so AI writes specific, truthful letters.
 */
export function buildCoverLetterResumeContext(
  resumeData: Partial<ResumeData> | null | undefined
): string {
  if (!resumeData || typeof resumeData !== "object") {
    return "No resume profile attached — write a well-structured letter without inventing unstated employers, degrees, or metrics.";
  }

  const lines: string[] = [];
  const p = resumeData.personalInfo;
  if (p) {
    if (p.fullName?.trim()) lines.push(`Candidate Name: ${p.fullName.trim()}`);
    if (p.email?.trim()) lines.push(`Email: ${p.email.trim()}`);
    if (p.location?.trim()) lines.push(`Location: ${p.location.trim()}`);
    if (p.summary?.trim()) lines.push(`Professional Summary: ${p.summary.trim()}`);
  }

  const experience = Array.isArray(resumeData.experience) ? resumeData.experience : [];
  if (experience.length > 0) {
    const expBlocks = experience.slice(0, 5).map((exp) => {
      const header = `- ${exp.role || "Role"} at ${exp.company || "Company"}${exp.dates ? ` (${exp.dates})` : ""}`;
      const bullets = Array.isArray(exp.bullets)
        ? exp.bullets
            .map((b) => String(b || "").trim())
            .filter(Boolean)
            .slice(0, 4)
            .map((b) => `    * ${b}`)
        : [];
      return bullets.length > 0 ? `${header}\n${bullets.join("\n")}` : header;
    });
    lines.push(`Verified Experience & Achievements:\n${expBlocks.join("\n")}`);
  }

  const skills = Array.isArray(resumeData.skills)
    ? resumeData.skills.map((s) => String(s || "").trim()).filter(Boolean)
    : [];
  if (skills.length > 0) {
    lines.push(`Verified Skills: ${skills.slice(0, 25).join(", ")}`);
  }

  const projects = Array.isArray(resumeData.projects) ? resumeData.projects : [];
  if (projects.length > 0) {
    const projLines = projects.slice(0, 3).map((proj) => {
      const tech = Array.isArray(proj.technologies) && proj.technologies.length > 0
        ? ` [${proj.technologies.join(", ")}]`
        : "";
      return `- ${proj.name || "Project"}${tech}: ${proj.description || ""}`.trim();
    });
    lines.push(`Notable Projects:\n${projLines.join("\n")}`);
  }

  const education = Array.isArray(resumeData.education) ? resumeData.education : [];
  if (education.length > 0) {
    const eduLines = education
      .slice(0, 3)
      .map((edu) => `${edu.degree || ""} — ${edu.school || ""}${edu.year ? ` (${edu.year})` : ""}`.trim())
      .filter(Boolean);
    if (eduLines.length > 0) {
      lines.push(`Education: ${eduLines.join("; ")}`);
    }
  }

  const certs = Array.isArray(resumeData.certifications) ? resumeData.certifications : [];
  if (certs.length > 0) {
    const certLines = certs
      .slice(0, 4)
      .map((c) => `${c.name}${c.issuer ? ` (${c.issuer})` : ""}`)
      .filter(Boolean);
    if (certLines.length > 0) {
      lines.push(`Certifications: ${certLines.join(", ")}`);
    }
  }

  return lines.length > 0
    ? lines.join("\n\n")
    : "No resume profile attached — write a well-structured letter without inventing unstated employers, degrees, or metrics.";
}

/**
 * Strips accidental markdown fences, JSON wrappers, and stray leading/trailing quotes from AI output.
 */
export function cleanGeneratedCoverLetter(raw: string): string {
  let text = (raw || "").trim();
  if (!text) return "";

  if (text.startsWith("```")) {
    text = text.replace(/^```(?:json|markdown|text)?\s*/i, "").replace(/\s*```$/, "").trim();
  }

  if (text.startsWith("{") && text.endsWith("}")) {
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed.content === "string") text = parsed.content.trim();
      else if (typeof parsed.text === "string") text = parsed.text.trim();
      else if (typeof parsed.letter === "string") text = parsed.letter.trim();
    } catch {
      // Keep text as-is
    }
  }

  return text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Computes word count, paragraph count, and estimated recruiter reading time.
 */
export function computeCoverLetterStats(text: string): {
  wordCount: number;
  charCount: number;
  paragraphCount: number;
  readingSeconds: number;
} {
  const trimmed = (text || "").trim();
  if (!trimmed) {
    return { wordCount: 0, charCount: 0, paragraphCount: 0, readingSeconds: 0 };
  }
  const words = trimmed.split(/\s+/).filter(Boolean);
  const paragraphs = trimmed.split(/\n\s*\n/).filter((p) => p.trim().length > 0);
  const readingSeconds = Math.max(10, Math.round((words.length / 220) * 60));
  return {
    wordCount: words.length,
    charCount: trimmed.length,
    paragraphCount: paragraphs.length,
    readingSeconds,
  };
}

/**
 * Splits a cover letter body into clean display paragraphs.
 */
export function splitCoverLetterParagraphs(text: string): string[] {
  return (text || "")
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Extracts clean letterhead metadata from a linked resume and/or user profile.
 */
export function buildCoverLetterLetterhead(params: {
  resumeContent?: Partial<ResumeData> | null;
  profile?: { full_name?: string | null; email?: string | null; phone_number?: string | null } | null;
  companyName?: string | null;
  targetJobTitle?: string | null;
  recipientName?: string | null;
  date?: Date;
}): CoverLetterLetterhead {
  const p = params.resumeContent?.personalInfo;
  const dateObj = params.date || new Date();
  const dateLabel = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(dateObj);

  return {
    candidateName: (p?.fullName || params.profile?.full_name || "").trim(),
    email: (p?.email || params.profile?.email || "").trim(),
    phone: (p?.phone || params.profile?.phone_number || "").trim(),
    location: (p?.location || "").trim(),
    website: (p?.website || "").trim(),
    companyName: (params.companyName || "").trim(),
    targetJobTitle: (params.targetJobTitle || "").trim(),
    recipientName: (params.recipientName || "").trim(),
    dateLabel,
  };
}
