"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { motion, AnimatePresence } from "framer-motion";
import {
  Briefcase,
  CheckCircle2,
  ExternalLink,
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
  RotateCcw,
  ArrowRight,
  X,
  ShieldCheck,
  FileCheck2,
  Plus,
  Download,
  LayoutList,
  Kanban,
  Archive,
  ArchiveRestore,
  Trash2,
  Mail,
  StickyNote,
  BellRing,
  Save,
  DollarSign,
} from "lucide-react";
import { format } from "date-fns";
import MissingFieldsModal from "./MissingFieldsModal";
import UpgradeModal from "@/components/shared/UpgradeModal";
import { useSubscriptionStore } from "@/store/useSubscription";
import { toast } from "sonner";
import {
  FormFieldDefinition,
  getApplicationStatusMeta,
  mapToCanonicalStatus,
  AutomationExecutionLog,
  SubmissionReceipt,
} from "@/services/automation/types";
import { buildSubmissionReceiptBadges } from "@/services/automation/trackerHelpers";
import { useAgentTrackerStore } from "@/store/useAgentTrackerStore";
import { useResumeStore } from "@/store/useResumeStore";
import {
  CRM_STAGE_LIST,
  CRM_STAGES,
  CrmStage,
  ApplicationSortKey,
  normalizeCrmStage,
  getCrmStageMeta,
  getNextCrmStage,
  computeCrmAnalytics,
  getFollowUpState,
  sortApplications,
  buildApplicationsCsv,
} from "@/utils/applicationCrmHelpers";

interface Application {
  id: string;
  user_id: string;
  resume_id: string | null;
  status: string;
  created_at: string;
  updated_at?: string;
  submitted_at?: string | null;
  confirmation_text?: string | null;
  submission_receipt?: SubmissionReceipt | Record<string, any> | null;
  execution_logs?: Array<Partial<AutomationExecutionLog>> | null;
  crm_stage?: string | null;
  notes?: string | null;
  next_interview_at?: string | null;
  follow_up_at?: string | null;
  recruiter_name?: string | null;
  recruiter_email?: string | null;
  salary_offered?: string | null;
  archived_at?: string | null;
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

type FilterTab =
  | "all"
  | "interviews"
  | "offers"
  | "in_progress"
  | "action_needed"
  | "archived";

const KANBAN_COLUMNS: Array<{ key: string; label: string; stages: CrmStage[]; accent: string }> = [
  { key: "applied", label: "Applied", stages: ["applied"], accent: "border-blue-300 bg-blue-50/40" },
  { key: "screening", label: "Screening", stages: ["screening"], accent: "border-indigo-300 bg-indigo-50/40" },
  { key: "interviewing", label: "Interviewing", stages: ["interviewing"], accent: "border-violet-300 bg-violet-50/40" },
  { key: "final_round", label: "Final Round", stages: ["final_round"], accent: "border-amber-300 bg-amber-50/40" },
  { key: "offer", label: "Offer", stages: ["offer"], accent: "border-emerald-300 bg-emerald-50/40" },
  { key: "closed", label: "Closed", stages: ["rejected", "withdrawn"], accent: "border-slate-300 bg-slate-50/60" },
];

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toDateValue(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function JobApplications() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const { userResumes, fetchUserResumes } = useResumeStore();

  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<"list" | "kanban">("list");
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [sortBy, setSortBy] = useState<ApplicationSortKey>("newest");
  const [searchQuery, setSearchQuery] = useState("");
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [savingStageId, setSavingStageId] = useState<string | null>(null);

  // Inspector Drawer + Editable CRM Form
  const [activeInspectorApp, setActiveInspectorApp] = useState<Application | null>(null);
  const [crmForm, setCrmForm] = useState({
    crm_stage: "applied" as CrmStage,
    notes: "",
    next_interview_at: "",
    follow_up_at: "",
    recruiter_name: "",
    recruiter_email: "",
    salary_offered: "",
  });
  const [isSavingCrm, setIsSavingCrm] = useState(false);
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);

  // Missing Fields Modal State
  const [isMissingModalOpen, setIsMissingModalOpen] = useState(false);
  const [missingModalFields, setMissingModalFields] = useState<FormFieldDefinition[]>([]);
  const [missingModalAppId, setMissingModalAppId] = useState<string | null>(null);
  const [missingModalJobTitle, setMissingModalJobTitle] = useState<string>("");
  const [missingModalCompany, setMissingModalCompany] = useState<string>("");

  // Log External Application Modal State
  const { getPlanTier, fetchUsage } = useSubscriptionStore();
  const planTier = getPlanTier();
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [upgradeReason, setUpgradeReason] = useState("");
  const [isLogModalOpen, setIsLogModalOpen] = useState(false);
  const [isLoggingApp, setIsLoggingApp] = useState(false);
  const [logForm, setLogForm] = useState({
    title: "",
    company: "",
    location: "",
    applyLink: "",
    salary: "",
    resumeId: "",
    crmStage: "applied" as CrmStage,
    recruiterName: "",
    recruiterEmail: "",
    notes: "",
  });

  const fetchApplications = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("job_applications")
        .select("*, resumes (id, title)")
        .order("created_at", { ascending: false });

      if (error) throw error;
      const apps = (data as Application[]) || [];
      setApplications(apps);
      setActiveInspectorApp((prev) =>
        prev ? apps.find((a) => a.id === prev.id) || null : null
      );
    } catch (err: any) {
      console.error("Error fetching applications:", err?.message || err);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    fetchApplications();
    if (userResumes.length === 0) {
      fetchUserResumes();
    }
  }, [fetchApplications, fetchUserResumes, userResumes.length]);

  // Default resume in Log External Application modal to primary resume
  useEffect(() => {
    if (!logForm.resumeId && userResumes.length > 0) {
      const primary = userResumes.find((r) => r.is_primary) || userResumes[0];
      if (primary) {
        setLogForm((prev) => ({ ...prev, resumeId: primary.id }));
      }
    }
  }, [userResumes, logForm.resumeId]);

  // Sync Inspector Drawer form when activeInspectorApp opens
  const openInspector = (app: Application) => {
    setActiveInspectorApp(app);
    setCrmForm({
      crm_stage: normalizeCrmStage(app.crm_stage, app.status),
      notes: app.notes || "",
      next_interview_at: toDatetimeLocalValue(app.next_interview_at),
      follow_up_at: toDateValue(app.follow_up_at),
      recruiter_name: app.recruiter_name || "",
      recruiter_email: app.recruiter_email || "",
      salary_offered: app.salary_offered || app.metadata?.salary || "",
    });
  };

  // Real-time synchronization
  useEffect(() => {
    let channel: any = null;
    let isMounted = true;

    const setupRealtime = async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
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

  const analytics = useMemo(() => computeCrmAnalytics(applications), [applications]);

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = applications.filter((app) => {
      const isArchived = Boolean(app.archived_at);
      if (filterTab === "archived") {
        if (!isArchived) return false;
      } else if (isArchived) {
        return false;
      }

      if (q) {
        const hay = [
          app.metadata?.title,
          app.metadata?.company,
          app.metadata?.location,
          app.recruiter_name,
          app.notes,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      const canonical = mapToCanonicalStatus(app.status);
      const stage = normalizeCrmStage(app.crm_stage, app.status);

      if (filterTab === "interviews") return CRM_STAGES[stage].isInterviewStage;
      if (filterTab === "offers") return stage === "offer";
      if (filterTab === "in_progress") {
        return canonical === "queued" || canonical === "checking" || canonical === "applying";
      }
      if (filterTab === "action_needed") {
        return canonical === "needs_info" || canonical === "action_required" || canonical === "failed";
      }
      return true;
    });

    return sortApplications(list, sortBy);
  }, [applications, filterTab, searchQuery, sortBy]);

  const handleQuickStageChange = async (appId: string, nextStage: CrmStage) => {
    setSavingStageId(appId);
    const prevApps = applications;
    setApplications((cur) =>
      cur.map((a) => (a.id === appId ? { ...a, crm_stage: nextStage } : a))
    );
    try {
      const res = await fetch(`/api/applications/${appId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ crm_stage: nextStage }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update stage");
      toast.success(`Moved to ${CRM_STAGES[nextStage].label}`);
    } catch (err: any) {
      setApplications(prevApps);
      toast.error(err?.message || "Could not update pipeline stage.");
    } finally {
      setSavingStageId(null);
    }
  };

  const handleSaveInspectorCrm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeInspectorApp || isSavingCrm) return;
    setIsSavingCrm(true);
    try {
      const res = await fetch(`/api/applications/${activeInspectorApp.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          crm_stage: crmForm.crm_stage,
          notes: crmForm.notes.trim() || null,
          next_interview_at: crmForm.next_interview_at
            ? new Date(crmForm.next_interview_at).toISOString()
            : null,
          follow_up_at: crmForm.follow_up_at
            ? new Date(`${crmForm.follow_up_at}T12:00:00.000Z`).toISOString()
            : null,
          recruiter_name: crmForm.recruiter_name.trim() || null,
          recruiter_email: crmForm.recruiter_email.trim() || null,
          salary_offered: crmForm.salary_offered.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save CRM updates");

      setApplications((cur) =>
        cur.map((a) => (a.id === activeInspectorApp.id ? { ...a, ...json.data } : a))
      );
      setActiveInspectorApp((prev) => (prev ? { ...prev, ...json.data } : null));
      toast.success("Application CRM details saved!");
    } catch (err: any) {
      toast.error(err?.message || "Failed to save CRM details.");
    } finally {
      setIsSavingCrm(false);
    }
  };

  const handleToggleArchive = async (app: Application) => {
    const nextArchivedAt = app.archived_at ? null : new Date().toISOString();
    try {
      const res = await fetch(`/api/applications/${app.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived_at: nextArchivedAt }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update archive status");

      setApplications((cur) =>
        cur.map((a) => (a.id === app.id ? { ...a, archived_at: nextArchivedAt } : a))
      );
      setActiveInspectorApp(null);
      toast.success(nextArchivedAt ? "Application archived." : "Application restored to pipeline.");
    } catch (err: any) {
      toast.error(err?.message || "Failed to archive application.");
    }
  };

  const handleDeleteApplication = async (app: Application) => {
    if (!window.confirm(`Permanently delete your application for "${app.metadata?.title || "this role"}" at ${app.metadata?.company || "this company"}?`)) {
      return;
    }
    setIsDeletingId(app.id);
    try {
      const res = await fetch(`/api/applications/${app.id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to delete application");

      setApplications((cur) => cur.filter((a) => a.id !== app.id));
      setActiveInspectorApp(null);
      toast.success("Application deleted.");
    } catch (err: any) {
      toast.error(err?.message || "Could not delete application.");
    } finally {
      setIsDeletingId(null);
    }
  };

  const handleLogManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!logForm.title.trim() || !logForm.company.trim()) {
      toast.error("Please enter both job title and company name.");
      return;
    }
    setIsLoggingApp(true);
    try {
      const res = await fetch("/api/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: logForm.title.trim(),
          company: logForm.company.trim(),
          location: logForm.location.trim() || null,
          applyLink: logForm.applyLink.trim() || null,
          salary: logForm.salary.trim() || null,
          resumeId: logForm.resumeId || null,
          crmStage: logForm.crmStage,
          recruiterName: logForm.recruiterName.trim() || null,
          recruiterEmail: logForm.recruiterEmail.trim() || null,
          notes: logForm.notes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.code === "SUBSCRIPTION_REQUIRED" || json.code === "DAILY_MANUAL_LIMIT_EXCEEDED") {
          setIsLogModalOpen(false);
          setUpgradeReason(json.error);
          setIsUpgradeModalOpen(true);
          return;
        }
        throw new Error(json.error || "Failed to log application");
      }

      fetchUsage();
      setApplications((cur) => [json.data as Application, ...cur]);
      setIsLogModalOpen(false);
      setLogForm({
        title: "",
        company: "",
        location: "",
        applyLink: "",
        salary: "",
        resumeId: logForm.resumeId,
        crmStage: "applied",
        recruiterName: "",
        recruiterEmail: "",
        notes: "",
      });
      toast.success(`Logged "${logForm.title}" at ${logForm.company}!`);
    } catch (err: any) {
      toast.error(err?.message || "Failed to log application.");
    } finally {
      setIsLoggingApp(false);
    }
  };

  const handleExportCsv = () => {
    const csv = buildApplicationsCsv(filteredApps.length > 0 ? filteredApps : applications);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `jobvanta-applications-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success("Exported applications CSV!");
  };

  const handleOpenLiveTrackerForApp = (app: Application) => {
    const meta = app.metadata || {};
    useAgentTrackerStore.getState().startTracking({
      applicationId: app.id,
      initialStatus: app.status as any,
      openModal: true,
      job: {
        id: meta.id || app.id,
        title: meta.title || "Application",
        company: meta.company || "Employer",
        location: meta.location || "Remote",
        type: meta.type || "Full-time",
        salary: meta.salary || null,
        applyLink: meta.applyLink || meta.job_url || "",
        job_url: meta.applyLink || meta.job_url || "",
        platform: meta.platform || "generic",
        companyLogo: meta.companyLogo || meta.company_logo || null,
        description: meta.description || "",
        isRemote: Boolean(meta.isRemote),
        source: meta.source || "direct",
        postedAt: app.created_at,
        skills: Array.isArray(meta.skills) ? meta.skills : [],
      },
    });
  };

  const handleOpenMissingModal = (app: Application) => {
    setMissingModalAppId(app.id);
    setMissingModalFields(app.missing_fields || []);
    setMissingModalJobTitle(app.metadata?.title || "");
    setMissingModalCompany(app.metadata?.company || "");
    setIsMissingModalOpen(true);
  };

  const handleManualTrackFromActionRequired = async (app: Application) => {
    const applyUrl = app.metadata?.applyLink || app.metadata?.job_url || "";
    if (applyUrl) {
      window.open(applyUrl, "_blank", "noopener,noreferrer");
    }
    try {
      const res = await fetch("/api/jobs/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resumeId: app.resume_id,
          applicationType: "manual",
          jobMetadata: {
            title: app.metadata?.title,
            company: app.metadata?.company,
            location: app.metadata?.location,
            applyLink: applyUrl,
          },
        }),
      });
      if (res.ok) {
        toast.success(`Opened ${app.metadata?.company || "employer"} & tracked application!`);
        await fetchApplications();
      }
    } catch {
      toast.info("Opened employer application page.");
    }
  };

  const handleRetryApplication = async (app: Application) => {
    setRetryingId(app.id);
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
            location: app.metadata?.location,
            applyLink: app.metadata?.applyLink || app.metadata?.job_url,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to retry application");

      handleOpenLiveTrackerForApp({ ...app, status: "checking" });
      toast.success("Application restarted! Inspecting live employer form.");
      await fetchApplications();
    } catch (err: any) {
      toast.error(err.message || "Failed to retry application");
    } finally {
      setRetryingId(null);
    }
  };

  const handleNavigateToInterviewPrep = (appId: string) => {
    router.push(`/applications/${appId}/prepare`);
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-3">
        <Loader2 className="w-10 h-10 text-blue-600 animate-spin" />
        <p className="text-slate-400 font-bold uppercase tracking-wider text-xs">
          Loading Applications CRM...
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 5-Card Honest CRM KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="p-4 rounded-2xl bg-white border border-slate-200/90 shadow-xs">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            Active Pipeline
          </span>
          <div className="text-2xl font-black text-slate-900 mt-1">{analytics.totalActive}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-slate-200/90 shadow-xs">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            AI In-Flight
          </span>
          <div className="text-2xl font-black text-indigo-600 mt-1">{analytics.inFlight}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-slate-200/90 shadow-xs">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            Interviews
          </span>
          <div className="text-2xl font-black text-violet-600 mt-1">
            {analytics.activeInterviews}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-slate-200/90 shadow-xs">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            Offers
          </span>
          <div className="text-2xl font-black text-emerald-600 mt-1">{analytics.offers}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-slate-200/90 shadow-xs col-span-2 sm:col-span-1">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            Response Rate
          </span>
          <div className="text-2xl font-black text-blue-600 mt-1">
            {analytics.responseRatePct}%
          </div>
        </div>
      </div>

      {/* Upcoming Interviews / Overdue Follow-Ups Alert Strip */}
      {(analytics.upcomingInterviewsCount > 0 || analytics.overdueFollowUpsCount > 0) && (
        <div className="flex flex-wrap items-center gap-2.5">
          {analytics.upcomingInterviewsCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setFilterTab("interviews");
                setSortBy("interview_soonest");
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-violet-50 border border-violet-200 text-violet-800 text-xs font-bold hover:bg-violet-100 transition-colors cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5 text-violet-600" />
              <span>
                {analytics.upcomingInterviewsCount} Upcoming Interview
                {analytics.upcomingInterviewsCount === 1 ? "" : "s"}
              </span>
            </button>
          )}
          {analytics.overdueFollowUpsCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setFilterTab("all");
                setSortBy("follow_up_soonest");
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold hover:bg-amber-100 transition-colors cursor-pointer"
            >
              <BellRing className="w-3.5 h-3.5 text-amber-600" />
              <span>
                {analytics.overdueFollowUpsCount} Follow-Up Reminder
                {analytics.overdueFollowUpsCount === 1 ? "" : "s"} Due
              </span>
            </button>
          )}
        </div>
      )}

      {/* Command Bar: Tabs, View Mode, Sort, Search, Log App & Export CSV */}
      <div className="p-3 sm:p-4 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0 scrollbar-none">
            {[
              { id: "all" as FilterTab, label: "All Active", count: analytics.totalActive },
              { id: "interviews" as FilterTab, label: "Interviews", count: analytics.activeInterviews },
              { id: "offers" as FilterTab, label: "Offers", count: analytics.offers },
              { id: "in_progress" as FilterTab, label: "In Progress", count: analytics.inFlight },
              {
                id: "action_needed" as FilterTab,
                label: "Action Needed",
                count: analytics.actionNeeded,
                warning: analytics.actionNeeded > 0,
              },
              { id: "archived" as FilterTab, label: "Archived", count: analytics.archivedCount },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`px-3 py-1.5 rounded-2xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                  filterTab === tab.id
                    ? "bg-blue-600 text-white shadow-sm"
                    : tab.warning
                      ? "bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200"
                      : "bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/70"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${
                    filterTab === tab.id
                      ? "bg-white/20 text-white"
                      : tab.warning
                        ? "bg-amber-200 text-amber-900"
                        : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          {/* Right Controls: Log App, Export CSV, View Toggle */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (planTier === "free") {
                  setUpgradeReason(
                    "Choose Job Hunter Pro or Career Accelerator to apply for jobs and log applications in your CRM."
                  );
                  setIsUpgradeModalOpen(true);
                  return;
                }
                setIsLogModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Log Application</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={applications.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>

            <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  viewMode === "list"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" />
                <span>List</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("kanban")}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  viewMode === "kanban"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <Kanban className="w-3.5 h-3.5" />
                <span>Board</span>
              </button>
            </div>
          </div>
        </div>

        {/* Search + Sort Row */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-2 border-t border-slate-100">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search role, company, recruiter, or notes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:bg-white transition-all"
            />
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as ApplicationSortKey)}
            aria-label="Sort applications"
            className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 outline-none focus:border-blue-500 cursor-pointer"
          >
            <option value="newest">Sort: Newest First</option>
            <option value="interview_soonest">Sort: Upcoming Interview</option>
            <option value="follow_up_soonest">Sort: Follow-Up Due</option>
            <option value="stage_progress">Sort: Furthest Stage</option>
            <option value="company_az">Sort: Company A–Z</option>
          </select>
        </div>
      </div>

      {/* Empty States */}
      {applications.length === 0 ? (
        <div className="text-center py-20 bg-white rounded-3xl border border-slate-200 shadow-sm max-w-xl mx-auto p-8 space-y-4">
          <div className="w-16 h-16 bg-blue-50 text-blue-600 rounded-3xl flex items-center justify-center mx-auto shadow-sm">
            <Briefcase className="w-8 h-8 text-blue-600" />
          </div>
          <h3 className="text-xl font-black text-slate-900">No Job Applications Yet</h3>
          <p className="text-slate-500 font-medium text-xs sm:text-sm max-w-sm mx-auto leading-relaxed">
            Discover matching roles in Job Search or log an external referral application directly into your CRM.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <Link
              href="/jobs"
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-black transition-all shadow-md shadow-blue-600/20 text-xs"
            >
              <span>Find Job Opportunities</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
            <button
              type="button"
              onClick={() => setIsLogModalOpen(true)}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-2xl font-black transition-all text-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Log External Application</span>
            </button>
          </div>
        </div>
      ) : filteredApps.length === 0 ? (
        <div className="text-center py-14 bg-white rounded-3xl border border-slate-200 space-y-2">
          <p className="text-sm font-black text-slate-800">No applications match this filter</p>
          <p className="text-xs text-slate-500">
            Try clearing your search or switching pipeline tabs.
          </p>
        </div>
      ) : viewMode === "kanban" ? (
        /* KANBAN BOARD VIEW */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6 gap-4 items-start">
          {KANBAN_COLUMNS.map((col) => {
            const colApps = filteredApps.filter((a) =>
              col.stages.includes(normalizeCrmStage(a.crm_stage, a.status))
            );
            return (
              <div
                key={col.key}
                className={`rounded-2xl border p-3 space-y-3 min-h-[240px] ${col.accent}`}
              >
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-black uppercase tracking-wider text-slate-800">
                    {col.label}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-white text-slate-700 text-[10px] font-black border border-slate-200">
                    {colApps.length}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {colApps.map((app) => {
                    const stage = normalizeCrmStage(app.crm_stage, app.status);
                    const nextStage = getNextCrmStage(stage);
                    const followUrgency = getFollowUpState(app.follow_up_at);

                    return (
                      <div
                        key={app.id}
                        onClick={() => openInspector(app)}
                        className="p-3.5 rounded-2xl bg-white border border-slate-200/90 shadow-xs hover:border-blue-400 transition-all cursor-pointer space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h4 className="text-xs font-black text-slate-900 line-clamp-2">
                              {app.metadata?.title || "Application"}
                            </h4>
                            <p className="text-[11px] font-bold text-slate-500 truncate mt-0.5">
                              {app.metadata?.company || "Employer"}
                            </p>
                          </div>
                        </div>

                        {(app.next_interview_at || followUrgency) && (
                          <div className="flex flex-wrap gap-1">
                            {app.next_interview_at && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-50 text-violet-700 border border-violet-200 text-[10px] font-bold">
                                <Calendar className="w-2.5 h-2.5" />
                                {format(new Date(app.next_interview_at), "MMM d")}
                              </span>
                            )}
                            {(followUrgency === "overdue" || followUrgency === "today") && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                <BellRing className="w-2.5 h-2.5" />
                                {followUrgency === "overdue" ? "Overdue" : "Follow-up Today"}
                              </span>
                            )}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-slate-100">
                          <span className="text-[10px] text-slate-400 font-semibold">
                            {format(new Date(app.created_at), "MMM d")}
                          </span>
                          {nextStage && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleQuickStageChange(app.id, nextStage);
                              }}
                              disabled={savingStageId === app.id}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[10px] font-black cursor-pointer"
                            >
                              <span>→ {CRM_STAGES[nextStage].shortLabel}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {colApps.length === 0 && (
                    <p className="text-[11px] text-slate-400 text-center py-6 font-medium">
                      No roles in {col.label}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* LIST VIEW */
        <div className="space-y-3">
          {filteredApps.map((app) => {
            const canonical = mapToCanonicalStatus(app.status);
            const statusMeta = getApplicationStatusMeta(canonical);
            const stage = normalizeCrmStage(app.crm_stage, app.status);
            const stageMeta = getCrmStageMeta(stage);
            const isAutomated = app.application_type === "automated";
            const missingCount = Array.isArray(app.missing_fields) ? app.missing_fields.length : 0;
            const followUrgency = getFollowUpState(app.follow_up_at);
            const hasVerifiedProof = Boolean(
              (app.submission_receipt as any)?.verifiedAt || app.confirmation_text
            );

            return (
              <div
                key={app.id}
                className="p-5 sm:p-6 rounded-3xl bg-white border border-slate-200/90 shadow-sm hover:border-blue-400 hover:shadow-md transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-4 group"
              >
                {/* Left Column */}
                <div className="flex items-start gap-4 min-w-0 flex-1">
                  <div
                    className={`w-12 h-12 rounded-2xl flex items-center justify-center font-black text-white text-base shrink-0 shadow-sm ${
                      canonical === "needs_info" || canonical === "action_required"
                        ? "bg-amber-500"
                        : isAutomated
                          ? "bg-indigo-600"
                          : "bg-blue-600"
                    }`}
                  >
                    {app.metadata?.company?.charAt(0)?.toUpperCase() || "J"}
                  </div>

                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-black text-slate-900 text-sm sm:text-base leading-tight truncate">
                        {app.metadata?.title || "Application"}
                      </h3>

                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider ${
                          isAutomated
                            ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                            : "bg-slate-100 text-slate-600 border border-slate-200"
                        }`}
                      >
                        {isAutomated ? <Bot className="w-3 h-3" /> : <User className="w-3 h-3" />}
                        <span>{isAutomated ? "Auto Apply" : "Manual"}</span>
                      </span>

                      {app.metadata?.platform && (
                        <span className="px-2 py-0.5 rounded-lg text-[10px] font-extrabold uppercase tracking-wider bg-slate-100 text-slate-500 border border-slate-200">
                          {app.metadata.platform}
                        </span>
                      )}

                      {hasVerifiedProof && canonical === "submitted" && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <ShieldCheck className="w-3 h-3" />
                          Verified
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 font-semibold">
                      <span className="flex items-center gap-1 font-bold text-slate-700">
                        <Building2 className="w-3.5 h-3.5 text-blue-600" />
                        {app.metadata?.company || "Employer"}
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

                    {/* CRM Badges: Interview Date, Follow-up Reminder, Notes Preview */}
                    {(app.next_interview_at || app.follow_up_at || app.notes || app.salary_offered) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {app.next_interview_at && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-50 border border-violet-200 text-violet-800 text-[11px] font-bold">
                            <Calendar className="w-3 h-3 text-violet-600" />
                            Interview: {format(new Date(app.next_interview_at), "MMM d, h:mm a")}
                          </span>
                        )}
                        {app.follow_up_at && (
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold ${
                              followUrgency === "overdue"
                                ? "bg-rose-50 border-rose-200 text-rose-700"
                                : followUrgency === "today"
                                  ? "bg-amber-50 border-amber-200 text-amber-800"
                                  : "bg-slate-50 border-slate-200 text-slate-600"
                            }`}
                          >
                            <BellRing className="w-3 h-3" />
                            Follow-up: {format(new Date(app.follow_up_at), "MMM d")}
                          </span>
                        )}
                        {app.salary_offered && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                            <DollarSign className="w-3 h-3" />
                            {app.salary_offered}
                          </span>
                        )}
                        {app.notes && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 font-medium truncate max-w-[260px]">
                            <StickyNote className="w-3 h-3 shrink-0 text-slate-400" />
                            <span className="truncate">{app.notes}</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Column: CRM Stage Selector, Automation Status, Primary CTA, Inspect */}
                <div className="flex flex-wrap items-center gap-2.5 shrink-0 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                  {/* Inline CRM Stage Selector */}
                  <select
                    value={stage}
                    disabled={savingStageId === app.id}
                    onChange={(e) => handleQuickStageChange(app.id, e.target.value as CrmStage)}
                    aria-label="Pipeline stage"
                    className={`px-3 py-1.5 rounded-xl text-xs font-black border cursor-pointer outline-none ${stageMeta.badgeBg} ${stageMeta.badgeText} ${stageMeta.badgeBorder}`}
                  >
                    {CRM_STAGE_LIST.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </select>

                  {/* Automation Execution Status Badge (shown when not simply submitted) */}
                  {canonical !== "submitted" && (
                    <div
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider border flex items-center gap-1.5 ${statusMeta.badgeBg} ${statusMeta.badgeText} ${statusMeta.badgeBorder}`}
                    >
                      {(canonical === "checking" || canonical === "applying") && (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      )}
                      {(canonical === "needs_info" || canonical === "action_required") && (
                        <AlertTriangle className="w-3 h-3" />
                      )}
                      {canonical === "failed" && <AlertTriangle className="w-3 h-3 text-rose-600" />}
                      <span>{statusMeta.label}</span>
                    </div>
                  )}

                  {/* Context-Aware Primary CTA */}
                  {canonical === "submitted" && (
                    <button
                      type="button"
                      onClick={() => handleNavigateToInterviewPrep(app.id)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-xs shadow-sm transition-all cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-yellow-300" />
                      <span>Practice Interview</span>
                    </button>
                  )}

                  {canonical === "needs_info" && (
                    <button
                      type="button"
                      onClick={() => handleOpenMissingModal(app)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs shadow-sm transition-all cursor-pointer"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>
                        Fill {missingCount || 1} Missing Detail{missingCount === 1 ? "" : "s"}
                      </span>
                    </button>
                  )}

                  {canonical === "action_required" && (
                    <button
                      type="button"
                      onClick={() => handleManualTrackFromActionRequired(app)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-black text-xs shadow-sm transition-all cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open &amp; Track Manual</span>
                    </button>
                  )}

                  {(canonical === "checking" || canonical === "applying" || canonical === "queued") && (
                    <button
                      type="button"
                      onClick={() => handleOpenLiveTrackerForApp(app)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs shadow-sm transition-all cursor-pointer"
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>View Live Tracker</span>
                    </button>
                  )}

                  {canonical === "failed" && (
                    <button
                      type="button"
                      onClick={() => handleRetryApplication(app)}
                      disabled={retryingId === app.id}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs shadow-sm transition-all cursor-pointer disabled:opacity-60"
                    >
                      <RotateCcw
                        className={`w-3.5 h-3.5 ${retryingId === app.id ? "animate-spin" : ""}`}
                      />
                      <span>Retry Auto Apply</span>
                    </button>
                  )}

                  {/* CRM Inspector Drawer Button */}
                  <button
                    type="button"
                    onClick={() => openInspector(app)}
                    className="p-2 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer"
                    title="Inspect & Edit CRM Details"
                    aria-label="Inspect and edit CRM details"
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Full CRM Slide-Over Inspector Drawer */}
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
              className="fixed right-0 top-0 bottom-0 w-full max-w-lg bg-white shadow-2xl z-50 overflow-y-auto p-6 space-y-5 cursor-default"
            >
              {/* Drawer Header */}
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-black shrink-0">
                    {activeInspectorApp.metadata?.company?.charAt(0)?.toUpperCase() || "J"}
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-black text-slate-900 text-base leading-tight truncate">
                      {activeInspectorApp.metadata?.title || "Application"}
                    </h3>
                    <p className="text-xs text-slate-500 font-bold truncate">
                      {activeInspectorApp.metadata?.company || "Employer"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveInspectorApp(null)}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Verified Submission Receipt & Execution Status */}
              {(() => {
                const canonical = mapToCanonicalStatus(activeInspectorApp.status);
                const meta = getApplicationStatusMeta(canonical);
                const receipt = buildSubmissionReceiptBadges(
                  activeInspectorApp.submission_receipt,
                  activeInspectorApp.confirmation_text
                );
                return (
                  <div className={`p-4 rounded-2xl border space-y-2.5 ${meta.badgeBg} ${meta.badgeBorder}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black uppercase tracking-wider text-slate-900">
                        {meta.label}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500">
                        Updated{" "}
                        {format(
                          new Date(activeInspectorApp.updated_at || activeInspectorApp.created_at),
                          "MMM d, h:mm a"
                        )}
                      </span>
                    </div>
                    <p className="text-xs text-slate-800 font-medium leading-relaxed">
                      {activeInspectorApp.error_message ||
                        receipt.confirmationNote ||
                        meta.description}
                    </p>
                    {receipt.badges.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {receipt.badges.map((b) => (
                          <span
                            key={b.key}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-emerald-200 text-[10px] font-bold text-emerald-800"
                          >
                            <FileCheck2 className="w-3 h-3 text-emerald-600" />
                            {b.label}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Editable CRM Pipeline & Notes Form */}
              <form onSubmit={handleSaveInspectorCrm} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                    Recruiting Pipeline Stage
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {CRM_STAGE_LIST.map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => setCrmForm((prev) => ({ ...prev, crm_stage: s.key }))}
                        className={`px-2.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                          crmForm.crm_stage === s.key
                            ? "bg-blue-600 text-white border-blue-600 shadow-xs"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                        }`}
                      >
                        {s.shortLabel}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-600">
                      Next Interview Date/Time
                    </label>
                    <input
                      type="datetime-local"
                      value={crmForm.next_interview_at}
                      onChange={(e) =>
                        setCrmForm((prev) => ({ ...prev, next_interview_at: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 bg-slate-50 focus:bg-white focus:border-blue-500 outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-600">
                      Follow-Up Reminder Date
                    </label>
                    <input
                      type="date"
                      value={crmForm.follow_up_at}
                      onChange={(e) =>
                        setCrmForm((prev) => ({ ...prev, follow_up_at: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 bg-slate-50 focus:bg-white focus:border-blue-500 outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-600">Recruiter Name</label>
                    <input
                      type="text"
                      placeholder="e.g. Jordan Taylor"
                      value={crmForm.recruiter_name}
                      onChange={(e) =>
                        setCrmForm((prev) => ({ ...prev, recruiter_name: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 bg-slate-50 focus:bg-white focus:border-blue-500 outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-600 flex items-center justify-between">
                      <span>Recruiter Email</span>
                      {crmForm.recruiter_email && (
                        <a
                          href={`mailto:${crmForm.recruiter_email}?subject=${encodeURIComponent(
                            `Following up: ${activeInspectorApp.metadata?.title || "Application"}`
                          )}`}
                          className="text-blue-600 hover:underline inline-flex items-center gap-0.5 font-bold"
                        >
                          <Mail className="w-3 h-3" /> Email
                        </a>
                      )}
                    </label>
                    <input
                      type="email"
                      placeholder="recruiter@company.com"
                      value={crmForm.recruiter_email}
                      onChange={(e) =>
                        setCrmForm((prev) => ({ ...prev, recruiter_email: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 bg-slate-50 focus:bg-white focus:border-blue-500 outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600">
                    Compensation / Offer Details
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. $165k base + 0.15% equity"
                    value={crmForm.salary_offered}
                    onChange={(e) =>
                      setCrmForm((prev) => ({ ...prev, salary_offered: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 bg-slate-50 focus:bg-white focus:border-blue-500 outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600">
                    Interview &amp; Application Notes
                  </label>
                  <textarea
                    rows={4}
                    placeholder="Capture interviewer names, technical topics, compensation notes, or next steps..."
                    value={crmForm.notes}
                    onChange={(e) => setCrmForm((prev) => ({ ...prev, notes: e.target.value }))}
                    className="w-full p-3 rounded-xl border border-slate-200 text-xs font-medium text-slate-900 bg-slate-50 focus:bg-white focus:border-blue-500 outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSavingCrm}
                  className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs shadow-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {isSavingCrm ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>Save CRM Details</span>
                </button>
              </form>

              {/* Metadata & Links */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-semibold">Resume Snapshot:</span>
                  <span className="font-bold text-slate-900">
                    {activeInspectorApp.resumes?.title || "Saved Snapshot"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-semibold">Submission Method:</span>
                  <span className="font-bold text-slate-900">
                    {activeInspectorApp.application_type === "automated"
                      ? "1-Tap AI Auto-Apply"
                      : "Manual / Logged"}
                  </span>
                </div>
                {activeInspectorApp.metadata?.applyLink && (
                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                    <span className="text-slate-500 font-semibold">Employer Posting:</span>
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

              {/* Execution Audit Logs (if automated) */}
              {Array.isArray(activeInspectorApp.execution_logs) &&
                activeInspectorApp.execution_logs.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                      Automation Execution Trail
                    </span>
                    <div className="max-h-32 overflow-y-auto rounded-xl bg-slate-900 text-slate-200 p-3 font-mono text-[11px] space-y-1">
                      {activeInspectorApp.execution_logs.map((entry, idx) => (
                        <div key={idx} className="leading-snug">
                          <span className="text-slate-500 mr-1.5">
                            [{entry.stage || "step"}]
                          </span>
                          <span>{entry.message}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Prepare Me Bridge */}
              <div className="p-4 rounded-2xl bg-gradient-to-br from-blue-600 via-indigo-600 to-purple-600 text-white space-y-2.5">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-yellow-300" />
                  <h4 className="font-black text-sm">Prepare for this Interview</h4>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const id = activeInspectorApp.id;
                    setActiveInspectorApp(null);
                    handleNavigateToInterviewPrep(id);
                  }}
                  className="w-full py-2.5 px-4 rounded-xl bg-white text-blue-700 font-black text-xs hover:bg-blue-50 transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <span>Launch Interview Prep Studio</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Archive / Delete Controls */}
              <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => handleToggleArchive(activeInspectorApp)}
                  className="flex-1 py-2.5 px-3 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {activeInspectorApp.archived_at ? (
                    <>
                      <ArchiveRestore className="w-3.5 h-3.5" />
                      <span>Restore to Active</span>
                    </>
                  ) : (
                    <>
                      <Archive className="w-3.5 h-3.5" />
                      <span>Archive</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteApplication(activeInspectorApp)}
                  disabled={isDeletingId === activeInspectorApp.id}
                  className="py-2.5 px-3.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Log External Application Modal */}
      <AnimatePresence>
        {isLogModalOpen && (
          <div
            onClick={() => setIsLogModalOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm cursor-pointer"
          >
            <motion.div
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, scale: 0.95, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 14 }}
              className="w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden cursor-default"
            >
              <div className="p-5 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-black text-slate-900">
                    Log External Application
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    Track referrals, recruiter outreach, or jobs applied to outside JobVanta.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsLogModalOpen(false)}
                  className="p-2 rounded-xl bg-slate-100 text-slate-500 hover:bg-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleLogManualSubmit} className="p-5 space-y-3.5 max-h-[75vh] overflow-y-auto">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Job Title *</label>
                    <input
                      required
                      type="text"
                      placeholder="e.g. Senior Product Engineer"
                      value={logForm.title}
                      onChange={(e) => setLogForm((p) => ({ ...p, title: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Company *</label>
                    <input
                      required
                      type="text"
                      placeholder="e.g. Stripe"
                      value={logForm.company}
                      onChange={(e) => setLogForm((p) => ({ ...p, company: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Pipeline Stage</label>
                    <select
                      value={logForm.crmStage}
                      onChange={(e) =>
                        setLogForm((p) => ({ ...p, crmStage: e.target.value as CrmStage }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
                    >
                      {CRM_STAGE_LIST.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Resume Used</label>
                    <select
                      value={logForm.resumeId}
                      onChange={(e) => setLogForm((p) => ({ ...p, resumeId: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
                    >
                      <option value="">None / Profile Only</option>
                      {userResumes.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.title}
                          {r.is_primary ? " (Primary)" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Location</label>
                    <input
                      type="text"
                      placeholder="Remote / New York, NY"
                      value={logForm.location}
                      onChange={(e) => setLogForm((p) => ({ ...p, location: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Compensation Range</label>
                    <input
                      type="text"
                      placeholder="e.g. $160k - $190k"
                      value={logForm.salary}
                      onChange={(e) => setLogForm((p) => ({ ...p, salary: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Job Posting URL</label>
                  <input
                    type="url"
                    placeholder="https://..."
                    value={logForm.applyLink}
                    onChange={(e) => setLogForm((p) => ({ ...p, applyLink: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Notes</label>
                  <textarea
                    rows={3}
                    placeholder="Referral contact, source, key role details..."
                    value={logForm.notes}
                    onChange={(e) => setLogForm((p) => ({ ...p, notes: e.target.value }))}
                    className="w-full p-3 rounded-xl border border-slate-200 text-xs font-medium"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isLoggingApp}
                  className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {isLoggingApp ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  <span>Add to Job-Hunt CRM</span>
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Missing Fields Modal (now passing jobTitle & company) */}
      <MissingFieldsModal
        isOpen={isMissingModalOpen}
        onClose={() => setIsMissingModalOpen(false)}
        applicationId={missingModalAppId}
        missingFields={missingModalFields}
        jobTitle={missingModalJobTitle}
        company={missingModalCompany}
        onSuccess={() => {
          fetchApplications();
        }}
      />

      <UpgradeModal
        isOpen={isUpgradeModalOpen}
        onClose={() => setIsUpgradeModalOpen(false)}
        targetTier={planTier === "free" ? "pro" : "unlimited"}
        featureContext={planTier === "free" ? "apply_required" : "manual_apply_limit"}
        reason={upgradeReason}
        returnPath="/applications"
      />
    </div>
  );
}
