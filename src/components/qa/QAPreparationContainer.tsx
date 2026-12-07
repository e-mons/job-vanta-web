"use client";

import { useState, useEffect, useCallback } from "react";
import { Sparkles, ArrowLeft, Bot, Zap, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { useSubscriptionStore } from "@/store/useSubscription";
import { PLAN_PRICING_MONTHLY_USD } from "@/config/planCatalog";
import UpgradeModal from "@/components/shared/UpgradeModal";
import QAGenerationLoading from "./QAGenerationLoading";
import QAGenerationError from "./QAGenerationError";
import QAPreparationHero from "./QAPreparationHero";
import QAReadinessCard, { type RiskFilterValue } from "./QAReadinessCard";
import QAQuestionCard from "./QAQuestionCard";
import QAAllQuestionsView from "./QAAllQuestionsView";
import QAWhatYouSentDrawer from "./QAWhatYouSentDrawer";
import QAPracticeModal from "./QAPracticeModal";
import QAFiveMinuteRefreshModal from "./QAFiveMinuteRefreshModal";
import QANervousModeModal from "./QANervousModeModal";
import QACareerStoryBankModal from "./QACareerStoryBankModal";
import QAPostInterviewCheckInModal from "./QAPostInterviewCheckInModal";
import type { 
  QAWorkspace, 
  QAStage, 
  QAQuestion, 
  QAAnswer, 
  QAClarification, 
  ApplicationMemory, 
  RiskRadarSummary, 
  ReadinessBreakdown, 
  StageJourneySummary, 
  QAAnswerActiveVersion,
  RiskGroupType,
  QAPracticeAttempt,
  FiveMinuteRefreshPayload,
  NervousModePayload,
  UserCareerStory,
  RoundLearningSummary,
} from "@shared/types/qa";

interface QAPreparationContainerProps {
  applicationId: string;
}

export default function QAPreparationContainer({ applicationId }: QAPreparationContainerProps) {
  // Loading & State variables
  const [isLoading, setIsLoading] = useState(true);
  const [isPreparing, setIsPreparing] = useState(false);
  const [isTransitioningStage, setIsTransitioningStage] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Subscription check
  const { getPlanTier, fetchSubscription, fetchUsage, usage, isLoading: isSubLoading, status: subStatus } = useSubscriptionStore();
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);

  // Ensure subscription and usage are fetched on mount
  useEffect(() => {
    if (subStatus === "none") {
      fetchSubscription().catch(() => {});
    }
    fetchUsage().catch(() => {});
  }, [subStatus, fetchSubscription, fetchUsage]);

  // Core domain data
  const [workspace, setWorkspace] = useState<QAWorkspace | null>(null);
  const [stages, setStages] = useState<QAStage[]>([]);
  const [activeStage, setActiveStage] = useState<QAStage | null>(null);
  const [questions, setQuestions] = useState<(QAQuestion & { answer: QAAnswer | null; riskGroup?: RiskGroupType })[]>([]);
  const [clarifications, setClarifications] = useState<QAClarification[]>([]);
  const [memory, setMemory] = useState<ApplicationMemory | null>(null);
  const [radar, setRadar] = useState<RiskRadarSummary | null>(null);
  const [journeySummary, setJourneySummary] = useState<StageJourneySummary | null>(null);
  const [roundLearning, setRoundLearning] = useState<RoundLearningSummary | null>(null);

  // Modal payloads
  const [refreshData, setRefreshData] = useState<FiveMinuteRefreshPayload | null>(null);
  const [nervousData, setNervousData] = useState<NervousModePayload | null>(null);

  // Application metadata
  const [applicationMeta, setApplicationMeta] = useState<{ title: string; company: string; location?: string | null; status: string }>({
    title: "Job Application",
    company: "Company",
    location: null,
    status: "applied",
  });

  // UI state
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [viewMode, setViewMode] = useState<"single" | "all">("single");
  const [isWhatYouSentOpen, setIsWhatYouSentOpen] = useState(false);
  const [isPracticeOpen, setIsPracticeOpen] = useState(false);
  const [isRefreshOpen, setIsRefreshOpen] = useState(false);
  const [isNervousOpen, setIsNervousOpen] = useState(false);
  const [isStoryBankOpen, setIsStoryBankOpen] = useState(false);
  const [isCheckInOpen, setIsCheckInOpen] = useState(false);
  const [activeRiskFilter, setActiveRiskFilter] = useState<RiskFilterValue>("all");

  // Merge complete RiskRadarItem metadata onto question rows so risk_reason, evidence_strength, likelihood, and priority stay live
  const mergeRadarMetadata = useCallback(
    (
      list: (QAQuestion & { answer: QAAnswer | null; riskGroup?: RiskGroupType })[],
      loadedRadar: RiskRadarSummary | null
    ) => {
      if (!loadedRadar) return list;
      const allItems = [
        ...(loadedRadar.importantItems || []),
        ...(loadedRadar.prepareItems || []),
        ...(loadedRadar.strongItems || []),
      ];
      const byId = new Map(allItems.map((item) => [item.questionId, item]));
      return list.map((q) => {
        const matched = byId.get(q.id);
        if (!matched) return { ...q, riskGroup: q.riskGroup || ("prepare" as RiskGroupType) };
        return {
          ...q,
          riskGroup: matched.riskGroup,
          risk_reason: matched.riskReason || q.risk_reason || null,
          evidence_strength: matched.evidenceStrength || q.evidence_strength,
          question_likelihood: matched.questionLikelihood || q.question_likelihood,
          preparation_priority: matched.preparationPriority || q.preparation_priority,
        };
      });
    },
    []
  );

  // 1. Fetch Complete Q&A State
  const loadQASystemState = useCallback(async () => {
    try {
      setIsLoading(true);
      setErrorMessage(null);

      // Fetch Workspace & Questions
      const res = await fetch(`/api/qa/${applicationId}`);
      if (!res.ok) {
        if (res.status === 404) {
          throw new Error("Application not found");
        }
        throw new Error("Failed to load preparation workspace");
      }

      const { data } = await res.json();
      setWorkspace(data.workspace);
      setStages(data.stages || []);
      const stageList = Array.isArray(data.stages) ? data.stages : [];
      const resolvedStage =
        data.activeStage ||
        stageList.find((s: any) => s.is_active === true) ||
        [...stageList].reverse().find((s: any) => s.status === "in_progress" || s.status === "completed") ||
        stageList[0] ||
        null;
      setActiveStage(resolvedStage);

      if (data.applicationMeta) {
        setApplicationMeta(data.applicationMeta);
      }

      if (data.workspace?.status === "preparing") {
        setIsPreparing(true);
      } else {
        setIsPreparing(false);
      }

      // Read raw questions from API response (support both questions and questionsWithAnswers keys)
      const rawQuestions = data.questions || data.questionsWithAnswers || [];

      // If workspace is ready, load radar, journey, clarifications, memory, and round learning
      if (data.workspace?.status === "ready" && rawQuestions.length > 0) {
        const stageQuery = resolvedStage?.id ? `?stageId=${encodeURIComponent(resolvedStage.id)}` : "";
        const [radarRes, journeyRes, clarRes, memRes, learningRes] = await Promise.all([
          fetch(`/api/qa/${applicationId}/radar${stageQuery}`),
          fetch(`/api/qa/${applicationId}/journey${stageQuery}`),
          fetch(`/api/qa/${applicationId}/clarifications`),
          fetch(`/api/qa/${applicationId}/memory`),
          fetch(`/api/qa/interview/${applicationId}/round-learning`),
        ]);

        let loadedRadar: RiskRadarSummary | null = null;
        if (radarRes.ok) {
          const radarData = await radarRes.json();
          loadedRadar = radarData.data;
          setRadar(radarData.data);
        }

        if (journeyRes.ok) {
          const journeyData = await journeyRes.json();
          setJourneySummary(journeyData.data);
        }

        if (clarRes.ok) {
          const clarData = await clarRes.json();
          setClarifications(clarData.data || []);
        }

        if (memRes.ok) {
          const memData = await memRes.json();
          setMemory(memData.data);
        }

        if (learningRes.ok) {
          const learningData = await learningRes.json();
          setRoundLearning(learningData.data || null);
        }

        // Merge full Risk Radar metadata (riskGroup, risk_reason, evidence_strength, question_likelihood, preparation_priority)
        setQuestions(mergeRadarMetadata(rawQuestions, loadedRadar));
      } else {
        setQuestions(rawQuestions);
      }
    } catch (err: any) {
      console.error("[QAPreparationContainer Load Error]:", err);
      setErrorMessage(err?.message || "Could not load preparation details.");
    } finally {
      setIsLoading(false);
    }
  }, [applicationId, mergeRadarMetadata]);

  useEffect(() => {
    loadQASystemState();
  }, [loadQASystemState]);

  // 2. Trigger "Prepare Me" (First-time or explicit regeneration)
  const handlePrepareMe = async (forceRegenerate: boolean = false) => {
    setIsPreparing(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/qa/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId,
          stageType: activeStage?.stage_type || "application",
          forceRegenerate,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        if (errJson.code === "PLAN_UPGRADE_REQUIRED" || res.status === 403) {
          setIsUpgradeModalOpen(true);
          return;
        }
        throw new Error(errJson.error || "Failed to generate preparation questions.");
      }

      const json = await res.json();
      if (json.data?.questions && json.data.questions.length > 0) {
        setQuestions(json.data.questions);
      }

      toast.success(forceRegenerate ? "Questions regenerated!" : "Preparation ready!");
      await loadQASystemState();
    } catch (err: any) {
      console.error("[Prepare Me Error]:", err);
      setErrorMessage(err?.message || "Preparation failed. Please try again.");
      toast.error(err?.message || "Preparation failed. Please try again.");
    } finally {
      setIsPreparing(false);
    }
  };

  // 3. Toggle Question Review state
  const handleToggleReview = async (questionId: string, isReviewed: boolean) => {
    // Optimistic update
    setQuestions((prev) =>
      prev.map((q) => (q.id === questionId ? { ...q, is_reviewed: isReviewed } : q))
    );

    if (isReviewed) {
      toast.success("Marked as ready!");
    }

    try {
      const res = await fetch(`/api/qa/questions/${questionId}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isReviewed }),
      });

      if (!res.ok) throw new Error("Failed to update review status");

      // Refresh radar and readiness in background
      const stageQuery = activeStage?.id ? `?stageId=${encodeURIComponent(activeStage.id)}` : "";
      const [radarRes, journeyRes] = await Promise.all([
        fetch(`/api/qa/${applicationId}/radar${stageQuery}`),
        fetch(`/api/qa/${applicationId}/journey${stageQuery}`),
      ]);
      if (radarRes.ok) {
        const nextRadar = (await radarRes.json()).data;
        setRadar(nextRadar);
        setQuestions((prev) => mergeRadarMetadata(prev, nextRadar));
      }
      if (journeyRes.ok) {
        const journeyData = await journeyRes.json();
        setJourneySummary(journeyData.data);
      }
    } catch (err) {
      console.error("Toggle review error:", err);
      // Revert on error
      setQuestions((prev) =>
        prev.map((q) => (q.id === questionId ? { ...q, is_reviewed: !isReviewed } : q))
      );
      toast.error("Failed to update review status");
    }
  };

  // 4. Submit Inline Clarification
  const handleSubmitClarification = async (clarificationId: string, responseValue: string) => {
    try {
      const res = await fetch("/api/qa/clarifications/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clarificationId,
          responseValue,
          scope: "global",
        }),
      });

      if (!res.ok) throw new Error("Failed to submit clarification");

      const { data } = await res.json();

      // Update question answer in state
      if (data.updatedAnswer) {
        setQuestions((prev) =>
          prev.map((q) =>
            q.answer?.id === data.updatedAnswer.id
              ? { ...q, answer: data.updatedAnswer }
              : q
          )
        );
      }

      // Remove pending clarification from list
      setClarifications((prev) => prev.filter((c) => c.id !== clarificationId));
      toast.success("Answer adapted to your background!");

      // Refresh radar and journey
      const stageQuery = activeStage?.id ? `?stageId=${encodeURIComponent(activeStage.id)}` : "";
      const [radarRes, journeyRes] = await Promise.all([
        fetch(`/api/qa/${applicationId}/radar${stageQuery}`),
        fetch(`/api/qa/${applicationId}/journey${stageQuery}`),
      ]);
      if (radarRes.ok) {
        const nextRadar = (await radarRes.json()).data;
        setRadar(nextRadar);
        setQuestions((prev) => mergeRadarMetadata(prev, nextRadar));
      }
      if (journeyRes.ok) setJourneySummary((await journeyRes.json()).data);
    } catch (err) {
      console.error("Submit clarification error:", err);
      toast.error("Could not save clarification");
    }
  };

  // 5. Update User-Edited Answer
  const handleUpdateAnswer = async (
    answerId: string,
    userEditedText: string | null,
    activeVersion?: QAAnswerActiveVersion
  ) => {
    try {
      const res = await fetch(`/api/qa/answers/${answerId}/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userEditedAnswer: userEditedText,
          activeVersion,
        }),
      });

      if (!res.ok) throw new Error("Failed to update answer");

      const { data: updated } = await res.json();

      setQuestions((prev) =>
        prev.map((q) => (q.answer?.id === answerId ? { ...q, answer: updated } : q))
      );
      if (updated?.truth_status === "conflict") {
        toast.warning(
          "Saved, but Truth Lock flagged a contradiction with your submitted application snapshot."
        );
      } else {
        toast.success(userEditedText ? "Custom answer saved!" : "Answer reset to AI default");
      }

      // Sync Risk Radar & Readiness since edited answers can introduce or clear Truth Lock conflicts
      const stageQuery = activeStage?.id ? `?stageId=${encodeURIComponent(activeStage.id)}` : "";
      const [radarRes, journeyRes] = await Promise.all([
        fetch(`/api/qa/${applicationId}/radar${stageQuery}`),
        fetch(`/api/qa/${applicationId}/journey${stageQuery}`),
      ]);
      if (radarRes.ok) {
        const nextRadar = (await radarRes.json()).data;
        setRadar(nextRadar);
        setQuestions((prev) => mergeRadarMetadata(prev, nextRadar));
      }
      if (journeyRes.ok) {
        setJourneySummary((await journeyRes.json()).data);
      }
    } catch (err) {
      console.error("Update answer error:", err);
      toast.error("Failed to update answer");
    }
  };

  // 5b. Multi-Stage Journey Switcher
  const handleSelectStage = async (targetStageType: QAStage["stage_type"]) => {
    if (isTransitioningStage || targetStageType === activeStage?.stage_type) return;
    setIsTransitioningStage(true);
    try {
      const res = await fetch("/api/qa/stage/transition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId,
          targetStageType,
        }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.code === "PLAN_UPGRADE_REQUIRED" || res.status === 403) {
          setIsUpgradeModalOpen(true);
          return;
        }
        throw new Error(json.error || "Failed to switch interview stage.");
      }

      setCurrentQuestionIndex(0);
      if (json.data?.summary) {
        setJourneySummary(json.data.summary);
      }
      toast.success(json.data?.diff?.message || "Switched interview preparation stage!");
      await loadQASystemState();
    } catch (err: any) {
      toast.error(err?.message || "Could not switch interview stage.");
    } finally {
      setIsTransitioningStage(false);
    }
  };

  // 6. 5-Minute Refresh Modal Opener (scoped to active stage)
  const handleOpenRefresh = async () => {
    try {
      const stageQuery = activeStage?.id ? `?stageId=${encodeURIComponent(activeStage.id)}` : "";
      const res = await fetch(`/api/qa/${applicationId}/refresh${stageQuery}`);
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Could not load 5-Minute Refresh briefing.");
      }
      const json = await res.json();
      setRefreshData(json.data);
      setIsRefreshOpen(true);
    } catch (err: any) {
      console.error("Refresh modal fetch error:", err);
      toast.error(err?.message || "Could not load 5-Minute Refresh briefing.");
    }
  };

  // 7. Nervous Mode Modal Opener (scoped to active stage)
  const handleOpenNervous = async () => {
    try {
      const stageQuery = activeStage?.id ? `?stageId=${encodeURIComponent(activeStage.id)}` : "";
      const res = await fetch(`/api/qa/${applicationId}/nervous${stageQuery}`);
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Could not load calm briefing.");
      }
      const json = await res.json();
      setNervousData(json.data);
      setIsNervousOpen(true);
    } catch (err: any) {
      console.error("Nervous modal fetch error:", err);
      toast.error(err?.message || "Could not load calm briefing.");
    }
  };

  // 8. Practice Success Handler
  const handlePracticeSuccess = async (attempt: QAPracticeAttempt) => {
    if (attempt.feedback?.overallVerdict === "ready") {
      setQuestions((prev) =>
        prev.map((q) =>
          q.id === attempt.question_id ? { ...q, is_reviewed: true } : q
        )
      );

      toast.success("Great job! Practice completed and marked ready.");

      // Refresh both radar and journey so Risk Radar & Readiness stay live
      const stageQuery = activeStage?.id ? `?stageId=${encodeURIComponent(activeStage.id)}` : "";
      const [radarRes, journeyRes] = await Promise.all([
        fetch(`/api/qa/${applicationId}/radar${stageQuery}`),
        fetch(`/api/qa/${applicationId}/journey${stageQuery}`),
      ]);
      if (radarRes.ok) {
        const nextRadar = (await radarRes.json()).data;
        setRadar(nextRadar);
        setQuestions((prev) => mergeRadarMetadata(prev, nextRadar));
      }
      if (journeyRes.ok) {
        setJourneySummary((await journeyRes.json()).data);
      }
    }
  };

  // Apply a Career Story (STAR) into the active question's answer and track usage
  const handleApplyStory = async (story: UserCareerStory) => {
    const safeIdx = Math.min(Math.max(0, currentQuestionIndex), Math.max(0, questions.length - 1));
    const targetQ = questions[safeIdx] || questions[0];
    if (!targetQ?.answer?.id) {
      toast.error("Select a prepared question first to apply this story.");
      return;
    }

    const adaptedAnswer = `During my experience with ${story.title}:\n\n${story.situation}\n\n${story.action}\n\nAs a result, ${story.result}`;
    await handleUpdateAnswer(targetQ.answer.id, adaptedAnswer, "custom");

    fetch(`/api/qa/stories/${story.id}/use`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        applicationId,
        questionId: targetQ.id,
        stageId: activeStage?.id || null,
      }),
    }).catch(() => {});
  };

  // Handle Risk Filter click
  const handleFilterGroup = (group: RiskFilterValue) => {
    setActiveRiskFilter(group);
    if (group !== "all") {
      setViewMode("all");
    }
  };

  // Render Loading States
  if (isPreparing) {
    return (
      <div className="max-w-4xl mx-auto py-10 px-4">
        <QAGenerationLoading
          jobTitle={applicationMeta.title}
          companyName={applicationMeta.company}
        />
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="min-h-[400px] flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 border-3 border-blue-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-slate-400 font-bold uppercase tracking-wider text-xs">
          Loading Interview Preparation...
        </p>
      </div>
    );
  }

  // Free Tier Plan Lock Screen (only lock if user is on Free tier, has no workspace for this app, and already exhausted their 1 free trial)
  const isFreeTier = !isSubLoading && subStatus !== "none" && getPlanTier() === "free";
  const hasExistingWorkspace = Boolean(workspace && workspace.status !== "not_prepared");
  const hasExhaustedFreeTrial = isFreeTier && !hasExistingWorkspace && (usage?.usage?.freeInterviewSessionsRemaining === 0);

  if (isFreeTier && hasExhaustedFreeTrial) {
    return (
      <div className="max-w-3xl mx-auto py-10 px-4 space-y-6">
        <div className="p-8 sm:p-10 rounded-3xl bg-gradient-to-br from-slate-950 via-slate-900 to-blue-950 text-white shadow-xl border border-slate-800 text-center space-y-6">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-blue-500/20 text-blue-400 border border-blue-500/30 text-xs font-black uppercase tracking-wider">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Job Hunter Pro Feature</span>
          </div>

          <h1 className="text-2xl sm:text-4xl font-black tracking-tight leading-tight">
            Unlock Your <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-cyan-300">Interview Coach</span>
          </h1>

          <p className="text-slate-300 text-sm leading-relaxed max-w-xl mx-auto">
            You have used your 1 Free Interview Practice Session included with the Starter plan ($0). Upgrade to <strong className="text-white">Job Hunter Pro (${PLAN_PRICING_MONTHLY_USD.pro}/mo)</strong> or <strong className="text-white">Career Accelerator (${PLAN_PRICING_MONTHLY_USD.unlimited}/mo)</strong> to practice likely questions, examine verified talking points, and rehearse with audio coaching across all applications.
          </p>

          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              onClick={() => setIsUpgradeModalOpen(true)}
              className="w-full sm:w-auto px-7 py-3.5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-xs shadow-lg shadow-blue-600/25 transition-all active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
            >
              <Zap className="w-4 h-4" />
              <span>Upgrade to Job Hunter Pro (${PLAN_PRICING_MONTHLY_USD.pro}/mo)</span>
            </button>

            <Link
              href="/applications"
              className="w-full sm:w-auto px-5 py-3.5 rounded-2xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs transition-all text-center border border-white/10"
            >
              Return to Applications
            </Link>
          </div>
        </div>

        <UpgradeModal
          isOpen={isUpgradeModalOpen}
          onClose={() => setIsUpgradeModalOpen(false)}
          targetTier="pro"
          featureContext="prepare_me"
          reason={`The Prepare Me feature (Job-Specific AI Questions & Answers) is available on Job Hunter Pro ($${PLAN_PRICING_MONTHLY_USD.pro}/mo) and Career Accelerator ($${PLAN_PRICING_MONTHLY_USD.unlimited}/mo) plans. Upgrade to continue.`}
        />
      </div>
    );
  }

  if (errorMessage && (!workspace || workspace.status === "failed")) {
    return (
      <div className="max-w-4xl mx-auto py-10 px-4">
        <QAGenerationError
          errorMessage={errorMessage}
          onRetry={() => handlePrepareMe(true)}
        />
      </div>
    );
  }

  // First-Time Experience (Not Prepared Yet)
  if (!workspace || workspace.status === "not_prepared" || questions.length === 0) {
    return (
      <div className="max-w-3xl mx-auto py-10 px-4">
        <div className="bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-10 shadow-sm text-center space-y-6">
          <Link
            href="/applications"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-blue-600 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Applications</span>
          </Link>

          <div className="w-16 h-16 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto shadow-inner">
            <Bot className="w-8 h-8" />
          </div>

          <div className="space-y-2 max-w-lg mx-auto">
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
              Prepare for {applicationMeta.title}
            </h1>
            <p className="text-slate-500 font-medium text-sm leading-relaxed">
              Jobvanta will analyze <strong className="text-slate-800">{applicationMeta.company}</strong>&apos;s requirements against your submitted resume to generate tailored interview questions and answers.
            </p>
          </div>

          <div className="pt-2">
            <button
              onClick={() => handlePrepareMe(false)}
              className="inline-flex items-center gap-2 px-8 py-4 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-black text-sm shadow-xl shadow-blue-600/25 transition-all hover:scale-[1.02] active:scale-[0.98]"
            >
              <Sparkles className="w-4 h-4" />
              <span>Prepare Me Now</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Active Question resolution
  const safeIndex = Math.min(Math.max(0, currentQuestionIndex), Math.max(0, questions.length - 1));
  const currentQuestion = questions[safeIndex] || questions[0];
  const pendingClarification = clarifications.find(
    (c) => c.question_id === currentQuestion?.id && c.status === "pending"
  );

  const fallbackReadiness: ReadinessBreakdown = {
    readinessScore: 75,
    readinessLevel: "Making Progress",
    totalQuestions: questions.length,
    reviewedCount: questions.filter((q) => q.is_reviewed).length,
    strongCount: questions.filter((q) => q.riskGroup === "strong").length,
    prepareCount: questions.filter((q) => q.riskGroup === "prepare").length,
    importantCount: questions.filter((q) => q.riskGroup === "important").length,
    unresolvedTruthCount: 0,
    activeStageType: activeStage?.stage_type || "application",
    activeStageTitle: activeStage?.title || "Application",
  };

  const readinessData = journeySummary?.readiness || fallbackReadiness;
  const reviewedIndices = questions
    .map((q, idx) => (q.is_reviewed ? idx : -1))
    .filter((idx) => idx !== -1);
  const importantIndices = questions
    .map((q, idx) => (q.riskGroup === "important" ? idx : -1))
    .filter((idx) => idx !== -1);

  return (
    <div className="max-w-4xl mx-auto space-y-5 pb-16">
      {/* Free Interview Prep Trial Active Banner */}
      {isFreeTier && (
        <div className="p-4 rounded-2xl bg-gradient-to-r from-blue-900/40 via-indigo-900/40 to-slate-900/40 border border-blue-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-500/20 text-blue-400 border border-blue-500/30 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs font-black text-white">Free Interview Prep Trial Active</p>
              <p className="text-[11px] text-slate-300">1 Full Practice Session included with Starter ($0). Upgrade to Job Hunter Pro (${PLAN_PRICING_MONTHLY_USD.pro}/mo) for unlimited prep on all applications.</p>
            </div>
          </div>
          <button
            onClick={() => setIsUpgradeModalOpen(true)}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs shrink-0 transition-all shadow-md shadow-blue-600/20 cursor-pointer"
          >
            Upgrade (${PLAN_PRICING_MONTHLY_USD.pro}/mo)
          </button>
        </div>
      )}

      {/* 1. Distraction-Free Header with Multi-Stage Journey & Toolkit Dropdown */}
      <QAPreparationHero
        jobTitle={applicationMeta.title}
        companyName={applicationMeta.company}
        location={applicationMeta.location}
        activeStageType={activeStage?.stage_type || "application"}
        preparedStageTypes={stages.map((s) => s.stage_type)}
        onSelectStage={handleSelectStage}
        isTransitioningStage={isTransitioningStage}
        onOpenWhatYouSent={() => setIsWhatYouSentOpen(true)}
        onRefreshPreparation={() => handlePrepareMe(true)}
        onOpenRefresh={handleOpenRefresh}
        onOpenNervous={handleOpenNervous}
        onOpenStoryBank={() => setIsStoryBankOpen(true)}
        onOpenCheckIn={() => setIsCheckInOpen(true)}
        isRefreshing={isPreparing}
        recentDiff={journeySummary?.recentDiff}
      />

      {/* 2. Compact Progress, Question Stepper & Risk Radar Priority Bar */}
      <QAReadinessCard
        readiness={readinessData}
        radar={radar}
        onFilterGroup={handleFilterGroup}
        activeFilter={activeRiskFilter}
        currentIndex={safeIndex}
        totalQuestions={questions.length}
        onSelectQuestion={(idx) => {
          setCurrentQuestionIndex(idx);
          setViewMode("single");
        }}
        onSelectQuestionById={(questionId) => {
          const foundIdx = questions.findIndex((q) => q.id === questionId);
          if (foundIdx !== -1) {
            setCurrentQuestionIndex(foundIdx);
            setViewMode("single");
          }
        }}
        reviewedIndices={reviewedIndices}
        importantIndices={importantIndices}
        viewMode={viewMode}
        onToggleViewMode={setViewMode}
      />

      {/* 2b. Previous Round Learning Insights Banner (closes Post-Interview Learning Loop) */}
      {roundLearning && (roundLearning.actualQuestions.length > 0 || roundLearning.feeling) && (
        <div className="p-4 sm:p-5 rounded-3xl bg-gradient-to-r from-indigo-50/90 to-blue-50/70 border border-indigo-200/80 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-indigo-600 text-white">
                Round Learning Active
              </span>
              <span className="text-xs font-extrabold text-slate-900">
                {roundLearning.previousRoundTitle}
                {roundLearning.feeling ? ` • Felt ${roundLearning.feeling}` : ""}
              </span>
              <span className="text-xs text-slate-500 font-semibold">
                ({roundLearning.actualQuestions.length} real question
                {roundLearning.actualQuestions.length === 1 ? "" : "s"} logged)
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handlePrepareMe(true)}
                disabled={isPreparing}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
              >
                Regenerate Using Learnings
              </button>
              <button
                type="button"
                onClick={() => setIsCheckInOpen(true)}
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold transition-colors cursor-pointer"
              >
                Log Another Round
              </button>
            </div>
          </div>

          {roundLearning.struggledTopics.length > 0 && (
            <p className="text-xs text-rose-900 bg-rose-50/80 border border-rose-200/70 rounded-xl px-3 py-2 font-medium">
              <strong className="font-bold">Focus Deeper Next Round: </strong>
              {roundLearning.struggledTopics.slice(0, 2).join(" • ")}
            </p>
          )}
        </div>
      )}

      {/* 3. Question Preparation View (Focus Mode 1-by-1 vs List View) */}
      {viewMode === "single" && currentQuestion ? (
        <QAQuestionCard
          question={currentQuestion}
          answer={currentQuestion.answer}
          pendingClarification={pendingClarification}
          currentIndex={safeIndex}
          totalQuestions={questions.length}
          onPrevious={() => setCurrentQuestionIndex((prev) => Math.max(0, prev - 1))}
          onNext={() => {
            if (safeIndex < questions.length - 1) {
              setCurrentQuestionIndex((prev) => prev + 1);
            } else {
              toast.success("You've reached the end! Review any question or practice aloud.");
              setViewMode("all");
            }
          }}
          onToggleReview={handleToggleReview}
          onSubmitClarification={handleSubmitClarification}
          onUpdateAnswer={handleUpdateAnswer}
          riskGroup={currentQuestion.riskGroup || "prepare"}
          onStartPractice={() => setIsPracticeOpen(true)}
          applicationId={applicationId}
          onOpenStoryBank={() => setIsStoryBankOpen(true)}
          onApplyStory={handleApplyStory}
          onSaveAsStory={async (answerText) => {
            try {
              const qText = currentQuestion.question_text || (currentQuestion as any).questionText || "Career Example";
              await fetch("/api/qa/stories", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  rawDraft: answerText,
                  title: `Example for: ${qText.slice(0, 45)}`,
                  applicationId,
                  sourceType: "qa_answer",
                  sourceId: currentQuestion.id,
                }),
              });
              toast.success("Saved to Career Story Bank!");
              setIsStoryBankOpen(true);
            } catch (err) {
              console.error("Save as story error:", err);
              toast.error("Failed to save to story bank");
            }
          }}
        />
      ) : (
        <QAAllQuestionsView
          questions={questions}
          activeFilter={activeRiskFilter}
          onChangeFilter={setActiveRiskFilter}
          onSelectQuestion={(idx) => {
            setCurrentQuestionIndex(idx);
            setViewMode("single");
          }}
          onToggleReview={handleToggleReview}
        />
      )}

      {/* "What You Sent" Drawer */}
      <QAWhatYouSentDrawer
        isOpen={isWhatYouSentOpen}
        onClose={() => setIsWhatYouSentOpen(false)}
        memory={memory}
        jobTitle={applicationMeta.title}
        companyName={applicationMeta.company}
      />

      {/* "Practice Answer" Modal */}
      {currentQuestion && (
        <QAPracticeModal
          isOpen={isPracticeOpen}
          onClose={() => setIsPracticeOpen(false)}
          question={currentQuestion}
          answer={currentQuestion.answer}
          onPracticeSuccess={handlePracticeSuccess}
        />
      )}

      {/* "5-Minute Interview Refresh" Modal */}
      <QAFiveMinuteRefreshModal
        isOpen={isRefreshOpen}
        onClose={() => setIsRefreshOpen(false)}
        data={refreshData}
        onSelectQuestionById={(questionId) => {
          const foundIdx = questions.findIndex((q) => q.id === questionId);
          if (foundIdx !== -1) {
            setCurrentQuestionIndex(foundIdx);
            setViewMode("single");
          }
        }}
      />

      {/* "I'm Nervous" Minimal Modal */}
      <QANervousModeModal
        isOpen={isNervousOpen}
        onClose={() => setIsNervousOpen(false)}
        data={nervousData}
        onStartPractice={(questionId) => {
          if (questionId) {
            const foundIdx = questions.findIndex((q) => q.id === questionId);
            if (foundIdx !== -1) {
              setCurrentQuestionIndex(foundIdx);
              setViewMode("single");
            }
          }
          setIsPracticeOpen(true);
        }}
      />

      {/* "Career Story Bank" Modal */}
      <QACareerStoryBankModal
        isOpen={isStoryBankOpen}
        onClose={() => setIsStoryBankOpen(false)}
        onSelectStory={handleApplyStory}
      />

      {/* "Post-Interview Check-In" Modal */}
      <QAPostInterviewCheckInModal
        isOpen={isCheckInOpen}
        onClose={() => setIsCheckInOpen(false)}
        applicationId={applicationId}
        stageId={activeStage?.id}
        roundLearning={roundLearning}
        onComplete={() => loadQASystemState()}
      />

      {/* Upgrade Modal (also accessible from active trial banner & stage transition 403) */}
      <UpgradeModal
        isOpen={isUpgradeModalOpen}
        onClose={() => setIsUpgradeModalOpen(false)}
        targetTier="pro"
        featureContext="prepare_me"
        reason={`Unlock unlimited AI Interview Prep across all applications on Job Hunter Pro ($${PLAN_PRICING_MONTHLY_USD.pro}/mo) or Career Accelerator ($${PLAN_PRICING_MONTHLY_USD.unlimited}/mo).`}
      />
    </div>
  );
}
