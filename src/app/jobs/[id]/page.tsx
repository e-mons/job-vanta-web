"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { 
  ArrowLeft, 
  MapPin, 
  Building2, 
  DollarSign, 
  Globe, 
  ShieldCheck, 
  Calendar, 
  Briefcase, 
  Share2, 
  ExternalLink,
  Zap,
  CheckCircle2,
  Sparkles,
  Clock,
  Target,
  ChevronRight,
  TrendingUp,
  Info,
  Heart,
  Loader2,
  FileText,
  Mail
} from "lucide-react";
import { useJobStore, Job, JobCompatibilityAnalysis } from "@/store/useJobStore";
import { useResumeStore, UserResume } from "@/store/useResumeStore";
import { useSubscriptionStore } from "@/store/useSubscription";
import { buildJobApplicationEmail, buildJobSharePayload } from "@/utils/jobDetailsHelpers";
import { Skeleton } from "@/components/ui/Skeleton";
import MobileBottomNav from "@/components/navigation/MobileBottomNav";
import CompanyLogo from "@/components/jobs/CompanyLogo";
import JobCompatibilityCard from "@/components/jobs/JobCompatibilityCard";
import { toast } from "sonner";
import { createClient } from "@/utils/supabase/client";
import UpgradeModal from "@/components/shared/UpgradeModal";
import ApplyModal from "@/components/jobs/ApplyModal";

export default function JobDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const { id } = params;
  const { selectedJob, savedJobIds, saveJob, unsaveJob, fetchSavedJobs, setSelectedJob } = useJobStore();
  const { userResumes, fetchUserResumes } = useResumeStore();
  const { getPlanTier, fetchSubscription, fetchUsage } = useSubscriptionStore();
  const planTier = getPlanTier();
  const isFreePlan = planTier === "free";
  const [isTogglingSave, setIsTogglingSave] = useState(false);
  const [selectedResume, setSelectedResume] = useState<UserResume | null>(null);
  const [isApplyModalOpen, setIsApplyModalOpen] = useState(false);
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [isFetchingFallback, setIsFetchingFallback] = useState(!selectedJob && Boolean(id));

  const isSaved = selectedJob 
    ? savedJobIds.has(selectedJob.id) || (selectedJob.applyLink && savedJobIds.has(selectedJob.applyLink))
    : false;

  const handleToggleSave = async () => {
    if (!selectedJob || isTogglingSave) return;
    setIsTogglingSave(true);
    try {
      if (isSaved) {
        await unsaveJob(selectedJob.id);
        toast.success(`Removed ${selectedJob.company} from Saved Jobs`);
      } else {
        await saveJob(selectedJob);
        toast.success(`Saved ${selectedJob.company} to your Saved Jobs pipeline!`);
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to update saved state");
    } finally {
      setIsTogglingSave(false);
    }
  };

  useEffect(() => {
    fetchSavedJobs();
    fetchUserResumes();
    fetchUsage();
  }, [fetchSavedJobs, fetchUserResumes, fetchUsage]);

  // Fallback to Supabase (`saved_jobs` and `jobs`) on page refresh or direct notification/deep-link
  useEffect(() => {
    const jobIdStr = typeof id === "string" ? id : Array.isArray(id) ? id[0] : "";
    if (!jobIdStr) return;
    if (selectedJob && selectedJob.id === jobIdStr) {
      setIsFetchingFallback(false);
      return;
    }

    let isMounted = true;
    setIsFetchingFallback(true);

    (async () => {
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) return;

        // 1. Check saved_jobs by row id or metadata->id
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobIdStr);
        const savedQuery = supabase
          .from("saved_jobs")
          .select("metadata")
          .eq("user_id", user.id);

        const { data: savedRow } = isUuid
          ? await savedQuery.or(`id.eq.${jobIdStr},metadata->>id.eq.${jobIdStr}`).limit(1).maybeSingle()
          : await savedQuery.eq("metadata->>id", jobIdStr).limit(1).maybeSingle();

        if (savedRow?.metadata && isMounted) {
          setSelectedJob(savedRow.metadata as Job);
          return;
        }

        // 2. Check cached jobs table when id is UUID
        if (isUuid) {
          const { data: dbJob } = await supabase
            .from("jobs")
            .select("*")
            .eq("user_id", user.id)
            .eq("id", jobIdStr)
            .maybeSingle();

          if (dbJob && isMounted) {
            setSelectedJob({
              id: dbJob.id,
              title: dbJob.title,
              company: dbJob.company,
              companyLogo: dbJob.company_logo || null,
              company_logo: dbJob.company_logo || null,
              location: dbJob.location || "Remote",
              isRemote: dbJob.location?.toLowerCase().includes("remote") ?? true,
              salary: dbJob.salary || null,
              applyLink: dbJob.job_url || "",
              job_url: dbJob.job_url || "",
              source_url: dbJob.source_url || null,
              description: dbJob.description || "",
              type: dbJob.job_type || "Full-time",
              job_type: dbJob.job_type || "Full-time",
              experience_level: dbJob.experience_level || null,
              source: dbJob.platform || "Verified",
              platform: dbJob.platform,
              postedAt: dbJob.fetched_at || dbJob.created_at || new Date().toISOString(),
              fetched_at: dbJob.fetched_at,
              skills: Array.isArray(dbJob.tags) ? dbJob.tags : [],
              tags: Array.isArray(dbJob.tags) ? dbJob.tags : [],
              match_score: typeof dbJob.match_score === "number" && dbJob.match_score > 0 ? dbJob.match_score : null,
              matchScore: typeof dbJob.match_score === "number" && dbJob.match_score > 0 ? dbJob.match_score : null,
              saved_status: dbJob.saved_status,
              applied_status: dbJob.applied_status,
            });
          }
        }
      } catch (err) {
        console.warn("[Web JobDetails] Fallback load warning:", err);
      } finally {
        if (isMounted) setIsFetchingFallback(false);
      }
    })();

    return () => {
      isMounted = false;
    };
  }, [id, selectedJob, setSelectedJob]);

  // Auto-select primary resume when resumes load
  useEffect(() => {
    if (userResumes.length > 0 && !selectedResume) {
      const primary = userResumes.find((r) => r.is_primary) || userResumes[0];
      setSelectedResume(primary);
    }
  }, [userResumes, selectedResume]);

  const searchParams = useSearchParams();
  useEffect(() => {
    const applyJobIdParam = searchParams.get('openApplyModal');
    const paymentStatus = searchParams.get('payment');
    if (applyJobIdParam && selectedJob && selectedJob.id === applyJobIdParam) {
      (async () => {
        await fetchSubscription();
        await fetchUsage();
        if (paymentStatus === 'success') {
          toast.success('Subscription active! You can now submit your application.');
        }
        setIsApplyModalOpen(true);
        const newUrl = new URL(window.location.href);
        newUrl.searchParams.delete('openApplyModal');
        newUrl.searchParams.delete('payment');
        window.history.replaceState({}, '', newUrl.toString());
      })();
    }
  }, [searchParams, selectedJob, fetchSubscription, fetchUsage]);

  const handleTailorResume = () => {
    if (!selectedJob) return;
    const targetResumeId = selectedResume?.id || (userResumes[0]?.id ?? "");
    if (!targetResumeId) {
      toast.error("Please create a resume first to tailor it.");
      router.push("/builder");
      return;
    }
    // Cache job metadata so builder can load it seamlessly
    sessionStorage.setItem(`job_metadata_${selectedJob.id}`, JSON.stringify({
      title: selectedJob.title,
      company: selectedJob.company,
      description: selectedJob.description
    }));
    router.push(`/builder/edit?id=${targetResumeId}&matchJobId=${selectedJob.id}`);
  };

  const handleTailorCoverLetter = () => {
    if (!selectedJob) return;
    const targetResumeId = selectedResume?.id || (userResumes[0]?.id ?? "");
    router.push(`/cover-letter/builder?jobId=${selectedJob.id}&resumeId=${targetResumeId}`);
  };

  const handleShareJob = async () => {
    if (!selectedJob) return;
    const payload = buildJobSharePayload(
      selectedJob,
      typeof window !== "undefined" ? window.location.origin : "https://www.jobvanta.ai"
    );
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({
          title: payload.title,
          text: payload.text,
          url: payload.url,
        });
        return;
      }
      await navigator.clipboard.writeText(payload.url);
      toast.success("Job link copied to clipboard!");
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      try {
        await navigator.clipboard.writeText(payload.url);
        toast.success("Job link copied to clipboard!");
      } catch {
        toast.error("Could not share job link.");
      }
    }
  };

  const handleEmailApply = () => {
    if (!selectedJob) return;
    if (isFreePlan) {
      setIsUpgradeModalOpen(true);
      return;
    }
    const emailDraft = buildJobApplicationEmail(selectedJob, selectedResume);
    if (!emailDraft.isVerifiedRecipient) {
      toast.info(
        `Opened draft to ${emailDraft.recipient}. Double-check the employer's hiring address before sending.`
      );
    }
    window.location.href = emailDraft.mailtoUrl;
  };

  const handleDiscussWithCoach = (analysis: JobCompatibilityAnalysis | null) => {
    if (!selectedJob) return;
    const qs = new URLSearchParams();
    qs.set("mode", "role_specific");
    qs.set("jobId", selectedJob.id);
    qs.set("jobTitle", selectedJob.title);
    qs.set("jobCompany", selectedJob.company);
    if (selectedJob.applyLink || selectedJob.job_url) {
      qs.set("jobUrl", selectedJob.applyLink || selectedJob.job_url || "");
    }
    if (selectedResume?.id) {
      qs.set("resumeId", selectedResume.id);
    }
    if (analysis) {
      qs.set("overallScore", String(analysis.overallScore));
      if (analysis.missingSkills?.length) {
        qs.set("missingSkills", analysis.missingSkills.slice(0, 6).join(", "));
      }
    }
    router.push(`/dashboard/coach?${qs.toString()}`);
  };

  if (isFetchingFallback) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8">
        <div className="w-full max-w-2xl bg-white rounded-3xl border border-slate-200 p-8 space-y-5 shadow-sm">
          <div className="flex items-center gap-3">
            <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
            <p className="text-sm font-black text-slate-900">Loading verified job details...</p>
          </div>
          <Skeleton className="h-8 w-2/3 rounded-xl" />
          <Skeleton className="h-4 w-1/2 rounded-xl" />
          <Skeleton className="h-40 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (!selectedJob) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8">
        <div className="text-center space-y-6 max-w-md">
          <div className="w-20 h-20 bg-blue-50 text-blue-600 rounded-[32px] flex items-center justify-center mx-auto shadow-xl shadow-blue-900/5">
            <Info className="w-10 h-10" />
          </div>
          <h2 className="text-2xl font-black text-slate-900">Job Not Found</h2>
          <p className="text-slate-500 font-medium">We couldn&apos;t find the details for this job. You might have refreshed the page or used an expired link.</p>
          <Link 
            href="/jobs"
            className="inline-flex items-center gap-2 px-8 py-4 bg-slate-900 text-white font-bold rounded-2xl hover:bg-slate-800 transition-all shadow-xl shadow-slate-900/20"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Job Search
          </Link>
        </div>
      </div>
    );
  }

  const applyUrl = selectedJob.applyLink || selectedJob.job_url || "";

  return (
    <div className="min-h-screen bg-slate-50 pb-24 lg:pb-12">
      {/* Top Header Navigation */}
      <header className="sticky top-0 z-50 border-b border-slate-200/60 bg-white/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-6 sm:px-12 lg:px-16 h-20 flex items-center justify-between">
          <div className="flex items-center gap-6">
            <Link 
              href="/jobs"
              className="group flex items-center gap-2 text-slate-500 hover:text-slate-900 transition-all font-bold text-sm"
            >
              <div className="w-10 h-10 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center group-hover:bg-white group-hover:shadow-md transition-all">
                <ArrowLeft className="w-5 h-5" />
              </div>
              <span className="hidden sm:inline">Back to Search</span>
            </Link>
          </div>

          <div className="flex items-center gap-2.5">
             <button
               type="button"
               onClick={handleShareJob}
               className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-600 hover:bg-blue-50/40 text-xs font-black transition-all cursor-pointer"
               title="Share job opportunity"
             >
               <Share2 className="w-4 h-4" />
               <span className="hidden sm:inline">Share</span>
             </button>

             <button
               onClick={handleToggleSave}
               disabled={isTogglingSave}
               className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs font-black transition-all cursor-pointer ${
                 isSaved
                   ? "bg-rose-50 border-rose-200 text-rose-600 shadow-sm"
                   : "bg-white border-slate-200 text-slate-700 hover:border-rose-200 hover:text-rose-600 hover:bg-rose-50/40"
               } ${isTogglingSave ? "opacity-60 cursor-not-allowed" : ""}`}
             >
               {isTogglingSave ? (
                 <Loader2 className="w-4 h-4 animate-spin" />
               ) : (
                 <Heart className={`w-4 h-4 ${isSaved ? "fill-current text-rose-500" : ""}`} />
               )}
               <span>{isSaved ? "Saved" : "Save Job"}</span>
             </button>

             <div className="h-6 w-px bg-slate-200 mx-1 hidden sm:block" />
             <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 text-[10px] font-black uppercase tracking-wider">
               <ShieldCheck className="w-3.5 h-3.5" />
               Verified Opportunity
             </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 sm:px-12 lg:px-16 py-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
          
          {/* LEFT COLUMN: Main Content */}
          <div className="lg:col-span-8 space-y-8">
            
            {/* Header Hero Card */}
            <section className="relative overflow-hidden rounded-3xl bg-white border border-slate-200/80 shadow-sm p-6 sm:p-8">
              <div className="flex flex-col sm:flex-row sm:items-center gap-5 mb-6">
                <CompanyLogo 
                  logoUrl={selectedJob.companyLogo} 
                  companyName={selectedJob.company} 
                  size="lg" 
                  className="border border-slate-100 shadow-sm shrink-0" 
                />

                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                     {selectedJob.isRemote && (
                       <span className="px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black uppercase tracking-wider">Remote</span>
                     )}
                     <span className="px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-black uppercase tracking-wider">{selectedJob.type}</span>
                  </div>
                  <h1 className="text-2xl md:text-3xl font-black tracking-tight text-slate-900 leading-snug">
                    {selectedJob.title}
                  </h1>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-500 font-bold">
                    <div className="flex items-center gap-1.5 text-blue-600">
                      <Building2 className="w-3.5 h-3.5" />
                      {selectedJob.company}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5" />
                      {selectedJob.location}
                    </div>
                    <div className="flex items-center gap-1.5 text-slate-400">
                      <Clock className="w-3.5 h-3.5" />
                      Posted {new Date(selectedJob.postedAt).toLocaleDateString()}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
                {[
                  { icon: <DollarSign className="w-3.5 h-3.5" />, label: "Salary", value: selectedJob.salary || "Not disclosed", color: "text-emerald-600", bg: "bg-emerald-50" },
                  { icon: <Briefcase className="w-3.5 h-3.5" />, label: "Type", value: selectedJob.type, color: "text-blue-600", bg: "bg-blue-50" },
                  { icon: <Globe className="w-3.5 h-3.5" />, label: "Workplace", value: selectedJob.isRemote ? "100% Remote" : "On-site / Hybrid", color: "text-indigo-600", bg: "bg-indigo-50" },
                  { icon: <Calendar className="w-3.5 h-3.5" />, label: "Status", value: "Actively Hiring", color: "text-rose-600", bg: "bg-rose-50" },
                ].map((stat, i) => (
                  <div key={i} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100">
                    <div className={`w-7 h-7 rounded-lg ${stat.bg} ${stat.color} flex items-center justify-center mb-1.5`}>
                      {stat.icon}
                    </div>
                    <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">{stat.label}</p>
                    <p className="text-xs font-bold text-slate-900 truncate mt-0.5">{stat.value}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Live AI Compatibility Score & Breakdown Card */}
            <JobCompatibilityCard
              job={selectedJob}
              resumes={userResumes}
              selectedResume={selectedResume}
              onSelectResume={setSelectedResume}
              onTailorResume={handleTailorResume}
              onDiscussWithCoach={handleDiscussWithCoach}
              onCreateResume={() => router.push("/builder/options")}
            />

            {/* Main Content: About Role, Responsibilities, Qualifications */}
            <div className="space-y-6">
              <section className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-sm space-y-4">
                <h3 className="text-lg font-black text-slate-900 flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                    <Briefcase className="w-4 h-4" />
                  </div>
                  About the Role
                </h3>
                <div className="prose prose-slate max-w-none text-slate-600 font-medium leading-relaxed whitespace-pre-wrap text-sm">
                  {selectedJob.description}
                </div>
              </section>

              {selectedJob.responsibilities && selectedJob.responsibilities.length > 0 && (
                <section className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-sm space-y-4">
                  <h3 className="text-lg font-black text-slate-900 flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                      <Target className="w-4 h-4" />
                    </div>
                    Responsibilities
                  </h3>
                  <ul className="space-y-3">
                    {selectedJob.responsibilities.map((item, i) => (
                      <li key={i} className="flex items-start gap-3 text-slate-600 font-medium text-sm">
                        <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {selectedJob.qualifications && selectedJob.qualifications.length > 0 && (
                <section className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-sm space-y-4">
                  <h3 className="text-lg font-black text-slate-900 flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                      <Zap className="w-4 h-4" />
                    </div>
                    Qualifications
                  </h3>
                  <ul className="space-y-3">
                    {selectedJob.qualifications.map((item, i) => (
                      <li key={i} className="flex items-start gap-3 text-slate-600 font-medium text-sm">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: Action Sidebar */}
          <div className="lg:col-span-4 space-y-6">
            <div className="sticky top-28 space-y-6">
              
              {/* Primary Action Card */}
              <div className="p-6 sm:p-7 rounded-3xl bg-white border border-slate-200/90 shadow-xl shadow-slate-200/40 space-y-5">
                <div className="text-center space-y-1">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Application Ready</p>
                  <h4 className="text-lg font-black text-slate-900">Take the Next Step</h4>
                </div>

                <div className="space-y-3">
                  {/* ⚡ 1-Tap Auto Apply / Manual Apply (Paid Subscription Required) */}
                  <button 
                    onClick={() => {
                      if (isFreePlan) {
                        setIsUpgradeModalOpen(true);
                      } else {
                        setIsApplyModalOpen(true);
                      }
                    }}
                    className="w-full py-4 px-5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-sm shadow-xl shadow-blue-600/30 transition-all hover:scale-[1.01] active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Zap className="w-4 h-4 fill-white" />
                    <span>{isFreePlan ? "Subscribe to Apply Now" : "1-Tap Auto Apply with AI"}</span>
                  </button>

                  {/* Tailor Resume Direct Button */}
                  <button 
                    onClick={handleTailorResume}
                    className="w-full py-3.5 px-4 rounded-2xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs transition-all flex items-center justify-center gap-2 border border-blue-200 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-blue-600" />
                    <span>Tailor Resume for this Role</span>
                  </button>

                  {/* Tailor Cover Letter Button */}
                  <button 
                    onClick={handleTailorCoverLetter}
                    className="w-full py-3.5 px-4 rounded-2xl bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs transition-all flex items-center justify-center gap-2 border border-slate-200 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Generate Cover Letter</span>
                  </button>

                  {/* Email Hiring Team */}
                  <button
                    type="button"
                    onClick={handleEmailApply}
                    className="w-full py-3 px-4 rounded-2xl bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold text-xs transition-all flex items-center justify-center gap-2 border border-slate-200 cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5 text-slate-500" />
                    <span>Email Hiring Team</span>
                  </button>

                  {/* Interview Preparation Link */}
                  <Link
                    href="/applications"
                    className="w-full py-3.5 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs transition-all flex items-center justify-center gap-2 shadow-md cursor-pointer"
                  >
                    <span>Practice Tailored Interview Questions &rarr;</span>
                  </Link>

                  {/* External Employer Link (Gated for Free Plan) */}
                  {applyUrl && (
                    <div className="pt-2 text-center">
                      {isFreePlan ? (
                        <button
                          type="button"
                          onClick={() => setIsUpgradeModalOpen(true)}
                          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-blue-600 transition-colors cursor-pointer"
                        >
                          <span>Open on official employer board</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      ) : (
                        <a 
                          href={applyUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-slate-700 transition-colors"
                        >
                          <span>Open on official employer board</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Employer Details Card */}
              <div className="p-6 rounded-3xl bg-white border border-slate-200/80 shadow-sm space-y-4">
                <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest">About Employer</h4>
                <div className="flex items-center gap-3">
                  <CompanyLogo 
                    logoUrl={selectedJob.companyLogo} 
                    companyName={selectedJob.company} 
                    size="md" 
                    className="rounded-2xl" 
                  />
                  <div>
                    <p className="font-black text-slate-900 text-sm">{selectedJob.company}</p>
                    <p className="text-xs font-bold text-slate-500">{selectedJob.location}</p>
                  </div>
                </div>
              </div>

            </div>
          </div>

        </div>
      </main>

      <ApplyModal
        isOpen={isApplyModalOpen}
        onClose={() => setIsApplyModalOpen(false)}
        job={selectedJob}
        selectedResume={selectedResume}
      />

      <UpgradeModal
        isOpen={isUpgradeModalOpen}
        onClose={() => setIsUpgradeModalOpen(false)}
        targetTier="pro"
        featureContext="apply_required"
        reason="Choose a paid subscription plan (Job Hunter Pro or Career Accelerator) to apply for jobs manually or with AI Auto-Apply."
        returnPath={`/jobs/${selectedJob.id}?openApplyModal=${selectedJob.id}`}
      />

      <MobileBottomNav />
    </div>
  );
}
