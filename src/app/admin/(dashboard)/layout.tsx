import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { redirect } from "next/navigation";
import AdminClientLayout from "./AdminClientLayout";
import type { AdminRole } from "@shared/types/adminQa";

export default async function AdminDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    redirect("/admin/login");
  }

  // Defense-in-depth MFA check for enrolled staff accounts
  try {
    const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalData?.currentLevel === "aal1" && aalData?.nextLevel === "aal2") {
      redirect("/admin/login?mfa=required");
    }
  } catch (err: any) {
    if (err?.digest?.startsWith("NEXT_REDIRECT") || err?.message?.includes("NEXT_REDIRECT")) {
      throw err;
    }
  }

  // Strictly verify admin_users membership AND active staff status
  const adminClient = createAdminClient();
  const [adminRes, staffProfileRes] = await Promise.all([
    adminClient
      .from("admin_users")
      .select("role, email")
      .eq("user_id", user.id)
      .maybeSingle(),
    adminClient
      .from("support_staff_profiles")
      .select("is_active")
      .eq("id", user.id)
      .maybeSingle(),
  ]);

  if (adminRes.error || !adminRes.data) {
    // Ordinary candidate accounts must NEVER access /admin
    redirect("/admin/login?error=forbidden");
  }

  if (staffProfileRes.data && staffProfileRes.data.is_active === false) {
    redirect("/admin/login?error=deactivated");
  }

  return (
    <AdminClientLayout
      adminUserId={user.id}
      adminEmail={user.email || adminRes.data.email}
      adminRole={adminRes.data.role as AdminRole}
    >
      {children}
    </AdminClientLayout>
  );
}
