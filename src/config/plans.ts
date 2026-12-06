import {
  PLAN_DISPLAY_NAMES,
  PLAN_PRICING_MONTHLY_USD,
  PLAN_PRODUCT_IDS,
  DEFAULT_SYSTEM_QUOTAS,
  type PlanTier,
} from "./planCatalog";

export interface PlanFeature {
  text: string;
}

export interface Plan {
  id: PlanTier;
  name: string;
  price: string;
  priceId: string | null;
  description: string;
  features: string[];
  cta: string;
  href: string;
  highlighted: boolean;
  iconName: "Shield" | "Zap" | "Crown";
}

export const PLANS: Plan[] = [
  {
    id: "free",
    name: PLAN_DISPLAY_NAMES.free,
    price: String(PLAN_PRICING_MONTHLY_USD.free),
    priceId: null,
    description: "Build your resume and test 1-tap automated applications",
    features: [
      `${DEFAULT_SYSTEM_QUOTAS.free_max_resumes} Master Resume & all free templates`,
      `${DEFAULT_SYSTEM_QUOTAS.free_daily_ai_applies} Free AI 1-Tap Auto-Applies (Lifetime Trial)`,
      "Unlimited verified job searches",
      `${DEFAULT_SYSTEM_QUOTAS.free_trial_qa_sessions} AI Interview Prep session (Trial)`,
      "AI Profile Match scoring on all roles",
      "Basic Email Support",
    ],
    cta: "Get Started Free",
    href: "/signup",
    highlighted: false,
    iconName: "Shield",
  },
  {
    id: "pro",
    name: PLAN_DISPLAY_NAMES.pro,
    price: String(PLAN_PRICING_MONTHLY_USD.pro),
    priceId: PLAN_PRODUCT_IDS.pro.live,
    description: "Most popular for active job seekers landing offers fast",
    features: [
      `Up to ${DEFAULT_SYSTEM_QUOTAS.pro_max_resumes} Tailored Resumes & CVs`,
      `${DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies} AI 1-Tap Auto-Applies / day (~450/mo)`,
      "Full Interview Prep: Role-Specific Q&A",
      "Question Risk Radar & Application Memory",
      "ATS Keyword Matcher & Bullet Optimizer",
      "Unlimited verified job searches",
      "Priority Support",
    ],
    cta: `Start Pro - $${PLAN_PRICING_MONTHLY_USD.pro}/mo`,
    href: "/signup?plan=pro",
    highlighted: true,
    iconName: "Zap",
  },
  {
    id: "unlimited",
    name: PLAN_DISPLAY_NAMES.unlimited,
    price: String(PLAN_PRICING_MONTHLY_USD.unlimited),
    priceId: PLAN_PRODUCT_IDS.unlimited.live,
    description: "Maximum automation, high-volume applies, and voice coaching",
    features: [
      "Unlimited Resumes & Role Tailoring",
      `${DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies} AI 1-Tap Auto-Applies / day (~1,500/mo fair-use)`,
      "AI Voice Interview Simulator & Speech Feedback",
      "5-Minute Pre-Interview Refresh & Nervous Mode",
      "Career Story Bank & STAR Tracking",
      "Unlimited verified job searches",
      "24/7 Priority Support",
    ],
    cta: `Go Accelerator - $${PLAN_PRICING_MONTHLY_USD.unlimited}/mo`,
    href: "/signup?plan=unlimited",
    highlighted: false,
    iconName: "Crown",
  },
];
