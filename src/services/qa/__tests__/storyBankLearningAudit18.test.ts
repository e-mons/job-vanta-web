import { describe, it, expect } from "vitest";
import { buildQAPrompt } from "../qaPromptBuilder";
import { recordStoryUsage } from "../qaStoryBankService";
import { recordInterviewCheckin, getRoundLearningSummary } from "../qaInterviewLearningService";
import { QAAuthorizationError, QANotFoundError } from "../qaContextBuilder";
import type { ApplicationQAContext, RoundLearningSummary } from "@shared/types/qa";

const baseContext: ApplicationQAContext = {
  applicationId: "app-18",
  userId: "user-18",
  status: "technical_interview",
  appliedAt: "2026-12-05T00:00:00.000Z",
  sourceHash: "hash-18",
  job: {
    title: "Staff Backend Engineer",
    company: "Stripe",
    description: "Build resilient payments infrastructure.",
    requirements: ["Distributed systems", "PostgreSQL"],
    location: "Remote",
    type: "Full-time",
    salary: null,
  },
  resume: {
    isSnapshot: true,
    personalInfo: { fullName: "Alex Rivera", location: "Austin" },
    skills: ["Go", "PostgreSQL"],
    experience: [{ company: "Acme", role: "Senior Backend Engineer", dates: "2020 - 2025", bullets: ["Scaled payments"] }],
    education: [],
  },
  coverLetter: null,
};

describe("Audit #18 — Career Story Bank & Post-Interview Learning Loop", () => {
  it("injects PREVIOUS_ROUND_LEARNING into buildQAPrompt when roundLearning is present and omits when null", () => {
    const promptWithout = buildQAPrompt(baseContext, "technical_interview", null);
    expect(promptWithout).not.toContain("<PREVIOUS_ROUND_LEARNING>");

    const learning: RoundLearningSummary = {
      previousRoundTitle: "Recruiter Screen",
      feeling: "okay",
      actualQuestions: [
        {
          id: "aq-1",
          user_id: "user-18",
          application_id: "app-18",
          stage_id: "stage-rec",
          question_text: "Explain how you handled idempotency under retries.",
          matched_predicted_question_id: null,
          difficulty_rating: "struggled",
          notes: null,
          source_type: "actually_asked",
          created_at: "2026-12-05T00:00:00.000Z",
          updated_at: "2026-12-05T00:00:00.000Z",
        },
      ],
      struggledTopics: ["Explain how you handled idempotency under retries."],
      wellHandledTopics: ["Walk through your background."],
      nextRoundPriorities: ["Deepen prepared examples for idempotency."],
    };

    const promptWith = buildQAPrompt(baseContext, "technical_interview", learning);
    expect(promptWith).toContain("<PREVIOUS_ROUND_LEARNING>");
    expect(promptWith).toContain("Recruiter Screen");
    expect(promptWith).toContain("idempotency under retries");
  });

  it("enforces user ownership in recordStoryUsage and rejects foreign/missing stories", async () => {
    const makeDb = (storyRow: any) => ({
      from: (table: string) => {
        if (table === "user_career_stories") {
          return {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: storyRow,
                  error: storyRow ? null : { message: "Not found" },
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                eq: async () => ({ error: null }),
              }),
            }),
          };
        }
        if (table === "qa_story_usage") {
          return {
            insert: (row: any) => ({
              select: () => ({
                single: async () => ({ data: { id: "u-1", ...row }, error: null }),
              }),
            }),
          };
        }
        return {};
      },
    });

    await expect(
      recordStoryUsage({
        storyId: "story-missing",
        userId: "user-18",
        clientSupabase: makeDb(null),
      })
    ).rejects.toThrow(QANotFoundError);

    await expect(
      recordStoryUsage({
        storyId: "story-foreign",
        userId: "user-18",
        clientSupabase: makeDb({ id: "story-foreign", user_id: "other-user", times_used: 2 }),
      })
    ).rejects.toThrow(QAAuthorizationError);

    const ok = await recordStoryUsage({
      storyId: "story-own",
      userId: "user-18",
      applicationId: "app-18",
      clientSupabase: makeDb({ id: "story-own", user_id: "user-18", times_used: 2 }),
    });
    expect(ok.story_id).toBe("story-own");
  });

  it("rejects check-in for a foreign applicationId with QAAuthorizationError", async () => {
    const mockDb = {
      from: (table: string) => {
        if (table === "job_applications") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { id: "app-other", user_id: "someone-else" }, error: null }),
              }),
            }),
          };
        }
        return {};
      },
    };

    await expect(
      recordInterviewCheckin({
        applicationId: "app-other",
        userId: "user-18",
        feeling: "good",
        clientSupabase: mockDb,
      })
    ).rejects.toThrow(QAAuthorizationError);
  });

  it("resolves real stage title from qa_preparation_stages in getRoundLearningSummary", async () => {
    const mockDb = {
      from: (table: string) => {
        if (table === "qa_actual_interview_questions") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  order: async () => ({
                    data: [
                      {
                        id: "aq-1",
                        stage_id: "stage-hm",
                        question_text: "Tell me about a time you resolved cross-team conflict.",
                        difficulty_rating: "struggled",
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "qa_interview_checkins") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  order: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({
                        data: { id: "chk-1", stage_id: "stage-hm", feeling: "okay", notes: "Review leadership metrics" },
                        error: null,
                      }),
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "qa_preparation_stages") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { title: "Hiring Manager Round" }, error: null }),
              }),
            }),
          };
        }
        return {};
      },
    };

    const summary = await getRoundLearningSummary("app-18", "user-18", mockDb);
    expect(summary).not.toBeNull();
    expect(summary?.previousRoundTitle).toBe("Hiring Manager Round");
    expect(summary?.struggledTopics).toContain("Tell me about a time you resolved cross-team conflict.");
    expect(summary?.nextRoundPriorities.join(" ")).toContain("Review leadership metrics");
  });
});
