import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildApplicationStatusEmail,
  getConfiguredFromEmail,
} from "../emailDigest";
import {
  buildApplicationStatusPushCopy,
  notifyApplicationStatus,
} from "../applicationNotifications";

function makeMockSupabase(options: {
  prefs?: { application_updates_enabled?: boolean } | null;
  profile?: { email?: string | null; full_name?: string | null } | null;
  duplicatePush?: boolean;
  authEmail?: string | null;
}) {
  return {
    from: (table: string) => {
      if (table === "job_alert_preferences") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: options.prefs ?? null, error: null }),
            }),
          }),
        };
      }
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: options.profile ?? null, error: null }),
            }),
          }),
        };
      }
      if (table === "push_notification_logs") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: options.duplicatePush ? { id: "existing-log-1" } : null,
                  error: null,
                }),
              }),
            }),
          }),
          insert: async () => ({ error: null }),
        };
      }
      if (table === "user_push_tokens") {
        return {
          select: () => ({
            eq: () => ({
              eq: async () => ({ data: [], error: null }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      };
    },
    auth: {
      admin: {
        getUserById: async () => ({
          data: {
            user: options.authEmail
              ? { email: options.authEmail, user_metadata: { full_name: "Fallback User" } }
              : null,
          },
          error: null,
        }),
      },
    },
  };
}

describe("Job Application Status Emails & Unified Notifier", () => {
  const originalEmailFrom = process.env.EMAIL_FROM;
  const originalResendFrom = process.env.RESEND_FROM_EMAIL;
  const originalResendKey = process.env.RESEND_API_KEY;

  afterEach(() => {
    if (originalEmailFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = originalEmailFrom;

    if (originalResendFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = originalResendFrom;

    if (originalResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalResendKey;

    vi.restoreAllMocks();
  });

  it("builds safe HTML and text templates for all 5 application statuses", () => {
    const submitted = buildApplicationStatusEmail({
      recipientName: "Samira",
      applicationId: "app-101",
      status: "submitted",
      roleTitle: "Senior Backend Engineer",
      companyName: "Stripe",
      location: "Remote",
      applicationType: "automated",
      confirmationText: "Thank you for applying to Stripe! Confirmation #9981.",
      siteUrl: "https://jobvanta.com",
    });

    expect(submitted.subject).toBe("Application Submitted: Senior Backend Engineer at Stripe");
    expect(submitted.html).toContain("Verified &amp; Submitted");
    expect(submitted.html).toContain("Confirmation #9981.");
    expect(submitted.html).toContain("https://jobvanta.com/applications/app-101/prepare");
    expect(submitted.text).toContain("Employer Confirmation: Thank you for applying to Stripe!");

    const manualSubmitted = buildApplicationStatusEmail({
      recipientName: "Samira",
      applicationId: "app-102",
      status: "submitted",
      roleTitle: "Product Designer",
      companyName: "Linear",
      applicationType: "manual",
      siteUrl: "https://jobvanta.com",
    });
    expect(manualSubmitted.subject).toBe("Application Tracked: Product Designer at Linear");
    expect(manualSubmitted.html).toContain("Manual Application Tracked");

    const needsInfo = buildApplicationStatusEmail({
      recipientName: "Samira",
      applicationId: "app-103",
      status: "needs_info",
      roleTitle: "Frontend Engineer",
      companyName: "Vercel",
      missingFields: [
        { label: "Are you authorized to work in the US?" },
        { question: "Expected salary range" },
      ],
      siteUrl: "https://jobvanta.com",
    });
    expect(needsInfo.subject).toBe("Quick Input Needed: Frontend Engineer at Vercel");
    expect(needsInfo.html).toContain("Are you authorized to work in the US?");
    expect(needsInfo.html).toContain("Expected salary range");
    expect(needsInfo.html).toContain("No AI Auto-Apply quota has been deducted yet.");

    const actionRequired = buildApplicationStatusEmail({
      recipientName: "Samira",
      applicationId: "app-104",
      status: "action_required",
      roleTitle: "ML Engineer",
      companyName: "Anthropic",
      errorMessage: "Cloudflare Turnstile verification required.",
      applyUrl: "https://boards.greenhouse.io/anthropic/jobs/123",
      siteUrl: "https://jobvanta.com",
    });
    expect(actionRequired.subject).toContain("Action Needed:");
    expect(actionRequired.html).toContain("Cloudflare Turnstile verification required.");
    expect(actionRequired.html).toContain("https://boards.greenhouse.io/anthropic/jobs/123");
    expect(actionRequired.html).toContain("no AI Auto-Apply quota was deducted");

    const failed = buildApplicationStatusEmail({
      recipientName: "Samira",
      applicationId: "app-105",
      status: "failed",
      roleTitle: "DevOps Engineer",
      companyName: "Datadog",
      errorMessage: "Employer portal returned HTTP 503.",
      applyUrl: "https://careers.datadoghq.com/detail/99",
      siteUrl: "https://jobvanta.com",
    });
    expect(failed.subject).toContain("Application Could Not Be Completed:");
    expect(failed.html).toContain("Employer portal returned HTTP 503.");
    expect(failed.html).toContain("Retry in JobVanta");

    const checking = buildApplicationStatusEmail({
      recipientName: "Samira",
      applicationId: "app-106",
      status: "checking",
      roleTitle: "Full-Stack Engineer",
      companyName: "Supabase",
      siteUrl: "https://jobvanta.com",
    });
    expect(checking.subject).toBe("Application Started: Full-Stack Engineer at Supabase");
    expect(checking.html).toContain("Track Live Progress");
  });

  it("escapes untrusted HTML and blocks non-HTTP apply URLs", () => {
    const email = buildApplicationStatusEmail({
      recipientName: '<script>alert("hi")</script>',
      applicationId: "app-xss",
      status: "failed",
      roleTitle: 'Engineer <img src=x onerror="evil()">',
      companyName: "Acme & <b>Co</b>",
      errorMessage: "<b>Bad</b> & risky",
      applyUrl: "javascript:alert(1)",
      siteUrl: "https://jobvanta.com",
    });

    expect(email.html).not.toContain("<script>");
    expect(email.html).not.toContain("<img src=x");
    expect(email.html).not.toContain("javascript:alert(1)");
    expect(email.html).toContain("Acme &amp; &lt;b&gt;Co&lt;/b&gt;");
    expect(email.html).toContain("&lt;b&gt;Bad&lt;/b&gt; &amp; risky");
  });

  it("resolves EMAIL_FROM before RESEND_FROM_EMAIL before default sender", () => {
    delete process.env.EMAIL_FROM;
    delete process.env.RESEND_FROM_EMAIL;
    expect(getConfiguredFromEmail()).toBe("JobVanta <no-reply@jobvanta.ai>");

    process.env.RESEND_FROM_EMAIL = "JobVanta <alerts@jobvanta.ai>";
    expect(getConfiguredFromEmail()).toBe("JobVanta <alerts@jobvanta.ai>");

    process.env.EMAIL_FROM = "JobVanta Primary <updates@jobvanta.ai>";
    expect(getConfiguredFromEmail()).toBe("JobVanta Primary <updates@jobvanta.ai>");
  });

  it("builds push copy for all statuses including failed", () => {
    const failedCopy = buildApplicationStatusPushCopy({
      applicationId: "app-9",
      status: "failed",
      roleTitle: "Staff Engineer",
      companyName: "Figma",
    });
    expect(failedCopy.title).toBe("Application Could Not Be Completed");
    expect(failedCopy.body).toContain("no quota used");
    expect(failedCopy.deepLink).toBe("/(tabs)/applications");
  });

  it("respects application_updates_enabled=false opt-out and duplicate protection", async () => {
    delete process.env.RESEND_API_KEY;

    const optedOutClient = makeMockSupabase({
      prefs: { application_updates_enabled: false },
    });
    const optedOutRes = await notifyApplicationStatus(optedOutClient, {
      userId: "user-1",
      applicationId: "app-1",
      status: "submitted",
      roleTitle: "Engineer",
      companyName: "Stripe",
    });
    expect(optedOutRes.skipped).toBe(true);
    expect(optedOutRes.reason).toBe("application_updates_disabled");

    const dupClient = makeMockSupabase({
      prefs: null, // defaults to enabled
      duplicatePush: true,
    });
    const dupRes = await notifyApplicationStatus(dupClient, {
      userId: "user-1",
      applicationId: "app-1",
      status: "submitted",
      roleTitle: "Engineer",
      companyName: "Stripe",
    });
    expect(dupRes.skipped).toBe(true);
    expect(dupRes.reason).toBe("duplicate");
    expect(dupRes.email?.reason).toBe("duplicate");

    const unconfiguredClient = makeMockSupabase({
      prefs: null,
      profile: { email: "candidate@example.com", full_name: "Alex" },
    });
    const unconfiguredRes = await notifyApplicationStatus(unconfiguredClient, {
      userId: "user-1",
      applicationId: "app-2",
      status: "checking",
      roleTitle: "Engineer",
      companyName: "Stripe",
    });
    expect(unconfiguredRes.skipped).toBe(false);
    expect(unconfiguredRes.push).toBeUndefined(); // checking does not send noisy mobile push
    expect(unconfiguredRes.email?.reason).toBe("resend_not_configured");
  });
});
