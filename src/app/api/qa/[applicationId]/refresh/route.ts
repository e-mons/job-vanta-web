import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { buildFiveMinuteRefreshPayload } from "@/services/qa/qaRefreshService";
import { QAAuthorizationError, QANotFoundError } from "@/services/qa/qaContextBuilder";

const refreshRateLimiter = createUserRateLimiter(60, 60_000);

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ applicationId: string }> }
) {
  try {
    const { applicationId } = await params;
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = refreshRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many refresh requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    if (!applicationId) {
      return NextResponse.json({ error: "Missing applicationId" }, { status: 400 });
    }

    const requestedStageId = req.nextUrl.searchParams.get("stageId");
    const payload = await buildFiveMinuteRefreshPayload(
      applicationId,
      user.id,
      supabase,
      requestedStageId
    );

    return NextResponse.json({
      success: true,
      data: payload,
    });
  } catch (err: any) {
    console.error("[API /api/qa/[applicationId]/refresh Error]:", err);

    if (err instanceof QAAuthorizationError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof QANotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }

    return NextResponse.json(
      { error: "Failed to load 5-minute refresh data" },
      { status: 500 }
    );
  }
}
