import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminRole } from "@/services/admin/adminAuthService";
import {
  StaffManagementError,
  StaffManagementService,
} from "@/services/support/staffManagementService";
import { recordAdminAuditLog } from "@/services/admin/qaAuditService";
import {
  ADMIN_SECTION_ROLES,
  ALL_ADMIN_ROLES,
  canManageStaffAction,
  getAdminHttpStatus,
  getAssignableStaffRoles,
} from "@/utils/adminRbac";
import { isValidSupportUuid } from "@/utils/supportHelpers";
import type { AdminRole } from "@shared/types/adminQa";

const adminRoleEnum = z.enum(ALL_ADMIN_ROLES as [AdminRole, ...AdminRole[]]);

const inviteStaffSchema = z.object({
  email: z.string().trim().email("Please enter a valid staff email address.").max(200),
  displayName: z.string().trim().min(2, "Display name must be at least 2 characters.").max(120),
  role: adminRoleEnum,
});

const updateStaffSchema = z
  .object({
    staffId: z.string().trim().min(1),
    isActive: z.boolean().optional(),
    role: adminRoleEnum.optional(),
    displayName: z.string().trim().min(2).max(120).optional(),
  })
  .refine(
    (d) => d.isActive !== undefined || d.role !== undefined || d.displayName !== undefined,
    { message: "At least one field (isActive, role, or displayName) is required." }
  );

export async function GET() {
  try {
    const adminContext = await requireAdminRole(ADMIN_SECTION_ROLES.staff);
    const staff = await StaffManagementService.listStaff();
    return NextResponse.json({
      success: true,
      staff,
      currentAdmin: {
        userId: adminContext.userId,
        role: adminContext.role,
        assignableRoles: getAssignableStaffRoles(adminContext.role),
      },
    });
  } catch (err: unknown) {
    console.error("Staff list error:", err);
    return NextResponse.json(
      { error: (err as Error)?.message || "Failed to list staff" },
      { status: getAdminHttpStatus(err) }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const adminContext = await requireAdminRole(["super_admin", "support_manager"]);

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = inviteStaffSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid staff invite details" },
        { status: 400 }
      );
    }

    const { email, displayName, role } = parsed.data;

    const permissionCheck = canManageStaffAction({
      actorUserId: adminContext.userId,
      actorRole: adminContext.role,
      targetNewRole: role,
    });
    if (!permissionCheck.allowed) {
      return NextResponse.json(
        { error: permissionCheck.reason || "Forbidden" },
        { status: 403 }
      );
    }

    const result = await StaffManagementService.inviteStaffMember({
      email,
      displayName,
      role,
    });

    await recordAdminAuditLog({
      adminId: adminContext.userId,
      adminEmail: adminContext.email,
      action: "staff.invited",
      targetType: "staff_member",
      targetId: result.user.id,
      details: {
        staffEmail: result.user.email,
        displayName: result.user.displayName,
        assignedRole: result.user.role,
      },
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err: unknown) {
    if (err instanceof StaffManagementError) {
      const status = err.code === "CANDIDATE_ACCOUNT_CONFLICT" ? 409 : 403;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }
    console.error("Staff invite error:", err);
    return NextResponse.json(
      { error: (err as Error)?.message || "Failed to invite staff member" },
      { status: getAdminHttpStatus(err) }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const adminContext = await requireAdminRole(["super_admin", "support_manager"]);

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = updateStaffSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid staff update payload" },
        { status: 400 }
      );
    }

    const { staffId, isActive, role, displayName } = parsed.data;
    if (!isValidSupportUuid(staffId)) {
      return NextResponse.json({ error: "Invalid staffId" }, { status: 400 });
    }

    const targetRecord = await StaffManagementService.getStaffRecord(staffId);
    if (!targetRecord) {
      return NextResponse.json({ error: "Staff member not found" }, { status: 404 });
    }

    const permissionCheck = canManageStaffAction({
      actorUserId: adminContext.userId,
      actorRole: adminContext.role,
      targetUserId: staffId,
      targetCurrentRole: targetRecord.role,
      targetNewRole: role,
      targetIsActive: isActive,
    });
    if (!permissionCheck.allowed) {
      return NextResponse.json(
        { error: permissionCheck.reason || "Forbidden" },
        { status: 403 }
      );
    }

    await StaffManagementService.updateStaffMember({
      staffId,
      isActive,
      role,
      displayName,
    });

    await recordAdminAuditLog({
      adminId: adminContext.userId,
      adminEmail: adminContext.email,
      action:
        isActive === false
          ? "staff.deactivated"
          : isActive === true
          ? "staff.reactivated"
          : "staff.updated",
      targetType: "staff_member",
      targetId: staffId,
      details: {
        staffEmail: targetRecord.email,
        previousRole: targetRecord.role,
        newRole: role ?? targetRecord.role,
        isActive: isActive ?? targetRecord.isActive,
      },
    });

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error("Staff update error:", err);
    return NextResponse.json(
      { error: (err as Error)?.message || "Failed to update staff member" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
