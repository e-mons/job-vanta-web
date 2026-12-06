import { describe, it, expect } from "vitest";
import {
  CoverLetterGenerateSchema,
  buildCoverLetterLetterhead,
  buildCoverLetterResumeContext,
  cleanGeneratedCoverLetter,
  computeCoverLetterStats,
  normalizeCoverLetterTone,
  splitCoverLetterParagraphs,
} from "../coverLetterHelpers";
import { buildCoverLetterDocxBuffer } from "../coverLetterDocxExporter";

describe("coverLetterHelpers & DOCX export", () => {
  it("normalizes legacy and canonical tone values accurately", () => {
    expect(normalizeCoverLetterTone("Professional and confident")).toBe("Professional & Confident");
    expect(normalizeCoverLetterTone("Enthusiastic and passionate")).toBe("Enthusiastic & Passionate");
    expect(normalizeCoverLetterTone("Direct and concise")).toBe("Direct & Concise");
    expect(normalizeCoverLetterTone("formal executive")).toBe("Executive & Strategic");
    expect(normalizeCoverLetterTone(undefined)).toBe("Professional & Confident");
  });

  it("validates CoverLetterGenerateSchema bounds and modes", () => {
    const valid = CoverLetterGenerateSchema.safeParse({
      jobTitle: "Staff Backend Engineer",
      company: "Stripe",
      jobDescription: "Build distributed payment ledgers in Go and PostgreSQL.",
      mode: "generate",
      tone: "Direct & Concise",
    });
    expect(valid.success).toBe(true);

    const oversizedJd = CoverLetterGenerateSchema.safeParse({
      jobTitle: "Engineer",
      jobDescription: "x".repeat(9000),
    });
    expect(oversizedJd.success).toBe(false);

    const invalidMode = CoverLetterGenerateSchema.safeParse({
      jobTitle: "Engineer",
      mode: "fabricate",
    });
    expect(invalidMode.success).toBe(false);
  });

  it("builds a grounded candidate context including experience bullets, projects, and certifications", () => {
    const context = buildCoverLetterResumeContext({
      personalInfo: {
        fullName: "Grace Hopper",
        email: "grace@example.com",
        phone: "555-0199",
        location: "New York, NY",
        summary: "Systems compiler architect.",
      },
      experience: [
        {
          id: "exp-1",
          company: "UNIVAC",
          role: "Principal Architect",
          dates: "2020 - Present",
          bullets: ["Reduced build times by 65% across 40 microservices."],
        },
      ],
      skills: ["TypeScript", "Go", "PostgreSQL"],
      projects: [
        {
          id: "p1",
          name: "FlowMatic",
          description: "Zero-overhead query planner.",
          technologies: ["Rust"],
        },
      ],
      certifications: [
        {
          id: "c1",
          name: "CKA",
          issuer: "CNCF",
          date: "2024",
        },
      ],
    });

    expect(context).toContain("Grace Hopper");
    expect(context).toContain("Reduced build times by 65%");
    expect(context).toContain("FlowMatic");
    expect(context).toContain("CKA (CNCF)");
    expect(context).toContain("PostgreSQL");
  });

  it("strips accidental JSON or markdown fence wrapping from AI output", () => {
    const fencedJson = '```json\n{"content": "Dear Stripe Hiring Team,\\n\\nExcited to apply."}\n```';
    expect(cleanGeneratedCoverLetter(fencedJson)).toBe(
      "Dear Stripe Hiring Team,\n\nExcited to apply."
    );

    const fencedPlain = "```markdown\nDear Hiring Manager,\n\nHello.\n```";
    expect(cleanGeneratedCoverLetter(fencedPlain)).toBe("Dear Hiring Manager,\n\nHello.");
  });

  it("computes word count, paragraph count, and reading time accurately", () => {
    const sample =
      "Dear Hiring Team,\n\nI led backend reliability work reducing latency by 40%.\n\nSincerely,\nAda";
    const stats = computeCoverLetterStats(sample);
    expect(stats.paragraphCount).toBe(3);
    expect(stats.wordCount).toBe(14);
    expect(stats.readingSeconds).toBeGreaterThanOrEqual(10);
    expect(splitCoverLetterParagraphs(sample)).toHaveLength(3);
  });

  it("builds a valid letterhead Word (.docx) binary buffer", async () => {
    const letterhead = buildCoverLetterLetterhead({
      resumeContent: {
        personalInfo: {
          fullName: "Ada Lovelace",
          email: "ada@example.com",
          phone: "+1-555-0100",
          location: "London, UK",
          website: "https://ada.dev",
          summary: "",
        },
      },
      companyName: "Stripe",
      targetJobTitle: "Staff Engineer",
      recipientName: "Sarah Lin",
      date: new Date("2026-12-05T12:00:00Z"),
    });

    expect(letterhead.candidateName).toBe("Ada Lovelace");
    expect(letterhead.companyName).toBe("Stripe");

    const buffer = await buildCoverLetterDocxBuffer(
      letterhead,
      "Dear Sarah Lin,\n\nI am excited to bring my distributed systems background to Stripe.\n\nSincerely,\nAda Lovelace"
    );

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.byteLength).toBeGreaterThan(2000);
    // Valid OOXML .docx starts with ZIP magic bytes "PK"
    expect(buffer[0]).toBe(0x50);
    expect(buffer[1]).toBe(0x4b);
  });
});
