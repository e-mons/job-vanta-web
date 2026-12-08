import { describe, expect, it } from "vitest";
import {
  AI_USAGE_FEATURES,
  classifyTelemetryFeatureBucket,
  estimateGeminiCostUsd,
  systemQuotasUpdateSchema,
} from "../aiTelemetryHelpers";

describe("Audit #27 — AI Cost Telemetry, Margin Defense & System Quotas", () => {
  describe("estimateGeminiCostUsd", () => {
    it("calculates Flash, Flash-Lite, and Pro USD costs accurately to 6 decimals", () => {
      // Standard Flash ($0.10 / 1M input, $0.40 / 1M output)
      expect(estimateGeminiCostUsd("gemini-2.5-flash", 1_000_000, 1_000_000)).toBe(0.5);
      expect(estimateGeminiCostUsd("gemini-2.0-flash", 500_000, 250_000)).toBe(0.15);

      // Flash-Lite ($0.075 / 1M input, $0.30 / 1M output)
      expect(estimateGeminiCostUsd("gemini-2.5-flash-lite", 1_000_000, 1_000_000)).toBe(0.375);

      // Pro ($1.25 / 1M input, $5.00 / 1M output)
      expect(estimateGeminiCostUsd("gemini-2.5-pro", 1_000_000, 1_000_000)).toBe(6.25);
      expect(estimateGeminiCostUsd("gemini-1.5-pro", 10_000, 2_000)).toBe(0.0225);
    });

    it("guards against zero, negative, NaN, Infinity, and missing model inputs", () => {
      expect(estimateGeminiCostUsd("gemini-2.5-flash", 0, 0)).toBe(0);
      expect(estimateGeminiCostUsd("gemini-2.5-flash", -500, -100)).toBe(0);
      expect(estimateGeminiCostUsd("gemini-2.5-flash", Number.NaN, Number.POSITIVE_INFINITY)).toBe(0);
      expect(estimateGeminiCostUsd(null, undefined, null)).toBe(0);
      // Unknown/missing model falls back to Flash tier
      expect(estimateGeminiCostUsd(undefined, 1_000_000, 0)).toBe(0.1);
    });
  });

  describe("classifyTelemetryFeatureBucket", () => {
    it("maps both qa_generation_logs and ai_usage_logs slugs to the 4 executive buckets", () => {
      // Resume / ATS / Compatibility / Auto-Apply
      expect(classifyTelemetryFeatureBucket("resume_parse")).toBe("resumeOptimization");
      expect(classifyTelemetryFeatureBucket("resume_generate")).toBe("resumeOptimization");
      expect(classifyTelemetryFeatureBucket("resume_analyze")).toBe("resumeOptimization");
      expect(classifyTelemetryFeatureBucket("resume_optimize")).toBe("resumeOptimization");
      expect(classifyTelemetryFeatureBucket("resume_improve")).toBe("resumeOptimization");
      expect(classifyTelemetryFeatureBucket("job_compatibility")).toBe("resumeOptimization");
      expect(classifyTelemetryFeatureBucket("auto_apply")).toBe("resumeOptimization");

      // Cover Letters
      expect(classifyTelemetryFeatureBucket("cover_letter")).toBe("coverLetters");
      expect(classifyTelemetryFeatureBucket("cover_letter_studio")).toBe("coverLetters");

      // Voice Practice
      expect(classifyTelemetryFeatureBucket("voice_practice")).toBe("voicePractice");
      expect(classifyTelemetryFeatureBucket("mock_audio_eval")).toBe("voicePractice");
      expect(classifyTelemetryFeatureBucket("speech_coaching")).toBe("voicePractice");

      // Interview Q&A / Career Coach / Support Chat / Fallback
      expect(classifyTelemetryFeatureBucket("interview_qa")).toBe("interviewQa");
      expect(classifyTelemetryFeatureBucket("career_coach")).toBe("interviewQa");
      expect(classifyTelemetryFeatureBucket("support_chat")).toBe("interviewQa");
      expect(classifyTelemetryFeatureBucket("other")).toBe("interviewQa");
      expect(classifyTelemetryFeatureBucket(null)).toBe("interviewQa");

      // Every canonical AI_USAGE_FEATURES slug maps cleanly
      expect(AI_USAGE_FEATURES.length).toBeGreaterThanOrEqual(10);
      for (const feat of AI_USAGE_FEATURES) {
        expect([
          "resumeOptimization",
          "coverLetters",
          "voicePractice",
          "interviewQa",
        ]).toContain(classifyTelemetryFeatureBucket(feat));
      }
    });
  });

  describe("systemQuotasUpdateSchema", () => {
    it("accepts valid partial and full quota payloads and strips unexpected keys", () => {
      const killSwitchOnly = systemQuotasUpdateSchema.safeParse({
        ai_kill_switch: true,
        id: "tampered",
        updated_at: "2020-01-01T00:00:00Z",
      });
      expect(killSwitchOnly.success).toBe(true);
      if (killSwitchOnly.success) {
        expect(killSwitchOnly.data).toEqual({ ai_kill_switch: true });
      }

      const fullPayload = systemQuotasUpdateSchema.safeParse({
        free_daily_ai_applies: "0",
        pro_daily_ai_applies: 10,
        unlimited_daily_ai_applies: 35,
        free_daily_manual_applies: "0",
        pro_daily_manual_applies: 20,
        unlimited_daily_manual_applies: 100,
        free_max_resumes: 3,
        pro_max_resumes: 20,
        ai_kill_switch: false,
      });
      expect(fullPayload.success).toBe(true);
      if (fullPayload.success) {
        expect(fullPayload.data).toEqual({
          free_daily_ai_applies: 0,
          pro_daily_ai_applies: 10,
          unlimited_daily_ai_applies: 35,
          free_daily_manual_applies: 0,
          pro_daily_manual_applies: 20,
          unlimited_daily_manual_applies: 100,
          free_max_resumes: 3,
          pro_max_resumes: 20,
          ai_kill_switch: false,
        });
      }
    });

    it("rejects empty payloads, floats, and out-of-bounds operational limits", () => {
      expect(systemQuotasUpdateSchema.safeParse({}).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ free_daily_ai_applies: -1 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ free_daily_ai_applies: 51 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ pro_daily_ai_applies: 0 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ pro_daily_ai_applies: 201 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ unlimited_daily_ai_applies: 9 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ unlimited_daily_ai_applies: 501 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ free_daily_manual_applies: -1 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ free_daily_manual_applies: 51 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ pro_daily_manual_applies: 0 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ pro_daily_manual_applies: 501 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ unlimited_daily_manual_applies: 9 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ unlimited_daily_manual_applies: 1001 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ free_max_resumes: 0 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ free_max_resumes: 21 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ pro_max_resumes: 0 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ pro_max_resumes: 51 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ pro_daily_ai_applies: 12.5 }).success).toBe(false);
      expect(systemQuotasUpdateSchema.safeParse({ ai_kill_switch: "true" }).success).toBe(false);
    });
  });
});
