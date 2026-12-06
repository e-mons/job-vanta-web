import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/services/admin/adminAuthService";
import {
  getQAIncidents,
  createQAIncident,
  updateQAIncident,
} from "@/services/admin/qaIncidentService";
import {
  isValidOpsUuid,
  qaIncidentCreateSchema,
  qaIncidentUpdateSchema,
} from "@/utils/adminOpsHelpers";
import { getAdminHttpStatus } from "@/utils/adminRbac";

const VALID_INCIDENT_STATUSES = new Set([
  "investigating",
  "identified",
  "monitoring",
  "resolved",
]);

export async function GET(req: NextRequest) {
  try {
    await requireAdminPermission("qa.view_health");
    const { searchParams } = new URL(req.url);
    const rawStatus = searchParams.get("status");
    const status =
      rawStatus && VALID_INCIDENT_STATUSES.has(rawStatus)
        ? (rawStatus as "investigating" | "identified" | "monitoring" | "resolved")
        : undefined;

    const incidents = await getQAIncidents({ status });
    return NextResponse.json({ success: true, data: incidents });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: (err as Error)?.message || "Failed to load incidents" },
      { status: getAdminHttpStatus(err) }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdminPermission("qa.manage_incidents");
    const body = await req.json().catch(() => ({}));
    const { action, incidentId, updates, reason, ...createData } = body || {};

    if (action === "update") {
      if (!isValidOpsUuid(incidentId)) {
        return NextResponse.json(
          { success: false, error: "Valid incidentId UUID is required" },
          { status: 400 }
        );
      }
      const parsedUpdates = qaIncidentUpdateSchema.safeParse(updates);
      if (!parsedUpdates.success) {
        return NextResponse.json(
          {
            success: false,
            error: parsedUpdates.error.issues[0]?.message || "Invalid incident update payload",
          },
          { status: 400 }
        );
      }

      const updated = await updateQAIncident(
        incidentId,
        parsedUpdates.data,
        { adminId: admin.userId, adminEmail: admin.email },
        typeof reason === "string" ? reason.trim().slice(0, 500) : undefined
      );
      return NextResponse.json({ success: true, data: updated });
    }

    const parsedCreate = qaIncidentCreateSchema.safeParse(createData);
    if (!parsedCreate.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedCreate.error.issues[0]?.message || "Title, description, and severity required",
        },
        { status: 400 }
      );
    }

    const created = await createQAIncident(parsedCreate.data, {
      adminId: admin.userId,
      adminEmail: admin.email,
    });
    return NextResponse.json({ success: true, data: created });
  } catch (err: unknown) {
    const status = getAdminHttpStatus(err);
    return NextResponse.json(
      { success: false, error: (err as Error)?.message || "Incident action failed" },
      { status: status === 500 ? 400 : status }
    );
  }
}
