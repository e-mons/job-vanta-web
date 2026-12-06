import { describe, it, expect } from "vitest";
import {
  canAccessAdminSection,
  canManageStaffAction,
  generateSecureStaffPassword,
  getAdminHttpStatus,
  getAssignableStaffRoles,
  getDefaultAdminLandingPath,
  ROLE_DEFAULT_PERMISSIONS,
  sanitizeAdminNextPath,
} from "../adminRbac";
import { evaluatePasswordStrength, MIN_NEW_PASSWORD_LENGTH } from "../passwordStrength";

describe("Audit #25 (F27) — Admin RBAC, Segregated Login & Staff Roster", () => {
  it("enforces least-privilege permissions and sidebar section separation across roles", () => {
    // Support Agent: Support only, ZERO financial/billing/quota/staff access
    expect(canAccessAdminSection("support_agent", "support")).toBe(true);
    expect(canAccessAdminSection("support_agent", "overview")).toBe(false);
    expect(canAccessAdminSection("support_agent", "billing")).toBe(false);
    expect(canAccessAdminSection("support_agent", "promos")).toBe(false);
    expect(canAccessAdminSection("support_agent", "ai_costs")).toBe(false);
    expect(canAccessAdminSection("support_agent", "staff")).toBe(false);
    expect(ROLE_DEFAULT_PERMISSIONS.support_agent).toEqual(["support.manage_tickets"]);
    expect(getDefaultAdminLandingPath("support_agent")).toBe("/admin/support");

    // AI Ops: AI Margin & QA Ops, no billing/staff
    expect(canAccessAdminSection("ai_ops", "ai_costs")).toBe(true);
    expect(canAccessAdminSection("ai_ops", "qa")).toBe(true);
    expect(canAccessAdminSection("ai_ops", "billing")).toBe(false);
    expect(canAccessAdminSection("ai_ops", "staff")).toBe(false);

    // Super Admin: Full access
    expect(canAccessAdminSection("super_admin", "overview")).toBe(true);
    expect(canAccessAdminSection("super_admin", "billing")).toBe(true);
    expect(canAccessAdminSection("super_admin", "staff")).toBe(true);
    expect(getDefaultAdminLandingPath("super_admin")).toBe("/admin");
  });

  it("blocks horizontal/vertical privilege escalation and self-deactivation", () => {
    // support_manager CANNOT promote anyone to super_admin, platform_admin, or support_manager
    expect(getAssignableStaffRoles("support_manager")).toEqual([
      "support_agent",
      "support_lead",
    ]);
    expect(
      canManageStaffAction({
        actorUserId: "mgr-1",
        actorRole: "support_manager",
        targetNewRole: "super_admin",
      }).allowed
    ).toBe(false);

    // support_manager CANNOT deactivate a super_admin
    expect(
      canManageStaffAction({
        actorUserId: "mgr-1",
        actorRole: "support_manager",
        targetUserId: "sa-1",
        targetCurrentRole: "super_admin",
        targetIsActive: false,
      }).allowed
    ).toBe(false);

    // Nobody can deactivate themselves
    expect(
      canManageStaffAction({
        actorUserId: "sa-1",
        actorRole: "super_admin",
        targetUserId: "sa-1",
        targetCurrentRole: "super_admin",
        targetIsActive: false,
      }).allowed
    ).toBe(false);

    // support_agent cannot manage staff at all
    expect(
      canManageStaffAction({
        actorUserId: "agent-1",
        actorRole: "support_agent",
        targetNewRole: "support_agent",
      }).allowed
    ).toBe(false);

    // super_admin CAN promote support_agent -> support_manager
    expect(
      canManageStaffAction({
        actorUserId: "sa-1",
        actorRole: "super_admin",
        targetUserId: "agent-2",
        targetCurrentRole: "support_agent",
        targetNewRole: "support_manager",
      }).allowed
    ).toBe(true);
  });

  it("generates high-entropy 16-char cryptographic staff passwords meeting password policy", () => {
    const p1 = generateSecureStaffPassword();
    const p2 = generateSecureStaffPassword();

    expect(p1.length).toBe(16);
    expect(p1.length).toBeGreaterThanOrEqual(MIN_NEW_PASSWORD_LENGTH);
    expect(p1).not.toBe(p2);
    expect(/[A-Z]/.test(p1)).toBe(true);
    expect(/[a-z]/.test(p1)).toBe(true);
    expect(/[0-9]/.test(p1)).toBe(true);
    expect(/[^A-Za-z0-9]/.test(p1)).toBe(true);
    expect(evaluatePasswordStrength(p1).score).toBeGreaterThanOrEqual(3);
  });

  it("blocks open redirects and non-admin paths on /admin/login and maps HTTP statuses", () => {
    expect(sanitizeAdminNextPath("/admin/billing")).toBe("/admin/billing");
    expect(sanitizeAdminNextPath("/admin/support?status=open")).toBe(
      "/admin/support?status=open"
    );
    expect(sanitizeAdminNextPath("/admin/login")).toBe("/admin/support");
    expect(sanitizeAdminNextPath("https://evil.com/admin")).toBe("/admin/support");
    expect(sanitizeAdminNextPath("//evil.com/admin")).toBe("/admin/support");
    expect(sanitizeAdminNextPath("/dashboard")).toBe("/admin/support");

    expect(getAdminHttpStatus({ name: "AdminUnauthorizedError" })).toBe(401);
    expect(getAdminHttpStatus({ name: "AdminForbiddenError" })).toBe(403);
    expect(getAdminHttpStatus(new Error("boom"))).toBe(500);
  });
});
