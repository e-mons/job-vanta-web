import { describe, it, expect } from "vitest";
import {
  ImproveRequestSchema,
  GenerateResumeRequestSchema,
  mergePreservedPersonalInfo,
  parseGeneratedBulletLines,
  createUserRateLimiter,
  pushUndoSnapshot,
} from "@/utils/resumeEditorAi";

describe("Audit #4 — Resume Editor AI, Truth Guardrails & Undo History", () => {
  it("validates improve requests with modes and enforces max text bounds", () => {
    const valid = ImproveRequestSchema.safeParse({
      text: "Managed a team of developers to ship features.",
      section: "Work Experience",
      mode: "quantify",
      role: "Engineering Manager",
      company: "Acme Corp",
      skills: ["TypeScript", "React"],
    });
    expect(valid.success).toBe(true);

    const invalidMode = ImproveRequestSchema.safeParse({
      text: "Managed team",
      section: "Work Experience",
      mode: "hallucinate_everything",
    });
    expect(invalidMode.success).toBe(false);

    const tooLong = ImproveRequestSchema.safeParse({
      text: "a".repeat(4500),
      section: "Summary",
    });
    expect(tooLong.success).toBe(false);
  });

  it("validates generate resume requests and rejects overly short prompts", () => {
    const tooShort = GenerateResumeRequestSchema.safeParse({ prompt: "hi" });
    expect(tooShort.success).toBe(false);

    const valid = GenerateResumeRequestSchema.safeParse({
      prompt: "Backend engineer with 5 years of Go and PostgreSQL experience.",
      existingPersonalInfo: {
        fullName: "Grace Hopper",
        email: "grace@navy.mil",
      },
    });
    expect(valid.success).toBe(true);
  });

  it("preserves real existing personal info and photo over AI placeholders", () => {
    const merged = mergePreservedPersonalInfo(
      {
        fullName: "Candidate Name",
        email: "candidate@example.com",
        phone: "[Add Phone]",
        location: "New York, NY",
        website: "",
        summary: "Experienced systems architect.",
        photo: "",
      },
      {
        fullName: "Grace Hopper",
        email: "grace@navy.mil",
        phone: "+1 555-0199",
        location: "",
        website: "https://grace.dev",
        photo: "data:image/jpeg;base64,ABC",
      },
      "fallback@jobvanta.com"
    );

    expect(merged.fullName).toBe("Grace Hopper");
    expect(merged.email).toBe("grace@navy.mil");
    expect(merged.phone).toBe("+1 555-0199");
    expect(merged.location).toBe("New York, NY");
    expect(merged.website).toBe("https://grace.dev");
    expect(merged.photo).toBe("data:image/jpeg;base64,ABC");
    expect(merged.summary).toBe("Experienced systems architect.");
  });

  it("strips bullet symbols, numbering, and deduplicates AI bullet output", () => {
    const raw = `
      1. Led migration of payment APIs reducing p95 latency by [X%].
      - Built automated CI checks across 12 repositories.
      • Built automated CI checks across 12 repositories.
      * Mentored 4 junior engineers through weekly architecture reviews.
      short
    `;
    const bullets = parseGeneratedBulletLines(raw);
    expect(bullets).toEqual([
      "Led migration of payment APIs reducing p95 latency by [X%].",
      "Built automated CI checks across 12 repositories.",
      "Mentored 4 junior engineers through weekly architecture reviews.",
    ]);
  });

  it("enforces sliding-window per-user rate limits with Retry-After", () => {
    const limiter = createUserRateLimiter(2, 60_000);
    const t0 = 1_000_000;

    expect(limiter.check("user-1", t0).allowed).toBe(true);
    expect(limiter.check("user-1", t0 + 1000).allowed).toBe(true);

    const blocked = limiter.check("user-1", t0 + 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(58);

    // Different user is unaffected
    expect(limiter.check("user-2", t0 + 2000).allowed).toBe(true);

    // Window expiry allows again
    expect(limiter.check("user-1", t0 + 61_000).allowed).toBe(true);
  });

  it("caps Undo history stack depth cleanly", () => {
    let past: number[] = [];
    for (let i = 1; i <= 30; i++) {
      past = pushUndoSnapshot(past, i, 25);
    }
    expect(past).toHaveLength(25);
    expect(past[0]).toBe(6);
    expect(past[past.length - 1]).toBe(30);
  });
});
