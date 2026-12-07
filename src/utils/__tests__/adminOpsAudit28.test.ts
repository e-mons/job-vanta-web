import { describe, expect, it } from "vitest";
import { APPROVED_GEMINI_MODELS } from "@shared/types/adminQa";
import {
  adminSupportTicketUpdateSchema,
  buildJobApplicationContextSummary,
  cannedResponseCreateSchema,
  evaluateCostAlertStatus,
  isValidOpsUuid,
  qaIncidentCreateSchema,
  qaIncidentUpdateSchema,
  qaQualityResolveSchema,
  qaSettingsUpdateSchema,
  sanitizeOpsSearchTerm,
  summarizeQualityReasonBreakdown,
} from "../adminOpsHelpers";

describe("Audit #28 — Admin Support Desk & 9-Tab AI Q&A Ops Center", () => {
  describe("Live Gemini model allowlist & qaSettingsUpdateSchema", () => {
    it("allows only live Google Gemini models and blocks fictional/retired IDs", () => {
      expect(APPROVED_GEMINI_MODELS).toEqual([
        "gemini-flash-lite-latest",
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-3.8-flash",
        "gemini-flash-latest",
      ]);

      expect(
        qaSettingsUpdateSchema.safeParse({
          active_gemini_model: "gemini-flash-lite-latest",
          generation_timeout_ms: 45000,
          max_retries: 3,
          audio_retention_hours: 48,
          rate_limit_per_hour: 60,
          cost_alert_threshold_daily_usd: 75,
          id: "tampered",
          injected_col: "hack",
        })
      ).toMatchObject({
        success: true,
        data: {
          active_gemini_model: "gemini-flash-lite-latest",
          generation_timeout_ms: 45000,
          max_retries: 3,
          audio_retention_hours: 48,
          rate_limit_per_hour: 60,
          cost_alert_threshold_daily_usd: 75,
        },
      });

      // Retired / fictional models must fail
      expect(
        qaSettingsUpdateSchema.safeParse({ active_gemini_model: "gemini-2.0-flash" }).success
      ).toBe(false);
      expect(
        qaSettingsUpdateSchema.safeParse({ active_gemini_model: "gemini-1.5-flash" }).success
      ).toBe(false);
      // Empty & out-of-bounds must fail
      expect(qaSettingsUpdateSchema.safeParse({}).success).toBe(false);
      expect(qaSettingsUpdateSchema.safeParse({ generation_timeout_ms: 1000 }).success).toBe(false);
      expect(qaSettingsUpdateSchema.safeParse({ max_retries: 9 }).success).toBe(false);
      expect(qaSettingsUpdateSchema.safeParse({ audio_retention_hours: 0 }).success).toBe(false);
      expect(qaSettingsUpdateSchema.safeParse({ rate_limit_per_hour: 999 }).success).toBe(false);
    });
  });

  describe("Admin support ticket & canned response schemas", () => {
    it("validates claim/unassign/reassign/priority/status updates and rejects invalid payloads", () => {
      const validUuid = "11111111-2222-4333-8444-555555555555";
      expect(adminSupportTicketUpdateSchema.safeParse({ claim: true }).success).toBe(true);
      expect(adminSupportTicketUpdateSchema.safeParse({ unassign: true }).success).toBe(true);
      expect(
        adminSupportTicketUpdateSchema.safeParse({
          assignedAgentId: validUuid,
          status: "waiting_user",
          priority: "urgent",
        }).success
      ).toBe(true);

      expect(adminSupportTicketUpdateSchema.safeParse({}).success).toBe(false);
      expect(
        adminSupportTicketUpdateSchema.safeParse({ assignedAgentId: "not-a-uuid" }).success
      ).toBe(false);
      expect(
        adminSupportTicketUpdateSchema.safeParse({ status: "deleted" }).success
      ).toBe(false);
    });

    it("validates canned response creation payloads", () => {
      const ok = cannedResponseCreateSchema.safeParse({
        title: "Billing Refund Policy",
        category: "billing_subscription",
        shortcut: "!refund",
        content: "We process eligible refund requests within 5 business days.",
      });
      expect(ok.success).toBe(true);

      expect(
        cannedResponseCreateSchema.safeParse({
          title: "X",
          content: "short",
          shortcut: "bad shortcut with spaces",
        }).success
      ).toBe(false);
    });
  });

  describe("Q&A incidents & quality report schemas", () => {
    it("enforces strict schemas on incident create/update and quality resolve", () => {
      expect(
        qaIncidentCreateSchema.safeParse({
          title: "Gemini 503 latency spike",
          description: "Elevated latency on prepare endpoint across US-East",
          severity: "high",
          userNotice: "Interview prep may take slightly longer right now.",
        }).success
      ).toBe(true);
      expect(qaIncidentCreateSchema.safeParse({ title: "Hi" }).success).toBe(false);

      expect(qaIncidentUpdateSchema.safeParse({ status: "resolved" }).success).toBe(true);
      expect(qaIncidentUpdateSchema.safeParse({}).success).toBe(false);

      expect(
        qaQualityResolveSchema.safeParse({ status: "dismissed", notes: "False positive" })
          .success
      ).toBe(true);
      expect(qaQualityResolveSchema.safeParse({ status: "invalid" }).success).toBe(false);
    });
  });

  describe("Honest operational telemetry & context helpers", () => {
    it("summarizes real quality reason breakdown instead of fabricated constants", () => {
      expect(summarizeQualityReasonBreakdown({})).toEqual({
        topReasonLabel: "No reports yet",
        topReasonCount: 0,
        totalReports: 0,
      });

      expect(
        summarizeQualityReasonBreakdown({
          too_generic: 3,
          truth_lock_incorrect: 7,
          unnatural: 2,
        })
      ).toEqual({
        topReasonLabel: "Truth Lock Incorrect",
        topReasonCount: 7,
        totalReports: 12,
      });
    });

    it("evaluates live AI spend threshold status accurately", () => {
      expect(evaluateCostAlertStatus(12.5, 50)).toEqual({
        level: "normal",
        label: "Normal Range",
        utilizationPct: 25,
      });
      expect(evaluateCostAlertStatus(42, 50)).toEqual({
        level: "warning",
        label: "Approaching Limit",
        utilizationPct: 84,
      });
      expect(evaluateCostAlertStatus(62.5, 50)).toEqual({
        level: "exceeded",
        label: "Threshold Exceeded",
        utilizationPct: 125,
      });
    });

    it("extracts job application context safely from live JSONB metadata & filled_fields", () => {
      const desc = "Build resilient checkout experiences in React and TypeScript.";
      const summary = buildJobApplicationContextSummary({
        id: "app-1",
        status: "submitted",
        crm_stage: "interviewing",
        metadata: {
          title: "Senior Frontend Engineer",
          company: "Stripe",
          location: "Remote",
          description: desc,
        },
        filled_fields: { years_exp: "6", work_auth: "Yes", portfolio: "https://example.com" },
      });

      expect(summary).toEqual({
        title: "Senior Frontend Engineer",
        company: "Stripe",
        location: "Remote",
        status: "interviewing",
        jobDescriptionLength: desc.length,
        applicationAnswersCount: 3,
      });
    });

    it("validates UUIDs and strips PostgREST filter injection characters", () => {
      expect(isValidOpsUuid("11111111-2222-4333-8444-555555555555")).toBe(true);
      expect(isValidOpsUuid("not-a-uuid")).toBe(false);
      expect(sanitizeOpsSearchTerm("TKT-100,status.eq.closed)%")).toBe(
        "TKT-100 status.eq.closed"
      );
    });
  });
});
