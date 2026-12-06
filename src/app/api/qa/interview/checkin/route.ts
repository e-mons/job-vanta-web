import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { recordInterviewCheckin } from "@/services/qa/qaInterviewLearningService";
import { QAAuthorizationError, QANotFoundError } from "@/services/qa/qaContextBuilder";

const checkinLimiter = createUserRateLimiter(30, 60_000);
const CheckinSchema = z.object({
  applicationId: z.string().min(1).max(120),
  stageId: z.string().max(120).nullable().optional(),
  feeling: z.enum(["good", "okay", "difficult"]),
  notes: z.string().max(4000).nullable().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = checkinLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many check-in submissions. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = CheckinSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "applicationId and feeling ('good' | 'okay' | 'difficult') are required" },
        { status: 400 }
      );
    }

    const { applicationId, stageId, feeling, notes } = parsed.data;
    const checkin = await recordInterviewCheckin({
      applicationId,
      stageId: stageId || null,
      userId: user.id,
      feeling,
      notes: notes?.trim() || null,
      clientSupabase: supabase,
    });

    return NextResponse.json({
      success: true,
      data: checkin,
    });
  } catch (err: any) {
    console.error("[API /api/qa/interview/checkin POST Error]:", err);
    if (err instanceof QAAuthorizationError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof QANotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    return NextResponse.json({ error: "Failed to record checkin" }, { status: 500 });
  }
}
