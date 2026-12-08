"use client";

import { useEffect, useMemo, useState, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Bot,
  Sparkles,
  CheckCircle2,
  Loader2,
  AlertTriangle,
  ExternalLink,
  Minimize2,
  X,
  RotateCcw,
  ArrowRight,
  ShieldCheck,
  FileCheck2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useAgentTrackerStore,
  TrackerDatabaseRow,
} from "@/store/useAgentTrackerStore";
import { useSubscriptionStore } from "@/store/useSubscription";
import UpgradeModal from "@/components/shared/UpgradeModal";
import { createClient } from "@/utils/supabase/client";
import CompanyLogo from "./CompanyLogo";
import { toast } from "sonner";
import { getApplicationStatusMeta } from "@/services/automation/types";
import {
  buildSubmissionReceiptBadges,
  isTransientTrackingStatus,
} from "@/services/automation/trackerHelpers";

const PHASES = [
  { id: 0, key: "checking", title: "Checking", desc: "Inspecting live form" },
  { id: 1, key: "needs_info", title: "Review", desc: "Verifying candidate facts" },
  { id: 2, key: "queued", title: "Queued", desc: "Waiting for cloud browser" },
  { id: 3, key: "applying", title: "Applying", desc: "Filling & uploading PDF" },
  { id: 4, key: "submitted", title: "Verified", desc: "Submission confirmed" },
];

export default function LiveAgentTrackerModal() {
  const router = useRouter();
  const {
    activeApplicationId,
    activeJob,
    activeResume,
    status,
    currentStepIndex,
    logs,
    missingFields,
    isModalOpen,
    error,
    confirmationText,
    submissionReceipt,
    updateStatus,
    syncFromDatabaseRow,
    hydrateActiveApplication,
    closeModal,
    minimize,
  } = useAgentTrackerStore();

  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [isSubmittingMissing, setIsSubmittingMissing] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [isManualTracking, setIsManualTracking] = useState(false);
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [upgradeReason, setUpgradeReason] = useState("");
  const { getPlanTier, fetchUsage } = useSubscriptionStore();
  const planTier = getPlanTier();
  const logContainerRef = useRef<HTMLDivElement>(null);
  const supabase = useMemo(() => createClient(), []);

  // Rehydrate any recent active/paused automated application on first mount
  useEffect(() => {
    hydrateActiveApplication();
  }, [hydrateActiveApplication]);

  // Populate missing field inputs
  useEffect(() => {
    if (missingFields.length > 0) {
      const initial: Record<string, string> = {};
      missingFields.forEach((f) => {
        initial[f.fieldKey] = f.value || "";
      });
      setFormValues(initial);
    }
  }, [missingFields]);

  // Auto-scroll activity log container to bottom
  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs]);

  // Immediate fetch + Real-time synchronization for active application
  useEffect(() => {
    if (!activeApplicationId) return;

    let channel: any = null;
    let isMounted = true;

    const fetchLatestRow = async () => {
      try {
        const { data, error: fetchErr } = await supabase
          .from("job_applications")
          .select(
            "id, status, missing_fields, error_message, confirmation_text, submission_receipt, execution_logs"
          )
          .eq("id", activeApplicationId)
          .maybeSingle();

        if (!fetchErr && data && isMounted) {
          syncFromDatabaseRow(data as TrackerDatabaseRow);
        }
      } catch (e) {
        console.warn("[LiveAgentTracker] Initial sync warning:", e);
      }
    };

    const setupSubscription = async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user || !isMounted) return;

        await fetchLatestRow();

        const channelName = `live-tracker-${activeApplicationId}-${Math.random().toString(36).substring(2, 9)}`;
        const newChannel = supabase.channel(channelName);

        newChannel
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: "job_applications",
              filter: `id=eq.${activeApplicationId}`,
            },
            (payload: any) => {
              if (!isMounted) return;
              const updated = payload.new as TrackerDatabaseRow;
              if (updated) {
                syncFromDatabaseRow(updated);
              }
            }
          )
          .subscribe();

        channel = newChannel;
      } catch (e) {
        console.warn("[LiveAgentTracker] Realtime setup error:", e);
      }
    };

    setupSubscription();

    return () => {
      isMounted = false;
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [activeApplicationId, supabase, syncFromDatabaseRow]);

  // Polling fallback ONLY while actively executing transient phases
  useEffect(() => {
    if (!activeApplicationId || !isTransientTrackingStatus(status)) return;

    const interval = setInterval(async () => {
      try {
        const { data, error: fetchErr } = await supabase
          .from("job_applications")
          .select(
            "id, status, missing_fields, error_message, confirmation_text, submission_receipt, execution_logs"
          )
          .eq("id", activeApplicationId)
          .maybeSingle();

        if (!fetchErr && data) {
          syncFromDatabaseRow(data as TrackerDatabaseRow);
        }
      } catch (e) {
        console.warn("[LiveAgentTracker] Polling warning:", e);
      }
    }, 2500);

    return () => {
      clearInterval(interval);
    };
  }, [activeApplicationId, status, supabase, syncFromDatabaseRow]);

  if (!isModalOpen || !activeJob) return null;

  const targetApplyUrl = activeJob.applyLink || activeJob.job_url || "";

  const handleResolveMissingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeApplicationId) return;

    for (const field of missingFields) {
      if (field.required && !formValues[field.fieldKey]?.trim()) {
        toast.error(`Please provide an answer for "${field.label}"`);
        return;
      }
    }

    setIsSubmittingMissing(true);
    try {
      const res = await fetch("/api/jobs/apply/missing-fields", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: activeApplicationId,
          missingFieldValues: formValues,
          updateResume: true,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to submit missing fields");

      updateStatus("queued", { missingFields: [], error: null });
      toast.success("Details saved! JobVanta is continuing your application.");
    } catch (err: any) {
      toast.error(err.message || "Failed to update details");
    } finally {
      setIsSubmittingMissing(false);
    }
  };

  const handleRetry = async () => {
    if (!activeApplicationId || isRetrying) return;
    if (planTier === "free") {
      setUpgradeReason("An active paid subscription is required to run automated applications.");
      setIsUpgradeModalOpen(true);
      return;
    }
    if (!targetApplyUrl) {
      toast.error("No application link available to retry.");
      return;
    }

    setIsRetrying(true);
    updateStatus("checking", { error: null });
    try {
      const res = await fetch("/api/jobs/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: activeJob.id,
          resumeId: activeResume?.id || null,
          applicationType: "automated",
          jobMetadata: {
            title: activeJob.title,
            company: activeJob.company,
            location: activeJob.location,
            applyLink: targetApplyUrl,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === "SUBSCRIPTION_REQUIRED" || data.code === "DAILY_LIMIT_EXCEEDED") {
          updateStatus("failed", { error: data.error });
          setUpgradeReason(data.error);
          setIsUpgradeModalOpen(true);
          return;
        }
        const errMsg = data.error || "Failed to restart automated application.";
        updateStatus("failed", { error: errMsg });
        toast.error(errMsg);
        return;
      }
      toast.success("Application restarted! Re-inspecting live employer form.");
    } catch (err: any) {
      const errMsg = err?.message || "Failed to retry application.";
      updateStatus("failed", { error: errMsg });
      toast.error(errMsg);
    } finally {
      setIsRetrying(false);
    }
  };

  const handleManualTrackAndOpen = async () => {
    if (!targetApplyUrl || isManualTracking) return;
    if (planTier === "free") {
      setUpgradeReason("Free accounts cannot apply for jobs. Choose a subscription plan to continue.");
      setIsUpgradeModalOpen(true);
      return;
    }

    setIsManualTracking(true);
    try {
      const res = await fetch("/api/jobs/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: activeJob.id,
          resumeId: activeResume?.id || null,
          applicationType: "manual",
          jobMetadata: {
            title: activeJob.title,
            company: activeJob.company,
            location: activeJob.location,
            applyLink: targetApplyUrl,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === "SUBSCRIPTION_REQUIRED" || data.code === "DAILY_MANUAL_LIMIT_EXCEEDED") {
          setUpgradeReason(data.error);
          setIsUpgradeModalOpen(true);
          return;
        }
        toast.error(data.error || "Could not start manual application.");
        return;
      }

      window.open(targetApplyUrl, "_blank", "noopener,noreferrer");
      fetchUsage();
      updateStatus("submitted", {
        error: null,
        confirmationText: "Tracked manual application on employer site.",
      });
      toast.success(`Opened ${activeJob.company} & tracked application!`);
    } catch {
      toast.error(`Could not record manual application for ${activeJob.company}.`);
    } finally {
      setIsManualTracking(false);
    }
  };

  const statusMeta = getApplicationStatusMeta(status);
  const isCompleted = status === "submitted";
  const isFailed = status === "failed";
  const isNeedsInfo = status === "needs_info";
  const isActionRequired = status === "action_required";
  const isActiveRun = isTransientTrackingStatus(status);
  const receiptInfo = buildSubmissionReceiptBadges(submissionReceipt, confirmationText);

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-md">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          className="relative w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]"
        >
          {/* Header */}
          <div className="p-5 pb-4 border-b border-slate-100 flex items-center justify-between gap-4 bg-gradient-to-r from-blue-50/40 via-white to-indigo-50/30">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-blue-600 flex items-center justify-center text-white shadow-md shadow-blue-600/25">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-black text-slate-900 leading-tight">
                    Auto Apply Status
                  </h3>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${statusMeta.badgeBg} ${statusMeta.badgeText} border ${statusMeta.badgeBorder}`}
                  >
                    {statusMeta.label}
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-medium mt-0.5">
                  {statusMeta.description}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                onClick={minimize}
                title="Minimize to floating dock"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <Minimize2 className="w-4 h-4" />
              </button>
              <button
                onClick={closeModal}
                title="Close"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="p-5 overflow-y-auto space-y-5 flex-1 custom-scrollbar">
            {/* Job Summary Bar */}
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <CompanyLogo
                  logoUrl={activeJob.companyLogo || activeJob.company_logo}
                  companyName={activeJob.company}
                  size="md"
                />
                <div className="min-w-0">
                  <h4 className="text-xs sm:text-sm font-black text-slate-900 truncate">
                    {activeJob.title}
                  </h4>
                  <div className="text-xs text-slate-500 font-semibold truncate">
                    {activeJob.company} • {activeJob.location || "Remote"}
                  </div>
                </div>
              </div>
            </div>

            {/* Stepper Progress Bar */}
            <div className="grid grid-cols-5 gap-1.5 pt-1">
              {PHASES.map((phase, idx) => {
                const isPassed = currentStepIndex > idx || isCompleted;
                const isCurrent = currentStepIndex === idx && !isCompleted && !isFailed;

                return (
                  <div key={phase.id} className="space-y-1.5 text-center">
                    <div
                      className={`h-1.5 rounded-full transition-all duration-300 ${
                        isPassed
                          ? "bg-emerald-500"
                          : isCurrent
                            ? isActionRequired || isNeedsInfo
                              ? "bg-amber-500"
                              : "bg-blue-600 animate-pulse"
                            : "bg-slate-200"
                      }`}
                    />
                    <span
                      className={`block text-[10px] font-bold truncate ${
                        isCurrent
                          ? isActionRequired || isNeedsInfo
                            ? "text-amber-700 font-black"
                            : "text-blue-600 font-black"
                          : isPassed
                            ? "text-slate-800"
                            : "text-slate-400"
                      }`}
                    >
                      {phase.title}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* 1. Missing Information Dialog (Full Field-Type Parity) */}
            {isNeedsInfo && missingFields.length > 0 && (
              <div className="p-4 sm:p-5 rounded-2xl bg-amber-50 border border-amber-300/90 space-y-3 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>We need {missingFields.length} detail{missingFields.length === 1 ? "" : "s"} before applying</span>
                  </div>
                  <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                    Truth Lock
                  </span>
                </div>

                <form onSubmit={handleResolveMissingSubmit} className="space-y-3 pt-1">
                  {missingFields.map((field) => {
                    const currentVal = formValues[field.fieldKey] || "";

                    return (
                      <div
                        key={field.fieldKey}
                        className="p-3 rounded-xl bg-white border border-amber-200/80 space-y-1.5"
                      >
                        <label className="text-xs font-bold text-slate-800 flex items-start justify-between gap-2">
                          <span>{field.label}</span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[9px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                              {field.reusable ? "Saved to Memory" : "This Job Only"}
                            </span>
                            {field.required && (
                              <span className="text-[9px] text-rose-600 font-black uppercase">
                                Required
                              </span>
                            )}
                          </div>
                        </label>
                        {field.description && (
                          <p className="text-[11px] text-slate-500">{field.description}</p>
                        )}

                        {field.type === "yes_no" ? (
                          <div className="flex items-center gap-2 pt-0.5">
                            {["Yes", "No"].map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() =>
                                  setFormValues((prev) => ({ ...prev, [field.fieldKey]: opt }))
                                }
                                className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                                  currentVal.toLowerCase() === opt.toLowerCase()
                                    ? "bg-blue-600 text-white border-blue-600"
                                    : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                                }`}
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        ) : field.type === "choice" ||
                          field.type === "select" ||
                          (field.options && field.options.length > 0) ? (
                          <select
                            value={currentVal}
                            onChange={(e) =>
                              setFormValues((prev) => ({
                                ...prev,
                                [field.fieldKey]: e.target.value,
                              }))
                            }
                            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white font-medium"
                          >
                            <option value="">Select option...</option>
                            {(field.options || []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : field.type === "textarea" ? (
                          <textarea
                            rows={3}
                            value={currentVal}
                            onChange={(e) =>
                              setFormValues((prev) => ({
                                ...prev,
                                [field.fieldKey]: e.target.value,
                              }))
                            }
                            placeholder={`Enter ${field.label.toLowerCase()}...`}
                            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                          />
                        ) : (
                          <input
                            type={
                              field.type === "number"
                                ? "number"
                                : field.type === "date"
                                  ? "date"
                                  : field.type === "email"
                                    ? "email"
                                    : field.type === "tel"
                                      ? "tel"
                                      : "text"
                            }
                            value={currentVal}
                            onChange={(e) =>
                              setFormValues((prev) => ({
                                ...prev,
                                [field.fieldKey]: e.target.value,
                              }))
                            }
                            placeholder={`Enter ${field.label.toLowerCase()}...`}
                            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                          />
                        )}
                      </div>
                    );
                  })}

                  <button
                    type="submit"
                    disabled={isSubmittingMissing}
                    className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold text-xs shadow-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {isSubmittingMissing ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Saving &amp; Continuing...</span>
                      </>
                    ) : (
                      <>
                        <span>Save &amp; Continue Application</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </form>
              </div>
            )}

            {/* 2. Action Required Banner */}
            {isActionRequired && (
              <div className="p-4 rounded-2xl bg-orange-50 border border-orange-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-orange-900 font-bold text-xs">
                    <AlertTriangle className="w-4 h-4 text-orange-600 shrink-0" />
                    <span>Action Required on Employer Page</span>
                  </div>
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    No Quota Used
                  </span>
                </div>
                <p className="text-xs text-orange-800 leading-relaxed font-medium">
                  {error ||
                    "The employer application form requires completing a CAPTCHA, login, or final confirmation."}
                </p>
                <div className="pt-1 flex flex-wrap items-center gap-2">
                  {targetApplyUrl && (
                    <button
                      type="button"
                      onClick={handleManualTrackAndOpen}
                      disabled={isManualTracking}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {isManualTracking ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ExternalLink className="w-3.5 h-3.5" />
                      )}
                      <span>Open &amp; Track as Manual</span>
                    </button>
                  )}
                  {targetApplyUrl && (
                    <a
                      href={targetApplyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-orange-300 text-orange-900 text-xs font-bold rounded-xl hover:bg-orange-100/50 transition-colors"
                    >
                      <span>Open Page Only</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            )}

            {/* 3. Verified Submitted Banner */}
            {isCompleted && (
              <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-3">
                <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <h4 className="text-sm font-black text-slate-900">
                    Application Verified &amp; Submitted!
                  </h4>
                  <p className="text-xs text-slate-600 font-medium mt-0.5">
                    {receiptInfo.confirmationNote ||
                      "Your application has been confirmed and logged. Prepare for the interview with tailored questions:"}
                  </p>
                </div>

                {receiptInfo.badges.length > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
                    {receiptInfo.badges.map((b) => (
                      <span
                        key={b.key}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-emerald-200 text-[10px] font-bold text-emerald-800"
                      >
                        {b.key === "resume" ? (
                          <FileCheck2 className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <ShieldCheck className="w-3 h-3 text-emerald-600" />
                        )}
                        {b.label}
                      </span>
                    ))}
                  </div>
                )}

                {activeApplicationId && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        closeModal();
                        router.push(`/applications/${activeApplicationId}/prepare`);
                      }}
                      className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-md shadow-blue-600/20 transition-all cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Prepare Me (Interview Q&amp;A)</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 4. Failed Banner */}
            {isFailed && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-rose-900 font-bold text-xs">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>We couldn&apos;t complete this application automatically</span>
                  </div>
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    No Quota Used
                  </span>
                </div>
                <p className="text-xs text-rose-800 leading-relaxed font-medium">
                  {error || "An unexpected error occurred during submission."}
                </p>
                <div className="pt-1 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRetry}
                    disabled={isRetrying}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {isRetrying ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5" />
                    )}
                    <span>Retry Auto Apply</span>
                  </button>
                  {targetApplyUrl && (
                    <button
                      type="button"
                      onClick={handleManualTrackAndOpen}
                      disabled={isManualTracking}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-rose-300 text-rose-800 text-xs font-bold rounded-xl hover:bg-rose-100/50 transition-colors cursor-pointer"
                    >
                      <span>Open &amp; Track as Manual</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Activity Feed */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                  Live Activity Log
                </span>
                {isActiveRun && (
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-black text-blue-600">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    ACTIVE
                  </span>
                )}
              </div>
              <div
                ref={logContainerRef}
                className="max-h-32 overflow-y-auto rounded-xl bg-slate-50 border border-slate-200/80 p-3 font-mono text-[11px] space-y-1.5 text-slate-700 custom-scrollbar"
              >
                {logs.map((log) => (
                  <div key={log.id} className="flex items-start gap-2">
                    <span className="text-slate-400 shrink-0">{log.timestamp}</span>
                    <span
                      className={
                        log.type === "error"
                          ? "text-rose-600 font-bold"
                          : log.type === "warning"
                            ? "text-amber-700 font-bold"
                            : log.type === "success"
                              ? "text-emerald-700 font-bold"
                              : "text-slate-700"
                      }
                    >
                      {log.message}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      </div>
      <UpgradeModal
        isOpen={isUpgradeModalOpen}
        onClose={() => setIsUpgradeModalOpen(false)}
        targetTier={planTier === "free" ? "pro" : "unlimited"}
        featureContext={planTier === "free" ? "apply_required" : "ai_apply_limit"}
        reason={upgradeReason}
      />
    </AnimatePresence>
  );
}
