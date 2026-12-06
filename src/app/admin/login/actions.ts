"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import {
  getDefaultAdminLandingPath,
  sanitizeAdminNextPath,
} from "@/utils/adminRbac";

// 8 login attempts per 15 minutes per email address
const adminLoginLimiter = createUserRateLimiter(8, 15 * 60_000);

export interface AdminLoginResult {
  success: boolean;
  error?: string;
  requiresMfa?: boolean;
  factorId?: string;
  next?: string;
}

export async function adminLogin(formData: FormData): Promise<AdminLoginResult> {
  const email = ((formData.get("email") as string) || "").trim().toLowerCase();
  const password = (formData.get("password") as string) || "";
  const rawNext = (formData.get("next") as string) || "";

  if (!email || !password) {
    return {
      success: false,
      error: "Please enter your administrative email and password.",
    };
  }

  const rateCheck = adminLoginLimiter.check(`admin-login:${email}`);
  if (!rateCheck.allowed) {
    return {
      success: false,
      error: `Too many sign-in attempts. Please wait ${Math.max(
        1,
        Math.ceil(rateCheck.retryAfterSec / 60)
      )} minute(s) before trying again.`,
    };
  }

  const supabase = await createClient();
  const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (authError || !authData?.user) {
    return {
      success: false,
      error: "Invalid staff credentials or unauthorized account.",
    };
  }

  // Strictly verify admin_users membership AND active staff status
  const adminClient = createAdminClient();
  const [adminRes, staffProfileRes] = await Promise.all([
    adminClient
      .from("admin_users")
      .select("role, email")
      .eq("user_id", authData.user.id)
      .maybeSingle(),
    adminClient
      .from("support_staff_profiles")
      .select("is_active")
      .eq("id", authData.user.id)
      .maybeSingle(),
  ]);

  if (adminRes.error || !adminRes.data) {
    await supabase.auth.signOut();
    return {
      success: false,
      error: "Invalid staff credentials or unauthorized account.",
    };
  }

  if (staffProfileRes.data && staffProfileRes.data.is_active === false) {
    await supabase.auth.signOut();
    return {
      success: false,
      error: "Your staff account has been deactivated. Contact a Super Admin to restore access.",
    };
  }

  const safeNext = sanitizeAdminNextPath(
    rawNext,
    getDefaultAdminLandingPath(adminRes.data.role)
  );

  // Enforce TOTP MFA (AAL2) when enrolled on this staff account
  try {
    const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalData?.currentLevel === "aal1" && aalData?.nextLevel === "aal2") {
      const { data: factors } = await supabase.auth.mfa.listFactors();
      const verifiedTotp = factors?.totp?.find((f) => f.status === "verified");
      if (verifiedTotp) {
        return {
          success: false,
          requiresMfa: true,
          factorId: verifiedTotp.id,
          next: safeNext,
        };
      }
    }
  } catch {
    // Proceed if MFA factor inspection is unavailable
  }

  // Update staff online presence
  await adminClient
    .from("support_staff_profiles")
    .update({
      is_online: true,
      last_seen_at: new Date().toISOString(),
    })
    .eq("id", authData.user.id);

  revalidatePath("/admin", "layout");
  redirect(safeNext);
}

export async function verifyAdminMfa(params: {
  factorId?: string;
  code: string;
  next?: string;
}): Promise<{ success: boolean; error?: string }> {
  const cleanCode = (params.code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleanCode)) {
    return { success: false, error: "Please enter a valid 6-digit authenticator code." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Session expired. Please sign in again." };
  }

  let targetFactorId = params.factorId;
  if (!targetFactorId) {
    const { data: factors } = await supabase.auth.mfa.listFactors();
    targetFactorId = factors?.totp?.find((f) => f.status === "verified")?.id;
  }

  if (!targetFactorId) {
    return { success: false, error: "No verified authenticator factor found." };
  }

  const { data: challengeData, error: challengeErr } = await supabase.auth.mfa.challenge({
    factorId: targetFactorId,
  });

  if (challengeErr || !challengeData?.id) {
    return { success: false, error: "Could not start MFA challenge. Please try again." };
  }

  const { error: verifyErr } = await supabase.auth.mfa.verify({
    factorId: targetFactorId,
    challengeId: challengeData.id,
    code: cleanCode,
  });

  if (verifyErr) {
    return { success: false, error: "Invalid verification code. Please check your authenticator app." };
  }

  const adminClient = createAdminClient();
  const { data: adminRecord } = await adminClient
    .from("admin_users")
    .select("role")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!adminRecord) {
    await supabase.auth.signOut();
    return { success: false, error: "Unauthorized administrative account." };
  }

  await adminClient
    .from("support_staff_profiles")
    .update({
      is_online: true,
      last_seen_at: new Date().toISOString(),
    })
    .eq("id", user.id);

  const safeNext = sanitizeAdminNextPath(
    params.next,
    getDefaultAdminLandingPath(adminRecord.role)
  );
  revalidatePath("/admin", "layout");
  redirect(safeNext);
}

export async function adminSignOut(): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    const adminClient = createAdminClient();
    await adminClient
      .from("support_staff_profiles")
      .update({
        is_online: false,
        last_seen_at: new Date().toISOString(),
      })
      .eq("id", user.id);
  }

  await supabase.auth.signOut();
  revalidatePath("/admin", "layout");
  redirect("/admin/login");
}
