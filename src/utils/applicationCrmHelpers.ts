import { z } from "zod";
import { mapToCanonicalStatus } from "@/services/automation/types";

export const CRM_STAGE_VALUES = [
  "applied",
  "screening",
  "interviewing",
  "final_round",
  "offer",
  "rejected",
  "withdrawn",
] as const;

export type CrmStage = (typeof CRM_STAGE_VALUES)[number];

export interface CrmStageMeta {
  key: CrmStage;
  label: string;
  shortLabel: string;
  order: number;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  dotColor: string;
  isInterviewStage: boolean;
  isClosedStage: boolean;
}

export const CRM_STAGES: Record<CrmStage, CrmStageMeta> = {
  applied: {
    key: "applied",
    label: "Applied",
    shortLabel: "Applied",
    order: 0,
    badgeBg: "bg-blue-50",
    badgeText: "text-blue-700",
    badgeBorder: "border-blue-200",
    dotColor: "#2563eb",
    isInterviewStage: false,
    isClosedStage: false,
  },
  screening: {
    key: "screening",
    label: "Recruiter Screen",
    shortLabel: "Screening",
    order: 1,
    badgeBg: "bg-indigo-50",
    badgeText: "text-indigo-700",
    badgeBorder: "border-indigo-200",
    dotColor: "#4f46e5",
    isInterviewStage: true,
    isClosedStage: false,
  },
  interviewing: {
    key: "interviewing",
    label: "Interviewing",
    shortLabel: "Interviewing",
    order: 2,
    badgeBg: "bg-violet-50",
    badgeText: "text-violet-700",
    badgeBorder: "border-violet-200",
    dotColor: "#7c3aed",
    isInterviewStage: true,
    isClosedStage: false,
  },
  final_round: {
    key: "final_round",
    label: "Final Round",
    shortLabel: "Final Round",
    order: 3,
    badgeBg: "bg-amber-50",
    badgeText: "text-amber-800",
    badgeBorder: "border-amber-200",
    dotColor: "#d97706",
    isInterviewStage: true,
    isClosedStage: false,
  },
  offer: {
    key: "offer",
    label: "Offer Received",
    shortLabel: "Offer",
    order: 4,
    badgeBg: "bg-emerald-50",
    badgeText: "text-emerald-700",
    badgeBorder: "border-emerald-200",
    dotColor: "#059669",
    isInterviewStage: false,
    isClosedStage: false,
  },
  rejected: {
    key: "rejected",
    label: "Not Selected",
    shortLabel: "Rejected",
    order: 5,
    badgeBg: "bg-rose-50",
    badgeText: "text-rose-700",
    badgeBorder: "border-rose-200",
    dotColor: "#e11d48",
    isInterviewStage: false,
    isClosedStage: true,
  },
  withdrawn: {
    key: "withdrawn",
    label: "Withdrawn",
    shortLabel: "Withdrawn",
    order: 6,
    badgeBg: "bg-slate-100",
    badgeText: "text-slate-600",
    badgeBorder: "border-slate-200",
    dotColor: "#64748b",
    isInterviewStage: false,
    isClosedStage: true,
  },
};

export const CRM_STAGE_LIST: CrmStageMeta[] = CRM_STAGE_VALUES.map((k) => CRM_STAGES[k]);

export function normalizeCrmStage(
  rawStage?: string | null,
  legacyStatus?: string | null
): CrmStage {
  const s = (rawStage || "").trim().toLowerCase();
  if ((CRM_STAGE_VALUES as readonly string[]).includes(s)) {
    return s as CrmStage;
  }

  const legacy = (legacyStatus || "").trim().toLowerCase();
  if (legacy === "interviewing") return "interviewing";
  if (legacy === "offered" || legacy === "offer") return "offer";
  if (legacy === "rejected") return "rejected";
  return "applied";
}

export function getCrmStageMeta(
  rawStage?: string | null,
  legacyStatus?: string | null
): CrmStageMeta {
  return CRM_STAGES[normalizeCrmStage(rawStage, legacyStatus)];
}

export function getNextCrmStage(current: CrmStage): CrmStage | null {
  switch (current) {
    case "applied":
      return "screening";
    case "screening":
      return "interviewing";
    case "interviewing":
      return "final_round";
    case "final_round":
      return "offer";
    default:
      return null;
  }
}

export interface CrmApplicationLike {
  id: string;
  status: string;
  application_type?: string | null;
  crm_stage?: string | null;
  notes?: string | null;
  next_interview_at?: string | null;
  follow_up_at?: string | null;
  recruiter_name?: string | null;
  recruiter_email?: string | null;
  salary_offered?: string | null;
  archived_at?: string | null;
  created_at: string;
  updated_at?: string | null;
  submitted_at?: string | null;
  metadata?: {
    title?: string;
    company?: string;
    location?: string;
    salary?: string;
    applyLink?: string;
    platform?: string;
    [key: string]: any;
  } | null;
}

export type FollowUpUrgency = "overdue" | "today" | "upcoming" | null;

export function getFollowUpState(
  followUpAt?: string | null,
  nowMs: number = Date.now()
): FollowUpUrgency {
  if (!followUpAt) return null;
  const dueMs = new Date(followUpAt).getTime();
  if (Number.isNaN(dueMs)) return null;

  const now = new Date(nowMs);
  const startOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const endOfToday = startOfToday + 24 * 60 * 60 * 1000 - 1;

  if (dueMs < startOfToday) return "overdue";
  if (dueMs <= endOfToday) return "today";
  return "upcoming";
}

export interface CrmAnalytics {
  totalActive: number;
  archivedCount: number;
  inFlight: number;
  actionNeeded: number;
  activeInterviews: number;
  offers: number;
  responseRatePct: number;
  upcomingInterviewsCount: number;
  overdueFollowUpsCount: number;
}

export function computeCrmAnalytics(
  applications: CrmApplicationLike[],
  nowMs: number = Date.now()
): CrmAnalytics {
  let totalActive = 0;
  let archivedCount = 0;
  let inFlight = 0;
  let actionNeeded = 0;
  let activeInterviews = 0;
  let offers = 0;
  let submittedOrRespondedBase = 0;
  let respondedCount = 0;
  let upcomingInterviewsCount = 0;
  let overdueFollowUpsCount = 0;

  for (const app of applications) {
    if (app.archived_at) {
      archivedCount++;
      continue;
    }
    totalActive++;

    const canonical = mapToCanonicalStatus(app.status);
    const stage = normalizeCrmStage(app.crm_stage, app.status);

    if (canonical === "checking" || canonical === "queued" || canonical === "applying") {
      inFlight++;
    } else if (
      canonical === "needs_info" ||
      canonical === "action_required" ||
      canonical === "failed"
    ) {
      actionNeeded++;
    }

    if (CRM_STAGES[stage].isInterviewStage) {
      activeInterviews++;
    }
    if (stage === "offer") {
      offers++;
    }

    if (canonical === "submitted" || stage !== "applied") {
      submittedOrRespondedBase++;
      if (stage !== "applied" && stage !== "withdrawn") {
        respondedCount++;
      }
    }

    if (app.next_interview_at) {
      const ivMs = new Date(app.next_interview_at).getTime();
      if (!Number.isNaN(ivMs) && ivMs >= nowMs && !CRM_STAGES[stage].isClosedStage) {
        upcomingInterviewsCount++;
      }
    }

    if (app.follow_up_at && !CRM_STAGES[stage].isClosedStage) {
      const urgency = getFollowUpState(app.follow_up_at, nowMs);
      if (urgency === "overdue" || urgency === "today") {
        overdueFollowUpsCount++;
      }
    }
  }

  const responseRatePct =
    submittedOrRespondedBase > 0
      ? Math.round((respondedCount / submittedOrRespondedBase) * 100)
      : 0;

  return {
    totalActive,
    archivedCount,
    inFlight,
    actionNeeded,
    activeInterviews,
    offers,
    responseRatePct,
    upcomingInterviewsCount,
    overdueFollowUpsCount,
  };
}

export type ApplicationSortKey =
  | "newest"
  | "interview_soonest"
  | "follow_up_soonest"
  | "stage_progress"
  | "company_az";

export function sortApplications<T extends CrmApplicationLike>(
  apps: T[],
  sortBy: ApplicationSortKey
): T[] {
  const list = [...apps];

  const tsOrInf = (iso?: string | null) => {
    if (!iso) return Number.POSITIVE_INFINITY;
    const ms = new Date(iso).getTime();
    return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
  };

  list.sort((a, b) => {
    switch (sortBy) {
      case "interview_soonest": {
        const diff = tsOrInf(a.next_interview_at) - tsOrInf(b.next_interview_at);
        if (diff !== 0) return diff;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      }
      case "follow_up_soonest": {
        const diff = tsOrInf(a.follow_up_at) - tsOrInf(b.follow_up_at);
        if (diff !== 0) return diff;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      }
      case "stage_progress": {
        const stageA = CRM_STAGES[normalizeCrmStage(a.crm_stage, a.status)].order;
        const stageB = CRM_STAGES[normalizeCrmStage(b.crm_stage, b.status)].order;
        if (stageA !== stageB) return stageB - stageA;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      }
      case "company_az": {
        const compA = (a.metadata?.company || "").toLowerCase();
        const compB = (b.metadata?.company || "").toLowerCase();
        return compA.localeCompare(compB);
      }
      case "newest":
      default:
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    }
  });

  return list;
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and quotes RFC-4180 CSV cells.
 */
function escapeCsvCell(rawValue: unknown): string {
  let str = rawValue === null || rawValue === undefined ? "" : String(rawValue);
  str = str.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (/^[=+\-@\t]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildApplicationsCsv(apps: CrmApplicationLike[]): string {
  const headers = [
    "Company",
    "Role Title",
    "CRM Stage",
    "Submission Status",
    "Method",
    "Platform",
    "Location",
    "Applied Date",
    "Next Interview",
    "Follow-Up Date",
    "Recruiter Name",
    "Recruiter Email",
    "Salary / Offer",
    "Notes",
    "Job URL",
  ];

  const rows = apps.map((app) => {
    const meta = app.metadata || {};
    const stageMeta = getCrmStageMeta(app.crm_stage, app.status);
    return [
      meta.company || "",
      meta.title || "",
      stageMeta.label,
      mapToCanonicalStatus(app.status),
      app.application_type === "automated" ? "AI Auto-Apply" : "Manual",
      meta.platform || "generic",
      meta.location || "",
      app.created_at ? app.created_at.slice(0, 10) : "",
      app.next_interview_at ? app.next_interview_at.slice(0, 16).replace("T", " ") : "",
      app.follow_up_at ? app.follow_up_at.slice(0, 10) : "",
      app.recruiter_name || "",
      app.recruiter_email || "",
      app.salary_offered || meta.salary || "",
      app.notes || "",
      meta.applyLink || meta.job_url || "",
    ]
      .map(escapeCsvCell)
      .join(",");
  });

  return [headers.map(escapeCsvCell).join(","), ...rows].join("\r\n");
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const nullableOptionalDateIso = z
  .string()
  .trim()
  .refine((v) => !v || !Number.isNaN(Date.parse(v)), "Invalid date format.")
  .nullable()
  .optional();

export const CreateManualApplicationSchema = z.object({
  title: z.string().trim().min(1, "Job title is required.").max(200),
  company: z.string().trim().min(1, "Company name is required.").max(160),
  location: z.string().trim().max(160).optional().nullable(),
  applyLink: z.string().trim().max(2048).optional().nullable(),
  salary: z.string().trim().max(120).optional().nullable(),
  resumeId: z
    .string()
    .trim()
    .refine((v) => !v || UUID_REGEX.test(v), "Invalid resumeId format.")
    .nullable()
    .optional(),
  crmStage: z.enum(CRM_STAGE_VALUES).optional().default("applied"),
  notes: z.string().trim().max(4000).optional().nullable(),
  nextInterviewAt: nullableOptionalDateIso,
  followUpAt: nullableOptionalDateIso,
  recruiterName: z.string().trim().max(120).optional().nullable(),
  recruiterEmail: z
    .string()
    .trim()
    .max(200)
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Invalid recruiter email.")
    .optional()
    .nullable(),
});

export const UpdateApplicationCrmSchema = z
  .object({
    crm_stage: z.enum(CRM_STAGE_VALUES).optional(),
    notes: z.string().trim().max(4000).nullable().optional(),
    next_interview_at: nullableOptionalDateIso,
    follow_up_at: nullableOptionalDateIso,
    recruiter_name: z.string().trim().max(120).nullable().optional(),
    recruiter_email: z
      .string()
      .trim()
      .max(200)
      .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Invalid recruiter email.")
      .nullable()
      .optional(),
    salary_offered: z.string().trim().max(120).nullable().optional(),
    archived_at: nullableOptionalDateIso,
  })
  .refine((obj) => Object.keys(obj).length > 0, "At least one CRM field must be provided.");
