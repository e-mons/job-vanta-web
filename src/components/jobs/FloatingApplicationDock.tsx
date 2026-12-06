"use client";

import { motion, AnimatePresence } from "framer-motion";
import {
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Maximize2,
  X,
} from "lucide-react";
import { useAgentTrackerStore } from "@/store/useAgentTrackerStore";
import { isTransientTrackingStatus } from "@/services/automation/trackerHelpers";

export default function FloatingApplicationDock() {
  const {
    activeJob,
    status,
    missingFields,
    isModalOpen,
    restore,
    reset,
  } = useAgentTrackerStore();

  const isVisible = activeJob && !isModalOpen && status !== "idle";
  if (!isVisible) return null;

  const isCompleted = status === "submitted";
  const isNeedsInfo = status === "needs_info" || status === "action_required";
  const isFailed = status === "failed";
  const isRunning = isTransientTrackingStatus(status);
  const canDismiss = !isRunning;

  const getStatusLabel = () => {
    switch (status) {
      case "checking":
        return "Inspecting Employer Form...";
      case "needs_info":
        return missingFields.length > 0
          ? `${missingFields.length} Detail${missingFields.length === 1 ? "" : "s"} Needed!`
          : "Information Needed!";
      case "queued":
        return "Queued for Execution...";
      case "applying":
        return "Submitting Application...";
      case "action_required":
        return "Action Required";
      case "submitted":
        return "Verified & Submitted!";
      case "failed":
        return "Submission Paused";
      default:
        return "Processing...";
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 30, scale: 0.9 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20, scale: 0.9 }}
        className="fixed bottom-24 lg:bottom-6 right-4 sm:right-6 z-40 max-w-md w-auto"
      >
        <div
          onClick={restore}
          className={`group flex items-center gap-3.5 p-3 pl-3.5 pr-3 rounded-full shadow-2xl border transition-all cursor-pointer select-none backdrop-blur-xl ${
            isCompleted
              ? "bg-emerald-950/92 border-emerald-500/40 text-white shadow-emerald-500/20 hover:scale-[1.02]"
              : isNeedsInfo
                ? "bg-amber-950/92 border-amber-500/50 text-white shadow-amber-500/20 hover:scale-[1.02]"
                : isFailed
                  ? "bg-rose-950/92 border-rose-500/40 text-white shadow-rose-500/20 hover:scale-[1.02]"
                  : "bg-slate-900/92 border-slate-700/80 text-white shadow-blue-500/10 hover:border-blue-500/60 hover:scale-[1.02]"
          }`}
        >
          {/* Status Icon with calm ring pulse on attention states */}
          <div className="relative shrink-0">
            {isNeedsInfo && (
              <span className="absolute -inset-1 rounded-full bg-amber-400/35 animate-ping pointer-events-none" />
            )}
            <div
              className={`relative w-9 h-9 rounded-full flex items-center justify-center shadow-md ${
                isCompleted
                  ? "bg-emerald-500 text-white"
                  : isNeedsInfo
                    ? "bg-amber-500 text-white"
                    : isFailed
                      ? "bg-rose-500 text-white"
                      : "bg-blue-600 text-white"
              }`}
            >
              {isCompleted ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : isNeedsInfo ? (
                <AlertTriangle className="w-5 h-5" />
              ) : isFailed ? (
                <X className="w-5 h-5" />
              ) : (
                <Loader2 className="w-5 h-5 animate-spin" />
              )}
            </div>
          </div>

          {/* Details */}
          <div className="min-w-0 pr-1">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-black truncate max-w-[140px] sm:max-w-[180px]">
                {activeJob.company}
              </span>
              <span className="text-[10px] text-slate-400 font-medium truncate max-w-[120px]">
                • {activeJob.title}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-bold">
              <span
                className={
                  isCompleted
                    ? "text-emerald-400"
                    : isNeedsInfo
                      ? "text-amber-300"
                      : isFailed
                        ? "text-rose-400"
                        : "text-blue-400"
                }
              >
                {getStatusLabel()}
              </span>
              <span className="text-[10px] text-slate-400 group-hover:text-white transition-colors">
                (Click to view)
              </span>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-1 pl-1 border-l border-white/10 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                restore();
              }}
              title="Expand tracker"
              aria-label="Expand tracker"
              className="p-1.5 rounded-full hover:bg-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            {canDismiss && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  reset();
                }}
                title="Dismiss floating dock"
                aria-label="Dismiss floating dock"
                className="p-1.5 rounded-full hover:bg-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
