import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { v4 as uuidv4 } from "uuid";
import {
  callGeminiWithFallback,
  callGeminiWithInlineDataFallback,
} from "@/utils/gemini";
import { createClient } from "@/utils/supabase/server";
import {
  assertAIEnabled,
  isAIKillSwitchError,
} from "@/utils/systemGuard";
import {
  MAX_RESUME_UPLOAD_BYTES,
  MIN_PASTED_RESUME_CHARS,
  MAX_PASTED_RESUME_CHARS,
  detectResumeFileFormat,
  buildImportReport,
  deduplicateStrings,
} from "@/utils/resumeHelpers";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// Per-user sliding window rate limiter (10 parses per 15 minutes)
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 10;
const parseRateBuckets = new Map<string, number[]>();

function checkParseRateLimit(userId: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;
  const timestamps = (parseRateBuckets.get(userId) || []).filter((ts) => ts > windowStart);

  if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
    parseRateBuckets.set(userId, timestamps);
    return { allowed: false, retryAfterSec };
  }

  timestamps.push(now);
  parseRateBuckets.set(userId, timestamps);

  // Prevent unbounded map growth across long-lived processes
  if (parseRateBuckets.size > 2000) {
    for (const [key, list] of parseRateBuckets.entries()) {
      if (list.every((ts) => ts <= windowStart)) {
        parseRateBuckets.delete(key);
      }
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}

const nullableString = z.preprocess(
  (val) => (val === null || val === undefined ? "" : String(val).trim()),
  z.string().default("")
);

const stringArray = z.preprocess((val) => {
  if (!val) return [];
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
  if (typeof val === "string") {
    return val
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}, z.array(z.string()).default([]));

const ExtractedResumeSchema = z.object({
  personalInfo: z
    .object({
      fullName: nullableString,
      email: nullableString,
      phone: nullableString,
      location: nullableString,
      website: nullableString,
      summary: nullableString,
      photo: nullableString.optional(),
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
        id: z.string().optional(),
        company: nullableString,
        role: nullableString,
        dates: nullableString,
        bullets: stringArray,
      })
    )
    .default([]),
  education: z
    .array(
      z.object({
        id: z.string().optional(),
        school: nullableString,
        degree: nullableString,
        year: nullableString.optional(),
        dates: nullableString.optional(),
      })
    )
    .default([]),
  skills: stringArray,
  projects: z
    .array(
      z.object({
        id: z.string().optional(),
        name: nullableString,
        description: nullableString,
        technologies: stringArray,
        link: nullableString.optional(),
      })
    )
    .default([]),
  certifications: z
    .array(
      z.object({
        id: z.string().optional(),
        name: nullableString,
        issuer: nullableString,
        date: nullableString.optional(),
        link: nullableString.optional(),
      })
    )
    .default([]),
  languages: z
    .array(
      z.object({
        id: z.string().optional(),
        name: nullableString,
        fluency: nullableString.default("Fluent"),
      })
    )
    .default([]),
  interests: stringArray,
  references: z
    .array(
      z.object({
        id: z.string().optional(),
        name: nullableString,
        position: nullableString,
        company: nullableString,
        contactInfo: nullableString,
      })
    )
    .default([]),
});

const PARSE_PROMPT = `You are an expert ATS resume parser. Extract the full structured content from this resume accurately and faithfully without inventing or embellishing facts.

Requirements:
- personalInfo: Extract fullName, email, phone, location (city, state/country), website (LinkedIn, GitHub, portfolio, or personal URL), and professional summary.
- experience: Array of ALL work experiences in reverse-chronological order with company name, job title (role), duration/dates (e.g. "Jan 2021 – Mar 2023" or "2019 – Present"), and an array of concise bullet points preserving exact metrics, numbers, and achievements.
- education: Array of ALL education entries with school name, degree/major combined cleanly (e.g. "B.S. in Computer Science"), and graduation year or date range.
- skills: Flat deduplicated array of technical, tool, domain, and core professional skills (do NOT group with category prefixes like "Languages: Python" — split into individual skills).
- projects: Array of personal, academic, or professional projects with name, concise description, technologies used (array of strings), and link/URL if present.
- certifications: Array of certifications or licenses with name, issuer, date/year, and verification link if present.
- languages: Array of spoken/written languages with name and fluency level.
- interests: Array of personal interests or activities if present.
- references: Array of professional references if present (or empty array if none listed / "Available upon request").

Strict Rules:
- NEVER invent, guess, or fabricate companies, roles, dates, metrics, or skills not present in the source resume.
- NEVER return null for any string field — use empty string "" instead.
- If a section or field is absent, return "" or [].
- Return ONLY raw valid JSON. No markdown, no backticks, no code fences, no explanation text.

JSON structure (follow exactly):
{
  "personalInfo": {
    "fullName": "",
    "email": "",
    "phone": "",
    "location": "",
    "website": "",
    "summary": ""
  },
  "experience": [
    {
      "company": "",
      "role": "",
      "dates": "",
      "bullets": [""]
    }
  ],
  "education": [
    {
      "school": "",
      "degree": "",
      "year": ""
    }
  ],
  "skills": [""],
  "projects": [
    {
      "name": "",
      "description": "",
      "technologies": [""],
      "link": ""
    }
  ],
  "certifications": [
    {
      "name": "",
      "issuer": "",
      "date": "",
      "link": ""
    }
  ],
  "languages": [
    {
      "name": "",
      "fluency": ""
    }
  ],
  "interests": [""],
  "references": [
    {
      "name": "",
      "position": "",
      "company": "",
      "contactInfo": ""
    }
  ]
}`;

function parseAndValidate(rawText: string) {
  let cleaned = rawText.trim();
  cleaned = cleaned
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .trim();

  const startIdx = cleaned.indexOf("{");
  const endIdx = cleaned.lastIndexOf("}");
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    cleaned = cleaned.substring(startIdx, endIdx + 1);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    console.error("[Resume Parse] Raw Gemini output:", rawText.substring(0, 500));
    throw new Error(
      "The AI returned invalid JSON. Please try again or paste your resume text directly."
    );
  }

  return ExtractedResumeSchema.parse(parsed);
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  const pdfParseModule: any = await import("pdf-parse");
  if (pdfParseModule.PDFParse) {
    const parser = new pdfParseModule.PDFParse({ data: buffer });
    const result = await parser.getText();
    return (result?.text || "").trim();
  }
  if (typeof pdfParseModule.default === "function") {
    const result = await pdfParseModule.default(buffer);
    return (result?.text || "").trim();
  }
  if (typeof pdfParseModule === "function") {
    const result = await pdfParseModule(buffer);
    return (result?.text || "").trim();
  }
  return "";
}

async function extractDocxText(buffer: Buffer): Promise<string> {
  const mammothModule = await import("mammoth");
  const mammoth = (mammothModule as any).default || mammothModule;
  const result = await mammoth.extractRawText({ buffer });
  return (result?.value || "").trim();
}

export async function POST(req: NextRequest) {
  let buffer: Buffer | null = null;
  let pastedText: string | null = null;
  let originalName = "resume.pdf";
  let storagePath: string | null = null;
  let detectedFormat: "pdf" | "docx" | "txt" | "pasted" = "pdf";

  try {
    // 1. Mandatory authentication (works with Web cookies and Mobile Bearer JWT)
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: "Please sign in to import and parse your resume." },
        { status: 401 }
      );
    }

    // 2. Per-user sliding-window rate limit
    const rateCheck = checkParseRateLimit(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: `Too many resume imports in a short time. Please wait ${Math.ceil(rateCheck.retryAfterSec / 60)} minute(s) and try again.`,
          code: "RATE_LIMITED",
        },
        {
          status: 429,
          headers: { "Retry-After": String(rateCheck.retryAfterSec) },
        }
      );
    }

    // 3. Global AI Kill Switch check BEFORE accepting heavy work or archiving files
    await assertAIEnabled();

    // 4. Parse incoming payload (multipart upload, JSON base64 upload, or JSON pastedText)
    const contentType = req.headers.get("content-type") || "";
    let paramFileType = "";

    if (contentType.includes("application/json")) {
      let body: any;
      try {
        body = await req.json();
      } catch {
        return NextResponse.json(
          { error: "Invalid JSON request body." },
          { status: 400 }
        );
      }

      if (typeof body?.pastedText === "string") {
        const trimmed = body.pastedText.trim();
        if (trimmed.length < MIN_PASTED_RESUME_CHARS) {
          return NextResponse.json(
            {
              error: `Please paste at least ${MIN_PASTED_RESUME_CHARS} characters of your resume content so AI can structure it accurately.`,
            },
            { status: 400 }
          );
        }
        if (trimmed.length > MAX_PASTED_RESUME_CHARS) {
          return NextResponse.json(
            {
              error: `Pasted text is too long (maximum ${MAX_PASTED_RESUME_CHARS.toLocaleString()} characters).`,
            },
            { status: 413 }
          );
        }
        pastedText = trimmed;
        originalName = "Pasted Resume";
        detectedFormat = "pasted";
      } else {
        const { fileBase64, fileName, fileType } = body || {};
        if (!fileBase64 || typeof fileBase64 !== "string") {
          return NextResponse.json(
            { error: "No file content or resume text provided." },
            { status: 400 }
          );
        }

        const cleanedBase64 = fileBase64.includes(",")
          ? fileBase64.split(",")[1]
          : fileBase64;

        // Pre-check estimated decoded byte size before allocating Buffer
        const estimatedBytes = Math.floor((cleanedBase64.length * 3) / 4);
        if (estimatedBytes > MAX_RESUME_UPLOAD_BYTES) {
          return NextResponse.json(
            { error: "File too large. Maximum resume upload size is 10MB." },
            { status: 413 }
          );
        }

        buffer = Buffer.from(cleanedBase64, "base64");
        originalName = fileName || "resume.pdf";
        paramFileType = fileType || "";
      }
    } else {
      const formData = await req.formData();
      const file = formData.get("file") as File | null;
      const paramFileName = (formData.get("fileName") as string | null) || "";
      paramFileType = (formData.get("fileType") as string | null) || "";

      if (!file) {
        return NextResponse.json({ error: "No file provided." }, { status: 400 });
      }

      if (file.size > MAX_RESUME_UPLOAD_BYTES) {
        return NextResponse.json(
          { error: "File too large. Maximum resume upload size is 10MB." },
          { status: 413 }
        );
      }

      const bytes = await file.arrayBuffer();
      buffer = Buffer.from(bytes);
      originalName = paramFileName || file.name || "resume.pdf";
    }

    // 5. Magic-byte validation + optional Storage archive for file uploads
    let archiveMimeType = "application/pdf";
    if (buffer) {
      if (buffer.length === 0) {
        return NextResponse.json(
          { error: "The selected file is empty." },
          { status: 400 }
        );
      }
      if (buffer.length > MAX_RESUME_UPLOAD_BYTES) {
        return NextResponse.json(
          { error: "File too large. Maximum resume upload size is 10MB." },
          { status: 413 }
        );
      }

      const formatResult = detectResumeFileFormat(buffer, originalName, paramFileType);
      if (formatResult.format === "legacy_doc" || formatResult.format === "unsupported") {
        return NextResponse.json(
          { error: formatResult.error, code: formatResult.format.toUpperCase() },
          { status: 415 }
        );
      }

      detectedFormat = formatResult.format;
      archiveMimeType = formatResult.mimeType;

      // Archive original file under the authenticated user's folder (linked via source_file_path)
      try {
        const sanitizedName = originalName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
        const path = `${user.id}/${Date.now()}_${sanitizedName}`;
        const { error: uploadErr } = await supabase.storage
          .from("resumes")
          .upload(path, buffer, {
            contentType: archiveMimeType,
            upsert: false,
          });
        if (!uploadErr) {
          storagePath = path;
        } else {
          console.warn("[Resume Parse] Storage archive skipped:", uploadErr.message);
        }
      } catch (archiveErr: any) {
        console.warn("[Resume Parse] Storage archive exception:", archiveErr?.message);
      }
    }

    // 6. Run AI structured extraction
    let rawText: string;
    const parseTelemetry = { feature: "resume_parse" as const, userId: user.id };

    if (detectedFormat === "pasted" && pastedText) {
      rawText = await callGeminiWithFallback(
        `${PARSE_PROMPT}\n\nResume text to parse:\n${pastedText}`,
        { timeoutMs: 45000, telemetry: parseTelemetry }
      );
    } else if (detectedFormat === "docx" && buffer) {
      const docxText = await extractDocxText(buffer);
      if (!docxText || docxText.length < 20) {
        return NextResponse.json(
          {
            error:
              "Could not extract readable text from this Word document. Please ensure it is not password-protected or image-only.",
          },
          { status: 422 }
        );
      }
      rawText = await callGeminiWithFallback(
        `${PARSE_PROMPT}\n\nResume text to parse:\n${docxText.slice(0, MAX_PASTED_RESUME_CHARS)}`,
        { timeoutMs: 50000, telemetry: parseTelemetry }
      );
    } else if (detectedFormat === "txt" && buffer) {
      const textContent = buffer.toString("utf-8").trim();
      if (textContent.length < 20) {
        return NextResponse.json(
          { error: "The text file contains too little content to parse as a resume." },
          { status: 422 }
        );
      }
      rawText = await callGeminiWithFallback(
        `${PARSE_PROMPT}\n\nResume text to parse:\n${textContent.slice(0, MAX_PASTED_RESUME_CHARS)}`,
        { timeoutMs: 45000, telemetry: parseTelemetry }
      );
    } else if (detectedFormat === "pdf" && buffer) {
      try {
        const base64Data = buffer.toString("base64");
        rawText = await callGeminiWithInlineDataFallback(
          base64Data,
          "application/pdf",
          PARSE_PROMPT,
          { timeoutMs: 50000, telemetry: parseTelemetry }
        );
      } catch (inlineErr: any) {
        if (isAIKillSwitchError(inlineErr)) throw inlineErr;
        console.warn(
          "[Resume Parse] Gemini inline PDF failed, trying pdf-parse text extraction:",
          inlineErr?.message
        );
        const pdfText = await extractPdfText(buffer);
        if (!pdfText || pdfText.length < 20) {
          throw inlineErr;
        }
        rawText = await callGeminiWithFallback(
          `${PARSE_PROMPT}\n\nResume text to parse:\n${pdfText.slice(0, MAX_PASTED_RESUME_CHARS)}`,
          { timeoutMs: 50000, telemetry: parseTelemetry }
        );
      }
    } else {
      return NextResponse.json(
        { error: "Unsupported resume input." },
        { status: 400 }
      );
    }

    const validatedData = parseAndValidate(rawText);

    const finalData = {
      personalInfo: {
        fullName: validatedData.personalInfo.fullName || "",
        email: validatedData.personalInfo.email || "",
        phone: validatedData.personalInfo.phone || "",
        location: validatedData.personalInfo.location || "",
        website: validatedData.personalInfo.website || "",
        summary: validatedData.personalInfo.summary || "",
        photo: validatedData.personalInfo.photo || "",
      },
      experience: validatedData.experience
        .filter((exp) => exp.company || exp.role || exp.bullets.length > 0)
        .map((exp) => ({
          id: exp.id || uuidv4(),
          company: exp.company || "",
          role: exp.role || "",
          dates: exp.dates || "",
          bullets: Array.isArray(exp.bullets)
            ? exp.bullets.map((b) => b.trim()).filter(Boolean)
            : [],
        })),
      education: validatedData.education
        .filter((edu) => edu.school || edu.degree)
        .map((edu) => ({
          id: edu.id || uuidv4(),
          school: edu.school || "",
          degree: edu.degree || "",
          year: edu.year || edu.dates || "",
        })),
      skills: deduplicateStrings(validatedData.skills || []),
      projects: validatedData.projects
        .filter((proj) => proj.name || proj.description)
        .map((proj) => ({
          id: proj.id || uuidv4(),
          name: proj.name || "",
          description: proj.description || "",
          technologies: deduplicateStrings(proj.technologies || []),
          link: proj.link || "",
        })),
      certifications: validatedData.certifications
        .filter((cert) => cert.name || cert.issuer)
        .map((cert) => ({
          id: cert.id || uuidv4(),
          name: cert.name || "",
          issuer: cert.issuer || "",
          date: cert.date || "",
          link: cert.link || "",
        })),
      languages: validatedData.languages
        .filter((lang) => lang.name)
        .map((lang) => ({
          id: lang.id || uuidv4(),
          name: lang.name || "",
          fluency: lang.fluency || "Fluent",
        })),
      interests: deduplicateStrings(validatedData.interests || []),
      references: validatedData.references
        .filter((ref) => ref.name)
        .map((ref) => ({
          id: ref.id || uuidv4(),
          name: ref.name || "",
          position: ref.position || "",
          company: ref.company || "",
          contactInfo: ref.contactInfo || "",
        })),
    };

    const importReport = buildImportReport(finalData, false);

    return NextResponse.json({
      success: true,
      data: finalData,
      storagePath,
      sourceFileName: detectedFormat === "pasted" ? null : originalName,
      fallbackUsed: false,
      importReport,
    });
  } catch (error: any) {
    // NEVER mask the Global AI Kill Switch behind offline text fallback
    if (isAIKillSwitchError(error)) {
      return NextResponse.json(
        {
          error: error.message,
          code: "AI_TEMPORARILY_PAUSED",
        },
        { status: 503 }
      );
    }

    const msg: string = error?.message ?? "Unknown error";
    console.error("[Resume Parse] Error:", { message: msg });

    // Resilient offline fallback ONLY for genuine transient AI failures (never kill-switch or invalid file)
    try {
      let extractedText = "";
      if (detectedFormat === "pasted" && pastedText) {
        extractedText = pastedText;
      } else if (buffer && buffer.length > 0) {
        if (detectedFormat === "docx") {
          extractedText = await extractDocxText(buffer);
        } else if (detectedFormat === "pdf") {
          extractedText = await extractPdfText(buffer);
        } else if (detectedFormat === "txt") {
          extractedText = buffer.toString("utf-8").trim();
        }
      }

      if (extractedText && extractedText.length > 20) {
        console.warn("[Resume Parse] Graceful text fallback activated:", msg);
        const emailMatch = extractedText.match(
          /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/
        );
        const phoneMatch = extractedText.match(
          /(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/
        );
        const lines = extractedText
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);
        const detectedName =
          lines[0] && lines[0].length < 60 && !lines[0].includes("@")
            ? lines[0]
            : originalName.replace(/\.[^/.]+$/, "") || "Imported Resume";

        const fallbackData = {
          personalInfo: {
            fullName: detectedName,
            email: emailMatch ? emailMatch[0] : "",
            phone: phoneMatch ? phoneMatch[0] : "",
            location: "",
            website: "",
            summary: extractedText.substring(0, 1500),
            photo: "",
          },
          experience: [],
          education: [],
          skills: [],
          projects: [],
          certifications: [],
          languages: [],
          interests: [],
          references: [],
        };

        return NextResponse.json({
          success: true,
          data: fallbackData,
          storagePath,
          sourceFileName: detectedFormat === "pasted" ? null : originalName,
          fallbackUsed: true,
          importReport: buildImportReport(fallbackData, true),
        });
      }
    } catch (fallbackErr: any) {
      console.error("[Resume Parse] Text fallback error:", fallbackErr?.message);
    }

    let userMessage = "Failed to parse resume. Please try again.";
    if (
      msg.includes("API key") ||
      msg.includes("unregistered callers") ||
      msg.includes("API_KEY_INVALID")
    ) {
      userMessage = "AI service configuration issue. Please contact support.";
    } else if (
      msg.includes("quota") ||
      msg.includes("rate limit") ||
      msg.includes("RESOURCE_EXHAUSTED") ||
      msg.includes("429")
    ) {
      userMessage = "AI service is temporarily busy. Please wait a moment and try again.";
    } else if (
      msg.includes("fetch failed") ||
      msg.includes("ECONNREFUSED") ||
      msg.includes("network")
    ) {
      userMessage = "Network error reaching the AI service. Please check your connection.";
    } else if (msg.includes("invalid JSON") || msg.includes("JSON")) {
      userMessage =
        "Could not structure data from this file. Try 'Paste Resume Text' for instant results.";
    }

    return NextResponse.json(
      {
        error: userMessage,
        details: process.env.NODE_ENV === "development" ? msg : undefined,
      },
      { status: 500 }
    );
  }
}
