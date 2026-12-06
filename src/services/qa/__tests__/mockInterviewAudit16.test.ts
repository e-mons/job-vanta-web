import { describe, it, expect } from "vitest";
import {
  normalizeAudioMimeAndExt,
  createSignedPracticeAudioUrl,
  PracticeEvaluationOutputSchema,
  evaluateTypedPractice,
  recordPracticeAttempt,
  PRACTICE_AUDIO_BUCKET,
} from "../qaPracticeService";
import type { QAQuestion, QAAnswer, ApplicationMemory } from "@shared/types/qa";

const sampleQuestion: QAQuestion = {
  id: "q-16",
  stage_id: "stage-16",
  workspace_id: "ws-16",
  user_id: "user-16",
  question_text: "Tell me about a system bottleneck you resolved under pressure.",
  category: "technical",
  priority: "high",
  risk_level: "medium",
  what_employer_means: "Evaluating production debugging rigor and measurable impact.",
  order_index: 1,
  is_user_reported: false,
  is_reviewed: false,
  source_provenance: null,
  created_at: "2026-12-05T00:00:00.000Z",
  updated_at: "2026-12-05T00:00:00.000Z",
};

const sampleAnswer: QAAnswer = {
  id: "ans-16",
  question_id: "q-16",
  user_id: "user-16",
  suggested_quick: "Fixed database indexing under load.",
  suggested_normal: "Resolved PostgreSQL CPU spike and cut p99 latency.",
  suggested_detailed: "Full STAR story.",
  user_edited_answer: null,
  active_version: "normal",
  answer_anchors: [
    { fact: "PostgreSQL database CPU spike", sourceSection: "experience", confidence: "high" },
    { fact: "Reduced p99 latency by 60%", sourceSection: "experience", confidence: "high" },
  ],
  truth_status: "verified",
  verification_details: null,
  claims_payload: null,
  provenance: null,
  created_at: "2026-12-05T00:00:00.000Z",
  updated_at: "2026-12-05T00:00:00.000Z",
};

const sampleMemory = {
  applicationId: "app-16",
  userId: "user-16",
  jobTitle: "Senior Backend Engineer",
  companyName: "Stripe",
  appliedAt: "2026-12-05T00:00:00.000Z",
  applicationTruth: {
    hasSubmittedSnapshot: true,
    submittedResumeTitle: "Backend Resume",
    statedSalaryExpectation: null,
    statedAvailability: null,
    statedNoticePeriod: null,
    statedRelocation: null,
    statedWorkAuthorization: null,
    submittedSkills: ["PostgreSQL", "Node.js"],
    submittedExperienceYears: 5,
    submittedExperienceRoles: [{ company: "Acme", role: "Engineer", dates: "2021 - Present" }],
    submittedApplicationAnswers: {},
  },
  careerTruth: {
    currentResumeTitle: "Backend Resume",
    currentSkills: ["PostgreSQL", "Node.js"],
    currentExperienceYears: 5,
    currentExperienceRoles: [{ company: "Acme", role: "Engineer", dates: "2021 - Present" }],
    activeConfirmations: [],
  },
  divergences: {
    experienceYearsDiff: 0,
    newSkillsAddedSinceSubmission: [],
    rolesModifiedSinceSubmission: [],
    salaryRangeChanged: false,
  },
  provenance: {
    sourceSnapshotId: "snap-16",
    isHistoricalImmutable: true,
    reconstructedAt: "2026-12-05T00:00:00.000Z",
  },
} as ApplicationMemory;

describe("Audit #16 — Voice & Text Mock Interview Studio", () => {
  it("normalizes allowlisted audio MIME types and rejects non-audio uploads", () => {
    expect(normalizeAudioMimeAndExt("audio/webm;codecs=opus")).toEqual({
      contentType: "audio/webm",
      ext: "webm",
    });
    expect(normalizeAudioMimeAndExt("audio/m4a")).toEqual({
      contentType: "audio/mp4",
      ext: "m4a",
    });
    expect(normalizeAudioMimeAndExt("audio/mp4")).toEqual({
      contentType: "audio/mp4",
      ext: "m4a",
    });
    expect(normalizeAudioMimeAndExt("audio/wav")).toEqual({
      contentType: "audio/wav",
      ext: "wav",
    });
    expect(normalizeAudioMimeAndExt("application/pdf")).toBeNull();
    expect(normalizeAudioMimeAndExt("text/html")).toBeNull();
    expect(normalizeAudioMimeAndExt("")).toBeNull();
  });

  it("parses conversational followUpQuestion & followUpReason in evaluation schema", () => {
    const parsed = PracticeEvaluationOutputSchema.parse({
      transcript: "I fixed an index bottleneck.",
      strengths: ["Clear problem statement"],
      improvements: ["Add final latency metric"],
      coveredAnchors: ["PostgreSQL database CPU spike"],
      missedAnchors: ["Reduced p99 latency by 60%"],
      structureFeedback: "Solid STAR opening.",
      durationFeedback: "45s is concise.",
      overallVerdict: "nearly_ready",
      followUpQuestion: "How did you verify the index change wouldn't lock writes in production?",
      followUpReason: "Probing safe production rollout practices.",
    });

    expect(parsed.followUpQuestion).toContain("lock writes");
    expect(parsed.followUpReason).toContain("production rollout");
  });

  it("signs private practice audio URLs from qa_practice_audio bucket", async () => {
    const requestedBuckets: string[] = [];
    const mockSupabase = {
      storage: {
        from: (bucket: string) => {
          requestedBuckets.push(bucket);
          return {
            createSignedUrl: async (path: string, ttl: number) => ({
              data: { signedUrl: `https://signed.example/${bucket}/${path}?ttl=${ttl}` },
              error: null,
            }),
          };
        },
      },
    };

    const url = await createSignedPracticeAudioUrl(mockSupabase, "user-16/q-16/123.webm", 3600);
    expect(requestedBuckets).toEqual([PRACTICE_AUDIO_BUCKET]);
    expect(url).toContain("user-16/q-16/123.webm");
    expect(await createSignedPracticeAudioUrl(mockSupabase, null)).toBeNull();
  });

  it("produces deterministic anchor coverage and follow-up probe in fallback mode", async () => {
    const result = await evaluateTypedPractice({
      typedText:
        "During peak checkout traffic, our PostgreSQL database CPU spike hit 99%. I isolated a missing composite index and rolled it out concurrently, which reduced p99 latency by 60%.",
      question: sampleQuestion,
      answer: sampleAnswer,
      memory: sampleMemory,
      durationSeconds: 50,
    });

    expect(result.feedback.anchorCoverage.coveredAnchors.length).toBeGreaterThanOrEqual(1);
    expect(result.feedback.followUpQuestion).toBeTruthy();
    expect(result.feedback.followUpReason).toBeTruthy();
  });

  it("persists audio_storage_path and syncs stage/workspace readiness when verdict is ready", async () => {
    const stageUpdates: any[] = [];
    const workspaceUpdates: any[] = [];
    let insertedRow: any = null;

    const mockSupabase = {
      from: (table: string) => {
        if (table === "qa_practice_attempts") {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({ count: 0, error: null }),
              }),
            }),
            insert: (row: any) => ({
              select: () => ({
                single: async () => {
                  insertedRow = { id: "att-16", ...row };
                  return { data: insertedRow, error: null };
                },
              }),
            }),
          };
        }
        if (table === "qa_questions") {
          return {
            update: () => ({
              eq: async () => ({ error: null }),
            }),
            select: () => ({
              eq: () => ({
                order: async () => ({
                  data: [{ ...sampleQuestion, is_reviewed: true, answer: [sampleAnswer] }],
                  error: null,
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

    const attempt = await recordPracticeAttempt({
      questionId: "q-16",
      userId: "user-16",
      stageId: "stage-16",
      workspaceId: "ws-16",
      mode: "voice",
      userResponse: "Spoken transcript",
      transcript: "Spoken transcript",
      audioStoragePath: "user-16/q-16/12345.webm",
      score: 95,
      feedback: {
        strengths: ["Clear STAR structure"],
        improvements: ["Keep opening crisp"],
        anchorCoverage: { coveredAnchors: ["PostgreSQL database CPU spike"], missedAnchors: [] },
        structureFeedback: "Great flow",
        durationFeedback: "65s",
        truthCheck: { status: "verified" },
        overallVerdict: "ready",
        followUpQuestion: "How did you monitor replication lag?",
        followUpReason: "Probing operational safety.",
      },
      durationSeconds: 65,
      truthStatus: "verified",
      clientSupabase: mockSupabase,
    });

    expect(attempt.audio_storage_path).toBe("user-16/q-16/12345.webm");
    expect(stageUpdates.length).toBe(1);
    expect(stageUpdates[0].readiness_score).toBe(100);
    expect(workspaceUpdates.length).toBe(1);
    expect(workspaceUpdates[0].readiness_score).toBe(100);
  });
});
