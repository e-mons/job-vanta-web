import { describe, it, expect } from "vitest";
import {
  buildFiveMinuteRefreshPayload,
  buildNervousModePayload,
  generateStageEmployerQuestions,
} from "../qaRefreshService";

function createRefreshMockSupabase(opts: {
  experience?: any[];
  stories?: any[];
  stages?: any[];
  questions?: any[];
}) {
  const app = {
    id: "app-target",
    user_id: "user-1",
    status: "applied",
    crm_stage: "applied",
    created_at: "2026-12-05T00:00:00.000Z",
    resume_id: null,
    resume_snapshot: {
      title: "Frontend Resume",
      skills: ["React", "TypeScript"],
      experience: opts.experience ?? [],
    },
    filled_fields: { salaryExpectation: "$150,000", noticePeriod: "2 weeks" },
    metadata: { title: "Senior Frontend Engineer", company: "Stripe", requirements: ["Own checkout performance"] },
  };

  const stages = opts.stages || [
    { id: "stage-app", workspace_id: "ws-target", stage_type: "application", title: "Application", is_active: false, stage_order: 1 },
    { id: "stage-tech", workspace_id: "ws-target", stage_type: "technical_interview", title: "Technical Interview", is_active: true, stage_order: 4 },
  ];

  const questions = opts.questions || [
    {
      id: "q-other-app",
      workspace_id: "ws-other",
      stage_id: "stage-other",
      user_id: "user-1",
      question_text: "Question from WRONG application",
      category: "general",
      priority: "high",
      risk_level: "high",
      order_index: 1,
      answer: [],
    },
    {
      id: "q-old-stage",
      workspace_id: "ws-target",
      stage_id: "stage-app",
      user_id: "user-1",
      question_text: "Old application stage question",
      category: "general",
      priority: "high",
      risk_level: "low",
      order_index: 1,
      answer: [],
    },
    {
      id: "q-active-stage",
      workspace_id: "ws-target",
      stage_id: "stage-tech",
      user_id: "user-1",
      question_text: "How would you optimize Stripe Checkout bundle latency?",
      category: "technical",
      priority: "high",
      risk_level: "high",
      order_index: 1,
      answer: [
        {
          id: "ans-active",
          question_id: "q-active-stage",
          truth_status: "verified",
          suggested_quick: "Code splitting and edge caching.",
          answer_anchors: [{ fact: "Reduced checkout bundle by 40%" }],
        },
      ],
    },
  ];

  function makeFilterChain(rows: any[]) {
    let filtered = [...rows];
    const chain: any = {
      eq(col: string, val: any) {
        filtered = filtered.filter((r) => r[col] === val);
        return chain;
      },
      ilike() {
        return chain;
      },
      order() {
        return chain;
      },
      limit(n: number) {
        filtered = filtered.slice(0, n);
        return chain;
      },
      maybeSingle: async () => ({ data: filtered[0] || null, error: null }),
      single: async () => ({ data: filtered[0] || null, error: filtered[0] ? null : { message: "Not found" } }),
      then(resolve: any) {
        return Promise.resolve({ data: filtered, error: null }).then(resolve);
      },
    };
    return chain;
  }

  return {
    from: (table: string) => {
      if (table === "job_applications") {
        return { select: () => makeFilterChain([app]) };
      }
      if (table === "application_qa_workspaces") {
        return { select: () => makeFilterChain([{ id: "ws-target", application_id: "app-target", user_id: "user-1", status: "ready" }]) };
      }
      if (table === "qa_preparation_stages") {
        return { select: () => makeFilterChain(stages) };
      }
      if (table === "qa_questions") {
        return { select: () => makeFilterChain(questions) };
      }
      if (table === "user_career_stories") {
        return { select: () => makeFilterChain(opts.stories || []) };
      }
      if (table === "resumes" || table === "user_career_confirmations" || table === "user_application_details" || table === "cover_letters") {
        return { select: () => makeFilterChain([]) };
      }
      return { select: () => makeFilterChain([]) };
    },
  };
}

describe("Audit #17 — 5-Minute Pre-Interview Refresh & Nervous Mode", () => {
  it("scopes 5-Minute Refresh strictly to active stage and excludes other stages", async () => {
    const mockDb = createRefreshMockSupabase({
      experience: [{ company: "Acme", role: "Frontend Engineer", dates: "2021 - 2025", bullets: ["Shipped fast UI"] }],
    });

    const payload = await buildFiveMinuteRefreshPayload("app-target", "user-1", mockDb);

    expect(payload.activeStageTitle).toBe("Technical Interview");
    expect(payload.topThreeQuestions).toHaveLength(1);
    expect(payload.topThreeQuestions[0].questionId).toBe("q-active-stage");
    expect(payload.whatYouSentSummary.salaryExpectation).toBe("$150,000");
    expect(payload.whatYouSentSummary.noticePeriod).toBe("2 weeks");
  });

  it("prevents cross-application question leakage in Nervous Mode and handles 0 years honestly", async () => {
    const mockDb = createRefreshMockSupabase({
      experience: [], // 0 calculated years
      stories: [
        {
          id: "story-1",
          user_id: "user-1",
          truth_status: "verified",
          is_favorite: true,
          times_used: 3,
          title: "Checkout Latency Overhaul",
          situation: "Checkout p95 slowed down.",
          action: "Implemented streaming SSR.",
          result: "Cut TTI by 38%.",
        },
      ],
    });

    const payload = await buildNervousModePayload("app-target", "user-1", mockDb);

    // Must return THIS application's active stage question, NEVER q-other-app or q-old-stage
    expect(payload.firstQuestion.id).toBe("q-active-stage");
    // Must use verified favorite Career Story
    expect(payload.strongestExample.role).toBe("Checkout Latency Overhaul");
    expect(payload.strongestExample.story).toContain("Cut TTI by 38%");
    // Must NEVER say "0+ years"
    expect(payload.threeThingsToRemember.join(" ")).not.toContain("0+ years");
  });

  it("generates stage-tailored employer questions for phone_screen and offer_discussion", () => {
    const phoneQs = generateStageEmployerQuestions("Stripe", "Frontend Engineer", "phone_screen");
    const offerQs = generateStageEmployerQuestions("Stripe", "Frontend Engineer", "offer_discussion");

    expect(phoneQs).toHaveLength(3);
    expect(offerQs).toHaveLength(3);
    expect(offerQs.join(" ").toLowerCase()).toContain("compensation");
  });
});
