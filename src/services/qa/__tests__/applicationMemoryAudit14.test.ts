import { describe, it, expect } from "vitest";
import { buildApplicationMemory } from "../applicationMemoryService";
import { mapApplicationStatusToStageType } from "../qaStageMapper";

function createMockSupabase(fixtures: {
  application: any;
  resumes?: any[];
  confirmations?: any[];
  details?: any;
}) {
  return {
    from(table: string) {
      if (table === "job_applications") {
        return {
          select() {
            return {
              eq() {
                return {
                  single: async () => ({ data: fixtures.application, error: null }),
                };
              },
            };
          },
        };
      }
      if (table === "resumes") {
        return {
          select() {
            return {
              eq() {
                return {
                  order() {
                    return {
                      limit: async () => ({ data: fixtures.resumes || [], error: null }),
                    };
                  },
                  single: async () => ({ data: fixtures.resumes?.[0] || null, error: null }),
                };
              },
            };
          },
        };
      }
      if (table === "user_career_confirmations") {
        return {
          select() {
            return {
              eq() {
                return {
                  order: async () => ({ data: fixtures.confirmations || [], error: null }),
                };
              },
            };
          },
        };
      }
      if (table === "user_application_details") {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: async () => ({ data: fixtures.details || null, error: null }),
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

describe("Audit #14 — Application Memory Truth Lock & Stage Mapping", () => {
  it("extracts Auto-Apply filled_fields honestly and detects salary divergence & is_primary resume", async () => {
    const mockDb = createMockSupabase({
      application: {
        id: "app-1",
        user_id: "user-1",
        resume_id: "res-1",
        status: "submitted",
        submitted_at: "2026-12-01T10:00:00.000Z",
        created_at: "2026-12-01T09:59:00.000Z",
        metadata: { title: "Staff Engineer", company: "Stripe" },
        resume_snapshot: {
          title: "Snapshot Resume",
          skills: ["TypeScript", "PostgreSQL"],
          experience: [{ company: "OldCo", role: "Senior SWE", dates: "2021 - 2025" }],
        },
        filled_fields: {
          workAuthorization: "Yes",
          noticePeriod: "2 weeks",
          salaryExpectation: "$175,000",
          willingToRelocate: "No",
          whyJoin: "Love developer infrastructure",
        },
      },
      resumes: [
        {
          id: "res-2",
          title: "Recent Draft",
          is_primary: false,
          content: { skills: ["Rust"], experience: [] },
        },
        {
          id: "res-primary",
          title: "Primary Staff Resume",
          is_primary: true,
          content: {
            skills: ["TypeScript", "PostgreSQL", "Kubernetes"],
            experience: [{ company: "OldCo", role: "Senior SWE", dates: "2021 - 2026" }],
          },
        },
      ],
      details: { salary_expectation: "$195,000" },
    });

    const memory = await buildApplicationMemory("app-1", "user-1", mockDb);

    expect(memory.applicationTruth.statedWorkAuthorization).toBe("Yes");
    expect(memory.applicationTruth.statedNoticePeriod).toBe("2 weeks");
    expect(memory.applicationTruth.statedSalaryExpectation).toBe("$175,000");
    expect(memory.applicationTruth.statedRelocation).toBe("No");
    expect(memory.applicationTruth.submittedApplicationAnswers.whyJoin).toBe(
      "Love developer infrastructure"
    );
    expect(memory.careerTruth.currentResumeTitle).toBe("Primary Staff Resume");
    expect(memory.divergences.newSkillsAddedSinceSubmission).toEqual(["Kubernetes"]);
    expect(memory.divergences.salaryRangeChanged).toBe(true);
  });

  it("leaves unstated logistics strictly null rather than fabricating values", async () => {
    const mockDb = createMockSupabase({
      application: {
        id: "app-2",
        user_id: "user-1",
        resume_id: null,
        status: "submitted",
        created_at: "2026-12-01T09:59:00.000Z",
        metadata: { title: "Engineer", company: "Linear" },
        resume_snapshot: { skills: ["React"], experience: [] },
        filled_fields: {},
      },
    });

    const memory = await buildApplicationMemory("app-2", "user-1", mockDb);
    expect(memory.applicationTruth.statedWorkAuthorization).toBeNull();
    expect(memory.applicationTruth.statedNoticePeriod).toBeNull();
    expect(memory.applicationTruth.statedSalaryExpectation).toBeNull();
    expect(memory.applicationTruth.statedAvailability).toBeNull();
    expect(memory.divergences.salaryRangeChanged).toBe(false);
  });

  it("maps Audit #13 crm_stage values accurately to Prepare Me stage types", () => {
    expect(mapApplicationStatusToStageType("applied")).toBe("application");
    expect(mapApplicationStatusToStageType("screening")).toBe("recruiter_screening");
    expect(mapApplicationStatusToStageType("final_round")).toBe("final_interview");
    expect(mapApplicationStatusToStageType("offer")).toBe("offer_discussion");
  });
});
