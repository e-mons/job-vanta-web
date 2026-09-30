"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { 
  X, 
  Sparkles, 
  ExternalLink, 
  User, 
  Loader2,
  CheckCircle2,
  ChevronDown,
  Zap,
  ShieldCheck,
  Building2,
  MapPin,
  Briefcase
} from "lucide-react";
import { Job } from "@/store/useJobStore";
import { UserResume, useResumeStore } from "@/store/useResumeStore";
import { useSubscriptionStore } from "@/store/useSubscription";
import UpgradeModal from "@/components/shared/UpgradeModal";
import { toast } from "sonner";
import CompanyLogo from "./CompanyLogo";
import { useAgentTrackerStore } from "@/store/useAgentTrackerStore";

interface ApplyModalProps {
  isOpen: boolean;
  onClose: () => void;
  job: Job | null;
  selectedResume: UserResume | null;
  onApplicationStarted?: (applicationId: string, status: string) => void;
  onMissingFieldsDetected?: (applicationId: string, missingFields: any[]) => void;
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
  
  const { getPlanTier, usage } = useSubscriptionStore();
  const { userResumes } = useResumeStore();

  // Internal resume selection if candidate has multiple
  const [selectedResumeId, setSelectedResumeId] = useState<string>(
    propSelectedResume?.id || (userResumes[0]?.id ?? "")
  );

  const activeResume = userResumes.find((r) => r.id === selectedResumeId) || propSelectedResume || userResumes[0] || null;

  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [upgradeTargetTier, setUpgradeTargetTier] = useState<'pro' | 'unlimited'>('pro');
  const [upgradeReason, setUpgradeReason] = useState("");
  const [upgradeContext, setUpgradeContext] = useState<'resume_limit' | 'ai_apply_limit'>('ai_apply_limit');

  if (!isOpen || !job) return null;

  const resolveApplyUrl = (jobObj: any): string => {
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
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      return trimmed;
    }
    return `https://${trimmed}`;
  };

  const targetApplyUrl = resolveApplyUrl(job);
  const planTier = getPlanTier();
  const dailyLimit = planTier === 'free' ? 3 : planTier === 'pro' ? 15 : 50;
  const usedToday = usage?.usage?.aiAppliesUsedToday ?? 0;

  // 1. APPLY MANUALLY FLOW
  const handleManualApply = async () => {
    if (!targetApplyUrl) {
      toast.error("No official application link found for this job.");
      return;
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
            platform: job.platform || "generic",
          },
        }),
      });

      const data = await res.json();
      if (res.ok) {
        toast.success(`Application recorded for ${job.company}!`);
        if (onApplicationStarted) onApplicationStarted(data.applicationId, "submitted");
      }
    } catch (err) {
      console.warn("Could not log application record:", err);
      toast.success(`Opened application page for ${job.company}!`);
    } finally {
      setIsApplyingManual(false);
      onClose();
    }
  };

  // 2. APPLY AUTOMATICALLY FLOW (1-Tap Auto Apply)
  const handleAutomatedApply = async () => {
    if (!activeResume) {
      toast.error("Please create a resume before starting Auto Apply.");
      return;
    }

    const tier = getPlanTier();

    // Check resume limit
    if (tier === 'free' && userResumes.length > 1) {
      setUpgradeReason("Free plan allows only 1 resume. Upgrade to Pro Plan to continue applying with AI.");
      setUpgradeTargetTier('pro');
      setUpgradeContext('resume_limit');
      setIsUpgradeModalOpen(true);
      return;
    }

    // Check daily AI applies limit
    if (tier === 'free' && usedToday >= 3) {
      setUpgradeReason("You have completed your 3 free trial applications! Upgrade to Job Hunter Pro ($19/mo) for 15 applications every day + role-specific interview coaching.");
      setUpgradeTargetTier('pro');
      setUpgradeContext('ai_apply_limit');
      setIsUpgradeModalOpen(true);
      return;
    }
    if (tier === 'pro' && usedToday >= 15) {
      setUpgradeReason("You've reached your daily limit of 15 applications on the Pro plan. Upgrade to Career Accelerator ($49/mo) for 50 applications per day!");
      setUpgradeTargetTier('unlimited');
      setUpgradeContext('ai_apply_limit');
      setIsUpgradeModalOpen(true);
      return;
    }
    if (tier === 'unlimited' && usedToday >= 50) {
      toast.error("You've reached your daily fair-use limit of 50 AI applications. Your quota will reset tonight at midnight!");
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
            platform: job.platform || "generic",
          },
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (data.code === 'DAILY_LIMIT_EXCEEDED' || data.code === 'RESUME_LIMIT_EXCEEDED') {
          setUpgradeReason(data.error);
          setUpgradeTargetTier(data.requiredTier || 'pro');
          setUpgradeContext(data.code === 'RESUME_LIMIT_EXCEEDED' ? 'resume_limit' : 'ai_apply_limit');
          setIsUpgradeModalOpen(true);
          return;
        }
        throw new Error(data.error || "Failed to start automated application");
      }

      // Start live tracker console with checking state
      useAgentTrackerStore.getState().startTracking({
        applicationId: data.applicationId,
        job,
        resume: activeResume,
      });

      toast.success("1-Tap Auto Apply started! Jobvanta is checking application requirements.");
      if (onApplicationStarted) onApplicationStarted(data.applicationId, "checking");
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
              <CompanyLogo logoUrl={job.companyLogo || job.company_logo} companyName={job.company} size="md" />
              <div className="min-w-0">
                <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-100">
                  {job.platform ? `${job.platform.toUpperCase()} Listing` : "Verified Listing"}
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
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Modal Body */}
          <div className="p-5 sm:p-6 space-y-5">
            
            {/* Active Resume Card (Clean & Focused) */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-500 uppercase tracking-wider text-[10px]">
                  Applying with Resume:
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                  Verified Profile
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

            {/* AI Auto-Apply Value Highlights */}
            <div className="space-y-2 py-1">
              <div className="flex items-center gap-2.5 text-xs text-slate-700 font-medium">
                <div className="w-4 h-4 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-3 h-3" />
                </div>
                <span>Fills verified application fields directly from your profile</span>
              </div>
              <div className="flex items-center gap-2.5 text-xs text-slate-700 font-medium">
                <div className="w-4 h-4 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-3 h-3" />
                </div>
                <span>Detects any custom questions and alerts you only if needed</span>
              </div>
              <div className="flex items-center gap-2.5 text-xs text-slate-700 font-medium">
                <div className="w-4 h-4 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-3 h-3" />
                </div>
                <span>Live tracking console shows every step in real-time</span>
              </div>
            </div>

            {/* Daily Usage Quota */}
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 px-1">
              <span>Today&apos;s AI Applications:</span>
              <span className="text-blue-600 font-black">
                {usedToday} of {dailyLimit} used
              </span>
            </div>

            {/* 🚀 PRIMARY ACTION: 1-Tap Submit Button */}
            <button
              type="button"
              onClick={handleAutomatedApply}
              disabled={isApplyingAutomated || isApplyingManual || !activeResume}
              className="w-full py-4 px-6 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-sm shadow-xl shadow-blue-600/30 transition-all hover:scale-[1.01] active:scale-[0.99] flex items-center justify-center gap-2 disabled:opacity-70 cursor-pointer"
            >
              {isApplyingAutomated ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Launching AI Auto-Apply...</span>
                </>
              ) : (
                <>
                  <Zap className="w-4 h-4 fill-white" />
                  <span>Submit Application with AI</span>
                </>
              )}
            </button>

            {/* Secondary Manual Option (Discreet Link) */}
            <div className="text-center pt-1 border-t border-slate-100">
              <button
                type="button"
                onClick={handleManualApply}
                disabled={isApplyingAutomated || isApplyingManual}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-slate-700 transition-colors cursor-pointer py-1"
              >
                <span>Prefer to apply by hand? Open on {job.platform ? job.platform.toUpperCase() : "employer site"}</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>

          </div>
        </motion.div>
      </div>

      <UpgradeModal
        isOpen={isUpgradeModalOpen}
        onClose={() => setIsUpgradeModalOpen(false)}
        targetTier={upgradeTargetTier}
        reason={upgradeReason}
        featureContext={upgradeContext}
        returnPath={typeof window !== 'undefined' ? `${window.location.pathname}?openApplyModal=${job?.id}` : undefined}
      />
    </>
  );
}
