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
    description: "Build your ATS-ready resume, discover matched roles, and score job fit",
    features: [
      `${DEFAULT_SYSTEM_QUOTAS.free_max_resumes} Master Resume & all free templates`,
      "Unlimited verified job searches & bookmarks",
      "AI Profile Match scoring on all roles",
      `${DEFAULT_SYSTEM_QUOTAS.free_trial_qa_sessions} AI Interview Prep session (Trial)`,
      "Upgrade anytime to unlock job applications",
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
      `${DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies} AI 1-Tap Auto-Applies / day (~${(DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies * 30).toLocaleString()}/mo)`,
      `${DEFAULT_SYSTEM_QUOTAS.pro_daily_manual_applies} Manual Job Applies & Tracking / day`,
      "Full Interview Prep: Role-Specific Q&A",
      "Question Risk Radar & Application Memory",
      "ATS Keyword Matcher & Bullet Optimizer",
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
      `${DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies} AI 1-Tap Auto-Applies / day (~${(DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies * 30).toLocaleString()}/mo)`,
      "Unlimited Manual Job Applies & Tracking",
      "AI Voice Interview Simulator & Speech Feedback",
      "5-Minute Pre-Interview Refresh & Nervous Mode",
      "Career Story Bank & STAR Tracking",
      "24/7 Priority Support",
    ],
    cta: `Go Accelerator - $${PLAN_PRICING_MONTHLY_USD.unlimited}/mo`,
    href: "/signup?plan=unlimited",
    highlighted: false,
    iconName: "Crown",
  },
];
