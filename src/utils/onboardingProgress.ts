export interface OnboardingSignals {
  resumesCount: number;
  hasApplicationProfile: boolean;
  savedJobsCount: number;
  applicationsCount: number;
  hasAlertPreferences: boolean;
  hasCoachOrPrep: boolean;
}

export interface OnboardingStep {
  id: "resume" | "truth_lock" | "job_action" | "alerts" | "coach_prep";
  title: string;
  description: string;
  completed: boolean;
  webHref: string;
  mobileHref: string;
  ctaLabel: string;
}

export interface OnboardingProgressSummary {
  steps: OnboardingStep[];
  completedCount: number;
  totalCount: number;
  percent: number;
  isAllComplete: boolean;
  nextStep: OnboardingStep | null;
}

export function getTimeOfDayGreeting(now: Date = new Date()): string {
  const hour = now.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function computeOnboardingProgress(
  signals: OnboardingSignals
): OnboardingProgressSummary {
  const steps: OnboardingStep[] = [
    {
      id: "resume",
      title: "Create or import your master resume",
      description: "Powers ATS scoring, AI job matching, and 1-tap applications.",
      completed: signals.resumesCount > 0,
      webHref: "/builder/options",
      mobileHref: "/builder/options",
      ctaLabel: "Build Resume",
    },
    {
      id: "truth_lock",
      title: "Set up Application Truth Lock",
      description: "Save work auth, notice period, and salary once for verified applications.",
      completed: signals.hasApplicationProfile,
      webHref: "/dashboard/settings",
      mobileHref: "/(tabs)/profile",
      ctaLabel: "Complete Profile",
    },
    {
      id: "job_action",
      title: "Save or apply to your first role",
      description: "Search verified ATS jobs and score your compatibility before applying.",
      completed: signals.savedJobsCount > 0 || signals.applicationsCount > 0,
      webHref: "/jobs",
      mobileHref: "/(tabs)/jobs",
      ctaLabel: "Explore Jobs",
    },
    {
      id: "alerts",
      title: "Configure smart job match alerts",
      description: "Get push & email alerts when high-fit roles match your resume.",
      completed: signals.hasAlertPreferences,
      webHref: "/dashboard/notifications?tab=settings",
      mobileHref: "/notifications/settings",
      ctaLabel: "Set Alerts",
    },
    {
      id: "coach_prep",
      title: "Launch AI Career Coach or Interview Prep",
      description: "Build your weekly action plan or practice predicted interview questions.",
      completed: signals.hasCoachOrPrep,
      webHref: "/dashboard/coach",
      mobileHref: "/coach",
      ctaLabel: "Open Coach",
    },
  ];

  const completedCount = steps.filter((s) => s.completed).length;
  const totalCount = steps.length;
  const percent = Math.round((completedCount / totalCount) * 100);
  const nextStep = steps.find((s) => !s.completed) || null;

  return {
    steps,
    completedCount,
    totalCount,
    percent,
    isAllComplete: completedCount === totalCount,
    nextStep,
  };
}

export function formatUpcomingInterviewCountdown(
  isoDate: string,
  now: Date = new Date()
): string {
  const targetMs = new Date(isoDate).getTime();
  if (!Number.isFinite(targetMs)) return "Scheduled";
  const diffMs = targetMs - now.getTime();
  if (diffMs <= 0) return "Starting now";

  const hours = Math.round(diffMs / (60 * 60 * 1000));
  if (hours < 1) return "In < 1h";
  if (hours < 24) return `In ${hours}h`;
  const days = Math.round(hours / 24);
  if (days === 1) return "Tomorrow";
  return `In ${days}d`;
}
