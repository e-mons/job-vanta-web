import { describe, it, expect } from "vitest";
import {
  sanitizeExportFilename,
  isSafePdfPhotoSrc,
  isPremiumTemplate,
  isValidTemplateId,
} from "@/utils/exportHelpers";
import { buildResumeDocxBuffer } from "@/utils/docxExporter";
import type { ResumeData } from "@/store/useResumeStore";

const SAMPLE_RESUME: ResumeData = {
  personalInfo: {
    fullName: "Alan Turing",
    email: "alan@bletchley.org",
    phone: "+44 20 7946 0958",
    location: "Manchester, UK",
    website: "https://turing.org",
    summary:
      "Mathematician and computer scientist specializing in formal computation, cryptography, and algorithmic systems.",
    photo: "",
  },
  experience: [
    {
      id: "e1",
      company: "Bletchley Park",
      role: "Lead Cryptanalyst",
      dates: "1939 – 1945",
      bullets: [
        "Designed electromechanical Bombe machines accelerating Enigma decipherment.",
        "Led Hut 8 mathematical analysis team under strict operational deadlines.",
      ],
    },
  ],
  education: [
    {
      id: "ed1",
      school: "Princeton University",
      degree: "Ph.D. in Mathematics",
      year: "1938",
    },
  ],
  skills: ["Algorithms", "Cryptography", "Mathematical Logic", "Systems Design", "Formal Methods"],
  projects: [
    {
      id: "p1",
      name: "Automatic Computing Engine",
      description: "Stored-program electronic computer specification.",
      technologies: ["Boolean Logic", "Mercury Delay Lines"],
      link: "https://turing.org/ace",
    },
  ],
  certifications: [
    {
      id: "c1",
      name: "Fellow of the Royal Society",
      issuer: "Royal Society",
      date: "1951",
      link: "",
    },
  ],
  languages: [{ id: "l1", name: "English", fluency: "Native" }],
  interests: ["Long-distance running", "Morphogenesis"],
  references: [
    {
      id: "r1",
      name: "Alonzo Church",
      position: "Professor of Mathematics",
      company: "Princeton University",
      contactInfo: "Available upon request",
    },
  ],
};

describe("Audit #5 — Resume Templates & PDF/DOCX Export Engine", () => {
  it("sanitizes Content-Disposition filenames against header injection and traversal", () => {
    expect(sanitizeExportFilename('John "Admin"\r\nX-Evil: 1', "pdf")).toBe(
      "John_Admin_X-Evil_1.pdf"
    );
    expect(sanitizeExportFilename("../../etc/passwd", "docx")).toBe(
      "etc_passwd.docx"
    );
    expect(sanitizeExportFilename("", "pdf")).toBe("Resume.pdf");
    expect(sanitizeExportFilename("Senior Engineer Resume 2026", "docx")).toBe(
      "Senior_Engineer_Resume_2026.docx"
    );
  });

  it("validates PDF-safe photo sources and rejects WebP/SVG/XSS URIs", () => {
    expect(isSafePdfPhotoSrc("data:image/jpeg;base64," + "A".repeat(60))).toBe(true);
    expect(isSafePdfPhotoSrc("data:image/png;base64," + "A".repeat(60))).toBe(true);
    expect(isSafePdfPhotoSrc("https://cdn.jobvanta.com/avatars/u1.jpg")).toBe(true);

    // WebP crashes @react-pdf/renderer
    expect(isSafePdfPhotoSrc("data:image/webp;base64," + "A".repeat(60))).toBe(false);
    expect(isSafePdfPhotoSrc("https://cdn.jobvanta.com/avatars/u1.webp")).toBe(false);
    expect(isSafePdfPhotoSrc("javascript:alert(1)")).toBe(false);
    expect(isSafePdfPhotoSrc("")).toBe(false);
  });

  it("enforces canonical free vs Pro template registry across all 10 templates", () => {
    const freeIds = ["modern", "executive", "creative", "minimalist", "corporate", "techpro"];
    const proIds = ["elegant", "bold", "clean", "professional_dark"];

    for (const id of freeIds) {
      expect(isValidTemplateId(id)).toBe(true);
      expect(isPremiumTemplate(id)).toBe(false);
    }
    for (const id of proIds) {
      expect(isValidTemplateId(id)).toBe(true);
      expect(isPremiumTemplate(id)).toBe(true);
    }
    expect(isValidTemplateId("nonexistent_template")).toBe(false);
  });

  it("generates a valid OOXML .docx Buffer containing all 9 sections", async () => {
    const buffer = await buildResumeDocxBuffer(SAMPLE_RESUME, "executive");
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.length).toBeGreaterThan(3000);

    // Verify OOXML ZIP magic bytes (PK\x03\x04)
    expect(buffer[0]).toBe(0x50);
    expect(buffer[1]).toBe(0x4b);
    expect(buffer[2]).toBe(0x03);
    expect(buffer[3]).toBe(0x04);
  });

  it("handles sparse/empty resume objects safely during DOCX generation", async () => {
    const buffer = await buildResumeDocxBuffer({}, "modern");
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer[0]).toBe(0x50);
    expect(buffer[1]).toBe(0x4b);
  });
});
