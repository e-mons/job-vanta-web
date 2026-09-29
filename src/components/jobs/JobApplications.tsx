"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { motion, AnimatePresence } from "framer-motion";
import { 
  Briefcase, 
  Clock, 
  CheckCircle2, 
  ExternalLink, 
  ChevronRight, 
  Search, 
  Calendar, 
  Building2, 
  MapPin, 
  Sparkles, 
  AlertTriangle, 
  Bot, 
  User, 
  Eye, 
  Loader2,
  DollarSign,
  RotateCcw,
  ArrowRight,
  X,
  ShieldCheck,
  FileText
} from "lucide-react";
import { format } from "date-fns";
import MissingFieldsModal from "./MissingFieldsModal";
import { toast } from "sonner";
import { FormFieldDefinition, getApplicationStatusMeta, mapToCanonicalStatus } from "@/services/automation/types";
import { useSubscriptionStore } from "@/store/useSubscription";
import { useAgentTrackerStore } from "@/store/useAgentTrackerStore";
import UpgradeModal from "@/components/shared/UpgradeModal";

interface Application {
  id: string;
  user_id: string;
  resume_id: string | null;
  status: string;
  created_at: string;
  updated_at?: string;
  metadata: any;
  resume_snapshot?: any;
  browserbase_session_id?: string | null;
  detected_fields?: FormFieldDefinition[];
  missing_fields?: FormFieldDefinition[];
  filled_fields?: Record<string, string>;
  application_type?: string;
  error_message?: string | null;
  resumes?: {
    id: string;
    title: string;
  };
}

export default function JobApplications() {
  const router = useRouter();
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeInspectorApp, setActiveInspectorApp] = useState<Application | null>(null);
  const [filterTab, setFilterTab] = useState<"all" | "in_progress" | "action_needed" | "ready_interview" | "manual">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [isRetrying, setIsRetrying] = useState(false);

  // Missing Fields Modal State
  const [isMissingModalOpen, setIsMissingModalOpen] = useState(false);
  const [missingModalFields, setMissingModalFields] = useState<FormFieldDefinition[]>([]);
  const [missingModalAppId, setMissingModalAppId] = useState<string | null>(null);

  // Subscription gating for Prepare Me
  const { getPlanTier } = useSubscriptionStore();
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);

  const supabase = createClient();

  const fetchApplications = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("job_applications")
        .select(`
          *,
          resumes (id, title)
        `)
        .order("created_at", { ascending: false });

      if (error) throw error;
      const apps = (data as Application[]) || [];
      setApplications(apps);
    } catch (err: any) {
      console.error("Error fetching applications:", err?.message || err);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    fetchApplications();
  }, [fetchApplications]);

  // Real-time synchronization for application status updates
  useEffect(() => {
    let channel: any = null;
    let isMounted = true;

    const setupRealtime = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user || !isMounted) return;

        channel = supabase
          .channel(`user-apps-hub-${user.id}-${Math.random().toString(36).substring(2, 7)}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "job_applications",
              filter: `user_id=eq.${user.id}`,
            },
            () => {
              if (isMounted) fetchApplications();
            }
          )
          .subscribe();
      } catch (e) {
        console.warn("[JobApplications] Realtime setup error:", e);
      }
    };

    setupRealtime();

    return () => {
      isMounted = false;
      if (channel) supabase.removeChannel(channel);
    };
  }, [supabase, fetchApplications]);

  // Filter applications by pipeline stage & search
  const filteredApps = useMemo(() => {
    return applications.filter((app) => {
      const canonical = mapToCanonicalStatus(app.status);
      const matchesSearch =
        !searchQuery ||
        app.metadata?.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        app.metadata?.company?.toLowerCase().includes(searchQuery.toLowerCase());

      if (!matchesSearch) return false;

      if (filterTab === "all") return true;
      if (filterTab === "in_progress") {
        return canonical === "queued" || canonical === "checking" || canonical === "applying";
      }
      if (filterTab === "action_needed") {
        return canonical === "needs_info" || canonical === "action_required" || canonical === "failed";
      }
      if (filterTab === "ready_interview") {
        return canonical === "submitted";
      }
      if (filterTab === "manual") {
        return app.application_type === "manual";
      }
      return true;
    });
  }, [applications, filterTab, searchQuery]);

  // Counts for pipeline tabs
  const tabCounts = useMemo(() => {
    let inProgress = 0;
    let actionNeeded = 0;
    let readyInterview = 0;
    let manual = 0;

    applications.forEach((app) => {
      const canonical = mapToCanonicalStatus(app.status);
      if (canonical === "queued" || canonical === "checking" || canonical === "applying") {
        inProgress++;
      } else if (canonical === "needs_info" || canonical === "action_required" || canonical === "failed") {
        actionNeeded++;
      } else if (canonical === "submitted") {
        readyInterview++;
      }
      if (app.application_type === "manual") {
        manual++;
      }
    });

    return {
      all: applications.length,
      in_progress: inProgress,
      action_needed: actionNeeded,
      ready_interview: readyInterview,
      manual: manual,
    };
  }, [applications]);

  const handleOpenMissingModal = (app: Application) => {
    setMissingModalAppId(app.id);
    setMissingModalFields(app.missing_fields || []);
    setIsMissingModalOpen(true);
  };

  const handleRetryApplication = async (app: Application) => {
    setIsRetrying(true);
    try {
      const res = await fetch("/api/jobs/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resumeId: app.resume_id,
          applicationType: "automated",
          jobMetadata: {
            title: app.metadata?.title,
            company: app.metadata?.company,
            applyLink: app.metadata?.applyLink || app.metadata?.job_url,
          },
        }),
      });

      if (!res.ok) throw new Error("Failed to retry application");

      toast.success("Application restarted! Jobvanta is checking requirements.");
      await fetchApplications();
    } catch (err: any) {
      toast.error(err.message || "Failed to retry application");
    } finally {
      setIsRetrying(false);
    }
  };

  const handleNavigateToInterviewPrep = (appId: string) => {
    router.push(`/applications/${appId}/prepare`);
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-3">
        <Loader2 className="w-10 h-10 text-blue-600 animate-spin" />
        <p className="text-slate-400 font-bold uppercase tracking-wider text-xs">Loading Applications...</p>
      </div>
    );
  }

  if (applications.length === 0) {
    return (
      <div className="text-center py-20 bg-white rounded-3xl border border-slate-200 shadow-sm max-w-xl mx-auto p-8 space-y-4">
        <div className="w-16 h-16 bg-blue-50 text-blue-600 rounded-3xl flex items-center justify-center mx-auto shadow-sm">
          <Briefcase className="w-8 h-8 text-blue-600" />
        </div>
        <h3 className="text-xl font-black text-slate-900">No Job Applications Yet</h3>
        <p className="text-slate-500 font-medium text-xs sm:text-sm max-w-sm mx-auto leading-relaxed">
          Find matching roles on the Job Search page. Apply with 1 click using AI Auto-Apply or apply manually!
        </p>
        <Link 
          href="/jobs" 
          className="inline-flex items-center gap-2 px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-black transition-all shadow-md shadow-blue-600/20 text-xs"
        >
          <span>Find Job Opportunities</span>
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      
      {/* 🚀 Filter and Search Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 p-3 sm:p-4 rounded-3xl bg-white border border-slate-200 shadow-sm">
        
        {/* Pipeline Stage Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0 scrollbar-none">
          {[
            { id: "all", label: "All", count: tabCounts.all },
            { id: "ready_interview", label: "Ready to Practice", count: tabCounts.ready_interview, highlight: true },
            { id: "in_progress", label: "In Progress", count: tabCounts.in_progress },
            { id: "action_needed", label: "Action Needed", count: tabCounts.action_needed, warning: tabCounts.action_needed > 0 },
            { id: "manual", label: "Manual", count: tabCounts.manual },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilterTab(tab.id as any)}
              className={`px-3.5 py-2 rounded-2xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-2 cursor-pointer ${
                filterTab === tab.id
                  ? "bg-blue-600 text-white shadow-sm"
                  : tab.warning
                  ? "bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200"
                  : "bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/70"
              }`}
            >
              <span>{tab.label}</span>
              <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${
                filterTab === tab.id 
                  ? "bg-white/20 text-white" 
                  : tab.warning 
                  ? "bg-amber-200 text-amber-900" 
                  : "bg-slate-200 text-slate-700"
              }`}>
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Quick Search */}
        <div className="relative min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search role or company..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:bg-white transition-all"
          />
        </div>
      </div>

      {/* 🎯 The Clean Applications Grid/List */}
      <div className="space-y-3">
        {filteredApps.map((app) => {
          const canonical = mapToCanonicalStatus(app.status);
          const statusMeta = getApplicationStatusMeta(canonical);
          const isAutomated = app.application_type === "automated";

          return (
            <div
              key={app.id}
              className="p-5 sm:p-6 rounded-3xl bg-white border border-slate-200/90 shadow-sm hover:border-blue-400 hover:shadow-md transition-all flex flex-col md:flex-row md:items-center justify-between gap-4 group"
            >
              {/* Left Column: Company & Role Details */}
              <div className="flex items-start gap-4 min-w-0">
                <div className={`w-12 h-12 rounded-2xl flex items-center justify-center font-black text-white text-base shrink-0 shadow-sm ${
                  canonical === "needs_info" ? "bg-amber-500" : isAutomated ? "bg-indigo-600" : "bg-blue-600"
                }`}>
                  {app.metadata?.company?.charAt(0) || "J"}
                </div>

                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-black text-slate-900 text-sm sm:text-base leading-tight truncate">
                      {app.metadata?.title || "Application"}
                    </h3>

                    {/* Auto Apply vs Manual Pill */}
                    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider ${
                      isAutomated 
                        ? "bg-indigo-50 text-indigo-700 border border-indigo-200" 
                        : "bg-slate-100 text-slate-600 border border-slate-200"
                    }`}>
                      {isAutomated ? <Bot className="w-3 h-3" /> : <User className="w-3 h-3" />}
                      <span>{isAutomated ? "Auto Apply" : "Manual"}</span>
                    </span>

                    {/* Platform Tag */}
                    {app.metadata?.platform && (
                      <span className="px-2 py-0.5 rounded-lg text-[10px] font-extrabold uppercase tracking-wider bg-slate-100 text-slate-500 border border-slate-200">
                        {app.metadata.platform}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 font-semibold">
                    <span className="flex items-center gap-1 font-bold text-slate-700">
                      <Building2 className="w-3.5 h-3.5 text-blue-600" />
                      {app.metadata?.company}
                    </span>
                    {app.metadata?.location && (
                      <span className="flex items-center gap-1 text-slate-400">
                        <MapPin className="w-3.5 h-3.5" />
                        {app.metadata.location}
                      </span>
                    )}
                    <span className="flex items-center gap-1 text-slate-400">
                      <Calendar className="w-3.5 h-3.5" />
                      Applied {format(new Date(app.created_at), "MMM d, yyyy")}
                    </span>
                  </div>
                </div>
              </div>

              {/* Right Column: Status & Primary Action Button */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100">
                
                {/* Canonical Status Badge */}
                <div className={`px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider border flex items-center gap-1.5 ${statusMeta.badgeBg} ${statusMeta.badgeText} ${statusMeta.badgeBorder}`}>
                  {canonical === "checking" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {canonical === "needs_info" && <AlertTriangle className="w-3.5 h-3.5 text-amber-600 animate-bounce" />}
                  {canonical === "queued" && <Sparkles className="w-3.5 h-3.5" />}
                  {canonical === "applying" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {canonical === "action_required" && <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />}
                  {canonical === "submitted" && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                  {canonical === "failed" && <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />}
                  <span>{statusMeta.label}</span>
                </div>

                {/* Primary Action Button */}
                {canonical === "submitted" && (
                  <button
                    onClick={() => handleNavigateToInterviewPrep(app.id)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-xs shadow-md shadow-blue-600/25 transition-all hover:scale-[1.01] active:scale-[0.99] cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-yellow-300" />
                    <span>Practice Interview</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}

                {canonical === "needs_info" && (
                  <button
                    onClick={() => handleOpenMissingModal(app)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs shadow-md shadow-amber-600/25 transition-all cursor-pointer animate-pulse"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Fill 1 Missing Detail</span>
                  </button>
                )}

                {(canonical === "checking" || canonical === "applying" || canonical === "queued") && (
                  <button
                    onClick={() => useAgentTrackerStore.getState().restore()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs shadow-md shadow-indigo-600/25 transition-all cursor-pointer"
                  >
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>View Live Tracker</span>
                  </button>
                )}

                {canonical === "failed" && (
                  <button
                    onClick={() => handleRetryApplication(app)}
                    disabled={isRetrying}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs shadow-md shadow-rose-600/25 transition-all cursor-pointer disabled:opacity-60"
                  >
                    <RotateCcw className={`w-3.5 h-3.5 ${isRetrying ? "animate-spin" : ""}`} />
                    <span>Retry Auto Apply</span>
                  </button>
                )}

                {/* Inspect Details Button */}
                <button
                  type="button"
                  onClick={() => setActiveInspectorApp(app)}
                  className="p-2.5 rounded-2xl border border-slate-200 text-slate-400 hover:text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                  title="View Application Details"
                >
                  <Eye className="w-4 h-4" />
                </button>

              </div>
            </div>
          );
        })}
      </div>

      {/* 📑 Slide-Over Inspector Drawer */}
      <AnimatePresence>
        {activeInspectorApp && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setActiveInspectorApp(null)}
              className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 cursor-pointer"
            />
            <motion.div
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 220 }}
              className="fixed right-0 top-0 bottom-0 w-full max-w-lg bg-white shadow-2xl z-50 overflow-y-auto p-6 space-y-6 cursor-default"
            >
              {/* Drawer Header */}
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-black">
                    {activeInspectorApp.metadata?.company?.charAt(0) || "J"}
                  </div>
                  <div>
                    <h3 className="font-black text-slate-900 text-base leading-tight">
                      {activeInspectorApp.metadata?.title}
                    </h3>
                    <p className="text-xs text-slate-500 font-bold">{activeInspectorApp.metadata?.company}</p>
                  </div>
                </div>

                <button
                  onClick={() => setActiveInspectorApp(null)}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Status Explanation Card */}
              {(() => {
                const canonical = mapToCanonicalStatus(activeInspectorApp.status);
                const meta = getApplicationStatusMeta(canonical);
                return (
                  <div className={`p-4 rounded-2xl border space-y-2.5 ${meta.badgeBg} ${meta.badgeBorder}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black uppercase tracking-wider text-slate-900">
                        {meta.label}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-400">
                        Updated {format(new Date(activeInspectorApp.updated_at || activeInspectorApp.created_at), "MMM d, h:mm a")}
                      </span>
                    </div>
                    <p className="text-xs text-slate-800 font-medium leading-relaxed">
                      {activeInspectorApp.error_message || meta.description}
                    </p>
                  </div>
                );
              })()}

              {/* Resume & Metadata */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <h4 className="text-[10px] font-black uppercase tracking-wider text-slate-400">Application Info</h4>
                
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 font-semibold">Resume Used:</span>
                  <span className="font-bold text-slate-900">
                    {activeInspectorApp.resumes?.title || "Profile Snapshot"}
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 font-semibold">Application Method:</span>
                  <span className="font-bold text-slate-900 capitalize">
                    {activeInspectorApp.application_type === "automated" ? "AI Autonomous Auto-Apply" : "Direct Manual"}
                  </span>
                </div>

                {activeInspectorApp.metadata?.applyLink && (
                  <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between text-xs">
                    <span className="text-slate-500 font-semibold">ATS Job Link:</span>
                    <a
                      href={activeInspectorApp.metadata.applyLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 font-bold hover:underline inline-flex items-center gap-1"
                    >
                      <span>Open Link</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>

              {/* Interview Practice Bridge */}
              <div className="p-5 rounded-2xl bg-gradient-to-br from-blue-600 via-indigo-600 to-purple-600 text-white shadow-xl shadow-blue-600/15 space-y-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-yellow-300" />
                  <h4 className="font-black text-sm">Prepare for this Interview</h4>
                </div>
                <p className="text-xs text-blue-100 font-medium leading-relaxed">
                  Practice questions tailored directly to {activeInspectorApp.metadata?.company || "this company"}&apos;s job description with our AI Voice & Text simulator.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveInspectorApp(null);
                    handleNavigateToInterviewPrep(activeInspectorApp.id);
                  }}
                  className="w-full py-3 px-4 rounded-xl bg-white text-blue-700 font-black text-xs hover:bg-blue-50 transition-all shadow-md cursor-pointer flex items-center justify-center gap-2"
                >
                  <span>Launch Interview Prep Studio</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Missing Fields Modal */}
      <MissingFieldsModal
        isOpen={isMissingModalOpen}
        onClose={() => setIsMissingModalOpen(false)}
        applicationId={missingModalAppId}
        missingFields={missingModalFields}
        onSuccess={() => {
          fetchApplications();
        }}
      />

      {/* Upgrade Modal */}
      <UpgradeModal
        isOpen={isUpgradeModalOpen}
        onClose={() => setIsUpgradeModalOpen(false)}
        targetTier="pro"
        featureContext="prepare_me"
        reason="Role-specific interview preparation is available with unlimited practice on Job Hunter Pro ($19/mo) and Career Accelerator ($49/mo). Upgrade to continue."
      />
    </div>
  );
}
