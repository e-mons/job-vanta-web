import { describe, expect, it } from "vitest";
import {
  computeOnboardingProgress,
  formatUpcomingInterviewCountdown,
  getTimeOfDayGreeting,
} from "../onboardingProgress";

describe("Audit #22 (F04 + F35): Candidate Dashboard & Guided Onboarding", () => {
  it("computes time-of-day greetings across morning, afternoon, and evening", () => {
    expect(getTimeOfDayGreeting(new Date(2026, 11, 5, 8, 30))).toBe("Good morning");
    expect(getTimeOfDayGreeting(new Date(2026, 11, 5, 14, 0))).toBe("Good afternoon");
    expect(getTimeOfDayGreeting(new Date(2026, 11, 5, 20, 15))).toBe("Good evening");
  });

  it("evaluates 5-step guided onboarding progress accurately from real user signals", () => {
    const empty = computeOnboardingProgress({
      resumesCount: 0,
      hasApplicationProfile: false,
      savedJobsCount: 0,
      applicationsCount: 0,
      hasAlertPreferences: false,
      hasCoachOrPrep: false,
    });
    expect(empty.completedCount).toBe(0);
    expect(empty.totalCount).toBe(5);
    expect(empty.percent).toBe(0);
    expect(empty.isAllComplete).toBe(false);
    expect(empty.nextStep?.id).toBe("resume");

    const partial = computeOnboardingProgress({
      resumesCount: 1,
      hasApplicationProfile: true,
      savedJobsCount: 0,
      applicationsCount: 2,
      hasAlertPreferences: false,
      hasCoachOrPrep: false,
    });
    expect(partial.completedCount).toBe(3);
    expect(partial.percent).toBe(60);
    expect(partial.nextStep?.id).toBe("alerts");

    const complete = computeOnboardingProgress({
      resumesCount: 2,
      hasApplicationProfile: true,
      savedJobsCount: 3,
      applicationsCount: 4,
      hasAlertPreferences: true,
      hasCoachOrPrep: true,
    });
    expect(complete.completedCount).toBe(5);
    expect(complete.percent).toBe(100);
    expect(complete.isAllComplete).toBe(true);
    expect(complete.nextStep).toBeNull();
  });

  it("formats upcoming interview countdown labels cleanly", () => {
    const now = new Date("2026-12-05T12:00:00Z");
    expect(formatUpcomingInterviewCountdown("2026-12-05T11:30:00Z", now)).toBe("Starting now");
    expect(formatUpcomingInterviewCountdown("2026-12-05T12:20:00Z", now)).toBe("In < 1h");
    expect(formatUpcomingInterviewCountdown("2026-12-05T16:00:00Z", now)).toBe("In 4h");
    expect(formatUpcomingInterviewCountdown("2026-12-06T12:00:00Z", now)).toBe("Tomorrow");
    expect(formatUpcomingInterviewCountdown("2026-12-09T12:00:00Z", now)).toBe("In 4d");
    expect(formatUpcomingInterviewCountdown("not-a-date", now)).toBe("Scheduled");
  });
});
