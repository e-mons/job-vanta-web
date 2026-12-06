import crypto from "crypto";
import type { AdminPermission, AdminRole } from "@shared/types/adminQa";

export const ALL_ADMIN_ROLES: readonly AdminRole[] = [
  "super_admin",
  "platform_admin",
  "support_manager",
  "support_lead",
  "support_agent",
  "ai_ops",
  "readonly_analyst",
] as const;

export const ROLE_DEFAULT_PERMISSIONS: Record<AdminRole, AdminPermission[]> = {
  super_admin: [
    "qa.view_health",
    "qa.view_usage",
    "qa.manage_settings",
    "qa.retry_failed_generation",
    "qa.view_quality_samples",
    "qa.manage_ai_config",
    "qa.view_costs",
    "qa.manage_incidents",
    "qa.export_operational_data",
    "qa.exceptional_content_access",
    "support.manage_tickets",
    "support.manage_staff",
    "support.view_analytics",
  ],
  platform_admin: [
    "qa.view_health",
    "qa.view_usage",
    "qa.manage_settings",
    "qa.retry_failed_generation",
    "qa.view_quality_samples",
    "qa.manage_ai_config",
    "qa.view_costs",
    "qa.manage_incidents",
    "qa.export_operational_data",
    "support.manage_tickets",
    "support.manage_staff",
    "support.view_analytics",
  ],
  support_manager: [
    "support.manage_tickets",
    "support.manage_staff",
    "support.view_analytics",
    "qa.view_health",
  ],
  support_lead: ["support.manage_tickets", "support.view_analytics"],
  support_agent: ["support.manage_tickets"],
  ai_ops: [
    "qa.view_health",
    "qa.view_usage",
    "qa.manage_settings",
    "qa.retry_failed_generation",
    "qa.view_quality_samples",
    "qa.manage_ai_config",
    "qa.view_costs",
    "qa.manage_incidents",
  ],
  readonly_analyst: [
    "qa.view_health",
    "qa.view_usage",
    "qa.view_costs",
    "support.view_analytics",
  ],
};

export const ADMIN_SECTION_ROLES = {
  overview: ["super_admin", "platform_admin", "readonly_analyst"] as AdminRole[],
  billing: ["super_admin", "platform_admin", "readonly_analyst"] as AdminRole[],
  promos: ["super_admin", "platform_admin", "readonly_analyst"] as AdminRole[],
  users: [
    "super_admin",
    "platform_admin",
    "support_manager",
    "readonly_analyst",
  ] as AdminRole[],
  ai_costs: [
    "super_admin",
    "platform_admin",
    "ai_ops",
    "readonly_analyst",
  ] as AdminRole[],
  staff: [
    "super_admin",
    "platform_admin",
    "support_manager",
    "support_lead",
  ] as AdminRole[],
  support: [
    "super_admin",
    "platform_admin",
    "support_manager",
    "support_lead",
    "support_agent",
  ] as AdminRole[],
  qa: [
    "super_admin",
    "platform_admin",
    "ai_ops",
    "readonly_analyst",
    "support_manager",
  ] as AdminRole[],
} as const;

export type AdminSectionKey = keyof typeof ADMIN_SECTION_ROLES;

export function canAccessAdminSection(
  role: AdminRole | string | null | undefined,
  section: AdminSectionKey
): boolean {
  if (!role) return false;
  if (role === "super_admin") return true;
  return ADMIN_SECTION_ROLES[section].includes(role as AdminRole);
}

export function getDefaultAdminLandingPath(role: AdminRole | string): string {
  if (canAccessAdminSection(role, "overview")) return "/admin";
  if (canAccessAdminSection(role, "support")) return "/admin/support";
  if (canAccessAdminSection(role, "ai_costs")) return "/admin/ai-costs";
  return "/admin/support";
}

/**
 * Returns the list of roles that an actor with `actorRole` is allowed to assign when
 * inviting or editing staff members. Prevents horizontal/vertical privilege escalation.
 */
export function getAssignableStaffRoles(actorRole: AdminRole): AdminRole[] {
  if (actorRole === "super_admin") {
    return [
      "support_agent",
      "support_lead",
      "support_manager",
      "ai_ops",
      "readonly_analyst",
      "platform_admin",
    ];
  }
  if (actorRole === "support_manager") {
    return ["support_agent", "support_lead"];
  }
  return [];
}

/**
 * Verifies whether `actorRole` is allowed to invite, promote/demote, or toggle `isActive`
 * on a target staff account. Prevents:
 * - Non-managers from mutating staff
 * - Self-deactivation or self-role-escalation
 * - Anyone other than `super_admin` touching a `super_admin` account
 * - `support_manager` creating or promoting into `super_admin`/`platform_admin`/`support_manager`/`ai_ops`
 */
export function canManageStaffAction(params: {
  actorUserId: string;
  actorRole: AdminRole;
  targetUserId?: string;
  targetCurrentRole?: AdminRole | null;
  targetNewRole?: AdminRole;
  targetIsActive?: boolean;
}): { allowed: boolean; reason?: string } {
  const {
    actorUserId,
    actorRole,
    targetUserId,
    targetCurrentRole,
    targetNewRole,
    targetIsActive,
  } = params;

  if (actorRole !== "super_admin" && actorRole !== "support_manager") {
    return {
      allowed: false,
      reason: "Super Admin or Support Manager role is required to manage staff.",
    };
  }

  if (targetUserId && targetUserId === actorUserId) {
    if (targetIsActive === false) {
      return {
        allowed: false,
        reason: "You cannot deactivate your own administrative account.",
      };
    }
    if (targetNewRole && targetNewRole !== actorRole) {
      return {
        allowed: false,
        reason: "You cannot change your own administrative role.",
      };
    }
  }

  if (targetCurrentRole === "super_admin" && actorRole !== "super_admin") {
    return {
      allowed: false,
      reason: "Only a Super Admin can modify another Super Admin account.",
    };
  }

  if (
    actorRole === "support_manager" &&
    targetCurrentRole &&
    targetCurrentRole !== "support_agent" &&
    targetCurrentRole !== "support_lead"
  ) {
    return {
      allowed: false,
      reason: "Support Managers may only manage Support Agents and Support Leads.",
    };
  }

  if (targetNewRole) {
    const assignable = getAssignableStaffRoles(actorRole);
    if (!assignable.includes(targetNewRole)) {
      return {
        allowed: false,
        reason: `Your role (${actorRole}) is not permitted to assign the '${targetNewRole}' role.`,
      };
    }
  }

  return { allowed: true };
}

/**
 * Generates a high-entropy 16-character cryptographic temporary staff password
 * guaranteed to satisfy JobVanta's password strength rules (uppercase, lowercase, digit, symbol).
 */
export function generateSecureStaffPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*-_";
  const all = upper + lower + digits + symbols;

  const pick = (charset: string) => charset[crypto.randomInt(0, charset.length)];
  const chars = [
    pick(upper),
    pick(upper),
    pick(lower),
    pick(lower),
    pick(digits),
    pick(digits),
    pick(symbols),
    pick(symbols),
  ];

  while (chars.length < 16) {
    chars.push(pick(all));
  }

  // Fisher-Yates shuffle using crypto.randomInt
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join("");
}

/**
 * Strictly sanitizes post-login redirect targets for the segregated `/admin` portal.
 * Rejects external URLs, protocol-relative paths, `/admin/login` loops, and non-`/admin` routes.
 */
export function sanitizeAdminNextPath(
  rawNext: string | null | undefined,
  fallback: string = "/admin/support"
): string {
  if (!rawNext || typeof rawNext !== "string") return fallback;
  const trimmed = rawNext.trim();
  if (
    !trimmed.startsWith("/admin") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\r\n\t]/.test(trimmed)
  ) {
    return fallback;
  }
  const pathOnly = trimmed.split("?")[0].replace(/\/+$/, "");
  if (pathOnly === "/admin/login") {
    return fallback;
  }
  return trimmed;
}

export function getAdminHttpStatus(err: unknown): number {
  const name = (err as { name?: string })?.name;
  if (name === "AdminUnauthorizedError") return 401;
  if (name === "AdminForbiddenError") return 403;
  return 500;
}
