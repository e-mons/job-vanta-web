"use client";

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Check, 
  Zap, 
  Crown, 
  Shield, 
  Rocket, 
  Sparkles, 
  HelpCircle, 
  ChevronDown, 
  ArrowRight, 
  CheckCircle2, 
  Flame, 
  Tag,
  X
} from 'lucide-react';
import Link from 'next/link';
import Navbar from '@/components/landing/Navbar';
import Footer from '@/components/landing/Footer';
import { createClient } from '@/utils/supabase/client';
import { useSubscriptionStore } from '@/store/useSubscription';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { PLANS } from '@/config/plans';
import {
  DEFAULT_SYSTEM_QUOTAS,
  PLAN_DISPLAY_NAMES,
  PLAN_PRICING_MONTHLY_USD,
  PLAN_PRODUCT_IDS,
} from '@/config/planCatalog';
import {
  buildPlanSignupHref,
  resolvePostAuthCheckoutPlan,
} from '@/utils/marketingHelpers';

export default function PricingPage() {
  const router = useRouter();
  const {
    createCheckoutSession,
    changePlan,
    validatePromoCode,
    fetchSubscription,
    dodoSubscriptionId,
    isLoading,
    error: subError,
    getPlanTier,
  } = useSubscriptionStore();
  const currentTier = getPlanTier();

  const [activeFaq, setActiveFaq] = useState<number | null>(null);
  const [resumeCheckoutPlan, setResumeCheckoutPlan] = useState<'pro' | 'unlimited' | null>(null);
  const [isSignedIn, setIsSignedIn] = useState(false);

  // Promo code state
  const [promoInput, setPromoInput] = useState('');
  const [validatingPromo, setValidatingPromo] = useState(false);
  const [appliedPromo, setAppliedPromo] = useState<{
    code: string;
    discountLabel: string;
  } | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) {
        setIsSignedIn(true);
        fetchSubscription();
      }
    });

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const requested = resolvePostAuthCheckoutPlan(params.get('checkout') || params.get('plan'));
      if (requested) {
        setResumeCheckoutPlan(requested);
      }
    }
  }, [fetchSubscription]);

  useEffect(() => {
    if (subError) {
      toast.error(subError);
    }
  }, [subError]);

  const handleApplyPromo = async () => {
    const cleaned = promoInput.trim().toUpperCase();
    if (!cleaned) return;
    setPromoError(null);
    setValidatingPromo(true);
    try {
      const primaryProductId =
        resumeCheckoutPlan === 'unlimited'
          ? PLAN_PRODUCT_IDS.unlimited.live
          : PLAN_PRODUCT_IDS.pro.live;
      const alternateProductId =
        primaryProductId === PLAN_PRODUCT_IDS.pro.live
          ? PLAN_PRODUCT_IDS.unlimited.live
          : PLAN_PRODUCT_IDS.pro.live;

      let result = await validatePromoCode(cleaned, primaryProductId);
      // If promo is scoped exclusively to the other paid plan (e.g. Accelerator-only), validate against it automatically
      if (!result.valid && (result as any)?.reason === 'plan_mismatch') {
        result = await validatePromoCode(cleaned, alternateProductId);
      }

      if (!result.valid || !result.code) {
        setAppliedPromo(null);
        setPromoError(result.error || 'Promo code is invalid or expired.');
        return;
      }
      setAppliedPromo({
        code: result.code,
        discountLabel: result.discountLabel || 'Discount applied',
      });
      toast.success(`Promo code ${result.code} applied!`);
    } catch (err: any) {
      setPromoError(err?.message || 'Unable to validate promo code right now.');
    } finally {
      setValidatingPromo(false);
    }
  };

  const handlePlanClick = async (plan: typeof PLANS[0]) => {
    if (!plan.priceId) {
      router.push(isSignedIn ? '/dashboard' : plan.href);
      return;
    }

    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      router.push(buildPlanSignupHref(plan.id));
      return;
    }

    // Active Dodo subscriber switching between Pro <-> Accelerator uses prorated changePlan (no double-bill)
    if (currentTier !== 'free' && currentTier !== plan.id && dodoSubscriptionId) {
      try {
        const res = await changePlan(plan.priceId, appliedPromo?.code);
        toast.success(res.message || `Switched to ${plan.name}!`);
        router.push('/dashboard/billing');
      } catch (err: any) {
        toast.error(err?.message || 'Could not switch subscription plan.');
      }
      return;
    }

    const redirectFromUrl = typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('redirect')
      : null;

    await createCheckoutSession(
      plan.priceId,
      redirectFromUrl || undefined,
      appliedPromo?.code
    );
  };

  const getIcon = (name: string) => {
    switch (name) {
      case 'Shield': return <Shield className="w-6 h-6 text-slate-700" />;
      case 'Zap': return <Zap className="w-6 h-6 text-blue-600" />;
      case 'Crown': return <Crown className="w-6 h-6 text-purple-600" />;
      default: return <Rocket className="w-6 h-6 text-blue-600" />;
    }
  };

  const faqs = [
    {
      q: "What can I do on the Free Starter plan vs Paid plans?",
      a: "On Starter (Free), you can build 1 ATS-optimized master resume, browse unlimited verified jobs, inspect AI Compatibility Scores, and try 1 Prepare Me interview session. To apply for jobs—either manually or with 1-Tap AI Auto-Apply—choose Job Hunter Pro ($19/mo) or Career Accelerator ($49/mo)."
    },
    {
      q: "Why are there daily limits instead of unlimited applies all in one minute?",
      a: `Our daily AI limits (${DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies}/day for Pro and ${DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies}/day for Accelerator) protect you from being flagged or spam-filtered by employer applicant tracking systems (ATS like Greenhouse, Lever, and Workday). Pro also includes ${DEFAULT_SYSTEM_QUOTAS.pro_daily_manual_applies} manual applications/day, while Accelerator includes unlimited manual applications.`
    },
    {
      q: "What is 'Prepare Me' Job-Specific Interview Coaching?",
      a: "Every time you apply or save a job, our AI analyzes the exact job description and your real resume evidence. It predicts the highest-probability interview questions, provides STAR-method answer structures rooted in your true career facts, and highlights key risk points so you enter interviews 100% prepared."
    },
    {
      q: "Can I cancel or change my plan anytime?",
      a: "Yes! There are zero long-term contracts. You can cancel, upgrade, or downgrade anytime directly from your billing dashboard with 1 click. Upgrading between Pro and Accelerator switches your active subscription in place with prorated billing—never creating a duplicate charge. If you cancel, your benefits stay active until the end of your billing cycle."
    },
    {
      q: "What payment methods do you accept?",
      a: "We accept all major credit cards, debit cards, Apple Pay, Google Pay, and localized payment methods securely processed by Dodo Payments."
    }
  ];

  return (
    <main className="min-h-screen bg-[#FDFDFE]">
      <Navbar isDark={true} />

      {/* Hero Header */}
      <section className="pt-36 sm:pt-40 pb-16 relative overflow-hidden">
        {/* Ambient background glows */}
        <div className="absolute top-12 left-1/2 -translate-x-1/2 w-full max-w-6xl h-[450px] bg-[radial-gradient(circle_at_50%_40%,rgba(59,130,246,0.08),transparent_70%)] pointer-events-none" />
        <div className="absolute top-36 -right-20 w-96 h-96 bg-purple-200/40 rounded-full blur-[100px] pointer-events-none" />
        <div className="absolute top-36 -left-20 w-96 h-96 bg-blue-200/40 rounded-full blur-[100px] pointer-events-none" />

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          <div className="text-center max-w-3xl mx-auto mb-16">
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-blue-200/70 bg-blue-50/80 text-blue-700 mb-6 shadow-sm"
            >
              <Sparkles className="w-4 h-4 text-blue-600" />
              <span className="text-xs font-black uppercase tracking-wider">Simple, Transparent Pricing</span>
            </motion.div>

            <h1 className="text-4xl sm:text-5xl md:text-6xl font-black tracking-tight text-slate-900 mb-6 leading-tight">
              Pick Your Plan. <br className="hidden sm:inline" />
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600">
                Land Your Dream Job.
              </span>
            </h1>

            <p className="text-base sm:text-lg text-slate-600 font-medium leading-relaxed max-w-2xl mx-auto">
              No hidden fees, no confusing credits, and no tricky traps. Build your resume and explore matched roles for free, then pick Pro or Accelerator to apply for jobs on autopilot.
            </p>

            {/* Trust Highlights */}
            <div className="mt-8 flex flex-wrap items-center justify-center gap-6 text-xs sm:text-sm font-semibold text-slate-500">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Zero credit card required to start</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Cancel anytime in 1 tap</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>High-converting ATS pacing</span>
              </div>
            </div>

            {/* Post-Signup Checkout Resume Banner */}
            {isSignedIn && resumeCheckoutPlan && currentTier !== resumeCheckoutPlan && (
              <div className="mt-8 max-w-xl mx-auto p-4 rounded-2xl bg-blue-50 border border-blue-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-left shadow-sm">
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-blue-600">
                    Welcome to JobVanta
                  </p>
                  <p className="text-sm font-bold text-slate-900">
                    Ready to activate {PLAN_DISPLAY_NAMES[resumeCheckoutPlan]} (${PLAN_PRICING_MONTHLY_USD[resumeCheckoutPlan]}/mo)?
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => {
                    const target = PLANS.find((p) => p.id === resumeCheckoutPlan);
                    if (target) handlePlanClick(target);
                  }}
                  className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black shrink-0 cursor-pointer transition-all disabled:opacity-50"
                >
                  Continue to Checkout
                </button>
              </div>
            )}

            {/* Optional Promo Code Bar */}
            <div className="mt-8 max-w-md mx-auto">
              {appliedPromo ? (
                <div className="inline-flex items-center gap-2.5 px-4 py-2 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                  <Tag className="w-3.5 h-3.5 text-emerald-600" />
                  <span>
                    Code <span className="font-black">{appliedPromo.code}</span> applied ({appliedPromo.discountLabel})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedPromo(null);
                      setPromoInput('');
                    }}
                    className="p-0.5 hover:bg-emerald-100 rounded-full cursor-pointer"
                    aria-label="Remove promo code"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-2xl p-1.5 shadow-sm">
                  <Tag className="w-4 h-4 text-slate-400 ml-2.5 shrink-0" />
                  <input
                    type="text"
                    value={promoInput}
                    onChange={(e) => {
                      setPromoInput(e.target.value.toUpperCase());
                      if (promoError) setPromoError(null);
                    }}
                    placeholder="Have a promo code?"
                    className="flex-1 bg-transparent text-xs font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none px-1"
                  />
                  <button
                    type="button"
                    disabled={!promoInput.trim() || validatingPromo}
                    onClick={handleApplyPromo}
                    className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black disabled:opacity-40 cursor-pointer transition-all"
                  >
                    {validatingPromo ? 'Checking...' : 'Apply'}
                  </button>
                </div>
              )}
              {promoError && (
                <p className="text-xs font-bold text-rose-600 mt-2">{promoError}</p>
              )}
            </div>
          </div>

          {/* Pricing Cards Grid */}
          <div className="grid md:grid-cols-3 gap-8 items-stretch max-w-6xl mx-auto">
            {PLANS.map((plan, i) => {
              const isCurrent = currentTier === plan.id;
              const isPro = plan.id === 'pro';
              const isAccelerator = plan.id === 'unlimited';

              return (
                <motion.div
                  key={plan.name}
                  initial={{ opacity: 0, y: 30 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.1 }}
                  className={`relative p-8 sm:p-9 rounded-[36px] bg-white flex flex-col justify-between transition-all duration-300 ${
                    plan.highlighted
                      ? 'border-2 border-blue-600 shadow-2xl shadow-blue-600/15 md:-translate-y-2 z-20'
                      : 'border border-slate-200/80 shadow-xl shadow-slate-100/70 hover:border-slate-300'
                  }`}
                >
                  {/* Top Popular or Special Badge */}
                  {plan.highlighted && (
                    <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-[11px] font-black uppercase tracking-wider shadow-lg flex items-center gap-1.5">
                      <Flame className="w-3.5 h-3.5 fill-white text-white" />
                      <span>Most Popular</span>
                    </div>
                  )}

                  {isAccelerator && (
                    <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded-full bg-gradient-to-r from-purple-600 to-pink-600 text-white text-[11px] font-black uppercase tracking-wider shadow-lg flex items-center gap-1.5">
                      <Crown className="w-3.5 h-3.5 fill-white text-white" />
                      <span>Maximum Velocity</span>
                    </div>
                  )}

                  <div>
                    {/* Icon and Title */}
                    <div className="flex items-center justify-between mb-6">
                      <div className={`w-14 h-14 rounded-2xl flex items-center justify-center ${
                        isAccelerator 
                          ? 'bg-purple-50 border border-purple-100' 
                          : isPro 
                          ? 'bg-blue-50 border border-blue-100' 
                          : 'bg-slate-100 border border-slate-200/60'
                      }`}>
                        {getIcon(plan.iconName)}
                      </div>

                      {isCurrent && (
                        <span className="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-black uppercase tracking-wider">
                          Your Active Plan
                        </span>
                      )}
                    </div>

                    <h3 className="text-2xl font-black text-slate-900 tracking-tight mb-2">
                      {plan.name}
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-500 font-medium min-h-[40px] leading-relaxed mb-6">
                      {plan.description}
                    </p>

                    {/* Price Block */}
                    <div className="mb-8 pb-6 border-b border-slate-100 flex items-baseline gap-1.5">
                      <span className="text-4xl sm:text-5xl font-black text-slate-900 tracking-tight">
                        ${plan.price}
                      </span>
                      <span className="text-slate-400 font-bold text-sm">
                        {plan.price === '0' ? "free forever" : "/month"}
                      </span>
                    </div>

                    {/* Key Limits Callout Box */}
                    <div className="mb-6 p-4 rounded-2xl bg-slate-50/80 border border-slate-100 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-500">Resumes / CVs:</span>
                        <span className="font-black text-slate-900">
                          {isAccelerator
                            ? "Unlimited"
                            : isPro
                            ? `Up to ${DEFAULT_SYSTEM_QUOTAS.pro_max_resumes} Resumes`
                            : `${DEFAULT_SYSTEM_QUOTAS.free_max_resumes} Master Resume`}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-500">AI Auto-Applies:</span>
                        <span className={`font-black ${isPro || isAccelerator ? "text-blue-600" : "text-slate-500"}`}>
                          {isAccelerator
                            ? `${DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies} / day (~${(DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies * 30).toLocaleString()}/mo)`
                            : isPro
                            ? `${DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies} / day (~${(DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies * 30).toLocaleString()}/mo)`
                            : "Paid plan required"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-500">Manual Applies:</span>
                        <span className={`font-black ${isPro || isAccelerator ? "text-emerald-600" : "text-slate-500"}`}>
                          {isAccelerator
                            ? "Unlimited"
                            : isPro
                            ? `${DEFAULT_SYSTEM_QUOTAS.pro_daily_manual_applies} / day`
                            : "Paid plan required"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-500">Interview Coach:</span>
                        <span className="font-black text-slate-900">
                          {isAccelerator
                            ? "Full + Voice Coach"
                            : isPro
                            ? "Full Job-Specific Q&A"
                            : `${DEFAULT_SYSTEM_QUOTAS.free_trial_qa_sessions} Practice Session`}
                        </span>
                      </div>
                    </div>

                    {/* Features List */}
                    <div className="space-y-3 mb-8">
                      <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                        What's Included:
                      </p>
                      {plan.features.map((feature, idx) => (
                        <div key={idx} className="flex items-start gap-3">
                          <div className="w-5 h-5 rounded-full bg-emerald-50 border border-emerald-200/70 flex items-center justify-center shrink-0 mt-0.5">
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          </div>
                          <span className="text-xs sm:text-sm font-semibold text-slate-700 leading-snug">
                            {feature}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Action CTA Button */}
                  <div>
                    {isCurrent ? (
                      <Link
                        href="/dashboard/billing"
                        className="w-full py-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-sm text-center block transition-all"
                      >
                        Manage in Billing
                      </Link>
                    ) : (
                      <button
                        onClick={() => handlePlanClick(plan)}
                        disabled={isLoading}
                        className={`w-full py-4 rounded-2xl font-black text-sm text-center transition-all flex items-center justify-center gap-2 active:scale-95 disabled:opacity-50 ${
                          plan.highlighted
                            ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xl shadow-blue-600/25'
                            : isAccelerator
                            ? 'bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white shadow-xl shadow-purple-600/25'
                            : 'bg-slate-900 hover:bg-slate-800 text-white'
                        }`}
                      >
                        <span>{isLoading ? "Processing..." : plan.cta}</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </div>

          {/* Simple Feature Comparison Matrix */}
          <div className="mt-24 max-w-4xl mx-auto">
            <div className="text-center mb-12">
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                Compare Plan Capabilities
              </h2>
              <p className="text-slate-500 font-medium text-sm mt-1">
                Everything you need to know at a glance. Simple, straightforward, and zero confusion.
              </p>
            </div>

            <div className="bg-white rounded-[32px] border border-slate-200/80 shadow-xl shadow-slate-100/60 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/50">
                      <th className="py-4 px-6 text-xs font-black uppercase tracking-wider text-slate-500">Feature</th>
                      <th className="py-4 px-6 text-xs font-black uppercase tracking-wider text-slate-600 text-center">{PLAN_DISPLAY_NAMES.free}</th>
                      <th className="py-4 px-6 text-xs font-black uppercase tracking-wider text-blue-600 text-center">Pro (${PLAN_PRICING_MONTHLY_USD.pro})</th>
                      <th className="py-4 px-6 text-xs font-black uppercase tracking-wider text-purple-600 text-center">Accelerator (${PLAN_PRICING_MONTHLY_USD.unlimited})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm font-semibold text-slate-700">
                    <tr>
                      <td className="py-4 px-6 font-bold text-slate-900">Resumes / CVs Allowed</td>
                      <td className="py-4 px-6 text-center text-slate-600">{DEFAULT_SYSTEM_QUOTAS.free_max_resumes} Master Resume</td>
                      <td className="py-4 px-6 text-center font-bold text-blue-600">{DEFAULT_SYSTEM_QUOTAS.pro_max_resumes} Resumes</td>
                      <td className="py-4 px-6 text-center font-bold text-purple-600">Unlimited</td>
                    </tr>
                    <tr>
                      <td className="py-4 px-6 font-bold text-slate-900">AI 1-Tap Auto-Applies</td>
                      <td className="py-4 px-6 text-center text-slate-400">0 (Upgrade to apply)</td>
                      <td className="py-4 px-6 text-center font-bold text-blue-600">{DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies} / Day (~{(DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies * 30).toLocaleString()}/mo)</td>
                      <td className="py-4 px-6 text-center font-bold text-purple-600">{DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies} / Day (~{(DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies * 30).toLocaleString()}/mo)</td>
                    </tr>
                    <tr>
                      <td className="py-4 px-6 font-bold text-slate-900">Manual Job Applies &amp; Tracking</td>
                      <td className="py-4 px-6 text-center text-slate-400">0 (Upgrade to apply)</td>
                      <td className="py-4 px-6 text-center font-bold text-blue-600">{DEFAULT_SYSTEM_QUOTAS.pro_daily_manual_applies} / Day</td>
                      <td className="py-4 px-6 text-center font-bold text-purple-600">Unlimited</td>
                    </tr>
                    <tr>
                      <td className="py-4 px-6 font-bold text-slate-900">Verified Job Searches</td>
                      <td className="py-4 px-6 text-center text-emerald-600">Unlimited</td>
                      <td className="py-4 px-6 text-center text-emerald-600">Unlimited</td>
                      <td className="py-4 px-6 text-center text-emerald-600">Unlimited</td>
                    </tr>
                    <tr>
                      <td className="py-4 px-6 font-bold text-slate-900">Interview Coach (Prepare Me)</td>
                      <td className="py-4 px-6 text-center text-slate-600">1 Session</td>
                      <td className="py-4 px-6 text-center font-bold text-blue-600">Full Access</td>
                      <td className="py-4 px-6 text-center font-bold text-purple-600">Full + Voice Simulator</td>
                    </tr>
                    <tr>
                      <td className="py-4 px-6 font-bold text-slate-900">Truth Lock Verification</td>
                      <td className="py-4 px-6 text-center text-emerald-600"><Check className="w-5 h-5 mx-auto text-emerald-600" /></td>
                      <td className="py-4 px-6 text-center text-emerald-600"><Check className="w-5 h-5 mx-auto text-emerald-600" /></td>
                      <td className="py-4 px-6 text-center text-emerald-600"><Check className="w-5 h-5 mx-auto text-emerald-600" /></td>
                    </tr>
                    <tr>
                      <td className="py-4 px-6 font-bold text-slate-900">5-Minute Pre-Interview Refresh</td>
                      <td className="py-4 px-6 text-center text-slate-300">—</td>
                      <td className="py-4 px-6 text-center text-emerald-600"><Check className="w-5 h-5 mx-auto text-emerald-600" /></td>
                      <td className="py-4 px-6 text-center text-emerald-600"><Check className="w-5 h-5 mx-auto text-emerald-600" /></td>
                    </tr>
                    <tr>
                      <td className="py-4 px-6 font-bold text-slate-900">VIP Form Concierge</td>
                      <td className="py-4 px-6 text-center text-slate-300">—</td>
                      <td className="py-4 px-6 text-center text-slate-300">—</td>
                      <td className="py-4 px-6 text-center text-purple-600"><Check className="w-5 h-5 mx-auto text-purple-600" /></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Frequently Asked Questions */}
          <div className="mt-24 max-w-3xl mx-auto">
            <div className="text-center mb-12">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-slate-100 text-slate-600 text-xs font-black uppercase tracking-wider mb-3">
                <HelpCircle className="w-3.5 h-3.5" />
                <span>Common Questions</span>
              </div>
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                Frequently Asked Questions
              </h2>
            </div>

            <div className="space-y-4">
              {faqs.map((faq, idx) => {
                const isOpen = activeFaq === idx;
                return (
                  <div
                    key={idx}
                    className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden transition-all shadow-sm"
                  >
                    <button
                      onClick={() => setActiveFaq(isOpen ? null : idx)}
                      className="w-full p-5 text-left flex items-center justify-between gap-4 font-black text-slate-900 text-sm sm:text-base hover:text-blue-600 transition-colors"
                    >
                      <span>{faq.q}</span>
                      <ChevronDown className={`w-5 h-5 text-slate-400 shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180 text-blue-600' : ''}`} />
                    </button>
                    <AnimatePresence>
                      {isOpen && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2 }}
                          className="px-5 pb-5 text-slate-600 font-medium text-xs sm:text-sm leading-relaxed"
                        >
                          {faq.a}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Bottom Help Banner */}
          <div className="mt-20 text-center">
            <div className="p-8 rounded-[36px] bg-slate-950 text-white max-w-4xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6 shadow-2xl">
              <div className="text-center md:text-left space-y-1">
                <h3 className="text-xl font-black text-white">Have questions about which plan is right for you?</h3>
                <p className="text-slate-400 text-xs sm:text-sm font-medium">Our career team is here to help you choose the best roadmap for your goals.</p>
              </div>
              <Link
                href="/contact"
                className="px-8 py-4 rounded-2xl bg-white text-slate-900 font-black text-sm hover:bg-slate-100 transition-all shrink-0 active:scale-95"
              >
                Talk to Support
              </Link>
            </div>
          </div>
        </div>
      </section>

      <Footer />
    </main>
  );
}
