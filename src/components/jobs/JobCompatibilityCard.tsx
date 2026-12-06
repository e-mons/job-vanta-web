"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import {
  Sparkles,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  FileText,
  Lightbulb,
  Target,
  Bot,
  ArrowRight,
  Check,
  ShieldCheck,
  PlusCircle,
  Loader2,
} from "lucide-react";
import {
  Job,
  JobCompatibilityAnalysis,
  CompatibilityVerdict,
  useJobStore,
} from "@/store/useJobStore";
import { UserResume } from "@/store/useResumeStore";

interface JobCompatibilityCardProps {
  job: Job;
  resumes: UserResume[];
  selectedResume: UserResume | null;
  onSelectResume: (resume: UserResume) => void;
  onTailorResume: () => void;
  onDiscussWithCoach: (analysis: JobCompatibilityAnalysis | null) => void;
  onCreateResume: () => void;
}

function getScorePalette(score: number) {
  if (score >= 82) {
    return {
      ring: "#10b981",
      barClass: "bg-emerald-500",
      textClass: "text-emerald-600",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    };
  }
  if (score >= 68) {
    return {
      ring: "#3b82f6",
      barClass: "bg-blue-600",
      textClass: "text-blue-600",
      badgeClass: "bg-blue-50 text-blue-700 border-blue-200",
    };
  }
  if (score >= 50) {
    return {
      ring: "#f59e0b",
      barClass: "bg-amber-500",
      textClass: "text-amber-600",
      badgeClass: "bg-amber-50 text-amber-700 border-amber-200",
    };
  }
  return {
    ring: "#f43f5e",
    barClass: "bg-rose-500",
    textClass: "text-rose-600",
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
  };
}

function ScoreRing({ score, size = 112 }: { score: number; size?: number }) {
  const strokeWidth = 9;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const strokeDashoffset = circumference - (clamped / 100) * circumference;
  const palette = getScorePalette(clamped);

  return (
    <div
      className="relative flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke="#e2e8f0"
          strokeWidth={strokeWidth}
          fill="none"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={palette.ring}
          strokeWidth={strokeWidth}
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          fill="none"
          className="transition-all duration-700 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-black tracking-tight text-slate-900">
          {clamped}%
        </span>
        <span className="text-[9px] font-black tracking-widest text-slate-400 uppercase -mt-0.5">
          FIT
        </span>
      </div>
    </div>
  );
}

function SubScoreBar({ label, score }: { label: string; score: number }) {
  const palette = getScorePalette(score);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-bold text-slate-600">{label}</span>
        <span className={`font-black ${palette.textClass}`}>{score}%</span>
      </div>
      <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${palette.barClass}`}
          style={{ width: `${Math.max(4, score)}%` }}
        />
      </div>
    </div>
  );
}

export default function JobCompatibilityCard({
  job,
  resumes,
  selectedResume,
  onSelectResume,
  onTailorResume,
  onDiscussWithCoach,
  onCreateResume,
}: JobCompatibilityCardProps) {
  const { compatibilityCache, setCompatibilityResult, updateJobMatchScore } = useJobStore();

  const activeResume = selectedResume || resumes.find((r) => r.is_primary) || resumes[0] || null;
  const resumeVersion = activeResume?.updated_at || "v0";

  const cacheKey = useMemo(() => {
    const jobIdentifier =
      job.applyLink || job.job_url || job.id || `${job.title}_${job.company}`;
    return `${jobIdentifier}::${activeResume?.id || "default"}::${resumeVersion}`;
  }, [job.applyLink, job.job_url, job.id, job.title, job.company, activeResume?.id, resumeVersion]);

  const cachedEntry = compatibilityCache[cacheKey];

  const [analysis, setAnalysis] = useState<JobCompatibilityAnalysis | null>(
    cachedEntry?.analysis || null
  );
  const [isCached, setIsCached] = useState<boolean>(cachedEntry?.cached || false);
  const [analysisSource, setAnalysisSource] = useState<"gemini" | "fallback">(
    cachedEntry?.source || "gemini"
  );
  const [aiPaused, setAiPaused] = useState<boolean>(Boolean(cachedEntry?.aiPaused));
  const [analyzedAt, setAnalyzedAt] = useState<string | null>(cachedEntry?.analyzedAt || null);
  const [needsResume, setNeedsResume] = useState<boolean>(resumes.length === 0);
  const [loading, setLoading] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState<boolean>(true);

  const abortRef = useRef<AbortController | null>(null);

  const runAnalysis = useCallback(
    async (forceRefresh = false) => {
      if (resumes.length === 0) {
        setNeedsResume(true);
        setAnalysis(null);
        setLoading(false);
        return;
      }

      const activeResumeId = activeResume?.id;
      if (!activeResumeId) return;

      const localKey = `${
        job.applyLink || job.job_url || job.id || `${job.title}_${job.company}`
      }::${activeResumeId}::${activeResume?.updated_at || "v0"}`;
      const existing = useJobStore.getState().compatibilityCache[localKey];

      if (!forceRefresh && existing?.analysis) {
        setAnalysis(existing.analysis);
        setIsCached(existing.cached);
        setAnalysisSource(existing.source || "gemini");
        setAiPaused(Boolean(existing.aiPaused));
        setAnalyzedAt(existing.analyzedAt || null);
        setNeedsResume(false);
        setError(null);
        updateJobMatchScore(job.id, existing.analysis.overallScore, existing.analysis.verdict);
        return;
      }

      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;

      setNeedsResume(false);
      setError(null);
      if (forceRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      const timeoutId = setTimeout(() => controller.abort(), 40000);

      try {
        const res = await fetch("/api/jobs/compatibility", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            job: {
              id: job.id,
              title: job.title,
              company: job.company,
              location: job.location,
              salary: job.salary,
              type: job.type,
              job_type: job.job_type,
              experience_level: job.experience_level,
              description: job.description,
              responsibilities: job.responsibilities,
              qualifications: job.qualifications,
              skills: job.skills,
              tags: job.tags,
              applyLink: job.applyLink,
              job_url: job.job_url,
              source_url: job.source_url,
              isRemote: job.isRemote,
            },
            resumeId: activeResumeId,
            forceRefresh,
          }),
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || "Could not calculate AI compatibility score.");
        }

        if (data.needsResume) {
          setNeedsResume(true);
          setAnalysis(null);
          return;
        }

        if (data.analysis) {
          const resolvedSource: "gemini" | "fallback" =
            data.source === "fallback" ? "fallback" : "gemini";
          const resolvedAnalyzedAt = data.analyzedAt || new Date().toISOString();
          setAnalysis(data.analysis);
          setIsCached(Boolean(data.cached));
          setAnalysisSource(resolvedSource);
          setAiPaused(Boolean(data.aiPaused));
          setAnalyzedAt(resolvedAnalyzedAt);
          setCompatibilityResult(localKey, {
            jobKey: data.jobKey || localKey,
            resumeId: data.resumeId || activeResumeId,
            resumeTitle: data.resumeTitle || activeResume?.title || "Primary Resume",
            cached: Boolean(data.cached),
            source: resolvedSource,
            aiPaused: Boolean(data.aiPaused),
            analyzedAt: resolvedAnalyzedAt,
            expiresAt: data.expiresAt,
            analysis: data.analysis,
          });
          updateJobMatchScore(
            job.id,
            data.analysis.overallScore,
            data.analysis.verdict as CompatibilityVerdict
          );
        }
      } catch (err: any) {
        if (err?.name === "AbortError") return;
        setError(err?.message || "Failed to analyze compatibility. Please try again.");
      } finally {
        clearTimeout(timeoutId);
        setLoading(false);
        setRefreshing(false);
      }
    },
    [job, resumes, activeResume, setCompatibilityResult, updateJobMatchScore]
  );

  useEffect(() => {
    if (resumes.length === 0) {
      setNeedsResume(true);
      setAnalysis(null);
      return;
    }
    runAnalysis(false);
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, [activeResume?.id, activeResume?.updated_at, resumes.length, job.id]);

  // 1. Empty state when user has no resumes
  if (needsResume) {
    return (
      <section className="bg-white rounded-3xl border border-indigo-100 shadow-sm p-6 sm:p-8 space-y-5">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-[10px] font-black uppercase tracking-wider">
          <Sparkles className="w-3.5 h-3.5" />
          AI Compatibility Score
        </div>

        <div className="flex flex-col items-center text-center py-4 space-y-3 max-w-lg mx-auto">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <FileText className="w-7 h-7" />
          </div>
          <h3 className="text-lg font-black text-slate-900">
            Create a Resume to Unlock Your Fit Score
          </h3>
          <p className="text-sm text-slate-500 font-medium leading-relaxed">
            JobVanta compares your skills, experience level, and ATS keywords directly against{" "}
            {job.company}&apos;s requirements so you know your exact odds before applying.
          </p>
          <button
            type="button"
            onClick={onCreateResume}
            className="mt-2 inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-xs shadow-lg shadow-indigo-600/20 transition-all cursor-pointer"
          >
            <PlusCircle className="w-4 h-4" />
            Create Resume to Unlock Score
          </button>
        </div>
      </section>
    );
  }

  // 2. Loading skeleton
  if (loading && !analysis) {
    return (
      <section className="bg-white rounded-3xl border border-indigo-100 shadow-sm p-6 sm:p-8 space-y-5">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-[10px] font-black uppercase tracking-wider">
          <Sparkles className="w-3.5 h-3.5" />
          AI Compatibility Score
        </div>
        <div className="flex flex-col items-center text-center py-6 space-y-3">
          <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />
          <p className="text-sm font-black text-slate-900">
            Analyzing Your Fit for {job.company}...
          </p>
          <p className="text-xs text-slate-500 font-medium">
            Evaluating skills, seniority alignment, and ATS keyword readiness against{" "}
            {selectedResume?.title || "your primary resume"}
          </p>
          <div className="w-full max-w-md space-y-2.5 pt-2">
            <div className="h-2.5 bg-slate-100 rounded-full animate-pulse w-11/12 mx-auto" />
            <div className="h-2.5 bg-slate-100 rounded-full animate-pulse w-4/5 mx-auto" />
            <div className="h-2.5 bg-slate-100 rounded-full animate-pulse w-3/4 mx-auto" />
          </div>
        </div>
      </section>
    );
  }

  // 3. Error state
  if (error && !analysis) {
    return (
      <section className="bg-white rounded-3xl border border-rose-200 shadow-sm p-6 sm:p-8 space-y-4">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-[10px] font-black uppercase tracking-wider">
          <Sparkles className="w-3.5 h-3.5" />
          AI Compatibility Score
        </div>
        <div className="flex flex-col items-center text-center py-4 space-y-2.5">
          <AlertCircle className="w-7 h-7 text-rose-500" />
          <h3 className="text-base font-black text-slate-900">
            Couldn&apos;t Score This Role Yet
          </h3>
          <p className="text-xs text-slate-500 font-medium max-w-md">{error}</p>
          <button
            type="button"
            onClick={() => runAnalysis(true)}
            className="mt-2 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black transition-all cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry Analysis
          </button>
        </div>
      </section>
    );
  }

  if (!analysis) return null;

  const palette = getScorePalette(analysis.overallScore);
  const freshnessLabel = useMemo(() => {
    if (!analyzedAt) return null;
    const mins = Math.max(0, Math.floor((Date.now() - new Date(analyzedAt).getTime()) / 60000));
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    return hrs < 24 ? `${hrs}h ago` : `${Math.floor(hrs / 24)}d ago`;
  }, [analyzedAt]);

  return (
    <section className="bg-white rounded-3xl border border-indigo-100 shadow-sm p-6 sm:p-8 space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-[10px] font-black uppercase tracking-wider">
            <Sparkles className="w-3.5 h-3.5" />
            AI Compatibility Score
          </div>
          {analysisSource === "fallback" ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-bold">
              <AlertCircle className="w-3 h-3" />
              {aiPaused ? "Local Baseline (AI Paused)" : "Fast Local Match"}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-500 text-[10px] font-bold">
              <ShieldCheck className="w-3 h-3 text-emerald-600" />
              {isCached ? "Deep AI • Saved" : "Deep AI"}
              {freshnessLabel ? ` • ${freshnessLabel}` : ""}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {resumes.length > 0 && (
            <div className="relative flex items-center">
              <FileText className="w-3.5 h-3.5 text-indigo-600 absolute left-3 pointer-events-none" />
              <select
                value={activeResume?.id || ""}
                onChange={(e) => {
                  const found = resumes.find((r) => r.id === e.target.value);
                  if (found) onSelectResume(found);
                }}
                aria-label="Select resume for compatibility analysis"
                className="pl-8 pr-8 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-800 appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500/30 max-w-[220px] truncate"
              >
                {resumes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title || "Untitled Resume"}
                    {r.is_primary ? " (Primary)" : ""}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 pointer-events-none" />
            </div>
          )}

          <button
            type="button"
            onClick={() => runAnalysis(true)}
            disabled={refreshing || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-black transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? "animate-spin" : ""}`} />
            <span>{refreshing || loading ? "Scoring..." : "Re-analyze"}</span>
          </button>
        </div>
      </div>

      {/* Inline resume-switch / refresh banner so stale score is never mistaken for the new resume */}
      {(loading || refreshing) && (
        <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-indigo-50/80 border border-indigo-200/80 text-indigo-700 text-xs font-bold">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>
            Scoring compatibility against{" "}
            <strong className="font-black">{activeResume?.title || "selected resume"}</strong>...
          </span>
        </div>
      )}

      {/* Main Score Overview (2-column on desktop) */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
        <div className="md:col-span-6 flex items-center gap-5">
          <ScoreRing score={analysis.overallScore} size={110} />
          <div className="space-y-2 min-w-0">
            <span
              className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-black border ${palette.badgeClass}`}
            >
              {analysis.verdict}
            </span>
            <p className="text-sm text-slate-600 font-medium leading-relaxed">
              {analysis.summary}
            </p>
          </div>
        </div>

        <div className="md:col-span-6 p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-3">
          <SubScoreBar label="Skills Match" score={analysis.subScores.skillsMatch} />
          <SubScoreBar label="Experience Fit" score={analysis.subScores.experienceMatch} />
          <SubScoreBar label="Role Alignment" score={analysis.subScores.roleAlignment} />
          <SubScoreBar
            label="ATS Keyword Readiness"
            score={analysis.subScores.atsKeywordReadiness}
          />
        </div>
      </div>

      {/* Toggle Detailed Breakdown */}
      <button
        type="button"
        onClick={() => setShowDetails((prev) => !prev)}
        className="w-full py-2 border-t border-slate-100 flex items-center justify-center gap-1.5 text-xs font-black text-indigo-600 hover:text-indigo-700 transition-colors cursor-pointer"
      >
        <span>
          {showDetails ? "Hide Detailed Skill & Gap Breakdown" : "Show Detailed Skill & Gap Breakdown"}
        </span>
        <ChevronDown
          className={`w-4 h-4 transition-transform ${showDetails ? "rotate-180" : ""}`}
        />
      </button>

      {showDetails && (
        <div className="space-y-5">
          {/* Matched & Missing Skills */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {analysis.matchedSkills.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Matched Skills ({analysis.matchedSkills.length})</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {analysis.matchedSkills.map((skill, idx) => (
                    <span
                      key={`${skill}-${idx}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold"
                    >
                      <Check className="w-3 h-3 text-emerald-600" />
                      {skill}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {analysis.missingSkills.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                  <AlertCircle className="w-4 h-4 text-amber-600" />
                  <span>Missing or Unlisted Keywords ({analysis.missingSkills.length})</span>
                </div>
                <p className="text-[11px] text-slate-400 font-medium">
                  Only add skills you genuinely have experience with when tailoring your resume.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {analysis.missingSkills.map((skill, idx) => (
                    <span
                      key={`${skill}-${idx}`}
                      className="inline-flex items-center px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Strengths & Gap Recommendations */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {analysis.strengths.length > 0 && (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                  <Target className="w-4 h-4 text-blue-600" />
                  <span>Where You Stand Out</span>
                </div>
                <ul className="space-y-2">
                  {analysis.strengths.map((item, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2 text-xs text-slate-600 font-medium leading-relaxed"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-600 mt-1.5 shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {analysis.gapRecommendations.length > 0 && (
              <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200/80 space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-black text-amber-900">
                  <Lightbulb className="w-4 h-4 text-amber-600" />
                  <span>How to Close the Gap</span>
                </div>
                <ul className="space-y-2">
                  {analysis.gapRecommendations.map((rec, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2 text-xs text-amber-900/90 font-medium leading-relaxed"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-600 mt-1.5 shrink-0" />
                      <span>{rec}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Action CTAs */}
      <div className="flex flex-col sm:flex-row gap-3 pt-1">
        <button
          type="button"
          onClick={onTailorResume}
          className="flex-1 py-3.5 px-5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-xs shadow-lg shadow-indigo-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          <span>Tailor Resume to Close Gaps</span>
          <ArrowRight className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => onDiscussWithCoach(analysis)}
          className="flex-1 py-3.5 px-5 rounded-2xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 font-black text-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
        >
          <Bot className="w-4 h-4" />
          <span>Discuss Fit with AI Coach</span>
        </button>
      </div>
    </section>
  );
}
