"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Check,
  Sparkles,
  Zap,
  ShieldCheck,
  Rocket,
  CreditCard,
  Crown,
  ArrowRight,
  MessageSquareCheck,
  Tag,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import {
  useSubscriptionStore,
  type PromoValidationResponse,
} from "@/store/useSubscription";
import { PLANS } from "@/config/plans";

export type UpgradeTargetTier = "pro" | "unlimited" | "enterprise";
export type FeatureContext = "resume_limit" | "ai_apply_limit" | "prepare_me" | "general";

interface UpgradeModalProps {
  isOpen: boolean;
  onClose: () => void;
  reason?: string;
  targetTier?: UpgradeTargetTier;
  featureContext?: FeatureContext;
  returnPath?: string;
}

export default function UpgradeModal({
  isOpen,
  onClose,
  reason,
  targetTier = "pro",
  featureContext = "general",
  returnPath,
}: UpgradeModalProps) {
  const { createCheckoutSession, validatePromoCode, isLoading, usage } = useSubscriptionStore();

  const initialTier: "pro" | "unlimited" =
    targetTier === "enterprise" || targetTier === "unlimited" ? "unlimited" : "pro";
  const [selectedTier, setSelectedTier] = useState<"pro" | "unlimited">(initialTier);
  const [promoCode, setPromoCode] = useState("");
  const [promoValidating, setPromoValidating] = useState(false);
  const [promoResult, setPromoResult] = useState<PromoValidationResponse | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedTier(initialTier);
      setPromoResult(null);
    }
  }, [isOpen, initialTier]);

  const targetPlan = PLANS.find((p) => p.id === selectedTier) || PLANS[1];
  const proMaxResumes = usage?.quotas?.proMaxResumes ?? 5;
  const proDailyApplies = usage?.quotas?.proDailyApplies ?? 15;
  const unlimitedDailyApplies = usage?.quotas?.unlimitedDailyApplies ?? 50;

  const getContextualHeadline = () => {
    switch (featureContext) {
      case "resume_limit":
        return selectedTier === "pro"
          ? "Unlock More Resumes with Pro"
          : "Create Unlimited Resumes without Limits";
      case "ai_apply_limit":
        return selectedTier === "pro"
          ? `Apply to ${proDailyApplies} Jobs Daily with Pro`
          : `Supercharge with ${unlimitedDailyApplies} AI Applies Daily`;
      case "prepare_me":
        return "Unlock Role Interview Coach & Practice";
      default:
        return `Accelerate Your Career with ${targetPlan.name}`;
    }
  };

  const getContextualSubhead = () => {
    switch (featureContext) {
      case "resume_limit":
        return selectedTier === "pro"
          ? `The Free plan includes 1 resume. Upgrade to Pro to create up to ${proMaxResumes} resumes, tailor for multiple roles, and unlock interview prep.`
          : `You've reached the ${proMaxResumes}-resume Pro limit. Upgrade to Career Accelerator for unrestricted resume creations and continuous role tailoring.`;
      case "ai_apply_limit":
        return selectedTier === "pro"
          ? `You've used your free trial applications. Upgrade to Job Hunter Pro ($19/mo) for ${proDailyApplies} applications every day + role-specific interview coaching.`
          : `Upgrade to Career Accelerator ($49/mo) for ${unlimitedDailyApplies} applications every day (fair-use) + AI voice interview simulator!`;
      case "prepare_me":
        return "Interview Coach is exclusively available on Pro and Accelerator plans. Get job-specific predicted questions, audio voice coaching, and job match tips.";
      default:
        return targetPlan.description;
    }
  };

  const handleApplyPromo = async () => {
    const clean = promoCode.trim();
    if (!clean || !targetPlan.priceId) return;
    setPromoValidating(true);
    try {
      const res = await validatePromoCode(clean, targetPlan.priceId);
      setPromoResult(res);
    } finally {
      setPromoValidating(false);
    }
  };

  const handleCheckout = async () => {
    if (!targetPlan.priceId) return;
    try {
      const codeToSend = promoResult?.valid ? promoResult.code : promoCode.trim() || undefined;
      await createCheckoutSession(targetPlan.priceId, returnPath, codeToSend);
    } catch (err: any) {
      toast.error(err?.message || "Could not start checkout. Please try again.");
    }
  };

  const effectivePrice =
    promoResult?.valid && typeof promoResult.discountedPriceUsd === "number"
      ? promoResult.discountedPriceUsd
      : Number(targetPlan.price);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-md"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 24 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 24 }}
            transition={{ type: "spring", damping: 25, stiffness: 300 }}
            className="relative w-full max-w-lg bg-white border border-slate-200/80 rounded-[36px] overflow-hidden shadow-2xl my-8 z-10"
          >
            <div
              className={`h-2 w-full bg-gradient-to-r ${
                selectedTier === "unlimited"
                  ? "from-purple-600 via-pink-600 to-amber-500"
                  : "from-blue-600 via-indigo-600 to-cyan-500"
              }`}
            />

            <div
              className={`absolute -top-24 -right-24 w-60 h-60 rounded-full blur-[90px] pointer-events-none ${
                selectedTier === "unlimited" ? "bg-purple-200/60" : "bg-blue-200/60"
              }`}
            />
            <div className="absolute -bottom-24 -left-24 w-60 h-60 bg-indigo-200/40 rounded-full blur-[90px] pointer-events-none" />

            <div className="p-6 sm:p-8 relative z-10">
              {/* Header Row */}
              <div className="flex justify-between items-start mb-4">
                <div>
                  <div
                    className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-black uppercase tracking-wider mb-3 border ${
                      selectedTier === "unlimited"
                        ? "bg-purple-50 text-purple-700 border-purple-200/60"
                        : "bg-blue-50 text-blue-700 border-blue-200/60"
                    }`}
                  >
                    {selectedTier === "unlimited" ? (
                      <Crown className="w-3.5 h-3.5 text-purple-600" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                    )}
                    {selectedTier === "unlimited" ? "Maximum Velocity Tier" : "Recommended Upgrade"}
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900 leading-tight">
                    {getContextualHeadline()}
                  </h2>
                </div>

                <button
                  onClick={onClose}
                  className="p-2.5 hover:bg-slate-100 rounded-2xl text-slate-400 hover:text-slate-900 transition-colors cursor-pointer"
                  aria-label="Close dialog"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Pro <-> Accelerator Switcher */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-2xl mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTier("pro");
                    setPromoResult(null);
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-black transition-all cursor-pointer ${
                    selectedTier === "pro"
                      ? "bg-white text-blue-600 shadow-sm"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  Job Hunter Pro ($19/mo)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTier("unlimited");
                    setPromoResult(null);
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-black transition-all cursor-pointer ${
                    selectedTier === "unlimited"
                      ? "bg-white text-purple-600 shadow-sm"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  Accelerator ($49/mo)
                </button>
              </div>

              {/* Reason / Prompt Box */}
              {reason && (
                <div className="p-3.5 rounded-2xl bg-amber-50/90 border border-amber-200/80 text-amber-900 text-xs sm:text-sm font-semibold mb-4 flex gap-3 items-center shadow-sm">
                  <div className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0 animate-pulse" />
                  <span>{reason}</span>
                </div>
              )}

              {/* Subhead narrative */}
              <p className="text-slate-600 text-sm font-medium leading-relaxed mb-5">
                {getContextualSubhead()}
              </p>

              {/* Quick Comparison Card */}
              <div className="mb-5 p-4 rounded-2xl bg-slate-50 border border-slate-100">
                <p className="text-[11px] font-black uppercase tracking-widest text-slate-400 mb-3">
                  Included in {targetPlan.name} Plan:
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-xl bg-blue-100/80 flex items-center justify-center shrink-0">
                      <Rocket className="w-4 h-4 text-blue-600" />
                    </div>
                    <span className="text-xs font-bold text-slate-800">
                      {selectedTier === "unlimited"
                        ? "Unlimited Resumes"
                        : `${proMaxResumes} Resumes / CVs`}
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-xl bg-indigo-100/80 flex items-center justify-center shrink-0">
                      <Zap className="w-4 h-4 text-indigo-600" />
                    </div>
                    <span className="text-xs font-bold text-slate-800">
                      {selectedTier === "unlimited"
                        ? `${unlimitedDailyApplies} AI Applies / day`
                        : `${proDailyApplies} AI Applies / day`}
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5 sm:col-span-2">
                    <div className="w-7 h-7 rounded-xl bg-emerald-100/80 flex items-center justify-center shrink-0">
                      <MessageSquareCheck className="w-4 h-4 text-emerald-600" />
                    </div>
                    <span className="text-xs font-bold text-slate-800">
                      Prepare Me: Full Job-Specific AI Q&amp;A Unlocked
                    </span>
                  </div>
                </div>
              </div>

              {/* Plan Features Checklist */}
              <div className="space-y-2.5 mb-5">
                {targetPlan.features.slice(0, 4).map((feature, i) => (
                  <div key={i} className="flex items-center gap-3">
                    <div className="w-5 h-5 rounded-full bg-emerald-50 border border-emerald-200/60 flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    </div>
                    <span className="text-xs sm:text-sm font-semibold text-slate-700">{feature}</span>
                  </div>
                ))}
              </div>

              {/* Server-Validated Promo Code Input */}
              <div className="mb-5 p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                <div className="flex items-center gap-2">
                  <Tag className="w-4 h-4 text-slate-400 shrink-0 ml-1" />
                  <input
                    type="text"
                    value={promoCode}
                    onChange={(e) => {
                      setPromoCode(e.target.value.toUpperCase());
                      setPromoResult(null);
                    }}
                    placeholder="Have a promo code?"
                    className="flex-1 bg-transparent text-xs font-bold text-slate-900 placeholder:text-slate-400 outline-none uppercase"
                  />
                  {promoCode.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={handleApplyPromo}
                      disabled={promoValidating}
                      className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-black hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {promoValidating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Verify"}
                    </button>
                  )}
                </div>
                {promoResult && (
                  <p
                    className={`mt-2 ml-1 text-xs font-bold ${
                      promoResult.valid ? "text-emerald-600" : "text-rose-600"
                    }`}
                  >
                    {promoResult.valid
                      ? `${promoResult.discountLabel} applied — $${promoResult.discountedPriceUsd}/mo at checkout`
                      : promoResult.error || promoResult.message}
                  </p>
                )}
              </div>

              {/* Actions & Checkout Button */}
              <div className="flex flex-col gap-3">
                <button
                  disabled={isLoading || !targetPlan.priceId}
                  onClick={handleCheckout}
                  className={`w-full flex items-center justify-center gap-3 py-4 rounded-2xl font-black text-base text-white shadow-xl transition-all active:scale-[0.99] cursor-pointer disabled:opacity-50 ${
                    selectedTier === "unlimited"
                      ? "bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 shadow-purple-600/30"
                      : "bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 shadow-blue-600/30"
                  }`}
                >
                  {isLoading ? (
                    <span className="animate-pulse flex items-center gap-2">
                      <Sparkles className="w-5 h-5 animate-spin" /> Redirecting to Checkout...
                    </span>
                  ) : (
                    <>
                      <CreditCard className="w-5 h-5" />
                      <span>
                        Upgrade to {targetPlan.name} (${effectivePrice}/mo)
                      </span>
                      <ArrowRight className="w-4 h-4 ml-1" />
                    </>
                  )}
                </button>

                <div className="flex items-center justify-center gap-2 text-slate-400 text-xs font-medium">
                  <ShieldCheck className="w-4 h-4 text-emerald-500" />
                  <span>Cancel anytime • Secure checkout powered by Dodo Payments</span>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
