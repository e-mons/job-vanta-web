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
  computeTodayUsageCounts,
  evaluateJobApplicationAccess,
} from "../applyHelpers";
import { DEFAULT_SYSTEM_QUOTAS } from "@/config/planCatalog";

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

describe("Prompt 3 — Strict Server-Side Paid Apply Gating & Split Daily Quotas", () => {
  it("hard-blocks free users from BOTH manual and automated applications with 403 SUBSCRIPTION_REQUIRED", () => {
    const manualFree = evaluateJobApplicationAccess({
      tier: "free",
      applicationType: "manual",
      quotas: DEFAULT_SYSTEM_QUOTAS,
      aiAppliesUsedToday: 0,
      manualAppliesUsedToday: 0,
    });
    expect(manualFree.allowed).toBe(false);
    expect(manualFree.httpStatus).toBe(403);
    expect(manualFree.code).toBe("SUBSCRIPTION_REQUIRED");
    expect(manualFree.requiredTier).toBe("pro");

    const autoFree = evaluateJobApplicationAccess({
      tier: "free",
      applicationType: "automated",
      quotas: DEFAULT_SYSTEM_QUOTAS,
      aiAppliesUsedToday: 0,
      manualAppliesUsedToday: 0,
      totalResumes: 1,
    });
    expect(autoFree.allowed).toBe(false);
    expect(autoFree.httpStatus).toBe(403);
    expect(autoFree.code).toBe("SUBSCRIPTION_REQUIRED");
    expect(autoFree.requiredTier).toBe("pro");
  });

  it("enforces exact Pro daily limits (10 AI / 20 Manual) and prevents double-counting updates", () => {
    // Pro manual under limit
    const manualOk = evaluateJobApplicationAccess({
      tier: "pro",
      applicationType: "manual",
      quotas: DEFAULT_SYSTEM_QUOTAS,
      aiAppliesUsedToday: 10,
      manualAppliesUsedToday: 19,
    });
    expect(manualOk.allowed).toBe(true);
    expect(manualOk.shouldIncrementQuota).toBe(true);
    expect(manualOk.remaining).toBe(1);

    // Pro manual at limit (20) -> 403 upgrade to unlimited
    const manualBlocked = evaluateJobApplicationAccess({
      tier: "pro",
      applicationType: "manual",
      quotas: DEFAULT_SYSTEM_QUOTAS,
      aiAppliesUsedToday: 0,
      manualAppliesUsedToday: 20,
    });
    expect(manualBlocked.allowed).toBe(false);
    expect(manualBlocked.httpStatus).toBe(403);
    expect(manualBlocked.code).toBe("DAILY_MANUAL_LIMIT_EXCEEDED");
    expect(manualBlocked.requiredTier).toBe("unlimited");

    // Re-updating an already-submitted manual record does not re-consume daily quota
    const manualUpdate = evaluateJobApplicationAccess({
      tier: "pro",
      applicationType: "manual",
      quotas: DEFAULT_SYSTEM_QUOTAS,
      aiAppliesUsedToday: 0,
      manualAppliesUsedToday: 20,
      isUpdatingAlreadySubmitted: true,
    });
    expect(manualUpdate.allowed).toBe(true);
    expect(manualUpdate.shouldIncrementQuota).toBe(false);

    // Pro automated accounts for concurrent in-flight runs
    const autoInFlightBlocked = evaluateJobApplicationAccess({
      tier: "pro",
      applicationType: "automated",
      quotas: DEFAULT_SYSTEM_QUOTAS,
      aiAppliesUsedToday: 8,
      manualAppliesUsedToday: 0,
      otherInFlightAutomated: 2,
      totalResumes: 3,
    });
    expect(autoInFlightBlocked.allowed).toBe(false);
    expect(autoInFlightBlocked.httpStatus).toBe(403);
    expect(autoInFlightBlocked.code).toBe("DAILY_LIMIT_EXCEEDED");
    expect(autoInFlightBlocked.requiredTier).toBe("unlimited");

    // Pro resume cap enforced on automated applies
    const resumeBlocked = evaluateJobApplicationAccess({
      tier: "pro",
      applicationType: "automated",
      quotas: DEFAULT_SYSTEM_QUOTAS,
      aiAppliesUsedToday: 0,
      manualAppliesUsedToday: 0,
      totalResumes: 6,
    });
    expect(resumeBlocked.allowed).toBe(false);
    expect(resumeBlocked.code).toBe("RESUME_LIMIT_EXCEEDED");
  });

  it("enforces Career Accelerator fair-use limits (35 AI / 100 Manual) with HTTP 429", () => {
    const autoOk = evaluateJobApplicationAccess({
      tier: "unlimited",
      applicationType: "automated",
      quotas: DEFAULT_SYSTEM_QUOTAS,
      aiAppliesUsedToday: 34,
      manualAppliesUsedToday: 50,
      totalResumes: 25,
    });
    expect(autoOk.allowed).toBe(true);
    expect(autoOk.remaining).toBe(1);

    const autoCap = evaluateJobApplicationAccess({
      tier: "unlimited",
      applicationType: "automated",
      quotas: DEFAULT_SYSTEM_QUOTAS,
      aiAppliesUsedToday: 35,
      manualAppliesUsedToday: 0,
      totalResumes: 25,
    });
    expect(autoCap.allowed).toBe(false);
    expect(autoCap.httpStatus).toBe(429);
    expect(autoCap.code).toBe("DAILY_LIMIT_EXCEEDED");

    const manualCap = evaluateJobApplicationAccess({
      tier: "unlimited",
      applicationType: "manual",
      quotas: DEFAULT_SYSTEM_QUOTAS,
      aiAppliesUsedToday: 0,
      manualAppliesUsedToday: 100,
    });
    expect(manualCap.allowed).toBe(false);
    expect(manualCap.httpStatus).toBe(429);
    expect(manualCap.code).toBe("DAILY_MANUAL_LIMIT_EXCEEDED");
  });

  it("reconciles UTC daily AI & manual usage counts cleanly across midnight rollover", () => {
    const today = "2026-12-08";

    // Stale yesterday counters on subscriptions row are zeroed automatically
    expect(
      computeTodayUsageCounts(
        {
          daily_usage_date: "2026-12-07",
          daily_ai_applies_count: 9,
          daily_manual_applies_count: 15,
        },
        [],
        today
      )
    ).toEqual({ aiAppliesUsedToday: 0, manualAppliesUsedToday: 0 });

    // Same-day counters take max across subscriptions and user_daily_usage
    expect(
      computeTodayUsageCounts(
        {
          daily_usage_date: "2026-12-08",
          daily_ai_applies_count: 4,
          daily_manual_applies_count: 7,
        },
        [
          {
            usage_date: "2026-12-08",
            ai_applies_count: 6,
            manual_applies_count: 5,
          },
        ],
        today
      )
    ).toEqual({ aiAppliesUsedToday: 6, manualAppliesUsedToday: 7 });
  });
});
