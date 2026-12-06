import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { callGeminiWithFallback } from "@/utils/gemini";
import { isAIKillSwitchError } from "@/utils/systemGuard";
import {
  buildCoachPrompt,
  buildFallbackCoachReply,
  buildUserCareerContext,
  CoachRoleContext,
  normalizeCoachResponse,
  sanitizeCoachMode,
} from "@/utils/careerCoach";

export const maxDuration = 60;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const coachChatRateLimiter = createUserRateLimiter(20, 60_000);

const CoachChatPayloadSchema = z.object({
  message: z.string().trim().min(1, "Message text is required").max(3000),
  sessionId: z.string().nullable().optional(),
  mode: z.string().optional(),
  contextMetadata: z.record(z.string(), z.any()).nullable().optional(),
  linkedJobId: z.string().nullable().optional(),
  linkedResumeId: z.string().nullable().optional(),
});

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

    const rateCheck = coachChatRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many coaching messages. Please pause briefly and try again." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    let rawBody: any;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = CoachChatPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Message text is required (max 3000 characters)." },
        { status: 400 }
      );
    }

    const body = parsed.data;
    const messageText = body.message;

    const requestedSessionId =
      typeof body.sessionId === "string" && UUID_REGEX.test(body.sessionId)
        ? body.sessionId
        : null;
    const requestedMode = sanitizeCoachMode(body.mode);
    const roleContext: CoachRoleContext | null =
      body.contextMetadata && typeof body.contextMetadata === "object"
        ? (body.contextMetadata as CoachRoleContext)
        : null;
    const requestedResumeId =
      typeof body.linkedResumeId === "string" && UUID_REGEX.test(body.linkedResumeId)
        ? body.linkedResumeId
        : null;

    // 1. Resolve or auto-create coaching session
    let session: any = null;
    if (requestedSessionId) {
      const { data } = await supabase
        .from("career_coach_sessions")
        .select("*")
        .eq("id", requestedSessionId)
        .eq("user_id", user.id)
        .maybeSingle();
      session = data;
    }

    if (!session) {
      let validResumeId: string | null = null;
      if (requestedResumeId) {
        const { data } = await supabase
          .from("resumes")
          .select("id")
          .eq("id", requestedResumeId)
          .eq("user_id", user.id)
          .maybeSingle();
        if (data?.id) validResumeId = data.id;
      }

      let validJobId: string | null = null;
      if (typeof body.linkedJobId === "string" && UUID_REGEX.test(body.linkedJobId)) {
        const { data } = await supabase
          .from("jobs")
          .select("id")
          .eq("id", body.linkedJobId)
          .eq("user_id", user.id)
          .maybeSingle();
        if (data?.id) validJobId = data.id;
      }

      const defaultTitle = roleContext?.jobTitle
        ? `${roleContext.jobTitle.slice(0, 42)} Coaching`
        : "New Coaching Session";

      const { data: newSession, error: createErr } = await supabase
        .from("career_coach_sessions")
        .insert({
          user_id: user.id,
          title: defaultTitle,
          mode: requestedMode,
          linked_resume_id: validResumeId,
          linked_job_id: validJobId,
          context_metadata: roleContext || {},
        })
        .select("*")
        .single();

      if (createErr || !newSession) {
        console.error("[Coach Chat POST] Failed to create session:", createErr?.message);
        return NextResponse.json({ success: false, error: "Failed to initialize coaching session" }, { status: 500 });
      }
      session = newSession;
    }

    const effectiveMode = body.mode ? requestedMode : sanitizeCoachMode(session.mode);
    const effectiveRoleContext: CoachRoleContext | null =
      roleContext ||
      (session.context_metadata && Object.keys(session.context_metadata).length > 0
        ? session.context_metadata
        : null);

    // 2. Load recent conversation history & live user career context in parallel
    const [{ data: historyRows }, careerContext] = await Promise.all([
      supabase
        .from("career_coach_messages")
        .select("role, content, created_at")
        .eq("session_id", session.id)
        .eq("user_id", user.id)
        .order("created_at", { ascending: true })
        .limit(16),
      buildUserCareerContext(supabase, user.id, session.linked_resume_id || requestedResumeId),
    ]);

    const history = (historyRows || []).map((r: any) => ({
      role: r.role,
      content: r.content,
    }));
    const isFirstTurn = history.length === 0 || session.title === "New Coaching Session";

    // 3. Persist the user's message immediately
    const { data: savedUserMessage, error: userMsgErr } = await supabase
      .from("career_coach_messages")
      .insert({
        session_id: session.id,
        user_id: user.id,
        role: "user",
        content: messageText,
        metadata: { mode: effectiveMode },
      })
      .select("id, session_id, role, content, metadata, created_at")
      .single();

    if (userMsgErr) {
      console.error("[Coach Chat POST] Failed to save user message:", userMsgErr.message);
      return NextResponse.json({ success: false, error: "Failed to record message" }, { status: 500 });
    }

    // 4. Generate personalised coaching reply with Gemini + Kill Switch guard + graceful transient fallback
    const fallback = buildFallbackCoachReply(
      effectiveMode,
      careerContext,
      messageText,
      effectiveRoleContext
    );

    const prompt = buildCoachPrompt({
      mode: effectiveMode,
      context: careerContext,
      roleContext: effectiveRoleContext,
      history,
      userMessage: messageText,
      needsTitle: isFirstTurn,
    });

    let normalized = fallback;
    let source: "gemini" | "fallback" = "fallback";

    if (process.env.GEMINI_API_KEY?.trim()) {
      try {
        const rawReply = await callGeminiWithFallback(prompt, {
          responseMimeType: "application/json",
          timeoutMs: 40000,
          telemetry: { feature: "career_coach", userId: user.id },
        });
        normalized = normalizeCoachResponse(rawReply, fallback);
        source = "gemini";
      } catch (aiErr: any) {
        // NEVER swallow the Admin AI Kill Switch
        if (isAIKillSwitchError(aiErr)) {
          return NextResponse.json(
            {
              success: false,
              code: "AI_MAINTENANCE",
              error: "AI Career Coach is temporarily paused for maintenance. Your Action Plan remains available.",
            },
            { status: 503 }
          );
        }
        console.warn("[Coach Chat POST] Gemini failed, using context-aware fallback:", aiErr?.message);
        normalized = fallback;
        source = "fallback";
      }
    }

    // 5. Persist assistant message & update session metadata
    const assistantMetadata = {
      mode: effectiveMode,
      source,
      suggestedActions: normalized.suggestedActions,
      appLinks: normalized.appLinks,
    };

    const { data: savedAssistantMessage, error: aiMsgErr } = await supabase
      .from("career_coach_messages")
      .insert({
        session_id: session.id,
        user_id: user.id,
        role: "assistant",
        content: normalized.reply,
        metadata: assistantMetadata,
      })
      .select("id, session_id, role, content, metadata, created_at")
      .single();

    if (aiMsgErr) {
      console.error("[Coach Chat POST] Failed to save assistant message:", aiMsgErr.message);
    }

    const sessionUpdate: Record<string, any> = {
      last_message_at: new Date().toISOString(),
      mode: effectiveMode,
    };
    if (isFirstTurn && normalized.sessionTitle && session.title === "New Coaching Session") {
      sessionUpdate.title = normalized.sessionTitle;
    }

    const { data: updatedSession } = await supabase
      .from("career_coach_sessions")
      .update(sessionUpdate)
      .eq("id", session.id)
      .eq("user_id", user.id)
      .select("*")
      .maybeSingle();

    return NextResponse.json({
      success: true,
      source,
      session: updatedSession || { ...session, ...sessionUpdate },
      userMessage: savedUserMessage,
      assistantMessage: savedAssistantMessage || {
        id: `temp_${Date.now()}`,
        session_id: session.id,
        role: "assistant",
        content: normalized.reply,
        metadata: assistantMetadata,
        created_at: new Date().toISOString(),
      },
      reply: normalized.reply,
      suggestedActions: normalized.suggestedActions,
      appLinks: normalized.appLinks,
    });
  } catch (err: any) {
    console.error("[Coach Chat POST] Exception:", err);
    return NextResponse.json(
      { success: false, error: "Career Coach failed to respond. Please try again." },
      { status: 500 }
    );
  }
}
