import { z } from "zod";
import {
  PlatformType,
  PlatformAutomationCapability,
  detectPlatform,
  getPlatformAutomationCapability,
} from "./types";

export { detectPlatform, getPlatformAutomationCapability };
export type { PlatformType, PlatformAutomationCapability };

export const IN_FLIGHT_APPLICATION_STATUSES = [
  "checking",
  "needs_info",
  "queued",
  "applying",
] as const;

export const MAX_CONCURRENT_INFLIGHT_PER_USER = 3;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const ApplyJobMetadataSchema = z
  .object({
    title: z.string().trim().max(240).optional(),
    company: z.string().trim().max(200).optional(),
    location: z.string().trim().max(200).optional().nullable(),
    type: z.string().trim().max(80).optional().nullable(),
    salary: z.string().trim().max(120).optional().nullable(),
    applyLink: z.string().trim().max(2048).optional(),
    job_url: z.string().trim().max(2048).optional(),
    platform: z.string().trim().max(60).optional(),
  })
  .passthrough();

export const ApplyJobRequestSchema = z.object({
  jobId: z.string().trim().max(120).nullable().optional(),
  resumeId: z
    .string()
    .trim()
    .refine((v) => !v || UUID_REGEX.test(v), "Invalid resumeId format.")
    .nullable()
    .optional(),
  applicationType: z.enum(["manual", "automated"]).default("manual"),
  jobMetadata: ApplyJobMetadataSchema.optional().default({}),
});

export const MissingFieldsRequestSchema = z.object({
  applicationId: z
    .string()
    .trim()
    .refine((v) => UUID_REGEX.test(v), "Invalid applicationId format."),
  missingFieldValues: z
    .record(z.string().trim().min(1).max(120), z.union([z.string(), z.number(), z.boolean()]))
    .refine(
      (obj) => Object.keys(obj).length <= 40,
      "Too many fields submitted in one request."
    ),
  updateResume: z.boolean().optional().default(true),
});

const PRIVATE_IPV4_PATTERNS = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
];

/**
 * Validates that a job application URL is a safe public HTTP(S) URL.
 * Blocks SSRF targets (localhost, loopback, RFC1918, cloud metadata IPs) and non-HTTP schemes.
 */
export function validateSafeExternalJobUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string;
  error?: string;
} {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) {
    return { valid: false, normalizedUrl: "", error: "No job application URL provided." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalizedUrl: "", error: "Invalid job application URL format." };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      valid: false,
      normalizedUrl: "",
      error: "Only HTTP and HTTPS job application URLs are allowed.",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalizedUrl: "",
      error: "Job URLs containing embedded credentials are not allowed.",
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "::1" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    !host.includes(".")
  ) {
    return {
      valid: false,
      normalizedUrl: "",
      error: "Private or local network URLs are not permitted.",
    };
  }

  if (PRIVATE_IPV4_PATTERNS.some((rx) => rx.test(host))) {
    return {
      valid: false,
      normalizedUrl: "",
      error: "Private IP addresses are not permitted.",
    };
  }

  return { valid: true, normalizedUrl: parsed.toString() };
}

/**
 * Splits a candidate's full name cleanly into firstName and lastName for ATS forms
 * (such as Greenhouse) that expose separate first_name / last_name inputs.
 */
export function splitFullName(fullName?: string | null): {
  firstName: string;
  lastName: string;
} {
  const cleaned = (fullName || "").trim().replace(/\s+/g, " ");
  if (!cleaned) return { firstName: "", lastName: "" };
  const parts = cleaned.split(" ");
  if (parts.length === 1) {
    return { firstName: parts[0], lastName: "" };
  }
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" "),
  };
}

/**
 * Normalizes a raw DOM field's label/name/id/placeholder into a canonical fieldKey
 * or a deterministic `custom_<slug>` key for employer-specific screening questions.
 */
export function normalizeFieldKeyFromDom(params: {
  label?: string;
  name?: string;
  id?: string;
  placeholder?: string;
  inputType?: string;
}): { fieldKey: string; isCanonical: boolean; reusable: boolean } {
  const inputType = (params.inputType || "").toLowerCase();
  const combined = `${params.label || ""} ${params.name || ""} ${params.id || ""} ${params.placeholder || ""}`
    .toLowerCase()
    .trim();

  if (inputType === "file" && /(resume|cv|curriculum)/i.test(combined)) {
    return { fieldKey: "resumeFile", isCanonical: true, reusable: true };
  }
  if (/(first[\s_-]*name|given[\s_-]*name|fname)/i.test(combined)) {
    return { fieldKey: "firstName", isCanonical: true, reusable: true };
  }
  if (/(last[\s_-]*name|family[\s_-]*name|surname|lname)/i.test(combined)) {
    return { fieldKey: "lastName", isCanonical: true, reusable: true };
  }
  if (
    /(full[\s_-]*name|your[\s_-]*name|candidate[\s_-]*name|^name$)/i.test(combined) &&
    !/(company|employer|school|university|user|reference)/i.test(combined)
  ) {
    return { fieldKey: "fullName", isCanonical: true, reusable: true };
  }
  if (inputType === "email" || /\be[\s_-]?mail\b/i.test(combined)) {
    return { fieldKey: "email", isCanonical: true, reusable: true };
  }
  if (inputType === "tel" || /(phone|mobile|telephone|cell)/i.test(combined)) {
    return { fieldKey: "phone", isCanonical: true, reusable: true };
  }
  if (/(linkedin)/i.test(combined)) {
    return { fieldKey: "linkedin", isCanonical: true, reusable: true };
  }
  if (/(github)/i.test(combined)) {
    return { fieldKey: "github", isCanonical: true, reusable: true };
  }
  if (/(portfolio|personal[\s_-]*website|\bwebsite\b)/i.test(combined)) {
    return { fieldKey: "portfolio", isCanonical: true, reusable: true };
  }
  if (/(current[\s_-]*location|city|where are you located|location)/i.test(combined) && !/(relocat)/i.test(combined)) {
    return { fieldKey: "location", isCanonical: true, reusable: true };
  }
  if (/(authorized to work|legally authorized|work authorization|right to work|eligible to work)/i.test(combined)) {
    return { fieldKey: "workAuthorization", isCanonical: true, reusable: true };
  }
  if (/(visa|sponsorship|require sponsorship|need sponsorship)/i.test(combined)) {
    return { fieldKey: "sponsorship", isCanonical: true, reusable: true };
  }
  if (/(notice period|earliest start|start date|when can you start|availability)/i.test(combined)) {
    return { fieldKey: "noticePeriod", isCanonical: true, reusable: true };
  }
  if (/(salary|compensation|desired pay|expected pay|pay range|hourly rate)/i.test(combined)) {
    return { fieldKey: "salaryExpectation", isCanonical: true, reusable: true };
  }
  if (/(relocat)/i.test(combined)) {
    return { fieldKey: "willingToRelocate", isCanonical: true, reusable: true };
  }

  const rawSlugSource = (params.label || params.name || params.id || "question")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);

  return {
    fieldKey: `custom_${rawSlugSource || "field"}`,
    isCanonical: false,
    reusable: false,
  };
}

export interface PageBlockerSnapshot {
  url: string;
  title: string;
  bodyText: string;
  httpStatus?: number;
  hasCaptchaIframe?: boolean;
  hasPasswordInput?: boolean;
  hasApplicationForm?: boolean;
}

export interface PageBlockerDetection {
  blocked: boolean;
  type: "closed_job" | "captcha" | "login_wall" | "security_code" | null;
  statusTarget: "failed" | "action_required" | null;
  reason: string | null;
}

/**
 * Deterministic check for closed postings, CAPTCHAs, email security codes, and login walls.
 * Never bypasses anti-bot/CAPTCHA gates; reports an honest status & reason immediately.
 */
export function detectPageBlockers(snapshot: PageBlockerSnapshot): PageBlockerDetection {
  const lowerBody = (snapshot.bodyText || "").toLowerCase();
  const lowerTitle = (snapshot.title || "").toLowerCase();
  const lowerUrl = (snapshot.url || "").toLowerCase();

  // 1. Closed / expired / 404 job posting
  if (
    snapshot.httpStatus === 404 ||
    snapshot.httpStatus === 410 ||
    /\b404\b/.test(lowerTitle) ||
    lowerTitle.includes("page not found") ||
    lowerBody.includes("this job is no longer available") ||
    lowerBody.includes("this position has been filled") ||
    lowerBody.includes("no longer accepting applications") ||
    lowerBody.includes("job has expired") ||
    lowerBody.includes("posting has closed") ||
    lowerBody.includes("sorry, we couldn't find that job") ||
    lowerBody.includes("the job you are looking for is no longer open")
  ) {
    return {
      blocked: true,
      type: "closed_job",
      statusTarget: "failed",
      reason: "This job posting appears to be closed or no longer accepting applications.",
    };
  }

  // 2. CAPTCHA / Cloudflare / anti-bot challenge
  if (
    snapshot.hasCaptchaIframe ||
    lowerBody.includes("verify you are human") ||
    lowerBody.includes("checking your browser before accessing") ||
    lowerBody.includes("just a moment...") ||
    lowerBody.includes("attention required! | cloudflare") ||
    lowerBody.includes("complete the security check") ||
    lowerBody.includes("i'm not a robot")
  ) {
    return {
      blocked: true,
      type: "captcha",
      statusTarget: "action_required",
      reason:
        "Employer form requires manual human verification (CAPTCHA). Please complete your application directly on the employer page.",
    };
  }

  // 3. Post-submit or inline email security verification code (e.g. Greenhouse security code)
  if (
    lowerBody.includes("security code was sent to your email") ||
    lowerBody.includes("enter the verification code") ||
    lowerBody.includes("enter the security code") ||
    lowerBody.includes("check your email for a confirmation code")
  ) {
    return {
      blocked: true,
      type: "security_code",
      statusTarget: "action_required",
      reason:
        "Employer requested an email verification code to finalize submission. Please complete verification on the employer page.",
    };
  }

  // 4. Login wall (account required, no open public application form)
  const urlLooksLikeLogin =
    /\/(login|signin|sign-in|auth|oauth|sso|register|signup)(\/|\?|$)/i.test(lowerUrl);
  const textLooksLikeLoginWall =
    lowerBody.includes("sign in to apply") ||
    lowerBody.includes("log in to apply") ||
    lowerBody.includes("login to apply") ||
    lowerBody.includes("create an account to apply") ||
    lowerBody.includes("sign in with your account to continue");

  if (
    urlLooksLikeLogin ||
    (snapshot.hasPasswordInput && !snapshot.hasApplicationForm) ||
    (textLooksLikeLoginWall && !snapshot.hasApplicationForm)
  ) {
    return {
      blocked: true,
      type: "login_wall",
      statusTarget: "action_required",
      reason:
        "Employer portal requires signing into a candidate account. Please apply directly on the employer page.",
    };
  }

  return {
    blocked: false,
    type: null,
    statusTarget: null,
    reason: null,
  };
}

export interface SubmissionOutcomeSnapshot {
  initialUrl: string;
  finalUrl: string;
  title: string;
  bodyText: string;
  hasValidationErrors: boolean;
  validationErrorText?: string;
  hasCaptchaOrChallenge: boolean;
  submitButtonStillVisible: boolean;
}

export interface SubmissionOutcomeEvaluation {
  verified: boolean;
  actionRequired: boolean;
  reason: string;
  confirmationSnippet?: string;
}

const CONFIRMATION_PHRASES = [
  "thank you for applying",
  "thanks for applying",
  "application has been submitted",
  "your application was submitted",
  "application submitted",
  "application received",
  "we have received your application",
  "we've received your application",
  "successfully submitted your application",
  "thank you for your interest",
  "thank you for submitting your application",
  "your application is complete",
];

const CONFIRMATION_URL_PATTERN =
  /\/(confirmation|confirmed|thank[-_]?you|thanks|submitted|success|complete)(\/|\?|$|#)/i;

/**
 * Strictly evaluates whether an application submission is genuinely confirmed.
 * NEVER returns `verified: true` without affirmative confirmation proof and zero validation errors.
 */
export function detectSubmissionOutcome(
  snapshot: SubmissionOutcomeSnapshot
): SubmissionOutcomeEvaluation {
  const blocker = detectPageBlockers({
    url: snapshot.finalUrl,
    title: snapshot.title,
    bodyText: snapshot.bodyText,
    hasCaptchaIframe: snapshot.hasCaptchaOrChallenge,
    hasPasswordInput: false,
    hasApplicationForm: snapshot.submitButtonStillVisible,
  });

  if (blocker.blocked && blocker.type) {
    return {
      verified: false,
      actionRequired: blocker.statusTarget === "action_required",
      reason:
        blocker.reason ||
        "Employer page requested additional manual verification after submit.",
    };
  }

  if (snapshot.hasValidationErrors) {
    const detail = (snapshot.validationErrorText || "").trim().slice(0, 220);
    return {
      verified: false,
      actionRequired: true,
      reason: detail
        ? `Employer form reported validation errors: ${detail}. Please review and complete on the employer page.`
        : "Employer form reported missing or invalid fields after submit. Please review and complete on the employer page.",
    };
  }

  const lowerBody = (snapshot.bodyText || "").toLowerCase();
  const matchedPhrase = CONFIRMATION_PHRASES.find((phrase) => lowerBody.includes(phrase));
  const urlConfirmed =
    snapshot.finalUrl !== snapshot.initialUrl &&
    CONFIRMATION_URL_PATTERN.test(snapshot.finalUrl);

  if (matchedPhrase && (!snapshot.submitButtonStillVisible || urlConfirmed)) {
    return {
      verified: true,
      actionRequired: false,
      reason: `Verified employer confirmation: "${matchedPhrase}".`,
      confirmationSnippet: matchedPhrase,
    };
  }

  if (urlConfirmed && !snapshot.submitButtonStillVisible) {
    return {
      verified: true,
      actionRequired: false,
      reason: "Verified redirect to employer application confirmation page.",
      confirmationSnippet: `Confirmed at ${snapshot.finalUrl}`,
    };
  }

  return {
    verified: false,
    actionRequired: true,
    reason:
      "Form was filled and submit was clicked, but the employer page did not display a clear confirmation screen. Please check your email or open the employer page to confirm.",
  };
}

/**
 * Resolves the ATS direct application URL when the ATS uses a dedicated `/apply` sub-route
 * (e.g., Lever job listing -> Lever `/apply` form).
 */
export function resolveDirectFormUrl(jobUrl: string, platform: PlatformType): string {
  try {
    const parsed = new URL(jobUrl);
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    if (platform === "lever" && !cleanPath.endsWith("/apply")) {
      parsed.pathname = `${cleanPath}/apply`;
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return jobUrl;
  }
}
