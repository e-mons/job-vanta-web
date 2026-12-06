import { describe, it, expect } from "vitest";
import {
  buildPlanSignupHref,
  CONTACT_SUBJECTS,
  contactSubmissionSchema,
  isHoneypotTriggered,
  PUBLIC_SITEMAP_ROUTES,
  resolvePostAuthCheckoutPlan,
} from "../marketingHelpers";
import { PLANS } from "@/config/plans";
import {
  DEFAULT_SYSTEM_QUOTAS,
  PLAN_PRICING_MONTHLY_USD,
} from "@/config/planCatalog";

describe("Audit #24 (F01) — Marketing, Pricing & Contact helpers", () => {
  it("validates contact form submissions strictly and detects honeypot bots", () => {
    const valid = contactSubmissionSchema.safeParse({
      name: "Jordan Taylor",
      email: "jordan@example.com",
      subject: "Billing & Plans",
      message: "Hi team, I have a question about upgrading to Job Hunter Pro.",
      website: "",
    });
    expect(valid.success).toBe(true);

    // Rejects invalid email, short message, and unrecognized subject
    expect(
      contactSubmissionSchema.safeParse({
        name: "A",
        email: "not-an-email",
        subject: "Spam",
        message: "short",
      }).success
    ).toBe(false);

    expect(CONTACT_SUBJECTS).toContain("Billing & Plans");
    expect(isHoneypotTriggered("")).toBe(false);
    expect(isHoneypotTriggered("   ")).toBe(false);
    expect(isHoneypotTriggered("https://spam.example.com")).toBe(true);
  });

  it("preserves paid plan intent across Pricing -> Signup -> Pricing checkout handoff", () => {
    expect(buildPlanSignupHref("pro")).toBe(
      "/signup?plan=pro&next=%2Fpricing%3Fcheckout%3Dpro"
    );
    expect(buildPlanSignupHref("unlimited")).toBe(
      "/signup?plan=unlimited&next=%2Fpricing%3Fcheckout%3Dunlimited"
    );
    expect(buildPlanSignupHref("free")).toBe("/signup");

    expect(resolvePostAuthCheckoutPlan("pro")).toBe("pro");
    expect(resolvePostAuthCheckoutPlan("unlimited")).toBe("unlimited");
    expect(resolvePostAuthCheckoutPlan("accelerator")).toBe("unlimited");
    expect(resolvePostAuthCheckoutPlan("free")).toBeNull();
    expect(resolvePostAuthCheckoutPlan("evil")).toBeNull();
  });

  it("keeps public PLANS catalog aligned with canonical planCatalog pricing & quotas", () => {
    const starter = PLANS.find((p) => p.id === "free");
    const pro = PLANS.find((p) => p.id === "pro");
    const accelerator = PLANS.find((p) => p.id === "unlimited");

    expect(starter?.price).toBe(String(PLAN_PRICING_MONTHLY_USD.free));
    expect(pro?.price).toBe(String(PLAN_PRICING_MONTHLY_USD.pro));
    expect(accelerator?.price).toBe(String(PLAN_PRICING_MONTHLY_USD.unlimited));

    expect(pro?.features.some((f) => f.includes(`${DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies}`))).toBe(true);
    expect(
      accelerator?.features.some((f) =>
        f.includes(`${DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies}`)
      )
    ).toBe(true);
  });

  it("exposes clean indexable public sitemap routes without private dashboard/admin paths", () => {
    const paths = PUBLIC_SITEMAP_ROUTES.map((r) => r.path);
    expect(paths).toContain("/");
    expect(paths).toContain("/pricing");
    expect(paths).toContain("/contact");
    expect(paths).toContain("/about");
    expect(paths).toContain("/privacy");
    expect(paths).toContain("/terms");
    expect(paths).toContain("/refund");
    expect(paths.some((p) => p.startsWith("/admin") || p.startsWith("/dashboard"))).toBe(false);
  });
});
