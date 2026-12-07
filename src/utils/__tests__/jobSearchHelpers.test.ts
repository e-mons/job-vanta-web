import { describe, it, expect } from "vitest";
import {
  JobSearchRequestSchema,
  buildRoleAnchoredFallbackQueries,
  extractCompanyFromAtsUrl,
  extractExperienceLevelFromListing,
  extractJobTypeFromListing,
  extractLocationFromListing,
  extractSalary,
  isValidAtsJobUrl,
  looksLikeLocationOrWorkMode,
  normalizeJobMetadata,
  parseTitleAndCompany,
} from "../jobSearchHelpers";

describe("jobSearchHelpers", () => {
  it("accepts real ATS job posting URLs and rejects root boards, login, and legal pages", () => {
    // Valid postings
    expect(
      isValidAtsJobUrl("https://boards.greenhouse.io/stripe/jobs/5928371", "greenhouse")
    ).toBe(true);
    expect(
      isValidAtsJobUrl("https://job-boards.greenhouse.io/figma/jobs/4411223", "greenhouse")
    ).toBe(true);
    expect(
      isValidAtsJobUrl("https://jobs.lever.co/netlify/a9b8c7d6-1234-5678-9012-abcdef123456", "lever")
    ).toBe(true);
    expect(
      isValidAtsJobUrl("https://apply.workable.com/acme/j/1A2B3C4D5E/", "workable")
    ).toBe(true);
    expect(
      isValidAtsJobUrl("https://wellfound.com/jobs/2948123-senior-frontend-engineer", "wellfound")
    ).toBe(true);

    // Invalid / non-job URLs
    expect(isValidAtsJobUrl("https://boards.greenhouse.io/stripe", "greenhouse")).toBe(false);
    expect(isValidAtsJobUrl("https://boards.greenhouse.io/stripe/privacy", "greenhouse")).toBe(false);
    expect(isValidAtsJobUrl("https://jobs.lever.co/netlify", "lever")).toBe(false);
    expect(isValidAtsJobUrl("https://apply.workable.com/acme/login", "workable")).toBe(false);
    expect(isValidAtsJobUrl("https://wellfound.com/jobs/location/remote", "wellfound")).toBe(false);
    expect(isValidAtsJobUrl("https://wellfound.com/jobs", "wellfound")).toBe(false);
  });

  it("extracts disclosed multi-currency salaries and returns null when undisclosed", () => {
    expect(extractSalary("Compensation: $140,000 - $180,000 per year plus equity.")).toBe(
      "$140,000 - $180,000 per year"
    );
    expect(extractSalary("Base salary £75k - £95k in London.")).toBe("£75k - £95k");
    expect(extractSalary("Range €65,000 - €80,000")).toBe("€65,000 - €80,000");
    expect(extractSalary("Contract rate $65/hr")).toBe("$65/hr");
    expect(extractSalary("Salary: CAD 110k - 130k")).toBe("CAD 110k - 130k");

    // Must return null (never fabricate!) when salary is absent or only mentions tiny dollar numbers
    expect(extractSalary("Join our fast-growing team building modern cloud tools.")).toBeNull();
    expect(extractSalary("We offer $5 coffee stipends and great culture.")).toBeNull();
  });

  it("extracts real locations from Wellfound bullets, Location labels, and parenthetical cities", () => {
    const wf = extractLocationFromListing(
      "Senior Frontend Engineer at Axle Health • Santa Monica, CA | Wellfound",
      "Great startup role",
      "wellfound"
    );
    expect(wf.location).toBe("Santa Monica, CA");
    expect(wf.isRemote).toBe(false);

    const labeled = extractLocationFromListing(
      "Job Application for Backend Engineer at Linear",
      "Location: London, UK • Full-Time. Join our engineering team.",
      "greenhouse"
    );
    expect(labeled.location).toBe("London, UK");

    const paren = extractLocationFromListing(
      "Product Designer (Remote - US) - Acme",
      "Design core workflows.",
      "workable"
    );
    expect(paren.location).toBe("Remote - US");
    expect(paren.isRemote).toBe(true);

    const unknown = extractLocationFromListing(
      "Operations Lead - Acme",
      "Manage daily logistics.",
      "lever"
    );
    expect(unknown.location).toBe("Location on listing");
    expect(unknown.isRemote).toBe(false);
  });

  it("detects job type and experience level truthfully from listing text", () => {
    expect(extractJobTypeFromListing("Frontend Engineering Intern", "Summer 2026")).toBe("Internship");
    expect(extractJobTypeFromListing("Staff Engineer", "6-month contractor engagement")).toBe("Contract");
    expect(extractExperienceLevelFromListing("VP of Engineering", "")).toBe("Executive");
    expect(extractExperienceLevelFromListing("Senior Data Analyst", "")).toBe("Senior-level");
    expect(extractExperienceLevelFromListing("Junior Accountant", "")).toBe("Entry-level");
    expect(extractExperienceLevelFromListing("Account Executive", "Manage enterprise pipeline")).toBeNull();
  });

  it("keeps fallback queries anchored to the user's real role without forcing Software Engineer", () => {
    const nonTech = buildRoleAnchoredFallbackQueries({
      role: "Senior Video Editor",
      skills: ["Premiere Pro", "After Effects", "Color Grading"],
      location: "Lagos, Nigeria",
      isRemote: false,
      experienceLevel: "All Levels",
      jobType: "All Types",
    });

    expect(nonTech.tier1).toContain("Senior Video Editor");
    expect(nonTech.tier1Relaxed).toContain("Video Editor");
    expect(nonTech.tier2.toLowerCase()).toContain("video editor");
    expect(nonTech.tier3.toLowerCase()).toContain("video editor");
    expect(nonTech.tier3.toLowerCase()).not.toContain("software engineer");
    expect(nonTech.tier3.toLowerCase()).not.toContain("developer");
  });

  it("validates JobSearchRequestSchema bounds", () => {
    expect(
      JobSearchRequestSchema.safeParse({
        query: "Product Designer",
        platforms: ["greenhouse", "lever"],
        forceRefresh: true,
      }).success
    ).toBe(true);

    expect(
      JobSearchRequestSchema.safeParse({
        platforms: ["invalid_board"],
      }).success
    ).toBe(false);
  });

  it("parses Greenhouse <Role> - <Location> titles without inverting title and company", () => {
    const samsara = parseTitleAndCompany(
      "Senior Sales Engineer, DACH - Remote - Germany",
      "greenhouse",
      "https://job-boards.greenhouse.io/samsara/jobs/8359152"
    );
    expect(samsara.title).toBe("Senior Sales Engineer, DACH");
    expect(samsara.company).toBe("Samsara");
    expect(samsara.extractedLocation).toBe("Remote - Germany");

    const toast = parseTitleAndCompany(
      "Staff Software Engineer, Orders Pricing - Remote, United States",
      "greenhouse",
      "https://job-boards.greenhouse.io/toast/jobs/8205182"
    );
    expect(toast.title).toBe("Staff Software Engineer, Orders Pricing");
    expect(toast.company).toBe("Toast");
    expect(toast.extractedLocation).toBe("Remote, United States");

    const dropbox = parseTitleAndCompany(
      "Principal Software Engineer, Remote - US: All locations | Dropbox Careers",
      "greenhouse",
      "https://job-boards.greenhouse.io/dropbox/jobs/8261911"
    );
    expect(dropbox.title).toBe("Principal Software Engineer, Remote");
    expect(dropbox.company).toBe("Dropbox");
    expect(dropbox.extractedLocation).toBe("US: All locations");

    const standardAt = parseTitleAndCompany(
      "Job Application for Customer Success Manager at Sapience AI Corporation",
      "greenhouse",
      "https://job-boards.greenhouse.io/sapienceaicorporation/jobs/4433900009"
    );
    expect(standardAt.title).toBe("Customer Success Manager");
    expect(standardAt.company).toBe("Sapience AI Corporation");
  });

  it("heals legacy inverted job metadata using ATS URL company extraction", () => {
    expect(extractCompanyFromAtsUrl("https://job-boards.greenhouse.io/samsara/jobs/8359152")).toBe("Samsara");
    expect(looksLikeLocationOrWorkMode("Remote - Germany")).toBe(true);
    expect(looksLikeLocationOrWorkMode("Senior Sales Engineer, DACH")).toBe(false);

    const healed = normalizeJobMetadata({
      title: "Remote - Germany",
      company: "Senior Sales Engineer, DACH",
      location: "Remote / Hybrid",
      applyLink: "https://job-boards.greenhouse.io/samsara/jobs/8359152",
    });
    expect(healed).toEqual({
      title: "Senior Sales Engineer, DACH",
      company: "Samsara",
      location: "Remote - Germany",
    });
  });
});
