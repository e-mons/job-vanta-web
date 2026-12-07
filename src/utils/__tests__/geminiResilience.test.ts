import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  STATIC_ACTIVE_MODELS,
  getModelCandidates,
  callGeminiWithFallback,
} from "../gemini";
import { parseAndValidateAIResponse } from "@/services/qa/qaEngineService";

describe("Phase 2: Gemini Fallback, Model Ordering & Fail-Fast Resilience", () => {
  const originalApiKey = process.env.GEMINI_API_KEY;
  const originalPrimary = process.env.GEMINI_PRIMARY_MODEL;

  beforeEach(() => {
    delete process.env.GEMINI_PRIMARY_MODEL;
  });

  afterEach(() => {
    if (originalApiKey !== undefined) {
      process.env.GEMINI_API_KEY = originalApiKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
    if (originalPrimary !== undefined) {
      process.env.GEMINI_PRIMARY_MODEL = originalPrimary;
    } else {
      delete process.env.GEMINI_PRIMARY_MODEL;
    }
  });

  it("prioritizes verified fast live Flash-Lite models and excludes retired 2.0/2.5 models", () => {
    expect(STATIC_ACTIVE_MODELS[0]).toBe("gemini-flash-lite-latest");
    expect(STATIC_ACTIVE_MODELS).toContain("gemini-3.5-flash-lite");
    expect(STATIC_ACTIVE_MODELS).toContain("gemini-3.8-flash");
    expect(STATIC_ACTIVE_MODELS).not.toContain("gemini-2.0-flash");
    expect(STATIC_ACTIVE_MODELS).not.toContain("gemini-2.5-flash");
    expect(STATIC_ACTIVE_MODELS).not.toContain("gemini-2.5-pro");
  });

  it("prepends preferredModel and deduplicates candidate list cleanly", () => {
    const candidates = getModelCandidates("gemini-3.8-flash");
    expect(candidates[0]).toBe("gemini-3.8-flash");
    expect(candidates.filter((m) => m === "gemini-3.8-flash")).toHaveLength(1);
    expect(candidates).toContain("gemini-flash-lite-latest");
  });

  it("fails fast without waiting on 6 network round-trips when GEMINI_API_KEY is missing", async () => {
    delete process.env.GEMINI_API_KEY;
    const t0 = Date.now();
    await expect(
      callGeminiWithFallback("Hello", { timeoutMs: 10000, totalTimeoutMs: 15000 })
    ).rejects.toThrow("GEMINI_API_KEY is not configured");
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("deterministically salvages minor unquoted LLM JSON key typos and trailing commas", () => {
    const glitchyJson = `{
      "readinessScore": 78,
      "seniorityLevel": "senior",
      "roleSummary": "Strong DACH enterprise pre-sales alignment.",
      "keyFocusAreas": ["POCs", "GDPR",],
      "questions": [
        {
          "questionText": "Walk me through a complex enterprise POC you led.",
          "category": "technical",
          "priority": "high",
          "riskLevel": "medium",
          "difficulty": "medium",
          "whatEmployerMeans": "Tests structured technical discovery.",
          $answerStrategy: "Use STAR with measurable close rate.",
          "answerAnchors": [],
          "suggestedQuick": "Quick answer.",
          "suggestedNormal": "Normal answer.",
          "suggestedDetailed": "Detailed answer.",
          "truthStatus": "verified",
        }
      ]
    }`;
    const parsed = parseAndValidateAIResponse(glitchyJson);
    expect(parsed.questions).toHaveLength(1);
    expect(parsed.questions[0].answerStrategy).toBe("Use STAR with measurable close rate.");
  });
});
