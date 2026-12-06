import { describe, it, expect } from "vitest";
import {
  classifyAuthError as webClassify,
  extractRetryAfterSeconds as webExtractSeconds,
  isRepeatedSignupResponse as webIsRepeatedSignup,
} from "../authErrors";
import {
  classifyAuthError as mobileClassify,
  extractRetryAfterSeconds as mobileExtractSeconds,
  isRepeatedSignupResponse as mobileIsRepeatedSignup,
} from "../../../../mobile/src/utils/authErrors";

describe("Auth & OTP Error Helpers (Web + Mobile Parity)", () => {
  it("detects Supabase silent repeated-signup obfuscated response (identities: [])", () => {
    const repeatedSignup = {
      user: { id: "95744331-d18d-468b-ae06-4a4dea5c162e", email: "brightelo2005@gmail.com", identities: [] },
      session: null,
    };
    const genuineNewSignup = {
      user: {
        id: "new-id",
        email: "newuser@example.com",
        identities: [{ id: "ident-1", provider: "email" }],
      },
      session: null,
    };
    const autoconfirmSignup = {
      user: { id: "auto-id", email: "auto@example.com", identities: [] },
      session: { access_token: "tok" },
    };

    expect(webIsRepeatedSignup(repeatedSignup)).toBe(true);
    expect(mobileIsRepeatedSignup(repeatedSignup)).toBe(true);

    expect(webIsRepeatedSignup(genuineNewSignup)).toBe(false);
    expect(mobileIsRepeatedSignup(genuineNewSignup)).toBe(false);

    expect(webIsRepeatedSignup(autoconfirmSignup)).toBe(false);
    expect(mobileIsRepeatedSignup(autoconfirmSignup)).toBe(false);
  });

  it("extracts retry-after seconds from Supabase 429 rate-limit messages", () => {
    const err = {
      status: 429,
      code: "over_email_send_rate_limit",
      message: "For security purposes, you can only request this after 36 seconds.",
    };
    expect(webExtractSeconds(err)).toBe(36);
    expect(mobileExtractSeconds(err)).toBe(36);
    expect(webExtractSeconds({ message: "No timer here" })).toBeNull();
    expect(mobileExtractSeconds({ message: "No timer here" })).toBeNull();
  });

  it("classifies Supabase live verifyOtp error (code: otp_expired, 'Token has expired or is invalid') accurately", () => {
    const err = {
      status: 403,
      code: "otp_expired",
      message: "Token has expired or is invalid",
    };
    const webRes = webClassify(err, "brightelo2005@gmail.com");
    const mobileRes = mobileClassify(err, "brightelo2005@gmail.com");

    expect(webRes.category).toBe("invalid_otp");
    expect(mobileRes.category).toBe("invalid_otp");
    expect(webRes.message.toLowerCase()).toContain("incorrect or has expired");
    expect(mobileRes.message.toLowerCase()).toContain("incorrect or has expired");
  });

  it("classifies email send rate limit with parsed seconds", () => {
    const err = {
      status: 429,
      code: "over_email_send_rate_limit",
      message: "For security purposes, you can only request this after 42 seconds.",
    };
    const webRes = webClassify(err, "test@jobvanta.ai");
    const mobileRes = mobileClassify(err, "test@jobvanta.ai");

    expect(webRes.category).toBe("email_rate_limit");
    expect(mobileRes.category).toBe("email_rate_limit");
    expect(webRes.retryAfterSeconds).toBe(42);
    expect(mobileRes.retryAfterSeconds).toBe(42);
  });

  it("classifies explicit user_already_exists and email_not_confirmed consistently", () => {
    const existsErr = { code: "user_already_exists", message: "User already registered" };
    expect(webClassify(existsErr, "a@b.com").category).toBe("user_already_exists");
    expect(mobileClassify(existsErr, "a@b.com").category).toBe("user_already_exists");

    const unconfirmedErr = { code: "email_not_confirmed", message: "Email not confirmed" };
    expect(webClassify(unconfirmedErr, "a@b.com").category).toBe("email_not_confirmed");
    expect(mobileClassify(unconfirmedErr, "a@b.com").category).toBe("email_not_confirmed");
  });
});
