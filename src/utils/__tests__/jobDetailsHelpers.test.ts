import { describe, expect, it } from "vitest";
import {
  buildJobSharePayload,
  buildJobApplicationEmail,
  normalizeSavedJobStatusBucket,
} from "../jobDetailsHelpers";

describe("jobDetailsHelpers", () => {
  describe("buildJobSharePayload", () => {
    it("prefers valid external applyLink or job_url and formats title, location, and text", () => {
      const payload = buildJobSharePayload({
        id: "job-123",
        title: "Senior Frontend Engineer",
        company: "Stripe",
        location: "Remote, US",
        applyLink: "https://boards.greenhouse.io/stripe/jobs/12345",
      });

      expect(payload.title).toBe("Senior Frontend Engineer at Stripe");
      expect(payload.url).toBe("https://boards.greenhouse.io/stripe/jobs/12345");
      expect(payload.text).toContain("Senior Frontend Engineer");
      expect(payload.text).toContain("Stripe");
      expect(payload.text).toContain("(Remote, US)");
      expect(payload.text).toContain("https://boards.greenhouse.io/stripe/jobs/12345");
    });

    it("falls back to canonical origin/jobs/:id URL when external links are missing or invalid", () => {
      const payload = buildJobSharePayload(
        {
          id: "job/abc 42",
          title: "Product Designer",
          company: "Linear",
          location: "",
          applyLink: "javascript:alert(1)",
          job_url: "",
        },
        "https://app.jobvanta.ai/"
      );

      expect(payload.url).toBe("https://app.jobvanta.ai/jobs/job%2Fabc%2042");
      expect(payload.title).toBe("Product Designer at Linear");
      expect(payload.text).toContain("https://app.jobvanta.ai/jobs/job%2Fabc%2042");
    });
  });

  describe("buildJobApplicationEmail", () => {
    it("uses verified contactEmail and grounds body in candidate resume with zero placeholder brackets", () => {
      const payload = buildJobApplicationEmail(
        {
          title: "Staff Backend Engineer",
          company: "Vercel",
          contactEmail: "recruiting@vercel.com",
          applyLink: "https://vercel.com/careers/123",
        },
        {
          title: "Primary Resume",
          content: {
            personalInfo: {
              fullName: "Jordan Lee",
              email: "jordan@example.com",
              phone: "+1-555-0199",
              location: "Austin, TX",
              summary: "",
            },
            experience: [
              {
                id: "exp-1",
                company: "Acme Corp",
                role: "Lead Distributed Systems Engineer",
                dates: "2021 - Present",
                bullets: ["Scaled API gateways"],
              },
            ],
            education: [],
            skills: ["TypeScript", "PostgreSQL", "Go", "Kubernetes"],
            projects: [],
            certifications: [],
            languages: [],
            interests: [],
            references: [],
          },
        }
      );

      expect(payload.recipient).toBe("recruiting@vercel.com");
      expect(payload.isVerifiedRecipient).toBe(true);
      expect(payload.subject).toBe("Application for Staff Backend Engineer — Jordan Lee");
      expect(payload.body).toContain("Dear Vercel Hiring Team,");
      expect(payload.body).toContain("Lead Distributed Systems Engineer");
      expect(payload.body).toContain("TypeScript, PostgreSQL, Go, Kubernetes");
      expect(payload.body).toContain("Jordan Lee");
      expect(payload.body).toContain("jordan@example.com");
      expect(payload.body).not.toMatch(/\[.*\]/);
      expect(payload.mailtoUrl.startsWith("mailto:recruiting%40vercel.com?subject=")).toBe(true);
    });

    it("falls back to clean domain careers email when contactEmail is absent or invalid", () => {
      const payload = buildJobApplicationEmail(
        {
          title: "Data Analyst",
          company: "Stripe, Inc.",
          contactEmail: "not-an-email",
          applyLink: "",
        },
        null
      );

      expect(payload.recipient).toBe("careers@stripeinc.com");
      expect(payload.isVerifiedRecipient).toBe(false);
      expect(payload.subject).toBe("Application for Data Analyst");
      expect(payload.body).toContain("Dear Stripe, Inc. Hiring Team,");
      expect(payload.body).not.toMatch(/\[.*\]/);
      expect(payload.mailtoUrl.startsWith("mailto:careers%40stripeinc.com?subject=")).toBe(true);
    });
  });

  describe("normalizeSavedJobStatusBucket", () => {
    it("maps saved and not_applied states into the saved bucket", () => {
      expect(normalizeSavedJobStatusBucket("saved")).toBe("saved");
      expect(normalizeSavedJobStatusBucket("not_applied")).toBe("saved");
      expect(normalizeSavedJobStatusBucket("")).toBe("saved");
      expect(normalizeSavedJobStatusBucket(null)).toBe("saved");
      expect(normalizeSavedJobStatusBucket(undefined)).toBe("saved");
    });

    it("maps active auto-apply and interviewing states into the in_progress bucket", () => {
      for (const status of [
        "queued",
        "detecting_fields",
        "checking",
        "needs_info",
        "missing_info",
        "submitting",
        "applying",
        "action_required",
        "interviewing",
      ]) {
        expect(normalizeSavedJobStatusBucket(status)).toBe("in_progress");
      }
    });

    it("maps applied, submitted, offered, and rejected states into the applied bucket", () => {
      for (const status of ["applied", "submitted", "offered", "rejected", "APPLIED"]) {
        expect(normalizeSavedJobStatusBucket(status)).toBe("applied");
      }
    });
  });
});
