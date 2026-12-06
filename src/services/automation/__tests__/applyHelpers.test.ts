import { describe, it, expect } from "vitest";
import {
  validateSafeExternalJobUrl,
  getPlatformAutomationCapability,
  splitFullName,
  normalizeFieldKeyFromDom,
  detectPageBlockers,
  detectSubmissionOutcome,
  resolveDirectFormUrl,
  ApplyJobRequestSchema,
  MissingFieldsRequestSchema,
} from "../applyHelpers";

describe("Audit #11 — Auto-Apply URL Security & Platform Capabilities", () => {
  it("allows valid public HTTPS ATS URLs and rejects SSRF / non-HTTP URLs", () => {
    expect(
      validateSafeExternalJobUrl("https://job-boards.greenhouse.io/vercel/jobs/12345").valid
    ).toBe(true);
    expect(validateSafeExternalJobUrl("https://jobs.lever.co/stripe/abc-123").valid).toBe(true);

    expect(validateSafeExternalJobUrl("javascript:alert(1)").valid).toBe(false);
    expect(validateSafeExternalJobUrl("file:///etc/passwd").valid).toBe(false);
    expect(validateSafeExternalJobUrl("http://localhost:3000/api/admin").valid).toBe(false);
    expect(validateSafeExternalJobUrl("http://127.0.0.1/secret").valid).toBe(false);
    expect(validateSafeExternalJobUrl("http://169.254.169.254/latest/meta-data/").valid).toBe(false);
    expect(validateSafeExternalJobUrl("http://10.0.0.5/internal").valid).toBe(false);
    expect(validateSafeExternalJobUrl("http://192.168.1.10/router").valid).toBe(false);
    expect(validateSafeExternalJobUrl("https://user:pass@boards.greenhouse.io/a/1").valid).toBe(
      false
    );
  });

  it("honestly classifies direct-supported ATS vs login-walled portals", () => {
    const gh = getPlatformAutomationCapability("https://job-boards.greenhouse.io/acme/jobs/1");
    expect(gh.mode).toBe("direct_supported");
    expect(gh.canAutoApply).toBe(true);

    const lever = getPlatformAutomationCapability("https://jobs.lever.co/acme/abc");
    expect(lever.mode).toBe("direct_supported");
    expect(lever.canAutoApply).toBe(true);

    const wellfound = getPlatformAutomationCapability("https://wellfound.com/jobs/12345-eng");
    expect(wellfound.mode).toBe("login_required");
    expect(wellfound.canAutoApply).toBe(false);

    const workday = getPlatformAutomationCapability(
      "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/Engineer"
    );
    expect(workday.mode).toBe("login_required");
    expect(workday.canAutoApply).toBe(false);

    const generic = getPlatformAutomationCapability("https://careers.example.com/roles/42");
    expect(generic.mode).toBe("experimental_generic");
    expect(generic.canAutoApply).toBe(true);
  });

  it("appends /apply for Lever job listings without duplicating", () => {
    expect(resolveDirectFormUrl("https://jobs.lever.co/acme/1234", "lever")).toBe(
      "https://jobs.lever.co/acme/1234/apply"
    );
    expect(resolveDirectFormUrl("https://jobs.lever.co/acme/1234/apply", "lever")).toBe(
      "https://jobs.lever.co/acme/1234/apply"
    );
    expect(resolveDirectFormUrl("https://boards.greenhouse.io/acme/jobs/1", "greenhouse")).toBe(
      "https://boards.greenhouse.io/acme/jobs/1"
    );
  });
});

describe("Audit #11 — DOM Field Normalization & Name Splitting", () => {
  it("splits full names cleanly for first_name / last_name ATS fields", () => {
    expect(splitFullName("Ada Lovelace")).toEqual({ firstName: "Ada", lastName: "Lovelace" });
    expect(splitFullName("Mary Jane Watson")).toEqual({
      firstName: "Mary",
      lastName: "Jane Watson",
    });
    expect(splitFullName("Cher")).toEqual({ firstName: "Cher", lastName: "" });
    expect(splitFullName("   ")).toEqual({ firstName: "", lastName: "" });
  });

  it("maps standard ATS fields and creates stable keys for custom questions", () => {
    expect(normalizeFieldKeyFromDom({ label: "First Name", name: "first_name" }).fieldKey).toBe(
      "firstName"
    );
    expect(normalizeFieldKeyFromDom({ label: "Last Name", name: "last_name" }).fieldKey).toBe(
      "lastName"
    );
    expect(
      normalizeFieldKeyFromDom({
        label: "Are you legally authorized to work in the United States?",
      }).fieldKey
    ).toBe("workAuthorization");
    expect(
      normalizeFieldKeyFromDom({
        label: "Will you now or in the future require visa sponsorship?",
      }).fieldKey
    ).toBe("sponsorship");
    expect(
      normalizeFieldKeyFromDom({
        label: "Resume / CV",
        inputType: "file",
      }).fieldKey
    ).toBe("resumeFile");

    const custom = normalizeFieldKeyFromDom({
      label: "What excites you most about distributed systems?",
    });
    expect(custom.isCanonical).toBe(false);
    expect(custom.fieldKey).toMatch(/^custom_what_excites_you_most/);
  });
});

describe("Audit #11 — Blocker Detection & Strict Submission Verification (Zero False Positives)", () => {
  it("detects closed postings, CAPTCHAs, email security codes, and login walls", () => {
    expect(
      detectPageBlockers({
        url: "https://boards.greenhouse.io/acme/jobs/999",
        title: "404 Not Found",
        bodyText: "This job is no longer available.",
        httpStatus: 404,
      })
    ).toMatchObject({ blocked: true, type: "closed_job", statusTarget: "failed" });

    expect(
      detectPageBlockers({
        url: "https://boards.greenhouse.io/acme/jobs/123",
        title: "Apply",
        bodyText: "Please verify you are human",
        hasCaptchaIframe: true,
      })
    ).toMatchObject({ blocked: true, type: "captcha", statusTarget: "action_required" });

    expect(
      detectPageBlockers({
        url: "https://boards.greenhouse.io/acme/jobs/123",
        title: "Security Code",
        bodyText: "A security code was sent to your email. Enter the security code below.",
      })
    ).toMatchObject({ blocked: true, type: "security_code", statusTarget: "action_required" });

    expect(
      detectPageBlockers({
        url: "https://wellfound.com/login?next=/jobs/123",
        title: "Log In",
        bodyText: "Sign in to apply for this role",
        hasPasswordInput: true,
        hasApplicationForm: false,
      })
    ).toMatchObject({ blocked: true, type: "login_wall", statusTarget: "action_required" });
  });

  it("verifies genuine confirmation and rejects unconfirmed or errored submissions", () => {
    // True positive: confirmation text + submit button gone
    const confirmed = detectSubmissionOutcome({
      initialUrl: "https://job-boards.greenhouse.io/acme/jobs/123",
      finalUrl: "https://job-boards.greenhouse.io/acme/jobs/123/confirmation",
      title: "Thank you for applying",
      bodyText: "Thank you for applying! We have received your application for Staff Engineer.",
      hasValidationErrors: false,
      hasCaptchaOrChallenge: false,
      submitButtonStillVisible: false,
    });
    expect(confirmed.verified).toBe(true);
    expect(confirmed.actionRequired).toBe(false);

    // False positive rejection: submit clicked, no error, but no confirmation screen & button still visible
    const ambiguous = detectSubmissionOutcome({
      initialUrl: "https://job-boards.greenhouse.io/acme/jobs/123",
      finalUrl: "https://job-boards.greenhouse.io/acme/jobs/123",
      title: "Staff Engineer - Acme",
      bodyText: "Apply for this job. First Name, Last Name, Email...",
      hasValidationErrors: false,
      hasCaptchaOrChallenge: false,
      submitButtonStillVisible: true,
    });
    expect(ambiguous.verified).toBe(false);
    expect(ambiguous.actionRequired).toBe(true);

    // Validation errors rejection
    const errored = detectSubmissionOutcome({
      initialUrl: "https://job-boards.greenhouse.io/acme/jobs/123",
      finalUrl: "https://job-boards.greenhouse.io/acme/jobs/123",
      title: "Staff Engineer - Acme",
      bodyText: "Thank you for applying — wait: Resume is required",
      hasValidationErrors: true,
      validationErrorText: "Resume attachment is required",
      hasCaptchaOrChallenge: false,
      submitButtonStillVisible: true,
    });
    expect(errored.verified).toBe(false);
    expect(errored.actionRequired).toBe(true);
    expect(errored.reason).toContain("Resume attachment is required");
  });

  it("validates ApplyJobRequestSchema and MissingFieldsRequestSchema", () => {
    expect(
      ApplyJobRequestSchema.safeParse({
        applicationType: "automated",
        resumeId: "550e8400-e29b-41d4-a716-446655440000",
        jobMetadata: { applyLink: "https://jobs.lever.co/acme/123" },
      }).success
    ).toBe(true);

    expect(
      ApplyJobRequestSchema.safeParse({
        applicationType: "automated",
        resumeId: "not-a-uuid",
      }).success
    ).toBe(false);

    expect(
      MissingFieldsRequestSchema.safeParse({
        applicationId: "550e8400-e29b-41d4-a716-446655440000",
        missingFieldValues: { workAuthorization: "Yes", phone: "+1 555-0100" },
      }).success
    ).toBe(true);
  });
});
