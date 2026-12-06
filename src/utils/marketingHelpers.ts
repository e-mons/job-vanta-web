import { z } from "zod";
import { type PlanTier } from "@/config/planCatalog";

export const CONTACT_SUBJECTS = [
  "General Inquiry",
  "Technical Support",
  "Billing & Plans",
  "Partnership",
  "Other",
] as const;

export type ContactSubject = (typeof CONTACT_SUBJECTS)[number];

export const contactSubmissionSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters.")
    .max(120, "Name is too long."),
  email: z
    .string()
    .trim()
    .email("Please enter a valid email address.")
    .max(200, "Email address is too long."),
  subject: z.enum(CONTACT_SUBJECTS, {
    message: "Please select a valid subject.",
  }),
  message: z
    .string()
    .trim()
    .min(10, "Message must be at least 10 characters long.")
    .max(4000, "Message must be under 4,000 characters."),
  /** Hidden anti-bot honeypot field — humans leave it blank. */
  website: z.string().max(200).optional(),
});

export type ContactSubmissionInput = z.infer<typeof contactSubmissionSchema>;

export function isHoneypotTriggered(website?: string | null): boolean {
  return typeof website === "string" && website.trim().length > 0;
}

/**
 * Resolves a paid plan query parameter (`?plan=` or `?checkout=`) into `'pro' | 'unlimited'`.
 * Returns `null` for free or unrecognized values.
 */
export function resolvePostAuthCheckoutPlan(
  rawPlan?: string | null
): "pro" | "unlimited" | null {
  const normalized = (rawPlan || "").trim().toLowerCase();
  if (normalized === "pro" || normalized === "job_hunter_pro") {
    return "pro";
  }
  if (normalized === "unlimited" || normalized === "accelerator") {
    return "unlimited";
  }
  return null;
}

/**
 * Builds the canonical Signup URL when a logged-out visitor clicks a plan CTA on `/pricing`.
 * Preserves the chosen paid tier via both `?plan=<tier>` (for Signup UI confirmation badge)
 * and `?next=/pricing?checkout=<tier>` (so SignupForm returns directly to checkout).
 */
export function buildPlanSignupHref(
  planTier: PlanTier,
  fallbackNext: string = "/dashboard"
): string {
  if (planTier === "pro" || planTier === "unlimited") {
    const returnTo = `/pricing?checkout=${planTier}`;
    return `/signup?plan=${planTier}&next=${encodeURIComponent(returnTo)}`;
  }
  if (fallbackNext && fallbackNext !== "/dashboard" && fallbackNext.startsWith("/")) {
    return `/signup?next=${encodeURIComponent(fallbackNext)}`;
  }
  return "/signup";
}

export const PUBLIC_SITE_ORIGIN =
  (process.env.NEXT_PUBLIC_SITE_URL || "https://www.jobvanta.ai").replace(/\/+$/, "");

export const PUBLIC_SITEMAP_ROUTES: Array<{
  path: string;
  changeFrequency: "daily" | "weekly" | "monthly" | "yearly";
  priority: number;
}> = [
  { path: "/", changeFrequency: "weekly", priority: 1.0 },
  { path: "/pricing", changeFrequency: "weekly", priority: 0.9 },
  { path: "/about", changeFrequency: "monthly", priority: 0.7 },
  { path: "/contact", changeFrequency: "monthly", priority: 0.7 },
  { path: "/privacy", changeFrequency: "yearly", priority: 0.4 },
  { path: "/terms", changeFrequency: "yearly", priority: 0.4 },
  { path: "/refund", changeFrequency: "yearly", priority: 0.4 },
];
