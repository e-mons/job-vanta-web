import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { sanitizeCoachMode } from "@/utils/careerCoach";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sessionDetailLimiter = createUserRateLimiter(60, 60_000);

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ success: false, error: "Invalid session ID" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = sessionDetailLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const { data: session, error: sessionErr } = await supabase
      .from("career_coach_sessions")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (sessionErr) {
      return NextResponse.json({ success: false, error: "Failed to load session" }, { status: 500 });
    }
    if (!session) {
      return NextResponse.json({ success: false, error: "Coaching session not found" }, { status: 404 });
    }

    const { data: messages, error: msgErr } = await supabase
      .from("career_coach_messages")
      .select("id, session_id, role, content, metadata, created_at")
      .eq("session_id", id)
      .eq("user_id", user.id)
      .order("created_at", { ascending: true })
      .limit(100);

    if (msgErr) {
      return NextResponse.json({ success: false, error: "Failed to load messages" }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      session,
      messages: messages || [],
    });
  } catch (err: any) {
    console.error("[Coach Session Detail GET] Exception:", err);
    return NextResponse.json(
      { success: false, error: "Failed to fetch coaching session" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ success: false, error: "Invalid session ID" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = sessionDetailLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const updates: Record<string, any> = {};
    if (typeof body.title === "string" && body.title.trim()) {
      updates.title = body.title.trim().slice(0, 100);
    }
    if (body.mode !== undefined) {
      updates.mode = sanitizeCoachMode(body.mode);
    }
    if (typeof body.isArchived === "boolean") {
      updates.is_archived = body.isArchived;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ success: false, error: "No valid fields provided" }, { status: 400 });
    }

    const { data: session, error } = await supabase
      .from("career_coach_sessions")
      .update(updates)
      .eq("id", id)
      .eq("user_id", user.id)
      .select("*")
      .maybeSingle();

    if (error) {
      return NextResponse.json({ success: false, error: "Failed to update session" }, { status: 500 });
    }
    if (!session) {
      return NextResponse.json({ success: false, error: "Session not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, session });
  } catch (err: any) {
    console.error("[Coach Session Detail PATCH] Exception:", err);
    return NextResponse.json(
      { success: false, error: "Failed to update session" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ success: false, error: "Invalid session ID" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = sessionDetailLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const { error } = await supabase
      .from("career_coach_sessions")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id);

    if (error) {
      return NextResponse.json({ success: false, error: "Failed to delete session" }, { status: 500 });
    }

    return NextResponse.json({ success: true, deletedId: id });
  } catch (err: any) {
    console.error("[Coach Session Detail DELETE] Exception:", err);
    return NextResponse.json(
      { success: false, error: "Failed to delete session" },
      { status: 500 }
    );
  }
}
