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
  FileText
} from "lucide-react";
import { useJobStore } from "@/store/useJobStore";
import { useResumeStore, UserResume } from "@/store/useResumeStore";
import { useSubscriptionStore } from "@/store/useSubscription";
import { Skeleton } from "@/components/ui/Skeleton";
import MobileBottomNav from "@/components/navigation/MobileBottomNav";
import CompanyLogo from "@/components/jobs/CompanyLogo";
import { toast } from "sonner";
import { createClient } from "@/utils/supabase/client";
import UpgradeModal from "@/components/shared/UpgradeModal";
import ApplyModal from "@/components/jobs/ApplyModal";

export default function JobDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const { id } = params;
  const { selectedJob, savedJobIds, saveJob, unsaveJob, fetchSavedJobs } = useJobStore();
  const { userResumes, fetchUserResumes } = useResumeStore();
  const { isPremium, getPlanTier } = useSubscriptionStore();
  const planTier = getPlanTier();
  const [isTogglingSave, setIsTogglingSave] = useState(false);
  const [selectedResume, setSelectedResume] = useState<UserResume | null>(null);
  const [isApplyModalOpen, setIsApplyModalOpen] = useState(false);
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);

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
  }, [fetchSavedJobs, fetchUserResumes]);

  // Auto-select first resume when resumes load
  useEffect(() => {
    if (userResumes.length > 0 && !selectedResume) {
      setSelectedResume(userResumes[0]);
    }
  }, [userResumes, selectedResume]);

  const searchParams = useSearchParams();
  useEffect(() => {
    const applyJobIdParam = searchParams.get('openApplyModal');
    if (applyJobIdParam && selectedJob && selectedJob.id === applyJobIdParam) {
      setIsApplyModalOpen(true);
      // Clean URL to prevent re-opening on refresh
      const newUrl = new URL(window.location.href);
      newUrl.searchParams.delete('openApplyModal');
      newUrl.searchParams.delete('payment');
      window.history.replaceState({}, '', newUrl.toString());
    }
  }, [searchParams, selectedJob]);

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

          <div className="flex items-center gap-3">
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

             <div className="h-6 w-px bg-slate-200 mx-1" />
             <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 text-[10px] font-black uppercase tracking-wider">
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
                  { icon: <DollarSign className="w-3.5 h-3.5" />, label: "Salary", value: selectedJob.salary || "Competitive", color: "text-emerald-600", bg: "bg-emerald-50" },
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

            {/* Direct AI Action Card */}
            <section className="p-6 sm:p-7 rounded-3xl bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 text-white shadow-xl shadow-blue-500/10 flex flex-col sm:flex-row items-center justify-between gap-5">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-white shrink-0">
                  <Sparkles className="w-6 h-6 text-yellow-300" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black tracking-tight text-white">
                    Tailor Your Application in 1 Click
                  </h3>
                  <p className="text-xs text-blue-100 font-medium mt-0.5">
                    Align your experience bullets and skills directly to this role in the Live Resume Builder.
                  </p>
                </div>
              </div>
              <button
                onClick={handleTailorResume}
                className="px-5 py-3 rounded-2xl bg-white text-blue-700 font-black text-xs hover:bg-blue-50 transition-all shrink-0 shadow-md cursor-pointer hover:scale-[1.02] active:scale-[0.98]"
              >
                Tailor Resume Now &rarr;
              </button>
            </section>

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
                  {/* ⚡ 1-Tap Auto Apply */}
                  <button 
                    onClick={() => {
                      if (planTier === 'free') {
                        setIsUpgradeModalOpen(true);
                      } else {
                        setIsApplyModalOpen(true);
                      }
                    }}
                    className="w-full py-4 px-5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-sm shadow-xl shadow-blue-600/30 transition-all hover:scale-[1.01] active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Zap className="w-4 h-4 fill-white" />
                    <span>1-Tap Auto Apply with AI</span>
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

                  {/* Interview Preparation Link */}
                  <Link
                    href="/applications"
                    className="w-full py-3.5 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs transition-all flex items-center justify-center gap-2 shadow-md cursor-pointer"
                  >
                    <span>Practice Tailored Interview Questions &rarr;</span>
                  </Link>

                  {/* Subtle External Link */}
                  {applyUrl && (
                    <div className="pt-2 text-center">
                      <a 
                        href={applyUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-slate-700 transition-colors"
                      >
                        <span>Open on official employer board</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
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
        reason="Upgrade to Pro to unlock 1-Tap AI Auto Apply!"
      />

      <MobileBottomNav />
    </div>
  );
}
