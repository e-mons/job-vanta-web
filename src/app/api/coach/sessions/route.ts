import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { buildUserCareerContext, sanitizeCoachMode } from "@/utils/careerCoach";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const coachSessionsLimiter = createUserRateLimiter(60, 60_000);

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = coachSessionsLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const [{ data: sessions, error: sessionsErr }, context] = await Promise.all([
      supabase
        .from("career_coach_sessions")
        .select("id, title, mode, linked_job_id, linked_application_id, linked_resume_id, context_metadata, last_message_at, is_archived, created_at, updated_at")
        .eq("user_id", user.id)
        .eq("is_archived", false)
        .order("last_message_at", { ascending: false })
        .limit(30),
      buildUserCareerContext(supabase, user.id),
    ]);

    if (sessionsErr) {
      console.error("[Coach Sessions GET] Error:", sessionsErr.message);
      return NextResponse.json({ success: false, error: "Failed to load coaching sessions" }, { status: 500 });
    }

    const { primaryProfile: _omit, ...publicContext } = context;

    return NextResponse.json({
      success: true,
      sessions: sessions || [],
      contextSummary: publicContext,
    });
  } catch (err: any) {
    console.error("[Coach Sessions GET] Exception:", err);
    return NextResponse.json(
      { success: false, error: "Failed to load coaching sessions" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = coachSessionsLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const mode = sanitizeCoachMode(body?.mode);
    const title =
      typeof body?.title === "string" && body.title.trim()
        ? body.title.trim().slice(0, 100)
        : "New Coaching Session";
    const linkedJobId =
      typeof body?.linkedJobId === "string" && UUID_REGEX.test(body.linkedJobId)
        ? body.linkedJobId
        : null;
    const linkedApplicationId =
      typeof body?.linkedApplicationId === "string" && UUID_REGEX.test(body.linkedApplicationId)
        ? body.linkedApplicationId
        : null;
    const linkedResumeId =
      typeof body?.linkedResumeId === "string" && UUID_REGEX.test(body.linkedResumeId)
        ? body.linkedResumeId
        : null;
    const contextMetadata =
      body?.contextMetadata && typeof body.contextMetadata === "object"
        ? body.contextMetadata
        : {};

    // Validate optional FK ownership gracefully (set null if not found in table, e.g. unsaved external job)
    let validJobId: string | null = null;
    if (linkedJobId) {
      const { data } = await supabase
        .from("jobs")
        .select("id")
        .eq("id", linkedJobId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (data?.id) validJobId = data.id;
    }

    let validResumeId: string | null = null;
    if (linkedResumeId) {
      const { data } = await supabase
        .from("resumes")
        .select("id")
        .eq("id", linkedResumeId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (data?.id) validResumeId = data.id;
    }

    let validAppId: string | null = null;
    if (linkedApplicationId) {
      const { data } = await supabase
        .from("job_applications")
        .select("id")
        .eq("id", linkedApplicationId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (data?.id) validAppId = data.id;
    }

    const { data: session, error } = await supabase
      .from("career_coach_sessions")
      .insert({
        user_id: user.id,
        title,
        mode,
        linked_job_id: validJobId,
        linked_application_id: validAppId,
        linked_resume_id: validResumeId,
        context_metadata: contextMetadata,
      })
      .select("*")
      .single();

    if (error || !session) {
      console.error("[Coach Sessions POST] Error:", error?.message);
      return NextResponse.json({ success: false, error: "Failed to create coaching session" }, { status: 500 });
    }

    return NextResponse.json({ success: true, session }, { status: 201 });
  } catch (err: any) {
    console.error("[Coach Sessions POST] Exception:", err);
    return NextResponse.json(
      { success: false, error: "Failed to create coaching session" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = coachSessionsLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id")?.trim();
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ success: false, error: "Valid session id is required" }, { status: 400 });
    }

    const { error } = await supabase
      .from("career_coach_sessions")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id);

    if (error) {
      console.error("[Coach Sessions DELETE] Error:", error.message);
      return NextResponse.json({ success: false, error: "Failed to delete session" }, { status: 500 });
    }

    return NextResponse.json({ success: true, deletedId: id });
  } catch (err: any) {
    console.error("[Coach Sessions DELETE] Exception:", err);
    return NextResponse.json(
      { success: false, error: "Failed to delete session" },
      { status: 500 }
    );
  }
}
