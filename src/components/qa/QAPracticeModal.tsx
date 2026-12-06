"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Mic,
  Square,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Eye,
  EyeOff,
  Keyboard,
  Send,
  TrendingUp,
  Volume2,
  VolumeX,
  AlertCircle,
  History,
  Trash2,
  MessageSquarePlus,
  ArrowLeft,
  Target,
} from "lucide-react";
import type { QAQuestion, QAAnswer, QAPracticeFeedback, QAPracticeAttempt } from "@shared/types/qa";

interface QAPracticeModalProps {
  isOpen: boolean;
  onClose: () => void;
  question: QAQuestion;
  answer: QAAnswer | null;
  onPracticeSuccess?: (attempt: QAPracticeAttempt) => void;
}

export default function QAPracticeModal({
  isOpen,
  onClose,
  question,
  answer,
  onPracticeSuccess,
}: QAPracticeModalProps) {
  const [activeTab, setActiveTab] = useState<"practice" | "history">("practice");
  const [practiceMode, setPracticeMode] = useState<"voice" | "text">("voice");
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [typedAnswer, setTypedAnswer] = useState("");
  const [hideSuggestedAnswer, setHideSuggestedAnswer] = useState(true);
  const [feedbackResult, setFeedbackResult] = useState<QAPracticeFeedback | null>(null);
  const [transcriptResult, setTranscriptResult] = useState<string | null>(null);
  const [scoreResult, setScoreResult] = useState<number | null>(null);
  const [latestAudioUrl, setLatestAudioUrl] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);

  // Conversational Follow-Up Probe state
  const [activeProbe, setActiveProbe] = useState<string | null>(null);

  // Interviewer Voice TTS state
  const [ttsSupported, setTtsSupported] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  // Attempt History state
  const [attempts, setAttempts] = useState<QAPracticeAttempt[]>([]);
  const [loadingAttempts, setLoadingAttempts] = useState(false);
  const [deletingAttemptId, setDeletingAttemptId] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const recordingSecondsRef = useRef<number>(0);
  const localBlobUrlRef = useRef<string | null>(null);

  const mainQuestionText = question.question_text || (question as any).questionText || "";
  const displayedPromptText = activeProbe || mainQuestionText;

  const stopSpeech = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, []);

  const revokeLocalBlobUrl = useCallback(() => {
    if (localBlobUrlRef.current) {
      URL.revokeObjectURL(localBlobUrlRef.current);
      localBlobUrlRef.current = null;
    }
  }, []);

  const loadAttempts = useCallback(async () => {
    if (!question?.id) return;
    setLoadingAttempts(true);
    try {
      const res = await fetch(`/api/qa/practice/${question.id}/attempts`);
      if (res.ok) {
        const json = await res.json();
        setAttempts(Array.isArray(json.data) ? json.data : []);
      }
    } catch {
      // Non-fatal
    } finally {
      setLoadingAttempts(false);
    }
  }, [question?.id]);

  // Detect Web Speech Synthesis support on mount
  useEffect(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      setTtsSupported(true);
    }
  }, []);

  // Reset modal state cleanly when modal opens or switches to a different question
  useEffect(() => {
    if (isOpen) {
      setActiveTab("practice");
      setFeedbackResult(null);
      setTranscriptResult(null);
      setScoreResult(null);
      setLatestAudioUrl(null);
      setTypedAnswer("");
      setMicError(null);
      setActiveProbe(null);
      setRecordingSeconds(0);
      recordingSecondsRef.current = 0;
      setHideSuggestedAnswer(true);
      revokeLocalBlobUrl();
      stopSpeech();
      loadAttempts();
    } else {
      stopSpeech();
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
        mediaRecorderRef.current.stop();
      }
      setIsRecording(false);
    }
  }, [isOpen, question?.id, loadAttempts, revokeLocalBlobUrl, stopSpeech]);

  // Clean up recording, TTS, and object URLs on unmount
  useEffect(() => {
    return () => {
      stopSpeech();
      revokeLocalBlobUrl();
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
        mediaRecorderRef.current.stop();
      }
    };
  }, [revokeLocalBlobUrl, stopSpeech]);

  if (!isOpen) return null;

  const handleToggleSpeak = () => {
    if (!ttsSupported || typeof window === "undefined") return;
    if (isSpeaking) {
      stopSpeech();
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(displayedPromptText);
      utterance.rate = 0.98;
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);
      setIsSpeaking(true);
      window.speechSynthesis.speak(utterance);
    } catch {
      setIsSpeaking(false);
    }
  };

  const startRecording = async () => {
    stopSpeech();
    revokeLocalBlobUrl();
    setMicError(null);
    setFeedbackResult(null);
    setTranscriptResult(null);
    setScoreResult(null);
    setLatestAudioUrl(null);
    audioChunksRef.current = [];
    setRecordingSeconds(0);
    recordingSecondsRef.current = 0;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : MediaRecorder.isTypeSupported("audio/mp4")
          ? "audio/mp4"
          : "audio/ogg";

      const mediaRecorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        if (audioChunksRef.current.length > 0) {
          const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
          const elapsed = Math.max(1, recordingSecondsRef.current);
          await submitAudioPractice(audioBlob, mimeType, elapsed);
        }
      };

      mediaRecorder.start(250);
      setIsRecording(true);

      timerIntervalRef.current = setInterval(() => {
        recordingSecondsRef.current += 1;
        setRecordingSeconds(recordingSecondsRef.current);
      }, 1000);
    } catch (err: any) {
      console.error("[Mic Access Error]:", err);
      setMicError(
        "Microphone access is unavailable or was denied. You can practice by typing below."
      );
    }
  };

  const stopRecording = () => {
    if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const submitAudioPractice = async (blob: Blob, mimeType: string, elapsedSeconds: number) => {
    setIsProcessing(true);
    const localObjectUrl = URL.createObjectURL(blob);
    localBlobUrlRef.current = localObjectUrl;

    try {
      const ext = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
      const formData = new FormData();
      formData.append("questionId", question.id);
      formData.append("audio", blob, `practice_answer.${ext}`);
      formData.append("durationSeconds", String(elapsedSeconds));
      if (activeProbe) {
        formData.append("probeQuestion", activeProbe);
      }

      const res = await fetch("/api/qa/practice/submit", {
        method: "POST",
        body: formData,
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Failed to process spoken practice");
      }

      const { data } = json;
      setFeedbackResult(data.feedback);
      setTranscriptResult(data.transcript);
      setScoreResult(typeof data.score === "number" ? data.score : null);
      setLatestAudioUrl(data.audioUrl || data.attempt?.audio_url || localObjectUrl);
      if (data.attempt) {
        setAttempts((prev) => [data.attempt, ...prev]);
        onPracticeSuccess?.(data.attempt);
      }
    } catch (err: any) {
      console.error("Audio submit error:", err);
      setMicError(
        err?.message || "We couldn't analyze that recording. Please try again or type your answer."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const submitTypedPractice = async () => {
    if (!typedAnswer.trim()) return;
    stopSpeech();
    setIsProcessing(true);
    setMicError(null);
    setFeedbackResult(null);
    setScoreResult(null);
    setLatestAudioUrl(null);

    try {
      const estimatedSeconds = Math.max(15, Math.round(typedAnswer.trim().split(/\s+/).length / 2.2));
      const res = await fetch("/api/qa/practice/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questionId: question.id,
          typedText: typedAnswer.trim(),
          durationSeconds: Math.min(600, estimatedSeconds),
          mode: "text",
          ...(activeProbe ? { probeQuestion: activeProbe } : {}),
        }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Failed to analyze typed practice");
      }

      const { data } = json;
      setFeedbackResult(data.feedback);
      setTranscriptResult(data.transcript);
      setScoreResult(typeof data.score === "number" ? data.score : null);
      if (data.attempt) {
        setAttempts((prev) => [data.attempt, ...prev]);
        onPracticeSuccess?.(data.attempt);
      }
    } catch (err: any) {
      console.error("Typed submit error:", err);
      setMicError(err?.message || "Failed to analyze typed answer. Please try again.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDeleteAttempt = async (attemptId: string) => {
    setDeletingAttemptId(attemptId);
    try {
      const res = await fetch(`/api/qa/practice/attempts/${attemptId}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setAttempts((prev) => prev.filter((a) => a.id !== attemptId));
      }
    } finally {
      setDeletingAttemptId(null);
    }
  };

  const handleStartFollowUpProbe = (probeText: string) => {
    stopSpeech();
    setActiveProbe(probeText);
    setFeedbackResult(null);
    setTranscriptResult(null);
    setScoreResult(null);
    setLatestAudioUrl(null);
    setTypedAnswer("");
    setMicError(null);
    setActiveTab("practice");
  };

  const formatTime = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const remainder = secs % 60;
    return `${mins.toString().padStart(2, "0")}:${remainder.toString().padStart(2, "0")}`;
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="bg-white rounded-[36px] shadow-2xl border border-slate-100 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]"
        >
          {/* Top Bar */}
          <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-blue-600/10 text-blue-600 flex items-center justify-center">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-black text-slate-900 text-lg">Mock Interview Studio</h3>
                <p className="text-xs text-slate-500 font-medium">
                  Rehearse aloud or in writing with audio replay & live interviewer probes
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* Practice / History Switcher */}
              <div className="inline-flex p-1 rounded-xl bg-slate-200/70 text-xs font-bold text-slate-600">
                <button
                  type="button"
                  onClick={() => setActiveTab("practice")}
                  className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                    activeTab === "practice" ? "bg-white text-slate-900 shadow-xs" : "hover:text-slate-900"
                  }`}
                >
                  Practice
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("history")}
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg transition-all cursor-pointer ${
                    activeTab === "history" ? "bg-white text-slate-900 shadow-xs" : "hover:text-slate-900"
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  History ({attempts.length})
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  stopSpeech();
                  onClose();
                }}
                className="w-9 h-9 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Modal Body */}
          <div className="p-6 overflow-y-auto space-y-6 flex-1">
            {activeTab === "history" ? (
              <div className="space-y-3">
                {loadingAttempts ? (
                  <div className="py-12 text-center text-xs font-bold text-slate-400">
                    Loading practice history...
                  </div>
                ) : attempts.length === 0 ? (
                  <div className="py-12 text-center space-y-3">
                    <p className="text-sm font-bold text-slate-700">No recorded attempts yet.</p>
                    <p className="text-xs text-slate-500">
                      Record a voice or typed practice answer to compare attempts and replay your delivery.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab("practice")}
                      className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Start First Practice
                    </button>
                  </div>
                ) : (
                  attempts.map((att) => {
                    const verdict = att.feedback?.overallVerdict || "nearly_ready";
                    return (
                      <div
                        key={att.id}
                        className="p-4 rounded-2xl border border-slate-200/80 bg-slate-50/60 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-black text-slate-900">
                              Attempt #{att.attempt_number || 1}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-white border border-slate-200 text-slate-600">
                              {att.mode} • {att.duration_seconds || 0}s
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                verdict === "ready"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : verdict === "nearly_ready"
                                    ? "bg-blue-100 text-blue-800"
                                    : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {att.score ?? 75}/100 •{" "}
                              {verdict === "ready"
                                ? "Ready"
                                : verdict === "nearly_ready"
                                  ? "Nearly Ready"
                                  : "Retry"}
                            </span>
                          </div>

                          <button
                            type="button"
                            disabled={deletingAttemptId === att.id}
                            onClick={() => handleDeleteAttempt(att.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors disabled:opacity-40 cursor-pointer"
                            title="Delete attempt and audio recording"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {att.audio_url && (
                          <audio
                            controls
                            preload="none"
                            src={att.audio_url}
                            className="w-full h-9"
                          />
                        )}

                        {(att.transcript || att.user_response) && (
                          <p className="text-xs text-slate-700 italic leading-relaxed line-clamp-3">
                            &ldquo;{att.transcript || att.user_response}&rdquo;
                          </p>
                        )}

                        {att.feedback?.followUpQuestion && (
                          <button
                            type="button"
                            onClick={() => handleStartFollowUpProbe(att.feedback!.followUpQuestion!)}
                            className="inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                          >
                            <MessageSquarePlus className="w-3.5 h-3.5" />
                            Practice follow-up: &ldquo;{att.feedback.followUpQuestion.slice(0, 72)}...&rdquo;
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
              <>
                {/* Active Follow-Up Probe Banner */}
                {activeProbe && (
                  <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-indigo-900">
                      <MessageSquarePlus className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span>Interviewer Follow-Up Probe Active</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        stopSpeech();
                        setActiveProbe(null);
                        setFeedbackResult(null);
                        setTranscriptResult(null);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 hover:text-indigo-900 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back to Main Question
                    </button>
                  </div>
                )}

                {/* Question Display + Interviewer Voice TTS */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                      {activeProbe ? "Interviewer Follow-Up Question:" : "The Question You Are Answering:"}
                    </span>
                    {ttsSupported && (
                      <button
                        type="button"
                        onClick={handleToggleSpeak}
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                          isSpeaking
                            ? "bg-blue-600 text-white shadow-xs"
                            : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                        }`}
                      >
                        {isSpeaking ? (
                          <>
                            <VolumeX className="w-3.5 h-3.5" />
                            Stop Voice
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3.5 h-3.5" />
                            Hear Interviewer Ask
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight leading-snug">
                    {displayedPromptText}
                  </h2>
                </div>

                {/* Answer Anchors / Suggested Answer Toggle */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                      Key Points to Anchor Your Story:
                    </span>
                    <button
                      type="button"
                      onClick={() => setHideSuggestedAnswer(!hideSuggestedAnswer)}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-700 cursor-pointer"
                    >
                      {hideSuggestedAnswer ? (
                        <Eye className="w-3.5 h-3.5" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5" />
                      )}
                      {hideSuggestedAnswer ? "Peek Full Answer" : "Hide Full Answer"}
                    </button>
                  </div>

                  {answer?.answer_anchors && answer.answer_anchors.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {answer.answer_anchors.map((anchor, idx) => (
                        <span
                          key={idx}
                          className="text-xs px-3 py-1 rounded-xl bg-white border border-slate-200/80 font-medium text-slate-700"
                        >
                          • {anchor.fact}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 italic">
                      Speak naturally from your verified career experiences.
                    </p>
                  )}

                  {!hideSuggestedAnswer && (answer?.user_edited_answer || answer?.suggested_normal) && (
                    <div className="mt-3 p-3.5 rounded-xl bg-white border border-blue-100 text-xs text-slate-700 leading-relaxed font-medium">
                      {answer.user_edited_answer || answer.suggested_normal}
                    </div>
                  )}
                </div>

                {/* Practice Mode Selector (Voice vs Text) */}
                {!feedbackResult && !isProcessing && (
                  <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                    <span className="text-xs font-bold text-slate-500">Practice Mode:</span>
                    <div className="inline-flex p-1 rounded-xl bg-slate-100 text-xs font-bold text-slate-600">
                      <button
                        type="button"
                        onClick={() => setPracticeMode("voice")}
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg transition-all cursor-pointer ${
                          practiceMode === "voice"
                            ? "bg-white text-slate-900 shadow-sm"
                            : "hover:text-slate-900"
                        }`}
                      >
                        <Mic className="w-3.5 h-3.5" />
                        Voice Practice
                      </button>
                      <button
                        type="button"
                        onClick={() => setPracticeMode("text")}
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg transition-all cursor-pointer ${
                          practiceMode === "text"
                            ? "bg-white text-slate-900 shadow-sm"
                            : "hover:text-slate-900"
                        }`}
                      >
                        <Keyboard className="w-3.5 h-3.5" />
                        Type Answer
                      </button>
                    </div>
                  </div>
                )}

                {/* Mic / API Error Banner */}
                {micError && (
                  <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2 font-medium">
                    <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                    <span>{micError}</span>
                  </div>
                )}

                {/* Interactive Recording Area */}
                {practiceMode === "voice" && !feedbackResult && !isProcessing && (
                  <div className="p-8 rounded-3xl bg-slate-50/80 border border-slate-100 text-center space-y-5">
                    <div className="relative inline-flex items-center justify-center">
                      <button
                        type="button"
                        onClick={isRecording ? stopRecording : startRecording}
                        className={`w-20 h-20 rounded-3xl flex items-center justify-center text-white shadow-xl transition-all hover:scale-105 active:scale-95 cursor-pointer ${
                          isRecording
                            ? "bg-rose-600 shadow-rose-600/30 animate-pulse"
                            : "bg-blue-600 shadow-blue-600/30"
                        }`}
                      >
                        {isRecording ? <Square className="w-7 h-7" /> : <Mic className="w-8 h-8" />}
                      </button>
                    </div>

                    <div>
                      <h4 className="font-bold text-slate-900 text-sm">
                        {isRecording ? "Recording your answer..." : "Ready when you are"}
                      </h4>
                      <p className="text-xs text-slate-500 font-medium mt-1">
                        {isRecording
                          ? `Elapsed: ${formatTime(recordingSeconds)} (Press stop when finished)`
                          : "Press the microphone, speak naturally, and Jobvanta will transcribe, store audio for replay, and coach you."}
                      </p>
                    </div>
                  </div>
                )}

                {/* Interactive Typed Area */}
                {practiceMode === "text" && !feedbackResult && !isProcessing && (
                  <div className="space-y-3">
                    <textarea
                      rows={5}
                      value={typedAnswer}
                      onChange={(e) => setTypedAnswer(e.target.value)}
                      placeholder="Type how you would naturally answer this question in an interview..."
                      className="w-full p-4 rounded-2xl border border-slate-200 bg-slate-50 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 font-medium leading-relaxed"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={submitTypedPractice}
                        disabled={!typedAnswer.trim()}
                        className="inline-flex items-center gap-2 px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs shadow-md shadow-blue-600/20 transition-all disabled:opacity-50 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Submit for Coaching
                      </button>
                    </div>
                  </div>
                )}

                {/* Processing Loading Indicator */}
                {isProcessing && (
                  <div className="p-12 rounded-3xl bg-slate-50 border border-slate-100 text-center space-y-4">
                    <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
                    <h4 className="font-bold text-slate-900 text-sm">
                      Analysing your {practiceMode === "voice" ? "spoken" : "written"} response...
                    </h4>
                    <p className="text-xs text-slate-500 font-medium">
                      Checking STAR structure, anchor coverage, Truth Lock alignment, and preparing a follow-up probe.
                    </p>
                  </div>
                )}

                {/* Feedback Results Card */}
                {feedbackResult && (
                  <div className="space-y-4">
                    {/* Overall Verdict Banner + Score */}
                    <div
                      className={`p-4 rounded-2xl border flex items-center justify-between gap-3 ${
                        feedbackResult.overallVerdict === "ready"
                          ? "bg-emerald-50 border-emerald-200 text-emerald-950"
                          : feedbackResult.overallVerdict === "nearly_ready"
                            ? "bg-blue-50 border-blue-200 text-blue-950"
                            : "bg-amber-50 border-amber-200 text-amber-950"
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <CheckCircle2
                          className={`w-5 h-5 shrink-0 ${
                            feedbackResult.overallVerdict === "ready"
                              ? "text-emerald-600"
                              : feedbackResult.overallVerdict === "nearly_ready"
                                ? "text-blue-600"
                                : "text-amber-600"
                          }`}
                        />
                        <div>
                          <span className="font-black text-sm block">
                            {feedbackResult.overallVerdict === "ready"
                              ? "Great Delivery — Answer Ready ✓"
                              : feedbackResult.overallVerdict === "nearly_ready"
                                ? "Solid Answer — 1 Quick Improvement"
                                : "Good Effort — Try One More Time"}
                          </span>
                          <span className="text-xs opacity-80">
                            {feedbackResult.durationFeedback}
                          </span>
                        </div>
                      </div>
                      {scoreResult !== null && (
                        <span className="px-3 py-1 rounded-xl bg-white/80 border border-slate-200/80 text-xs font-black text-slate-900 shrink-0">
                          {scoreResult}/100
                        </span>
                      )}
                    </div>

                    {/* Progress vs Previous Attempt */}
                    {feedbackResult.comparisonWithPreviousAttempt && (
                      <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-200/80 text-xs text-indigo-950 flex items-start gap-2 font-medium">
                        <TrendingUp className="w-4 h-4 text-indigo-600 mt-0.5 shrink-0" />
                        <div>
                          <span className="font-bold">Compared to Last Attempt: </span>
                          <span>{feedbackResult.comparisonWithPreviousAttempt}</span>
                        </div>
                      </div>
                    )}

                    {/* Audio Replay Player */}
                    {latestAudioUrl && (
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block">
                          Replay Your Recording
                        </span>
                        <audio controls src={latestAudioUrl} className="w-full h-9" />
                      </div>
                    )}

                    {/* What You Actually Said (Transcript) */}
                    {transcriptResult && (
                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-1.5">
                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                          What You Actually Said:
                        </span>
                        <p className="text-xs text-slate-700 italic font-medium leading-relaxed">
                          &ldquo;{transcriptResult}&rdquo;
                        </p>
                      </div>
                    )}

                    {/* Structure Feedback */}
                    {feedbackResult.structureFeedback && (
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/70 text-xs text-slate-700">
                        <span className="font-extrabold text-slate-900">Structure & STAR Flow: </span>
                        <span>{feedbackResult.structureFeedback}</span>
                      </div>
                    )}

                    {/* Anchor Coverage Chips */}
                    {((feedbackResult.anchorCoverage?.coveredAnchors?.length || 0) > 0 ||
                      (feedbackResult.anchorCoverage?.missedAnchors?.length || 0) > 0) && (
                      <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-2.5">
                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 flex items-center gap-1.5">
                          <Target className="w-3.5 h-3.5 text-blue-600" />
                          Key Anchor Coverage
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {feedbackResult.anchorCoverage.coveredAnchors.map((a, idx) => (
                            <span
                              key={`cov-${idx}`}
                              className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200"
                            >
                              ✓ {a}
                            </span>
                          ))}
                          {feedbackResult.anchorCoverage.missedAnchors.map((a, idx) => (
                            <span
                              key={`miss-${idx}`}
                              className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-amber-50 text-amber-900 border border-amber-200"
                            >
                              ○ Missed: {a}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Strengths & Improvements Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="p-4 rounded-2xl bg-emerald-50/50 border border-emerald-100 space-y-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-emerald-800 block">
                          What Worked Well
                        </span>
                        <ul className="space-y-1.5 text-xs text-emerald-950 font-medium">
                          {feedbackResult.strengths.map((s, idx) => (
                            <li key={idx} className="flex items-start gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 mt-0.5 shrink-0" />
                              <span>{s}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="p-4 rounded-2xl bg-blue-50/50 border border-blue-100 space-y-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-blue-800 block">
                          Improve This Next
                        </span>
                        <ul className="space-y-1.5 text-xs text-blue-950 font-medium">
                          {feedbackResult.improvements.map((imp, idx) => (
                            <li key={idx} className="flex items-start gap-1.5">
                              <TrendingUp className="w-3.5 h-3.5 text-blue-600 mt-0.5 shrink-0" />
                              <span>{imp}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {/* Truth Lock Spoken Warning */}
                    {feedbackResult.truthCheck?.warning && (
                      <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2 font-medium">
                        <AlertCircle className="w-4 h-4 text-rose-600 mt-0.5 shrink-0" />
                        <div>
                          <span className="font-bold block">Truth Lock Fact Check:</span>
                          <span>{feedbackResult.truthCheck.warning}</span>
                        </div>
                      </div>
                    )}

                    {/* Conversational Interviewer Follow-Up Probe */}
                    {feedbackResult.followUpQuestion && (
                      <div className="p-4 rounded-2xl bg-gradient-to-br from-indigo-50 to-blue-50/70 border border-indigo-200/80 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-indigo-700">
                            <MessageSquarePlus className="w-3.5 h-3.5" />
                            Likely Interviewer Follow-Up Probe
                          </span>
                        </div>
                        <p className="text-sm font-extrabold text-slate-900 leading-snug">
                          &ldquo;{feedbackResult.followUpQuestion}&rdquo;
                        </p>
                        {feedbackResult.followUpReason && (
                          <p className="text-xs text-slate-600 font-medium">
                            {feedbackResult.followUpReason}
                          </p>
                        )}
                        <button
                          type="button"
                          onClick={() => handleStartFollowUpProbe(feedbackResult.followUpQuestion!)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition-all cursor-pointer"
                        >
                          <Mic className="w-3.5 h-3.5" />
                          Practice This Follow-Up
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Modal Footer */}
          <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
            {activeTab === "practice" && feedbackResult ? (
              <div className="flex items-center justify-between w-full">
                <button
                  type="button"
                  onClick={() => {
                    stopSpeech();
                    setFeedbackResult(null);
                    setTranscriptResult(null);
                    setScoreResult(null);
                    setLatestAudioUrl(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-700 hover:text-slate-900 bg-white border border-slate-200 rounded-xl cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Try Again
                </button>

                <button
                  type="button"
                  onClick={() => {
                    stopSpeech();
                    onClose();
                  }}
                  className="px-6 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs shadow-md cursor-pointer"
                >
                  Done
                </button>
              </div>
            ) : (
              <div className="flex justify-end w-full">
                <button
                  type="button"
                  onClick={() => {
                    stopSpeech();
                    onClose();
                  }}
                  className="px-5 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Close
                </button>
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
