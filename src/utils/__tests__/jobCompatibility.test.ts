import { describe, it, expect } from "vitest";
import {
  CompatibilityRequestSchema,
  computeFallbackDeepAnalysis,
  containsTerm,
  detectSeniorityLevel,
  extractResumeProfile,
  normalizeGeminiCompatibilityOutput,
} from "../jobCompatibility";

describe("jobCompatibility", () => {
  it("reads experience[].dates to compute realistic years of experience", () => {
    const resumeRow = {
      id: "res-1",
      title: "Backend Staff Resume",
      content: {
        personalInfo: {
          fullName: "Ada Lovelace",
          location: "London, UK",
          summary: "Distributed systems architect.",
        },
        experience: [
          {
            id: "exp-1",
            role: "Senior Software Engineer",
            company: "Acme Corp",
            dates: "2018 - Present",
            bullets: ["Built Go and PostgreSQL ledger serving 1M RPS."],
          },
        ],
        skills: ["Go", "PostgreSQL", "TypeScript", "Node.js", "C++"],
        education: [{ degree: "BSc CS", school: "UCL", year: "2017" }],
      },
    };

    const profile = extractResumeProfile(resumeRow);
    expect(profile.experienceItems[0].duration).toBe("2018 - Present");
    expect(profile.estimatedYearsExperience).toBeGreaterThanOrEqual(7);
  });

  it("matches skills with strict boundaries so Java != JavaScript and SQL != NoSQL", () => {
    const corpus = "built javascript and nosql services with c++ and node.js";
    expect(containsTerm(corpus, "JavaScript")).toBe(true);
    expect(containsTerm(corpus, "Java")).toBe(false);
    expect(containsTerm(corpus, "NoSQL")).toBe(true);
    expect(containsTerm(corpus, "SQL")).toBe(false);
    expect(containsTerm(corpus, "C++")).toBe(true);
    expect(containsTerm(corpus, "Node.js")).toBe(true);
  });

  it("classifies seniority accurately without misclassifying Associate PM or pronoun 'I'", () => {
    expect(detectSeniorityLevel("Associate Product Manager")).toBe(0);
    expect(detectSeniorityLevel("Software Engineer I")).toBe(0);
    expect(detectSeniorityLevel("I built scalable systems")).toBe(1);
    expect(detectSeniorityLevel("Senior Frontend Engineer")).toBe(2);
    expect(detectSeniorityLevel("Staff Software Engineer")).toBe(3);
    expect(detectSeniorityLevel("VP of Engineering")).toBe(4);
  });

  it("cross-verifies AI matched/missing skills against the real resume and calibrates overall score", () => {
    const profile = extractResumeProfile({
      id: "res-2",
      title: "Fullstack Engineer",
      content: {
        personalInfo: { fullName: "Grace Hopper", summary: "TypeScript and PostgreSQL engineer." },
        experience: [
          {
            id: "e1",
            role: "Software Engineer",
            company: "Linear",
            dates: "2021 - Present",
            bullets: ["Architected Node.js APIs and Redis caches."],
          },
        ],
        skills: ["TypeScript", "Node.js", "PostgreSQL", "Redis"],
      },
    });

    const job = {
      title: "Senior Fullstack Engineer",
      company: "Stripe",
      description: "Looking for TypeScript, Node.js, PostgreSQL, Kubernetes, and GraphQL.",
    };

    const fallback = computeFallbackDeepAnalysis(job, profile);

    // AI attempts to:
    // 1. Mark PostgreSQL as "missing" even though it's on the resume
    // 2. Mark Kubernetes as "matched" even though it's NOT on the resume
    // 3. Return overallScore 99 while subScores average ~60
    const fakeAiJson = JSON.stringify({
      overallScore: 99,
      subScores: {
        skillsMatch: 60,
        experienceMatch: 60,
        roleAlignment: 60,
        atsKeywordReadiness: 60,
      },
      verdict: "Strong Match",
      matchedSkills: ["TypeScript", "Kubernetes"],
      missingSkills: ["PostgreSQL", "GraphQL"],
      strengths: ["Strong TypeScript background."],
      gapRecommendations: ["Add GraphQL project details if applicable."],
      summary: "Good alignment on TypeScript and Node.js with a GraphQL gap.",
    });

    const normalized = normalizeGeminiCompatibilityOutput(fakeAiJson, fallback, profile);

    // PostgreSQL rescued from missing -> matched; Kubernetes removed from matched
    expect(normalized.missingSkills).toContain("GraphQL");
    expect(normalized.missingSkills).not.toContain("PostgreSQL");
    expect(normalized.matchedSkills).toContain("PostgreSQL");
    expect(normalized.matchedSkills).toContain("TypeScript");
    expect(normalized.matchedSkills).not.toContain("Kubernetes");

    // Overall score calibrated within ±8 of sub-score average (60) -> max 68
    expect(normalized.overallScore).toBeLessThanOrEqual(68);
    expect(normalized.overallScore).toBeGreaterThanOrEqual(52);
    expect(normalized.verdict).toBe("Good Fit");
  });

  it("validates CompatibilityRequestSchema bounds", () => {
    expect(
      CompatibilityRequestSchema.safeParse({
        job: { title: "Staff Engineer", company: "Stripe" },
        forceRefresh: true,
      }).success
    ).toBe(true);

    expect(
      CompatibilityRequestSchema.safeParse({
        job: { title: "" },
      }).success
    ).toBe(false);
  });
});
