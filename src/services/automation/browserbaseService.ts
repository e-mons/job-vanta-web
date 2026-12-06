import React from "react";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { Browserbase } from "@browserbasehq/sdk";
import puppeteer, { Browser, Page } from "puppeteer-core";
import { renderToBuffer } from "@react-pdf/renderer";
import { initResilientDns } from "@/utils/resilientDns";
import { callGeminiWithFallback } from "@/utils/gemini";
import { isAIKillSwitchError } from "@/utils/systemGuard";
import { ResumeDocument } from "@/components/builder/Preview/ResumeDocument";
import { isValidTemplateId, sanitizeExportFilename } from "@/utils/exportHelpers";
import {
  PlatformType,
  FormFieldDefinition,
  DetectionResult,
  SubmissionResult,
  detectPlatform,
  UserApplicationDetails,
  FieldInputType,
  AutomationExecutionLog,
  getPlatformAutomationCapability,
} from "./types";
import {
  validateSafeExternalJobUrl,
  splitFullName,
  normalizeFieldKeyFromDom,
  detectPageBlockers,
  detectSubmissionOutcome,
  resolveDirectFormUrl,
} from "./applyHelpers";

export * from "./types";
export * from "./applyHelpers";

// Ensure IPv4-first + public DNS fallback for Browserbase endpoints
initResilientDns();

function getBrowserbaseApiKey(): string {
  return process.env.BROWSERBASE_API_KEY?.trim() || "";
}

function getBrowserbaseProjectId(): string {
  return process.env.BROWSERBASE_PROJECT_ID?.trim() || "";
}

/**
 * Check if real Browserbase credentials are configured
 */
export function isBrowserbaseConfigured(): boolean {
  const apiKey = getBrowserbaseApiKey();
  const projectId = getBrowserbaseProjectId();
  return (
    !!apiKey &&
    !!projectId &&
    apiKey !== "your_browserbase_api_key" &&
    projectId !== "your_browserbase_project_id"
  );
}

/**
 * Check if a field represents a sensitive material fact that MUST NEVER be guessed or fabricated
 */
export function isSensitiveFactField(fieldKeyOrLabel: string): boolean {
  if (!fieldKeyOrLabel) return false;
  const k = fieldKeyOrLabel.toLowerCase().replace(/[\s_-]/g, "");

  const sensitiveKeys = [
    "workauth",
    "workauthorization",
    "authorizedtowork",
    "legallyauthorized",
    "righttowork",
    "sponsorship",
    "requiresponsorship",
    "visasponsorship",
    "visa",
    "salary",
    "salaryexpectation",
    "salaryexpectations",
    "desiredsalary",
    "compensation",
    "noticeperiod",
    "startdate",
    "earlieststartdate",
    "relocation",
    "willingtorelocate",
    "relocate",
    "securityclearance",
    "clearance",
    "criminal",
    "felony",
    "backgroundcheck",
    "disability",
    "veteran",
    "demographic",
    "ethnicity",
    "gender",
    "race",
    "voluntarydisclosure",
    "attestation",
  ];

  return sensitiveKeys.some((s) => k.includes(s));
}

/**
 * Safely sanitize user field input strings
 */
export function sanitizeFieldInput(val: any): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "string") return val.trim();
  return String(val).trim();
}

/**
 * Initialize Browserbase SDK client instance
 */
export function getBrowserbaseClient(): Browserbase | null {
  if (!isBrowserbaseConfigured()) return null;
  return new Browserbase({ apiKey: getBrowserbaseApiKey() });
}

/**
 * Create a new Browserbase Session
 */
export async function createBrowserbaseSession(): Promise<{
  sessionId: string;
  connectUrl?: string;
}> {
  if (!isBrowserbaseConfigured()) {
    throw new Error(
      "Browserbase automation credentials (BROWSERBASE_API_KEY / BROWSERBASE_PROJECT_ID) are not configured on the server."
    );
  }

  const projectId = getBrowserbaseProjectId();
  const apiKey = getBrowserbaseApiKey();

  try {
    const bb = getBrowserbaseClient();
    if (bb) {
      const session = await bb.sessions.create({ projectId });
      return {
        sessionId: session.id,
        connectUrl: session.connectUrl,
      };
    }
  } catch (err: any) {
    console.warn("[Browserbase] SDK session creation failed, trying REST API:", err.message);
    try {
      const res = await fetch("https://api.browserbase.com/v1/sessions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-BB-API-Key": apiKey,
        },
        body: JSON.stringify({ projectId }),
      });

      if (res.ok) {
        const data = await res.json();
        return {
          sessionId: data.id,
          connectUrl: data.connectUrl,
        };
      }
    } catch (restErr: any) {
      console.warn("[Browserbase] REST fallback also failed:", restErr.message);
    }
  }

  throw new Error(
    "Browserbase session creation failed: cloud browser API is temporarily unreachable."
  );
}

/**
 * Cleanly release a Browserbase session so it is marked COMPLETED instead of TIMED_OUT
 */
export async function releaseBrowserbaseSession(sessionId: string): Promise<void> {
  if (
    !isBrowserbaseConfigured() ||
    !sessionId ||
    sessionId.startsWith("bb_sess_") ||
    sessionId.startsWith("bb_scan_")
  ) {
    return;
  }
  try {
    const bb = getBrowserbaseClient();
    if (bb) {
      await bb.sessions.update(sessionId, {
        status: "REQUEST_RELEASE",
        projectId: getBrowserbaseProjectId(),
      });
    }
  } catch (err: any) {
    console.warn(`[Browserbase] Session release warning for ${sessionId}:`, err.message);
  }
}

function createLog(
  stage: string,
  message: string,
  level: AutomationExecutionLog["level"] = "info"
): AutomationExecutionLog {
  return {
    timestamp: new Date().toISOString(),
    stage,
    message,
    level,
  };
}

async function connectPuppeteer(connectUrl: string, sessionId: string): Promise<Browser> {
  let lastErr: any;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await puppeteer.connect({ browserWSEndpoint: connectUrl });
    } catch (err: any) {
      lastErr = err;
      console.warn(
        `[Browserbase] Connect attempt ${attempt}/3 failed for ${sessionId}: ${err.message}`
      );
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }
  throw new Error(
    `Could not connect to cloud browser session ${sessionId}: ${lastErr?.message || "connection error"}`
  );
}

async function capturePageSnapshot(page: Page, httpStatus?: number) {
  const url = page.url();
  const title = await page.title().catch(() => "");
  const dom = await page.evaluate(() => {
    const bodyText = (document.body?.innerText || "").slice(0, 12000);
    const hasCaptchaIframe = Boolean(
      document.querySelector(
        "iframe[src*='recaptcha'], iframe[src*='hcaptcha'], iframe[src*='turnstile'], .g-recaptcha, .h-captcha, #cf-turnstile"
      )
    );
    const hasPasswordInput = Boolean(
      document.querySelector("input[type='password']:not([disabled])")
    );
    const visibleInputs = Array.from(
      document.querySelectorAll("input, textarea, select")
    ).filter((el) => {
      const h = el as HTMLElement;
      const type = ((el as HTMLInputElement).type || "").toLowerCase();
      if (type === "hidden" || type === "submit" || type === "button" || type === "search") {
        return false;
      }
      const style = window.getComputedStyle(h);
      return style.display !== "none" && style.visibility !== "hidden";
    });
    const hasApplicationForm =
      visibleInputs.length >= 2 &&
      visibleInputs.some((el) => {
        const inp = el as HTMLInputElement;
        const meta = `${inp.name} ${inp.id} ${inp.type} ${inp.placeholder || ""}`.toLowerCase();
        return (
          inp.type === "file" ||
          meta.includes("email") ||
          meta.includes("name") ||
          meta.includes("resume") ||
          meta.includes("phone")
        );
      });
    return { bodyText, hasCaptchaIframe, hasPasswordInput, hasApplicationForm };
  });

  return {
    url,
    title,
    httpStatus,
    ...dom,
  };
}

/**
 * Clicks an ATS "Apply for this job" tab/button if the application form is initially collapsed.
 */
async function revealApplicationFormIfCollapsed(page: Page, platform: PlatformType): Promise<boolean> {
  const clicked = await page.evaluate((plat: string) => {
    const specificSelectors =
      plat === "workable"
        ? ['button[data-ui="overview-apply-now"]', 'a[data-ui="overview-apply-now"]', 'a[href*="/apply"]']
        : plat === "greenhouse"
          ? ["#apply_button", 'button[id*="apply"]', 'a[href="#app"]']
          : plat === "lever"
            ? ['a.postings-btn[href*="/apply"]', 'a[href*="/apply"]']
            : ['a[href*="/apply"]', 'button[data-qa="apply-button"]'];

    for (const sel of specificSelectors) {
      const el = document.querySelector(sel) as HTMLElement | null;
      if (el && el.offsetParent !== null) {
        el.click();
        return true;
      }
    }

    const candidates = Array.from(document.querySelectorAll("button, a"));
    for (const el of candidates) {
      const h = el as HTMLElement;
      if (h.offsetParent === null) continue;
      const text = (h.innerText || "").trim();
      if (/^apply(\s+for\s+this\s+(job|role|position)|\s+now)?$/i.test(text)) {
        h.click();
        return true;
      }
    }
    return false;
  }, platform);

  if (clicked) {
    await new Promise((r) => setTimeout(r, 2000));
  }
  return clicked;
}

interface ScrapedRawField {
  label: string;
  name: string;
  id: string;
  placeholder: string;
  tagName: string;
  inputType: string;
  required: boolean;
  options: string[];
}

async function scrapeVisibleFormFields(page: Page): Promise<ScrapedRawField[]> {
  return page.evaluate(() => {
    const getLabelText = (el: HTMLElement): string => {
      const id = el.getAttribute("id");
      if (id) {
        const explicit = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (explicit?.textContent?.trim()) return explicit.textContent.trim();
      }
      const wrapping = el.closest("label");
      if (wrapping?.textContent?.trim()) return wrapping.textContent.trim();

      const ariaLabel = el.getAttribute("aria-label");
      if (ariaLabel?.trim()) return ariaLabel.trim();

      const labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy) {
        const ref = document.getElementById(labelledBy);
        if (ref?.textContent?.trim()) return ref.textContent.trim();
      }

      const container = el.closest(".field, .form-field, .application-question, fieldset, [role='group'], div");
      const nearbyLabel = container?.querySelector("label, legend");
      if (nearbyLabel?.textContent?.trim()) return nearbyLabel.textContent.trim();

      return el.getAttribute("placeholder") || el.getAttribute("name") || id || "";
    };

    // Prefer dedicated application form if present
    const formScope =
      document.querySelector(
        "form#application_form, form[action*='apply'], form[action*='application'], form[data-ui='application-form'], main form, form"
      ) || document.body;

    const elements = Array.from(formScope.querySelectorAll("input, textarea, select"));
    const results: ScrapedRawField[] = [];
    const seenRadioNames = new Set<string>();

    for (const el of elements) {
      const h = el as HTMLElement;
      const tagName = el.tagName.toLowerCase();
      const input = el as HTMLInputElement;
      const inputType = tagName === "input" ? (input.type || "text").toLowerCase() : tagName;

      if (
        inputType === "hidden" ||
        inputType === "submit" ||
        inputType === "button" ||
        inputType === "reset" ||
        inputType === "search" ||
        inputType === "password" ||
        input.disabled
      ) {
        continue;
      }

      // Allow file inputs even if styled visually hidden (common on ATS drag-and-drop dropzones)
      const style = window.getComputedStyle(h);
      if (inputType !== "file" && (style.display === "none" || style.visibility === "hidden")) {
        continue;
      }

      if (inputType === "radio") {
        const groupName = input.name || "";
        if (!groupName || seenRadioNames.has(groupName)) continue;
        seenRadioNames.add(groupName);
        const radios = Array.from(
          formScope.querySelectorAll(`input[type="radio"][name="${CSS.escape(groupName)}"]`)
        ) as HTMLInputElement[];
        const options = radios
          .map((r) => {
            const rLabel = r.closest("label")?.textContent?.trim() || r.value;
            return (rLabel || "").trim();
          })
          .filter(Boolean);
        const groupContainer = input.closest("fieldset, .field, .application-question, div");
        const groupLabel =
          groupContainer?.querySelector("legend, label, .label")?.textContent?.trim() || groupName;
        const required =
          radios.some((r) => r.required || r.getAttribute("aria-required") === "true") ||
          groupLabel.includes("*");

        results.push({
          label: groupLabel.replace(/\s*\*\s*$/, "").trim(),
          name: groupName,
          id: input.id || "",
          placeholder: "",
          tagName: "radio",
          inputType: "radio",
          required,
          options,
        });
        continue;
      }

      const rawLabel = getLabelText(h).replace(/\s+/g, " ").trim();
      if (!rawLabel && !input.name && !input.id && inputType !== "file") continue;

      const required =
        Boolean((input as any).required) ||
        el.getAttribute("aria-required") === "true" ||
        rawLabel.includes("*");

      let options: string[] = [];
      if (tagName === "select") {
        const selectEl = el as HTMLSelectElement;
        options = Array.from(selectEl.options)
          .map((o) => (o.text || o.value || "").trim())
          .filter((o) => o && !/^(select|choose|--|please select)/i.test(o));
      }

      results.push({
        label: rawLabel.replace(/\s*\*\s*$/, "").trim() || input.name || input.id || "Resume / CV",
        name: input.name || "",
        id: input.id || "",
        placeholder: input.getAttribute("placeholder") || "",
        tagName,
        inputType,
        required,
        options,
      });
    }

    return results;
  });
}

function mapRawTypeToFieldInputType(raw: ScrapedRawField): FieldInputType {
  if (raw.inputType === "file") return "file";
  if (raw.inputType === "email") return "email";
  if (raw.inputType === "tel") return "tel";
  if (raw.inputType === "number") return "number";
  if (raw.inputType === "date") return "date";
  if (raw.tagName === "textarea") return "textarea";
  if (raw.tagName === "select" || raw.tagName === "radio") {
    const normalizedOpts = raw.options.map((o) => o.toLowerCase());
    if (
      normalizedOpts.length === 2 &&
      normalizedOpts.includes("yes") &&
      normalizedOpts.includes("no")
    ) {
      return "yes_no";
    }
    return raw.options.length > 0 ? "choice" : "select";
  }
  return "text";
}

function buildResolvedCandidateValues(params: {
  resumeData: any;
  userAppDetails?: UserApplicationDetails | null;
  filledFields?: Record<string, string>;
}): Record<string, string> {
  const personal = params.resumeData?.personalInfo || {};
  const filled = params.filledFields || {};
  const details = params.userAppDetails;
  const customSaved = details?.custom_answers || {};

  const fullName = sanitizeFieldInput(filled.fullName || personal.fullName || "");
  const split = splitFullName(fullName);

  const website = sanitizeFieldInput(personal.website || "");
  const linkedinFromResume = website.toLowerCase().includes("linkedin") ? website : "";
  const githubFromResume = website.toLowerCase().includes("github") ? website : "";

  const base: Record<string, string> = {
    fullName,
    firstName: sanitizeFieldInput(filled.firstName || split.firstName),
    lastName: sanitizeFieldInput(filled.lastName || split.lastName),
    email: sanitizeFieldInput(filled.email || personal.email || ""),
    phone: sanitizeFieldInput(filled.phone || details?.phone_number || personal.phone || ""),
    location: sanitizeFieldInput(filled.location || personal.location || ""),
    linkedin: sanitizeFieldInput(filled.linkedin || customSaved.linkedin || linkedinFromResume),
    github: sanitizeFieldInput(filled.github || customSaved.github || githubFromResume),
    portfolio: sanitizeFieldInput(filled.portfolio || customSaved.portfolio || website),
    // Truth Lock: sensitive material facts MUST come strictly from explicit candidate answers
    workAuthorization: sanitizeFieldInput(filled.workAuthorization || details?.work_authorization || ""),
    sponsorship: sanitizeFieldInput(filled.sponsorship || details?.requires_sponsorship || ""),
    noticePeriod: sanitizeFieldInput(filled.noticePeriod || details?.notice_period || ""),
    salaryExpectation: sanitizeFieldInput(filled.salaryExpectation || details?.salary_expectation || ""),
    willingToRelocate: sanitizeFieldInput(filled.willingToRelocate || details?.willing_to_relocate || ""),
  };

  // Merge saved custom_answers and per-application filledFields (filledFields win)
  for (const [k, v] of Object.entries(customSaved)) {
    if (!base[k]) {
      base[k] = sanitizeFieldInput(v);
    }
  }
  for (const [k, v] of Object.entries(filled)) {
    const clean = sanitizeFieldInput(v);
    if (clean) {
      base[k] = clean;
    }
  }

  return base;
}

/**
 * Generates a real resume PDF on disk from the candidate's resume data for `<input type="file">` upload.
 */
async function renderResumeToTempPdfFile(params: {
  resumeData: any;
  templateId?: string | null;
  resumeTitle?: string | null;
  applicationId: string;
}): Promise<{ filePath: string; cleanupDir: string }> {
  const safeTemplate =
    params.templateId && isValidTemplateId(params.templateId) ? params.templateId : "modern";
  const candidateName =
    params.resumeData?.personalInfo?.fullName || params.resumeTitle || "Candidate_Resume";
  const fileName = sanitizeExportFilename(candidateName, "pdf");

  const cleanupDir = await fs.mkdtemp(
    path.join(os.tmpdir(), `jobvanta-resume-${params.applicationId.slice(0, 8)}-`)
  );
  const filePath = path.join(cleanupDir, fileName);

  const buffer = await renderToBuffer(
    React.createElement(ResumeDocument, {
      data: params.resumeData,
      templateId: safeTemplate,
    }) as React.ReactElement<any>
  );

  await fs.writeFile(filePath, buffer);
  return { filePath, cleanupDir };
}

/**
 * Detect required form fields by inspecting the LIVE employer application page in Browserbase.
 * CRITICAL RULE: NEVER FABRICATE MATERIAL USER FACTS (Work auth, sponsorship, notice period, etc.)
 * and NEVER fabricate a fake scan when Browserbase is unavailable or the page is blocked.
 */
export async function detectApplicationFormFields(params: {
  jobUrl: string;
  resumeData: any;
  userAppDetails?: UserApplicationDetails | null;
  filledFields?: Record<string, string>;
}): Promise<DetectionResult> {
  const { jobUrl, resumeData = {}, userAppDetails = null, filledFields = {} } = params;
  const logs: AutomationExecutionLog[] = [];

  const urlCheck = validateSafeExternalJobUrl(jobUrl);
  const platform = detectPlatform(jobUrl);
  if (!urlCheck.valid) {
    return {
      platform,
      sessionId: "",
      detectedFields: [],
      missingFields: [],
      readyToSubmit: false,
      failedReason: urlCheck.error || "Invalid job application URL.",
      executionLogs: [createLog("validate", urlCheck.error || "Invalid URL", "error")],
    };
  }

  const capability = getPlatformAutomationCapability(urlCheck.normalizedUrl);
  if (!capability.canAutoApply) {
    logs.push(createLog("capability", capability.reason, "warning"));
    return {
      platform,
      sessionId: "",
      detectedFields: [],
      missingFields: [],
      readyToSubmit: false,
      actionRequiredReason: capability.reason,
      executionLogs: logs,
    };
  }

  if (!isBrowserbaseConfigured()) {
    const errMsg =
      "Automated cloud browser credentials are not configured on this server. Please apply directly on the employer's official job page.";
    logs.push(createLog("config", errMsg, "error"));
    return {
      platform,
      sessionId: "",
      detectedFields: [],
      missingFields: [],
      readyToSubmit: false,
      failedReason: errMsg,
      executionLogs: logs,
    };
  }

  const targetUrl = resolveDirectFormUrl(urlCheck.normalizedUrl, platform);
  let liveSessionId = "";
  let browser: Browser | null = null;

  try {
    logs.push(createLog("session", `Starting cloud browser inspection for ${platform.toUpperCase()}...`));
    const session = await createBrowserbaseSession();
    liveSessionId = session.sessionId;
    if (!session.connectUrl) {
      throw new Error("Cloud browser session did not return a connect URL.");
    }

    browser = await connectPuppeteer(session.connectUrl, liveSessionId);
    const pages = await browser.pages();
    const page = pages[0] || (await browser.newPage());

    logs.push(createLog("navigate", `Loading employer form at ${targetUrl}`));
    const response = await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
      timeout: 25000,
    });
    await new Promise((r) => setTimeout(r, 1800));

    const httpStatus = response?.status();
    let snapshot = await capturePageSnapshot(page, httpStatus);
    let blocker = detectPageBlockers(snapshot);

    if (blocker.blocked) {
      logs.push(createLog("blocker", blocker.reason || "Blocked", "warning"));
      return {
        platform,
        sessionId: liveSessionId,
        detectedFields: [],
        missingFields: [],
        readyToSubmit: false,
        actionRequiredReason: blocker.statusTarget === "action_required" ? blocker.reason : null,
        failedReason: blocker.statusTarget === "failed" ? blocker.reason : null,
        resolvedApplyUrl: snapshot.url,
        executionLogs: logs,
      };
    }

    // Reveal form if collapsed behind an "Apply for this job" button
    if (!snapshot.hasApplicationForm) {
      const revealed = await revealApplicationFormIfCollapsed(page, platform);
      if (revealed) {
        logs.push(createLog("navigate", "Opened employer application form section."));
        snapshot = await capturePageSnapshot(page);
        blocker = detectPageBlockers(snapshot);
        if (blocker.blocked) {
          logs.push(createLog("blocker", blocker.reason || "Blocked after opening form", "warning"));
          return {
            platform,
            sessionId: liveSessionId,
            detectedFields: [],
            missingFields: [],
            readyToSubmit: false,
            actionRequiredReason: blocker.statusTarget === "action_required" ? blocker.reason : null,
            failedReason: blocker.statusTarget === "failed" ? blocker.reason : null,
            resolvedApplyUrl: snapshot.url,
            executionLogs: logs,
          };
        }
      }
    }

    const rawFields = await scrapeVisibleFormFields(page);
    if (rawFields.length === 0) {
      const noFormMsg =
        "No direct application form was detected on this employer page. Please open the listing to apply manually.";
      logs.push(createLog("inspect", noFormMsg, "warning"));
      return {
        platform,
        sessionId: liveSessionId,
        detectedFields: [],
        missingFields: [],
        readyToSubmit: false,
        actionRequiredReason: noFormMsg,
        resolvedApplyUrl: snapshot.url,
        executionLogs: logs,
      };
    }

    const resolvedValues = buildResolvedCandidateValues({
      resumeData,
      userAppDetails,
      filledFields,
    });

    const detectedFields: FormFieldDefinition[] = [];
    const missingFields: FormFieldDefinition[] = [];
    const seenKeys = new Set<string>();

    for (const raw of rawFields) {
      // Skip privacy/consent checkboxes from missing-field prompts unless non-consent
      if (raw.inputType === "checkbox") {
        continue;
      }

      const norm = normalizeFieldKeyFromDom({
        label: raw.label,
        name: raw.name,
        id: raw.id,
        placeholder: raw.placeholder,
        inputType: raw.inputType,
      });

      if (seenKeys.has(norm.fieldKey)) continue;
      seenKeys.add(norm.fieldKey);

      const fieldDef: FormFieldDefinition = {
        fieldKey: norm.fieldKey,
        label: raw.label,
        type: mapRawTypeToFieldInputType(raw),
        required: raw.required,
        options: raw.options.length > 0 ? raw.options : undefined,
        reusable: norm.reusable,
        domName: raw.name || undefined,
        domId: raw.id || undefined,
      };
      detectedFields.push(fieldDef);

      // Resume file inputs are fulfilled automatically from the candidate's PDF resume
      if (fieldDef.fieldKey === "resumeFile" || fieldDef.type === "file") {
        continue;
      }

      const knownValue =
        resolvedValues[fieldDef.fieldKey] ||
        (raw.name ? resolvedValues[raw.name] : "") ||
        "";

      if (fieldDef.required && !knownValue.trim()) {
        missingFields.push({
          ...fieldDef,
          value: "",
        });
      }
    }

    logs.push(
      createLog(
        "inspect",
        `Inspected ${detectedFields.length} live form fields (${missingFields.length} required details needed).`,
        missingFields.length > 0 ? "warning" : "success"
      )
    );

    return {
      platform,
      sessionId: liveSessionId,
      detectedFields,
      missingFields,
      readyToSubmit: missingFields.length === 0,
      actionRequiredReason: null,
      resolvedApplyUrl: snapshot.url,
      executionLogs: logs,
    };
  } catch (err: any) {
    const errMsg = err?.message || "Failed to inspect employer application form.";
    logs.push(createLog("error", errMsg, "error"));
    return {
      platform,
      sessionId: liveSessionId,
      detectedFields: [],
      missingFields: [],
      readyToSubmit: false,
      failedReason: errMsg,
      executionLogs: logs,
    };
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    if (liveSessionId) {
      await releaseBrowserbaseSession(liveSessionId);
    }
  }
}

/**
 * Intelligent Smart-Answer via canonical Gemini fallback utility for non-sensitive freeform context questions.
 * NEVER used to fabricate sensitive material facts (work auth, sponsorship, salary, notice, legal attestations).
 */
export async function smartAnswerQuestion(
  question: string,
  options: string[] | undefined,
  resumeData: any
): Promise<string> {
  if (!question || isSensitiveFactField(question)) {
    return "";
  }

  try {
    const context = `
Candidate Resume Context:
Name: ${resumeData?.personalInfo?.fullName || "Candidate"}
Role/Experience: ${JSON.stringify(resumeData?.experience || []).slice(0, 500)}
Skills: ${(resumeData?.skills || []).join(", ")}
Location: ${resumeData?.personalInfo?.location || ""}
Summary: ${resumeData?.personalInfo?.summary || ""}
`;

    const prompt = `
You are an honest job applicant assistant helping answer a non-sensitive screening question strictly from the candidate's verified resume.
${context}

Application Question: "${question}"
${options && options.length > 0 ? `Multiple Choice Options:\n${options.map((o, i) => `${i + 1}. ${o}`).join("\n")}` : ""}

Rules:
- Use ONLY facts explicitly supported by the candidate resume context above.
- Never fabricate degrees, certifications, metrics, employers, or legal/work-authorization facts.
- If the resume does not contain enough information to answer truthfully, respond with an empty string.
- If multiple choice, respond ONLY with the exact matching option string.
- If free text, respond concisely (1-2 sentences maximum) with no quotes or preamble.
`;

    const text = (await callGeminiWithFallback(prompt, { timeoutMs: 15000 })).trim();
    if (!text) return "";

    if (options && options.length > 0) {
      const match = options.find(
        (o) =>
          o.toLowerCase() === text.toLowerCase() ||
          text.toLowerCase().includes(o.toLowerCase())
      );
      return match || "";
    }
    return text;
  } catch (err: any) {
    if (isAIKillSwitchError(err)) throw err;
    console.warn("[Browserbase] Gemini smart-answer skipped:", err?.message || err);
    return "";
  }
}

/**
 * Real E2E Form Fill, Resume PDF Upload, Submit Click & Strict Confirmation Verification.
 * ZERO FALSE POSITIVES: Never marks `success: true` / `verifiedSubmission: true` unless the employer
 * page returns affirmative confirmation with zero validation errors.
 */
export async function fillAndSubmitApplication(params: {
  jobUrl: string;
  sessionId?: string;
  resumeData: any;
  resumeTemplateId?: string | null;
  resumeTitle?: string | null;
  userAppDetails?: UserApplicationDetails | null;
  filledFields?: Record<string, string>;
  applicationId: string;
}): Promise<SubmissionResult> {
  const {
    jobUrl,
    resumeData,
    resumeTemplateId,
    resumeTitle,
    userAppDetails,
    filledFields = {},
    applicationId,
  } = params;
  const logs: AutomationExecutionLog[] = [];

  const urlCheck = validateSafeExternalJobUrl(jobUrl);
  const platform = detectPlatform(jobUrl);
  if (!urlCheck.valid) {
    return {
      success: false,
      verifiedSubmission: false,
      sessionId: "",
      error: urlCheck.error || "Invalid job application URL.",
      executionLogs: [createLog("validate", urlCheck.error || "Invalid URL", "error")],
    };
  }

  const capability = getPlatformAutomationCapability(urlCheck.normalizedUrl);
  if (!capability.canAutoApply) {
    logs.push(createLog("capability", capability.reason, "warning"));
    return {
      success: false,
      verifiedSubmission: false,
      sessionId: "",
      actionRequired: true,
      actionRequiredReason: capability.reason,
      executionLogs: logs,
    };
  }

  if (!isBrowserbaseConfigured()) {
    const errMsg =
      "Browserbase automation credentials (BROWSERBASE_API_KEY / BROWSERBASE_PROJECT_ID) are not configured on the server. Please apply directly on the employer's official job page.";
    logs.push(createLog("config", errMsg, "error"));
    return {
      success: false,
      verifiedSubmission: false,
      sessionId: "",
      error: errMsg,
      executionLogs: logs,
    };
  }

  const resolvedValues = buildResolvedCandidateValues({
    resumeData,
    userAppDetails,
    filledFields,
  });

  const targetUrl = resolveDirectFormUrl(urlCheck.normalizedUrl, platform);
  let liveSessionId = "";
  let browser: Browser | null = null;
  let tempPdfDir: string | null = null;
  let tempPdfPath: string | null = null;

  try {
    // 1. Render candidate's real resume PDF for ATS file upload
    if (resumeData && Object.keys(resumeData).length > 0) {
      try {
        const rendered = await renderResumeToTempPdfFile({
          resumeData,
          templateId: resumeTemplateId,
          resumeTitle,
          applicationId,
        });
        tempPdfPath = rendered.filePath;
        tempPdfDir = rendered.cleanupDir;
        logs.push(createLog("resume", "Generated PDF resume attachment for employer upload.", "info"));
      } catch (pdfErr: any) {
        logs.push(
          createLog(
            "resume",
            `Could not render resume PDF attachment: ${pdfErr?.message || "unknown error"}`,
            "warning"
          )
        );
      }
    }

    // 2. Open fresh Browserbase cloud browser session
    const session = await createBrowserbaseSession();
    liveSessionId = session.sessionId;
    if (!session.connectUrl) {
      return {
        success: false,
        verifiedSubmission: false,
        sessionId: liveSessionId,
        error: "No connectUrl returned by Browserbase session.",
        executionLogs: logs,
      };
    }

    browser = await connectPuppeteer(session.connectUrl, liveSessionId);
    const pages = await browser.pages();
    const page = pages[0] || (await browser.newPage());

    logs.push(createLog("navigate", `Navigating cloud browser to ${targetUrl}`));
    const response = await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
      timeout: 25000,
    });
    await new Promise((r) => setTimeout(r, 1800));

    const httpStatus = response?.status();
    let snapshot = await capturePageSnapshot(page, httpStatus);
    let blocker = detectPageBlockers(snapshot);

    if (blocker.blocked) {
      logs.push(createLog("blocker", blocker.reason || "Blocked on load", "warning"));
      return {
        success: false,
        verifiedSubmission: false,
        sessionId: liveSessionId,
        actionRequired: blocker.statusTarget === "action_required",
        actionRequiredReason: blocker.statusTarget === "action_required" ? blocker.reason || undefined : undefined,
        error: blocker.statusTarget === "failed" ? blocker.reason || undefined : undefined,
        executionLogs: logs,
      };
    }

    if (!snapshot.hasApplicationForm) {
      const revealed = await revealApplicationFormIfCollapsed(page, platform);
      if (revealed) {
        logs.push(createLog("navigate", "Revealed employer application form."));
        snapshot = await capturePageSnapshot(page);
        blocker = detectPageBlockers(snapshot);
        if (blocker.blocked) {
          logs.push(createLog("blocker", blocker.reason || "Blocked after reveal", "warning"));
          return {
            success: false,
            verifiedSubmission: false,
            sessionId: liveSessionId,
            actionRequired: blocker.statusTarget === "action_required",
            actionRequiredReason:
              blocker.statusTarget === "action_required" ? blocker.reason || undefined : undefined,
            error: blocker.statusTarget === "failed" ? blocker.reason || undefined : undefined,
            executionLogs: logs,
          };
        }
      }
    }

    // 3. Upload real PDF resume to `<input type="file">`
    let resumeUploaded = false;
    let hasRequiredFileInput = false;
    const fileInputHandles = await page.$$('input[type="file"]');
    for (const handle of fileInputHandles) {
      const meta = await handle.evaluate((el) => {
        const inp = el as HTMLInputElement;
        const label =
          (inp.id && document.querySelector(`label[for="${CSS.escape(inp.id)}"]`)?.textContent) ||
          inp.closest("label")?.textContent ||
          inp.getAttribute("aria-label") ||
          "";
        const combined = `${inp.name} ${inp.id} ${label}`.toLowerCase();
        const isCoverLetter = combined.includes("cover");
        const isRequired = Boolean(inp.required || inp.getAttribute("aria-required") === "true");
        return { combined, isCoverLetter, isRequired };
      });

      if (meta.isCoverLetter) continue;
      if (meta.isRequired) hasRequiredFileInput = true;

      if (tempPdfPath && !resumeUploaded) {
        try {
          await handle.uploadFile(tempPdfPath);
          const count = await handle.evaluate((el) => (el as HTMLInputElement).files?.length || 0);
          if (count > 0) {
            resumeUploaded = true;
            logs.push(createLog("resume", "Attached PDF resume to employer form.", "success"));
          }
        } catch (uploadErr: any) {
          logs.push(
            createLog(
              "resume",
              `Resume file upload error: ${uploadErr?.message || "upload failed"}`,
              "warning"
            )
          );
        }
      }
    }

    if (hasRequiredFileInput && !resumeUploaded) {
      const reason =
        "Could not attach your resume PDF to the employer's required upload field. Please apply directly on the employer page.";
      logs.push(createLog("resume", reason, "warning"));
      return {
        success: false,
        verifiedSubmission: false,
        sessionId: liveSessionId,
        actionRequired: true,
        actionRequiredReason: reason,
        executionLogs: logs,
      };
    }

    // 4. React/Vue/Angular-safe form filling
    const fillReport = await page.evaluate((values: Record<string, string>) => {
      const setNativeValue = (
        el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
        value: string
      ) => {
        const proto =
          el instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : el instanceof HTMLSelectElement
              ? HTMLSelectElement.prototype
              : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter) {
          setter.call(el, value);
        } else {
          el.value = value;
        }
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        el.dispatchEvent(new Event("blur", { bubbles: true }));
      };

      const getLabelText = (el: HTMLElement): string => {
        const id = el.getAttribute("id");
        if (id) {
          const explicit = document.querySelector(`label[for="${CSS.escape(id)}"]`);
          if (explicit?.textContent?.trim()) return explicit.textContent.trim();
        }
        const wrapping = el.closest("label");
        if (wrapping?.textContent?.trim()) return wrapping.textContent.trim();
        const ariaLabel = el.getAttribute("aria-label");
        if (ariaLabel?.trim()) return ariaLabel.trim();
        const container = el.closest(".field, .form-field, .application-question, fieldset, div");
        const nearbyLabel = container?.querySelector("label, legend");
        if (nearbyLabel?.textContent?.trim()) return nearbyLabel.textContent.trim();
        return el.getAttribute("placeholder") || el.getAttribute("name") || id || "";
      };

      const resolveValueForElement = (label: string, name: string, id: string, inputType: string): string => {
        const combined = `${label} ${name} ${id}`.toLowerCase();
        if (name && values[name]) return values[name];
        if (id && values[id]) return values[id];

        const customSlug = `custom_${(label || name || id)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 48)}`;
        if (values[customSlug]) return values[customSlug];

        if (/(first[\s_-]*name|given[\s_-]*name|fname)/i.test(combined)) return values.firstName || "";
        if (/(last[\s_-]*name|family[\s_-]*name|surname|lname)/i.test(combined)) return values.lastName || "";
        if (
          /(full[\s_-]*name|your[\s_-]*name|candidate[\s_-]*name|^name$)/i.test(combined) &&
          !/(company|employer|school|university|user|reference)/i.test(combined)
        ) {
          return values.fullName || "";
        }
        if (inputType === "email" || /\be[\s_-]?mail\b/i.test(combined)) return values.email || "";
        if (inputType === "tel" || /(phone|mobile|telephone|cell)/i.test(combined)) return values.phone || "";
        if (/(linkedin)/i.test(combined)) return values.linkedin || "";
        if (/(github)/i.test(combined)) return values.github || "";
        if (/(portfolio|personal[\s_-]*website|\bwebsite\b)/i.test(combined)) return values.portfolio || "";
        if (/(current[\s_-]*location|city|where are you located|location)/i.test(combined) && !/(relocat)/i.test(combined)) {
          return values.location || "";
        }
        if (/(authorized to work|legally authorized|work authorization|right to work|eligible to work)/i.test(combined)) {
          return values.workAuthorization || "";
        }
        if (/(visa|sponsorship|require sponsorship|need sponsorship)/i.test(combined)) {
          return values.sponsorship || "";
        }
        if (/(notice period|earliest start|start date|when can you start|availability)/i.test(combined)) {
          return values.noticePeriod || "";
        }
        if (/(salary|compensation|desired pay|expected pay|pay range|hourly rate)/i.test(combined)) {
          return values.salaryExpectation || "";
        }
        if (/(relocat)/i.test(combined)) return values.willingToRelocate || "";
        return "";
      };

      const formScope =
        document.querySelector(
          "form#application_form, form[action*='apply'], form[action*='application'], form[data-ui='application-form'], main form, form"
        ) || document.body;

      let filledCount = 0;
      const unfilledRequiredLabels: string[] = [];

      const elements = Array.from(formScope.querySelectorAll("input, textarea, select"));
      const handledRadioGroups = new Set<string>();

      for (const el of elements) {
        const h = el as HTMLElement;
        const tag = el.tagName.toLowerCase();
        const inp = el as HTMLInputElement;
        const inputType = tag === "input" ? (inp.type || "text").toLowerCase() : tag;

        if (
          inputType === "hidden" ||
          inputType === "submit" ||
          inputType === "button" ||
          inputType === "reset" ||
          inputType === "file" ||
          inputType === "search" ||
          inputType === "password" ||
          inp.disabled
        ) {
          continue;
        }

        const style = window.getComputedStyle(h);
        if (style.display === "none" || style.visibility === "hidden") continue;

        const label = getLabelText(h).replace(/\s+/g, " ").trim();
        const isRequired =
          Boolean((inp as any).required) ||
          el.getAttribute("aria-required") === "true" ||
          label.includes("*");

        if (inputType === "checkbox") {
          const lowerLabel = label.toLowerCase();
          const isPrivacyConsent =
            (lowerLabel.includes("privacy") ||
              lowerLabel.includes("terms") ||
              lowerLabel.includes("gdpr") ||
              lowerLabel.includes("consent to process")) &&
            !lowerLabel.includes("criminal") &&
            !lowerLabel.includes("felony") &&
            !lowerLabel.includes("disability") &&
            !lowerLabel.includes("veteran");
          if (isRequired && isPrivacyConsent && !inp.checked) {
            inp.click();
            filledCount++;
          } else if (isRequired && !inp.checked) {
            unfilledRequiredLabels.push(label || inp.name || "Required checkbox");
          }
          continue;
        }

        if (inputType === "radio") {
          const groupName = inp.name;
          if (!groupName || handledRadioGroups.has(groupName)) continue;
          handledRadioGroups.add(groupName);
          const radios = Array.from(
            formScope.querySelectorAll(`input[type="radio"][name="${CSS.escape(groupName)}"]`)
          ) as HTMLInputElement[];
          const alreadyChecked = radios.some((r) => r.checked);
          if (alreadyChecked) continue;

          const desired = resolveValueForElement(label, groupName, inp.id, "radio").toLowerCase();
          let matched = false;
          if (desired) {
            for (const r of radios) {
              const rText = (
                r.closest("label")?.textContent ||
                r.value ||
                ""
              )
                .trim()
                .toLowerCase();
              if (rText === desired || rText.includes(desired) || desired.includes(rText)) {
                r.click();
                filledCount++;
                matched = true;
                break;
              }
            }
          }
          if (!matched && radios.some((r) => r.required || r.getAttribute("aria-required") === "true")) {
            unfilledRequiredLabels.push(label || groupName);
          }
          continue;
        }

        const desiredVal = resolveValueForElement(label, inp.name || "", inp.id || "", inputType);

        if (tag === "select") {
          const sel = el as HTMLSelectElement;
          if (desiredVal) {
            const desiredLower = desiredVal.toLowerCase();
            const matchOpt = Array.from(sel.options).find((o) => {
              const txt = (o.text || "").trim().toLowerCase();
              const val = (o.value || "").trim().toLowerCase();
              return (
                txt === desiredLower ||
                val === desiredLower ||
                (txt.length > 0 && (txt.includes(desiredLower) || desiredLower.includes(txt)))
              );
            });
            if (matchOpt) {
              setNativeValue(sel, matchOpt.value);
              filledCount++;
            }
          }
          if (isRequired && !sel.value) {
            unfilledRequiredLabels.push(label || sel.name || "Required dropdown");
          }
          continue;
        }

        // Standard text / email / tel / textarea / number / date
        if (!inp.value && desiredVal) {
          setNativeValue(inp as HTMLInputElement | HTMLTextAreaElement, desiredVal);
          filledCount++;
        }

        if (isRequired && !(inp.value || "").trim()) {
          unfilledRequiredLabels.push(label || inp.name || "Required field");
        }
      }

      return { filledCount, unfilledRequiredLabels };
    }, resolvedValues);

    logs.push(
      createLog(
        "fill",
        `Filled ${fillReport.filledCount} employer form fields (resume attached: ${resumeUploaded ? "yes" : "no"}).`,
        "info"
      )
    );

    if (fillReport.unfilledRequiredLabels.length > 0) {
      const sample = fillReport.unfilledRequiredLabels.slice(0, 3).join(", ");
      const reason = `Required employer fields still need your direct input (${sample}). Please complete them on the employer page.`;
      logs.push(createLog("fill", reason, "warning"));
      return {
        success: false,
        verifiedSubmission: false,
        sessionId: liveSessionId,
        actionRequired: true,
        actionRequiredReason: reason,
        executionLogs: logs,
      };
    }

    // 5. Re-check CAPTCHA before submit (never bypass!)
    const preSubmitSnapshot = await capturePageSnapshot(page);
    const preSubmitBlocker = detectPageBlockers(preSubmitSnapshot);
    if (preSubmitBlocker.blocked) {
      logs.push(createLog("blocker", preSubmitBlocker.reason || "Blocked before submit", "warning"));
      return {
        success: false,
        verifiedSubmission: false,
        sessionId: liveSessionId,
        actionRequired: true,
        actionRequiredReason: preSubmitBlocker.reason || undefined,
        executionLogs: logs,
      };
    }

    // 6. Locate and click the real Submit button
    const initialUrl = page.url();
    const submitClicked = await page.evaluate(() => {
      const formScope =
        document.querySelector(
          "form#application_form, form[action*='apply'], form[action*='application'], form[data-ui='application-form'], main form, form"
        ) || document.body;

      const submitCandidates = Array.from(
        formScope.querySelectorAll('button[type="submit"], input[type="submit"], button')
      ) as HTMLElement[];

      for (const btn of submitCandidates) {
        if (btn.offsetParent === null || (btn as HTMLButtonElement).disabled) continue;
        const text = (
          btn.innerText ||
          (btn as HTMLInputElement).value ||
          btn.getAttribute("aria-label") ||
          ""
        ).trim();
        const isExplicitSubmit =
          btn.getAttribute("type")?.toLowerCase() === "submit" ||
          /submit(\s+application)?|send\s+application|complete\s+application/i.test(text);
        if (isExplicitSubmit) {
          btn.scrollIntoView({ block: "center" });
          btn.click();
          return { clicked: true, label: text || "Submit" };
        }
      }
      return { clicked: false, label: "" };
    });

    if (!submitClicked.clicked) {
      const reason =
        "Could not locate an active Submit button on this employer form. Please finish submitting on the employer page.";
      logs.push(createLog("submit", reason, "warning"));
      return {
        success: false,
        verifiedSubmission: false,
        sessionId: liveSessionId,
        actionRequired: true,
        actionRequiredReason: reason,
        executionLogs: logs,
      };
    }

    logs.push(createLog("submit", `Clicked employer submit button ("${submitClicked.label}"). Waiting for confirmation...`));

    // 7. Wait up to 10s for confirmation, navigation, validation error, or security challenge
    let finalOutcome = null as ReturnType<typeof detectSubmissionOutcome> | null;
    let finalUrl = initialUrl;
    let finalTitle = "";

    for (let tick = 0; tick < 5; tick++) {
      await new Promise((r) => setTimeout(r, 2000));
      const postState = await page
        .evaluate(() => {
          const bodyText = (document.body?.innerText || "").slice(0, 12000);
          const hasCaptchaOrChallenge = Boolean(
            document.querySelector(
              "iframe[src*='recaptcha'], iframe[src*='hcaptcha'], iframe[src*='turnstile'], .g-recaptcha, .h-captcha"
            )
          );
          const errorNodes = Array.from(
            document.querySelectorAll(
              '[aria-invalid="true"], [role="alert"], .field-error, .error-message, .form-error, .invalid-feedback'
            )
          ).filter((n) => (n as HTMLElement).offsetParent !== null);
          const validationErrorText = errorNodes
            .map((n) => (n.textContent || "").trim())
            .filter(Boolean)
            .slice(0, 3)
            .join("; ");
          const submitButtonStillVisible = Boolean(
            Array.from(document.querySelectorAll('button[type="submit"], input[type="submit"]')).find(
              (b) => (b as HTMLElement).offsetParent !== null
            )
          );
          return {
            bodyText,
            hasCaptchaOrChallenge,
            hasValidationErrors: errorNodes.length > 0 && Boolean(validationErrorText),
            validationErrorText,
            submitButtonStillVisible,
          };
        })
        .catch(() => null);

      if (!postState) continue;

      finalUrl = page.url();
      finalTitle = await page.title().catch(() => "");
      finalOutcome = detectSubmissionOutcome({
        initialUrl,
        finalUrl,
        title: finalTitle,
        ...postState,
      });

      if (finalOutcome.verified || postState.hasValidationErrors || postState.hasCaptchaOrChallenge) {
        break;
      }
    }

    if (finalOutcome?.verified) {
      logs.push(createLog("verify", finalOutcome.reason, "success"));
      return {
        success: true,
        verifiedSubmission: true,
        sessionId: liveSessionId,
        confirmationMessage: finalOutcome.confirmationSnippet || finalOutcome.reason,
        receipt: {
          platform,
          finalUrl,
          pageTitle: finalTitle,
          resumeUploaded,
          fieldsFilledCount: fillReport.filledCount,
          confirmationSnippet: finalOutcome.confirmationSnippet,
          verifiedAt: new Date().toISOString(),
        },
        executionLogs: logs,
      };
    }

    const unverifiedReason =
      finalOutcome?.reason ||
      "Form was submitted, but no definitive confirmation screen appeared. Please verify on the employer page.";
    logs.push(createLog("verify", unverifiedReason, "warning"));

    return {
      success: false,
      verifiedSubmission: false,
      sessionId: liveSessionId,
      actionRequired: true,
      actionRequiredReason: unverifiedReason,
      executionLogs: logs,
    };
  } catch (err: any) {
    const errMsg = err?.message || "Failed to complete form submission in cloud browser.";
    console.error("[Browserbase] Automated submission error:", err);
    logs.push(createLog("error", errMsg, "error"));
    return {
      success: false,
      verifiedSubmission: false,
      sessionId: liveSessionId,
      error: errMsg,
      executionLogs: logs,
    };
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    if (liveSessionId) {
      await releaseBrowserbaseSession(liveSessionId);
    }
    if (tempPdfDir) {
      await fs.rm(tempPdfDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
