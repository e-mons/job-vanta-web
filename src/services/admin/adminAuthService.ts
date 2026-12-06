import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import type { AdminPermission, AdminRole, AdminUser } from "@shared/types/adminQa";

export class AdminUnauthorizedError extends Error {
  constructor(message = "Authentication required for administrative operations") {
    super(message);
    this.name = "AdminUnauthorizedError";
    Object.setPrototypeOf(this, AdminUnauthorizedError.prototype);
  }
}

export class AdminForbiddenError extends Error {
  constructor(message = "Insufficient administrative permissions for this operation") {
    super(message);
    this.name = "AdminForbiddenError";
    Object.setPrototypeOf(this, AdminForbiddenError.prototype);
  }
}

export interface AuthenticatedAdminContext {
  userId: string;
  email: string;
  role: AdminRole;
  permissions: AdminPermission[];
  adminRecord: AdminUser;
}

/**
 * Validates that the current request is from an authenticated, ACTIVE admin with required permissions.
 * Enforces both `admin_users` membership AND `support_staff_profiles.is_active !== false`
 * so deactivated staff lose portal and API access immediately.
 */
export async function requireAdminPermission(
  requiredPermission?: AdminPermission
): Promise<AuthenticatedAdminContext> {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    throw new AdminUnauthorizedError();
  }

  // Enforce MFA AAL2 when the admin has enrolled TOTP 2FA
  try {
    const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalData?.currentLevel === "aal1" && aalData?.nextLevel === "aal2") {
      throw new AdminUnauthorizedError(
        "Multi-factor authentication verification is required for administrative access"
      );
    }
  } catch (err) {
    if (err instanceof AdminUnauthorizedError) throw err;
  }

  const adminClient = createAdminClient();
  const [adminRes, staffProfileRes] = await Promise.all([
    adminClient.from("admin_users").select("*").eq("user_id", user.id).maybeSingle(),
    adminClient
      .from("support_staff_profiles")
      .select("is_active")
      .eq("id", user.id)
      .maybeSingle(),
  ]);

  if (adminRes.error || !adminRes.data) {
    throw new AdminForbiddenError("You are not registered as an authorized administrator");
  }

  if (staffProfileRes.data && staffProfileRes.data.is_active === false) {
    throw new AdminForbiddenError("Your staff account has been deactivated");
  }

  const adminRecord = adminRes.data as AdminUser;
  const role = adminRecord.role as AdminRole;
  const permissions = (adminRecord.permissions || []) as AdminPermission[];

  // super_admin has all permissions automatically
  if (role === "super_admin") {
    return {
      userId: user.id,
      email: user.email || adminRecord.email,
      role,
      permissions,
      adminRecord,
    };
  }

  if (requiredPermission && !permissions.includes(requiredPermission)) {
    throw new AdminForbiddenError(
      `Permission denied: Operation requires '${requiredPermission}' permission`
    );
  }

  return {
    userId: user.id,
    email: user.email || adminRecord.email,
    role,
    permissions,
    adminRecord,
  };
}

/**
 * Validates that the current request is from an active admin whose role is in `allowedRoles`.
 * `super_admin` is always allowed.
 */
export async function requireAdminRole(
  allowedRoles: readonly AdminRole[]
): Promise<AuthenticatedAdminContext> {
  const ctx = await requireAdminPermission();
  if (ctx.role === "super_admin") {
    return ctx;
  }
  if (!allowedRoles.includes(ctx.role)) {
    throw new AdminForbiddenError(
      `Forbidden: Role '${ctx.role}' is not authorized for this operation`
    );
  }
  return ctx;
}

/**
 * Checks if a user is an active admin without throwing.
 */
export async function checkAdminStatus(userId?: string): Promise<{
  isAdmin: boolean;
  role: AdminRole | null;
  permissions: AdminPermission[];
}> {
  if (!userId) return { isAdmin: false, role: null, permissions: [] };

  try {
    const adminClient = createAdminClient();
    const [adminRes, staffRes] = await Promise.all([
      adminClient
        .from("admin_users")
        .select("role, permissions")
        .eq("user_id", userId)
        .maybeSingle(),
      adminClient
        .from("support_staff_profiles")
        .select("is_active")
        .eq("id", userId)
        .maybeSingle(),
    ]);

    if (!adminRes.data) return { isAdmin: false, role: null, permissions: [] };
    if (staffRes.data && staffRes.data.is_active === false) {
      return { isAdmin: false, role: null, permissions: [] };
    }

    return {
      isAdmin: true,
      role: adminRes.data.role as AdminRole,
      permissions: (adminRes.data.permissions || []) as AdminPermission[],
    };
  } catch {
    return { isAdmin: false, role: null, permissions: [] };
  }
}
