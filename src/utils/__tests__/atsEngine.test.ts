import { describe, it, expect } from "vitest";
import type { ResumeData } from "@/store/useResumeStore";
import {
  flattenResumeText,
  keywordPresentInCorpus,
  filterTrueMissingKeywords,
  verifyMatchedKeywords,
  computeAtsBreakdown,
  mergeOptimizedResumeSafely,
  computeOptimizationDiff,
} from "../atsEngine";

const sampleResume: ResumeData = {
  personalInfo: {
    fullName: "Ada Lovelace",
    email: "ada@example.com",
    phone: "+1-555-0100",
    location: "London, UK",
    website: "https://ada.dev",
    photo: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    summary:
      "Senior Software Engineer with 7 years of experience building scalable distributed systems in Node.js, TypeScript, and C++.",
  },
  experience: [
    {
      id: "exp-1",
      company: "Analytical Engines Ltd",
      role: "Senior Software Engineer",
      dates: "2021 - Present",
      bullets: [
        "Architected event-driven payment pipeline processing 2M+ daily transactions with 99.98% uptime.",
        "Reduced API p95 latency by 42% through Redis caching and PostgreSQL query optimization.",
      ],
    },
  ],
  education: [
    {
      id: "edu-1",
      school: "University of London",
      degree: "BSc Computer Science",
      year: "2018",
    },
  ],
  skills: ["TypeScript", "Node.js", "C++", "PostgreSQL", "CI/CD", "Redis"],
  projects: [
    {
      id: "proj-1",
      name: "QueryTracer",
      description: "Open-source SQL latency profiler.",
      technologies: ["Rust", "PostgreSQL"],
      link: "https://github.com/ada/querytracer",
    },
  ],
  certifications: [
    {
      id: "cert-1",
      name: "AWS Solutions Architect",
      issuer: "Amazon Web Services",
      date: "2023",
    },
  ],
  languages: [{ id: "lang-1", name: "English", fluency: "Native" }],
  interests: ["Distributed Systems"],
  references: [],
};

describe("atsEngine", () => {
  it("flattens all textual resume sections into a normalized lowercase corpus", () => {
    const corpus = flattenResumeText(sampleResume);
    expect(corpus).toContain("ada lovelace");
    expect(corpus).toContain("node.js");
    expect(corpus).toContain("c++");
    expect(corpus).toContain("ci/cd");
    expect(corpus).toContain("aws solutions architect");
    expect(corpus).toContain("querytracer");
  });

  it("matches punctuation-heavy skills accurately without substring false positives", () => {
    const corpus = flattenResumeText(sampleResume);
    expect(keywordPresentInCorpus("C++", corpus)).toBe(true);
    expect(keywordPresentInCorpus("Node.js", corpus)).toBe(true);
    expect(keywordPresentInCorpus("CI/CD", corpus)).toBe(true);
    expect(keywordPresentInCorpus("PostgreSQL", corpus)).toBe(true);
    // Should NOT match partial word substrings like "Script" inside "TypeScript"
    expect(keywordPresentInCorpus("Script", corpus)).toBe(false);
    expect(keywordPresentInCorpus("Kubernetes", corpus)).toBe(false);
  });

  it("filters false-positive missing keywords and verifies matched keywords deterministically", () => {
    const missing = filterTrueMissingKeywords(
      ["TypeScript", "C++", "Kubernetes", "GraphQL", "kubernetes"],
      sampleResume
    );
    expect(missing).toEqual(["Kubernetes", "GraphQL"]);

    const matched = verifyMatchedKeywords(
      ["Node.js", "PostgreSQL", "Kubernetes", "CI/CD"],
      sampleResume
    );
    expect(matched).toEqual(["Node.js", "PostgreSQL", "CI/CD"]);
  });

  it("computes an honest calibrated 4-pillar breakdown without artificial 95+ inflation", () => {
    const weakResume: ResumeData = {
      personalInfo: {
        fullName: "New Grad",
        email: "grad@example.com",
        phone: "",
        location: "",
        summary: "",
      },
      experience: [
        {
          id: "e1",
          company: "Shop",
          role: "Helper",
          dates: "2024",
          bullets: ["Helped customers at the counter."],
        },
      ],
      education: [],
      skills: ["Communication"],
      projects: [],
      certifications: [],
      languages: [],
      interests: [],
      references: [],
    };

    const weak = computeAtsBreakdown(weakResume, 1, 7, 50);
    expect(weak.breakdown.keywordScore).toBe(13);
    expect(weak.score).toBeLessThan(55);

    const strong = computeAtsBreakdown(sampleResume, 6, 2, 84);
    expect(strong.breakdown.keywordScore).toBe(75);
    expect(strong.breakdown.impactScore).toBeGreaterThanOrEqual(70);
    expect(strong.score).toBeGreaterThan(weak.score);
    expect(strong.score).toBeLessThanOrEqual(92);
  });

  it("safely merges AI-optimized prose while strictly preserving IDs, photo, companies, dates, and factual skills", () => {
    const aiAttempt = {
      personalInfo: {
        fullName: "HALLUCINATED NAME",
        email: "fake@evil.com",
        photo: "",
        summary: "Principal-caliber distributed systems engineer specializing in high-throughput Node.js and C++ services.",
      },
      experience: [
        {
          id: "wrong-id",
          company: "Google (Hallucinated)",
          role: "CTO",
          dates: "2010 - 2026",
          bullets: [
            "Engineered high-throughput payment pipeline handling 2M+ daily transactions at 99.98% uptime.",
            "Slashed API p95 latency by 42% via Redis caching and PostgreSQL indexing.",
          ],
        },
      ],
      education: [],
      skills: ["Kubernetes", "Go", "Terraform"], // AI tries to inject unverified skills
      projects: [
        {
          id: "proj-1",
          name: "Renamed Project",
          description: "High-performance open-source SQL latency profiler built in Rust.",
          technologies: ["Python"],
        },
      ],
    };

    const merged = mergeOptimizedResumeSafely(sampleResume, aiAttempt);

    // Facts strictly preserved
    expect(merged.personalInfo.fullName).toBe("Ada Lovelace");
    expect(merged.personalInfo.email).toBe("ada@example.com");
    expect(merged.personalInfo.photo).toBe("data:image/jpeg;base64,/9j/4AAQSkZJRg==");
    expect(merged.experience[0].id).toBe("exp-1");
    expect(merged.experience[0].company).toBe("Analytical Engines Ltd");
    expect(merged.experience[0].role).toBe("Senior Software Engineer");
    expect(merged.experience[0].dates).toBe("2021 - Present");
    expect(merged.education).toEqual(sampleResume.education);
    expect(merged.skills).toEqual(sampleResume.skills);
    expect(merged.projects?.[0].name).toBe("QueryTracer");
    expect(merged.projects?.[0].technologies).toEqual(["Rust", "PostgreSQL"]);

    // Improved prose accepted
    expect(merged.personalInfo.summary).toContain("Principal-caliber");
    expect(merged.experience[0].bullets[0]).toContain("Engineered high-throughput");
    expect(merged.projects?.[0].description).toContain("High-performance");
  });

  it("computes an accurate human-readable diff summary after optimization", () => {
    const optimized = mergeOptimizedResumeSafely(sampleResume, {
      personalInfo: {
        summary: "Updated executive summary for distributed systems leadership.",
      },
      experience: [
        {
          id: "exp-1",
          bullets: [
            "Spearheaded event-driven payment pipeline processing 2M+ daily transactions with 99.98% uptime.",
            sampleResume.experience[0].bullets[1],
          ],
        },
      ],
    });

    const diff = computeOptimizationDiff(sampleResume, optimized);
    expect(diff.summaryUpdated).toBe(true);
    expect(diff.bulletsImproved).toBe(1);
    expect(diff.skillsAdded).toBe(0);
    expect(diff.preservedFacts).toBe(true);
    expect(diff.summaryLines).toHaveLength(2);
    expect(diff.summaryLines[0]).toContain("summary");
    expect(diff.summaryLines[1]).toContain("1 experience bullet");
  });
});
