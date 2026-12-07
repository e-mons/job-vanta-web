import { describe, expect, it } from "vitest";
import {
  PUSH_PROMPT_COOLDOWN_MS,
  classifyPushRegistrationError,
  shouldShowPushOptInPromptDecision,
} from "../../../../mobile/src/utils/pushRegistrationHelpers";

describe("Priority 2: Mobile Push Opt-In & Registration Diagnostics", () => {
  it("shows post-login opt-in prompt only for physical devices with undetermined OS permission", () => {
    const now = 1_750_000_000_000;

    // Fresh physical device with undetermined permission -> show
    expect(
      shouldShowPushOptInPromptDecision({
        isPhysicalDevice: true,
        permissionStatus: "undetermined",
        promptState: null,
        nowMs: now,
      })
    ).toBe(true);

    // Simulator -> never prompt
    expect(
      shouldShowPushOptInPromptDecision({
        isPhysicalDevice: false,
        permissionStatus: "undetermined",
        promptState: null,
        nowMs: now,
      })
    ).toBe(false);

    // Already granted or explicitly denied -> never prompt
    expect(
      shouldShowPushOptInPromptDecision({
        isPhysicalDevice: true,
        permissionStatus: "granted",
        promptState: null,
        nowMs: now,
      })
    ).toBe(false);
    expect(
      shouldShowPushOptInPromptDecision({
        isPhysicalDevice: true,
        permissionStatus: "denied",
        promptState: null,
        nowMs: now,
      })
    ).toBe(false);

    // Already completed -> never prompt again
    expect(
      shouldShowPushOptInPromptDecision({
        isPhysicalDevice: true,
        permissionStatus: "undetermined",
        promptState: { status: "completed", updatedAt: now - 1000 },
        nowMs: now,
      })
    ).toBe(false);

    // Dismissed recently (within 14-day cooldown) -> do not nag
    expect(
      shouldShowPushOptInPromptDecision({
        isPhysicalDevice: true,
        permissionStatus: "undetermined",
        promptState: { status: "dismissed", updatedAt: now - (PUSH_PROMPT_COOLDOWN_MS - 60_000) },
        nowMs: now,
      })
    ).toBe(false);

    // Dismissed past 14-day cooldown -> eligible to ask again
    expect(
      shouldShowPushOptInPromptDecision({
        isPhysicalDevice: true,
        permissionStatus: "undetermined",
        promptState: { status: "dismissed", updatedAt: now - (PUSH_PROMPT_COOLDOWN_MS + 1000) },
        nowMs: now,
      })
    ).toBe(true);
  });

  it("classifies Android FCM, iOS APNs, network, and generic push registration errors cleanly", () => {
    const fcmErr = classifyPushRegistrationError(
      new Error("Default FirebaseApp is not initialized in this process com.jobvanta.app."),
      "android"
    );
    expect(fcmErr.errorCode).toBe("fcm_not_configured");
    expect(fcmErr.message).toContain("Firebase messaging setup missing");

    const apnsErr = classifyPushRegistrationError(
      new Error('no valid "aps-environment" entitlement string found for application'),
      "ios"
    );
    expect(apnsErr.errorCode).toBe("apns_not_configured");
    expect(apnsErr.message).toContain("iOS build provisioning profile");

    const netErr = classifyPushRegistrationError(
      new Error("Network request failed"),
      "android"
    );
    expect(netErr.errorCode).toBe("network_error");
    expect(netErr.message).toContain("internet connection");

    const unknownErr = classifyPushRegistrationError(new Error("Unexpected token failure"), "ios");
    expect(unknownErr.errorCode).toBe("token_error");
    expect(unknownErr.message).toContain("Retry Sync");
  });
});
