"use client";

import { create } from "zustand";
import { Job } from "./useJobStore";
import { UserResume } from "./useResumeStore";
import {
  FormFieldDefinition,
  CanonicalApplicationStatus,
  SubmissionReceipt,
  AutomationExecutionLog,
  mapToCanonicalStatus,
} from "@/services/automation/types";
import {
  TrackerLogEntry,
  appendDeduplicatedLog,
  mergeServerExecutionLogs,
  shouldHydrateActiveApplication,
} from "@/services/automation/trackerHelpers";
import { createClient } from "@/utils/supabase/client";

export type AgentStepStatus =
  | CanonicalApplicationStatus
  | "idle"
  | "detecting_fields"
  | "missing_info"
  | "ready_to_submit"
  | "submitting";

export type AgentLogEntry = TrackerLogEntry;

export interface TrackerDatabaseRow {
  id: string;
  status?: string | null;
  resume_id?: string | null;
  application_type?: string | null;
  metadata?: Record<string, any> | null;
  missing_fields?: FormFieldDefinition[] | null;
  error_message?: string | null;
  confirmation_text?: string | null;
  submission_receipt?: SubmissionReceipt | Record<string, any> | null;
  execution_logs?: Array<Partial<AutomationExecutionLog>> | null;
  created_at?: string | null;
  updated_at?: string | null;
}

interface AgentTrackerState {
  activeApplicationId: string | null;
  activeJob: Job | null;
  activeResume: UserResume | null;
  status: CanonicalApplicationStatus | "idle";
  currentStepIndex: number; // 0 to 4
  logs: AgentLogEntry[];
  missingFields: FormFieldDefinition[];
  error: string | null;
  confirmationText: string | null;
  submissionReceipt: SubmissionReceipt | Record<string, any> | null;
  isModalOpen: boolean;
  isMinimized: boolean;
  hasHydrated: boolean;

  // Actions
  startTracking: (params: {
    applicationId: string;
    job: Job;
    resume?: UserResume | null;
    initialStatus?: AgentStepStatus;
    openModal?: boolean;
  }) => void;
  updateStatus: (
    status: AgentStepStatus,
    extra?: {
      missingFields?: FormFieldDefinition[];
      error?: string | null;
      confirmationText?: string | null;
      submissionReceipt?: SubmissionReceipt | Record<string, any> | null;
      executionLogs?: Array<Partial<AutomationExecutionLog>> | null;
    }
  ) => void;
  syncFromDatabaseRow: (row: TrackerDatabaseRow) => void;
  hydrateActiveApplication: () => Promise<void>;
  addLog: (message: string, type?: "info" | "success" | "warning" | "error") => void;
  openModal: () => void;
  closeModal: () => void;
  minimize: () => void;
  restore: () => void;
  reset: () => void;
}

export const getStepIndexForStatus = (status: CanonicalApplicationStatus | "idle"): number => {
  switch (status) {
    case "checking":
      return 0;
    case "needs_info":
      return 1;
    case "queued":
      return 2;
    case "applying":
      return 3;
    case "submitted":
      return 4;
    case "action_required":
      return 1;
    case "failed":
      return -1;
    default:
      return 0;
  }
};

function getTransitionLog(
  canonical: CanonicalApplicationStatus | "idle",
  extra?: { missingFields?: FormFieldDefinition[]; error?: string | null; confirmationText?: string | null }
): { message: string; type: AgentLogEntry["type"] } | null {
  switch (canonical) {
    case "checking":
      return {
        message: "Inspecting live employer form requirements and screening questions...",
        type: "info",
      };
    case "needs_info":
      return {
        message: `Required details needed from candidate (${extra?.missingFields?.length || 0} fields).`,
        type: "warning",
      };
    case "queued":
      return {
        message: "Application verified and queued for cloud browser execution.",
        type: "info",
      };
    case "applying":
      return {
        message: "Attaching PDF resume and filling employer application form...",
        type: "info",
      };
    case "action_required":
      return {
        message: extra?.error || "Manual verification or confirmation required on employer page.",
        type: "warning",
      };
    case "submitted":
      return {
        message:
          extra?.confirmationText ||
          "Application verified and submitted! Preparation workspace unlocked.",
        type: "success",
      };
    case "failed":
      return {
        message: extra?.error || "Application submission could not be completed automatically.",
        type: "error",
      };
    default:
      return null;
  }
}

export const useAgentTrackerStore = create<AgentTrackerState>((set, get) => ({
  activeApplicationId: null,
  activeJob: null,
  activeResume: null,
  status: "idle",
  currentStepIndex: 0,
  logs: [],
  missingFields: [],
  error: null,
  confirmationText: null,
  submissionReceipt: null,
  isModalOpen: false,
  isMinimized: false,
  hasHydrated: false,

  startTracking: ({ applicationId, job, resume = null, initialStatus = "checking", openModal = true }) => {
    const canonical = initialStatus === "idle" ? "checking" : mapToCanonicalStatus(initialStatus);
    const initialLogs = appendDeduplicatedLog(
      [],
      `Inspecting application requirements for "${job.title}" at ${job.company}...`,
      "info"
    );

    set({
      activeApplicationId: applicationId,
      activeJob: job,
      activeResume: resume || null,
      status: canonical,
      currentStepIndex: getStepIndexForStatus(canonical),
      logs: initialLogs,
      missingFields: [],
      error: null,
      confirmationText: null,
      submissionReceipt: null,
      isModalOpen: openModal,
      isMinimized: !openModal,
      hasHydrated: true,
    });
  },

  updateStatus: (rawStatus, extra) => {
    const canonical = rawStatus === "idle" ? "idle" : mapToCanonicalStatus(rawStatus);
    const stepIdx = getStepIndexForStatus(canonical);

    set((state) => {
      const statusChanged = state.status !== canonical;
      const errorChanged =
        extra?.error !== undefined && (extra.error || null) !== (state.error || null);

      let nextLogs = state.logs;

      if (Array.isArray(extra?.executionLogs) && extra.executionLogs.length > 0) {
        nextLogs = mergeServerExecutionLogs(nextLogs, extra.executionLogs);
      } else if (statusChanged || errorChanged) {
        const transition = getTransitionLog(canonical, extra);
        if (transition) {
          nextLogs = appendDeduplicatedLog(nextLogs, transition.message, transition.type);
        }
      }

      return {
        status: canonical,
        currentStepIndex: stepIdx,
        missingFields: extra?.missingFields ?? state.missingFields,
        error: extra?.error !== undefined ? extra.error : state.error,
        confirmationText:
          extra?.confirmationText !== undefined ? extra.confirmationText : state.confirmationText,
        submissionReceipt:
          extra?.submissionReceipt !== undefined
            ? extra.submissionReceipt
            : state.submissionReceipt,
        logs: nextLogs,
      };
    });
  },

  syncFromDatabaseRow: (row) => {
    if (!row || !row.id) return;
    const newStatus = (row.status || "checking") as AgentStepStatus;
    const newMissing = Array.isArray(row.missing_fields) ? row.missing_fields : [];
    get().updateStatus(newStatus, {
      missingFields: newMissing,
      error: row.error_message ?? null,
      confirmationText: row.confirmation_text ?? null,
      submissionReceipt: row.submission_receipt ?? null,
      executionLogs: row.execution_logs ?? null,
    });
  },

  hydrateActiveApplication: async () => {
    const state = get();
    if (state.hasHydrated || state.activeApplicationId) return;
    set({ hasHydrated: true });

    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;

      const { data: rows, error } = await supabase
        .from("job_applications")
        .select(
          "id, status, resume_id, application_type, metadata, missing_fields, error_message, confirmation_text, submission_receipt, execution_logs, created_at, updated_at"
        )
        .eq("user_id", user.id)
        .eq("application_type", "automated")
        .in("status", ["checking", "needs_info", "queued", "applying", "action_required"])
        .order("updated_at", { ascending: false })
        .limit(1);

      if (error || !rows || rows.length === 0) return;
      const latest = rows[0] as TrackerDatabaseRow;
      if (!shouldHydrateActiveApplication(latest)) return;

      const meta = latest.metadata || {};
      const hydratedJob: Job = {
        id: meta.id || latest.id,
        title: meta.title || "Active Application",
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
        postedAt: latest.created_at || new Date().toISOString(),
        skills: Array.isArray(meta.skills) ? meta.skills : [],
      };

      const canonical = mapToCanonicalStatus(latest.status);
      const initialLogs =
        Array.isArray(latest.execution_logs) && latest.execution_logs.length > 0
          ? mergeServerExecutionLogs([], latest.execution_logs)
          : appendDeduplicatedLog(
              [],
              getTransitionLog(canonical, {
                missingFields: Array.isArray(latest.missing_fields) ? latest.missing_fields : [],
                error: latest.error_message,
              })?.message || "Resumed tracking active application.",
              canonical === "needs_info" || canonical === "action_required" ? "warning" : "info"
            );

      set({
        activeApplicationId: latest.id,
        activeJob: hydratedJob,
        activeResume: null,
        status: canonical,
        currentStepIndex: getStepIndexForStatus(canonical),
        logs: initialLogs,
        missingFields: Array.isArray(latest.missing_fields) ? latest.missing_fields : [],
        error: latest.error_message || null,
        confirmationText: latest.confirmation_text || null,
        submissionReceipt: latest.submission_receipt || null,
        isModalOpen: false,
        isMinimized: true,
      });
    } catch (err) {
      console.warn("[useAgentTrackerStore] Hydration skipped:", err);
    }
  },

  addLog: (message, type = "info") => {
    set((state) => ({
      logs: appendDeduplicatedLog(state.logs, message, type),
    }));
  },

  openModal: () => set({ isModalOpen: true, isMinimized: false }),
  closeModal: () => set({ isModalOpen: false }),
  minimize: () => set({ isModalOpen: false, isMinimized: true }),
  restore: () => set({ isModalOpen: true, isMinimized: false }),
  reset: () =>
    set({
      activeApplicationId: null,
      activeJob: null,
      activeResume: null,
      status: "idle",
      currentStepIndex: 0,
      logs: [],
      missingFields: [],
      error: null,
      confirmationText: null,
      submissionReceipt: null,
      isModalOpen: false,
      isMinimized: false,
    }),
}));
