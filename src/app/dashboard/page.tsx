"use client";

import { useEffect, useState, useMemo } from "react";
import { motion } from "framer-motion";
import {
  FileText,
  Search,
  TrendingUp,
  CheckCircle2,
  Circle,
  Clock,
  ArrowUpRight,
  Plus,
  Briefcase,
  Building2,
  Mail,
  Sparkles,
  Crown,
  Zap,
  Shield,
  CalendarClock,
  X,
  ChevronRight,
} from "lucide-react";
import Link from "next/link";
import CompanyLogo from "@/components/jobs/CompanyLogo";
import { createClient } from "@/utils/supabase/client";
import { useJobStore } from "@/store/useJobStore";
import { useResumeStore } from "@/store/useResumeStore";
import { useSubscriptionStore } from "@/store/useSubscription";
import { useAgentTrackerStore } from "@/store/useAgentTrackerStore";
import HTMLPreview from "@/components/builder/Preview/HTMLPreview";
import DashboardLayout from "@/components/layouts/DashboardLayout";
import { getPlanDisplayName } from "@/config/planCatalog";
import {
  computeOnboardingProgress,
  formatUpcomingInterviewCountdown,
  getTimeOfDayGreeting,
} from "@/utils/onboardingProgress";

const ONBOARDING_DISMISS_KEY = "jobvanta_web_onboarding_dismissed_v1";

interface RecentApplicationRow {
  id: string;
  status: string;
  crm_stage?: string | null;
  next_interview_at?: string | null;
  created_at: string;
  job_url?: string | null;
  metadata?: {
    title?: string;
    company?: string;
    companyLogo?: string;
    location?: string;
  } | null;
}

export default function DashboardPage() {
  const [userName, setUserName] = useState<string>("");
  const [coverLetterCount, setCoverLetterCount] = useState(0);
  const [applicationsCount, setApplicationsCount] = useState(0);
  const [recentApplications, setRecentApplications] = useState<RecentApplicationRow[]>([]);
  const [upcomingInterviews, setUpcomingInterviews] = useState<RecentApplicationRow[]>([]);
  const [hasApplicationProfile, setHasApplicationProfile] = useState(false);
  const [hasAlertPreferences, setHasAlertPreferences] = useState(false);
  const [hasCoachOrPrep, setHasCoachOrPrep] = useState(false);
  const [onboardingDismissed, setOnboardingDismissed] = useState(true);
  const [signalsLoaded, setSignalsLoaded] = useState(false);

  const { savedJobs, fetchSavedJobs } = useJobStore();
  const { usage, fetchSubscription, getPlanTier } = useSubscriptionStore();
  const userResumes = useResumeStore((s) => s.userResumes);
  const fetchUserResumes = useResumeStore((s) => s.fetchUserResumes);
  const activeJob = useAgentTrackerStore((s) => s.activeJob);
  const restore = useAgentTrackerStore((s) => s.restore);

  useEffect(() => {
    try {
      setOnboardingDismissed(localStorage.getItem(ONBOARDING_DISMISS_KEY) === "1");
    } catch {
      setOnboardingDismissed(false);
    }
  }, []);

  useEffect(() => {
    const fetchDashboardData = async () => {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;

      const nowIso = new Date().toISOString();

      const [
        profileRes,
        clRes,
        appsCountRes,
        recentAppsRes,
        interviewsRes,
        appDetailsRes,
        alertPrefsRes,
        coachCountRes,
        qaCountRes,
      ] = await Promise.all([
        supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle(),
        supabase.from("cover_letters").select("id", { count: "exact", head: true }).eq("user_id", user.id),
        supabase.from("job_applications").select("id", { count: "exact", head: true }).eq("user_id", user.id),
        supabase
          .from("job_applications")
          .select("id, status, crm_stage, next_interview_at, created_at, job_url, metadata")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false })
          .limit(5),
        supabase
          .from("job_applications")
          .select("id, status, crm_stage, next_interview_at, created_at, metadata")
          .eq("user_id", user.id)
          .not("next_interview_at", "is", null)
          .gte("next_interview_at", nowIso)
          .order("next_interview_at", { ascending: true })
          .limit(3),
        supabase.from("user_application_details").select("user_id").eq("user_id", user.id).maybeSingle(),
        supabase.from("job_alert_preferences").select("user_id").eq("user_id", user.id).maybeSingle(),
        supabase.from("career_coach_sessions").select("id", { count: "exact", head: true }).eq("user_id", user.id),
        supabase.from("application_qa_workspaces").select("id", { count: "exact", head: true }).eq("user_id", user.id),
      ]);

      const resolvedName =
        profileRes.data?.full_name ||
        user.user_metadata?.full_name ||
        user.email?.split("@")[0] ||
        "there";
      setUserName(resolvedName);
      setCoverLetterCount(clRes.count || 0);
      setApplicationsCount(appsCountRes.count || 0);
      setRecentApplications((recentAppsRes.data || []) as RecentApplicationRow[]);
      setUpcomingInterviews((interviewsRes.data || []) as RecentApplicationRow[]);
      setHasApplicationProfile(Boolean(appDetailsRes.data?.user_id));
      setHasAlertPreferences(Boolean(alertPrefsRes.data?.user_id));
      setHasCoachOrPrep((coachCountRes.count || 0) > 0 || (qaCountRes.count || 0) > 0);
      setSignalsLoaded(true);
    };

    fetchDashboardData();
    fetchSavedJobs();
    fetchUserResumes();
    fetchSubscription();
  }, [fetchSavedJobs, fetchUserResumes, fetchSubscription]);

  const greeting = useMemo(() => getTimeOfDayGreeting(), []);
  const tier = getPlanTier();
  const planName = getPlanDisplayName(tier);

  const onboarding = useMemo(
    () =>
      computeOnboardingProgress({
        resumesCount: userResumes.length,
        hasApplicationProfile,
        savedJobsCount: savedJobs.length,
        applicationsCount,
        hasAlertPreferences,
        hasCoachOrPrep,
      }),
    [
      userResumes.length,
      hasApplicationProfile,
      savedJobs.length,
      applicationsCount,
      hasAlertPreferences,
      hasCoachOrPrep,
    ]
  );

  const dismissOnboarding = () => {
    setOnboardingDismissed(true);
    try {
      localStorage.setItem(ONBOARDING_DISMISS_KEY, "1");
    } catch {
      // ignore storage failure
    }
  };

  // Live Quota numbers
  const freeDailyApplies = usage?.quotas?.freeDailyApplies ?? 3;
  const resumesLimit = usage?.limits?.resumes ?? (tier === "unlimited" ? "unlimited" : tier === "pro" ? 5 : 1);
  const appliesLimit =
    usage?.limits?.dailyAIApplies ?? (tier === "unlimited" ? 50 : tier === "pro" ? 15 : freeDailyApplies);
  const appliesUsed = usage?.usage?.aiAppliesUsedToday ?? 0;
  const appliesRemaining =
    typeof usage?.usage?.aiAppliesRemainingToday === "number"
      ? usage.usage.aiAppliesRemainingToday
      : Math.max(0, (typeof appliesLimit === "number" ? appliesLimit : freeDailyApplies) - appliesUsed);
  const resumePct =
    resumesLimit === "unlimited"
      ? 100
      : Math.min(100, Math.round((userResumes.length / Math.max(1, resumesLimit)) * 100));
  const applyPct =
    typeof appliesLimit === "number"
      ? Math.min(100, Math.round((appliesUsed / Math.max(1, appliesLimit)) * 100))
      : 0;

  const stats = [
    {
      label: "Total Applications",
      value: applicationsCount.toString(),
      change: "Command Center",
      href: "/applications",
      icon: <Briefcase className="w-5 h-5" />,
    },
    {
      label: "My Resumes",
      value: userResumes.length.toString(),
      change: resumesLimit === "unlimited" ? "Unlimited slots" : `of ${resumesLimit} max`,
      href: "/builder",
      icon: <FileText className="w-5 h-5" />,
    },
    {
      label: "Saved Jobs",
      value: savedJobs.length.toString(),
      change: "Saved pipeline",
      href: "/jobs/saved",
      icon: <TrendingUp className="w-5 h-5" />,
    },
    {
      label: "Cover Letters",
      value: coverLetterCount.toString(),
      change: "AI tailored",
      href: "/cover-letter",
      icon: <Mail className="w-5 h-5" />,
    },
  ];

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
  };

  return (
    <DashboardLayout>
      <div className="p-4 sm:p-8 lg:p-12 pb-24 lg:pb-12 max-w-7xl mx-auto">
        {/* Header */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-10">
          <div>
            <p className="text-xs font-black uppercase tracking-widest text-blue-600 mb-1">
              {greeting}
            </p>
            <h1 className="text-3xl font-black text-slate-900 mb-1.5">
              Welcome back{userName ? `, ${userName}` : ""}!
            </h1>
            <p className="text-slate-500 font-medium">
              Here is a live overview of your resumes, applications, and interview readiness.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/jobs"
              className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-sm hover:bg-slate-50 transition-colors"
              title="Search Jobs"
            >
              <Search className="w-5 h-5 text-slate-700" />
            </Link>
            <Link
              href="/builder/options"
              className="px-6 py-3.5 rounded-2xl bg-blue-600 text-white font-black flex items-center gap-2.5 shadow-lg shadow-blue-600/25 hover:bg-blue-700 transition-all text-sm"
            >
              <Plus className="w-5 h-5" />
              <span>Create Resume</span>
            </Link>
          </div>
        </header>

        {/* Live Subscription & Daily Usage Hub */}
        <div className="mb-8 rounded-[2rem] bg-gradient-to-br from-slate-950 via-slate-900 to-blue-950 p-6 sm:p-7 text-white shadow-xl border border-slate-800">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center">
                {tier === "unlimited" ? (
                  <Crown className="w-5 h-5 text-amber-400" />
                ) : tier === "pro" ? (
                  <Zap className="w-5 h-5 text-blue-400" />
                ) : (
                  <Shield className="w-5 h-5 text-slate-300" />
                )}
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-blue-300">
                  Active Workspace Plan
                </p>
                <p className="text-lg font-black">{planName}</p>
              </div>
            </div>
            <Link
              href="/dashboard/billing"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 text-xs font-black text-white transition-colors self-start sm:self-auto"
            >
              <span>{tier === "free" ? "Upgrade & Quotas" : "Billing & Quotas"}</span>
              <ArrowUpRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl bg-white/5 border border-white/10">
              <div className="flex items-center justify-between text-xs font-bold mb-2">
                <span className="text-slate-300">Resumes Created</span>
                <span className="text-white font-black">
                  {resumesLimit === "unlimited"
                    ? `${userResumes.length} (Unlimited)`
                    : `${userResumes.length} / ${resumesLimit}`}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-blue-500 transition-all"
                  style={{ width: `${resumePct}%` }}
                />
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-white/5 border border-white/10">
              <div className="flex items-center justify-between text-xs font-bold mb-2">
                <span className="text-slate-300">
                  {tier === "free" ? "Free Trial AI Applies" : "Today's AI Applies"}
                </span>
                <span className="text-white font-black">
                  {appliesRemaining} of {appliesLimit} left{tier === "free" ? " (trial)" : " today"}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    appliesRemaining <= 0 ? "bg-amber-400" : "bg-emerald-400"
                  }`}
                  style={{ width: `${applyPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Guided First-Run Onboarding Checklist */}
        {signalsLoaded && !onboarding.isAllComplete && !onboardingDismissed && (
          <div className="mb-10 rounded-[2rem] bg-white border border-indigo-200/80 p-6 sm:p-7 shadow-sm">
            <div className="flex items-start justify-between gap-4 mb-5">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-black uppercase tracking-wider border border-indigo-100">
                    Getting Started • {onboarding.completedCount}/{onboarding.totalCount}
                  </span>
                  <span className="text-xs font-black text-indigo-600">{onboarding.percent}%</span>
                </div>
                <h2 className="text-lg sm:text-xl font-black text-slate-900">
                  Launch Your Job Search Engine
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 font-medium mt-0.5">
                  Complete these quick steps to unlock tailored matches, 1-tap Auto-Apply, and AI Interview Prep.
                </p>
              </div>
              <button
                type="button"
                onClick={dismissOnboarding}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                title="Dismiss checklist"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden mb-5">
              <div
                className="h-full bg-gradient-to-r from-blue-600 to-indigo-600 rounded-full transition-all duration-500"
                style={{ width: `${onboarding.percent}%` }}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
              {onboarding.steps.map((step) => (
                <Link
                  key={step.id}
                  href={step.webHref}
                  className={`p-4 rounded-2xl border transition-all flex flex-col justify-between gap-3 ${
                    step.completed
                      ? "bg-emerald-50/60 border-emerald-200/70"
                      : "bg-slate-50/80 border-slate-200/80 hover:border-indigo-300 hover:bg-white"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      {step.completed ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                      ) : (
                        <Circle className="w-5 h-5 text-slate-300" />
                      )}
                      {!step.completed && <ChevronRight className="w-4 h-4 text-indigo-500" />}
                    </div>
                    <p
                      className={`text-xs font-black leading-snug ${
                        step.completed ? "text-emerald-900 line-through opacity-75" : "text-slate-900"
                      }`}
                    >
                      {step.title}
                    </p>
                    <p className="text-[11px] text-slate-500 font-medium mt-1 leading-relaxed">
                      {step.description}
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-black ${
                      step.completed ? "text-emerald-700" : "text-indigo-600"
                    }`}
                  >
                    {step.completed ? "Completed" : `${step.ctaLabel} →`}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* Personalised AI Career Coach Hero Card */}
        <Link
          href="/dashboard/coach"
          className="group mb-10 block rounded-[2.5rem] bg-gradient-to-r from-slate-900 via-indigo-950 to-indigo-800 p-6 sm:p-8 text-white shadow-xl shadow-indigo-950/15 hover:shadow-indigo-950/25 transition-all"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="flex items-start sm:items-center gap-4">
              <div className="w-13 h-13 rounded-2xl bg-sky-400/15 border border-sky-400/30 flex items-center justify-center shrink-0 p-3">
                <Sparkles className="w-6 h-6 text-sky-300" />
              </div>
              <div>
                <span className="inline-block px-2.5 py-0.5 rounded-md bg-sky-400/20 text-sky-300 text-[10px] font-black uppercase tracking-widest mb-1.5">
                  Personalised AI Coach
                </span>
                <h2 className="text-lg sm:text-xl font-black tracking-tight text-white">
                  Your Dedicated AI Career Coach &amp; Action Plan
                </h2>
                <p className="text-xs sm:text-sm text-indigo-100/90 font-medium mt-0.5">
                  Synced with your resume, compatibility skill gaps, and applications across Web &amp; Mobile.
                </p>
              </div>
            </div>
            <div className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-white text-indigo-900 font-black text-xs group-hover:bg-indigo-50 transition-colors shrink-0 self-start sm:self-center">
              <span>Open AI Coach</span>
              <ArrowUpRight className="w-4 h-4" />
            </div>
          </div>
        </Link>

        {/* Clickable KPI Stats Grid */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6 mb-12">
          {stats.map((stat, i) => (
            <motion.div
              key={stat.label}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.06 }}
            >
              <Link
                href={stat.href}
                className="block p-7 rounded-[2.2rem] bg-white border border-slate-200/80 hover:border-blue-300 hover:shadow-lg hover:shadow-blue-500/5 transition-all group"
              >
                <div className="flex items-center justify-between mb-5">
                  <div className="w-11 h-11 rounded-2xl bg-blue-50 flex items-center justify-center text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                    {stat.icon}
                  </div>
                  <ArrowUpRight className="w-4 h-4 text-slate-300 group-hover:text-blue-600 transition-colors" />
                </div>
                <p className="text-xs font-black text-slate-500 uppercase tracking-widest mb-1">
                  {stat.label}
                </p>
                <h3 className="text-2xl font-black text-slate-900 mb-1.5">{stat.value}</h3>
                <p className="text-xs font-bold text-blue-600">{stat.change}</p>
              </Link>
            </motion.div>
          ))}
        </div>

        <div className="grid lg:grid-cols-3 gap-10">
          {/* Main Content Area */}
          <div className="lg:col-span-2 space-y-10">
            {/* My Resumes Section */}
            <div className="bg-white rounded-[2.5rem] p-7 sm:p-8 shadow-sm border border-slate-200/70">
              <div className="flex items-center justify-between mb-7">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 flex items-center justify-center">
                    <FileText className="w-5 h-5 text-blue-600" />
                  </div>
                  <h2 className="text-xl font-black text-slate-900">My Resumes</h2>
                </div>
                <Link
                  href="/builder/options"
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-black uppercase tracking-widest hover:bg-slate-800 transition-all flex items-center gap-2"
                >
                  <Plus className="w-4 h-4" />
                  New Resume
                </Link>
              </div>
              <div className="grid sm:grid-cols-2 gap-6">
                {userResumes.length > 0 ? (
                  userResumes.slice(0, 4).map((resume) => (
                    <Link
                      key={resume.id}
                      href={`/builder/edit?id=${resume.id}`}
                      className="group relative p-6 rounded-[2rem] bg-white border-2 border-slate-100 hover:border-blue-600 hover:shadow-[0_20px_50px_-15px_rgba(37,99,235,0.15)] transition-all duration-300 overflow-hidden"
                    >
                      <div className="mb-5">
                        <div className="aspect-[1/1.41] w-full rounded-2xl border-2 border-slate-100 overflow-hidden relative transition-all duration-300 group-hover:border-blue-200">
                          <div className="absolute top-0 left-1/2 -translate-x-1/2 origin-top scale-[0.42] w-[210mm] h-[297mm] pointer-events-none">
                            <HTMLPreview
                              data={resume.content}
                              templateId={resume.template_id || "modern"}
                            />
                          </div>
                          <div className="absolute top-3 right-3 p-2 rounded-xl bg-white text-blue-600 shadow-lg opacity-0 scale-75 group-hover:opacity-100 group-hover:scale-100 transition-all duration-300">
                            <ArrowUpRight className="w-4 h-4" />
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <h4 className="text-lg font-black text-slate-900 group-hover:text-blue-600 transition-colors line-clamp-1">
                          {resume.title || "My Professional Resume"}
                        </h4>
                        <p className="text-xs text-slate-400 font-bold uppercase tracking-widest flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" />
                          Last edited {formatDate(resume.updated_at)}
                        </p>
                      </div>
                      <div className="absolute bottom-0 left-0 right-0 h-1 bg-blue-600 transform scale-x-0 group-hover:scale-x-100 transition-transform duration-300" />
                    </Link>
                  ))
                ) : (
                  <div className="col-span-2 text-center py-10">
                    <div className="w-16 h-16 bg-slate-50 rounded-2xl flex items-center justify-center mx-auto mb-4">
                      <FileText className="w-8 h-8 text-slate-300" />
                    </div>
                    <h3 className="text-slate-900 font-bold mb-1">No resumes yet</h3>
                    <p className="text-sm text-slate-500 mb-6">
                      Create or import your first ATS-ready resume in minutes.
                    </p>
                    <Link
                      href="/builder/options"
                      className="px-6 py-2.5 bg-blue-600 text-white font-bold rounded-xl text-sm shadow-lg shadow-blue-600/20 hover:bg-blue-700 transition-colors"
                    >
                      Start Building
                    </Link>
                  </div>
                )}
              </div>
            </div>

            {/* Real Recent Applications (from job_applications) */}
            <div className="bg-white rounded-[2.5rem] p-7 sm:p-8 shadow-sm border border-slate-200/70">
              <div className="flex items-center justify-between mb-7">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-slate-50 flex items-center justify-center">
                    <Building2 className="w-5 h-5 text-slate-600" />
                  </div>
                  <div>
                    <h2 className="text-xl font-black text-slate-900">Recent Applications</h2>
                    <p className="text-xs text-slate-400 font-medium">
                      Live from your Applications Command Center
                    </p>
                  </div>
                </div>
                <Link
                  href="/applications"
                  className="text-sm font-bold text-blue-600 hover:text-blue-700 flex items-center gap-1 group"
                >
                  View All Hub
                  <ArrowUpRight className="w-4 h-4 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                </Link>
              </div>

              {activeJob && (
                <div className="mb-6 p-4 rounded-2xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-lg shadow-blue-500/20">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-white/20 backdrop-blur-md flex items-center justify-center flex-shrink-0">
                      <Sparkles className="w-5 h-5 text-white animate-pulse" />
                    </div>
                    <div>
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-black uppercase tracking-wider mb-0.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                        AI Agent Active
                      </span>
                      <p className="text-sm font-black text-white">
                        Applying to {activeJob.title} at {activeJob.company}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={restore}
                    className="px-4 py-2 bg-white text-blue-600 font-black text-xs rounded-xl hover:bg-blue-50 transition-colors shadow-sm self-start sm:self-auto cursor-pointer"
                  >
                    Open Live Console
                  </button>
                </div>
              )}

              <div className="space-y-3">
                {recentApplications.length > 0 ? (
                  recentApplications.map((app) => {
                    const roleTitle = app.metadata?.title || "Job Application";
                    const companyName = app.metadata?.company || "Company";
                    const isAgentRunning = [
                      "queued",
                      "checking",
                      "detecting_fields",
                      "applying",
                      "submitting",
                      "needs_info",
                      "needs_user_input",
                    ].includes(app.status);
                    const stageLabel = (app.crm_stage || app.status || "applied").replace(/_/g, " ");

                    return (
                      <div
                        key={app.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl hover:bg-slate-50 transition-colors border border-slate-100"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <CompanyLogo
                            logoUrl={app.metadata?.companyLogo}
                            companyName={companyName}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <h4 className="font-bold text-slate-900 truncate">{roleTitle}</h4>
                            <p className="text-xs text-slate-500 font-medium truncate">
                              {companyName} • {formatDate(app.created_at)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {isAgentRunning ? (
                            <button
                              onClick={() => {
                                useAgentTrackerStore.getState().startTracking({
                                  applicationId: app.id,
                                  job: {
                                    id: app.id,
                                    title: roleTitle,
                                    company: companyName,
                                    location: app.metadata?.location || "Remote",
                                    isRemote: true,
                                    salary: null,
                                    applyLink: app.job_url || "",
                                    description: "",
                                    type: "Full-time",
                                    source: "direct",
                                    postedAt: app.created_at,
                                    skills: [],
                                  },
                                });
                              }}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-full text-xs font-bold transition-all cursor-pointer"
                            >
                              <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />
                              Live Progress
                            </button>
                          ) : (
                            <span className="px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-slate-100 text-slate-700">
                              {stageLabel}
                            </span>
                          )}

                          <Link
                            href={`/applications/${app.id}/prepare`}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-black transition-colors"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            Prepare
                          </Link>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-10">
                    <div className="w-16 h-16 bg-slate-50 rounded-2xl flex items-center justify-center mx-auto mb-4">
                      <Briefcase className="w-8 h-8 text-slate-300" />
                    </div>
                    <h3 className="text-slate-900 font-bold mb-1">No applications yet</h3>
                    <p className="text-sm text-slate-500 mb-6">
                      Apply via 1-Tap AI Auto-Apply or Manual Track to manage your pipeline here.
                    </p>
                    <Link
                      href="/jobs"
                      className="px-6 py-2.5 bg-blue-600 text-white font-bold rounded-xl text-sm shadow-lg shadow-blue-600/20 hover:bg-blue-700 transition-colors"
                    >
                      Browse Jobs
                    </Link>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right Sidebar Column */}
          <div className="space-y-6">
            {/* Upcoming Scheduled Interviews (from job_applications.next_interview_at) */}
            <div className="bg-white rounded-[2.5rem] p-7 shadow-sm border border-slate-200/70">
              <div className="flex items-center justify-between mb-5">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
                    <CalendarClock className="w-5 h-5" />
                  </div>
                  <h3 className="text-lg font-black text-slate-900">Upcoming Interviews</h3>
                </div>
              </div>

              {upcomingInterviews.length > 0 ? (
                <div className="space-y-3.5">
                  {upcomingInterviews.map((app) => (
                    <div
                      key={app.id}
                      className="p-4 rounded-2xl bg-purple-50/60 border border-purple-100 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-black text-slate-900 truncate">
                            {app.metadata?.title || "Interview"}
                          </p>
                          <p className="text-xs font-semibold text-slate-600 truncate">
                            {app.metadata?.company || "Employer"}
                          </p>
                        </div>
                        {app.next_interview_at && (
                          <span className="px-2.5 py-0.5 rounded-full bg-purple-600 text-white text-[10px] font-black shrink-0">
                            {formatUpcomingInterviewCountdown(app.next_interview_at)}
                          </span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <Link
                          href={`/applications/${app.id}/prepare`}
                          className="flex-1 text-center py-2 rounded-xl bg-white border border-purple-200 text-purple-700 text-xs font-black hover:bg-purple-100 transition-colors"
                        >
                          Prepare Me
                        </Link>
                        <Link
                          href={`/applications/${app.id}/prepare?tab=refresh`}
                          className="flex-1 text-center py-2 rounded-xl bg-purple-600 text-white text-xs font-black hover:bg-purple-700 transition-colors"
                        >
                          5-Min Refresh
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-5 rounded-2xl bg-slate-50 border border-slate-100 text-center">
                  <p className="text-xs font-bold text-slate-600">No scheduled interviews yet</p>
                  <p className="text-[11px] text-slate-400 font-medium mt-1">
                    Add an interview date in Applications CRM to unlock automatic 24h &amp; 2h prep reminders.
                  </p>
                  <Link
                    href="/applications"
                    className="inline-block mt-3 text-xs font-black text-blue-600 hover:underline"
                  >
                    Open Applications CRM →
                  </Link>
                </div>
              )}
            </div>

            {/* ATS Resume Optimizer CTA Card */}
            <div className="bg-slate-900 rounded-[2.5rem] p-8 text-white relative overflow-hidden group">
              <div className="absolute top-0 right-0 w-32 h-32 bg-blue-600/20 rounded-full blur-3xl group-hover:scale-150 transition-transform" />
              <h3 className="text-2xl font-black mb-4 relative z-10 leading-tight">
                Ready to <span className="text-blue-400">optimize</span> your resume?
              </h3>
              <p className="text-slate-400 font-medium mb-6 text-sm leading-relaxed relative z-10">
                Our AI analyzes your resume against real job descriptions to maximize your ATS match score.
              </p>
              <Link
                href="/builder?optimize=true"
                className="w-full py-3.5 rounded-2xl bg-blue-600 font-black text-sm flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors relative z-10"
              >
                Optimize Now <ArrowUpRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
