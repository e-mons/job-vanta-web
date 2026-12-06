"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import {
  classifyAuthError,
  extractRetryAfterSeconds,
  isRepeatedSignupResponse,
  type AuthActionResult,
} from "@/utils/authErrors";
import { sanitizeRelativeRedirect } from "@/utils/safeRedirect";
import { MIN_NEW_PASSWORD_LENGTH } from "@/utils/passwordStrength";

export async function login(formData: FormData): Promise<AuthActionResult> {
  const supabase = await createClient();
  const safeNext = sanitizeRelativeRedirect(formData.get("next") as string, "/dashboard");

  const email = ((formData.get("email") as string) || "").trim();
  const password = (formData.get("password") as string) || "";

  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    const errorDetails = classifyAuthError(error, email);
    return {
      success: false,
      error: errorDetails,
    };
  }

  // Enforce real Supabase TOTP MFA challenge when user has an enrolled AAL2 factor
  try {
    const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalData?.currentLevel === "aal1" && aalData?.nextLevel === "aal2") {
      return {
        success: false,
        mfaRequired: true,
        next: safeNext,
      };
    }
  } catch {
    // Proceed normally if MFA check is unavailable
  }

  revalidatePath("/", "layout");
  redirect(safeNext);
}

export type SignupActionResult = {
  success: boolean;
  email?: string;
  message?: string;
  code?: "user_already_exists" | "email_rate_limit" | "weak_password" | "invalid_input" | "error";
  retryAfterSeconds?: number;
};

export async function signup(formData: FormData): Promise<SignupActionResult> {
  const supabase = await createClient();
  const email = ((formData.get("email") as string) || "").trim().toLowerCase();
  const password = (formData.get("password") as string) || "";
  const fullName = ((formData.get("full_name") as string) || "").trim();

  if (!email || !email.includes("@")) {
    return { success: false, code: "invalid_input", message: "Please provide a valid email address." };
  }
  if (!password || password.length < MIN_NEW_PASSWORD_LENGTH) {
    return {
      success: false,
      code: "weak_password",
      message: `Password must be at least ${MIN_NEW_PASSWORD_LENGTH} characters.`,
    };
  }

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        full_name: fullName,
      },
    },
  });

  if (error) {
    const rawMsg = (error.message || "").toLowerCase();

    if (
      rawMsg.includes("already registered") ||
      rawMsg.includes("already exists") ||
      error.code === "user_already_exists"
    ) {
      return {
        success: false,
        code: "user_already_exists",
        email,
        message: `An account with ${email} is already registered. Please sign in or reset your password instead.`,
      };
    }

    if (rawMsg.includes("password should be at least") || rawMsg.includes("weak_password")) {
      return {
        success: false,
        code: "weak_password",
        message: "Password is too weak. Please use at least 6 characters with a combination of letters and numbers.",
      };
    }

    if (
      error.code === "over_email_send_rate_limit" ||
      rawMsg.includes("only request this after") ||
      rawMsg.includes("rate limit") ||
      error.status === 429
    ) {
      const secs = extractRetryAfterSeconds(error) || 60;
      return {
        success: false,
        code: "email_rate_limit",
        email,
        retryAfterSeconds: secs,
        message: `A verification code was recently sent to ${email}. Please wait ${secs} seconds or enter the code already in your inbox.`,
      };
    }

    return {
      success: false,
      code: "error",
      message: error.message || "Could not complete registration. Please try again.",
    };
  }

  // If user is already confirmed (e.g. autoconfirm enabled)
  if (data.session) {
    revalidatePath("/", "layout");
    return {
      success: true,
      email,
      message: "signed_in",
    };
  }

  // CRITICAL: Detect Supabase's silent repeated-signup response (already registered & confirmed)
  // Supabase returns HTTP 200 with identities: [] and sends ZERO verification emails.
  if (isRepeatedSignupResponse(data)) {
    return {
      success: false,
      code: "user_already_exists",
      email,
      message: `An account with ${email} is already registered and verified. No verification code is needed—please sign in, continue with Google, or reset your password.`,
    };
  }

  return {
    success: true,
    email,
  };
}

export type VerifyOtpResult = {
  success: boolean;
  message?: string;
  code?: string;
  next?: string;
};

export async function verifySignupOtp(
  email: string,
  token: string,
  next: string = "/dashboard"
): Promise<VerifyOtpResult> {
  const trimmedEmail = email?.trim().toLowerCase();
  const trimmedToken = token?.trim();

  if (!trimmedEmail || !trimmedToken) {
    return {
      success: false,
      message: "Please provide both your email address and the 6-digit verification code.",
    };
  }

  if (trimmedToken.length !== 6 || !/^\d{6}$/.test(trimmedToken)) {
    return {
      success: false,
      message: "Verification code must be exactly 6 digits.",
      code: "invalid_format",
    };
  }

  try {
    const supabase = await createClient();

    // Primary attempt: signup confirmation OTP
    let { data, error } = await supabase.auth.verifyOtp({
      email: trimmedEmail,
      token: trimmedToken,
      type: "signup",
    });

    // Secondary fallback: email OTP (in case user verification mapped to email type)
    if (error && (error.code === "otp_expired" || error.message?.toLowerCase().includes("invalid"))) {
      const retryResult = await supabase.auth.verifyOtp({
        email: trimmedEmail,
        token: trimmedToken,
        type: "email",
      });
      if (!retryResult.error && retryResult.data?.session) {
        data = retryResult.data;
        error = null;
      }
    }

    if (error) {
      const rawMsg = (error.message || "").toLowerCase();
      const rawCode = (error.code || "").toLowerCase();

      if (rawCode === "otp_expired" || rawMsg.includes("expired")) {
        return {
          success: false,
          message: "This verification code has expired. Please request a new code.",
          code: "otp_expired",
        };
      }
      if (error.status === 429 || rawMsg.includes("rate limit")) {
        return {
          success: false,
          message: "Too many verification attempts. Please wait a moment before trying again.",
          code: "rate_limit",
        };
      }
      return {
        success: false,
        message: "Invalid verification code. Please double-check and try again.",
        code: "invalid_code",
      };
    }

    if (!data?.session && !data?.user) {
      return {
        success: false,
        message: "Verification succeeded, but no session could be established. Please sign in.",
        code: "no_session",
      };
    }

    revalidatePath("/", "layout");
    return {
      success: true,
      next: sanitizeRelativeRedirect(next, "/dashboard"),
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "An unexpected error occurred during verification. Please try again.",
    };
  }
}

export async function resendSignupOtp(
  email: string
): Promise<{ success: boolean; message: string; retryAfterSeconds?: number }> {
  const trimmed = email?.trim().toLowerCase();
  if (!trimmed || !trimmed.includes("@")) {
    return {
      success: false,
      message: "Please provide a valid email address to resend the verification code.",
    };
  }

  try {
    const supabase = await createClient();

    const { error } = await supabase.auth.resend({
      type: "signup",
      email: trimmed,
    });

    if (error) {
      if (
        error.status === 429 ||
        error.code === "over_email_send_rate_limit" ||
        error.message?.toLowerCase().includes("rate") ||
        error.message?.toLowerCase().includes("only request this after")
      ) {
        const secs = extractRetryAfterSeconds(error) || 60;
        return {
          success: false,
          retryAfterSeconds: secs,
          message: `A verification code was recently sent. Please wait ${secs} seconds before requesting another.`,
        };
      }
      return {
        success: false,
        message: error.message || "Could not resend verification code. Please try again later.",
      };
    }

    return {
      success: true,
      retryAfterSeconds: 60,
      message: `A fresh 6-digit verification code has been requested for ${trimmed}. Check your inbox and spam/junk folder.`,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "An unexpected error occurred while resending the verification code.",
    };
  }
}

export type ForgotPasswordActionResult = {
  success: boolean;
  email?: string;
  message?: string;
};

export async function forgotPassword(formData: FormData): Promise<ForgotPasswordActionResult> {
  try {
    const supabase = await createClient();
    const email = ((formData.get("email") as string) || "").trim().toLowerCase();

    if (!email || !email.includes("@")) {
      return { success: false, message: "Please provide a valid email address." };
    }

    const { error } = await supabase.auth.resetPasswordForEmail(email);

    if (error) {
      const rawMsg = (error.message || "").toLowerCase();
      if (error.status === 429 || rawMsg.includes("rate limit")) {
        return {
          success: false,
          message: "Too many reset requests. Please wait a few moments before trying again.",
        };
      }
      return {
        success: false,
        message: error.message || "Could not send password reset code. Please try again.",
      };
    }

    return {
      success: true,
      email,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "An unexpected error occurred while requesting password reset.",
    };
  }
}

export async function verifyRecoveryOtp(email: string, token: string): Promise<VerifyOtpResult> {
  const trimmedEmail = email?.trim().toLowerCase();
  const trimmedToken = token?.trim();

  if (!trimmedEmail || !trimmedToken) {
    return {
      success: false,
      message: "Please provide both your email address and the 6-digit recovery code.",
    };
  }

  if (trimmedToken.length !== 6 || !/^\d{6}$/.test(trimmedToken)) {
    return {
      success: false,
      message: "Recovery code must be exactly 6 digits.",
      code: "invalid_format",
    };
  }

  try {
    const supabase = await createClient();

    const { data, error } = await supabase.auth.verifyOtp({
      email: trimmedEmail,
      token: trimmedToken,
      type: "recovery",
    });

    if (error) {
      const rawMsg = (error.message || "").toLowerCase();
      const rawCode = (error.code || "").toLowerCase();

      if (rawCode === "otp_expired" || rawMsg.includes("expired")) {
        return {
          success: false,
          message: "This recovery code has expired. Please request a new code.",
          code: "otp_expired",
        };
      }
      if (error.status === 429 || rawMsg.includes("rate limit")) {
        return {
          success: false,
          message: "Too many verification attempts. Please wait a moment before trying again.",
          code: "rate_limit",
        };
      }
      return {
        success: false,
        message: "Invalid recovery code. Please double-check and try again.",
        code: "invalid_code",
      };
    }

    if (!data?.session) {
      return {
        success: false,
        message: "Recovery code verified, but no recovery session was established.",
        code: "no_session",
      };
    }

    return {
      success: true,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "An unexpected error occurred while verifying the recovery code.",
    };
  }
}

export async function resendRecoveryOtp(
  email: string
): Promise<{ success: boolean; message: string; retryAfterSeconds?: number }> {
  const trimmed = email?.trim().toLowerCase();
  if (!trimmed || !trimmed.includes("@")) {
    return {
      success: false,
      message: "Please provide a valid email address.",
    };
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.resetPasswordForEmail(trimmed);

    if (error) {
      if (
        error.status === 429 ||
        error.code === "over_email_send_rate_limit" ||
        error.message?.toLowerCase().includes("rate") ||
        error.message?.toLowerCase().includes("only request this after")
      ) {
        const secs = extractRetryAfterSeconds(error) || 60;
        return {
          success: false,
          retryAfterSeconds: secs,
          message: `A password reset code was recently sent. Please wait ${secs} seconds before requesting another.`,
        };
      }
      return {
        success: false,
        message: error.message || "Could not resend reset code. Please try again later.",
      };
    }

    return {
      success: true,
      retryAfterSeconds: 60,
      message: `A fresh 6-digit recovery code has been requested for ${trimmed}. Check your inbox and spam/junk folder.`,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "An unexpected error occurred while resending the recovery code.",
    };
  }
}

export async function resetPassword(formData: FormData): Promise<{ success: boolean; message?: string }> {
  try {
    const supabase = await createClient();
    const password = (formData.get("password") as string) || "";

    if (!password || password.length < MIN_NEW_PASSWORD_LENGTH) {
      return {
        success: false,
        message: `Password must be at least ${MIN_NEW_PASSWORD_LENGTH} characters long.`,
      };
    }

    const { error } = await supabase.auth.updateUser({ password });

    if (error) {
      return {
        success: false,
        message: error.message || "Could not update password. Please try again.",
      };
    }

    try {
      await supabase.auth.signOut();
    } catch {
      // Ignore signout error
    }

    return {
      success: true,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "An unexpected error occurred while resetting password.",
    };
  }
}

export async function signout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
