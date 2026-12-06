import { describe, it, expect } from "vitest";
import {
  appendDeduplicatedLog,
  mergeServerExecutionLogs,
  shouldHydrateActiveApplication,
  isTransientTrackingStatus,
  buildSubmissionReceiptBadges,
  HYDRATION_WINDOW_MS,
} from "../trackerHelpers";

describe("Audit #12 — Live Agent Tracker Helpers", () => {
  it("deduplicates repeated polling status logs so identical entries never spam", () => {
    let logs = appendDeduplicatedLog([], "Inspecting live employer form...", "info", "08:00:01");
    logs = appendDeduplicatedLog(logs, "Inspecting live employer form...", "info", "08:00:03");
    logs = appendDeduplicatedLog(logs, "Inspecting live employer form...", "info", "08:00:05");
    expect(logs).toHaveLength(1);

    logs = appendDeduplicatedLog(logs, "Required details needed (2 fields).", "warning", "08:00:07");
    expect(logs).toHaveLength(2);
  });

  it("merges persisted server execution_logs cleanly without duplicates", () => {
    const merged = mergeServerExecutionLogs(
      [{ id: "c1", timestamp: "08:00:00", message: "Checking...", type: "info" }],
      [
        { timestamp: "2026-12-05T08:00:02.000Z", stage: "navigate", message: "Loading employer form", level: "info" },
        { timestamp: "2026-12-05T08:00:04.000Z", stage: "resume", message: "Attached PDF resume", level: "success" },
        { timestamp: "2026-12-05T08:00:04.000Z", stage: "resume", message: "Attached PDF resume", level: "success" },
        { timestamp: "2026-12-05T08:00:09.000Z", stage: "verify", message: "Verified employer confirmation", level: "success" },
      ]
    );

    expect(merged).toHaveLength(3);
    expect(merged[0].message).toBe("Loading employer form");
    expect(merged[1].type).toBe("success");
    expect(merged[2].message).toBe("Verified employer confirmation");
  });

  it("hydrates only recent in-flight or paused automated applications within 30 minutes", () => {
    const now = Date.parse("2026-12-05T09:00:00.000Z");

    expect(
      shouldHydrateActiveApplication(
        {
          application_type: "automated",
          status: "needs_info",
          updated_at: new Date(now - 5 * 60 * 1000).toISOString(),
        },
        now
      )
    ).toBe(true);

    expect(
      shouldHydrateActiveApplication(
        {
          application_type: "automated",
          status: "action_required",
          updated_at: new Date(now - 10 * 60 * 1000).toISOString(),
        },
        now
      )
    ).toBe(true);

    // Too old (> 30m)
    expect(
      shouldHydrateActiveApplication(
        {
          application_type: "automated",
          status: "checking",
          updated_at: new Date(now - HYDRATION_WINDOW_MS - 60_000).toISOString(),
        },
        now
      )
    ).toBe(false);

    // Already submitted or manual should not auto-pop dock
    expect(
      shouldHydrateActiveApplication(
        {
          application_type: "automated",
          status: "submitted",
          updated_at: new Date(now - 10_000).toISOString(),
        },
        now
      )
    ).toBe(false);
    expect(
      shouldHydrateActiveApplication(
        {
          application_type: "manual",
          status: "checking",
          updated_at: new Date(now - 10_000).toISOString(),
        },
        now
      )
    ).toBe(false);
  });

  it("enables polling only for transient execution statuses", () => {
    expect(isTransientTrackingStatus("checking")).toBe(true);
    expect(isTransientTrackingStatus("queued")).toBe(true);
    expect(isTransientTrackingStatus("applying")).toBe(true);
    expect(isTransientTrackingStatus("needs_info")).toBe(false);
    expect(isTransientTrackingStatus("action_required")).toBe(false);
    expect(isTransientTrackingStatus("submitted")).toBe(false);
    expect(isTransientTrackingStatus("failed")).toBe(false);
    expect(isTransientTrackingStatus("idle")).toBe(false);
  });

  it("builds verified submission receipt badges cleanly", () => {
    const result = buildSubmissionReceiptBadges(
      {
        platform: "greenhouse",
        resumeUploaded: true,
        fieldsFilledCount: 7,
        verifiedAt: "2026-12-05T08:15:30.000Z",
        confirmationSnippet: "thank you for applying",
      },
      "Thank you for applying to Acme Corp!"
    );

    expect(result.badges.map((b) => b.key)).toEqual(["resume", "fields", "verified"]);
    expect(result.badges[0].label).toBe("PDF Resume Attached");
    expect(result.badges[1].label).toBe("7 Form Fields Filled");
    expect(result.confirmationNote).toBe("Thank you for applying to Acme Corp!");
  });
});
