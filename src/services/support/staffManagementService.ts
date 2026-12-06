import { createAdminClient } from "@/utils/supabase/admin";
import type { SupportStaffProfile, AdminRole } from "@shared/types";
import {
  generateSecureStaffPassword,
  ROLE_DEFAULT_PERMISSIONS,
} from "@/utils/adminRbac";

export class StaffManagementError extends Error {
  code: "CANDIDATE_ACCOUNT_CONFLICT" | "STAFF_NOT_FOUND" | "FORBIDDEN";

  constructor(
    code: "CANDIDATE_ACCOUNT_CONFLICT" | "STAFF_NOT_FOUND" | "FORBIDDEN",
    message: string
  ) {
    super(message);
    this.name = "StaffManagementError";
    this.code = code;
  }
}

export class StaffManagementService {
  /**
   * Lists all staff members with their role, email, status, and active ticket metrics.
   */
  static async listStaff(): Promise<SupportStaffProfile[]> {
    const adminClient = createAdminClient();

    const [profilesRes, adminRecordsRes, ticketCountsRes] = await Promise.all([
      adminClient
        .from("support_staff_profiles")
        .select("*")
        .order("created_at", { ascending: false }),
      adminClient.from("admin_users").select("user_id, email, role"),
      adminClient
        .from("support_tickets")
        .select("assigned_agent_id")
        .in("status", ["open", "in_progress", "waiting_user"]),
    ]);

    if (profilesRes.error) {
      throw new Error(`Failed to list staff profiles: ${profilesRes.error.message}`);
    }

    const adminMap = new Map((adminRecordsRes.data || []).map((a) => [a.user_id, a]));
    const countMap = new Map<string, number>();
    (ticketCountsRes.data || []).forEach((t) => {
      if (t.assigned_agent_id) {
        countMap.set(t.assigned_agent_id, (countMap.get(t.assigned_agent_id) || 0) + 1);
      }
    });

    return (profilesRes.data || []).map((p) => {
      const adminInfo = adminMap.get(p.id);
      return {
        ...p,
        email: adminInfo?.email || "staff@jobvanta.ai",
        role: (adminInfo?.role || "support_agent") as AdminRole,
        active_tickets_count: countMap.get(p.id) || 0,
      };
    });
  }

  /**
   * Looks up a single staff member's current role & active status for RBAC checks.
   */
  static async getStaffRecord(staffId: string): Promise<{
    userId: string;
    email: string;
    role: AdminRole;
    isActive: boolean;
  } | null> {
    const adminClient = createAdminClient();
    const [adminRes, profileRes] = await Promise.all([
      adminClient
        .from("admin_users")
        .select("user_id, email, role")
        .eq("user_id", staffId)
        .maybeSingle(),
      adminClient
        .from("support_staff_profiles")
        .select("is_active")
        .eq("id", staffId)
        .maybeSingle(),
    ]);

    if (!adminRes.data) return null;

    return {
      userId: adminRes.data.user_id,
      email: adminRes.data.email,
      role: adminRes.data.role as AdminRole,
      isActive: profileRes.data?.is_active !== false,
    };
  }

  /**
   * Invites / creates a new staff member with a cryptographic 16-char temporary password.
   * Preserves strict candidate/staff account segregation: if an email belongs to an existing
   * non-staff candidate account, rejects with `CANDIDATE_ACCOUNT_CONFLICT` instead of overwriting
   * the candidate's live password.
   */
  static async inviteStaffMember(params: {
    email: string;
    displayName: string;
    role: AdminRole;
    temporaryPassword?: string;
  }): Promise<{
    user: { id: string; email: string; displayName: string; role: AdminRole };
    temporaryPassword: string;
  }> {
    const adminClient = createAdminClient();
    const cleanEmail = params.email.trim().toLowerCase();
    const cleanName = params.displayName.trim();
    const tempPassword = params.temporaryPassword?.trim() || generateSecureStaffPassword();

    // 1. Check if already a registered staff member in admin_users
    const { data: existingAdmin } = await adminClient
      .from("admin_users")
      .select("user_id, role")
      .ilike("email", cleanEmail)
      .maybeSingle();

    let userId: string;
    if (existingAdmin) {
      // Re-onboarding / password reset for an existing staff member
      userId = existingAdmin.user_id;
      const { error: updateErr } = await adminClient.auth.admin.updateUserById(userId, {
        password: tempPassword,
        email_confirm: true,
      });
      if (updateErr) {
        throw new Error(`Failed to reset staff credentials: ${updateErr.message}`);
      }
    } else {
      // Create a segregated auth user; if email already exists in auth.users it belongs to a candidate
      const { data: newUser, error: createError } = await adminClient.auth.admin.createUser({
        email: cleanEmail,
        password: tempPassword,
        email_confirm: true,
        user_metadata: {
          full_name: cleanName,
          is_staff: true,
        },
      });

      if (createError || !newUser?.user) {
        const msg = (createError?.message || "").toLowerCase();
        if (msg.includes("already") || msg.includes("registered") || msg.includes("exists")) {
          throw new StaffManagementError(
            "CANDIDATE_ACCOUNT_CONFLICT",
            "This email is already registered as a candidate account. Please use a dedicated staff email address."
          );
        }
        throw new Error(`Failed to create staff user: ${createError?.message}`);
      }
      userId = newUser.user.id;
    }

    // 2. Upsert admin_users record with canonical least-privilege permissions for role
    const permissions = [...ROLE_DEFAULT_PERMISSIONS[params.role]];

    const { error: adminUpsertErr } = await adminClient.from("admin_users").upsert(
      {
        user_id: userId,
        email: cleanEmail,
        role: params.role,
        permissions,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );

    if (adminUpsertErr) {
      throw new Error(`Failed to save staff role: ${adminUpsertErr.message}`);
    }

    // 3. Upsert support_staff_profiles
    const { error: profileUpsertErr } = await adminClient
      .from("support_staff_profiles")
      .upsert(
        {
          id: userId,
          display_name: cleanName,
          is_active: true,
          is_online: false,
          max_concurrent_tickets: 5,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      );

    if (profileUpsertErr) {
      throw new Error(`Failed to save staff profile: ${profileUpsertErr.message}`);
    }

    return {
      user: { id: userId, email: cleanEmail, displayName: cleanName, role: params.role },
      temporaryPassword: tempPassword,
    };
  }

  /**
   * Toggles staff active state, updates display name, or changes role (syncing permissions).
   */
  static async updateStaffMember(params: {
    staffId: string;
    isActive?: boolean;
    role?: AdminRole;
    displayName?: string;
  }): Promise<void> {
    const adminClient = createAdminClient();
    const nowIso = new Date().toISOString();

    if (params.isActive !== undefined || params.displayName) {
      const updateData: Record<string, unknown> = { updated_at: nowIso };
      if (params.isActive !== undefined) {
        updateData.is_active = params.isActive;
        if (params.isActive === false) {
          updateData.is_online = false;
        }
      }
      if (params.displayName) {
        updateData.display_name = params.displayName.trim();
      }

      const { error } = await adminClient
        .from("support_staff_profiles")
        .update(updateData)
        .eq("id", params.staffId);

      if (error) {
        throw new Error(`Failed to update staff profile: ${error.message}`);
      }
    }

    if (params.role) {
      const nextPermissions = [...ROLE_DEFAULT_PERMISSIONS[params.role]];
      const { error } = await adminClient
        .from("admin_users")
        .update({
          role: params.role,
          permissions: nextPermissions,
          updated_at: nowIso,
        })
        .eq("user_id", params.staffId);

      if (error) {
        throw new Error(`Failed to update staff role: ${error.message}`);
      }
    }
  }

  /**
   * Support analytics & performance overview.
   */
  static async getSupportMetrics(): Promise<{
    openTickets: number;
    inProgressTickets: number;
    unassignedTickets: number;
    resolvedToday: number;
    averageRating: number;
    totalRatingsCount: number;
  }> {
    const adminClient = createAdminClient();

    const [allActiveRes, resolvedRes] = await Promise.all([
      adminClient
        .from("support_tickets")
        .select("id, status, assigned_agent_id")
        .in("status", ["open", "in_progress", "waiting_user"]),
      adminClient
        .from("support_tickets")
        .select("id, status, resolved_at, user_satisfaction_rating")
        .in("status", ["resolved", "closed"]),
    ]);

    const active = allActiveRes.data || [];
    const openTickets = active.filter((t) => t.status === "open").length;
    const inProgressTickets = active.filter(
      (t) => t.status === "in_progress" || t.status === "waiting_user"
    ).length;
    const unassignedTickets = active.filter((t) => !t.assigned_agent_id).length;

    const resolved = resolvedRes.data || [];
    const today = new Date().toISOString().split("T")[0];
    const resolvedToday = resolved.filter((t) => t.resolved_at?.startsWith(today)).length;

    const ratedTickets = resolved.filter((t) => typeof t.user_satisfaction_rating === "number");
    const totalRatingSum = ratedTickets.reduce(
      (acc, t) => acc + (t.user_satisfaction_rating || 0),
      0
    );
    const averageRating =
      ratedTickets.length > 0 ? Number((totalRatingSum / ratedTickets.length).toFixed(1)) : 0;

    return {
      openTickets,
      inProgressTickets,
      unassignedTickets,
      resolvedToday,
      averageRating,
      totalRatingsCount: ratedTickets.length,
    };
  }
}
