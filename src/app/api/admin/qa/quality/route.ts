import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/services/admin/adminAuthService";
import { createAdminClient } from "@/utils/supabase/admin";
import { getAdminHttpStatus } from "@/utils/adminRbac";
import type { QAQualityReport } from "@shared/types/adminQa";

const VALID_REPORT_STATUSES = new Set([
  "all",
  "open",
  "investigating",
  "resolved",
  "dismissed",
]);

export async function GET(req: NextRequest) {
  try {
    await requireAdminPermission("qa.view_quality_samples");
    const { searchParams } = new URL(req.url);
    const rawStatus = searchParams.get("status") || "open";
    const status = VALID_REPORT_STATUSES.has(rawStatus) ? rawStatus : "open";

    const adminClient = createAdminClient();
    let query = adminClient
      .from("qa_quality_reports")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);

    if (status !== "all") {
      query = query.eq("status", status);
    }

    const [{ data: reports, error }, { data: allReports }] = await Promise.all([
      query,
      adminClient.from("qa_quality_reports").select("report_type, status"),
    ]);

    if (error) {
      throw new Error(`Failed to fetch quality reports: ${error.message}`);
    }

    const reasonCounts: Record<string, number> = {};
    let resolvedCount = 0;
    let openCount = 0;
    (allReports || []).forEach((r: { report_type: string; status: string }) => {
      reasonCounts[r.report_type] = (reasonCounts[r.report_type] || 0) + 1;
      if (r.status === "resolved" || r.status === "dismissed") resolvedCount++;
      if (r.status === "open" || r.status === "investigating") openCount++;
    });

    return NextResponse.json({
      success: true,
      data: {
        reports: (reports || []) as QAQualityReport[],
        reasonBreakdown: reasonCounts,
        totalReports: (allReports || []).length,
        openReportsCount: openCount,
        resolvedReportsCount: resolvedCount,
      },
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: (err as Error)?.message || "Failed to fetch quality reports" },
      { status: getAdminHttpStatus(err) }
    );
  }
}
