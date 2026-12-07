import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { isAIKillSwitchError } from "@/utils/systemGuard";
import {
  evaluateSpokenPractice,
  evaluateTypedPractice,
  recordPracticeAttempt,
  normalizeAudioMimeAndExt,
  createSignedPracticeAudioUrl,
  PRACTICE_AUDIO_BUCKET,
  MAX_PRACTICE_AUDIO_BYTES,
} from "@/services/qa/qaPracticeService";
import { buildApplicationMemory } from "@/services/qa/applicationMemoryService";
import { QAAuthorizationError, QANotFoundError } from "@/services/qa/qaContextBuilder";
import type { QAQuestion, QAAnswer } from "@shared/types/qa";

export const maxDuration = 60;

const practiceSubmitRateLimiter = createUserRateLimiter(20, 60_000);

const JsonPracticeSchema = z.object({
  questionId: z.string().min(1),
  durationSeconds: z.coerce.number().int().min(1).max(600).default(45),
  mode: z.enum(["voice", "text"]).default("text"),
  typedText: z.string().max(8000).optional().default(""),
  audioBase64: z.string().optional(),
  mimeType: z.string().optional(),
  probeQuestion: z.string().max(500).nullable().optional(),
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

    const rateCheck = practiceSubmitRateLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many practice submissions. Please pause briefly and try again." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const contentType = req.headers.get("content-type") || "";

    let questionId = "";
    let durationSeconds = 45;
    let mode: "voice" | "text" = "text";
    let typedText = "";
    let probeQuestion: string | null = null;
    let audioBuffer: Buffer | null = null;
    let rawMimeType = "audio/webm";

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      questionId = String(formData.get("questionId") || "").trim();
      const parsedDuration = parseInt(String(formData.get("durationSeconds") || "45"), 10);
      durationSeconds = Number.isFinite(parsedDuration)
        ? Math.min(600, Math.max(1, parsedDuration))
        : 45;
      const rawProbe = formData.get("probeQuestion");
      probeQuestion = typeof rawProbe === "string" && rawProbe.trim() ? rawProbe.trim().slice(0, 500) : null;
      mode = "voice";

      const file = formData.get("audio") as File | null;
      if (!file) {
        return NextResponse.json({ error: "Missing audio file in form data" }, { status: 400 });
      }

      rawMimeType = file.type || "audio/webm";
      const arrayBuffer = await file.arrayBuffer();
      audioBuffer = Buffer.from(arrayBuffer);
    } else {
      const rawJson = await req.json().catch(() => ({}));
      const parsed = JsonPracticeSchema.safeParse(rawJson);
      if (!parsed.success) {
        return NextResponse.json(
          { error: "Invalid practice submission payload." },
          { status: 400 }
        );
      }

      questionId = parsed.data.questionId.trim();
      durationSeconds = parsed.data.durationSeconds;
      mode = parsed.data.mode;
      typedText = parsed.data.typedText.trim();
      probeQuestion = parsed.data.probeQuestion?.trim() || null;

      if (parsed.data.audioBase64) {
        mode = "voice";
        const cleaned = parsed.data.audioBase64.includes(",")
          ? parsed.data.audioBase64.split(",")[1]
          : parsed.data.audioBase64;
        audioBuffer = Buffer.from(cleaned, "base64");
        rawMimeType = parsed.data.mimeType || "audio/mp4";
      } else if (!typedText) {
        return NextResponse.json({ error: "Missing practice response" }, { status: 400 });
      }
    }

    if (!questionId) {
      return NextResponse.json({ error: "Missing questionId" }, { status: 400 });
    }

    // Validate audio format & byte size before invoking Gemini or Storage
    let normalizedAudio: { contentType: string; ext: string } | null = null;
    if (mode === "voice") {
      if (!audioBuffer || audioBuffer.length === 0) {
        return NextResponse.json({ error: "Recorded audio was empty. Please try again." }, { status: 400 });
      }
      if (audioBuffer.length > MAX_PRACTICE_AUDIO_BYTES) {
        return NextResponse.json(
          { error: "Recording exceeds the 20MB limit. Try keeping answers under 3 minutes." },
          { status: 413 }
        );
      }
      normalizedAudio = normalizeAudioMimeAndExt(rawMimeType);
      if (!normalizedAudio) {
        return NextResponse.json(
          { error: `Unsupported audio format (${rawMimeType}).` },
          { status: 400 }
        );
      }
    }

    // 1. Fetch Question, Answer, and Workspace Context
    const { data: question, error: qErr } = await supabase
      .from("qa_questions")
      .select("*, answer:qa_answers(*), workspace:application_qa_workspaces(application_id)")
      .eq("id", questionId)
      .single();

    if (qErr || !question) {
      throw new QANotFoundError(`Question ${questionId} not found`);
    }

    if (question.user_id !== user.id) {
      throw new QAAuthorizationError("You are not authorized to practice this question");
    }

    const applicationId = question.workspace?.application_id;
    const answer: QAAnswer | null = Array.isArray(question.answer)
      ? question.answer[0] || null
      : question.answer || null;

    // 2. Fetch Application Memory for Truth Lock checks
    const memory = await buildApplicationMemory(applicationId, user.id, supabase);

    // 3. Fetch latest previous attempt for comparison
    const { data: prevAttempts } = await supabase
      .from("qa_practice_attempts")
      .select("*")
      .eq("question_id", questionId)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1);

    const previousAttempt = prevAttempts && prevAttempts.length > 0 ? prevAttempts[0] : null;

    // 4. Run Speech / Text Evaluation & Persist Private Practice Audio
    let evaluationResult;
    let audioStoragePath: string | null = null;
    let audioUrl: string | null = null;

    if (mode === "voice" && audioBuffer && normalizedAudio) {
      evaluationResult = await evaluateSpokenPractice({
        audioBuffer,
        mimeType: normalizedAudio.contentType,
        question: question as QAQuestion,
        answer,
        memory,
        durationSeconds,
        previousAttempt,
        probeQuestion,
      });

      // Upload audio to private user-scoped folder in `qa_practice_audio` for replay
      const targetPath = `${user.id}/${questionId}/${Date.now()}.${normalizedAudio.ext}`;
      try {
        const { error: uploadErr } = await supabase.storage
          .from(PRACTICE_AUDIO_BUCKET)
          .upload(targetPath, audioBuffer, {
            contentType: normalizedAudio.contentType,
            upsert: false,
          });
        if (!uploadErr) {
          audioStoragePath = targetPath;
          audioUrl = await createSignedPracticeAudioUrl(supabase, targetPath);
        } else {
          console.warn("[Practice Audio Upload Warning]:", uploadErr.message);
        }
      } catch (uploadCatchErr) {
        console.warn("[Practice Audio Upload Exception]:", uploadCatchErr);
      }
    } else {
      evaluationResult = await evaluateTypedPractice({
        typedText,
        question: question as QAQuestion,
        answer,
        memory,
        durationSeconds,
        previousAttempt,
        probeQuestion,
      });
    }

    // 5. Persist Practice Attempt
    const attempt = await recordPracticeAttempt({
      questionId,
      userId: user.id,
      stageId: question.stage_id,
      workspaceId: question.workspace_id,
      mode,
      userResponse: mode === "voice" ? evaluationResult.transcript : typedText,
      transcript: evaluationResult.transcript,
      audioStoragePath,
      score: evaluationResult.score,
      feedback: evaluationResult.feedback,
      durationSeconds,
      truthStatus: evaluationResult.truthStatus,
      clientSupabase: supabase,
    });

    return NextResponse.json({
      success: true,
      data: {
        attempt: {
          ...attempt,
          audio_url: audioUrl,
        },
        audioUrl,
        feedback: evaluationResult.feedback,
        transcript: evaluationResult.transcript,
        score: evaluationResult.score,
        truthStatus: evaluationResult.truthStatus,
      },
    });
  } catch (err: any) {
    console.error("[API /api/qa/practice/submit Error]:", err);

    if (isAIKillSwitchError(err) || err?.code === "VOICE_PRACTICE_DISABLED" || err?.status === 503) {
      return NextResponse.json(
        {
          error:
            err?.message ||
            "AI Interview Practice is temporarily unavailable for maintenance. Please try again shortly.",
          code: err?.code || "AI_MAINTENANCE",
        },
        { status: 503 }
      );
    }

    if (err instanceof QAAuthorizationError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof QANotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }

    return NextResponse.json(
      { error: "Failed to process practice attempt" },
      { status: 500 }
    );
  }
}
