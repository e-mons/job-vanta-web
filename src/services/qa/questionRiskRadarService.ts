import type { 
  QAQuestion, 
  QAAnswer, 
  ApplicationMemory, 
  RiskRadarItem, 
  RiskRadarSummary, 
  FiveMinuteRefreshData, 
  QAStageType,
  RiskGroupType,
  EvidenceStrength,
  QuestionLikelihood,
  PreparationPriority
} from "@shared/types/qa";

/**
 * Evaluates individual question preparation risk and groups it into 🟢 Strong, 🟡 Prepare Carefully, or 🔴 Important To Prepare.
 */
export function evaluateQuestionRisk(
  question: QAQuestion,
  answer: QAAnswer | null,
  memory?: ApplicationMemory | null
): RiskRadarItem {
  let riskGroup: RiskGroupType = "prepare";
  let evidenceStrength: EvidenceStrength = "moderate";
  let questionLikelihood: QuestionLikelihood = "likely";
  let preparationPriority: PreparationPriority = "prepare_next";
  let riskReason = question.risk_reason || "";

  const truthStatus = answer?.truth_status || "verified";
  const isCompensationDivergence =
    Boolean(memory?.divergences?.salaryRangeChanged) &&
    (question.category === "compensation" ||
      /\b(salary|compensation|pay|package|rate)\b/i.test(
        question.question_text || (question as any).questionText || ""
      ));

  // 1. Critical Conflict from Truth Lock -> Highest Risk (🔴)
  if (truthStatus === "conflict") {
    riskGroup = "important";
    evidenceStrength = "conflicting";
    preparationPriority = "prepare_first";
    questionLikelihood = "very_likely";
    const conflictDetail = answer?.verification_details?.claims?.find(
      (c) => c.status === "conflict"
    );
    riskReason =
      conflictDetail?.conflictReason ||
      "Unresolved contradiction between historical application data and current statements.";
  }

  // 2. Compensation Divergence vs Submitted Application -> Highest Risk (🔴)
  else if (isCompensationDivergence) {
    riskGroup = "important";
    evidenceStrength = "conflicting";
    preparationPriority = "prepare_first";
    questionLikelihood = "very_likely";
    const submittedSalary = memory?.applicationTruth?.statedSalaryExpectation;
    riskReason = submittedSalary
      ? `Your current salary target differs from the ${submittedSalary} stated on this application. Align your framing before the interview.`
      : "Your salary expectation has changed since you submitted this application. Prepare a consistent, truthful framing.";
  }

  // 3. Missing Evidence / Needs Clarification -> High Risk (🔴)
  else if (
    truthStatus === "needs_clarification" ||
    truthStatus === "insufficient_evidence"
  ) {
    riskGroup = "important";
    evidenceStrength = "missing";
    preparationPriority = "prepare_first";
    questionLikelihood = "very_likely";
    riskReason =
      riskReason ||
      "Crucial job requirement lacks explicit resume evidence; clarify your real exposure before interviewing.";
  }

  // 4. High Risk / High Priority Role Requirement -> High Risk (🔴)
  else if (question.priority === "high" && question.risk_level === "high") {
    riskGroup = "important";
    evidenceStrength = "limited";
    preparationPriority = "prepare_first";
    questionLikelihood = "very_likely";
    riskReason =
      riskReason ||
      "Core job responsibility where employer expectations are high and answers will be scrutinized.";
  }

  // 5. High Risk with Medium/Low Priority -> Prepare Carefully (🟡), NEVER Strong
  else if (question.risk_level === "high") {
    riskGroup = "prepare";
    evidenceStrength = "limited";
    preparationPriority = "prepare_next";
    questionLikelihood = "likely";
    riskReason =
      riskReason ||
      "High-scrutiny topic where vague or improvised answers can raise red flags. Rehearse a clear, evidence-backed response.";
  }

  // 6. Moderate Requirement / Medium Risk / Unverified or Stale -> Prepare Carefully (🟡)
  else if (
    question.priority === "high" ||
    question.risk_level === "medium" ||
    truthStatus === "unverified" ||
    truthStatus === "stale"
  ) {
    riskGroup = "prepare";
    evidenceStrength =
      truthStatus === "unverified" || truthStatus === "stale"
        ? "limited"
        : "moderate";
    preparationPriority = "prepare_next";
    questionLikelihood = "likely";
    riskReason =
      riskReason ||
      "Important interview competency where structured STAR articulation will make a strong impression.";
  }

  // 7. Strong Evidence & Verified Background -> Strong Area (🟢)
  else {
    riskGroup = "strong";
    evidenceStrength = "strong";
    preparationPriority = "ready";
    questionLikelihood = question.priority === "low" ? "possible" : "likely";
    riskReason =
      riskReason ||
      "Your submitted resume directly supports this competency with verified career achievements.";
  }

  return {
    questionId: question.id,
    questionText: question.question_text || (question as any).questionText || "",
    category: question.category,
    priority: question.priority,
    riskLevel: question.risk_level,
    riskGroup,
    riskReason,
    evidenceStrength,
    questionLikelihood,
    preparationPriority,
    isReviewed: Boolean(question.is_reviewed),
    truthStatus,
    whatEmployerMeans: question.what_employer_means,
    answer,
  };
}

/**
 * Deterministically selects the Top N questions the user should practice first.
 */
export function selectTopQuestionsToPrepare(
  items: RiskRadarItem[],
  limit: number = 3
): RiskRadarItem[] {
  // Deterministic priority:
  // 1. Risk tier: Important (🔴) > Prepare (🟡) > Strong (🟢)
  // 2. Unreviewed before reviewed
  // 3. Truth severity: conflict > needs_clarification/insufficient_evidence > unverified/stale > verified
  // 4. Question priority: high > medium > low
  // 5. Risk level: high > medium > low
  const groupWeights: Record<RiskGroupType, number> = {
    important: 3,
    prepare: 2,
    strong: 1,
  };
  const truthWeights: Record<string, number> = {
    conflict: 4,
    needs_clarification: 3,
    insufficient_evidence: 3,
    unverified: 2,
    stale: 2,
    verified: 1,
    confirmed_by_user: 1,
  };
  const levelWeights: Record<string, number> = {
    high: 3,
    medium: 2,
    low: 1,
  };

  const sorted = [...items].sort((a, b) => {
    const groupDiff = groupWeights[b.riskGroup] - groupWeights[a.riskGroup];
    if (groupDiff !== 0) return groupDiff;

    if (a.isReviewed !== b.isReviewed) {
      return a.isReviewed ? 1 : -1;
    }

    const truthDiff =
      (truthWeights[b.truthStatus] || 1) - (truthWeights[a.truthStatus] || 1);
    if (truthDiff !== 0) return truthDiff;

    const priorityDiff =
      (levelWeights[b.priority] || 2) - (levelWeights[a.priority] || 2);
    if (priorityDiff !== 0) return priorityDiff;

    const riskDiff =
      (levelWeights[b.riskLevel] || 1) - (levelWeights[a.riskLevel] || 1);
    if (riskDiff !== 0) return riskDiff;

    return 0;
  });

  return sorted.slice(0, limit);
}

/**
 * Builds the 5-Minute Pre-Interview Refresh summary.
 */
export function buildFiveMinuteRefresh(
  items: RiskRadarItem[],
  memory?: ApplicationMemory | null
): FiveMinuteRefreshData {
  const topThree = selectTopQuestionsToPrepare(items, 3);

  // Extract candidate top strengths
  const strongItems = items.filter(i => i.riskGroup === "strong");
  const topStrengths: string[] = [];

  if (strongItems.length > 0) {
    strongItems.slice(0, 3).forEach(s => {
      topStrengths.push(s.whatEmployerMeans || s.questionText);
    });
  } else if (memory && memory.applicationTruth.submittedSkills.length > 0) {
    topStrengths.push(...memory.applicationTruth.submittedSkills.slice(0, 3).map(s => `Verified expertise in ${s}`));
  } else {
    topStrengths.push("Direct alignment with role requirements", "Strong communication fundamentals", "Clear career trajectory");
  }

  // Extract critical risks
  const importantItems = items.filter(i => i.riskGroup === "important");
  const criticalRisks: string[] = [];

  if (importantItems.length > 0) {
    importantItems.slice(0, 2).forEach(item => {
      criticalRisks.push(`${item.questionText}: ${item.riskReason}`);
    });
  } else {
    criticalRisks.push("Be ready to explain any technical trade-offs honestly without overstating unverified metrics.");
  }

  return {
    topThreeQuestions: topThree,
    topStrengths: topStrengths.slice(0, 3),
    criticalRisks: criticalRisks.slice(0, 2),
    quickReminder: "Take a breath before answering. State the situation briefly, emphasize your specific actions, and share the concrete result.",
  };
}

/**
 * Compiles the complete Question Risk Radar summary for a workspace stage.
 */
export function summarizeRiskRadar(
  questions: (QAQuestion & { answer: QAAnswer | null })[],
  workspaceId: string,
  stageType: QAStageType = "application",
  memory?: ApplicationMemory | null
): RiskRadarSummary {
  const evaluatedItems = questions.map(q => evaluateQuestionRisk(q, q.answer, memory));

  const strongItems = evaluatedItems.filter(i => i.riskGroup === "strong");
  const prepareItems = evaluatedItems.filter(i => i.riskGroup === "prepare");
  const importantItems = evaluatedItems.filter(i => i.riskGroup === "important");

  const topThreeQuestions = selectTopQuestionsToPrepare(evaluatedItems, 3);
  const fiveMinuteRefresh = buildFiveMinuteRefresh(evaluatedItems, memory);

  return {
    workspaceId,
    stageType,
    strongCount: strongItems.length,
    prepareCount: prepareItems.length,
    importantCount: importantItems.length,
    strongItems,
    prepareItems,
    importantItems,
    topThreeQuestions,
    fiveMinuteRefresh,
  };
}
