"use client";

import { useState, useMemo } from "react";
import { 
  Heart, 
  ExternalLink, 
  MapPin, 
  Building2, 
  Clock, 
  Zap, 
  Lock, 
  ArrowRight, 
  Loader2, 
  DollarSign,
  Briefcase,
  Award,
  Globe,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  RefreshCw
} from "lucide-react";
import { Job, useJobStore } from "@/store/useJobStore";
import { useResumeStore } from "@/store/useResumeStore";
import { useSubscriptionStore } from "@/store/useSubscription";
import { useAgentTrackerStore } from "@/store/useAgentTrackerStore";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import UpgradeModal from "@/components/shared/UpgradeModal";
import CompanyLogo from "./CompanyLogo";
import { mapToCanonicalStatus, getApplicationStatusMeta } from "@/services/automation/types";

// Time ago helper
function timeAgo(date?: string): string {
  if (!date) return "Recently";
  const seconds = Math.floor((Date.now() - new Date(date).getTime()) / 1000);
  if (isNaN(seconds) || seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
  return `${Math.floor(seconds / 604800)}w ago`;
}

// Platform badge config
const PLATFORM_CONFIG: Record<string, { label: string; bg: string; text: string; border: string }> = {
  greenhouse: {
    label: "Greenhouse",
    bg: "bg-emerald-50 text-emerald-700 border-emerald-200",
    text: "text-emerald-700",
    border: "border-emerald-200",
  },
  lever: {
    label: "Lever",
    bg: "bg-indigo-50 text-indigo-700 border-indigo-200",
    text: "text-indigo-700",
    border: "border-indigo-200",
  },
  workable: {
    label: "Workable",
    bg: "bg-teal-50 text-teal-700 border-teal-200",
    text: "text-teal-700",
    border: "border-teal-200",
  },
  wellfound: {
    label: "Wellfound",
    bg: "bg-orange-50 text-orange-700 border-orange-200",
    text: "text-orange-700",
    border: "border-orange-200",
  },
};

interface JobCardProps {
  job: Job;
  index: number;
  onApply?: () => void;
  onApplyNow?: () => void;
  isLocked?: boolean;
  onUpgradeClick?: () => void;
  matchSkills?: string[];
  applicationStatus?: string;
  onResolveMissing?: () => void;
}

export default function JobCard({
  job,
  index,
  onApply,
  onApplyNow,
  isLocked,
  onUpgradeClick,
  matchSkills,
  applicationStatus,
  onResolveMissing,
}: JobCardProps) {
  const { saveJob, unsaveJob, savedJobs, savedJobIds } = useJobStore();
  const { isPremium } = useSubscriptionStore();
  const globalResumeSkills = useResumeStore((s) => s.data.skills);
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [isTogglingSave, setIsTogglingSave] = useState(false);

  const isSaved = job.saved_status || savedJobIds.has(job.id);
  const router = useRouter();

  // Application status: normalized through single canonical status model
  const currentAppStatus = applicationStatus || job.applied_status || "not_applied";
  const canonicalStatus = mapToCanonicalStatus(currentAppStatus);
  const statusMeta = getApplicationStatusMeta(canonicalStatus);

  // Match score determination (from DB or fallback computed)
  const matchPercentage = useMemo(() => {
    if (job.match_score && job.match_score > 0) return job.match_score;
    if (job.matchScore && job.matchScore > 0) return job.matchScore;

    const skillsToMatch = matchSkills || globalResumeSkills || [];
    const jobTags = job.tags || job.skills || [];
    if (!jobTags.length || !skillsToMatch.length) return 82;

    const resumeSet = new Set(skillsToMatch.map((s) => s.toLowerCase().trim()));
    const matches = jobTags.filter((s) => resumeSet.has(s.toLowerCase().trim()));
    const ratio = matches.length / Math.max(jobTags.length, 1);
    return Math.min(98, Math.max(70, Math.round(70 + ratio * 28)));
  }, [job.match_score, job.matchScore, job.tags, job.skills, globalResumeSkills, matchSkills]);

  const platformKey = (job.platform?.toLowerCase() || "greenhouse") as keyof typeof PLATFORM_CONFIG;
  const platform = PLATFORM_CONFIG[platformKey] || PLATFORM_CONFIG.greenhouse;

  const handleToggleSave = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isTogglingSave) return;
    setIsTogglingSave(true);
    try {
      if (isSaved) {
        const savedEntry = savedJobs.find((sj) => sj.metadata?.id === job.id || sj.job_url === job.applyLink);
        if (savedEntry) {
          await unsaveJob(savedEntry.id);
        } else {
          await unsaveJob(job.id);
        }
      } else {
        await saveJob(job);
      }
    } catch (err) {
      console.error("Failed to toggle save state:", err);
    } finally {
      setIsTogglingSave(false);
    }
  };

  const handleApplyClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (canonicalStatus === "needs_info" && onResolveMissing) {
      onResolveMissing();
      return;
    }

    if (canonicalStatus === "queued" || canonicalStatus === "checking" || canonicalStatus === "applying" || canonicalStatus === "action_required") {
      useAgentTrackerStore.getState().restore();
      return;
    }

    if (canonicalStatus === "submitted") {
      router.push("/applications");
      return;
    }

    if (isLocked && onUpgradeClick) {
      onUpgradeClick();
    } else if (onApplyNow) {
      onApplyNow();
    } else if (onApply) {
      onApply();
    } else {
      const url = job.job_url || job.applyLink;
      if (url) window.open(url, "_blank");
    }
  };

  const handleOpenOriginalLink = (e: React.MouseEvent) => {
    e.stopPropagation();
    const url = job.job_url || job.applyLink;
    if (url) {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, delay: Math.min(index * 0.04, 0.3) }}
        onClick={handleApplyClick}
        className="group relative flex flex-col justify-between p-5 sm:p-6 rounded-[28px] bg-white border border-slate-200 hover:border-blue-400 hover:shadow-[0_20px_45px_-12px_rgba(37,99,235,0.14)] transition-all duration-300 cursor-pointer"
      >
        <div className="space-y-4">
          
          {/* Top Row: Company Info + Platform Badge + Bookmark Heart */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <CompanyLogo logoUrl={job.companyLogo || job.company_logo} companyName={job.company} size="md" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider border ${platform.bg}`}>
                    {platform.label}
                  </span>

                  {/* Canonical Live Status Badge */}
                  {canonicalStatus !== "ready_to_apply" && (
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider border ${statusMeta.badgeBg} ${statusMeta.badgeText} ${statusMeta.badgeBorder}`}>
                      {canonicalStatus === "checking" && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                      {canonicalStatus === "needs_info" && <AlertTriangle className="w-2.5 h-2.5 text-amber-600 animate-bounce" />}
                      {canonicalStatus === "queued" && <Sparkles className="w-2.5 h-2.5" />}
                      {canonicalStatus === "applying" && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                      {canonicalStatus === "action_required" && <AlertTriangle className="w-2.5 h-2.5 text-amber-600" />}
                      {canonicalStatus === "submitted" && <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600" />}
                      {canonicalStatus === "failed" && <AlertTriangle className="w-2.5 h-2.5 text-rose-600" />}
                      <span>{statusMeta.label}</span>
                    </span>
                  )}
                </div>

                <div className="text-[11px] text-slate-400 font-bold flex items-center gap-1 mt-1">
                  <Clock className="w-3 h-3" />
                  <span>{timeAgo(job.fetched_at || job.postedAt)}</span>
                </div>
              </div>
            </div>

            {/* Single Bookmark (Heart) Button */}
            <button
              onClick={handleToggleSave}
              disabled={isTogglingSave}
              title={isSaved ? "Remove from saved" : "Save job"}
              aria-label={isSaved ? "Unsave job" : "Save job"}
              className={`p-2.5 rounded-2xl border transition-all duration-200 shrink-0 cursor-pointer ${
                isSaved
                  ? "bg-rose-50 border-rose-200 text-rose-500 shadow-sm"
                  : "bg-slate-50 border-slate-200 text-slate-400 hover:text-rose-500 hover:bg-rose-50 hover:border-rose-200"
              } ${isTogglingSave ? "opacity-60 cursor-not-allowed" : ""}`}
            >
              {isTogglingSave ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Heart className={`w-4 h-4 transition-transform group-hover:scale-110 ${isSaved ? "fill-current text-rose-500" : ""}`} />
              )}
            </button>
          </div>

          {/* Job Title & Company */}
          <div>
            <h3 className="text-base sm:text-lg font-black text-slate-900 group-hover:text-blue-600 transition-colors leading-snug line-clamp-2">
              {job.title}
            </h3>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 font-bold uppercase tracking-wider mt-1">
              <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">{job.company}</span>
            </div>
          </div>

          {/* Meta Details: Location, Salary, Job Type */}
          <div className="flex flex-wrap items-center gap-1.5">
            {job.location && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-50 text-[11px] font-bold text-slate-600 border border-slate-200">
                <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="truncate max-w-[130px]">{job.location}</span>
              </span>
            )}

            {job.salary && (
              <span className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-xl bg-emerald-50 text-[11px] font-black text-emerald-700 border border-emerald-200">
                <DollarSign className="w-3 h-3 text-emerald-500 shrink-0" />
                <span>{job.salary}</span>
              </span>
            )}

            {(job.job_type || job.type) && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-blue-50 text-[11px] font-bold text-blue-700 border border-blue-200">
                <Briefcase className="w-3 h-3 text-blue-500 shrink-0" />
                <span>{job.job_type || job.type}</span>
              </span>
            )}

            {job.experience_level && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-50 text-[11px] font-bold text-amber-700 border border-amber-200">
                <Award className="w-3 h-3 text-amber-500 shrink-0" />
                <span>{job.experience_level}</span>
              </span>
            )}
          </div>

          {/* Fit Score & Mini Progress Bar */}
          <div className="p-3 rounded-2xl bg-slate-50/80 border border-slate-200/70 space-y-1.5">
            <div className="flex items-center justify-between text-xs font-black">
              <div className="flex items-center gap-1.5 text-slate-700">
                <Zap className="w-3.5 h-3.5 text-blue-600 fill-blue-600" />
                <span>Profile Match</span>
              </div>
              <span className={
                matchPercentage >= 85 ? "text-emerald-600" : matchPercentage >= 75 ? "text-blue-600" : "text-amber-600"
              }>
                {matchPercentage}% Match
              </span>
            </div>

            <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  matchPercentage >= 85
                    ? "bg-gradient-to-r from-blue-500 to-emerald-500"
                    : matchPercentage >= 75
                    ? "bg-gradient-to-r from-blue-500 to-indigo-500"
                    : "bg-gradient-to-r from-amber-400 to-orange-500"
                }`}
                style={{ width: `${matchPercentage}%` }}
              />
            </div>
          </div>

        </div>

        {/* 🚀 Bottom Action Area: Single Prominent 1-Tap Auto Apply Button */}
        <div className="pt-4 border-t border-slate-100 mt-4 space-y-2">
          
          <button
            onClick={handleApplyClick}
            className={`w-full py-3 px-4 rounded-2xl font-black text-xs text-white transition-all duration-200 flex items-center justify-center gap-2 shadow-md hover:scale-[1.01] active:scale-[0.99] cursor-pointer ${
              canonicalStatus === "needs_info"
                ? "bg-amber-500 hover:bg-amber-600 shadow-amber-500/30 ring-2 ring-amber-400/50 animate-pulse"
                : canonicalStatus === "queued" || canonicalStatus === "checking" || canonicalStatus === "applying"
                ? "bg-indigo-600 hover:bg-indigo-700 shadow-indigo-600/25"
                : canonicalStatus === "action_required"
                ? "bg-amber-600 hover:bg-amber-700 shadow-amber-600/25"
                : canonicalStatus === "submitted"
                ? "bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/25"
                : canonicalStatus === "failed"
                ? "bg-rose-600 hover:bg-rose-700 shadow-rose-600/25"
                : "bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 shadow-blue-600/30"
            }`}
          >
            {isLocked ? (
              <>
                <Lock className="w-3.5 h-3.5" />
                <span>Unlock Auto-Apply (Pro)</span>
              </>
            ) : canonicalStatus === "needs_info" ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Complete 1 Missing Detail</span>
              </>
            ) : canonicalStatus === "queued" ? (
              <>
                <Sparkles className="w-3.5 h-3.5 animate-pulse" />
                <span>In Queue (Open Live Tracker)</span>
              </>
            ) : canonicalStatus === "checking" ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Checking Requirements (Live)</span>
              </>
            ) : canonicalStatus === "applying" ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Applying with AI (Live Tracker)</span>
              </>
            ) : canonicalStatus === "action_required" ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Action Required (Review)</span>
              </>
            ) : canonicalStatus === "submitted" ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Applied • Practice Interview Now</span>
              </>
            ) : canonicalStatus === "failed" ? (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Application</span>
              </>
            ) : (
              <>
                <Zap className="w-4 h-4 fill-white" />
                <span>1-Tap Auto Apply</span>
              </>
            )}
          </button>

          {/* Discreet Secondary Link to View Original ATS Link */}
          <div className="flex items-center justify-between px-1 text-[11px] font-bold text-slate-400">
            <span className="flex items-center gap-1 text-slate-400">
              <CheckCircle2 className="w-3 h-3 text-emerald-500" />
              Verified Board
            </span>

            <button
              type="button"
              onClick={handleOpenOriginalLink}
              className="hover:text-blue-600 transition-colors flex items-center gap-1 cursor-pointer"
            >
              <span>Original Job Link</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>

        </div>
      </motion.div>

      <UpgradeModal
        isOpen={isUpgradeModalOpen}
        onClose={() => setIsUpgradeModalOpen(false)}
        reason="Unlock instant 1-tap direct applications and priority AI interview prep!"
        returnPath={typeof window !== 'undefined' ? `${window.location.pathname}?openApplyModal=${job.id}` : undefined}
      />
    </>
  );
}
