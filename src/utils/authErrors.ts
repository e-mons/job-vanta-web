export type AuthErrorCategory =
  | "invalid_credentials"
  | "email_not_confirmed"
  | "user_already_exists"
  | "email_rate_limit"
  | "otp_expired"
  | "invalid_otp"
  | "over_request_rate_limit"
  | "user_disabled"
  | "connection_error"
  | "unknown";

export type AuthErrorDetails = {
  category: AuthErrorCategory;
  title: string;
  message: string;
  hint?: string;
  actionType?:
    | "signin"
    | "reset_password"
    | "resend_verification"
    | "enter_code"
    | "wait"
    | "signup"
    | "retry"
    | "support";
  email?: string;
  retryAfterSeconds?: number;
};

export type AuthActionResult = {
  success: boolean;
  error?: AuthErrorDetails;
  mfaRequired?: boolean;
  next?: string;
};

/**
 * Extracts wait duration in seconds from Supabase rate-limit errors,
 * e.g. "For security purposes, you can only request this after 36 seconds."
 */
export function extractRetryAfterSeconds(error: any): number | null {
  const rawMsg = String(error?.message || error?.error_description || "");
  const match = rawMsg.match(/after\s+(\d+)\s*seconds?/i) || rawMsg.match(/(\d+)\s*seconds?/i);
  if (match && match[1]) {
    const secs = parseInt(match[1], 10);
    if (!Number.isNaN(secs) && secs > 0) {
      return secs;
    }
  }
  return null;
}

/**
 * Detects Supabase Auth's silent anti-enumeration response when signUp()
 * is called with an email that is ALREADY registered and confirmed.
 * Supabase returns HTTP 200 with error: null, session: null, and user.identities: []
 * and sends NO confirmation email.
 */
export function isRepeatedSignupResponse(data: any): boolean {
  const user = data?.user;
  if (!user || data?.session) return false;
  return Array.isArray(user.identities) && user.identities.length === 0;
}

/**
 * Classifies raw Supabase Auth or network errors into clear, sensible,
 * and user-actionable error categories.
 * 100% synchronized with mobile/src/utils/authErrors.ts.
 */
export function classifyAuthError(error: any, email?: string): AuthErrorDetails {
  const rawMsg = (error?.message || "").toLowerCase();
  const rawCode = (error?.code || "").toLowerCase();
  const status = error?.status;

  // 1. Account Already Exists
  if (
    rawCode === "user_already_exists" ||
    rawCode === "email_exists" ||
    rawMsg.includes("already registered") ||
    rawMsg.includes("already exists") ||
    rawMsg.includes("already been registered")
  ) {
    return {
      category: "user_already_exists",
      title: "Account already exists",
      message: email
        ? `An account with ${email} is already registered and verified.`
        : "An account with this email address is already registered.",
      hint: "Please sign in with your password, continue with Google if you used Google, or reset your password if you forgot it.",
      actionType: "signin",
      email,
    };
  }

  // 2. Unconfirmed Email
  if (
    rawCode === "email_not_confirmed" ||
    rawMsg.includes("email not confirmed") ||
    rawMsg.includes("not confirmed") ||
    rawMsg.includes("unconfirmed")
  ) {
    return {
      category: "email_not_confirmed",
      title: "Email verification required",
      message: "Your account was created, but your email address has not been confirmed yet.",
      hint: "Please enter the 6-digit verification code sent to your email, or request a fresh code.",
      actionType: "enter_code",
      email,
    };
  }

  // 3. Invalid or Expired OTP (Supabase GoTrue returns code 'otp_expired' with
  //    "Token has expired or is invalid" for BOTH wrong digits and expired codes)
  if (
    rawCode === "otp_disabled" ||
    rawMsg.includes("expired or is invalid") ||
    rawMsg.includes("token is invalid") ||
    rawMsg.includes("invalid otp") ||
    rawMsg.includes("invalid token")
  ) {
    return {
      category: "invalid_otp",
      title: "Invalid or expired code",
      message: "The 6-digit code you entered is incorrect or has expired.",
      hint: "Double-check the latest email from JobVanta (including Spam/Junk) or request a new code.",
      actionType: "resend_verification",
      email,
    };
  }

  // 4. Explicitly Expired OTP
  if (
    rawCode === "otp_expired" ||
    rawMsg.includes("token has expired") ||
    rawMsg.includes("otp has expired") ||
    rawMsg.includes("code has expired")
  ) {
    return {
      category: "otp_expired",
      title: "Verification code expired",
      message: "This 6-digit code has expired or was replaced by a newer code.",
      hint: "Click Resend verification code below to receive a fresh 6-digit code.",
      actionType: "resend_verification",
      email,
    };
  }

  // 5. Email Send Rate Limit
  if (
    rawCode === "over_email_send_rate_limit" ||
    rawMsg.includes("only request this after") ||
    rawMsg.includes("email rate limit")
  ) {
    const retryAfterSeconds = extractRetryAfterSeconds(error) || 60;
    return {
      category: "email_rate_limit",
      title: "Code recently sent",
      message: `A verification code was recently sent. Please wait ${retryAfterSeconds} seconds before requesting another.`,
      hint: "Check your inbox and Spam/Junk folder for the code already sent, or enter it now.",
      actionType: "enter_code",
      email,
      retryAfterSeconds,
    };
  }

  // 6. Rate Limit / Too Many Attempts
  if (
    status === 429 ||
    rawCode === "over_request_rate_limit" ||
    rawMsg.includes("too many requests") ||
    rawMsg.includes("rate limit") ||
    rawMsg.includes("security purposes")
  ) {
    const retryAfterSeconds = extractRetryAfterSeconds(error) || undefined;
    return {
      category: "over_request_rate_limit",
      title: "Too many attempts",
      message: retryAfterSeconds
        ? `Requests are temporarily paused for security. Please try again in ${retryAfterSeconds} seconds.`
        : "Attempts have been temporarily paused for your account security.",
      hint: "Please wait a moment before trying again, or reset your password to regain access immediately.",
      actionType: "wait",
      email,
      retryAfterSeconds,
    };
  }

  // 7. User Banned or Disabled
  if (
    rawCode.includes("disabled") ||
    rawCode.includes("banned") ||
    rawMsg.includes("user is disabled") ||
    rawMsg.includes("user has been disabled") ||
    rawMsg.includes("banned")
  ) {
    return {
      category: "user_disabled",
      title: "Account unavailable",
      message: "This account is currently disabled or suspended.",
      hint: "If you believe this is an error, please reach out to JobVanta support for assistance.",
      actionType: "support",
      email,
    };
  }

  // 8. Connection or Gateway Issue
  if (
    rawMsg.includes("fetch failed") ||
    rawMsg.includes("network") ||
    rawMsg.includes("timeout") ||
    rawMsg.includes("enotfound") ||
    rawMsg.includes("econnreset") ||
    status === 502 ||
    status === 503 ||
    status === 504
  ) {
    return {
      category: "connection_error",
      title: "Connection issue",
      message: "Unable to reach the authentication service right now.",
      hint: "Please check your internet connection and try again in a few moments.",
      actionType: "retry",
      email,
    };
  }

  // 9. Invalid Credentials
  if (
    rawCode === "invalid_credentials" ||
    rawCode === "invalid_grant" ||
    rawMsg.includes("invalid login credentials") ||
    rawMsg.includes("invalid credentials") ||
    rawMsg.includes("invalid password") ||
    rawMsg.includes("user not found") ||
    rawMsg.includes("could not authenticate user")
  ) {
    return {
      category: "invalid_credentials",
      title: "Incorrect email or password",
      message: "The email address or password you entered does not match our records.",
      hint: "Please double-check your spelling, ensure Caps Lock is off, or reset your password if you've forgotten it.",
      actionType: "reset_password",
      email,
    };
  }

  // 10. Generic Fallback
  return {
    category: "unknown",
    title: "Authentication error",
    message: error?.message || "We could not complete your request with the provided details.",
    hint: "Please verify your details and try again.",
    actionType: "retry",
    email,
  };
}
