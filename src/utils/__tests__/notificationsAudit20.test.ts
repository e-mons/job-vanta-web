import { describe, expect, it } from "vitest";
import {
  isValidExpoPushToken,
  isValidIanaTimezone,
  isWithinQuietHours,
  sanitizeNotificationDeepLink,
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
});
