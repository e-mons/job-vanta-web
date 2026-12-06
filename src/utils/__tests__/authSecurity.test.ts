import { describe, it, expect } from "vitest";
import {
  sanitizeMobileRedirect,
  sanitizeRelativeRedirect,
} from "@/utils/safeRedirect";
import { evaluatePasswordStrength } from "@/utils/passwordStrength";
import { applicationDetailsSchema } from "@/app/api/user/application-details/route";

describe("Audit #2 — Auth, Open-Redirect & Truth Lock Security", () => {
  describe("sanitizeRelativeRedirect", () => {
    it("preserves clean same-origin relative paths with query and hash", () => {
      expect(sanitizeRelativeRedirect("/dashboard")).toBe("/dashboard");
      expect(sanitizeRelativeRedirect("/jobs/abc?tab=fit#top")).toBe("/jobs/abc?tab=fit#top");
      expect(sanitizeRelativeRedirect("/applications/123/prepare")).toBe("/applications/123/prepare");
    });

    it("blocks external URLs, protocol-relative URLs, backslashes, and XSS schemes", () => {
      expect(sanitizeRelativeRedirect("https://evil.com/phish")).toBe("/dashboard");
      expect(sanitizeRelativeRedirect("http://evil.com")).toBe("/dashboard");
      expect(sanitizeRelativeRedirect("//evil.com/steal")).toBe("/dashboard");
      expect(sanitizeRelativeRedirect("/\\evil.com")).toBe("/dashboard");
      expect(sanitizeRelativeRedirect("javascript:alert(1)")).toBe("/dashboard");
      expect(sanitizeRelativeRedirect("/dashboard\r\nSet-Cookie: x=1")).toBe("/dashboard");
      expect(sanitizeRelativeRedirect("")).toBe("/dashboard");
      expect(sanitizeRelativeRedirect(null, "/login")).toBe("/login");
    });
  });

  describe("sanitizeMobileRedirect", () => {
    it("allows JobVanta native scheme and Expo Go deep links", () => {
      expect(sanitizeMobileRedirect("jobvanta://auth/callback")).toBe("jobvanta://auth/callback");
      expect(sanitizeMobileRedirect("exp://192.168.1.5:8081/--/auth/callback")).toBe(
        "exp://192.168.1.5:8081/--/auth/callback"
      );
    });

    it("rejects web URLs and non-allowlisted schemes to prevent OAuth code theft", () => {
      expect(sanitizeMobileRedirect("https://evil.com/callback")).toBeNull();
      expect(sanitizeMobileRedirect("http://evil.com/callback")).toBeNull();
      expect(sanitizeMobileRedirect("javascript:alert(1)")).toBeNull();
      expect(sanitizeMobileRedirect("customapp://steal")).toBeNull();
      expect(sanitizeMobileRedirect("jobvanta://auth/callback\nEvil")).toBeNull();
    });
  });

  describe("evaluatePasswordStrength", () => {
    it("requires at least 8 characters and scores complexity accurately", () => {
      const short = evaluatePasswordStrength("Ab1!567");
      expect(short.meetsMinimum).toBe(false);
      expect(short.score).toBe(0);
      expect(short.label).toBe("Too Short");

      const weak = evaluatePasswordStrength("abcdefgh");
      expect(weak.meetsMinimum).toBe(true);
      expect(weak.score).toBe(1);
      expect(weak.label).toBe("Weak");

      const strong = evaluatePasswordStrength("JobVanta#2026!");
      expect(strong.meetsMinimum).toBe(true);
      expect(strong.score).toBe(4);
      expect(strong.label).toBe("Strong");
    });
  });

  describe("applicationDetailsSchema", () => {
    it("accepts clean bounded candidate Truth Lock details", () => {
      const res = applicationDetailsSchema.safeParse({
        work_authorization: "US Citizen",
        requires_sponsorship: "No",
        notice_period: "2 weeks",
        salary_expectation: "$140,000 - $160,000",
        willing_to_relocate: "Remote preferred",
        custom_answers: { years_typescript: 5, open_to_travel: true },
      });
      expect(res.success).toBe(true);
    });

    it("rejects oversized strings or excessive custom_answers payloads", () => {
      const tooLong = applicationDetailsSchema.safeParse({
        work_authorization: "x".repeat(250),
      });
      expect(tooLong.success).toBe(false);

      const tooManyKeys: Record<string, string> = {};
      for (let i = 0; i < 31; i++) tooManyKeys[`q_${i}`] = "answer";
      const resMany = applicationDetailsSchema.safeParse({ custom_answers: tooManyKeys });
      expect(resMany.success).toBe(false);
    });
  });
});
