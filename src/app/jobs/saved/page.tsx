"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { 
  Bookmark, 
  Search as SearchIcon, 
  Briefcase, 
  ArrowRight, 
  Filter, 
  Loader2, 
  CheckCircle2, 
  Sparkles, 
  Heart,
  SlidersHorizontal,
  Layers,
  ChevronRight
} from "lucide-react";
import DashboardLayout from "@/components/layouts/DashboardLayout";
import JobCard from "@/components/jobs/JobCard";
import ApplyModal from "@/components/jobs/ApplyModal";
import MissingFieldsModal from "@/components/jobs/MissingFieldsModal";
import UpgradeModal from "@/components/shared/UpgradeModal";
import { useJobStore, SavedJob, Job, JobStatus } from "@/store/useJobStore";
import { useResumeStore, UserResume } from "@/store/useResumeStore";
import { useSubscriptionStore } from "@/store/useSubscription";
import { createClient } from "@/utils/supabase/client";
import { FormFieldDefinition, detectPlatform } from "@/services/automation/types";
import { normalizeSavedJobStatusBucket } from "@/utils/jobDetailsHelpers";
import { toast } from "sonner";
import { useRouter } from "next/navigation";

const PIPELINE_STAGES: { id: JobStatus; label: string }[] = [
  { id: "saved", label: "Saved" },
  { id: "applied", label: "Applied" },
  { id: "interviewing", label: "Interviewing" },
  { id: "offered", label: "Offered" },
  { id: "rejected", label: "Rejected" },
];

export default function SavedJobsPage() {
  const { savedJobs, isSavedLoading, fetchSavedJobs, updateJobStatus } = useJobStore();
  const { userResumes, fetchUserResumes } = useResumeStore();
  const { getPlanTier, fetchSubscription, fetchUsage } = useSubscriptionStore();
  const planTier = getPlanTier();
  const isFreePlan = planTier === "free";
  const router = useRouter();

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "saved" | "applied" | "in_progress">("all");
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"recent" | "match" | "company">("recent");
  const [selectedResume, setSelectedResume] = useState<UserResume | null>(null);

  // Application Tracking state from Supabase
  const [applicationsMap, setApplicationsMap] = useState<
    Record<string, { id: string; status: string; missingFields: FormFieldDefinition[] }>
  >({});
  const [isAppsLoading, setIsAppsLoading] = useState(true);

  // Apply Modal & Upgrade Modal state
  const [selectedApplyJob, setSelectedApplyJob] = useState<Job | null>(null);
  const [isApplyModalOpen, setIsApplyModalOpen] = useState(false);
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);

  // Missing Fields Modal state
  const [activeMissingAppId, setActiveMissingAppId] = useState<string | null>(null);
  const [activeMissingFields, setActiveMissingFields] = useState<FormFieldDefinition[]>([]);
  const [isMissingFieldsModalOpen, setIsMissingFieldsModalOpen] = useState(false);

  const supabase = createClient();

  // Load user applications to synchronize exact live statuses
  const loadUserApplications = useCallback(async () => {
    setIsAppsLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: apps, error } = await supabase
        .from("job_applications")
        .select("id, status, metadata, missing_fields")
        .eq("user_id", user.id);

      if (error) throw error;

      if (apps) {
        const map: Record<string, { id: string; status: string; missingFields: FormFieldDefinition[] }> = {};
        apps.forEach((a: any) => {
          const url = a.metadata?.applyLink || a.metadata?.job_url;
          const jobId = a.metadata?.jobId || a.metadata?.job_id;
          const entry = {
            id: a.id,
            status: a.status,
            missingFields: Array.isArray(a.missing_fields) ? a.missing_fields : [],
          };
          if (url) {
            map[url] = entry;
            const cleanUrl = url.replace(/^https?:\/\//, "").replace(/\/$/, "");
            map[cleanUrl] = entry;
          }
          if (jobId) {
            map[jobId] = entry;
          }
        });
        setApplicationsMap(map);
      }
    } catch (err: any) {
      console.warn("[SavedJobs] Error loading application statuses:", err.message);
    } finally {
      setIsAppsLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    fetchSavedJobs();
    fetchUserResumes();
    loadUserApplications();
  }, [fetchSavedJobs, fetchUserResumes, loadUserApplications]);

  // Real-time synchronization for active applications
  useEffect(() => {
    let channel: any = null;
    let isMounted = true;

    const setupRealtime = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user || !isMounted) return;

        const channelName = `user-saved-apps-${user.id}-${Math.random().toString(36).substring(2, 9)}`;
        const newChannel = supabase.channel(channelName);

        newChannel
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "job_applications",
              filter: `user_id=eq.${user.id}`,
            },
            (payload) => {
              if (!isMounted) return;
              console.log("[SavedJobs Realtime] Application update:", payload);
              loadUserApplications();
            }
          )
          .subscribe();

        channel = newChannel;
      } catch (e) {
        console.warn("[SavedJobs Realtime] Setup error:", e);
      }
    };

    setupRealtime();

    return () => {
      isMounted = false;
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [supabase, loadUserApplications]);

  // Polling fallback while any application is in an active state
  const hasActiveApplications = useMemo(() => {
    return Object.values(applicationsMap).some(
      (app) => app.status === "queued" || app.status === "detecting_fields" || app.status === "submitting"
    );
  }, [applicationsMap]);

  useEffect(() => {
    if (!hasActiveApplications) return;

    const interval = setInterval(() => {
      loadUserApplications();
    }, 2000);

    return () => clearInterval(interval);
  }, [hasActiveApplications, loadUserApplications]);

  // Default selected resume (prefers primary) for apply flow
  useEffect(() => {
    if (userResumes.length > 0 && !selectedResume) {
      const primary = userResumes.find((r) => r.is_primary) || userResumes[0];
      setSelectedResume(primary);
    }
  }, [userResumes, selectedResume]);

  // Convert SavedJob to full Job model for JobCard component reuse
  const normalizedJobs: { savedJobId: string; savedStatus: JobStatus; createdAt: string; job: Job; appStatus: string }[] = useMemo(() => {
    return savedJobs.map((sj) => {
      const meta: any = sj.metadata || {};
      const applyUrl = sj.job_url || meta.applyLink || meta.job_url || "";
      const cleanUrl = applyUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
      const platform = meta.platform || detectPlatform(applyUrl);

      // Check real-time application status from job_applications
      const appRecord = applicationsMap[sj.id] || (meta.id && applicationsMap[meta.id]) || applicationsMap[applyUrl] || applicationsMap[cleanUrl];
      let appStatus = "not_applied";

      if (appRecord) {
        appStatus = appRecord.status;
      } else if (sj.status && sj.status !== "saved") {
        appStatus = sj.status;
      }

      const rawScore =
        typeof meta.match_score === "number" && meta.match_score > 0
          ? meta.match_score
          : typeof meta.matchScore === "number" && meta.matchScore > 0
          ? meta.matchScore
          : null;

      const job: Job = {
        id: meta.id || sj.id,
        title: sj.job_title || meta.title || "Job Title",
        company: sj.company_name || meta.company || "Company",
        companyLogo: meta.companyLogo || meta.company_logo || null,
        company_logo: meta.company_logo || meta.companyLogo || null,
        companyDescription: meta.companyDescription || null,
        location: sj.location || meta.location || "Remote",
        isRemote: meta.isRemote ?? (sj.location?.toLowerCase().includes("remote") || false),
        salary: meta.salary || null,
        applyLink: applyUrl,
        job_url: applyUrl,
        description: meta.description || "",
        type: meta.type || meta.job_type || "Full-time",
        job_type: meta.job_type || meta.type || "Full-time",
        source: meta.source || "saved",
        platform,
        postedAt: meta.postedAt || sj.created_at,
        fetched_at: sj.created_at,
        skills: meta.skills || [],
        tags: meta.tags || meta.skills || [],
        match_score: rawScore,
        matchScore: rawScore,
        applied_status: appStatus,
        saved_status: true,
      };

      return {
        savedJobId: sj.id,
        savedStatus: sj.status || "saved",
        createdAt: sj.created_at,
        job,
        appStatus,
      };
    });
  }, [savedJobs, applicationsMap]);

  // Filtered & sorted jobs using canonical bucket mapping
  const filteredJobs = useMemo(() => {
    const filtered = normalizedJobs.filter(({ job, appStatus }) => {
      const matchesSearch =
        !searchQuery ||
        job.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        job.company.toLowerCase().includes(searchQuery.toLowerCase()) ||
        job.location.toLowerCase().includes(searchQuery.toLowerCase());

      if (!matchesSearch) return false;

      if (platformFilter !== "all" && job.platform?.toLowerCase() !== platformFilter.toLowerCase()) {
        return false;
      }

      if (statusFilter === "all") return true;
      return normalizeSavedJobStatusBucket(appStatus) === statusFilter;
    });

    if (sortBy === "match") {
      return [...filtered].sort((a, b) => (b.job.match_score ?? -1) - (a.job.match_score ?? -1));
    }
    if (sortBy === "company") {
      return [...filtered].sort((a, b) => a.job.company.localeCompare(b.job.company));
    }
    return [...filtered].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [normalizedJobs, searchQuery, statusFilter, platformFilter, sortBy]);

  // Resume ApplyModal smoothly after returning from payment checkout (?openApplyModal=<jobId>)
  useEffect(() => {
    if (typeof window === "undefined" || normalizedJobs.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const openJobId = params.get("openApplyModal");
    const paymentStatus = params.get("payment");
    if (!openJobId) return;

    const found = normalizedJobs.find(({ job }) => job.id === openJobId);
    if (!found) return;

    (async () => {
      await fetchSubscription();
      await fetchUsage();
      if (paymentStatus === "success") {
        toast.success("Subscription active! You can now apply for this job.");
      }
      setSelectedApplyJob(found.job);
      setIsApplyModalOpen(true);
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("openApplyModal");
      cleanUrl.searchParams.delete("payment");
      window.history.replaceState({}, "", cleanUrl.toString());
    })();
  }, [normalizedJobs, fetchSubscription, fetchUsage]);

  const handleOpenApplyModal = (job: Job) => {
    setSelectedApplyJob(job);
    if (isFreePlan) {
      setIsUpgradeModalOpen(true);
      return;
    }
    setIsApplyModalOpen(true);
  };

  const handleResolveMissing = (job: Job) => {
    const applyUrl = job.job_url || job.applyLink || "";
    const cleanUrl = applyUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
    const appRecord =
      applicationsMap[job.id] || applicationsMap[applyUrl] || applicationsMap[cleanUrl];

    if (appRecord && appRecord.missingFields.length > 0) {
      setActiveMissingAppId(appRecord.id);
      setActiveMissingFields(appRecord.missingFields);
      setIsMissingFieldsModalOpen(true);
    } else if (selectedResume) {
      router.push(`/resumes/${selectedResume.id}?applicationId=${appRecord?.id || ""}`);
    }
  };

  const handleStageChange = async (savedJobId: string, nextStatus: JobStatus) => {
    await updateJobStatus(savedJobId, nextStatus);
    toast.success(`Stage updated to ${nextStatus.charAt(0).toUpperCase() + nextStatus.slice(1)}`);
  };

  const isLoading = isSavedLoading || (savedJobs.length > 0 && isAppsLoading);

  return (
    <DashboardLayout>
      <div className="p-4 sm:p-8 lg:p-10 pb-24 lg:pb-12 max-w-7xl mx-auto space-y-8">
        {/* Header Area */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-4 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2 text-blue-600 mb-1.5">
              <Bookmark className="w-4 h-4 fill-blue-600" />
              <span className="text-xs font-black uppercase tracking-widest">
                Job Opportunity Pipeline
              </span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight">
              Saved <span className="text-blue-600">Jobs</span>
            </h1>
            <p className="text-slate-500 font-medium text-xs sm:text-sm mt-1">
              View and track all bookmarked opportunities with live application status updates.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/jobs"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs transition-all shadow-md shadow-blue-600/20"
            >
              <Briefcase className="w-3.5 h-3.5" />
              <span>Search More Jobs</span>
            </Link>

            <Link
              href="/jobs/history"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs transition-all border border-slate-200 shadow-sm"
            >
              <span>Application Timeline</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>

        {/* Filter and Search Bar */}
        {savedJobs.length > 0 && (
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4 p-5 rounded-3xl bg-white border border-slate-200 shadow-sm">
            {/* Status Tabs */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
              {[
                { id: "all", label: "All Saved", count: savedJobs.length },
                { 
                  id: "saved", 
                  label: "Ready to Apply", 
                  count: normalizedJobs.filter(j => normalizeSavedJobStatusBucket(j.appStatus) === "saved").length 
                },
                { 
                  id: "in_progress", 
                  label: "In Progress / Interview", 
                  count: normalizedJobs.filter(j => normalizeSavedJobStatusBucket(j.appStatus) === "in_progress").length 
                },
                { 
                  id: "applied", 
                  label: "Applied / Closed", 
                  count: normalizedJobs.filter(j => normalizeSavedJobStatusBucket(j.appStatus) === "applied").length 
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setStatusFilter(tab.id as any)}
                  className={`px-4 py-2 rounded-2xl text-xs font-black transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                    statusFilter === tab.id
                      ? "bg-blue-600 text-white shadow-md shadow-blue-600/20"
                      : "bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/70"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                    statusFilter === tab.id ? "bg-white/20 text-white" : "bg-slate-200 text-slate-600"
                  }`}>
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>

            {/* Right: Search & Platform Dropdown */}
            <div className="flex flex-col sm:flex-row items-center gap-3">
              {/* Sort Selector */}
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="w-full sm:w-auto px-3.5 py-2 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="recent">Recently Saved</option>
                <option value="match">Best Match</option>
                <option value="company">Company A–Z</option>
              </select>

              {/* Platform Filter */}
              <select
                value={platformFilter}
                onChange={(e) => setPlatformFilter(e.target.value)}
                className="w-full sm:w-auto px-3.5 py-2 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="all">All Platforms</option>
                <option value="greenhouse">Greenhouse</option>
                <option value="lever">Lever</option>
                <option value="workable">Workable</option>
                <option value="wellfound">Wellfound</option>
              </select>

              {/* Search Query */}
              <div className="relative w-full sm:w-64">
                <SearchIcon className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Filter saved jobs..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>
        )}

        {/* Content Area */}
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-32 gap-4">
            <Loader2 className="w-10 h-10 text-blue-600 animate-spin" />
            <p className="text-slate-400 font-bold uppercase tracking-widest text-xs">
              Loading your saved opportunities...
            </p>
          </div>
        ) : savedJobs.length === 0 ? (
          /* Empty State */
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex flex-col items-center justify-center py-28 text-center bg-white rounded-[40px] border border-slate-200/80 shadow-sm p-10 max-w-2xl mx-auto"
          >
            <div className="w-20 h-20 rounded-3xl bg-blue-50 border border-blue-100 flex items-center justify-center mb-6 text-blue-600 shadow-md shadow-blue-600/10">
              <Bookmark className="w-10 h-10" />
            </div>
            <h3 className="text-2xl font-black text-slate-900 mb-2">No Saved Jobs Yet</h3>
            <p className="text-slate-500 max-w-md mb-8 font-medium text-sm leading-relaxed">
              When exploring positions on the Job Search page, click the heart icon on any job card to bookmark it here for later.
            </p>
            <Link
              href="/jobs"
              className="inline-flex items-center gap-2 px-8 py-4 rounded-2xl bg-blue-600 text-white font-black text-sm hover:bg-blue-700 shadow-xl shadow-blue-600/20 transition-all hover:scale-105 active:scale-95"
            >
              <Briefcase className="w-4 h-4" />
              <span>Explore Top Job Matches</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </motion.div>
        ) : filteredJobs.length === 0 ? (
          /* Zero filter matches */
          <div className="text-center py-20 bg-white rounded-3xl border border-slate-200 p-8 space-y-3">
            <SearchIcon className="w-10 h-10 text-slate-300 mx-auto" />
            <h4 className="text-lg font-black text-slate-900">No matching saved jobs found</h4>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Try adjusting your search terms or filter selection.
            </p>
            <button
              onClick={() => {
                setSearchQuery("");
                setStatusFilter("all");
                setPlatformFilter("all");
              }}
              className="px-5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          /* Saved Jobs Grid - Reusing JobCard Component */
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredJobs.map(({ savedJobId, savedStatus, job, appStatus }, index) => (
                <div key={savedJobId} className="flex flex-col gap-2">
                  <JobCard
                    job={job}
                    index={index}
                    applicationStatus={appStatus}
                    onApplyNow={() => handleOpenApplyModal(job)}
                    onResolveMissing={() => handleResolveMissing(job)}
                    matchSkills={selectedResume?.content?.skills || []}
                  />
                  {/* Quick Pipeline Stage Switcher */}
                  <div className="flex items-center justify-between gap-2 px-4 py-2 rounded-2xl bg-white border border-slate-200/80 text-xs">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                      Pipeline Stage
                    </span>
                    <select
                      value={savedStatus}
                      onChange={(e) => handleStageChange(savedJobId, e.target.value as JobStatus)}
                      aria-label={`Pipeline stage for ${job.title}`}
                      className="text-xs font-bold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 outline-none focus:border-blue-500 cursor-pointer"
                    >
                      {PIPELINE_STAGES.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Apply Modal (Manual vs AI Agent) */}
        <ApplyModal
          isOpen={isApplyModalOpen}
          onClose={() => setIsApplyModalOpen(false)}
          job={selectedApplyJob}
          selectedResume={selectedResume}
          onApplicationStarted={(appId, status) => {
            if (selectedApplyJob) {
              const applyUrl = selectedApplyJob.job_url || selectedApplyJob.applyLink || "";
              const cleanUrl = applyUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
              const optimistic = {
                id: appId,
                status: status || "queued",
                missingFields: [],
              };
              setApplicationsMap((prev) => ({
                ...prev,
                [selectedApplyJob.id]: optimistic,
                [applyUrl]: optimistic,
                [cleanUrl]: optimistic,
              }));
            }
            loadUserApplications();
          }}
        />

        {/* Missing Fields Resolution Modal */}
        <MissingFieldsModal
          isOpen={isMissingFieldsModalOpen}
          onClose={() => setIsMissingFieldsModalOpen(false)}
          applicationId={activeMissingAppId}
          missingFields={activeMissingFields}
          onSuccess={() => {
            loadUserApplications();
          }}
        />

        {/* Plan Selection & Upgrade Modal for Free Users */}
        <UpgradeModal
          isOpen={isUpgradeModalOpen}
          onClose={() => setIsUpgradeModalOpen(false)}
          targetTier="pro"
          featureContext="apply_required"
          reason="Free accounts cannot apply for jobs. Choose Job Hunter Pro or Career Accelerator to unlock manual and AI applications."
          returnPath={
            selectedApplyJob ? `/jobs/saved?openApplyModal=${selectedApplyJob.id}` : "/jobs/saved"
          }
        />
      </div>
    </DashboardLayout>
  );
}
