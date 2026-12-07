import { describe, it, expect } from "vitest";
import {
  getFriendlyErrorMessage,
  isDnsOrPreConnectError,
  isTransientNetworkError,
} from "../../../../mobile/src/utils/errors";

describe("Phase 3: Mobile Network Error Sanitization & Classification", () => {
  it("sanitizes the exact Android OkHttp UnknownHostException from tester screenshots", () => {
    const rawErr = new Error(
      'fetch failed: java.net.UnknownHostException: Unable to resolve host "www.jobvanta.ai": No address associated with hostname'
    );
    expect(isDnsOrPreConnectError(rawErr)).toBe(true);
    expect(isTransientNetworkError(rawErr)).toBe(true);

    const friendly = getFriendlyErrorMessage(rawErr);
    expect(friendly).not.toContain("java.net");
    expect(friendly).not.toContain("UnknownHostException");
    expect(friendly).toContain("Unable to connect to JobVanta");
  });

  it("classifies AbortError and SocketTimeoutException as friendly timeouts", () => {
    const abortErr: any = new Error("Aborted");
    abortErr.name = "AbortError";
    expect(isTransientNetworkError(abortErr)).toBe(true);
    expect(getFriendlyErrorMessage(abortErr)).toContain("taking longer than expected");

    const socketErr = new Error("fetch failed: java.net.SocketTimeoutException: timeout");
    expect(isTransientNetworkError(socketErr)).toBe(true);
    expect(getFriendlyErrorMessage(socketErr)).toContain("taking longer than expected");
  });

  it("translates HTTP 409, 429, 401, and gateway HTML errors cleanly", () => {
    expect(getFriendlyErrorMessage({ status: 409, message: "already in progress" })).toContain(
      "already running"
    );
    expect(getFriendlyErrorMessage({ status: 429, message: "Too many requests" })).toContain(
      "Too many requests"
    );
    expect(getFriendlyErrorMessage({ status: 401, message: "Unauthorized" })).toContain(
      "session has expired"
    );
    expect(getFriendlyErrorMessage(new Error("<!DOCTYPE html><html>502 Bad Gateway</html>"))).toContain(
      "temporarily unreachable"
    );
  });

  it("hides leaked internal Gemini 404/permission errors while preserving normal messages", () => {
    expect(
      getFriendlyErrorMessage(
        new Error('Gemini (gemini-2.5-flash) failed: 404 not found')
      )
    ).toContain("temporary snag");

    expect(getFriendlyErrorMessage(new Error("Please enter at least 3 bullet points."))).toBe(
      "Please enter at least 3 bullet points."
    );
  });
});
