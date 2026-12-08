"use client";

import { useEffect, useState, Suspense, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { 
  Briefcase, 
  Search as SearchIcon, 
  Sparkles, 
  Loader2, 
  MapPin, 
  Globe, 
  ChevronDown,
  RefreshCw,
  Flame,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  FileText,
  X,
  Check,
  Plus,
  SlidersHorizontal,
  ExternalLink,
  RotateCcw
} from "lucide-react";
import JobCard from "@/components/jobs/JobCard";
import ResumeCompletenessSidebar from "@/components/jobs/ResumeCompletenessSidebar";
import ApplyModal from "@/components/jobs/ApplyModal";
import MissingFieldsModal from "@/components/jobs/MissingFieldsModal";
import { Skeleton } from "@/components/ui/Skeleton";
import { useJobStore, Job, JobPlatform } from "@/store/useJobStore";
import { useResumeStore, UserResume } from "@/store/useResumeStore";
import { createClient } from "@/utils/supabase/client";
import { useRouter, useSearchParams } from "next/navigation";
import DashboardLayout from "@/components/layouts/DashboardLayout";
import { toast } from "sonner";
import { useSubscriptionStore } from "@/store/useSubscription";
import UpgradeModal from "@/components/shared/UpgradeModal";
import { FormFieldDefinition } from "@/services/automation/browserbaseService";
import HTMLPreview from "@/components/builder/Preview/HTMLPreview";
import { computeResumeReadiness } from "@/utils/resumeHelpers";

const ALL_PLATFORMS: { id: JobPlatform; name: string }[] = [
  { id: "greenhouse", name: "Greenhouse" },
  { id: "lever", name: "Lever" },
  { id: "workable", name: "Workable" },
  { id: "wellfound", name: "Wellfound" },
];

type SortOption = "match" | "newest" | "salary";

function formatFreshnessLabel(iso: string | null, isCached: boolean): string {
  if (!iso) return "Live ATS Feed";
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  const ago = mins < 1 ? "just now" : mins < 60 ? `${mins}m ago` : `${Math.floor(mins / 60)}h ago`;
  return isCached ? `Cached • Updated ${ago}` : `Fresh ATS results • ${ago}`;
}

function JobsPageContent() {
  const { 
    searchResults, 
    isLoading, 
    error, 
    fetchSavedJobs, 
    searchByResume, 
    searchJobs,
    reset: resetJobs,
    selectedPlatforms,
    setSelectedPlatforms,
    hasSearched,
    lastFetchedAt,
    isCachedResult,
    searchHistory,
    fetchSearchHistory,
    clearSearchHistory,
  } = useJobStore();
  const { userResumes, fetchUserResumes } = useResumeStore();
  const { getPlanTier } = useSubscriptionStore();
  const planTier = getPlanTier();
  const router = useRouter();

  // Primary Search Inputs
  const [searchInput, setSearchInput] = useState("");
  const [locationInput, setLocationInput] = useState("");
  const [selectedResume, setSelectedResume] = useState<UserResume | null>(null);

  // Quick Filter States (All Types & All Levels by default so Senior/Junior/Contract jobs are never hidden)
  const [filterRemote, setFilterRemote] = useState(false);
  const [filterJobType, setFilterJobType] = useState("All Types");
  const [filterExperience, setFilterExperience] = useState("All Levels");
  const [filterRadius] = useState("25");
  const [sortBy, setSortBy] = useState<SortOption>("match");

  // Dropdown States
  const [isResumeDropdownOpen, setIsResumeDropdownOpen] = useState(false);
  const [isJobTypeDropdownOpen, setIsJobTypeDropdownOpen] = useState(false);
  const [isExperienceDropdownOpen, setIsExperienceDropdownOpen] = useState(false);
  const [isPlatformDropdownOpen, setIsPlatformDropdownOpen] = useState(false);
  const [isCompletenessDrawerOpen, setIsCompletenessDrawerOpen] = useState(false);

  // Application Tracking & Modals
  const [userApplicationsMap, setUserApplicationsMap] = useState<
    Record<string, { id: string; status: string; missingFields: FormFieldDefinition[] }>
  >({});
  const [selectedApplyJob, setSelectedApplyJob] = useState<Job | null>(null);
  const [isApplyModalOpen, setIsApplyModalOpen] = useState(false);

  const [activeMissingAppId, setActiveMissingAppId] = useState<string | null>(null);
  const [activeMissingFields, setActiveMissingFields] = useState<FormFieldDefinition[]>([]);
  const [isMissingFieldsModalOpen, setIsMissingFieldsModalOpen] = useState(false);

  // Upgrade Modal
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [upgradeTargetTier, setUpgradeTargetTier] = useState<'pro' | 'unlimited'>('pro');

  const searchParams = useSearchParams();
  const resumeIdParam = searchParams.get("resumeId");
  const triggerSearchParam = searchParams.get("triggerSearch");

  const supabase = createClient();
  const hasAutoSearchedRef = useRef(false);

  // Load user applications to reflect live status badges
  const loadUserApplications = useCallback(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: apps } = await supabase
        .from("job_applications")
        .select("id, status, metadata, missing_fields")
        .eq("user_id", user.id);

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
        setUserApplicationsMap(map);
      }
    } catch (err) {
      console.warn("[JobsPage] Error loading applications:", err);
    }
  }, [supabase]);

  useEffect(() => {
    fetchSavedJobs();
    fetchUserResumes();
    loadUserApplications();
    fetchSearchHistory();
  }, [fetchSavedJobs, fetchUserResumes, loadUserApplications, fetchSearchHistory]);

  // Real-time synchronization for active applications
  useEffect(() => {
    let channel: any = null;
    let isMounted = true;

    const setupRealtime = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user || !isMounted) return;

        const channelName = `user-job-apps-${user.id}-${Math.random().toString(36).substring(2, 9)}`;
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
              console.log("[JobsPage Realtime] Application update:", payload);
              loadUserApplications();
            }
          )
          .subscribe();

        channel = newChannel;
      } catch (e) {
        console.warn("[JobsPage Realtime] Setup error:", e);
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
    return Object.values(userApplicationsMap).some(
      (app) => app.status === "queued" || app.status === "detecting_fields" || app.status === "submitting"
    );
  }, [userApplicationsMap]);

  useEffect(() => {
    if (!hasActiveApplications) return;

    const interval = setInterval(() => {
      loadUserApplications();
    }, 2000);

    return () => clearInterval(interval);
  }, [hasActiveApplications, loadUserApplications]);

  useEffect(() => {
    const applyJobIdParam = searchParams.get('openApplyModal');
    const paymentStatus = searchParams.get('payment');
    if (applyJobIdParam && searchResults.length > 0) {
      const job = searchResults.find(j => j.id === applyJobIdParam);
      if (job) {
        (async () => {
          await useSubscriptionStore.getState().fetchSubscription();
          await useSubscriptionStore.getState().fetchUsage();
          if (paymentStatus === 'success') {
            toast.success('Subscription active! You can now apply for jobs.');
          }
          setSelectedApplyJob(job);
          setIsApplyModalOpen(true);
          // Clean URL to prevent re-opening on refresh
          const newUrl = new URL(window.location.href);
          newUrl.searchParams.delete('openApplyModal');
          newUrl.searchParams.delete('payment');
          window.history.replaceState({}, '', newUrl.toString());
        })();
      }
    }
  }, [searchParams, searchResults]);

  // The Core Search Execution Function
  const executeSearch = useCallback(async (
    resumeToUse: UserResume | null = selectedResume,
    queryStr: string = searchInput,
    locStr: string = locationInput,
    remoteBool: boolean = filterRemote,
    jobTypeStr: string = filterJobType,
    expStr: string = filterExperience,
    platformsOverride?: JobPlatform[],
    forceRefresh = false
  ) => {
    const activePlatforms = platformsOverride || selectedPlatforms;
    let loc = locStr;
    if (!loc || loc.trim().length === 0) {
      if (!remoteBool && resumeToUse?.content?.personalInfo?.location) {
        loc = resumeToUse.content.personalInfo.location;
      }
    }

    if (resumeToUse) {
      await searchByResume(
        resumeToUse.content?.skills || [],
        {
          location: loc,
          radius: filterRadius,
          isRemote: remoteBool,
          jobType: jobTypeStr === "All Types" ? undefined : jobTypeStr,
          experienceLevel: expStr === "All Levels" ? undefined : expStr,
          query: queryStr.trim() || undefined,
        },
        resumeToUse.id,
        activePlatforms,
        queryStr.trim() || undefined,
        forceRefresh
      );
    } else {
      await searchJobs(queryStr.trim() || "Software Engineer", loc, forceRefresh);
    }
  }, [selectedResume, searchInput, locationInput, filterRemote, filterJobType, filterExperience, filterRadius, selectedPlatforms, searchByResume, searchJobs]);

  // Step 1: Auto-select primary (or matched param) resume as soon as userResumes loads
  useEffect(() => {
    if (userResumes.length > 0 && !selectedResume) {
      const matched = resumeIdParam ? userResumes.find(r => r.id === resumeIdParam) : null;
      const primary = userResumes.find(r => r.is_primary) || userResumes[0];
      const initialResume = matched || primary;
      setSelectedResume(initialResume);
      if (initialResume.content?.personalInfo?.location && !locationInput) {
        setLocationInput(initialResume.content.personalInfo.location);
      }
    }
  }, [userResumes, selectedResume, resumeIdParam, locationInput]);

  // Step 2: Instant Auto-Feed on Mount: Search immediately once resume is available!
  useEffect(() => {
    if (selectedResume && !hasSearched && searchResults.length === 0 && !hasAutoSearchedRef.current) {
      hasAutoSearchedRef.current = true;
      executeSearch(selectedResume);
    }
  }, [selectedResume, hasSearched, searchResults.length, executeSearch]);

  // Handle explicit form search
  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    executeSearch();
  };

  // Switch Active Resume with 1 click & auto-refresh
  const handleSelectResume = (resume: UserResume) => {
    setSelectedResume(resume);
    setIsResumeDropdownOpen(false);
    if (resume.content?.personalInfo?.location && !locationInput) {
      setLocationInput(resume.content.personalInfo.location);
    }
    executeSearch(resume);
  };

  // Toggle platform & immediately re-run search with updated platform list
  const handleTogglePlatform = (platformId: JobPlatform) => {
    const current = selectedPlatforms;
    let next: JobPlatform[];
    if (current.includes(platformId)) {
      if (current.length <= 1) return;
      next = current.filter((p) => p !== platformId);
    } else {
      next = [...current, platformId];
    }
    setSelectedPlatforms(next);
    executeSearch(selectedResume, searchInput, locationInput, filterRemote, filterJobType, filterExperience, next, false);
  };

  // Reset Filters
  const handleResetFilters = () => {
    const allPlatforms: JobPlatform[] = ["greenhouse", "lever", "workable", "wellfound"];
    setSearchInput("");
    setLocationInput("");
    setFilterRemote(false);
    setFilterJobType("All Types");
    setFilterExperience("All Levels");
    setSortBy("match");
    setSelectedPlatforms(allPlatforms);
    executeSearch(selectedResume, "", "", false, "All Types", "All Levels", allPlatforms, false);
  };

  const isFreePlan = planTier === 'free';

  // Open the Apply Modal (Paid Subscription Required — free users are prompted to select a plan)
  const handleOpenApplyModal = (job: Job) => {
    setSelectedApplyJob(job);
    if (isFreePlan) {
      setUpgradeTargetTier('pro');
      setIsUpgradeModalOpen(true);
      return;
    }
    setIsApplyModalOpen(true);
  };

  // Handle Missing Fields Resolution
  const handleResolveMissingFields = (job: Job) => {
    const applyUrl = job.job_url || job.applyLink || "";
    const cleanUrl = applyUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
    const appInfo = userApplicationsMap[job.id] || userApplicationsMap[applyUrl] || userApplicationsMap[cleanUrl];

    if (appInfo && appInfo.missingFields.length > 0) {
      setActiveMissingAppId(appInfo.id);
      setActiveMissingFields(appInfo.missingFields);
      setIsMissingFieldsModalOpen(true);
    } else if (selectedResume) {
      router.push(`/resumes/${selectedResume.id}?applicationId=${appInfo?.id || ""}`);
    }
  };

  const resumeScore = useMemo(() => {
    if (!selectedResume) return 0;
    if (typeof selectedResume.ats_score === "number" && selectedResume.ats_score > 0) {
      return selectedResume.ats_score;
    }
    return computeResumeReadiness(selectedResume.content).score;
  }, [selectedResume]);

  const displayedJobs = useMemo(() => {
    const list = [...searchResults];
    if (sortBy === "newest") {
      list.sort(
        (a, b) =>
          new Date(b.fetched_at || b.postedAt || 0).getTime() -
          new Date(a.fetched_at || a.postedAt || 0).getTime()
      );
    } else if (sortBy === "salary") {
      list.sort((a, b) => {
        const aHas = a.salary ? 1 : 0;
        const bHas = b.salary ? 1 : 0;
        if (bHas !== aHas) return bHas - aHas;
        return (b.match_score ?? -1) - (a.match_score ?? -1);
      });
    } else {
      list.sort((a, b) => (b.match_score ?? -1) - (a.match_score ?? -1));
    }
    return list;
  }, [searchResults, sortBy]);

  const handleUpgradePrompt = () => {
    setUpgradeTargetTier(planTier === 'free' ? 'pro' : 'unlimited');
    setIsUpgradeModalOpen(true);
  };

  const hasActiveFilters = filterRemote || filterJobType !== "All Types" || filterExperience !== "All Levels" || searchInput.trim().length > 0 || locationInput.trim().length > 0 || selectedPlatforms.length < 4;

  return (
    <DashboardLayout>
      <div className="p-4 sm:p-8 lg:p-10 pb-24 lg:pb-16 max-w-7xl mx-auto space-y-8">
        
        {/* Sleek Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-blue-600 mb-1.5">
              <Sparkles className="w-4 h-4 text-blue-600 animate-pulse" />
              <span className="text-[11px] font-black uppercase tracking-widest">
                AI Job Discovery & 1-Tap Applications
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black text-slate-900 tracking-tight">
              {selectedResume ? (
                <>Top Matches for <span className="text-blue-600">{selectedResume.title}</span></>
              ) : (
                <>Discover Your Next <span className="text-blue-600">Career Move</span></>
              )}
            </h1>
            <p className="text-slate-500 font-medium text-xs sm:text-sm mt-0.5">
              Verified live roles indexed across Greenhouse, Lever, Workable, and Wellfound.
            </p>
          </div>

          {/* Quick Resume Score Badge Button (Opens Drawer without stealing page columns) */}
          {selectedResume && (
            <button
              onClick={() => setIsCompletenessDrawerOpen(true)}
              className="inline-flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-white border border-slate-200/90 shadow-sm hover:border-blue-400 hover:shadow-md transition-all self-start sm:self-auto group cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <div className={`w-2.5 h-2.5 rounded-full ${resumeScore >= 80 ? "bg-emerald-500" : resumeScore >= 50 ? "bg-amber-500" : "bg-rose-500"}`} />
                <span className="text-xs font-bold text-slate-700">Resume Strength:</span>
                <span className="text-xs font-black text-blue-600">{resumeScore}%</span>
              </div>
              <span className="text-[11px] font-bold text-slate-400 group-hover:text-blue-600 transition-colors">
                View Checklist &rarr;
              </span>
            </button>
          )}
        </div>

        {/* 🚀 THE "GOOGLE-SIMPLE" SEARCH CONSOLE (Single Unified Bar) */}
        <div className="relative z-30">
          <form 
            onSubmit={handleSearchSubmit}
            className="p-2 sm:p-2.5 rounded-3xl bg-white border border-slate-200 shadow-xl shadow-slate-200/40 space-y-2 transition-all hover:border-blue-300"
          >
            {/* Top Bar: Input Fields Row */}
            <div className="flex flex-col lg:flex-row items-stretch gap-2">
              
              {/* Keyword / Title Input */}
              <div className="flex-1 flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-50/70 border border-slate-100 hover:bg-white focus-within:bg-white focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100 transition-all">
                <SearchIcon className="w-5 h-5 text-slate-400 shrink-0" />
                <input
                  type="text"
                  placeholder="Job title, skills, or company (e.g. React Developer)..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="w-full bg-transparent text-sm font-bold text-slate-800 placeholder:text-slate-400 outline-none"
                />
                {searchInput && (
                  <button 
                    type="button" 
                    onClick={() => setSearchInput("")} 
                    className="text-slate-400 hover:text-slate-600 p-1"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Location Input */}
              <div className="w-full lg:w-64 flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-50/70 border border-slate-100 hover:bg-white focus-within:bg-white focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100 transition-all">
                <MapPin className="w-5 h-5 text-slate-400 shrink-0" />
                <input
                  type="text"
                  placeholder="Location or Remote..."
                  value={locationInput}
                  onChange={(e) => setLocationInput(e.target.value)}
                  className="w-full bg-transparent text-sm font-bold text-slate-800 placeholder:text-slate-400 outline-none"
                />
                {locationInput && (
                  <button 
                    type="button" 
                    onClick={() => setLocationInput("")} 
                    className="text-slate-400 hover:text-slate-600 p-1"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Active Resume Selector Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsResumeDropdownOpen(!isResumeDropdownOpen)}
                  className="w-full lg:w-60 flex items-center justify-between gap-2 px-4 py-3 rounded-2xl bg-blue-50/70 hover:bg-blue-100/80 border border-blue-200/80 text-blue-900 transition-all font-bold text-xs cursor-pointer select-none"
                >
                  <div className="flex items-center gap-2 truncate">
                    <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                    <span className="truncate">
                      {selectedResume ? selectedResume.title : "Select Resume"}
                    </span>
                  </div>
                  <ChevronDown className={`w-4 h-4 text-blue-600 shrink-0 transition-transform ${isResumeDropdownOpen ? "rotate-180" : ""}`} />
                </button>

                {/* Dropdown Menu */}
                <AnimatePresence>
                  {isResumeDropdownOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 8, scale: 0.98 }}
                      className="absolute left-0 lg:right-0 lg:left-auto top-full mt-2 w-72 sm:w-80 bg-white rounded-2xl border border-slate-200 shadow-2xl p-2 z-50 space-y-1"
                    >
                      <div className="px-3 py-2 text-[10px] font-black uppercase tracking-wider text-slate-400 border-b border-slate-100">
                        Match Jobs To Resume:
                      </div>

                      {userResumes.map((resume) => {
                        const isCurrent = selectedResume?.id === resume.id;
                        return (
                          <button
                            key={resume.id}
                            type="button"
                            onClick={() => handleSelectResume(resume)}
                            className={`w-full flex items-center gap-3 p-2 rounded-xl text-left transition-colors border ${
                              isCurrent ? "bg-blue-50 border-blue-200" : "bg-white border-transparent hover:bg-slate-50 hover:border-slate-200"
                            }`}
                          >
                            <div className="w-12 h-16 rounded overflow-hidden relative shrink-0 border border-slate-200 bg-white">
                              <div className="absolute top-0 left-1/2 -translate-x-1/2 origin-top scale-[0.055] w-[210mm] h-[297mm] pointer-events-none">
                                <HTMLPreview 
                                  data={resume.content} 
                                  templateId={resume.template_id || 'modern'} 
                                />
                              </div>
                            </div>
                            <div className="flex flex-col flex-1 overflow-hidden">
                              <span className={`text-xs font-bold truncate ${isCurrent ? "text-blue-700" : "text-slate-700"}`}>
                                {resume.title || "Untitled Resume"}
                              </span>
                              <span className="text-[10px] text-slate-400 font-medium truncate mt-0.5">
                                {resume.content?.skills?.slice(0, 4).join(', ') || 'No skills listed'}
                              </span>
                            </div>
                            {isCurrent && (
                              <div className="w-5 h-5 rounded-full bg-blue-600 flex items-center justify-center shrink-0">
                                <Check className="w-3 h-3 text-white" />
                              </div>
                            )}
                          </button>
                        );
                      })}

                      <div className="pt-1 border-t border-slate-100 mt-1">
                        <Link
                          href="/builder"
                          className="flex items-center gap-2 px-3 py-2 text-xs font-bold text-blue-600 hover:bg-blue-50 rounded-xl transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Create New Resume</span>
                        </Link>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={isLoading}
                className="flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-black text-sm shadow-md shadow-blue-600/25 transition-all hover:scale-[1.01] active:scale-[0.99] disabled:opacity-70 cursor-pointer shrink-0"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Searching...</span>
                  </>
                ) : (
                  <>
                    <SearchIcon className="w-4 h-4" />
                    <span>Find Jobs</span>
                  </>
                )}
              </button>
            </div>

            {/* Bottom Bar: 1-Click Quick Filter Pills */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 px-1 border-t border-slate-100/80">
              
              <div className="flex flex-wrap items-center gap-2">
                
                {/* Remote Only 1-Click Toggle */}
                <button
                  type="button"
                  onClick={() => {
                    const nextVal = !filterRemote;
                    setFilterRemote(nextVal);
                    executeSearch(selectedResume, searchInput, locationInput, nextVal, filterJobType, filterExperience);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer select-none border ${
                    filterRemote 
                      ? "bg-blue-600 text-white border-blue-600 shadow-sm shadow-blue-600/20" 
                      : "bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Remote Only</span>
                </button>

                {/* Job Type Dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setIsJobTypeDropdownOpen(!isJobTypeDropdownOpen);
                      setIsExperienceDropdownOpen(false);
                      setIsPlatformDropdownOpen(false);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer select-none border ${
                      filterJobType !== "All Types"
                        ? "bg-blue-50 text-blue-700 border-blue-300"
                        : "bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    <Briefcase className="w-3.5 h-3.5 text-slate-400" />
                    <span>{filterJobType}</span>
                    <ChevronDown className="w-3 h-3 text-slate-400" />
                  </button>

                  <AnimatePresence>
                    {isJobTypeDropdownOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 6 }}
                        className="absolute left-0 top-full mt-1.5 w-44 bg-white rounded-2xl border border-slate-200 shadow-xl p-1.5 z-50 space-y-0.5"
                      >
                        {["All Types", "Full-time", "Part-time", "Contract", "Internship"].map((type) => (
                          <button
                            key={type}
                            type="button"
                            onClick={() => {
                              setFilterJobType(type);
                              setIsJobTypeDropdownOpen(false);
                              executeSearch(selectedResume, searchInput, locationInput, filterRemote, type, filterExperience);
                            }}
                            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                              filterJobType === type ? "bg-blue-50 text-blue-600" : "text-slate-600 hover:bg-slate-50"
                            }`}
                          >
                            <span>{type}</span>
                            {filterJobType === type && <Check className="w-3.5 h-3.5 text-blue-600" />}
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Experience Level Dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setIsExperienceDropdownOpen(!isExperienceDropdownOpen);
                      setIsJobTypeDropdownOpen(false);
                      setIsPlatformDropdownOpen(false);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer select-none border ${
                      filterExperience !== "All Levels"
                        ? "bg-blue-50 text-blue-700 border-blue-300"
                        : "bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    <span>{filterExperience}</span>
                    <ChevronDown className="w-3 h-3 text-slate-400" />
                  </button>

                  <AnimatePresence>
                    {isExperienceDropdownOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 6 }}
                        className="absolute left-0 top-full mt-1.5 w-44 bg-white rounded-2xl border border-slate-200 shadow-xl p-1.5 z-50 space-y-0.5"
                      >
                        {["All Levels", "Entry-level", "Mid-level", "Senior-level", "Executive"].map((level) => (
                          <button
                            key={level}
                            type="button"
                            onClick={() => {
                              setFilterExperience(level);
                              setIsExperienceDropdownOpen(false);
                              executeSearch(selectedResume, searchInput, locationInput, filterRemote, filterJobType, level);
                            }}
                            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                              filterExperience === level ? "bg-blue-50 text-blue-600" : "text-slate-600 hover:bg-slate-50"
                            }`}
                          >
                            <span>{level}</span>
                            {filterExperience === level && <Check className="w-3.5 h-3.5 text-blue-600" />}
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Platform Selector Dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlatformDropdownOpen(!isPlatformDropdownOpen);
                      setIsJobTypeDropdownOpen(false);
                      setIsExperienceDropdownOpen(false);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer select-none border ${
                      selectedPlatforms.length < 4
                        ? "bg-indigo-50 text-indigo-700 border-indigo-300"
                        : "bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    <span>Platforms ({selectedPlatforms.length})</span>
                    <ChevronDown className="w-3 h-3 text-slate-400" />
                  </button>

                  <AnimatePresence>
                    {isPlatformDropdownOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 6 }}
                        className="absolute left-0 top-full mt-1.5 w-56 bg-white rounded-2xl border border-slate-200 shadow-xl p-2 z-50 space-y-1"
                      >
                        <div className="px-2 py-1 text-[10px] font-black uppercase text-slate-400">
                          Included Job Boards:
                        </div>
                        {ALL_PLATFORMS.map((platform) => {
                          const isActive = selectedPlatforms.includes(platform.id);
                          return (
                            <button
                              key={platform.id}
                              type="button"
                              onClick={() => {
                                handleTogglePlatform(platform.id);
                              }}
                              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold transition-colors ${
                                isActive ? "bg-slate-50 text-slate-900" : "text-slate-400 hover:bg-slate-50"
                              }`}
                            >
                              <span>{platform.name}</span>
                              <div className={`w-4 h-4 rounded-md border flex items-center justify-center ${
                                isActive ? "bg-blue-600 border-blue-600 text-white" : "border-slate-300 bg-white"
                              }`}>
                                {isActive && <Check className="w-3 h-3" />}
                              </div>
                            </button>
                          );
                        })}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

              </div>

              {/* Reset All Filters Pill (Only shown if modified) */}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-500 hover:text-rose-600 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset Filters</span>
                </button>
              )}

            </div>

            {/* Recent Search History Chips */}
            {searchHistory.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-2 px-1 border-t border-slate-100/80">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 mr-1">
                  Recent:
                </span>
                {searchHistory.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      const loc = item.location && item.location !== "Remote" ? item.location : "";
                      const isRem = item.location === "Remote";
                      setSearchInput(item.search_query);
                      setLocationInput(loc);
                      setFilterRemote(isRem);
                      executeSearch(selectedResume, item.search_query, loc, isRem, filterJobType, filterExperience);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-blue-700 border border-slate-200 hover:border-blue-200 text-[11px] font-bold transition-colors"
                  >
                    {item.search_query}
                    {item.location ? ` • ${item.location}` : ""}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => clearSearchHistory()}
                  className="ml-auto text-[11px] font-bold text-slate-400 hover:text-rose-600 transition-colors"
                >
                  Clear
                </button>
              </div>
            )}
          </form>
        </div>

        {/* 🌟 Compact Interview Prep Bridge Banner */}
        <div className="bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 rounded-3xl p-4 sm:p-5 text-white shadow-xl shadow-blue-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-white shrink-0 border border-white/20">
              <Flame className="w-5 h-5 text-yellow-300" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black tracking-tight text-white flex items-center gap-2">
                Found a job you like? Get ready to ace the interview!
              </h3>
              <p className="text-xs text-blue-100 font-medium">
                Practice tailored job questions and get instant AI feedback before real interviews.
              </p>
            </div>
          </div>
          <Link
            href="/applications"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white text-blue-700 hover:bg-blue-50 text-xs font-black shadow-md transition-all shrink-0 hover:scale-[1.02] active:scale-[0.98]"
          >
            <span>Practice Interview Now</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* 🎯 SPACIOUS RESULTS SECTION (100% Full Width, 3-Column Grid) */}
        <div className="space-y-6">
          
          {/* Results Summary Header Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 sm:p-5 rounded-3xl bg-white border border-slate-200/90 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-xl bg-blue-50 text-blue-600 border border-blue-100">
                <Flame className="w-4 h-4 text-blue-600" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-black text-slate-900 leading-tight">
                  Top Opportunities ({displayedJobs.length})
                </h2>
                <p className="text-xs text-slate-500 font-medium">
                  {selectedResume ? (
                    <>Ranked by match fit with <span className="font-bold text-slate-700">{selectedResume.title}</span></>
                  ) : (
                    "Live opportunities ready for application"
                  )}
                  <span className="mx-1.5 text-slate-300">•</span>
                  <span className="text-slate-400">{formatFreshnessLabel(lastFetchedAt, isCachedResult)}</span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Sort Selector */}
              <div className="inline-flex items-center rounded-xl bg-slate-100 p-0.5 border border-slate-200">
                {(
                  [
                    { id: "match", label: "Best Match" },
                    { id: "newest", label: "Newest" },
                    { id: "salary", label: "Salary Listed" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSortBy(opt.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                      sortBy === opt.id
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                onClick={() =>
                  executeSearch(
                    selectedResume,
                    searchInput,
                    locationInput,
                    filterRemote,
                    filterJobType,
                    filterExperience,
                    selectedPlatforms,
                    true
                  )
                }
                disabled={isLoading}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold transition-all border border-slate-200 cursor-pointer"
                title="Force a fresh live search across ATS boards"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
                <span>Refresh Live</span>
              </button>
            </div>
          </div>

          {/* Loading State: 6 Smooth Skeleton Cards */}
          {isLoading && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="p-6 rounded-3xl bg-white border border-slate-200/80 shadow-sm h-[320px] flex flex-col justify-between">
                  <div className="flex items-center gap-3">
                    <Skeleton className="w-12 h-12 rounded-2xl bg-slate-100" />
                    <div className="space-y-2 flex-1">
                      <Skeleton className="w-24 h-4 bg-slate-100" />
                      <Skeleton className="w-16 h-3 bg-slate-100" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Skeleton className="w-3/4 h-5 bg-slate-100" />
                    <Skeleton className="w-1/2 h-4 bg-slate-100" />
                  </div>
                  <Skeleton className="w-full h-10 rounded-xl bg-slate-100" />
                </div>
              ))}
            </div>
          )}

          {/* Error State */}
          {error && !isLoading && (
            <div className="text-center py-16 bg-rose-50 rounded-3xl border border-rose-100 p-6 space-y-3">
              <p className="text-rose-600 font-bold text-sm">{error}</p>
              <button 
                onClick={() => executeSearch()}
                className="px-6 py-2.5 rounded-xl bg-rose-600 text-white font-bold text-xs hover:bg-rose-700 transition-colors shadow-md shadow-rose-600/20"
              >
                Try Again
              </button>
            </div>
          )}

          {/* Results Grid (Full Width) */}
          {!isLoading && displayedJobs.length > 0 && (
            <div className="space-y-8">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {displayedJobs.map((job, index) => {
                  const applyUrl = job.job_url || job.applyLink || "";
                  const cleanUrl = applyUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
                  const appTracking = userApplicationsMap[job.id] || userApplicationsMap[applyUrl] || userApplicationsMap[cleanUrl];
                  const liveStatus = appTracking?.status || job.applied_status || "not_applied";

                  return (
                    <JobCard
                      key={job.id || `${job.title}-${index}`}
                      job={job}
                      index={index}
                      applicationStatus={liveStatus}
                      onApplyNow={() => handleOpenApplyModal(job)}
                      onResolveMissing={() => handleResolveMissingFields(job)}
                      isLocked={isFreePlan}
                      onUpgradeClick={() => handleOpenApplyModal(job)}
                      matchSkills={selectedResume?.content?.skills || []}
                    />
                  );
                })}
              </div>

              {/* Pro Upgrade Promotion Banner */}
              {planTier === 'free' && (
                <div className="p-6 sm:p-7 rounded-3xl bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 border border-blue-500/20 flex flex-col sm:flex-row items-center justify-between gap-5 shadow-xl text-white">
                  <div>
                    <h4 className="text-lg font-black mb-1">
                      Subscribe to Apply for Jobs — Up to 35 AI Applies Daily
                    </h4>
                    <p className="text-xs text-blue-100 font-medium">
                      Choose Job Hunter Pro ($19/mo for 10 AI + 20 manual applies/day) or Career Accelerator ($49/mo for 35 AI + unlimited manual applies).
                    </p>
                  </div>
                  <button
                    onClick={handleUpgradePrompt}
                    className="px-6 py-3.5 rounded-2xl bg-white text-blue-700 font-black text-xs hover:bg-blue-50 transition-all shrink-0 shadow-md cursor-pointer hover:scale-105 active:scale-95"
                  >
                    Choose a Plan
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Empty State: Zero Results (Only after a search ran) */}
          {!isLoading && !error && hasSearched && searchResults.length === 0 && (
            <div className="text-center py-20 bg-white rounded-3xl border border-slate-200 p-8 space-y-4">
              <div className="w-14 h-14 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center mx-auto">
                <SearchIcon className="w-7 h-7" />
              </div>
              <h3 className="text-lg font-black text-slate-800">No jobs found for this search</h3>
              <p className="text-slate-500 text-xs max-w-md mx-auto">
                We queried Greenhouse, Lever, Workable, and Wellfound. Try resetting your search query or location to see more opportunities.
              </p>
              <button
                onClick={handleResetFilters}
                className="px-5 py-2.5 rounded-xl bg-blue-600 text-white font-bold text-xs hover:bg-blue-700 transition-colors shadow-md shadow-blue-600/20 cursor-pointer"
              >
                Reset Filters & Search Again
              </button>
            </div>
          )}

          {/* Empty State: No Resumes Yet */}
          {userResumes.length === 0 && (
            <div className="p-6 rounded-3xl bg-amber-50/70 border border-amber-200 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-black text-amber-900">Unlock Tailored AI Match Scores</h4>
                  <p className="text-xs text-amber-700 font-medium">
                    Build your resume in 2 minutes to score jobs directly against your background.
                  </p>
                </div>
              </div>
              <Link
                href="/builder"
                className="px-4 py-2.5 rounded-xl bg-amber-600 text-white text-xs font-black hover:bg-amber-700 transition-colors shrink-0 shadow-sm"
              >
                Create Resume
              </Link>
            </div>
          )}

        </div>

        {/* 📑 SLIDE-OVER DRAWER: Resume Completeness & Recent Activity */}
        <AnimatePresence>
          {isCompletenessDrawerOpen && (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setIsCompletenessDrawerOpen(false)}
                className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 cursor-pointer"
              />
              <motion.div
                initial={{ x: "100%" }}
                animate={{ x: 0 }}
                exit={{ x: "100%" }}
                transition={{ type: "spring", damping: 25, stiffness: 220 }}
                className="fixed right-0 top-0 bottom-0 w-full max-w-md bg-white shadow-2xl z-50 overflow-y-auto p-6 space-y-6"
              >
                <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-blue-600" />
                    <h3 className="font-black text-slate-900 text-base">Resume Strength & Activity</h3>
                  </div>
                  <button
                    onClick={() => setIsCompletenessDrawerOpen(false)}
                    className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <ResumeCompletenessSidebar resume={selectedResume} />
              </motion.div>
            </>
          )}
        </AnimatePresence>

        {/* Apply Options Modal (Manual vs AI Agent) */}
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
              setUserApplicationsMap((prev) => ({
                ...prev,
                [selectedApplyJob.id]: optimistic,
                [applyUrl]: optimistic,
                [cleanUrl]: optimistic,
              }));
            }
            loadUserApplications();
          }}
        />

        {/* Inline Missing Fields Modal */}
        <MissingFieldsModal
          isOpen={isMissingFieldsModalOpen}
          onClose={() => setIsMissingFieldsModalOpen(false)}
          applicationId={activeMissingAppId}
          missingFields={activeMissingFields}
          onSuccess={() => {
            loadUserApplications();
          }}
        />

        {/* Upgrade Modal */}
        <UpgradeModal
          isOpen={isUpgradeModalOpen}
          onClose={() => setIsUpgradeModalOpen(false)}
          targetTier={upgradeTargetTier}
          featureContext={isFreePlan ? 'apply_required' : 'ai_apply_limit'}
          reason={
            isFreePlan
              ? "Free accounts cannot apply for jobs. Choose Job Hunter Pro or Career Accelerator to unlock manual and AI applications."
              : "Upgrade to Career Accelerator for 35 AI auto-applies/day, unlimited manual applies, and unlimited resumes."
          }
          returnPath={selectedApplyJob ? `/jobs?openApplyModal=${selectedApplyJob.id}` : '/jobs'}
        />
      </div>
    </DashboardLayout>
  );
}

export default function JobsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50 flex items-center justify-center"><Skeleton className="w-32 h-32 rounded-full" /></div>}>
      <JobsPageContent />
    </Suspense>
  );
}
