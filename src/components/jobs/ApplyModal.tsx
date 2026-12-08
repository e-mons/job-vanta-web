"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  X,
  ExternalLink,
  User,
  Loader2,
  CheckCircle2,
  ChevronDown,
  Zap,
  ShieldCheck,
  AlertTriangle,
  Crown,
  Lock,
} from "lucide-react";
import { Job } from "@/store/useJobStore";
import { UserResume, useResumeStore } from "@/store/useResumeStore";
import { useSubscriptionStore } from "@/store/useSubscription";
import UpgradeModal from "@/components/shared/UpgradeModal";
import { toast } from "sonner";
import CompanyLogo from "./CompanyLogo";
import { useAgentTrackerStore } from "@/store/useAgentTrackerStore";
import { getPlatformAutomationCapability } from "@/services/automation/types";
import {
  DEFAULT_SYSTEM_QUOTAS,
  PLAN_PRICING_MONTHLY_USD,
} from "@/config/planCatalog";

interface ApplyModalProps {
  isOpen: boolean;
  onClose: () => void;
  job: Job | null;
  selectedResume: UserResume | null;
  onApplicationStarted?: (applicationId: string, status: string) => void;
  onMissingFieldsDetected?: (applicationId: string, missingFields: any[]) => void;
}

function resolveDefaultResumeId(
  propResume: UserResume | null,
  resumes: UserResume[]
): string {
  if (propResume?.id && resumes.some((r) => r.id === propResume.id)) {
    return propResume.id;
  }
  const primary = resumes.find((r) => r.is_primary);
  return primary?.id || propResume?.id || resumes[0]?.id || "";
}

function resolveSafeApplyUrl(jobObj: any): string {
  if (!jobObj) return "";
  const candidate =
    jobObj.applyLink ||
    jobObj.job_url ||
    jobObj.source_url ||
    jobObj.url ||
    jobObj.metadata?.applyLink ||
    jobObj.metadata?.job_url ||
    jobObj.metadata?.source_url ||
    jobObj.metadata?.url ||
    "";

  const trimmed = typeof candidate === "string" ? candidate.trim() : "";
  if (!trimmed) return "";
  const withScheme =
    trimmed.startsWith("http://") || trimmed.startsWith("https://")
      ? trimmed
      : /^https?:\/\//i.test(trimmed)
        ? trimmed
        : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

export default function ApplyModal({
  isOpen,
  onClose,
  job,
  selectedResume: propSelectedResume,
  onApplicationStarted,
}: ApplyModalProps) {
  const [isApplyingManual, setIsApplyingManual] = useState(false);
  const [isApplyingAutomated, setIsApplyingAutomated] = useState(false);

  const { getPlanTier, usage, fetchUsage } = useSubscriptionStore();
  const { userResumes } = useResumeStore();

  const [selectedResumeId, setSelectedResumeId] = useState<string>(() =>
    resolveDefaultResumeId(propSelectedResume, userResumes)
  );

  // Keep selected resume synced with prop/primary resume and refresh live quotas when modal opens
  useEffect(() => {
    if (!isOpen) return;
    fetchUsage();
    setSelectedResumeId((prev) => {
      if (prev && userResumes.some((r) => r.id === prev)) return prev;
      return resolveDefaultResumeId(propSelectedResume, userResumes);
    });
  }, [isOpen, propSelectedResume, userResumes, fetchUsage]);

  const activeResume =
    userResumes.find((r) => r.id === selectedResumeId) ||
    propSelectedResume ||
    userResumes.find((r) => r.is_primary) ||
    userResumes[0] ||
    null;

  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [upgradeTargetTier, setUpgradeTargetTier] = useState<"pro" | "unlimited">("pro");
  const [upgradeReason, setUpgradeReason] = useState("");
  const [upgradeContext, setUpgradeContext] = useState<
    "apply_required" | "resume_limit" | "ai_apply_limit" | "manual_apply_limit"
  >("apply_required");

  if (!isOpen || !job) return null;

  const targetApplyUrl = resolveSafeApplyUrl(job);
  const capability = getPlatformAutomationCapability(targetApplyUrl);
  const aiKillSwitch = Boolean(usage?.quotas?.aiKillSwitch);

  const planTier = getPlanTier();
  const isFreePlan = planTier === "free";
  const proMax = usage?.quotas?.proDailyApplies ?? DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies;
  const unlimitedMax =
    usage?.quotas?.unlimitedDailyApplies ?? DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies;
  const proManualMax =
    usage?.quotas?.proDailyManualApplies ?? DEFAULT_SYSTEM_QUOTAS.pro_daily_manual_applies;
  const unlimitedManualMax =
    usage?.quotas?.unlimitedDailyManualApplies ??
    DEFAULT_SYSTEM_QUOTAS.unlimited_daily_manual_applies;
  const proMaxResumes = usage?.quotas?.proMaxResumes ?? DEFAULT_SYSTEM_QUOTAS.pro_max_resumes;

  const quotaLimit =
    isFreePlan
      ? 0
      : typeof usage?.limits?.dailyAIApplies === "number"
        ? usage.limits.dailyAIApplies
        : planTier === "pro"
          ? proMax
          : unlimitedMax;
  const usedCount = isFreePlan ? 0 : usage?.usage?.aiAppliesUsedToday ?? 0;
  const remainingCount = isFreePlan
    ? 0
    : typeof usage?.usage?.aiAppliesRemainingToday === "number"
      ? usage.usage.aiAppliesRemainingToday
      : Math.max(0, quotaLimit - usedCount);
  const isOutOfQuota = isFreePlan || remainingCount <= 0;

  const manualLimit = isFreePlan
    ? 0
    : typeof usage?.limits?.dailyManualApplies === "number"
      ? usage.limits.dailyManualApplies
      : planTier === "pro"
        ? proManualMax
        : unlimitedManualMax;
  const manualUsedCount = isFreePlan ? 0 : usage?.usage?.manualAppliesUsedToday ?? 0;
  const manualRemainingCount = isFreePlan
    ? 0
    : typeof usage?.usage?.manualAppliesRemainingToday === "number"
      ? usage.usage.manualAppliesRemainingToday
      : Math.max(0, manualLimit - manualUsedCount);
  const isOutOfManualQuota = isFreePlan || manualRemainingCount <= 0;

  const promptFreeSubscription = () => {
    setUpgradeReason(
      "Free accounts cannot apply for jobs. Select Job Hunter Pro or Career Accelerator to unlock both manual and AI job applications."
    );
    setUpgradeTargetTier("pro");
    setUpgradeContext("apply_required");
    setIsUpgradeModalOpen(true);
  };

  // 1. APPLY MANUALLY FLOW (Paid Plans Only, Daily Quota Enforced)
  const handleManualApply = async () => {
    if (isFreePlan) {
      promptFreeSubscription();
      return;
    }

    if (isOutOfManualQuota) {
      if (planTier === "pro") {
        setUpgradeReason(
          `You've reached your daily limit of ${proManualMax} manual applications on Job Hunter Pro. Upgrade to Career Accelerator ($${PLAN_PRICING_MONTHLY_USD.unlimited}/mo) for unlimited manual applications!`
        );
        setUpgradeTargetTier("unlimited");
        setUpgradeContext("manual_apply_limit");
        setIsUpgradeModalOpen(true);
        return;
      }
      toast.error(
        `You've reached today's fair-use ceiling of ${unlimitedManualMax} manual applications. Quota resets at 00:00 UTC.`
      );
      return;
    }

    if (!targetApplyUrl) {
      toast.error("No valid official application link found for this job.");
      return;
    }

    setIsApplyingManual(true);
    try {
      const res = await fetch("/api/jobs/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: job.id,
          resumeId: activeResume?.id || null,
          applicationType: "manual",
          jobMetadata: {
            title: job.title,
            company: job.company,
            location: job.location,
            type: job.type || job.job_type,
            salary: job.salary,
            applyLink: targetApplyUrl,
            platform: capability.platform,
          },
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (
          data.code === "SUBSCRIPTION_REQUIRED" ||
          data.code === "DAILY_MANUAL_LIMIT_EXCEEDED"
        ) {
          setUpgradeReason(data.error);
          setUpgradeTargetTier(data.requiredTier || (isFreePlan ? "pro" : "unlimited"));
          setUpgradeContext(
            data.code === "SUBSCRIPTION_REQUIRED" ? "apply_required" : "manual_apply_limit"
          );
          setIsUpgradeModalOpen(true);
          return;
        }
        throw new Error(data.error || "Unable to start manual application.");
      }

      const newWindow = window.open(targetApplyUrl, "_blank", "noopener,noreferrer");
      if (!newWindow || newWindow.closed || typeof newWindow.closed === "undefined") {
        try {
          const fallbackAnchor = document.createElement("a");
          fallbackAnchor.href = targetApplyUrl;
          fallbackAnchor.target = "_blank";
          fallbackAnchor.rel = "noopener noreferrer";
          document.body.appendChild(fallbackAnchor);
          fallbackAnchor.click();
          document.body.removeChild(fallbackAnchor);
        } catch (e) {
          console.warn("Fallback anchor click failed:", e);
        }
      }

      fetchUsage();
      toast.success(`Application tracked for ${job.company}!`);
      if (onApplicationStarted) onApplicationStarted(data.applicationId, "submitted");
      onClose();
    } catch (err: any) {
      toast.error(err?.message || "Could not start manual application.");
    } finally {
      setIsApplyingManual(false);
    }
  };

  // 2. APPLY AUTOMATICALLY FLOW (1-Tap Auto Apply — Paid Plans Only)
  const handleAutomatedApply = async () => {
    if (isFreePlan) {
      promptFreeSubscription();
      return;
    }

    if (!targetApplyUrl) {
      toast.error("No valid official application link found for this job.");
      return;
    }

    if (!capability.canAutoApply) {
      toast.info(capability.reason);
      return;
    }

    if (aiKillSwitch) {
      toast.error("AI Auto-Apply is temporarily paused for maintenance. You can still apply manually.");
      return;
    }

    if (!activeResume) {
      toast.error("Please create a resume before starting Auto Apply.");
      return;
    }

    if (planTier === "pro" && userResumes.length > proMaxResumes) {
      setUpgradeReason(
        `Pro plan allows ${proMaxResumes} resumes. Upgrade to Career Accelerator ($${PLAN_PRICING_MONTHLY_USD.unlimited}/mo) for unlimited resumes.`
      );
      setUpgradeTargetTier("unlimited");
      setUpgradeContext("resume_limit");
      setIsUpgradeModalOpen(true);
      return;
    }

    if (isOutOfQuota) {
      if (planTier === "pro") {
        setUpgradeReason(
          `You've reached your daily limit of ${proMax} AI applications on Pro. Upgrade to Career Accelerator ($${PLAN_PRICING_MONTHLY_USD.unlimited}/mo) for ${unlimitedMax} AI applications per day!`
        );
        setUpgradeTargetTier("unlimited");
        setUpgradeContext("ai_apply_limit");
        setIsUpgradeModalOpen(true);
        return;
      }
      toast.error(
        `You've reached your daily fair-use limit of ${unlimitedMax} AI applications. Your quota resets at 00:00 UTC.`
      );
      return;
    }

    setIsApplyingAutomated(true);
    try {
      const res = await fetch("/api/jobs/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: job.id,
          resumeId: activeResume.id,
          applicationType: "automated",
          jobMetadata: {
            title: job.title,
            company: job.company,
            location: job.location,
            type: job.type || job.job_type,
            salary: job.salary,
            applyLink: targetApplyUrl,
            platform: capability.platform,
          },
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (
          data.code === "SUBSCRIPTION_REQUIRED" ||
          data.code === "DAILY_LIMIT_EXCEEDED" ||
          data.code === "RESUME_LIMIT_EXCEEDED"
        ) {
          setUpgradeReason(data.error);
          setUpgradeTargetTier(data.requiredTier || "pro");
          setUpgradeContext(
            data.code === "SUBSCRIPTION_REQUIRED"
              ? "apply_required"
              : data.code === "RESUME_LIMIT_EXCEEDED"
                ? "resume_limit"
                : "ai_apply_limit"
          );
          setIsUpgradeModalOpen(true);
          return;
        }
        throw new Error(data.error || "Failed to start automated application");
      }

      useAgentTrackerStore.getState().startTracking({
        applicationId: data.applicationId,
        job,
        resume: activeResume,
      });

      fetchUsage();
      toast.success("1-Tap Auto Apply started! Inspecting live employer form requirements.");
      if (onApplicationStarted) onApplicationStarted(data.applicationId, data.status || "checking");
      onClose();
    } catch (err: any) {
      toast.error(err.message || "Failed to start Auto Apply");
    } finally {
      setIsApplyingAutomated(false);
    }
  };

  return (
    <>
      <div
        onClick={onClose}
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm cursor-pointer"
      >
        <motion.div
          onClick={(e) => e.stopPropagation()}
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden cursor-default"
        >
          {/* Header */}
          <div className="p-5 sm:p-6 pb-4 flex items-start justify-between gap-4 border-b border-slate-100">
            <div className="flex items-center gap-3.5 min-w-0">
              <CompanyLogo
                logoUrl={job.companyLogo || job.company_logo}
                companyName={job.company}
                size="md"
              />
              <div className="min-w-0">
                <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-100">
                  {capability.platform !== "generic"
                    ? `${capability.platform.toUpperCase()} Listing`
                    : "Verified Listing"}
                </span>
                <h3 className="text-base sm:text-lg font-black text-slate-900 leading-tight mt-1 line-clamp-1">
                  {job.title}
                </h3>
                <p className="text-xs text-slate-500 font-bold mt-0.5">{job.company}</p>
              </div>
            </div>

            <button
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 transition-colors cursor-pointer shrink-0"
              aria-label="Close apply modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Modal Body */}
          <div className="p-5 sm:p-6 space-y-4">
            {/* Active Resume Selector */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-500 uppercase tracking-wider text-[10px]">
                  Applying with Resume:
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                  <ShieldCheck className="w-3 h-3 text-emerald-600" />
                  Truth Lock Active
                </span>
              </div>

              {userResumes.length > 1 ? (
                <div className="relative">
                  <select
                    value={activeResume?.id || ""}
                    onChange={(e) => setSelectedResumeId(e.target.value)}
                    className="w-full px-3.5 py-2.5 pr-8 text-xs font-black rounded-xl bg-white border border-slate-200 text-slate-900 appearance-none focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
                  >
                    {userResumes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.title}
                        {r.is_primary ? " (Primary)" : ""}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              ) : activeResume ? (
                <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-xs font-black text-slate-900 truncate">
                  <User className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span className="truncate">{activeResume.title}</span>
                </div>
              ) : (
                <p className="text-xs text-rose-500 font-bold">No active resume found.</p>
              )}
            </div>

            {/* Honest Platform Capability / Maintenance Banner */}
            {!capability.canAutoApply ? (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
                <div className="flex items-center gap-2 text-xs font-black text-amber-900">
                  <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>{capability.label}</span>
                </div>
                <p className="text-xs text-amber-800 leading-relaxed font-medium">
                  {capability.reason}
                </p>
              </div>
            ) : aiKillSwitch ? (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-black text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>AI Auto-Apply Temporarily Paused</span>
                </div>
                <p className="text-xs text-amber-800 leading-relaxed font-medium">
                  Automated submissions are undergoing brief maintenance. You can still apply directly using Manual Apply &amp; Track below.
                </p>
              </div>
            ) : (
              <div className="space-y-2 py-1">
                <div className="flex items-center gap-2.5 text-xs text-slate-700 font-medium">
                  <div className="w-4 h-4 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-3 h-3" />
                  </div>
                  <span>Inspects the live employer form and attaches your PDF resume</span>
                </div>
                <div className="flex items-center gap-2.5 text-xs text-slate-700 font-medium">
                  <div className="w-4 h-4 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-3 h-3" />
                  </div>
                  <span>Never fabricates legal/screening facts — pauses for your input when needed</span>
                </div>
                <div className="flex items-center gap-2.5 text-xs text-slate-700 font-medium">
                  <div className="w-4 h-4 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-3 h-3" />
                  </div>
                  <span>Only uses quota after verifying an employer confirmation screen</span>
                </div>
              </div>
            )}

            {/* Quota HUD */}
            <div className="space-y-1.5 px-1">
              {isFreePlan ? (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between text-xs font-bold text-amber-900">
                  <span>Subscription required to apply for jobs</span>
                  <span className="font-black text-amber-700">0 / 0 on Starter</span>
                </div>
              ) : (
                <>
                  {capability.canAutoApply && (
                    <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                      <span>Today&apos;s AI Auto-Applies (resets 00:00 UTC):</span>
                      <span className={isOutOfQuota ? "text-amber-600 font-black" : "text-blue-600 font-black"}>
                        {usedCount} of {quotaLimit} used
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                    <span>Today&apos;s Manual Applies:</span>
                    <span className={isOutOfManualQuota ? "text-amber-600 font-black" : "text-emerald-600 font-black"}>
                      {planTier === "unlimited"
                        ? `${manualUsedCount} used (Unlimited)`
                        : `${manualUsedCount} of ${manualLimit} used`}
                    </span>
                  </div>
                </>
              )}
            </div>

            {/* Primary CTA */}
            {!capability.canAutoApply || aiKillSwitch ? (
              <button
                type="button"
                onClick={handleManualApply}
                disabled={isApplyingManual || !targetApplyUrl}
                className={`w-full py-4 px-6 rounded-2xl font-black text-sm shadow-lg transition-all flex items-center justify-center gap-2 disabled:opacity-70 cursor-pointer ${
                  isFreePlan
                    ? "bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white"
                    : "bg-slate-900 hover:bg-slate-800 text-white"
                }`}
              >
                {isApplyingManual ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Opening Employer Site...</span>
                  </>
                ) : isFreePlan ? (
                  <>
                    <Crown className="w-4 h-4" />
                    <span>Choose a Plan to Apply</span>
                  </>
                ) : (
                  <>
                    <ExternalLink className="w-4 h-4" />
                    <span>
                      Manual Apply &amp; Track on {capability.platform.toUpperCase()}
                    </span>
                  </>
                )}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleAutomatedApply}
                  disabled={isApplyingAutomated || isApplyingManual || (!isFreePlan && !activeResume)}
                  className={`w-full py-4 px-6 rounded-2xl font-black text-sm shadow-xl transition-all hover:scale-[1.01] active:scale-[0.99] flex items-center justify-center gap-2 disabled:opacity-70 cursor-pointer ${
                    isOutOfQuota
                      ? "bg-amber-500 hover:bg-amber-600 text-white shadow-amber-500/25"
                      : "bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-blue-600/30"
                  }`}
                >
                  {isApplyingAutomated ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Inspecting Live Employer Form...</span>
                    </>
                  ) : isFreePlan ? (
                    <>
                      <Crown className="w-4 h-4" />
                      <span>Choose a Plan to Auto-Apply</span>
                    </>
                  ) : isOutOfQuota ? (
                    planTier === "unlimited" ? (
                      <span>Daily Fair-Use Limit Reached (Resets 00:00 UTC)</span>
                    ) : (
                      <>
                        <Crown className="w-4 h-4" />
                        <span>Upgrade to Accelerator ({unlimitedMax}/day)</span>
                      </>
                    )
                  ) : (
                    <>
                      <Zap className="w-4 h-4 fill-white" />
                      <span>Submit Application with AI ({remainingCount} left)</span>
                    </>
                  )}
                </button>

                {/* Secondary Manual Option */}
                <div className="text-center pt-1 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={handleManualApply}
                    disabled={isApplyingAutomated || isApplyingManual}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-800 transition-colors cursor-pointer py-1"
                  >
                    <span>
                      {isFreePlan
                        ? "Manual Apply & Track (Subscription Required)"
                        : `Prefer to apply by hand? Open on ${
                            capability.platform !== "generic"
                              ? capability.platform.toUpperCase()
                              : "employer site"
                          }`}
                    </span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              </>
            )}
          </div>
        </motion.div>
      </div>

      <UpgradeModal
        isOpen={isUpgradeModalOpen}
        onClose={() => setIsUpgradeModalOpen(false)}
        targetTier={upgradeTargetTier}
        reason={upgradeReason}
        featureContext={upgradeContext}
        returnPath={
          typeof window !== "undefined"
            ? `${window.location.pathname}?openApplyModal=${job?.id}`
            : undefined
        }
      />
    </>
  );
}
