import { describe, it, expect } from "vitest";
import {
  evaluateQuestionRisk,
  selectTopQuestionsToPrepare,
} from "../questionRiskRadarService";
import { toggleQuestionReview } from "../qaJourneyService";
import type { QAQuestion, QAAnswer, ApplicationMemory } from "@shared/types/qa";

function makeQuestion(overrides: Partial<QAQuestion> = {}): QAQuestion {
  return {
    id: "q-1",
    stage_id: "stage-1",
    workspace_id: "ws-1",
    user_id: "user-1",
    question_text: "Describe your architecture experience.",
    category: "technical",
    priority: "medium",
    risk_level: "low",
    what_employer_means: "Verifying hands-on architecture depth",
    order_index: 1,
    is_user_reported: false,
    is_reviewed: false,
    source_provenance: null,
    created_at: "2026-12-05T00:00:00.000Z",
    updated_at: "2026-12-05T00:00:00.000Z",
    ...overrides,
  };
}

function makeAnswer(overrides: Partial<QAAnswer> = {}): QAAnswer {
  return {
    id: "ans-1",
    question_id: "q-1",
    user_id: "user-1",
    suggested_quick: "Quick answer",
    suggested_normal: "Normal answer",
    suggested_detailed: "Detailed answer",
    user_edited_answer: null,
    active_version: "normal",
    answer_anchors: [],
    truth_status: "verified",
    verification_details: null,
    claims_payload: null,
    provenance: null,
    created_at: "2026-12-05T00:00:00.000Z",
    updated_at: "2026-12-05T00:00:00.000Z",
    ...overrides,
  };
}

describe("Audit #15 — Question Risk Radar & Prioritization", () => {
  it("never misclassifies medium/low priority + high risk questions as Strong", () => {
    const qMediumHigh = makeQuestion({ priority: "medium", risk_level: "high" });
    const qLowHigh = makeQuestion({ id: "q-2", priority: "low", risk_level: "high" });

    const res1 = evaluateQuestionRisk(qMediumHigh, makeAnswer());
    const res2 = evaluateQuestionRisk(qLowHigh, makeAnswer({ question_id: "q-2" }));

    expect(res1.riskGroup).toBe("prepare");
    expect(res1.evidenceStrength).toBe("limited");
    expect(res1.riskReason.length).toBeGreaterThan(10);
    expect(res2.riskGroup).toBe("prepare");
    expect(res2.riskGroup).not.toBe("strong");
  });

  it("escalates compensation questions when salary expectation diverged since submission", () => {
    const compQuestion = makeQuestion({
      id: "q-comp",
      category: "compensation",
      priority: "medium",
      risk_level: "low",
      question_text: "What are your salary expectations for this role?",
    });

    const memory = {
      applicationTruth: { statedSalaryExpectation: "$140,000" },
      divergences: { salaryRangeChanged: true },
    } as unknown as ApplicationMemory;

    const evaluated = evaluateQuestionRisk(compQuestion, makeAnswer({ question_id: "q-comp" }), memory);

    expect(evaluated.riskGroup).toBe("important");
    expect(evaluated.evidenceStrength).toBe("conflicting");
    expect(evaluated.preparationPriority).toBe("prepare_first");
    expect(evaluated.riskReason).toContain("$140,000");
  });

  it("escalates insufficient_evidence truth status to Important", () => {
    const q = makeQuestion({ priority: "low", risk_level: "low" });
    const a = makeAnswer({ truth_status: "insufficient_evidence" });

    const evaluated = evaluateQuestionRisk(q, a);
    expect(evaluated.riskGroup).toBe("important");
    expect(evaluated.evidenceStrength).toBe("missing");
    expect(evaluated.preparationPriority).toBe("prepare_first");
  });

  it("deterministically ranks conflict > needs_clarification > high/high > reviewed in Top-3 queue", () => {
    const items = [
      evaluateQuestionRisk(
        makeQuestion({ id: "q-reviewed-imp", priority: "high", risk_level: "high", is_reviewed: true }),
        makeAnswer({ question_id: "q-reviewed-imp", truth_status: "conflict" })
      ),
      evaluateQuestionRisk(
        makeQuestion({ id: "q-high-high", priority: "high", risk_level: "high", is_reviewed: false }),
        makeAnswer({ question_id: "q-high-high", truth_status: "verified" })
      ),
      evaluateQuestionRisk(
        makeQuestion({ id: "q-clarify", priority: "medium", risk_level: "low", is_reviewed: false }),
        makeAnswer({ question_id: "q-clarify", truth_status: "needs_clarification" })
      ),
      evaluateQuestionRisk(
        makeQuestion({ id: "q-conflict", priority: "low", risk_level: "low", is_reviewed: false }),
        makeAnswer({ question_id: "q-conflict", truth_status: "conflict" })
      ),
    ];

    const top3 = selectTopQuestionsToPrepare(items, 3);
    expect(top3.map((i) => i.questionId)).toEqual([
      "q-conflict",
      "q-clarify",
      "q-high-high",
    ]);
  });

  it("recalculates and persists readiness_score on stage & workspace when toggling review", async () => {
    const stageUpdates: any[] = [];
    const workspaceUpdates: any[] = [];
    const questions = [
      makeQuestion({ id: "q-1", priority: "high", risk_level: "low", is_reviewed: false }),
      makeQuestion({ id: "q-2", priority: "medium", risk_level: "low", is_reviewed: true }),
    ];

    const mockSupabase = {
      from: (table: string) => {
        if (table === "qa_questions") {
          return {
            select: () => ({
              eq: (col: string, val: string) => ({
                single: async () => ({
                  data: questions.find((q) => (q as any)[col] === val) || null,
                  error: null,
                }),
                order: async () => ({
                  data: questions.map((q) => ({
                    ...q,
                    answer: [makeAnswer({ question_id: q.id, truth_status: "verified" })],
                  })),
                  error: null,
                }),
              }),
            }),
            update: (patch: any) => ({
              eq: (_col: string, val: string) => ({
                select: () => ({
                  single: async () => {
                    const idx = questions.findIndex((q) => q.id === val);
                    questions[idx] = { ...questions[idx], ...patch };
                    return { data: questions[idx], error: null };
                  },
                }),
              }),
            }),
          };
        }
        if (table === "qa_preparation_stages") {
          return {
            update: (patch: any) => ({
              eq: async () => {
                stageUpdates.push(patch);
                return { error: null };
              },
            }),
          };
        }
        if (table === "application_qa_workspaces") {
          return {
            update: (patch: any) => ({
              eq: async () => {
                workspaceUpdates.push(patch);
                return { error: null };
              },
            }),
          };
        }
        return {};
      },
    };

    const updated = await toggleQuestionReview("q-1", true, "user-1", mockSupabase);
    expect(updated.is_reviewed).toBe(true);
    expect(stageUpdates.length).toBe(1);
    expect(stageUpdates[0].readiness_score).toBe(100);
    expect(stageUpdates[0].status).toBe("completed");
    expect(workspaceUpdates.length).toBe(1);
    expect(workspaceUpdates[0].readiness_score).toBe(100);
  });
});
