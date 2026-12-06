"use client";

import { create } from "zustand";
import { createClient } from "@/utils/supabase/client";
import { notifyJobSaved, notifyStatusChange } from "@/store/useNotificationStore";

export type JobPlatform = "greenhouse" | "lever" | "workable" | "wellfound";

export type CompatibilityVerdict = "Strong Match" | "Good Fit" | "Stretch Role" | "Low Match";

export interface JobCompatibilityAnalysis {
  overallScore: number;
  subScores: {
    skillsMatch: number;
    experienceMatch: number;
    roleAlignment: number;
    atsKeywordReadiness: number;
  };
  verdict: CompatibilityVerdict;
  matchedSkills: string[];
  missingSkills: string[];
  strengths: string[];
  gapRecommendations: string[];
  summary: string;
}

export interface JobCompatibilityCacheEntry {
  jobKey: string;
  resumeId: string;
  resumeTitle: string;
  cached: boolean;
  source?: "gemini" | "fallback";
  aiPaused?: boolean;
  analyzedAt: string;
  expiresAt?: string;
  analysis: JobCompatibilityAnalysis;
}

export interface Job {
  id: string;
  title: string;
  company: string;
  companyLogo?: string | null;
  company_logo?: string | null;
  companyDescription?: string | null;
  location: string;
  isRemote: boolean;
  salary: string | null;
  contactEmail?: string | null;
  applyLink: string;
  job_url?: string;
  source_url?: string | null;
  description: string;
  type: string;
  job_type?: string;
  employmentType?: string | null;
  experience_level?: string | null;
  source: string;
  platform?: JobPlatform | string;
  postedAt: string;
  fetched_at?: string;
  skills: string[];
  tags?: string[];
  match_score?: number | null;
  matchScore?: number | null;
  compatibilityVerdict?: CompatibilityVerdict | null;
  isAiScored?: boolean;
  applied_status?: string;
  saved_status?: boolean;
  responsibilities?: string[];
  qualifications?: string[];
  benefits?: string[];
}

export interface SavedJob {
  id: string;
  user_id: string;
  job_title: string;
  company_name: string;
  job_url: string | null;
  location: string | null;
  status: "saved" | "applied" | "interviewing" | "offered" | "rejected";
  notes?: string | null;
  metadata: Job | null;
  created_at: string;
  updated_at: string;
}

export type JobStatus = SavedJob["status"];

export interface SearchHistoryItem {
  id: string;
  search_query: string;
  location: string | null;
  created_at: string;
}

interface JobState {
  // Search state
  searchResults: Job[];
  searchQuery: string;
  locationFilter: string;
  selectedJob: Job | null;
  selectedPlatforms: JobPlatform[];
  isLoading: boolean;
  error: string | null;
  hasSearched: boolean;
  lastFetchedAt: string | null;
  isCachedResult: boolean;
  searchHistory: SearchHistoryItem[];

  // Saved jobs state
  savedJobs: SavedJob[];
  savedJobIds: Set<string>;
  isSavedLoading: boolean;

  // Compatibility cache
  compatibilityCache: Record<string, JobCompatibilityCacheEntry>;
  setCompatibilityResult: (cacheKey: string, entry: JobCompatibilityCacheEntry) => void;
  updateJobMatchScore: (jobId: string, score: number, verdict?: CompatibilityVerdict) => void;

  // Actions
  searchJobs: (query: string, location?: string, forceRefresh?: boolean) => Promise<void>;
  searchByResume: (
    skills: string[],
    filters?: {
      location?: string;
      radius?: string;
      isRemote?: boolean;
      jobType?: string;
      experienceLevel?: string;
      query?: string;
    },
    resumeId?: string,
    platforms?: JobPlatform[],
    query?: string,
    forceRefresh?: boolean
  ) => Promise<void>;
  fetchSearchHistory: () => Promise<void>;
  clearSearchHistory: () => Promise<void>;
  setSelectedPlatforms: (platforms: JobPlatform[]) => void;
  togglePlatform: (platform: JobPlatform) => void;
  saveJob: (job: Job) => Promise<void>;
  unsaveJob: (savedJobId: string) => Promise<void>;
  updateJobStatus: (savedJobId: string, status: JobStatus) => Promise<void>;
  fetchSavedJobs: () => Promise<void>;
  setSelectedJob: (job: Job | null) => void;
  setSearchQuery: (query: string) => void;
  setLocationFilter: (location: string) => void;
  setHasSearched: (val: boolean) => void;
  reset: () => void;
}

const DEFAULT_PLATFORMS: JobPlatform[] = ["greenhouse", "lever", "workable", "wellfound"];

export const useJobStore = create<JobState>()((set, get) => ({
  searchResults: [],
  searchQuery: "",
  locationFilter: "",
  selectedJob: null,
  selectedPlatforms: DEFAULT_PLATFORMS,
  isLoading: false,
  error: null,
  hasSearched: false,
  lastFetchedAt: null,
  isCachedResult: false,
  searchHistory: [],

  savedJobs: [],
  savedJobIds: new Set<string>(),
  isSavedLoading: false,

  compatibilityCache: {},
  setCompatibilityResult: (cacheKey, entry) =>
    set((state) => ({
      compatibilityCache: { ...state.compatibilityCache, [cacheKey]: entry },
    })),
  updateJobMatchScore: (jobId, score, verdict) =>
    set((state) => {
      const patchJob = (j: Job): Job =>
        j.id === jobId
          ? {
              ...j,
              match_score: score,
              matchScore: score,
              compatibilityVerdict: verdict ?? j.compatibilityVerdict,
              isAiScored: true,
            }
          : j;
      return {
        searchResults: state.searchResults.map(patchJob),
        selectedJob: state.selectedJob ? patchJob(state.selectedJob) : null,
      };
    }),

  setSelectedPlatforms: (platforms) => set({ selectedPlatforms: platforms }),
  
  togglePlatform: (platform) => {
    const current = get().selectedPlatforms;
    if (current.includes(platform)) {
      // Prevent unchecking the last platform
      if (current.length > 1) {
        set({ selectedPlatforms: current.filter((p) => p !== platform) });
      }
    } else {
      set({ selectedPlatforms: [...current, platform] });
    }
  },

  setSelectedJob: (job) => set({ selectedJob: job }),
  setSearchQuery: (query) => set({ searchQuery: query }),
  setLocationFilter: (location) => set({ locationFilter: location }),
  setHasSearched: (val) => set({ hasSearched: val }),

  searchJobs: async (query, location, forceRefresh = false) => {
    set({ isLoading: true, error: null, searchQuery: query, locationFilter: location || "" });
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 45000);

      const res = await fetch(`/api/jobs/search`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query,
          filters: { location },
          platforms: get().selectedPlatforms,
          forceRefresh: Boolean(forceRefresh),
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      let data: any;
      try {
        data = await res.json();
      } catch {
        throw new Error("The search service returned an unexpected response. Please try again.");
      }
      if (!res.ok) throw new Error(data?.error || "Search request failed");

      set({
        searchResults: data.jobs || [],
        isLoading: false,
        hasSearched: true,
        lastFetchedAt: data.fetchedAt || new Date().toISOString(),
        isCachedResult: Boolean(data.cached),
      });

      if (!data.cached) {
        get().fetchSearchHistory();
      }
    } catch (err) {
      set({ error: (err as Error).message, isLoading: false, hasSearched: true });
    }
  },

  searchByResume: async (skills, filters, resumeId, platforms, query, forceRefresh = false) => {
    set({ isLoading: true, error: null, hasSearched: true });
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 45000);

      const activePlatforms = platforms || get().selectedPlatforms;
      const q = query || filters?.query || "";

      const res = await fetch(`/api/jobs/search`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          resumeId,
          skills,
          filters,
          platforms: activePlatforms,
          query: q || undefined,
          forceRefresh: Boolean(forceRefresh),
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      let data: any;
      try {
        data = await res.json();
      } catch {
        throw new Error("The search service returned an unexpected response. Please try again.");
      }
      if (!res.ok) throw new Error(data?.error || "Resume search failed");

      set({
        searchResults: data.jobs || [],
        searchQuery: q || data.query || skills.join(", "),
        isLoading: false,
        lastFetchedAt: data.fetchedAt || new Date().toISOString(),
        isCachedResult: Boolean(data.cached),
      });

      if (!data.cached) {
        get().fetchSearchHistory();
      }
    } catch (err) {
      set({ error: (err as Error).message, isLoading: false });
    }
  },

  fetchSearchHistory: async () => {
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      const { data, error } = await supabase
        .from("job_search_history")
        .select("id, search_query, location, created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(8);
      if (!error && Array.isArray(data)) {
        // Deduplicate by query+location keeping most recent
        const seen = new Set<string>();
        const unique: SearchHistoryItem[] = [];
        for (const item of data) {
          const key = `${(item.search_query || "").toLowerCase()}|${(item.location || "").toLowerCase()}`;
          if (!seen.has(key) && item.search_query?.trim()) {
            seen.add(key);
            unique.push(item as SearchHistoryItem);
          }
        }
        set({ searchHistory: unique.slice(0, 6) });
      }
    } catch {
      // non-blocking
    }
  },

  clearSearchHistory: async () => {
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      await supabase.from("job_search_history").delete().eq("user_id", user.id);
      set({ searchHistory: [] });
    } catch {
      // non-blocking
    }
  },

  saveJob: async (job) => {
    try {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) throw new Error("You must be logged in to save jobs");

      const applyUrl = job.applyLink || job.job_url || "";

      // Check if already saved by URL or ID to prevent duplicates
      const existing = get().savedJobs.find(
        (sj) => (sj.job_url && sj.job_url === applyUrl) || (sj.metadata?.id && sj.metadata.id === job.id)
      );
      if (existing) return;

      const { data, error } = await supabase
        .from("saved_jobs")
        .insert({
          user_id: user.id,
          job_title: job.title,
          company_name: job.company,
          job_url: applyUrl,
          location: job.location,
          status: "saved",
          metadata: job as any,
        })
        .select()
        .single();

      if (error) throw error;

      // Also update saved_status in public.jobs if this job exists in jobs table
      if (job.id) {
        await supabase
          .from("jobs")
          .update({ saved_status: true })
          .eq("id", job.id)
          .eq("user_id", user.id);
      }

      set((state) => ({
        savedJobs: [data as SavedJob, ...state.savedJobs],
        savedJobIds: new Set([...state.savedJobIds, job.id, applyUrl]),
        searchResults: state.searchResults.map((j) =>
          j.id === job.id || (applyUrl && (j.applyLink === applyUrl || j.job_url === applyUrl))
            ? { ...j, saved_status: true }
            : j
        ),
      }));

      // Push a notification
      notifyJobSaved(job.title, job.company);
    } catch (err: any) {
      const msg = err?.message || err?.details || "Failed to save job";
      console.warn("[SavedJobs] Save error:", msg);
      set({ error: msg });
    }
  },

  unsaveJob: async (jobOrSavedJobId) => {
    try {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) return;

      // Match either saved_jobs.id, metadata.id, or job_url
      const jobToRemove = get().savedJobs.find(
        (j) =>
          j.id === jobOrSavedJobId ||
          j.metadata?.id === jobOrSavedJobId ||
          j.job_url === jobOrSavedJobId
      );

      const targetId = jobToRemove ? jobToRemove.id : jobOrSavedJobId;
      const originalJobId = jobToRemove?.metadata?.id || jobOrSavedJobId;
      const originalUrl = jobToRemove?.job_url || jobOrSavedJobId;

      const { error } = await supabase
        .from("saved_jobs")
        .delete()
        .eq("id", targetId)
        .eq("user_id", user.id);

      if (error) throw error;

      // Also update saved_status in public.jobs if applicable
      if (originalJobId) {
        await supabase
          .from("jobs")
          .update({ saved_status: false })
          .eq("id", originalJobId)
          .eq("user_id", user.id);
      }

      set((state) => {
        const newIds = new Set(state.savedJobIds);
        if (originalJobId) newIds.delete(originalJobId);
        if (originalUrl) newIds.delete(originalUrl);
        newIds.delete(targetId);

        return {
          savedJobs: state.savedJobs.filter((j) => j.id !== targetId),
          savedJobIds: newIds,
          searchResults: state.searchResults.map((j) =>
            j.id === originalJobId || (originalUrl && (j.applyLink === originalUrl || j.job_url === originalUrl))
              ? { ...j, saved_status: false }
              : j
          ),
        };
      });
    } catch (err: any) {
      const msg = err?.message || err?.details || "Failed to remove saved job";
      console.warn("[SavedJobs] Unsave error:", msg);
    }
  },

  updateJobStatus: async (savedJobId, status) => {
    try {
      const supabase = createClient();
      const jobToUpdate = get().savedJobs.find((j) => j.id === savedJobId);

      const { error } = await supabase
        .from("saved_jobs")
        .update({ status, updated_at: new Date().toISOString() })
        .eq("id", savedJobId);

      if (error) throw error;

      set((state) => ({
        savedJobs: state.savedJobs.map((j) =>
          j.id === savedJobId ? { ...j, status, updated_at: new Date().toISOString() } : j
        ),
      }));

      // Push notification for status change
      if (jobToUpdate) {
        notifyStatusChange(jobToUpdate.job_title, jobToUpdate.company_name, status);
      }
    } catch (err) {
      console.error("Error updating job status:", err);
      set({ error: (err as Error).message });
    }
  },

  fetchSavedJobs: async () => {
    set({ isSavedLoading: true });
    try {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const user = session?.user;

      if (!user) {
        set({ savedJobs: [], savedJobIds: new Set(), isSavedLoading: false });
        return;
      }

      let { data, error } = await supabase
        .from("saved_jobs")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

      // Handle transient clock-skew or JWT timing discrepancies between edge nodes
      if (
        error &&
        (error.code === "PGRST303" ||
          error.code === "PGRST301" ||
          (error as any).status === 401 ||
          error.message?.toLowerCase().includes("jwt"))
      ) {
        await new Promise((r) => setTimeout(r, 350));
        await supabase.auth.refreshSession().catch(() => {});
        const retry = await supabase
          .from("saved_jobs")
          .select("*")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false });
        data = retry.data;
        error = retry.error;
      }

      if (error) throw error;

      const jobs = (data as SavedJob[]) || [];
      const ids = new Set<string>();
      jobs.forEach((j) => {
        if (j.id) ids.add(j.id);
        if (j.metadata?.id) ids.add(j.metadata.id);
        if (j.job_url) ids.add(j.job_url);
      });

      set({ savedJobs: jobs, savedJobIds: ids, isSavedLoading: false });
    } catch (err: any) {
      const errorMsg =
        err?.message ||
        err?.details ||
        err?.hint ||
        (err ? JSON.stringify(err, Object.getOwnPropertyNames(err)) : "Unknown error");
      console.warn("[SavedJobs] Notice while loading saved jobs:", errorMsg);
      set({ isSavedLoading: false });
    }
  },

  reset: () => {
    set({
      searchResults: [],
      searchQuery: "",
      locationFilter: "",
      selectedJob: null,
      selectedPlatforms: DEFAULT_PLATFORMS,
      isLoading: false,
      error: null,
      hasSearched: false,
      lastFetchedAt: null,
      isCachedResult: false,
      searchHistory: [],
      savedJobs: [],
      savedJobIds: new Set(),
      isSavedLoading: false,
    });
  },
}));
