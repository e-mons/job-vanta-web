"use client";

import { useState, useMemo } from "react";
import {
  ChevronRight,
  Check,
  ArrowUpDown,
  AlertTriangle,
} from "lucide-react";
import type { QAQuestion, QAAnswer, RiskGroupType } from "@shared/types/qa";
import type { RiskFilterValue } from "./QAReadinessCard";

interface QAAllQuestionsViewProps {
  questions: (QAQuestion & { answer: QAAnswer | null; riskGroup?: RiskGroupType })[];
  onSelectQuestion: (index: number) => void;
  onToggleReview: (questionId: string, isReviewed: boolean) => Promise<void>;
  activeFilter?: RiskFilterValue;
  onChangeFilter?: (filter: RiskFilterValue) => void;
}

const RISK_GROUP_WEIGHT: Record<RiskGroupType, number> = {
  important: 3,
  prepare: 2,
  strong: 1,
};

export default function QAAllQuestionsView({
  questions,
  onSelectQuestion,
  onToggleReview,
  activeFilter,
  onChangeFilter,
}: QAAllQuestionsViewProps) {
  const [internalFilter, setInternalFilter] = useState<RiskFilterValue>("all");
  const [sortBy, setSortBy] = useState<"priority" | "order">("priority");

  const filter = activeFilter ?? internalFilter;
  const setFilter = (next: RiskFilterValue) => {
    setInternalFilter(next);
    onChangeFilter?.(next);
  };

  const filteredQuestions = useMemo(() => {
    const filtered = questions.filter((q) => {
      if (filter === "all") return true;
      if (filter === "prepare_first") return q.riskGroup === "important" || q.priority === "high";
      if (filter === "unreviewed") return !q.is_reviewed;
      if (filter === "strong") return q.riskGroup === "strong";
      if (filter === "prepare") return q.riskGroup === "prepare";
      if (filter === "important") return q.riskGroup === "important";
      return true;
    });

    if (sortBy === "order") return filtered;

    return [...filtered].sort((a, b) => {
      const groupDiff =
        (RISK_GROUP_WEIGHT[b.riskGroup || "prepare"] || 2) -
        (RISK_GROUP_WEIGHT[a.riskGroup || "prepare"] || 2);
      if (groupDiff !== 0) return groupDiff;
      if (Boolean(a.is_reviewed) !== Boolean(b.is_reviewed)) {
        return a.is_reviewed ? 1 : -1;
      }
      return (a.order_index || 0) - (b.order_index || 0);
    });
  }, [questions, filter, sortBy]);

  return (
    <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-sm space-y-5">
      {/* Header & Filter / Sort Bar */}
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-black text-slate-900 tracking-tight">
              All Questions ({filteredQuestions.length}
              {filteredQuestions.length !== questions.length ? ` of ${questions.length}` : ""})
            </h3>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Prioritized by Risk Radar. Select any question to rehearse or edit your answer.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setSortBy((prev) => (prev === "priority" ? "order" : "priority"))}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors self-start sm:self-auto cursor-pointer"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            <span>Sort: {sortBy === "priority" ? "Risk Priority" : "Interview Order"}</span>
          </button>
        </div>

        {/* Filter Switcher */}
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 text-xs font-bold text-slate-600 self-start">
          {(
            [
              { id: "all", label: "All", activeClass: "bg-white text-slate-900" },
              { id: "important", label: "Priority", activeClass: "bg-white text-rose-700" },
              { id: "prepare", label: "Prepare", activeClass: "bg-white text-amber-800" },
              { id: "strong", label: "Strong", activeClass: "bg-white text-emerald-700" },
              { id: "unreviewed", label: "Unreviewed", activeClass: "bg-white text-blue-700" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                filter === tab.id ? `${tab.activeClass} shadow-xs` : "hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Empty Filter State */}
      {filteredQuestions.length === 0 ? (
        <div className="py-10 text-center space-y-3">
          <p className="text-sm font-bold text-slate-700">
            No questions match this filter right now.
          </p>
          <button
            type="button"
            onClick={() => setFilter("all")}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            Show All Questions ({questions.length})
          </button>
        </div>
      ) : (
        /* Questions List */
        <div className="space-y-2.5">
          {filteredQuestions.map((q, idx) => {
            const originalIndex = questions.findIndex((orig) => orig.id === q.id);
            const riskGroup = q.riskGroup || "prepare";
            const hasTruthWarning =
              q.answer?.truth_status === "conflict" ||
              q.answer?.truth_status === "needs_clarification";

            return (
              <div
                key={q.id}
                className={`p-4 rounded-2xl border transition-all flex items-center justify-between gap-4 group cursor-pointer ${
                  q.is_reviewed
                    ? "bg-slate-50/60 border-slate-200/80 hover:border-slate-300"
                    : riskGroup === "important"
                      ? "bg-rose-50/30 border-rose-200/70 hover:border-rose-300 hover:shadow-xs"
                      : "bg-white border-slate-200/70 hover:border-blue-300 hover:shadow-xs"
                }`}
                onClick={() => onSelectQuestion(originalIndex !== -1 ? originalIndex : idx)}
              >
                <div className="flex items-start gap-3 flex-1 min-w-0">
                  {/* Review Toggle Button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleReview(q.id, !q.is_reviewed);
                    }}
                    className={`w-6 h-6 rounded-lg flex items-center justify-center transition-colors mt-0.5 shrink-0 cursor-pointer ${
                      q.is_reviewed
                        ? "bg-emerald-600 text-white shadow-xs"
                        : "bg-slate-100 text-slate-400 hover:bg-slate-200"
                    }`}
                    title={q.is_reviewed ? "Marked as reviewed" : "Mark as reviewed"}
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>

                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Q{(originalIndex !== -1 ? originalIndex : idx) + 1} •{" "}
                        {q.category.replace(/_/g, " ")}
                      </span>

                      {/* Risk Badge */}
                      {riskGroup === "strong" && (
                        <span className="px-2 py-0.5 rounded-md text-[9px] font-extrabold uppercase tracking-wider bg-emerald-50 text-emerald-700">
                          Strong
                        </span>
                      )}
                      {riskGroup === "prepare" && (
                        <span className="px-2 py-0.5 rounded-md text-[9px] font-extrabold uppercase tracking-wider bg-amber-50 text-amber-800">
                          Prepare
                        </span>
                      )}
                      {riskGroup === "important" && (
                        <span className="px-2 py-0.5 rounded-md text-[9px] font-extrabold uppercase tracking-wider bg-rose-50 text-rose-700">
                          Priority
                        </span>
                      )}

                      {hasTruthWarning && (
                        <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md text-[9px] font-extrabold uppercase tracking-wider bg-rose-100 text-rose-800">
                          <AlertTriangle className="w-2.5 h-2.5" />
                          {q.answer?.truth_status === "conflict"
                            ? "Truth Conflict"
                            : "Needs Info"}
                        </span>
                      )}
                    </div>

                    <h4 className="font-bold text-slate-900 text-sm leading-snug group-hover:text-blue-600 transition-colors line-clamp-2">
                      {q.question_text || (q as any).questionText}
                    </h4>

                    {q.risk_reason && (
                      <p className="text-xs text-slate-500 line-clamp-1">
                        {q.risk_reason}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 text-slate-400 group-hover:text-blue-600 transition-colors shrink-0">
                  <span className="text-xs font-bold hidden sm:inline">Practice</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
