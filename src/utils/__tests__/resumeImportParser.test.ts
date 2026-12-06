import { describe, it, expect } from "vitest";
import {
  detectResumeFileFormat,
  computeResumeReadiness,
  buildImportReport,
  parseResumeQuotaError,
  deduplicateStrings,
  MAX_RESUME_UPLOAD_BYTES,
} from "@/utils/resumeHelpers";
import type { ResumeData } from "@/store/useResumeStore";

const FULL_RESUME: ResumeData = {
  personalInfo: {
    fullName: "Ada Lovelace",
    email: "ada@analytical.io",
    phone: "+1 555-0100",
    location: "London, UK",
    website: "https://ada.dev",
    summary:
      "Staff software engineer specializing in distributed analytical systems and high-throughput compilers with 8+ years of impact.",
  },
  experience: [
    {
      id: "exp-1",
      company: "Analytical Engine Labs",
      role: "Staff Software Engineer",
      dates: "2021 – Present",
      bullets: [
        "Architected a parallel execution pipeline reducing batch latency by 48% across 12M daily jobs.",
        "Led migration to TypeScript strict mode across 40+ services with zero production regressions.",
      ],
    },
  ],
  education: [
    {
      id: "edu-1",
      school: "University of London",
      degree: "B.S. in Mathematics",
      year: "2018",
    },
  ],
  skills: ["TypeScript", "Node.js", "PostgreSQL", "React", "Distributed Systems"],
  projects: [
    {
      id: "proj-1",
      name: "Bernoulli Engine",
      description: "Symbolic computation toolkit",
      technologies: ["TypeScript", "WebAssembly"],
      link: "https://github.com/ada/bernoulli",
    },
  ],
  certifications: [],
  languages: [{ id: "lang-1", name: "English", fluency: "Native" }],
  interests: ["Computing History"],
  references: [],
};

describe("Audit #3 — Resume Import, Parser & Readiness Helpers", () => {
  it("detects valid PDF, DOCX, and TXT files via magic bytes", () => {
    const pdfBuf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj");
    const pdfRes = detectResumeFileFormat(pdfBuf, "cv.pdf", "application/pdf");
    expect(pdfRes.format).toBe("pdf");

    const docxBuf = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from("...word/document.xml..."),
    ]);
    const docxRes = detectResumeFileFormat(docxBuf, "resume.docx");
    expect(docxRes.format).toBe("docx");

    const txtBuf = Buffer.from("Ada Lovelace\nada@analytical.io\nExperience: Staff Engineer");
    const txtRes = detectResumeFileFormat(txtBuf, "resume.txt", "text/plain");
    expect(txtRes.format).toBe("txt");
  });

  it("rejects legacy OLE2 .doc files cleanly with actionable guidance", () => {
    const ole2Buf = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
    const res = detectResumeFileFormat(ole2Buf, "old_resume.doc", "application/msword");
    expect(res.format).toBe("legacy_doc");
    if (res.format === "legacy_doc") {
      expect(res.error).toContain(".docx");
      expect(res.error).toContain(".pdf");
    }
  });

  it("rejects images, executables, non-DOCX zip archives, and empty buffers", () => {
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(detectResumeFileFormat(pngBuf, "photo.png", "image/png").format).toBe("unsupported");

    const exeBuf = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    expect(detectResumeFileFormat(exeBuf, "malware.pdf", "application/pdf").format).toBe("unsupported");

    const randomZip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
    expect(detectResumeFileFormat(randomZip, "archive.zip", "application/zip").format).toBe("unsupported");

    expect(detectResumeFileFormat(Buffer.alloc(0), "empty.pdf").format).toBe("unsupported");
    expect(MAX_RESUME_UPLOAD_BYTES).toBe(10 * 1024 * 1024);
  });

  it("computes deterministic 0-100 readiness scores", () => {
    const emptyScore = computeResumeReadiness(null);
    expect(emptyScore.score).toBe(0);
    expect(emptyScore.label).toBe("Needs Info");
    expect(emptyScore.missingChecks.length).toBeGreaterThan(0);

    const fullScore = computeResumeReadiness(FULL_RESUME);
    expect(fullScore.score).toBe(100);
    expect(fullScore.label).toBe("ATS Ready");
    expect(fullScore.missingChecks).toHaveLength(0);
  });

  it("builds honest import reports for structured AI vs raw text fallback", () => {
    const cleanReport = buildImportReport(FULL_RESUME, false);
    expect(cleanReport.fallbackUsed).toBe(false);
    expect(cleanReport.experienceCount).toBe(1);
    expect(cleanReport.skillsCount).toBe(5);
    expect(cleanReport.warnings).toHaveLength(0);

    const fallbackReport = buildImportReport(
      {
        ...FULL_RESUME,
        experience: [],
        education: [],
        skills: [],
      },
      true
    );
    expect(fallbackReport.fallbackUsed).toBe(true);
    expect(fallbackReport.warnings[0]).toContain("raw text");
  });

  it("parses Postgres trigger and client resume quota error codes accurately", () => {
    const freeTrigger = parseResumeQuotaError("RESUME_QUOTA_EXCEEDED:free:1");
    expect(freeTrigger.isQuotaError).toBe(true);
    expect(freeTrigger.targetTier).toBe("pro");
    expect(freeTrigger.limit).toBe(1);
    expect(freeTrigger.userMessage).toContain("15 daily AI applies");

    const proTrigger = parseResumeQuotaError("RESUME_QUOTA_EXCEEDED:pro:5");
    expect(proTrigger.isQuotaError).toBe(true);
    expect(proTrigger.targetTier).toBe("unlimited");
    expect(proTrigger.limit).toBe(5);

    const unrelated = parseResumeQuotaError("duplicate key value violates unique constraint");
    expect(unrelated.isQuotaError).toBe(false);
  });

  it("deduplicates strings case-insensitively while preserving first casing", () => {
    expect(deduplicateStrings(["React", "react", " TypeScript ", "TYPESCRIPT", ""])).toEqual([
      "React",
      "TypeScript",
    ]);
  });
});
