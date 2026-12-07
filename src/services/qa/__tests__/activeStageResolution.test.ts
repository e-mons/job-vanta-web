import { describe, it, expect, vi, beforeEach } from "vitest";
import { resolveActiveQAStage } from "../qaStageMapper";
import { getOrCreateQAWorkspace } from "../qaWorkspaceService";
import { transitionStage } from "../qaJourneyService";
import * as qaEngineService from "../qaEngineService";

function makeStages(overrides: Array<Partial<any>> = []) {
  const base = [
    { id: "st-1", stage_type: "application", stage_order: 1, status: "not_started", is_active: false },
    { id: "st-2", stage_type: "recruiter_screening", stage_order: 2, status: "not_started", is_active: false },
    { id: "st-3", stage_type: "technical_interview", stage_order: 3, status: "not_started", is_active: false },
    { id: "st-4", stage_type: "hiring_manager", stage_order: 4, status: "not_started", is_active: false },
  ];
  return base.map((s, idx) => ({ ...s, ...(overrides[idx] || {}) }));
}

describe("Phase 1: Active QA Stage Initialization & Deterministic Resolution", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("resolveActiveQAStage", () => {
    it("returns null for empty or null stage arrays", () => {
      expect(resolveActiveQAStage([])).toBeNull();
      expect(resolveActiveQAStage(null)).toBeNull();
      expect(resolveActiveQAStage(undefined)).toBeNull();
    });

    it("prioritizes an explicit valid requestedStageId above is_active", () => {
      const stages = makeStages([{ is_active: true, status: "in_progress" }, {}, {}, {}]);
      const resolved = resolveActiveQAStage(stages, {
        requestedStageId: "st-3",
        canonicalStageType: "application",
      });
      expect(resolved?.id).toBe("st-3");
    });

    it("falls through safely when requestedStageId does not exist", () => {
      const stages = makeStages([{ is_active: true, status: "in_progress" }, {}, {}, {}]);
      const resolved = resolveActiveQAStage(stages, {
        requestedStageId: "non-existent",
        canonicalStageType: "application",
      });
      expect(resolved?.id).toBe("st-1");
    });

    it("picks the explicitly active stage when is_active is true", () => {
      const stages = makeStages([
        { status: "completed", is_active: false },
        { status: "in_progress", is_active: true },
        {},
        {},
      ]);
      const resolved = resolveActiveQAStage(stages, { canonicalStageType: "application" });
      expect(resolved?.id).toBe("st-2");
    });

    it("recovers the progressed stage instead of last unprepared stage when all is_active flags are false", () => {
      // Exact production regression scenario: application has 10 questions (in_progress),
      // hiring_manager has 0 questions (not_started), and all stages have is_active = false.
      const stages = makeStages([
        { status: "in_progress", is_active: false },
        { status: "not_started", is_active: false },
        { status: "not_started", is_active: false },
        { status: "not_started", is_active: false },
      ]);
      const resolved = resolveActiveQAStage(stages, { canonicalStageType: "application" });
      expect(resolved?.id).toBe("st-1");
      expect(resolved?.stage_type).toBe("application");
    });

    it("selects the latest progressed stage when multiple stages have progress and no is_active flag", () => {
      const stages = makeStages([
        { status: "completed", is_active: false },
        { status: "in_progress", is_active: false },
        { status: "not_started", is_active: false },
        { status: "not_started", is_active: false },
      ]);
      const resolved = resolveActiveQAStage(stages, { canonicalStageType: "application" });
      expect(resolved?.id).toBe("st-2");
    });

    it("matches canonicalStageType when no stage is active or progressed", () => {
      const stages = makeStages();
      const resolved = resolveActiveQAStage(stages, { canonicalStageType: "recruiter_screening" });
      expect(resolved?.id).toBe("st-2");
    });

    it("falls back to the first stage by stage_order (never last stage) even when input array is unsorted", () => {
      const unsortedStages = [
        { id: "st-4", stage_type: "hiring_manager", stage_order: 4, status: "not_started", is_active: false },
        { id: "st-3", stage_type: "technical_interview", stage_order: 3, status: "not_started", is_active: false },
        { id: "st-1", stage_type: "application", stage_order: 1, status: "not_started", is_active: false },
        { id: "st-2", stage_type: "recruiter_screening", stage_order: 2, status: "not_started", is_active: false },
      ];
      const resolved = resolveActiveQAStage(unsortedStages, { canonicalStageType: "final_interview" });
      expect(resolved?.id).toBe("st-1");
      expect(resolved?.stage_type).toBe("application");
    });
  });

  describe("getOrCreateQAWorkspace default stage initialization", () => {
    it("initializes stage 1 (application) with is_active: true and remaining stages with is_active: false", async () => {
      let insertedStages: any[] = [];
      const mockSupabase: any = {
        from: (table: string) => {
          if (table === "job_applications") {
            return {
              select: () => ({
                eq: () => ({
                  single: async () => ({
                    data: {
                      id: "app-new-1",
                      user_id: "usr-1",
                      resume_id: null,
                      status: "submitted",
                      crm_stage: "applied",
                      metadata: { title: "Staff Engineer", company: "Acme" },
                      resume_snapshot: null,
                      created_at: new Date().toISOString(),
                      updated_at: new Date().toISOString(),
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === "cover_letters") {
            return {
              select: () => ({
                eq: () => ({
                  ilike: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({ data: null, error: null }),
                    }),
                  }),
                }),
              }),
            };
          }
          if (table === "application_qa_workspaces") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
              insert: (row: any) => ({
                select: () => ({
                  single: async () => ({ data: { id: "ws-new-1", ...row }, error: null }),
                }),
              }),
            };
          }
          if (table === "qa_preparation_stages") {
            return {
              insert: (rows: any[]) => {
                insertedStages = rows.map((r, i) => ({ id: `stage-${i + 1}`, ...r }));
                return {
                  select: async () => ({ data: insertedStages, error: null }),
                };
              },
            };
          }
          throw new Error(`Unexpected table: ${table}`);
        },
      };

      const result = await getOrCreateQAWorkspace("app-new-1", "usr-1", mockSupabase);
      expect(result.isNew).toBe(true);
      expect(insertedStages).toHaveLength(4);
      expect(insertedStages[0].stage_type).toBe("application");
      expect(insertedStages[0].is_active).toBe(true);
      expect(insertedStages.slice(1).every((s) => s.is_active === false)).toBe(true);
    });
  });

  describe("transitionStage failure safety", () => {
    it("preserves existing is_active stage when prepareApplicationQA fails during transition", async () => {
      const stages = makeStages([
        { workspace_id: "ws-1", status: "in_progress", is_active: true },
        { workspace_id: "ws-1", status: "not_started", is_active: false },
        { workspace_id: "ws-1", status: "not_started", is_active: false },
        { workspace_id: "ws-1", status: "not_started", is_active: false },
      ]);

      const mockSupabase: any = {
        from: (table: string) => {
          if (table === "job_applications") {
            return {
              select: () => ({
                eq: () => ({
                  single: async () => ({
                    data: {
                      id: "app-1",
                      user_id: "usr-1",
                      resume_id: null,
                      status: "submitted",
                      crm_stage: "applied",
                      metadata: { title: "Engineer", company: "Acme" },
                      resume_snapshot: null,
                      created_at: new Date().toISOString(),
                      updated_at: new Date().toISOString(),
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === "cover_letters") {
            return {
              select: () => ({
                eq: () => ({
                  ilike: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({ data: null, error: null }),
                    }),
                  }),
                }),
              }),
            };
          }
          if (table === "application_qa_workspaces") {
            return {
              select: () => ({
                eq: () => ({
                  single: async () => ({
                    data: { id: "ws-1", application_id: "app-1", user_id: "usr-1", status: "ready" },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === "qa_preparation_stages") {
            return {
              select: () => ({
                eq: (c1: string, v1: any) => ({
                  eq: (c2: string, v2: any) => ({
                    maybeSingle: async () => ({
                      data: stages.find((s: any) => s[c1] === v1 && s[c2] === v2) || null,
                      error: null,
                    }),
                  }),
                }),
              }),
              update: (updates: any) => ({
                eq: (col: string, val: any) => {
                  stages.forEach((s: any) => {
                    if (s[col] === val) Object.assign(s, updates);
                  });
                  return Promise.resolve({ error: null });
                },
              }),
            };
          }
          throw new Error(`Unexpected table: ${table}`);
        },
      };

      vi.spyOn(qaEngineService, "prepareApplicationQA").mockRejectedValueOnce(
        new Error("Simulated Gemini timeout")
      );

      await expect(
        transitionStage("app-1", "technical_interview", "usr-1", { supabaseClient: mockSupabase })
      ).rejects.toThrow("Simulated Gemini timeout");

      // Critical invariant: original stage 1 must still be active!
      expect(stages.filter((s) => s.is_active)).toHaveLength(1);
      expect(stages[0].is_active).toBe(true);
    });
  });
});
