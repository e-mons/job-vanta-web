import type { ResumeData } from "@/store/useResumeStore";

export const MAX_RESUME_UPLOAD_BYTES = 10 * 1024 * 1024; // 10MB
export const MIN_PASTED_RESUME_CHARS = 80;
export const MAX_PASTED_RESUME_CHARS = 40_000;

export type DetectedResumeFormat =
  | { format: "pdf"; mimeType: "application/pdf" }
  | {
      format: "docx";
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    }
  | { format: "txt"; mimeType: "text/plain" }
  | { format: "legacy_doc"; error: string }
  | { format: "unsupported"; error: string };

/**
 * Classifies an uploaded resume buffer using magic bytes first (never blindly
 * trusting client MIME strings) so unsupported binaries and legacy Word `.doc`
 * files are rejected cleanly with actionable guidance.
 */
export function detectResumeFileFormat(
  buffer: Buffer,
  fileName: string,
  mimeType?: string
): DetectedResumeFormat {
  const lowerName = (fileName || "").toLowerCase().trim();
  const lowerMime = (mimeType || "").toLowerCase().trim();

  if (!buffer || buffer.length === 0) {
    return {
      format: "unsupported",
      error: "The selected file is empty.",
    };
  }

  // 1. PDF magic bytes: %PDF
  const isPdfMagic =
    buffer.length >= 4 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46;

  if (isPdfMagic) {
    return { format: "pdf", mimeType: "application/pdf" };
  }

  // 2. Legacy binary Word .doc (OLE2 Compound Document: D0 CF 11 E0 A1 B1 1A E1)
  const isOle2Magic =
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;

  if (isOle2Magic || (lowerName.endsWith(".doc") && !lowerName.endsWith(".docx"))) {
    return {
      format: "legacy_doc",
      error:
        "Legacy Word (.doc) files are not supported. Please open your file in Word or Google Docs and save/export it as .docx or .pdf, or use 'Paste Resume Text'.",
    };
  }

  // 3. ZIP / OOXML magic bytes: PK\x03\x04
  const isZipMagic =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;

  if (isZipMagic) {
    const isDocxHint =
      lowerName.endsWith(".docx") ||
      lowerMime.includes("wordprocessingml") ||
      buffer.includes(Buffer.from("word/"));

    if (isDocxHint) {
      return {
        format: "docx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      };
    }

    return {
      format: "unsupported",
      error:
        "This archive does not appear to be a valid Word (.docx) resume. Please upload a PDF, DOCX, or TXT file.",
    };
  }

  // 4. Reject known non-resume binaries (images, executables, etc.)
  const isPng =
    buffer.length >= 4 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  const isJpeg =
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;
  const isGif =
    buffer.length >= 4 &&
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38;
  const isExeOrElf =
    buffer.length >= 4 &&
    ((buffer[0] === 0x4d && buffer[1] === 0x5a) ||
      (buffer[0] === 0x7f &&
        buffer[1] === 0x45 &&
        buffer[2] === 0x4c &&
        buffer[3] === 0x46));

  if (isPng || isJpeg || isGif || isExeOrElf) {
    return {
      format: "unsupported",
      error:
        "Image and binary files cannot be imported directly. Please upload a PDF, DOCX, or TXT resume, or paste your resume text.",
    };
  }

  // 5. Plain text check (must not contain NUL bytes and must be mostly printable UTF-8)
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  const hasNullByte = sample.includes(0x00);
  if (!hasNullByte && (lowerName.endsWith(".txt") || lowerMime === "text/plain")) {
    const textSample = sample.toString("utf-8").trim();
    if (textSample.length > 0) {
      return { format: "txt", mimeType: "text/plain" };
    }
  }

  return {
    format: "unsupported",
    error:
      "Unsupported file format. Please upload a valid PDF, DOCX, or plain text (.txt) resume.",
  };
}

export interface ResumeReadinessResult {
  score: number;
  label: "Needs Info" | "Good Start" | "Strong" | "ATS Ready";
  completedChecks: string[];
  missingChecks: string[];
}

/**
 * Deterministic 0-100 completeness / ATS readiness score for Resume cards.
 */
export function computeResumeReadiness(
  content: Partial<ResumeData> | null | undefined
): ResumeReadinessResult {
  const completedChecks: string[] = [];
  const missingChecks: string[] = [];
  let score = 0;

  const personal = content?.personalInfo;
  const experience = Array.isArray(content?.experience) ? content.experience : [];
  const education = Array.isArray(content?.education) ? content.education : [];
  const skills = Array.isArray(content?.skills) ? content.skills : [];

  if (personal?.fullName?.trim() && personal?.email?.trim()) {
    score += 20;
    completedChecks.push("Name & email");
  } else {
    missingChecks.push("Name & email");
  }

  if (personal?.phone?.trim() || personal?.location?.trim()) {
    score += 10;
    completedChecks.push("Phone or location");
  } else {
    missingChecks.push("Phone or location");
  }

  if ((personal?.summary?.trim().length || 0) >= 40) {
    score += 15;
    completedChecks.push("Professional summary");
  } else {
    missingChecks.push("Professional summary");
  }

  const validRoles = experience.filter(
    (e) => e?.role?.trim() || e?.company?.trim()
  );
  if (validRoles.length >= 1) {
    score += 20;
    completedChecks.push("Work experience");
  } else {
    missingChecks.push("Work experience");
  }

  const totalBullets = validRoles.reduce(
    (sum, e) =>
      sum +
      (Array.isArray(e.bullets)
        ? e.bullets.filter((b) => String(b || "").trim().length >= 10).length
        : 0),
    0
  );
  if (totalBullets >= 2) {
    score += 15;
    completedChecks.push("Impact bullets");
  } else {
    missingChecks.push("Experience bullet points");
  }

  const validEdu = education.filter(
    (e) => e?.school?.trim() || e?.degree?.trim()
  );
  if (validEdu.length >= 1) {
    score += 10;
    completedChecks.push("Education");
  } else {
    missingChecks.push("Education");
  }

  const validSkills = skills.filter((s) => String(s || "").trim().length > 0);
  if (validSkills.length >= 5) {
    score += 10;
    completedChecks.push("Core skills (5+)");
  } else {
    missingChecks.push("At least 5 skills");
  }

  let label: ResumeReadinessResult["label"] = "Needs Info";
  if (score >= 85) label = "ATS Ready";
  else if (score >= 65) label = "Strong";
  else if (score >= 40) label = "Good Start";

  return { score, label, completedChecks, missingChecks };
}

export interface ResumeImportReport {
  experienceCount: number;
  educationCount: number;
  skillsCount: number;
  projectsCount: number;
  certificationsCount: number;
  sectionsDetected: string[];
  warnings: string[];
  fallbackUsed: boolean;
}

export function buildImportReport(
  data: ResumeData,
  fallbackUsed: boolean
): ResumeImportReport {
  const experienceCount = data.experience.length;
  const educationCount = data.education.length;
  const skillsCount = data.skills.length;
  const projectsCount = data.projects.length;
  const certificationsCount = data.certifications.length;

  const sectionsDetected: string[] = [];
  if (data.personalInfo.fullName || data.personalInfo.email) {
    sectionsDetected.push("Contact Info");
  }
  if (data.personalInfo.summary) sectionsDetected.push("Summary");
  if (experienceCount > 0) sectionsDetected.push(`Experience (${experienceCount})`);
  if (educationCount > 0) sectionsDetected.push(`Education (${educationCount})`);
  if (skillsCount > 0) sectionsDetected.push(`Skills (${skillsCount})`);
  if (projectsCount > 0) sectionsDetected.push(`Projects (${projectsCount})`);
  if (certificationsCount > 0) {
    sectionsDetected.push(`Certifications (${certificationsCount})`);
  }

  const warnings: string[] = [];
  if (fallbackUsed) {
    warnings.push(
      "AI structuring was temporarily unavailable, so we imported your raw text into the Summary section. Please review and organize your Experience, Education, and Skills."
    );
  } else {
    if (!data.personalInfo.email) {
      warnings.push("Email address was not detected — please add it in Personal Info.");
    }
    if (experienceCount === 0) {
      warnings.push("No work experience entries were detected — review or add roles in the editor.");
    }
    if (skillsCount === 0) {
      warnings.push("No skills were detected — add key skills to boost your ATS score.");
    }
  }

  return {
    experienceCount,
    educationCount,
    skillsCount,
    projectsCount,
    certificationsCount,
    sectionsDetected,
    warnings,
    fallbackUsed,
  };
}

export interface ParsedQuotaError {
  isQuotaError: boolean;
  tier: "free" | "pro";
  limit: number;
  targetTier: "pro" | "unlimited";
  userMessage: string;
}

/**
 * Parses database trigger (`RESUME_QUOTA_EXCEEDED:<tier>:<limit>`) and client
 * quota error codes into structured upgrade modal parameters.
 */
export function parseResumeQuotaError(
  message: string | null | undefined
): ParsedQuotaError {
  const msg = String(message || "");

  const triggerMatch = msg.match(/RESUME_QUOTA_EXCEEDED:(free|pro):(\d+)/i);
  if (triggerMatch) {
    const tier = triggerMatch[1].toLowerCase() as "free" | "pro";
    const limit = Number(triggerMatch[2]) || (tier === "free" ? 1 : 5);
    const targetTier = tier === "free" ? "pro" : "unlimited";
    return {
      isQuotaError: true,
      tier,
      limit,
      targetTier,
      userMessage:
        tier === "free"
          ? `The Starter plan includes ${limit} resume. Upgrade to Job Hunter Pro to create up to 5 resumes, unlock 15 daily AI applies, and prepare for interviews.`
          : `You have reached your Pro plan limit of ${limit} resumes. Upgrade to Career Accelerator for unlimited resumes and 50 daily AI applies.`,
    };
  }

  if (msg === "PLAN_LIMIT_REACHED_PRO") {
    return {
      isQuotaError: true,
      tier: "free",
      limit: 1,
      targetTier: "pro",
      userMessage:
        "The Starter plan includes 1 resume. Upgrade to Job Hunter Pro to create up to 5 resumes, unlock 15 daily AI applies, and prepare for interviews.",
    };
  }

  if (msg === "PLAN_LIMIT_REACHED_UNLIMITED") {
    return {
      isQuotaError: true,
      tier: "pro",
      limit: 5,
      targetTier: "unlimited",
      userMessage:
        "You have reached your Pro plan limit of 5 resumes. Upgrade to Career Accelerator for unlimited resumes and 50 daily AI applies.",
    };
  }

  return {
    isQuotaError: false,
    tier: "free",
    limit: 1,
    targetTier: "pro",
    userMessage: msg,
  };
}

/**
 * Deduplicates skills case-insensitively while preserving original casing.
 */
export function deduplicateStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    const cleaned = String(raw || "").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(cleaned);
    }
  }
  return result;
}
