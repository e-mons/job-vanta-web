import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isValidExpoPushToken,
  isValidIanaTimezone,
  isWithinQuietHours,
  recordInAppNotification,
  sanitizeNotificationDeepLink,
  sendPushToUser,
} from "../expoPush";
import {
  buildInterviewReminderEmail,
  buildJobMatchDigestEmail,
  escapeHtml,
} from "../emailDigest";
import { resolveMobileRoute, resolveWebRoute } from "../appRoutes";
import {
  isFrequencyDue,
  matchesLocationAndRoleFilters,
} from "../../inngest/functions/jobMatchNotifications";

describe("Audit #20 (F24): Notifications, Deep Links, Quiet Hours & Email Digests", () => {
  it("validates Expo push tokens and IANA timezones strictly", () => {
    expect(isValidExpoPushToken("ExponentPushToken[abc123XYZ]")).toBe(true);
    expect(isValidExpoPushToken("ExpoPushToken[device-token-1]")).toBe(true);
    expect(isValidExpoPushToken("invalid-token")).toBe(false);
    expect(isValidExpoPushToken("")).toBe(false);

    expect(isValidIanaTimezone("UTC")).toBe(true);
    expect(isValidIanaTimezone("America/New_York")).toBe(true);
    expect(isValidIanaTimezone("Europe/London")).toBe(true);
    expect(isValidIanaTimezone("Mars/Olympus_Mons")).toBe(false);
    expect(isValidIanaTimezone("")).toBe(false);
  });

  it("enforces strict internal allowlist on notification deep links", () => {
    expect(sanitizeNotificationDeepLink("/jobs/abc-123")).toBe("/jobs/abc-123");
    expect(sanitizeNotificationDeepLink("/applications/app-1/prepare?tab=refresh")).toBe(
      "/applications/app-1/prepare?tab=refresh"
    );
    expect(sanitizeNotificationDeepLink("/(tabs)/jobs")).toBe("/(tabs)/jobs");
    expect(sanitizeNotificationDeepLink("/notifications")).toBe("/notifications");

    // Blocks external URLs, protocol-relative URLs, traversal/backslashes, unknown paths
    expect(sanitizeNotificationDeepLink("https://evil.com/phish")).toBeNull();
    expect(sanitizeNotificationDeepLink("//evil.com/jobs")).toBeNull();
    expect(sanitizeNotificationDeepLink("/jobs\\evil")).toBeNull();
    expect(sanitizeNotificationDeepLink("/admin/secret")).toBeNull();
    expect(sanitizeNotificationDeepLink("javascript:alert(1)")).toBeNull();
  });

  it("evaluates overnight and daytime quiet hours accurately", () => {
    // 23:30 UTC inside 22:00 -> 08:00
    expect(isWithinQuietHours("22:00", "08:00", "UTC", new Date("2026-12-05T23:30:00Z"))).toBe(true);
    // 03:00 UTC inside 22:00 -> 08:00
    expect(isWithinQuietHours("22:00", "08:00", "UTC", new Date("2026-12-05T03:00:00Z"))).toBe(true);
    // 14:00 UTC outside 22:00 -> 08:00
    expect(isWithinQuietHours("22:00", "08:00", "UTC", new Date("2026-12-05T14:00:00Z"))).toBe(false);
    // Daytime window 13:00 -> 15:00
    expect(isWithinQuietHours("13:00", "15:00", "UTC", new Date("2026-12-05T14:00:00Z"))).toBe(true);
    // Identical start/end disabled
    expect(isWithinQuietHours("22:00", "22:00", "UTC", new Date("2026-12-05T22:00:00Z"))).toBe(false);
  });

  it("maps Web and Mobile notification inbox vs settings routes symmetrically", () => {
    expect(resolveWebRoute("/notifications")).toBe("/dashboard/notifications");
    expect(resolveWebRoute("/notifications/settings")).toBe("/dashboard/notifications?tab=settings");
    expect(resolveMobileRoute("/dashboard/notifications")).toBe("/notifications");
    expect(resolveMobileRoute("/dashboard/notifications?tab=settings")).toBe(
      "/notifications/settings"
    );
  });

  it("escapes untrusted HTML and builds safe Job Match & Interview Reminder emails", () => {
    expect(escapeHtml('<script>alert("xss")</script>')).toBe(
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"
    );

    const digest = buildJobMatchDigestEmail({
      recipientName: "Alex <b>Smith</b>",
      frequency: "daily",
      siteUrl: "https://jobvanta.com",
      matches: [
        {
          id: "job-1",
          title: 'Senior <img src=x onerror=alert(1)> Engineer',
          company: "Acme & Co",
          location: "Remote",
          score: 92,
        },
      ],
    });

    expect(digest.subject).toContain("92% Match");
    expect(digest.html).not.toContain("<img src=x");
    expect(digest.html).not.toContain("<b>Smith</b>");
    expect(digest.html).toContain("Acme &amp; Co");
    expect(digest.html).toContain("https://jobvanta.com/dashboard/notifications?tab=settings");
    expect(digest.html).toContain("https://jobvanta.com/jobs/job-1");

    const reminder = buildInterviewReminderEmail({
      recipientName: "Alex",
      applicationId: "app-42",
      roleTitle: "Staff Frontend Engineer",
      companyName: "Stripe",
      interviewAtIso: "2026-12-06T16:00:00Z",
      windowLabel: "2h",
      siteUrl: "https://jobvanta.com",
    });

    expect(reminder.subject).toContain("Interview in ~2h");
    expect(reminder.html).toContain("/applications/app-42/prepare?tab=refresh");
    expect(reminder.html).toContain("Open 5-Minute Refresh Mode");
  });

  it("evaluates job-match frequency cadence and role/location filters accurately", () => {
    const now = Date.parse("2026-12-05T15:00:00Z");
    expect(isFrequencyDue("daily", null, now)).toBe(true);
    expect(isFrequencyDue("daily", "2026-12-05T10:00:00Z", now)).toBe(false);
    expect(isFrequencyDue("daily", "2026-12-04T12:00:00Z", now)).toBe(true);
    expect(isFrequencyDue("instant", "2026-12-05T13:30:00Z", now)).toBe(true);
    expect(isFrequencyDue("instant", "2026-12-05T14:30:00Z", now)).toBe(false);

    expect(
      matchesLocationAndRoleFilters(
        {
          title: "Senior React Engineer",
          description: "TypeScript and Next.js role",
          location: "Remote - US",
          tags: ["React", "TypeScript"],
        },
        {
          remote_only: true,
          target_roles: ["React Engineer"],
          target_keywords: ["TypeScript"],
        }
      )
    ).toBe(true);

    expect(
      matchesLocationAndRoleFilters(
        {
          title: "Senior React Engineer",
          description: "On-site in Austin",
          location: "Austin, TX",
          tags: ["React"],
        },
        {
          remote_only: true,
        }
      )
    ).toBe(false);
  });

  it("records cloud-synced in-app notifications safely and sanitizes deep links", async () => {
    const insertedRows: any[] = [];
    const mockAdmin = {
      from: (table: string) => {
        if (table === "push_notification_logs") {
          return {
            insert: (row: any) => {
              insertedRows.push(row);
              return {
                select: () => ({
                  maybeSingle: async () => ({ data: { id: "log-uuid-123" }, error: null }),
                }),
              };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    const res = await recordInAppNotification(mockAdmin, {
      userId: "user-abc",
      notificationType: "test",
      title: "JobVanta In-App Alerts Are Live",
      body: "Alerts Feed test body",
      deepLink: "https://evil.example/redirect",
      data: { isTest: true },
    });

    expect(res).toEqual({ recorded: true, id: "log-uuid-123", error: undefined });
    expect(insertedRows).toHaveLength(1);
    expect(insertedRows[0]).toMatchObject({
      user_id: "user-abc",
      notification_type: "test",
      status: "in_app",
      deep_link: "/dashboard/notifications",
      payload: expect.objectContaining({
        isTest: true,
        deliveryChannel: "in_app",
      }),
    });
  });

  it("handles in-app fallback vs strict push test when zero mobile devices are registered", async () => {
    const insertedRows: any[] = [];
    const mockAdmin = {
      from: (table: string) => {
        if (table === "user_push_tokens") {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({ data: [], error: null }),
              }),
            }),
          };
        }
        if (table === "push_notification_logs") {
          return {
            insert: async (row: any) => {
              insertedRows.push(row);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    // Strict mobile push test does not write an in_app row
    const strictPushRes = await sendPushToUser(mockAdmin, {
      userId: "user-1",
      notificationType: "test",
      title: "Test Push",
      body: "Body",
      bypassPreferences: true,
      recordInAppWhenNoDevice: false,
    });
    expect(strictPushRes.skipped).toBe(true);
    expect(strictPushRes.reason).toBe("no_active_device_tokens");
    expect(insertedRows).toHaveLength(0);

    // Non-test alert with fallback records an in_app row for web inbox
    const fallbackRes = await sendPushToUser(mockAdmin, {
      userId: "user-1",
      notificationType: "job_match",
      title: "95% Match Found",
      body: "Staff Engineer at Acme",
      deepLink: "/jobs/job-99",
      bypassPreferences: true,
      recordInAppWhenNoDevice: true,
    });
    expect(fallbackRes.inAppRecorded).toBe(true);
    expect(fallbackRes.skipped).toBe(false);
    expect(fallbackRes.reason).toBe("no_active_device_tokens");
    expect(insertedRows).toHaveLength(1);
    expect(insertedRows[0].status).toBe("in_app");
  });

  it("surfaces clear diagnostics for Expo InvalidCredentials and HTTP 401 auth errors", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const makeActiveTokenAdmin = () => ({
      from: (table: string) => {
        if (table === "user_push_tokens") {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({
                  data: [{ id: "tok-1", expo_push_token: "ExponentPushToken[valid123]", platform: "android" }],
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "push_notification_logs") {
          return {
            insert: async () => ({ error: null }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    });

    // 1. InvalidCredentials ticket error (missing FCM v1 or APNs key in EAS)
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [{ status: "error", message: "InvalidCredentials", details: { error: "InvalidCredentials" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    const invalidCredRes = await sendPushToUser(makeActiveTokenAdmin(), {
      userId: "user-1",
      notificationType: "test",
      title: "Test",
      body: "Body",
      bypassPreferences: true,
    });
    expect(invalidCredRes.sent).toBe(0);
    expect(invalidCredRes.failed).toBe(1);
    expect(invalidCredRes.reason).toContain("Android FCM v1 or iOS APNs");

    // 2. HTTP 401 when Expo Enhanced Push Security requires EXPO_ACCESS_TOKEN
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ errors: [{ message: "Unauthorized" }] }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })
    );
    const unauthRes = await sendPushToUser(makeActiveTokenAdmin(), {
      userId: "user-1",
      notificationType: "test",
      title: "Test",
      body: "Body",
      bypassPreferences: true,
    });
    expect(unauthRes.sent).toBe(0);
    expect(unauthRes.failed).toBe(1);
    expect(unauthRes.reason).toContain("EXPO_ACCESS_TOKEN");

    fetchSpy.mockRestore();
  });
});
