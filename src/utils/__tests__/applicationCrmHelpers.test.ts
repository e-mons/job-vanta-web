import { describe, it, expect } from "vitest";
import {
  normalizeCrmStage,
  getNextCrmStage,
  computeCrmAnalytics,
  getFollowUpState,
  sortApplications,
  buildApplicationsCsv,
  CreateManualApplicationSchema,
  UpdateApplicationCrmSchema,
  CrmApplicationLike,
} from "../applicationCrmHelpers";

describe("Audit #13 — Job-Hunt CRM Helpers", () => {
  it("normalizes CRM stages and legacy statuses accurately", () => {
    expect(normalizeCrmStage("final_round", "submitted")).toBe("final_round");
    expect(normalizeCrmStage(null, "interviewing")).toBe("interviewing");
    expect(normalizeCrmStage(null, "offered")).toBe("offer");
    expect(normalizeCrmStage(null, "rejected")).toBe("rejected");
    expect(normalizeCrmStage(undefined, "submitted")).toBe("applied");

    expect(getNextCrmStage("applied")).toBe("screening");
    expect(getNextCrmStage("screening")).toBe("interviewing");
    expect(getNextCrmStage("interviewing")).toBe("final_round");
    expect(getNextCrmStage("final_round")).toBe("offer");
    expect(getNextCrmStage("offer")).toBeNull();
  });

  it("computes honest CRM KPIs (real interviews, offers, response rate, overdue follow-ups)", () => {
    const now = Date.parse("2026-12-05T12:00:00.000Z");
    const sample: CrmApplicationLike[] = [
      {
        id: "1",
        status: "submitted",
        crm_stage: "interviewing",
        next_interview_at: "2026-12-07T15:00:00.000Z",
        follow_up_at: "2026-12-03T00:00:00.000Z",
        created_at: "2026-12-01T10:00:00.000Z",
        metadata: { company: "Stripe", title: "Staff Engineer" },
      },
      {
        id: "2",
        status: "submitted",
        crm_stage: "offer",
        created_at: "2026-12-02T10:00:00.000Z",
        metadata: { company: "Vercel", title: "Senior SWE" },
      },
      {
        id: "3",
        status: "submitted",
        crm_stage: "applied",
        created_at: "2026-12-03T10:00:00.000Z",
        metadata: { company: "Linear", title: "Frontend Eng" },
      },
      {
        id: "4",
        status: "checking",
        crm_stage: "applied",
        application_type: "automated",
        created_at: "2026-12-05T11:50:00.000Z",
        metadata: { company: "Figma", title: "Design Engineer" },
      },
      {
        id: "5",
        status: "submitted",
        crm_stage: "rejected",
        archived_at: "2026-12-04T00:00:00.000Z",
        created_at: "2026-11-20T10:00:00.000Z",
        metadata: { company: "OldCo", title: "Engineer" },
      },
    ];

    const stats = computeCrmAnalytics(sample, now);
    expect(stats.totalActive).toBe(4);
    expect(stats.archivedCount).toBe(1);
    expect(stats.inFlight).toBe(1);
    expect(stats.activeInterviews).toBe(1);
    expect(stats.offers).toBe(1);
    expect(stats.responseRatePct).toBe(67); // 2 responded (interviewing + offer) / 3 submitted
    expect(stats.upcomingInterviewsCount).toBe(1);
    expect(stats.overdueFollowUpsCount).toBe(1);

    expect(getFollowUpState("2026-12-03T00:00:00.000Z", now)).toBe("overdue");
    expect(getFollowUpState("2026-12-05T18:00:00.000Z", now)).toBe("today");
    expect(getFollowUpState("2026-12-09T00:00:00.000Z", now)).toBe("upcoming");
  });

  it("sorts applications by interview date, stage progress, and company A-Z", () => {
    const apps: CrmApplicationLike[] = [
      {
        id: "a",
        status: "submitted",
        crm_stage: "applied",
        created_at: "2026-12-01T00:00:00.000Z",
        metadata: { company: "Zeta" },
      },
      {
        id: "b",
        status: "submitted",
        crm_stage: "offer",
        next_interview_at: "2026-12-08T10:00:00.000Z",
        created_at: "2026-12-02T00:00:00.000Z",
        metadata: { company: "Alpha" },
      },
      {
        id: "c",
        status: "submitted",
        crm_stage: "interviewing",
        next_interview_at: "2026-12-06T10:00:00.000Z",
        created_at: "2026-12-03T00:00:00.000Z",
        metadata: { company: "Beta" },
      },
    ];

    expect(sortApplications(apps, "interview_soonest").map((x) => x.id)).toEqual(["c", "b", "a"]);
    expect(sortApplications(apps, "stage_progress").map((x) => x.id)).toEqual(["b", "c", "a"]);
    expect(sortApplications(apps, "company_az").map((x) => x.id)).toEqual(["b", "c", "a"]);
  });

  it("exports RFC-4180 CSV and neutralizes spreadsheet formula injection", () => {
    const csv = buildApplicationsCsv([
      {
        id: "1",
        status: "submitted",
        application_type: "automated",
        crm_stage: "interviewing",
        notes: '=CMD|" /C calc"!A0, great team',
        recruiter_name: "+Malicious",
        created_at: "2026-12-05T08:00:00.000Z",
        metadata: {
          company: 'Acme, "Inc."',
          title: "Principal Engineer",
          platform: "greenhouse",
          applyLink: "https://boards.greenhouse.io/acme/jobs/1",
        },
      },
    ]);

    const lines = csv.split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("Company,Role Title,CRM Stage");
    expect(lines[1]).toContain('"Acme, ""Inc."""');
    expect(lines[1]).toContain(`"'=CMD|"" /C calc""!A0, great team"`);
    expect(lines[1]).toContain("'+Malicious");
  });

  it("validates CreateManualApplicationSchema and UpdateApplicationCrmSchema", () => {
    expect(
      CreateManualApplicationSchema.safeParse({
        title: "Staff Frontend Engineer",
        company: "Linear",
        crmStage: "screening",
        recruiterEmail: "recruiter@linear.app",
      }).success
    ).toBe(true);

    expect(
      CreateManualApplicationSchema.safeParse({
        title: "",
        company: "Linear",
      }).success
    ).toBe(false);

    expect(
      UpdateApplicationCrmSchema.safeParse({
        crm_stage: "offer",
        salary_offered: "$210,000 + equity",
      }).success
    ).toBe(true);

    expect(UpdateApplicationCrmSchema.safeParse({}).success).toBe(false);
  });
});
