import type { Job } from "@/store/useJobStore";
import type { UserResume } from "@/store/useResumeStore";

export type SavedJobBucket = "saved" | "in_progress" | "applied";

export interface JobSharePayload {
  title: string;
  text: string;
  url: string;
}

export interface JobEmailPayload {
  recipient: string;
  isVerifiedRecipient: boolean;
  subject: string;
  body: string;
  mailtoUrl: string;
}

/**
 * Generates clean share metadata for native Web Share / Clipboard / React Native Share.
 */
export function buildJobSharePayload(
  job: Pick<Job, "id" | "title" | "company" | "location" | "applyLink" | "job_url">,
  origin = "https://www.jobvanta.ai"
): JobSharePayload {
  const safeTitle = (job.title || "Job Opportunity").trim();
  const safeCompany = (job.company || "Hiring Company").trim();
  const externalUrl = (job.applyLink || job.job_url || "").trim();
  const url =
    externalUrl && /^https?:\/\//i.test(externalUrl)
      ? externalUrl
      : `${origin.replace(/\/+$/, "")}/jobs/${encodeURIComponent(job.id)}`;

  const locationPart = job.location ? ` (${job.location})` : "";
  return {
    title: `${safeTitle} at ${safeCompany}`,
    text: `Check out this ${safeTitle} opportunity at ${safeCompany}${locationPart}: ${url}`,
    url,
  };
}

/**
 * Generates a grounded, placeholder-free email application draft and RFC-compliant mailto: link.
 */
export function buildJobApplicationEmail(
  job: Pick<Job, "title" | "company" | "contactEmail" | "applyLink" | "job_url">,
  resume?: Pick<UserResume, "title" | "content"> | null
): JobEmailPayload {
  const safeTitle = (job.title || "Open Position").trim();
  const safeCompany = (job.company || "your team").trim();

  const verifiedEmail = (job.contactEmail || "").trim();
  const isVerifiedRecipient = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifiedEmail);

  const domainSlug = safeCompany
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 40) || "company";
  const recipient = isVerifiedRecipient ? verifiedEmail : `careers@${domainSlug}.com`;

  const p = resume?.content?.personalInfo;
  const fullName = (p?.fullName || "").trim();
  const email = (p?.email || "").trim();
  const phone = (p?.phone || "").trim();
  const latestRole = resume?.content?.experience?.[0]?.role?.trim() || "";
  const skills = Array.isArray(resume?.content?.skills)
    ? resume.content.skills.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 5)
    : [];

  const subject = fullName
    ? `Application for ${safeTitle} — ${fullName}`
    : `Application for ${safeTitle}`;

  const introLine = latestRole
    ? `I am writing to apply for the ${safeTitle} role at ${safeCompany}. Most recently as a ${latestRole}, I have built hands-on strengths in ${skills.length > 0 ? skills.join(", ") : "delivering high-impact work"} that align closely with your team's goals.`
    : `I am writing to apply for the ${safeTitle} role at ${safeCompany}.${skills.length > 0 ? ` My core background includes ${skills.join(", ")}.` : ""}`;

  const contactFooter = [fullName, email, phone].filter(Boolean).join("\n");

  const body = [
    `Dear ${safeCompany} Hiring Team,`,
    "",
    introLine,
    "",
    "I have attached my resume for your review and would welcome the opportunity to discuss how I can contribute to your team.",
    "",
    "Best regards,",
    contactFooter || "Candidate",
  ].join("\n");

  const mailtoUrl = `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(
    subject
  )}&body=${encodeURIComponent(body)}`;

  return {
    recipient,
    isVerifiedRecipient,
    subject,
    body,
    mailtoUrl,
  };
}

/**
 * Single canonical status bucket mapper for Saved Jobs pipeline tabs and counts,
 * preventing badge-count vs filtered-list drift.
 */
export function normalizeSavedJobStatusBucket(rawStatus?: string | null): SavedJobBucket {
  const s = (rawStatus || "not_applied").trim().toLowerCase();
  if (s === "applied" || s === "submitted" || s === "offered" || s === "rejected") {
    return "applied";
  }
  if (
    s === "queued" ||
    s === "detecting_fields" ||
    s === "checking" ||
    s === "needs_info" ||
    s === "missing_info" ||
    s === "submitting" ||
    s === "applying" ||
    s === "action_required" ||
    s === "interviewing"
  ) {
    return "in_progress";
  }
  return "saved";
}
