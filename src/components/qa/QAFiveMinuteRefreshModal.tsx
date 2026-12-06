"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  CheckCircle2,
  HelpCircle,
  AlertCircle,
  FileText,
  MessageSquare,
  ShieldCheck,
  Clock,
  Copy,
  Check,
  ArrowRight,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import type { FiveMinuteRefreshPayload } from "@shared/types/qa";

interface QAFiveMinuteRefreshModalProps {
  isOpen: boolean;
  onClose: () => void;
  data: FiveMinuteRefreshPayload | null;
  onSelectQuestionById?: (questionId: string) => void;
}

export default function QAFiveMinuteRefreshModal({
  isOpen,
  onClose,
  data,
  onSelectQuestionById,
}: QAFiveMinuteRefreshModalProps) {
  const [expandedQuestionId, setExpandedQuestionId] = useState<string | null>(null);
  const [copiedQuestions, setCopiedQuestions] = useState(false);

  if (!isOpen || !data) return null;

  const handleCopyEmployerQuestions = async () => {
    if (!data.questionsToAskEmployer?.length) return;
    try {
      await navigator.clipboard.writeText(
        data.questionsToAskEmployer.map((q, i) => `${i + 1}. ${q}`).join("\n")
      );
      setCopiedQuestions(true);
      setTimeout(() => setCopiedQuestions(false), 2500);
    } catch {
      // Fallback
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="bg-white rounded-[36px] shadow-2xl border border-slate-100 w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]"
        >
          {/* Top Header */}
          <div className="p-6 border-b border-slate-100 flex items-center justify-between gap-3 bg-gradient-to-r from-blue-50/80 to-indigo-50/40">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-600/20 shrink-0">
                <Clock className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-black text-slate-900 text-lg">5-Minute Interview Refresh</h3>
                  {data.activeStageTitle && (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-blue-100 text-blue-700">
                      {data.activeStageTitle}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 font-medium truncate">
                  High-yield briefing for{" "}
                  <span className="font-bold text-slate-800">{data.jobTitle}</span> at{" "}
                  <span className="font-bold text-blue-600">{data.companyName}</span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl hover:bg-white/80 text-slate-400 hover:text-slate-700 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body Content */}
          <div className="p-6 sm:p-8 overflow-y-auto space-y-7 flex-1">
            {/* Section 1: Your 3 Strongest Selling Points */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>1. Your 3 Strongest Selling Points for this Role</span>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                {(data.topSellingPoints || []).map((point, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 rounded-2xl bg-emerald-50/50 border border-emerald-100/80 flex items-start gap-3"
                  >
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                    <p className="text-xs sm:text-sm text-emerald-950 font-medium leading-relaxed">
                      {point}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Section 2: 3 Most Likely Questions with Quick Answer Peek & 1-Click Jump */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                <HelpCircle className="w-4 h-4 text-blue-600" />
                <span>2. Top 3 Priority Questions to Face</span>
              </div>

              <div className="space-y-2.5">
                {(data.topThreeQuestions || []).map((q, idx) => {
                  const isExpanded = expandedQuestionId === q.questionId;
                  const quickText =
                    q.answer?.user_edited_answer ||
                    q.answer?.suggested_quick ||
                    q.answer?.suggested_normal ||
                    null;
                  const keyAnchor = q.answer?.answer_anchors?.[0]?.fact || null;

                  return (
                    <div
                      key={q.questionId || idx}
                      className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 flex-1 min-w-0">
                          <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                            Priority #{idx + 1} • {q.riskGroup === "important" ? "High Priority" : "Key Topic"}
                          </span>
                          <h4 className="font-bold text-slate-900 text-sm leading-snug">
                            {q.questionText}
                          </h4>
                          {keyAnchor && (
                            <p className="text-[11px] text-blue-700 font-semibold">
                              Key Anchor: {keyAnchor}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {quickText && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedQuestionId(isExpanded ? null : q.questionId)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
                            >
                              <span>{isExpanded ? "Hide" : "30s Cue"}</span>
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                          {onSelectQuestionById && q.questionId && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onSelectQuestionById(q.questionId);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              <span>Open</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && quickText && (
                        <div className="p-3 rounded-xl bg-white border border-blue-100 text-xs text-slate-700 leading-relaxed">
                          {quickText}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Section 3: Best Real Career Example */}
            {data.bestCareerExample && (
              <div className="p-5 rounded-3xl bg-blue-50/40 border border-blue-100 space-y-2">
                <span className="text-[10px] font-black uppercase tracking-widest text-blue-800 block">
                  3. Your Strongest Verified Example to Share
                </span>
                <h5 className="font-bold text-slate-900 text-xs sm:text-sm">
                  {data.bestCareerExample.role} • {data.bestCareerExample.company}
                </h5>
                <p className="text-xs text-slate-700 leading-relaxed font-medium">
                  {data.bestCareerExample.story}
                </p>
                {data.bestCareerExample.impact && (
                  <p className="text-xs text-emerald-800 font-bold pt-1">
                    Result: {data.bestCareerExample.impact}
                  </p>
                )}
              </div>
            )}

            {/* Section 4: 1-2 Areas to Handle Carefully */}
            {data.criticalRisks && data.criticalRisks.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                  <AlertCircle className="w-4 h-4 text-rose-600" />
                  <span>4. Areas to Handle with Honest Framing</span>
                </div>

                <div className="space-y-2">
                  {data.criticalRisks.map((risk, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-2xl bg-rose-50/60 border border-rose-100 text-xs text-rose-950 font-medium leading-relaxed"
                    >
                      {risk}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Section 5: What You Sent (Truth Lock Snapshot Summary) */}
            {data.whatYouSentSummary && (
              <div className="p-5 rounded-3xl bg-slate-50 border border-slate-200/80 space-y-3">
                <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                  <FileText className="w-4 h-4 text-slate-700" />
                  <span>5. What You Sent (Truth Lock Snapshot)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-white border border-slate-200/70">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Submitted Resume
                    </span>
                    <span className="font-bold text-slate-900">
                      {data.whatYouSentSummary.resumeTitle}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-slate-200/70">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Verified Experience
                    </span>
                    <span className="font-bold text-slate-900">
                      {data.whatYouSentSummary.experienceYears > 0
                        ? `${data.whatYouSentSummary.experienceYears} years`
                        : "Not calculated"}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-slate-200/70">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Stated Salary
                    </span>
                    <span className="font-bold text-slate-900">
                      {data.whatYouSentSummary.salaryExpectation || "Not specified"}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-slate-200/70">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Notice Period
                    </span>
                    <span className="font-bold text-slate-900">
                      {data.whatYouSentSummary.noticePeriod || "Not specified"}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Section 6: Smart Questions to Ask Them */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                  <MessageSquare className="w-4 h-4 text-indigo-600" />
                  <span>6. Smart Questions to Ask the Employer</span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyEmployerQuestions}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold transition-colors cursor-pointer"
                >
                  {copiedQuestions ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy Questions
                    </>
                  )}
                </button>
              </div>

              <div className="space-y-2">
                {(data.questionsToAskEmployer || []).map((q, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 rounded-2xl bg-indigo-50/40 border border-indigo-100/70 text-xs sm:text-sm text-indigo-950 font-medium leading-relaxed"
                  >
                    • {q}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Modal Footer */}
          <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-6 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs shadow-md cursor-pointer"
            >
              Ready for Interview
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
