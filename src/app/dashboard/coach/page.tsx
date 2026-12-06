"use client";

import { Suspense, useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Sparkles,
  Send,
  History,
  CheckSquare,
  Plus,
  Trash2,
  X,
  Briefcase,
  FileText,
  Mic,
  DollarSign,
  TrendingUp,
  Compass,
  CheckCircle2,
  Circle,
  ArrowRight,
  Target,
  Bot,
  MessageSquare,
  Loader2,
  Pencil,
  Check,
  Calendar,
} from "lucide-react";
import { toast } from "sonner";
import DashboardLayout from "@/components/layouts/DashboardLayout";
import { resolveWebRoute } from "@/utils/appRoutes";
import type {
  CoachMode,
  ActionPriority,
  ActionCategory,
  SuggestedAction,
  CoachAppLink,
  CoachRoleContext,
  CareerContextSummary,
} from "@/utils/careerCoach";

interface CoachSession {
  id: string;
  title: string;
  mode: CoachMode;
  linked_job_id?: string | null;
  linked_resume_id?: string | null;
  context_metadata?: CoachRoleContext;
  last_message_at: string;
  created_at: string;
}

interface CoachMessage {
  id: string;
  session_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  metadata?: {
    mode?: CoachMode;
    source?: "gemini" | "fallback";
    suggestedActions?: SuggestedAction[];
    appLinks?: CoachAppLink[];
  };
  created_at: string;
}

interface CoachActionItem {
  id: string;
  session_id?: string | null;
  title: string;
  description?: string | null;
  priority: ActionPriority;
  category: ActionCategory;
  action_route?: string | null;
  due_date?: string | null;
  is_completed: boolean;
  completed_at?: string | null;
  created_at: string;
}

type GoalFilter = "all" | "pending" | "high" | "completed";

const ACTION_CATEGORIES: { key: ActionCategory; label: string }[] = [
  { key: "general", label: "General" },
  { key: "resume", label: "Resume" },
  { key: "interview", label: "Interview" },
  { key: "skills", label: "Skills" },
  { key: "networking", label: "Networking" },
  { key: "application", label: "Application" },
  { key: "salary", label: "Salary" },
];

const MODES: { key: CoachMode; label: string; icon: any; activeBg: string; textColor: string }[] = [
  { key: "general", label: "Strategy", icon: Compass, activeBg: "bg-indigo-600 border-indigo-600 text-white", textColor: "text-indigo-600" },
  { key: "resume", label: "Resume", icon: FileText, activeBg: "bg-blue-600 border-blue-600 text-white", textColor: "text-blue-600" },
  { key: "interview", label: "Interview", icon: Mic, activeBg: "bg-violet-600 border-violet-600 text-white", textColor: "text-violet-600" },
  { key: "salary", label: "Salary", icon: DollarSign, activeBg: "bg-emerald-600 border-emerald-600 text-white", textColor: "text-emerald-600" },
  { key: "skill_gap", label: "Skill Gaps", icon: TrendingUp, activeBg: "bg-amber-600 border-amber-600 text-white", textColor: "text-amber-600" },
];

function getStarterPrompts(
  mode: CoachMode,
  ctx: CareerContextSummary | null,
  roleCtx: CoachRoleContext | null
): string[] {
  if (mode === "role_specific" && roleCtx?.jobTitle) {
    return [
      `How should I position my resume for ${roleCtx.jobTitle}${roleCtx.jobCompany ? ` at ${roleCtx.jobCompany}` : ""}?`,
      roleCtx.missingSkills
        ? `How can I address my gaps in ${roleCtx.missingSkills} during interviews?`
        : `What interview questions are most likely for ${roleCtx.jobTitle}?`,
      "Give me a 3-day action plan to land an interview for this role.",
    ];
  }

  switch (mode) {
    case "resume":
      return [
        ctx?.primaryResumeTitle
          ? `Review "${ctx.primaryResumeTitle}" and tell me the top 3 improvements to boost ATS score.`
          : "How should I structure my resume to pass modern ATS filters?",
        "Rewrite my professional summary to sound more senior and outcome-focused.",
        "What metrics should I add to strengthen my work experience bullets?",
      ];
    case "interview":
      return [
        ctx?.recentApplications?.[0]
          ? `Prep me for an interview for ${ctx.recentApplications[0].title} at ${ctx.recentApplications[0].company}.`
          : "Give me 3 high-impact STAR behavioral questions for my target role.",
        'How do I answer "Tell me about yourself" in 90 seconds?',
        "Help me explain a career gap or role transition with confidence.",
      ];
    case "salary":
      return [
        `How should I negotiate compensation for a ${ctx?.primaryRole || "target"} role?`,
        "Give me a polite script to counter an initial offer 12% higher.",
        'How should I answer "What are your salary expectations?" early in screening?',
      ];
    case "skill_gap":
      return [
        ctx?.topSkillGaps?.length
          ? `Build a 4-week plan to close my recurring gaps in ${ctx.topSkillGaps.slice(0, 3).join(", ")}.`
          : "Which high-ROI skills should I prioritize to stand out in my field?",
        "Suggest a weekend portfolio project that proves my skills to recruiters.",
        "How do I position transferable skills when I only meet 70% of requirements?",
      ];
    default:
      return [
        ctx?.applicationsCount
          ? `Based on my ${ctx.applicationsCount} active applications and resume, what should I focus on this week?`
          : "Build a focused 7-day job search plan tailored to my background.",
        "Which roles am I best positioned for right now based on my resume?",
        "How can I double my interview callback rate this month?",
      ];
  }
}

function CareerCoachContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialRoleContext = useMemo<CoachRoleContext | null>(() => {
    const jobTitle = searchParams.get("jobTitle") || undefined;
    const jobCompany = searchParams.get("jobCompany") || undefined;
    if (!jobTitle && !jobCompany) return null;
    return {
      jobId: searchParams.get("jobId") || undefined,
      jobTitle,
      jobCompany,
      jobUrl: searchParams.get("jobUrl") || undefined,
      overallScore: searchParams.get("overallScore") || undefined,
      missingSkills: searchParams.get("missingSkills") || undefined,
    };
  }, [searchParams]);

  const paramMode = searchParams.get("mode") as CoachMode | null;
  const paramResumeId = searchParams.get("resumeId") || null;

  const initialMode: CoachMode =
    paramMode === "role_specific" || initialRoleContext
      ? "role_specific"
      : MODES.some((m) => m.key === paramMode)
        ? (paramMode as CoachMode)
        : "general";

  const [activeTab, setActiveTab] = useState<"chat" | "plan">("chat");
  const [showMobileHistory, setShowMobileHistory] = useState(false);
  const [mode, setMode] = useState<CoachMode>(initialMode);
  const [roleContext, setRoleContext] = useState<CoachRoleContext | null>(initialRoleContext);

  const [contextSummary, setContextSummary] = useState<CareerContextSummary | null>(null);
  const [sessions, setSessions] = useState<CoachSession[]>([]);
  const [activeSession, setActiveSession] = useState<CoachSession | null>(null);
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [actionItems, setActionItems] = useState<CoachActionItem[]>([]);
  const [savedActionTitles, setSavedActionTitles] = useState<Set<string>>(new Set());

  const [inputText, setInputText] = useState("");
  const [isInitializing, setIsInitializing] = useState(true);
  const [isLoadingSession, setIsLoadingSession] = useState(false);
  const [isSending, setIsSending] = useState(false);

  // Action plan form & filters
  const [newGoalTitle, setNewGoalTitle] = useState("");
  const [newGoalPriority, setNewGoalPriority] = useState<ActionPriority>("medium");
  const [newGoalCategory, setNewGoalCategory] = useState<ActionCategory>("general");
  const [newGoalDueDate, setNewGoalDueDate] = useState("");
  const [goalFilter, setGoalFilter] = useState<GoalFilter>("all");
  const [isAddingGoal, setIsAddingGoal] = useState(false);

  // Inline session rename state
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [isSavingRename, setIsSavingRename] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, 80);
  }, []);

  const loadInitialData = useCallback(async () => {
    setIsInitializing(true);
    try {
      const [sessionsRes, itemsRes] = await Promise.all([
        fetch("/api/coach/sessions").then((r) => r.json()),
        fetch("/api/coach/action-items").then((r) => r.json()),
      ]);
      if (sessionsRes?.success) {
        setSessions(sessionsRes.sessions || []);
        setContextSummary(sessionsRes.contextSummary || null);
      }
      if (itemsRes?.success) {
        const items: CoachActionItem[] = itemsRes.items || [];
        setActionItems(items);
        setSavedActionTitles(new Set(items.map((i) => i.title.toLowerCase())));
      }
    } catch (err) {
      console.error("[Web Coach] Init error:", err);
      toast.error("Failed to load Career Coach context.");
    } finally {
      setIsInitializing(false);
    }
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  const handleSelectSession = async (session: CoachSession) => {
    setShowMobileHistory(false);
    setActiveTab("chat");
    setIsLoadingSession(true);
    try {
      const res = await fetch(`/api/coach/sessions/${session.id}`);
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Failed to load session");
      }
      setActiveSession(data.session);
      setMessages(data.messages || []);
      setMode(data.session.mode || "general");
      if (data.session.context_metadata && Object.keys(data.session.context_metadata).length > 0) {
        setRoleContext(data.session.context_metadata);
      } else {
        setRoleContext(null);
      }
      scrollToBottom();
    } catch (err: any) {
      toast.error(err?.message || "Could not load conversation.");
    } finally {
      setIsLoadingSession(false);
    }
  };

  const handleStartNewSession = () => {
    setShowMobileHistory(false);
    setActiveTab("chat");
    setActiveSession(null);
    setMessages([]);
    if (!initialRoleContext) {
      setRoleContext(null);
      if (mode === "role_specific") setMode("general");
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    try {
      const res = await fetch(`/api/coach/sessions/${sessionId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete session");
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (activeSession?.id === sessionId) {
        setActiveSession(null);
        setMessages([]);
      }
      if (renamingSessionId === sessionId) {
        setRenamingSessionId(null);
        setRenameDraft("");
      }
      toast.success("Coaching session deleted");
    } catch (err: any) {
      toast.error(err?.message || "Could not delete session");
    }
  };

  const handleStartRenameSession = (session: CoachSession) => {
    setRenamingSessionId(session.id);
    setRenameDraft(session.title);
  };

  const handleCancelRenameSession = () => {
    setRenamingSessionId(null);
    setRenameDraft("");
  };

  const handleSaveRenameSession = async (sessionId: string) => {
    const trimmed = renameDraft.trim();
    if (!trimmed || isSavingRename) return;
    setIsSavingRename(true);
    try {
      const res = await fetch(`/api/coach/sessions/${sessionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Failed to rename session");
      }
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, title: data.session.title } : s))
      );
      if (activeSession?.id === sessionId) {
        setActiveSession((prev) => (prev ? { ...prev, title: data.session.title } : prev));
      }
      setRenamingSessionId(null);
      setRenameDraft("");
      toast.success("Session renamed");
    } catch (err: any) {
      toast.error(err?.message || "Could not rename session");
    } finally {
      setIsSavingRename(false);
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? inputText).trim();
    if (!text || isSending) return;

    setInputText("");
    setIsSending(true);

    const optimisticUserMsg: CoachMessage = {
      id: `temp_user_${Date.now()}`,
      session_id: activeSession?.id || "pending",
      role: "user",
      content: text,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);
    scrollToBottom();

    try {
      const res = await fetch("/api/coach/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: activeSession?.id || null,
          message: text,
          mode,
          contextMetadata: roleContext,
          linkedJobId: roleContext?.jobId || null,
          linkedResumeId: paramResumeId || contextSummary?.primaryResumeId || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Career Coach failed to respond.");
      }

      setActiveSession(data.session);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUserMsg.id),
        data.userMessage,
        data.assistantMessage,
      ]);
      setSessions((prev) => [data.session, ...prev.filter((s) => s.id !== data.session.id)]);
      scrollToBottom();
    } catch (err: any) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
      toast.error(err?.message || "Career Coach could not respond right now.");
    } finally {
      setIsSending(false);
    }
  };

  const handleSaveSuggestedAction = async (action: SuggestedAction) => {
    const key = action.title.toLowerCase();
    if (savedActionTitles.has(key)) return;

    setSavedActionTitles((prev) => new Set([...prev, key]));
    try {
      const res = await fetch("/api/coach/action-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: action.title,
          description: action.description,
          priority: action.priority,
          category: action.category,
          actionRoute: action.actionRoute || null,
          sessionId: activeSession?.id || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) throw new Error(data?.error || "Failed to save goal");
      setActionItems((prev) => [data.item, ...prev]);
      toast.success("Added to your Career Action Plan");
    } catch (err: any) {
      setSavedActionTitles((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      toast.error(err?.message || "Could not save goal");
    }
  };

  const handleAddCustomGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newGoalTitle.trim();
    if (!title || isAddingGoal) return;
    setIsAddingGoal(true);
    try {
      const dueDateIso = newGoalDueDate
        ? new Date(`${newGoalDueDate}T12:00:00Z`).toISOString()
        : null;
      const res = await fetch("/api/coach/action-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          priority: newGoalPriority,
          category: newGoalCategory,
          dueDate: dueDateIso,
          sessionId: activeSession?.id || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) throw new Error(data?.error || "Failed to add goal");
      setActionItems((prev) => [data.item, ...prev]);
      setSavedActionTitles((prev) => new Set([...prev, data.item.title.toLowerCase()]));
      setNewGoalTitle("");
      setNewGoalDueDate("");
      toast.success("Career goal added");
    } catch (err: any) {
      toast.error(err?.message || "Could not add goal");
    } finally {
      setIsAddingGoal(false);
    }
  };

  const handleToggleGoal = async (item: CoachActionItem) => {
    const nextDone = !item.is_completed;
    setActionItems((prev) =>
      prev.map((i) => (i.id === item.id ? { ...i, is_completed: nextDone } : i))
    );
    try {
      const res = await fetch("/api/coach/action-items", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, isCompleted: nextDone }),
      });
      if (!res.ok) throw new Error("Failed to update goal");
    } catch (err: any) {
      setActionItems((prev) =>
        prev.map((i) => (i.id === item.id ? { ...i, is_completed: item.is_completed } : i))
      );
      toast.error(err?.message || "Could not update goal");
    }
  };

  const handleDeleteGoal = async (id: string) => {
    const backup = actionItems;
    const remaining = actionItems.filter((i) => i.id !== id);
    setActionItems(remaining);
    setSavedActionTitles(new Set(remaining.map((i) => i.title.toLowerCase())));
    try {
      const res = await fetch(`/api/coach/action-items?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to delete goal");
    } catch (err: any) {
      setActionItems(backup);
      setSavedActionTitles(new Set(backup.map((i) => i.title.toLowerCase())));
      toast.error(err?.message || "Could not delete goal");
    }
  };

  const handleOpenTool = (rawRoute?: string | null) => {
    const target = resolveWebRoute(rawRoute);
    if (target) router.push(target);
  };

  const pendingCount = useMemo(
    () => actionItems.filter((i) => !i.is_completed).length,
    [actionItems]
  );
  const completedCount = actionItems.length - pendingCount;
  const highPriorityCount = useMemo(
    () => actionItems.filter((i) => !i.is_completed && i.priority === "high").length,
    [actionItems]
  );
  const filteredActionItems = useMemo(() => {
    switch (goalFilter) {
      case "pending":
        return actionItems.filter((i) => !i.is_completed);
      case "high":
        return actionItems.filter((i) => !i.is_completed && i.priority === "high");
      case "completed":
        return actionItems.filter((i) => i.is_completed);
      default:
        return actionItems;
    }
  }, [actionItems, goalFilter]);
  const starterPrompts = useMemo(
    () => getStarterPrompts(mode, contextSummary, roleContext),
    [mode, contextSummary, roleContext]
  );

  const renderAppLinkIcon = (icon: CoachAppLink["icon"]) => {
    switch (icon) {
      case "resume":
        return <FileText className="w-4 h-4 text-blue-600" />;
      case "applications":
        return <Briefcase className="w-4 h-4 text-indigo-600" />;
      case "interview":
        return <Mic className="w-4 h-4 text-violet-600" />;
      case "matcher":
        return <Target className="w-4 h-4 text-amber-600" />;
      default:
        return <Sparkles className="w-4 h-4 text-emerald-600" />;
    }
  };

  const renderSessionsList = () => (
    <div className="flex flex-col h-full">
      <button
        type="button"
        onClick={handleStartNewSession}
        className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer mb-4"
      >
        <Plus className="w-4 h-4" />
        New Coaching Session
      </button>

      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 px-1">
        Saved Sessions ({sessions.length})
      </p>

      <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
        {sessions.length === 0 ? (
          <p className="text-xs text-slate-400 font-medium px-1 py-4">
            Your coaching conversations sync automatically across Web &amp; Mobile.
          </p>
        ) : (
          sessions.map((s) => {
            const isCurrent = activeSession?.id === s.id;
            const isRenaming = renamingSessionId === s.id;
            return (
              <div
                key={s.id}
                className={`group flex items-center gap-1.5 p-2.5 rounded-xl border transition-colors ${
                  isCurrent
                    ? "bg-indigo-50 border-indigo-200"
                    : "bg-white border-slate-100 hover:border-slate-200 hover:bg-slate-50"
                }`}
              >
                {isRenaming ? (
                  <div className="flex items-center gap-1.5 flex-1 min-w-0">
                    <input
                      type="text"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleSaveRenameSession(s.id);
                        } else if (e.key === "Escape") {
                          handleCancelRenameSession();
                        }
                      }}
                      maxLength={120}
                      autoFocus
                      className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-white border border-indigo-300 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveRenameSession(s.id)}
                      disabled={isSavingRename || !renameDraft.trim()}
                      title="Save title"
                      className="p-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelRenameSession}
                      title="Cancel"
                      className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => handleSelectSession(s)}
                      className="flex-1 text-left min-w-0 cursor-pointer"
                    >
                      <p className="text-xs font-bold text-slate-900 truncate">{s.title}</p>
                      <p className="text-[10px] text-slate-400 font-semibold capitalize mt-0.5">
                        {s.mode.replace("_", " ")} •{" "}
                        {new Date(s.last_message_at).toLocaleDateString()}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStartRenameSession(s)}
                      title="Rename session"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 opacity-70 group-hover:opacity-100 transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSession(s.id)}
                      title="Delete session"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 opacity-70 group-hover:opacity-100 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <DashboardLayout>
      <div className="p-4 sm:p-6 lg:p-8 pb-24 lg:pb-8 max-w-7xl mx-auto">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-[10px] font-black uppercase tracking-wider mb-2">
              <Sparkles className="w-3.5 h-3.5" />
              Personalised AI Career Coach
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
              Your Dedicated Career Strategist
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 font-medium mt-0.5">
              {contextSummary
                ? `Synced with "${contextSummary.primaryResumeTitle || `${contextSummary.resumeCount} Resumes`}" • ${contextSummary.applicationsCount} Applications • ${pendingCount} Open Goals`
                : "Synced with your JobVanta resume, applications, and compatibility insights"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowMobileHistory(true)}
              className="xl:hidden inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-black hover:bg-slate-50 cursor-pointer"
            >
              <History className="w-4 h-4" />
              Sessions
            </button>

            <div className="inline-flex p-1 rounded-xl bg-white border border-slate-200 shadow-sm">
              <button
                type="button"
                onClick={() => setActiveTab("chat")}
                className={`px-4 py-2 rounded-lg text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                  activeTab === "chat"
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Coach Chat
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("plan")}
                className={`px-4 py-2 rounded-lg text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                  activeTab === "plan"
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                Action Plan
                {pendingCount > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                      activeTab === "plan"
                        ? "bg-white/20 text-white"
                        : "bg-indigo-100 text-indigo-700"
                    }`}
                  >
                    {pendingCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Main 2-Column Workspace */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Desktop Sessions Sidebar */}
          <aside className="hidden xl:block xl:col-span-3 bg-white rounded-3xl border border-slate-200/80 shadow-sm p-4 h-[calc(100vh-220px)] min-h-[560px]">
            {renderSessionsList()}
          </aside>

          {/* Primary Chat / Action Plan Column */}
          <div className="xl:col-span-9">
            {activeTab === "chat" ? (
              <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm flex flex-col h-[calc(100vh-220px)] min-h-[560px] overflow-hidden">
                {/* Role Banner & Coaching Mode Pills */}
                <div className="p-4 border-b border-slate-100 space-y-3 bg-slate-50/60">
                  {roleContext?.jobTitle && (
                    <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-900">
                      <div className="flex items-center gap-2 min-w-0">
                        <Briefcase className="w-4 h-4 text-indigo-600 shrink-0" />
                        <span className="truncate font-semibold">
                          Coaching for:{" "}
                          <strong className="font-black">{roleContext.jobTitle}</strong>
                          {roleContext.jobCompany ? ` @ ${roleContext.jobCompany}` : ""}
                          {roleContext.overallScore ? ` (${roleContext.overallScore}% fit)` : ""}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setRoleContext(null);
                          if (mode === "role_specific") setMode("general");
                        }}
                        className="text-indigo-500 hover:text-indigo-700 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {roleContext?.jobTitle && (
                      <button
                        type="button"
                        onClick={() => setMode("role_specific")}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-black border whitespace-nowrap transition-colors cursor-pointer ${
                          mode === "role_specific"
                            ? "bg-indigo-700 border-indigo-700 text-white"
                            : "bg-white border-slate-200 text-slate-700 hover:border-indigo-300"
                        }`}
                      >
                        <Target className="w-3.5 h-3.5" />
                        This Role
                      </button>
                    )}
                    {MODES.map((m) => {
                      const Icon = m.icon;
                      const selected = mode === m.key;
                      return (
                        <button
                          key={m.key}
                          type="button"
                          onClick={() => setMode(m.key)}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-black border whitespace-nowrap transition-colors cursor-pointer ${
                            selected
                              ? m.activeBg
                              : "bg-white border-slate-200 text-slate-700 hover:border-slate-300"
                          }`}
                        >
                          <Icon className={`w-3.5 h-3.5 ${selected ? "text-white" : m.textColor}`} />
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Chat Body */}
                <div className="flex-1 overflow-y-auto p-5 space-y-5">
                  {isInitializing || isLoadingSession ? (
                    <div className="h-full flex flex-col items-center justify-center gap-3 text-slate-500">
                      <Loader2 className="w-7 h-7 text-indigo-600 animate-spin" />
                      <p className="text-xs font-bold">Loading your personalised career context...</p>
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="max-w-2xl mx-auto space-y-6 py-2">
                      <div className="p-6 rounded-3xl bg-gradient-to-br from-slate-900 via-indigo-950 to-indigo-800 text-white space-y-3 shadow-lg">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sky-400/20 text-sky-300 text-[10px] font-black uppercase tracking-wider">
                          <Sparkles className="w-3 h-3" />
                          Personalised Strategy
                        </span>
                        <h2 className="text-xl font-black leading-snug">
                          Hi {contextSummary?.userName || "there"}, how can I accelerate your career today?
                        </h2>
                        <p className="text-sm text-indigo-100/90 leading-relaxed">
                          {contextSummary?.primaryResumeTitle
                            ? `I'm synced with "${contextSummary.primaryResumeTitle}"${
                                contextSummary.topSkills.length
                                  ? ` (${contextSummary.topSkills.slice(0, 4).join(", ")})`
                                  : ""
                              }${
                                contextSummary.applicationsCount > 0
                                  ? ` and ${contextSummary.applicationsCount} tracked application(s)`
                                  : ""
                              }. Ask me anything about positioning, interviews, skill gaps, or salary negotiation.`
                            : "Ask me about resume positioning, interview preparation, skill gaps, or salary negotiation. Create a resume anytime for deeper personalisation."}
                        </p>

                        {contextSummary && contextSummary.topSkillGaps.length > 0 && (
                          <div className="mt-2 p-3 rounded-2xl bg-white/10 border border-white/10">
                            <p className="text-[10px] font-black text-amber-300 uppercase tracking-wider">
                              Top Skill Gaps Detected
                            </p>
                            <p className="text-xs font-bold text-white mt-0.5">
                              {contextSummary.topSkillGaps.slice(0, 5).join(" • ")}
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="space-y-2.5">
                        <p className="text-[11px] font-black text-slate-400 uppercase tracking-widest">
                          Suggested Starting Points
                        </p>
                        {starterPrompts.map((promptText, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => handleSend(promptText)}
                            className="w-full p-4 rounded-2xl bg-slate-50 hover:bg-indigo-50/70 border border-slate-200 hover:border-indigo-300 flex items-center gap-3 text-left transition-all cursor-pointer group"
                          >
                            <MessageSquare className="w-4 h-4 text-indigo-600 shrink-0" />
                            <span className="flex-1 text-sm font-semibold text-slate-800">
                              {promptText}
                            </span>
                            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-600 group-hover:translate-x-0.5 transition-all" />
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <>
                      {messages.map((msg) => {
                        const isUser = msg.role === "user";
                        const suggestedActions = msg.metadata?.suggestedActions || [];
                        const appLinks = msg.metadata?.appLinks || [];

                        return (
                          <div
                            key={msg.id}
                            className={`flex items-start gap-3 ${isUser ? "justify-end" : "justify-start"}`}
                          >
                            {!isUser && (
                              <div className="w-8 h-8 rounded-full bg-indigo-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                                <Bot className="w-4 h-4" />
                              </div>
                            )}

                            <div className={`max-w-[85%] space-y-2.5 ${isUser ? "items-end flex flex-col" : ""}`}>
                              <div
                                className={`px-4 py-3 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap ${
                                  isUser
                                    ? "bg-blue-600 text-white rounded-br-sm font-medium"
                                    : "bg-slate-50 border border-slate-200/80 text-slate-800 rounded-bl-sm font-medium"
                                }`}
                              >
                                {!isUser && (
                                  <div className="flex items-center gap-2 flex-wrap mb-1">
                                    <p className="text-[10px] font-black text-indigo-600 uppercase tracking-wider">
                                      AI Career Coach
                                    </p>
                                    {msg.metadata?.source === "fallback" && (
                                      <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-[9px] font-black uppercase tracking-wider">
                                        Strategy Guide (Offline Fallback)
                                      </span>
                                    )}
                                  </div>
                                )}
                                {msg.content}
                              </div>

                              {/* Suggested Actions */}
                              {!isUser && suggestedActions.length > 0 && (
                                <div className="space-y-2 w-full">
                                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-1">
                                    Recommended Actions
                                  </p>
                                  {suggestedActions.map((act, idx) => {
                                    const isSaved = savedActionTitles.has(act.title.toLowerCase());
                                    return (
                                      <div
                                        key={`${act.title}-${idx}`}
                                        className="p-3 rounded-2xl bg-white border border-blue-100 shadow-xs flex items-center justify-between gap-3"
                                      >
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-2 flex-wrap">
                                            <span
                                              className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase border ${
                                                act.priority === "high"
                                                  ? "bg-rose-50 text-rose-600 border-rose-200"
                                                  : act.priority === "low"
                                                    ? "bg-slate-100 text-slate-600 border-slate-200"
                                                    : "bg-amber-50 text-amber-700 border-amber-200"
                                              }`}
                                            >
                                              {act.priority}
                                            </span>
                                            <p className="text-xs font-extrabold text-slate-900">
                                              {act.title}
                                            </p>
                                          </div>
                                          {act.description && (
                                            <p className="text-xs text-slate-500 mt-1">
                                              {act.description}
                                            </p>
                                          )}
                                        </div>

                                        <button
                                          type="button"
                                          onClick={() => handleSaveSuggestedAction(act)}
                                          disabled={isSaved}
                                          className={`shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-black border transition-colors cursor-pointer ${
                                            isSaved
                                              ? "bg-emerald-50 border-emerald-200 text-emerald-700 cursor-default"
                                              : "bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-700"
                                          }`}
                                        >
                                          {isSaved ? (
                                            <>
                                              <CheckCircle2 className="w-3.5 h-3.5" />
                                              Saved
                                            </>
                                          ) : (
                                            <>
                                              <Plus className="w-3.5 h-3.5" />
                                              Add
                                            </>
                                          )}
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {/* Cross-Platform Deep-Link Cards */}
                              {!isUser && appLinks.length > 0 && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full">
                                  {appLinks.map((link, idx) => {
                                    const webHref = resolveWebRoute(link.route);
                                    if (!webHref) return null;
                                    return (
                                      <button
                                        key={`${link.route}-${idx}`}
                                        type="button"
                                        onClick={() => router.push(webHref)}
                                        className="p-3 rounded-2xl bg-indigo-50/80 hover:bg-indigo-100/80 border border-indigo-200 flex items-center gap-3 text-left transition-colors cursor-pointer"
                                      >
                                        <div className="w-8 h-8 rounded-xl bg-white flex items-center justify-center shrink-0">
                                          {renderAppLinkIcon(link.icon)}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                          <p className="text-xs font-black text-indigo-950 truncate">
                                            {link.label}
                                          </p>
                                          {link.subtitle && (
                                            <p className="text-[11px] text-indigo-700 truncate">
                                              {link.subtitle}
                                            </p>
                                          )}
                                        </div>
                                        <ArrowRight className="w-4 h-4 text-indigo-600 shrink-0" />
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {isSending && (
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-indigo-600 text-white flex items-center justify-center shrink-0">
                            <Bot className="w-4 h-4" />
                          </div>
                          <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-500">
                            <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
                            Crafting personalised advice...
                          </div>
                        </div>
                      )}
                      <div ref={messagesEndRef} />
                    </>
                  )}
                </div>

                {/* Composer */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSend();
                  }}
                  className="p-4 border-t border-slate-100 bg-slate-50/70"
                >
                  <div className="flex items-end gap-2 bg-white border border-slate-300 focus-within:border-indigo-500 rounded-2xl p-2 pl-4 shadow-xs transition-colors">
                    <textarea
                      rows={1}
                      value={inputText}
                      onChange={(e) => setInputText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          handleSend();
                        }
                      }}
                      placeholder="Ask your AI Career Coach anything... (Press Enter to send)"
                      disabled={isSending}
                      className="flex-1 resize-none bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none py-2 max-h-32"
                    />
                    <button
                      type="submit"
                      disabled={!inputText.trim() || isSending}
                      className="w-10 h-10 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              /* My Career Action Plan View */
              <div className="space-y-5">
                {/* Summary Card */}
                <div className="bg-white rounded-3xl border border-indigo-100 shadow-sm p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-black text-slate-900">My Career Action Plan</h2>
                      <p className="text-xs text-slate-500 font-semibold mt-0.5">
                        {completedCount} of {actionItems.length} goals completed • Synced with Mobile
                      </p>
                    </div>
                    <span className="px-3.5 py-1.5 rounded-full bg-indigo-50 text-indigo-700 text-sm font-black">
                      {actionItems.length > 0
                        ? Math.round((completedCount / actionItems.length) * 100)
                        : 0}
                      %
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                      style={{
                        width: `${
                          actionItems.length > 0
                            ? Math.round((completedCount / actionItems.length) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>

                {/* Add Custom Goal */}
                <form
                  onSubmit={handleAddCustomGoal}
                  className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-5 space-y-3"
                >
                  <label className="block text-xs font-black text-slate-600 uppercase tracking-wider">
                    Add a Career Goal
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newGoalTitle}
                      onChange={(e) => setNewGoalTitle(e.target.value)}
                      placeholder="e.g., Add metrics to top 3 resume bullets"
                      className="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="submit"
                      disabled={!newGoalTitle.trim() || isAddingGoal}
                      className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {isAddingGoal ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Plus className="w-4 h-4" />
                      )}
                      Add Goal
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex items-center gap-1.5">
                      {(["high", "medium", "low"] as ActionPriority[]).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setNewGoalPriority(p)}
                          className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase transition-colors cursor-pointer ${
                            newGoalPriority === p
                              ? "bg-indigo-600 text-white"
                              : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                          }`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>

                    <select
                      value={newGoalCategory}
                      onChange={(e) => setNewGoalCategory(e.target.value as ActionCategory)}
                      aria-label="Goal category"
                      className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700 focus:outline-none focus:border-indigo-500 cursor-pointer"
                    >
                      {ACTION_CATEGORIES.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>

                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700">
                      <Calendar className="w-3.5 h-3.5 text-slate-500" />
                      <input
                        type="date"
                        value={newGoalDueDate}
                        onChange={(e) => setNewGoalDueDate(e.target.value)}
                        aria-label="Target due date"
                        className="bg-transparent text-[11px] font-bold text-slate-700 focus:outline-none cursor-pointer"
                      />
                    </label>
                  </div>
                </form>

                {/* Filter Bar */}
                {actionItems.length > 0 && (
                  <div className="flex items-center gap-2 flex-wrap">
                    {(
                      [
                        { key: "all", label: `All (${actionItems.length})` },
                        { key: "pending", label: `Pending (${pendingCount})` },
                        { key: "high", label: `High Priority (${highPriorityCount})` },
                        { key: "completed", label: `Completed (${completedCount})` },
                      ] as { key: GoalFilter; label: string }[]
                    ).map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setGoalFilter(f.key)}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-black border transition-colors cursor-pointer ${
                          goalFilter === f.key
                            ? "bg-indigo-600 border-indigo-600 text-white"
                            : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Checklist */}
                {actionItems.length === 0 ? (
                  <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center space-y-3">
                    <CheckSquare className="w-10 h-10 text-slate-300 mx-auto" />
                    <h3 className="text-base font-black text-slate-900">No Action Items Yet</h3>
                    <p className="text-sm text-slate-500 max-w-md mx-auto">
                      Chat with your AI Career Coach and click &quot;Add&quot; on recommended actions, or add your own career goal above.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab("chat")}
                      className="mt-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-black cursor-pointer"
                    >
                      Ask AI Coach for a Plan
                    </button>
                  </div>
                ) : filteredActionItems.length === 0 ? (
                  <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center space-y-2">
                    <p className="text-sm font-black text-slate-800">No goals match this filter</p>
                    <button
                      type="button"
                      onClick={() => setGoalFilter("all")}
                      className="px-4 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black cursor-pointer"
                    >
                      Show All Goals
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredActionItems.map((item) => {
                      const webToolHref = resolveWebRoute(item.action_route);
                      const dueDateObj = item.due_date ? new Date(item.due_date) : null;
                      const isOverdue =
                        !item.is_completed &&
                        dueDateObj &&
                        !Number.isNaN(dueDateObj.getTime()) &&
                        dueDateObj.getTime() < Date.now();
                      return (
                        <div
                          key={item.id}
                          className={`p-4 rounded-2xl border flex items-start gap-3 transition-colors ${
                            item.is_completed
                              ? "bg-slate-50 border-slate-200 opacity-75"
                              : "bg-white border-slate-200 shadow-xs"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleToggleGoal(item)}
                            className="mt-0.5 cursor-pointer"
                            aria-label="Toggle goal completion"
                          >
                            {item.is_completed ? (
                              <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                            ) : (
                              <Circle className="w-5 h-5 text-slate-300 hover:text-indigo-500" />
                            )}
                          </button>

                          <div className="flex-1 min-w-0 space-y-1">
                            <p
                              className={`text-sm font-extrabold ${
                                item.is_completed
                                  ? "line-through text-slate-400"
                                  : "text-slate-900"
                              }`}
                            >
                              {item.title}
                            </p>
                            {item.description && (
                              <p className="text-xs text-slate-500">{item.description}</p>
                            )}
                            <div className="flex items-center gap-2 flex-wrap pt-1">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                                  item.priority === "high"
                                    ? "bg-rose-50 text-rose-600"
                                    : item.priority === "low"
                                      ? "bg-slate-100 text-slate-600"
                                      : "bg-amber-50 text-amber-700"
                                }`}
                              >
                                {item.priority}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold capitalize">
                                {item.category}
                              </span>
                              {dueDateObj && !Number.isNaN(dueDateObj.getTime()) && (
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                    isOverdue
                                      ? "bg-rose-50 text-rose-700"
                                      : "bg-slate-100 text-slate-600"
                                  }`}
                                >
                                  <Calendar className="w-3 h-3" />
                                  {isOverdue ? "Overdue • " : "Due "}
                                  {dueDateObj.toLocaleDateString()}
                                </span>
                              )}
                              {webToolHref && !item.is_completed && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenTool(item.action_route)}
                                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-black cursor-pointer"
                                >
                                  Open Tool
                                  <ArrowRight className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleDeleteGoal(item.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 cursor-pointer"
                            aria-label="Delete goal"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile / Tablet Sessions Drawer Modal */}
      {showMobileHistory && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 xl:hidden">
          <div className="bg-white rounded-3xl w-full max-w-md max-h-[80vh] p-5 flex flex-col shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-black text-slate-900">Coaching Sessions</h3>
              <button
                type="button"
                onClick={() => setShowMobileHistory(false)}
                className="p-1.5 rounded-lg bg-slate-100 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-hidden">{renderSessionsList()}</div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}

export default function CareerCoachPage() {
  return (
    <Suspense
      fallback={
        <DashboardLayout>
          <div className="p-12 flex items-center justify-center">
            <Loader2 className="w-7 h-7 text-indigo-600 animate-spin" />
          </div>
        </DashboardLayout>
      }
    >
      <CareerCoachContent />
    </Suspense>
  );
}
