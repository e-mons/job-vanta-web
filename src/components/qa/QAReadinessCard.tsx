"use client";

import { useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  List,
  Target,
  ArrowRight,
} from "lucide-react";
import type { ReadinessBreakdown, RiskRadarSummary } from "@shared/types/qa";

export type RiskFilterValue =
  | "all"
  | "prepare_first"
  | "strong"
  | "prepare"
  | "important"
  | "unreviewed";

interface QAReadinessCardProps {
  readiness: ReadinessBreakdown;
  radar: RiskRadarSummary | null;
  onFilterGroup?: (group: RiskFilterValue) => void;
  activeFilter?: RiskFilterValue;
  currentIndex?: number;
  totalQuestions?: number;
  onSelectQuestion?: (index: number) => void;
  onSelectQuestionById?: (questionId: string) => void;
  reviewedIndices?: number[];
  importantIndices?: number[];
  viewMode?: "single" | "all";
  onToggleViewMode?: (mode: "single" | "all") => void;
}

export default function QAReadinessCard({
  readiness,
  radar,
  onFilterGroup,
  activeFilter = "all",
  currentIndex = 0,
  totalQuestions = 0,
  onSelectQuestion,
  onSelectQuestionById,
  reviewedIndices = [],
  importantIndices = [],
  viewMode = "single",
  onToggleViewMode,
}: QAReadinessCardProps) {
  const [showFocusQueue, setShowFocusQueue] = useState(true);

  const strongCount = radar?.strongCount ?? readiness.strongCount;
  const prepareCount = radar?.prepareCount ?? readiness.prepareCount;
  const importantCount = radar?.importantCount ?? readiness.importantCount;
  const total = totalQuestions || readiness.totalQuestions || 0;
  const reviewed = readiness.reviewedCount || 0;
  // Use authoritative weighted readiness score so the badge never contradicts readinessLevel
  const scorePercent =
    typeof readiness.readinessScore === "number"
      ? Math.min(100, Math.max(0, Math.round(readiness.readinessScore)))
      : total > 0
        ? Math.min(100, Math.round((reviewed / total) * 100))
        : 0;

  const topThree = radar?.topThreeQuestions || [];

  const handlePillFilter = (target: RiskFilterValue) => {
    if (!onFilterGroup) return;
    onFilterGroup(activeFilter === target ? "all" : target);
  };

  return (
    <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-sm space-y-4">
      {/* Top Row: Authoritative Readiness Score + Truth Lock Alert + View Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-black uppercase tracking-wider text-slate-400">
              Readiness:
            </span>
            <span className="text-sm font-extrabold text-slate-900">
              {readiness.readinessLevel}
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-100">
              {scorePercent}%
            </span>
          </div>

          <span className="text-slate-300 hidden sm:inline">•</span>

          <span className="text-xs text-slate-500 font-semibold">
            <strong className="text-slate-800">{reviewed}</strong> of {total} reviewed
          </span>

          {readiness.unresolvedTruthCount > 0 && (
            <button
              type="button"
              onClick={() => handlePillFilter("important")}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition-colors cursor-pointer"
              title="Resolve Truth Lock items to raise your readiness score"
            >
              <AlertTriangle className="w-3 h-3" />
              {readiness.unresolvedTruthCount} Truth Check
              {readiness.unresolvedTruthCount > 1 ? "s" : ""}
            </button>
          )}
        </div>

        {/* View Mode Toggle (Focus vs List) */}
        {onToggleViewMode && (
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 text-xs font-bold text-slate-600 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => onToggleViewMode("single")}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg transition-all ${
                viewMode === "single"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "hover:text-slate-900"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Focus Mode
            </button>
            <button
              type="button"
              onClick={() => onToggleViewMode("all")}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg transition-all ${
                viewMode === "all"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "hover:text-slate-900"
              }`}
            >
              <List className="w-3.5 h-3.5" />
              All Questions ({total})
            </button>
          </div>
        )}
      </div>

      {/* Authoritative Readiness Progress Bar */}
      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
        <div
          className="h-full bg-gradient-to-r from-blue-600 to-emerald-500 transition-all duration-300 rounded-full"
          style={{ width: `${scorePercent}%` }}
        />
      </div>

      {/* Interactive Question Stepper & Clickable Risk Radar Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        {total > 0 && onSelectQuestion && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-400 mr-1 uppercase tracking-wider">
              Jump to:
            </span>
            {Array.from({ length: total }).map((_, idx) => {
              const isCurrent = idx === currentIndex && viewMode === "single";
              const isReviewed = reviewedIndices.includes(idx);
              const isImportant = importantIndices.includes(idx);

              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    onSelectQuestion(idx);
                    if (viewMode !== "single" && onToggleViewMode) {
                      onToggleViewMode("single");
                    }
                  }}
                  className={`relative w-7 h-7 rounded-xl text-xs font-bold transition-all flex items-center justify-center ${
                    isCurrent
                      ? "bg-blue-600 text-white shadow-md shadow-blue-600/20 scale-105"
                      : isReviewed
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
                        : isImportant
                          ? "bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                  title={`Question ${idx + 1}${isReviewed ? " (Reviewed)" : isImportant ? " (High Priority)" : ""}`}
                >
                  {isReviewed && !isCurrent ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    idx + 1
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Interactive Risk Radar Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
          {activeFilter !== "all" && onFilterGroup && (
            <button
              type="button"
              onClick={() => onFilterGroup("all")}
              className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
            >
              All ({total})
            </button>
          )}

          <button
            type="button"
            onClick={() => handlePillFilter("strong")}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border transition-all cursor-pointer ${
              activeFilter === "strong"
                ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                : "bg-emerald-50 text-emerald-800 border-emerald-200/80 hover:bg-emerald-100"
            }`}
            title="Filter Strong Area questions"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                activeFilter === "strong" ? "bg-white" : "bg-emerald-500"
              }`}
            />
            {strongCount} Strong
          </button>

          <button
            type="button"
            onClick={() => handlePillFilter("prepare")}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border transition-all cursor-pointer ${
              activeFilter === "prepare"
                ? "bg-amber-600 text-white border-amber-600 shadow-xs"
                : "bg-amber-50 text-amber-900 border-amber-200/80 hover:bg-amber-100"
            }`}
            title="Filter Prepare Carefully questions"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                activeFilter === "prepare" ? "bg-white" : "bg-amber-500"
              }`}
            />
            {prepareCount} Prepare
          </button>

          <button
            type="button"
            onClick={() => handlePillFilter("important")}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border transition-all cursor-pointer ${
              activeFilter === "important"
                ? "bg-rose-600 text-white border-rose-600 shadow-xs"
                : "bg-rose-50 text-rose-900 border-rose-200/80 hover:bg-rose-100"
            }`}
            title="Filter High Priority / Important questions"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                activeFilter === "important" ? "bg-white" : "bg-rose-500"
              }`}
            />
            {importantCount} Priority
          </button>
        </div>
      </div>

      {/* Top-3 Focus Queue ("Prepare First") powered by Risk Radar */}
      {topThree.length > 0 && onSelectQuestionById && (
        <div className="pt-3 border-t border-slate-100 space-y-2.5">
          <button
            type="button"
            onClick={() => setShowFocusQueue((prev) => !prev)}
            className="w-full flex items-center justify-between text-left group cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
                <Target className="w-3.5 h-3.5" />
              </div>
              <span className="text-xs font-black uppercase tracking-wider text-slate-800">
                Prepare First — Top {topThree.length} Priority Queue
              </span>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-400 group-hover:text-slate-700">
              {showFocusQueue ? "Hide" : "Show"}
              {showFocusQueue ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </span>
          </button>

          {showFocusQueue && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {topThree.map((item, idx) => {
                const isImportant = item.riskGroup === "important";
                const isPrepare = item.riskGroup === "prepare";
                return (
                  <button
                    key={item.questionId}
                    type="button"
                    onClick={() => onSelectQuestionById(item.questionId)}
                    className={`text-left p-3 rounded-2xl border transition-all group flex flex-col justify-between gap-2 cursor-pointer ${
                      isImportant
                        ? "bg-rose-50/50 border-rose-200/80 hover:border-rose-300 hover:bg-rose-50"
                        : isPrepare
                          ? "bg-amber-50/50 border-amber-200/80 hover:border-amber-300 hover:bg-amber-50"
                          : "bg-emerald-50/40 border-emerald-200/80 hover:border-emerald-300 hover:bg-emerald-50"
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider ${
                            isImportant
                              ? "text-rose-700"
                              : isPrepare
                                ? "text-amber-800"
                                : "text-emerald-700"
                          }`}
                        >
                          {isImportant ? (
                            <AlertCircle className="w-3 h-3" />
                          ) : (
                            <AlertTriangle className="w-3 h-3" />
                          )}
                          #{idx + 1} {isImportant ? "Priority" : isPrepare ? "Prepare" : "Strong"}
                        </span>
                        {item.isReviewed && (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        )}
                      </div>
                      <p className="text-xs font-bold text-slate-900 line-clamp-2 leading-snug group-hover:text-blue-700 transition-colors">
                        {item.questionText}
                      </p>
                      {item.riskReason && (
                        <p className="text-[11px] text-slate-600 line-clamp-2 leading-snug">
                          {item.riskReason}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-1 text-[10px] font-bold text-slate-500">
                      <span className="capitalize">
                        Evidence: {(item.evidenceStrength || "moderate").replace(/_/g, " ")}
                      </span>
                      <span className="inline-flex items-center gap-0.5 text-blue-600 group-hover:translate-x-0.5 transition-transform">
                        Open
                        <ArrowRight className="w-3 h-3" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
