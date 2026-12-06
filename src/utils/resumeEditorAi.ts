import { z } from "zod";
import { deduplicateStrings } from "@/utils/resumeHelpers";

export const MAX_EDITOR_PROMPT_CHARS = 4000;
export const MAX_IMPROVE_TEXT_CHARS = 4000;

export const ImproveModeSchema = z.enum([
  "polish",
  "quantify",
  "concise",
  "generate_bullets",
  "draft_summary",
]);

export type ImproveMode = z.infer<typeof ImproveModeSchema>;

export const ImproveRequestSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Please provide text or context to improve.")
    .max(
      MAX_IMPROVE_TEXT_CHARS,
      `Input text must be at most ${MAX_IMPROVE_TEXT_CHARS.toLocaleString()} characters.`
    ),
  section: z.string().trim().min(1, "Section name is required.").max(120),
  mode: ImproveModeSchema.optional().default("polish"),
  role: z.string().trim().max(120).optional(),
  company: z.string().trim().max(120).optional(),
  skills: z.array(z.string().trim().max(60)).max(20).optional(),
});

export const ExistingPersonalInfoSchema = z
  .object({
    fullName: z.string().optional(),
    email: z.string().optional(),
    phone: z.string().optional(),
    location: z.string().optional(),
    website: z.string().optional(),
    photo: z.string().optional(),
  })
  .optional();

export const GenerateResumeRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(10, "Please describe your background or target role (at least 10 characters).")
    .max(
      MAX_EDITOR_PROMPT_CHARS,
      `Prompt must be at most ${MAX_EDITOR_PROMPT_CHARS.toLocaleString()} characters.`
    ),
  existingPersonalInfo: ExistingPersonalInfoSchema,
});

const nullableStr = z.preprocess(
  (v) => (v === null || v === undefined ? "" : String(v).trim()),
  z.string().default("")
);

const strList = z.preprocess((v) => {
  if (!v) return [];
  if (Array.isArray(v)) return v.map((x) => String(x || "").trim()).filter(Boolean);
  if (typeof v === "string") {
    return v
      .split(/[,;\n]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }
  return [];
}, z.array(z.string()).default([]));

export const GeneratedResumeOutputSchema = z.object({
  personalInfo: z
    .object({
      fullName: nullableStr,
      email: nullableStr,
      phone: nullableStr,
      location: nullableStr,
      website: nullableStr,
      summary: nullableStr,
      photo: nullableStr.optional(),
    })
    .default({
      fullName: "",
      email: "",
      phone: "",
      location: "",
      website: "",
      summary: "",
      photo: "",
    }),
  experience: z
    .array(
      z.object({
        company: nullableStr,
        role: nullableStr,
        dates: nullableStr,
        bullets: strList,
      })
    )
    .default([]),
  education: z
    .array(
      z.object({
        school: nullableStr,
        degree: nullableStr,
        year: nullableStr.optional(),
        dates: nullableStr.optional(),
      })
    )
    .default([]),
  skills: strList,
  projects: z
    .array(
      z.object({
        name: nullableStr,
        description: nullableStr,
        technologies: strList,
        link: nullableStr.optional(),
      })
    )
    .default([]),
  certifications: z
    .array(
      z.object({
        name: nullableStr,
        issuer: nullableStr,
        date: nullableStr.optional(),
        link: nullableStr.optional(),
      })
    )
    .default([]),
  languages: z
    .array(
      z.object({
        name: nullableStr,
        fluency: nullableStr.default("Fluent"),
      })
    )
    .default([]),
  interests: strList,
  references: z
    .array(
      z.object({
        name: nullableStr,
        position: nullableStr,
        company: nullableStr,
        contactInfo: nullableStr,
      })
    )
    .default([]),
});

/**
 * Preserves the candidate's real verified personal details (name, email, phone,
 * location, website, photo) whenever AI generates a new resume draft so real
 * contact details and uploaded photos are never silently wiped out.
 */
export function mergePreservedPersonalInfo(
  generated: {
    fullName: string;
    email: string;
    phone: string;
    location: string;
    website: string;
    summary: string;
    photo?: string;
  },
  existing?: {
    fullName?: string;
    email?: string;
    phone?: string;
    location?: string;
    website?: string;
    photo?: string;
  },
  fallbackEmail?: string
) {
  const isPlaceholder = (val?: string) => {
    if (!val) return true;
    const lower = val.trim().toLowerCase();
    return (
      !lower ||
      lower === "candidate" ||
      lower === "candidate name" ||
      lower === "john doe" ||
      lower === "jane doe" ||
      lower.includes("example.com") ||
      lower.startsWith("[")
    );
  };

  const pick = (existingVal?: string, genVal?: string, fallback = "") => {
    if (existingVal && existingVal.trim()) return existingVal.trim();
    if (genVal && !isPlaceholder(genVal)) return genVal.trim();
    return fallback;
  };

  return {
    fullName: pick(existing?.fullName, generated.fullName, ""),
    email: pick(existing?.email, generated.email, fallbackEmail || ""),
    phone: pick(existing?.phone, generated.phone, ""),
    location: pick(existing?.location, generated.location, ""),
    website: pick(existing?.website, generated.website, ""),
    summary: (generated.summary || "").trim(),
    photo: existing?.photo || generated.photo || "",
  };
}

/**
 * Cleans newline-separated AI bullet output into plain achievement strings.
 */
export function parseGeneratedBulletLines(rawText: string): string[] {
  return deduplicateStrings(
    String(rawText || "")
      .split(/\r?\n+/)
      .map((line) =>
        line
          .replace(/^\s*(?:[-•*–—]+|\d+[.)])\s*/, "")
          .replace(/^["']|["']$/g, "")
          .trim()
      )
      .filter((line) => line.length >= 6)
  );
}

/**
 * Creates a reusable in-memory sliding-window rate limiter per user ID.
 */
export function createUserRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, number[]>();

  return {
    check(userId: string, nowMs: number = Date.now()): {
      allowed: boolean;
      retryAfterSec: number;
      remaining: number;
    } {
      const windowStart = nowMs - windowMs;
      const recent = (buckets.get(userId) || []).filter((ts) => ts > windowStart);

      if (recent.length >= maxRequests) {
        const oldest = recent[0];
        const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
        buckets.set(userId, recent);
        return { allowed: false, retryAfterSec, remaining: 0 };
      }

      recent.push(nowMs);
      buckets.set(userId, recent);

      if (buckets.size > 2000) {
        for (const [k, list] of buckets.entries()) {
          if (list.every((ts) => ts <= windowStart)) buckets.delete(k);
        }
      }

      return {
        allowed: true,
        retryAfterSec: 0,
        remaining: Math.max(0, maxRequests - recent.length),
      };
    },
    reset() {
      buckets.clear();
    },
  };
}

/**
 * Pure Undo/Redo history stack helper (max depth cap).
 */
export const MAX_UNDO_HISTORY = 25;

export function pushUndoSnapshot<T>(
  past: T[],
  snapshot: T,
  maxDepth: number = MAX_UNDO_HISTORY
): T[] {
  const next = [...past, snapshot];
  return next.length > maxDepth ? next.slice(next.length - maxDepth) : next;
}
