"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { 
  CreditCard, 
  Sparkles, 
  Check, 
  Zap, 
  Crown, 
  Shield, 
  ArrowUpRight, 
  RefreshCw, 
  Calendar, 
  FileText, 
  Send, 
  ExternalLink,
  Loader2,
  CheckCircle2,
  Clock,
  MessageSquareCheck,
  Flame,
  HelpCircle
} from "lucide-react";
import DashboardLayout from "@/components/layouts/DashboardLayout";
import { useSubscriptionStore } from "@/store/useSubscription";
import { PLANS } from "@/config/plans";
import { DEFAULT_SYSTEM_QUOTAS } from "@/config/planCatalog";
import { toast } from "sonner";
import UpgradeModal from "@/components/shared/UpgradeModal";
import Link from "next/link";

export default function BillingPage() {
  const { 
    status, 
    currentPeriodEnd, 
    cancelAtPeriodEnd,
    paymentProvider,
    dodoSubscriptionId,
    usage, 
    fetchSubscription, 
    fetchUsage, 
    verifyAndSync,
    createCheckoutSession, 
    changePlan,
    openCustomerPortal, 
    getPlanTier, 
    isLoading 
  } = useSubscriptionStore();

  const [isOpeningPortal, setIsOpeningPortal] = useState(false);
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [upgradeTargetTier, setUpgradeTargetTier] = useState<'pro' | 'unlimited'>('pro');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);

  useEffect(() => {
    fetchSubscription();
    fetchUsage();
  }, [fetchSubscription, fetchUsage]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await fetchSubscription();
      await fetchUsage();
      toast.success("Subscription and usage refreshed!");
    } catch {
      toast.error("Failed to refresh usage");
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleOpenPortal = async () => {
    setIsOpeningPortal(true);
    try {
      await openCustomerPortal();
    } catch (err: any) {
      toast.error(err.message || "Could not open billing portal. You might not have an active billing profile.");
    } finally {
      setIsOpeningPortal(false);
    }
  };

  const handleRestorePurchase = async () => {
    setIsRestoring(true);
    try {
      const result = await verifyAndSync();
      if (result === "synced" || result === "already_active") {
        toast.success("Membership verified and synced!");
      } else {
        toast.info("No new paid Dodo Payments transaction was found for this email.");
      }
    } catch {
      toast.error("Could not verify purchase status right now.");
    } finally {
      setIsRestoring(false);
    }
  };

  const handleDirectCheckout = async (priceId: string, planName: string) => {
    if (isStoreManaged) {
      toast.info(
        `Your active subscription is billed via ${storeProviderLabel}. Please switch plans from your ${storeProviderLabel} subscription settings to avoid duplicate billing.`
      );
      window.open(storeManagementUrl, "_blank", "noopener,noreferrer");
      return;
    }
    try {
      const hasActiveDodoSub =
        currentTier !== "free" &&
        Boolean(dodoSubscriptionId || usage?.subscription?.dodoSubscriptionId);
      if (hasActiveDodoSub) {
        const res = await changePlan(priceId);
        toast.success(res.message || `Switched to ${planName}!`);
        return;
      }
      await createCheckoutSession(priceId, "/dashboard/billing");
    } catch (err: any) {
      toast.error(err?.message || "Could not update subscription. Please try again.");
    }
  };

  const currentTier = getPlanTier();
  const currentPlan = PLANS.find(p => p.id === currentTier) || PLANS[0];
  const effectiveProvider = String(
    paymentProvider || usage?.subscription?.paymentProvider || ""
  )
    .trim()
    .toLowerCase();
  const isStoreManaged =
    currentTier !== "free" &&
    (effectiveProvider === "apple_iap" ||
      effectiveProvider === "google_play" ||
      effectiveProvider === "revenuecat");
  const storeProviderLabel =
    effectiveProvider === "apple_iap"
      ? "Apple App Store"
      : effectiveProvider === "google_play"
        ? "Google Play"
        : "Apple App Store / Google Play";
  const storeManagementUrl =
    effectiveProvider === "apple_iap"
      ? "https://apps.apple.com/account/subscriptions"
      : "https://play.google.com/store/account/subscriptions?package=com.jobvanta.app";
  const hasBillingProfile =
    !isStoreManaged && (Boolean(usage?.subscription?.dodoCustomerId) || currentTier !== 'free');
  const effectiveCancelAtPeriodEnd = cancelAtPeriodEnd || Boolean(usage?.subscription?.cancelAtPeriodEnd);

  // Live quota defaults from system_quotas
  const freeMaxResumes = usage?.quotas?.freeMaxResumes ?? DEFAULT_SYSTEM_QUOTAS.free_max_resumes;
  const proMaxResumes = usage?.quotas?.proMaxResumes ?? DEFAULT_SYSTEM_QUOTAS.pro_max_resumes;
  const proDailyApplies = usage?.quotas?.proDailyApplies ?? DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies;
  const unlimitedDailyApplies = usage?.quotas?.unlimitedDailyApplies ?? DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies;
  const proDailyManual = usage?.quotas?.proDailyManualApplies ?? DEFAULT_SYSTEM_QUOTAS.pro_daily_manual_applies;
  const unlimitedDailyManual = usage?.quotas?.unlimitedDailyManualApplies ?? DEFAULT_SYSTEM_QUOTAS.unlimited_daily_manual_applies;

  // Resume Limits
  const resumesCreated = usage?.usage?.resumesCreated ?? 0;
  const resumesLimit = usage?.limits?.resumes ?? (currentTier === 'unlimited' ? 'unlimited' : currentTier === 'pro' ? proMaxResumes : freeMaxResumes);
  const resumesRemaining = usage?.usage?.resumesRemaining ?? (typeof resumesLimit === 'number' ? Math.max(0, resumesLimit - resumesCreated) : 'unlimited');

  // AI Apply Limits (Starter: 0; Pro/Accelerator: daily UTC reset)
  const appliesUsed = currentTier === 'free' ? 0 : (usage?.usage?.aiAppliesUsedToday ?? 0);
  const appliesLimit = currentTier === 'free' ? 0 : (typeof usage?.limits?.dailyAIApplies === 'number' ? usage.limits.dailyAIApplies : (currentTier === 'unlimited' ? unlimitedDailyApplies : proDailyApplies));
  const appliesRemaining = currentTier === 'free' ? 0 : (typeof usage?.usage?.aiAppliesRemainingToday === 'number' ? usage.usage.aiAppliesRemainingToday : Math.max(0, appliesLimit - appliesUsed));

  // Manual Apply Limits (Starter: 0; Pro: 20/day; Accelerator: Unlimited / 100/day fair-use)
  const manualUsed = currentTier === 'free' ? 0 : (usage?.usage?.manualAppliesUsedToday ?? 0);
  const manualLimit = currentTier === 'free' ? 0 : (typeof usage?.limits?.dailyManualApplies === 'number' ? usage.limits.dailyManualApplies : (currentTier === 'unlimited' ? unlimitedDailyManual : proDailyManual));
  const manualRemaining = currentTier === 'free' ? 0 : (typeof usage?.usage?.manualAppliesRemainingToday === 'number' ? usage.usage.manualAppliesRemainingToday : Math.max(0, manualLimit - manualUsed));

  // Interview Prep (Prepare Me) Limits
  const qaUsed = usage?.usage?.freeInterviewSessionsUsed ?? 0;
  const qaLimit = usage?.limits?.freeInterviewSessions ?? (currentTier === 'free' ? 1 : 'unlimited');
  const qaRemaining = usage?.usage?.freeInterviewSessionsRemaining ?? (typeof qaLimit === 'number' ? Math.max(0, qaLimit - qaUsed) : 'unlimited');

  const isUnlimitedPlan = currentTier === 'unlimited';

  const scrollToPlans = () => {
    const el = document.getElementById("available-plans-section");
    if (el) {
      el.scrollIntoView({ behavior: "smooth" });
    }
  };

  return (
    <DashboardLayout>
      <div className="p-4 sm:p-8 lg:p-12 max-w-7xl mx-auto space-y-12 pb-24">
        {/* Page Title Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/80 pb-6">
          <div>
            <div className="flex items-center gap-2 text-blue-600 mb-2">
              <CreditCard className="w-5 h-5" />
              <span className="text-xs font-black uppercase tracking-widest">Subscription & Quotas</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight">
              Manage Your <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600">Plan & Usage</span>
            </h1>
            <p className="text-slate-500 text-sm sm:text-base font-medium mt-1">
              Transparent daily limits, real-time application meters, and self-serve billing controls.
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              onClick={handleRestorePurchase}
              disabled={isRestoring}
              className="flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-xs sm:text-sm transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className={`w-4 h-4 text-emerald-600 ${isRestoring ? 'animate-pulse' : ''}`} />
              <span>{isRestoring ? 'Syncing...' : 'Sync Purchase'}</span>
            </button>
            <button
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs sm:text-sm transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>Refresh Quotas</span>
            </button>
          </div>
        </div>

        {/* Scheduled Cancellation Banner (Active until currentPeriodEnd) */}
        {(status === 'active' || status === 'trialing') && effectiveCancelAtPeriodEnd && (
          <div className="p-5 rounded-3xl border bg-amber-50 border-amber-200 text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-sm font-black">Cancellation Scheduled</p>
              <p className="text-xs font-semibold opacity-80 mt-0.5">
                Your {currentPlan.name} plan remains active with full job application access
                {currentPeriodEnd
                  ? ` until ${new Date(currentPeriodEnd).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`
                  : ' until the end of your billing period'}
                . Resume anytime in {isStoreManaged ? `${storeProviderLabel} settings` : 'the Billing Portal'}.
              </p>
            </div>
            {isStoreManaged ? (
              <a
                href={storeManagementUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black hover:bg-slate-800 transition-colors shrink-0"
              >
                Manage in {storeProviderLabel}
              </a>
            ) : hasBillingProfile ? (
              <button
                onClick={handleOpenPortal}
                disabled={isOpeningPortal}
                className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black hover:bg-slate-800 transition-colors shrink-0 cursor-pointer disabled:opacity-50"
              >
                {isOpeningPortal ? 'Opening...' : 'Manage in Portal'}
              </button>
            ) : null}
          </div>
        )}

        {/* Recovery Banner for Past-Due / Canceled Accounts */}
        {(status === 'past_due' || status === 'canceled') && (
          <div className={`p-5 rounded-3xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
            status === 'past_due'
              ? 'bg-rose-50 border-rose-200 text-rose-950'
              : 'bg-amber-50 border-amber-200 text-amber-950'
          }`}>
            <div>
              <p className="text-sm font-black">
                {status === 'past_due'
                  ? 'Payment Past Due — Action Required'
                  : 'Subscription Canceled'}
              </p>
              <p className="text-xs font-semibold opacity-80 mt-0.5">
                {status === 'past_due'
                  ? 'Your latest renewal payment could not be processed. Update your payment method in the Customer Portal to restore Pro/Accelerator quotas.'
                  : 'Your paid subscription is canceled and your account is currently on the Starter tier. Re-subscribe anytime below.'}
              </p>
            </div>
            {hasBillingProfile && (
              <button
                onClick={handleOpenPortal}
                disabled={isOpeningPortal}
                className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black hover:bg-slate-800 transition-colors shrink-0 cursor-pointer disabled:opacity-50"
              >
                {isOpeningPortal ? 'Opening...' : 'Update Billing Details'}
              </button>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* SECTION 1: Active Plan Hero Banner */}
        {/* ========================================================================= */}
        <div className="relative overflow-hidden rounded-[36px] bg-gradient-to-br from-slate-950 via-slate-900 to-blue-950 p-8 sm:p-10 text-white shadow-2xl border border-slate-800">
          <div className="absolute top-0 right-0 w-[450px] h-[450px] bg-blue-500/10 rounded-full blur-[120px] pointer-events-none" />
          <div className="absolute bottom-0 left-0 w-[350px] h-[350px] bg-purple-500/10 rounded-full blur-[100px] pointer-events-none" />

          <div className="relative z-10 space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div className="flex items-center gap-4">
                <div className={`w-14 h-14 rounded-2xl flex items-center justify-center shadow-lg ${
                  currentTier === 'unlimited' 
                    ? 'bg-gradient-to-br from-purple-500 to-pink-500' 
                    : currentTier === 'pro'
                    ? 'bg-gradient-to-br from-blue-500 to-indigo-500'
                    : 'bg-white/10'
                }`}>
                  {currentTier === 'unlimited' ? (
                    <Crown className="w-7 h-7 text-white" />
                  ) : currentTier === 'pro' ? (
                    <Zap className="w-7 h-7 text-white" />
                  ) : (
                    <Shield className="w-7 h-7 text-slate-300" />
                  )}
                </div>

                <div>
                  <div className="flex items-center gap-3">
                    <span className="text-[11px] font-black uppercase tracking-[0.25em] text-blue-400">
                      Active Plan
                    </span>
                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                      status === 'active' 
                        ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                        : status === 'trialing'
                        ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                        : 'bg-slate-700/50 text-slate-300 border border-slate-600/30'
                    }`}>
                      {status === 'none' ? 'Free Tier' : status.toUpperCase()}
                    </span>
                  </div>
                  <h2 className="text-3xl sm:text-4xl font-black tracking-tight mt-1">
                    {currentPlan.name} Plan
                  </h2>
                </div>
              </div>

              {/* Upgrade / Status CTA */}
              <div className="flex items-center gap-3">
                {currentTier === 'free' ? (
                  <button
                    onClick={() => {
                      setUpgradeTargetTier('pro');
                      setIsUpgradeModalOpen(true);
                    }}
                    className="px-6 py-3.5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-sm shadow-xl shadow-blue-600/30 transition-all flex items-center gap-2 active:scale-95"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Upgrade to Pro ($19/mo)</span>
                  </button>
                ) : currentTier === 'pro' ? (
                  <button
                    onClick={() => {
                      setUpgradeTargetTier('unlimited');
                      setIsUpgradeModalOpen(true);
                    }}
                    className="px-6 py-3.5 rounded-2xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white font-black text-sm shadow-xl shadow-purple-600/30 transition-all flex items-center gap-2 active:scale-95"
                  >
                    <Crown className="w-4 h-4" />
                    <span>Upgrade to Accelerator ($49/mo)</span>
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-purple-500/20 border border-purple-500/30 text-purple-300 text-sm font-black">
                    <Crown className="w-4 h-4 text-purple-400" />
                    <span>Maximum Velocity Plan Active</span>
                  </div>
                )}
              </div>
            </div>

            {/* Quick Limit Badges */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-white/10">
              <div className="p-5 rounded-2xl bg-white/5 border border-white/10">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Resume / CV Limit</p>
                <p className="text-xl font-black text-white">
                  {currentTier === 'unlimited' ? 'Unlimited Resumes' : currentTier === 'pro' ? '5 Resumes' : '1 Master Resume'}
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white/5 border border-white/10">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Daily Job Applies</p>
                <p className="text-xl font-black text-white">
                  {currentTier === 'unlimited'
                    ? `${unlimitedDailyApplies} AI + Unlimited Manual`
                    : currentTier === 'pro'
                    ? `${proDailyApplies} AI + ${proDailyManual} Manual / day`
                    : '0 (Upgrade to Apply)'}
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white/5 border border-white/10">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Interview Prep Coach</p>
                <p className={`text-xl font-black ${currentTier === 'free' ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {currentTier === 'free' ? '1 Practice Session' : currentTier === 'pro' ? 'Full Job-Specific Q&A' : 'Full + Voice Simulator'}
                </p>
              </div>
            </div>

            {currentPeriodEnd && (
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-400">
                <Calendar className="w-4 h-4 text-slate-500" />
                <span>Next billing date: {new Date(currentPeriodEnd).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</span>
              </div>
            )}
          </div>
        </div>

        {/* ========================================================================= */}
        {/* SECTION 2: Visual Real-Time Quota Meters */}
        {/* ========================================================================= */}
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-2xl font-black text-slate-900 tracking-tight flex items-center gap-3">
                <span>Usage & Quota Meters</span>
                {isUnlimitedPlan && (
                  <span className="px-3 py-1 rounded-full bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-xs font-black uppercase tracking-wider shadow-md shadow-purple-500/20">
                    {unlimitedDailyApplies} AI + Unlimited Manual / Day
                  </span>
                )}
              </h2>
              <p className="text-sm font-medium text-slate-500">
                Monitor your real-time daily applications and workspace resume limits.
              </p>
            </div>

            <div className="flex items-center gap-1.5 text-xs text-slate-500 font-bold bg-slate-50 px-3.5 py-2 rounded-xl border border-slate-200">
              <Clock className="w-3.5 h-3.5 text-blue-600" />
              <span>
                {currentTier === 'free'
                  ? 'Upgrade to Pro or Accelerator to unlock daily job applications'
                  : 'Daily AI & Manual apply limits reset every night at 00:00 UTC'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Resumes Meter */}
            <div className="p-8 rounded-[32px] bg-white border border-slate-200/80 shadow-xl shadow-slate-100/60 space-y-6">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600">
                    <FileText className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-black text-slate-900">Resumes Created</h3>
                    <p className="text-xs font-medium text-slate-500">Tailored documents active in your account</p>
                  </div>
                </div>

                <div className="text-right">
                  <p className="text-2xl font-black text-slate-900">
                    {resumesCreated}
                    <span className="text-sm text-slate-400 font-bold">
                      {typeof resumesLimit === 'number' ? ` / ${resumesLimit}` : ' (Unlimited)'}
                    </span>
                  </p>
                  <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                    {isUnlimitedPlan 
                      ? 'Unlimited usage' 
                      : `${resumesRemaining} slot${resumesRemaining === 1 ? '' : 's'} available`}
                  </p>
                </div>
              </div>

              {/* Progress Bar */}
              <div className="space-y-2">
                <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                  <motion.div 
                    initial={{ width: 0 }}
                    animate={{ 
                      width: isUnlimitedPlan 
                        ? '100%' 
                        : `${Math.min(100, (resumesCreated / (typeof resumesLimit === 'number' ? resumesLimit : 1)) * 100)}%` 
                    }}
                    className={`h-full rounded-full ${
                      isUnlimitedPlan 
                        ? 'bg-gradient-to-r from-purple-500 to-indigo-500' 
                        : (resumesRemaining === 0 ? 'bg-amber-500' : 'bg-blue-600')
                    }`}
                  />
                </div>
                <div className="flex justify-between text-xs font-semibold text-slate-500">
                  <span>{resumesCreated} created</span>
                  <span>{isUnlimitedPlan ? 'No maximum' : `${resumesRemaining} remaining`}</span>
                </div>
              </div>

              {/* Notice if limit reached */}
              {!isUnlimitedPlan && resumesRemaining === 0 && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-center justify-between">
                  <span>Resume limit reached for {currentPlan.name}.</span>
                  <button 
                    onClick={() => {
                      setUpgradeTargetTier(currentTier === 'free' ? 'pro' : 'unlimited');
                      setIsUpgradeModalOpen(true);
                    }}
                    className="underline text-amber-950 font-black hover:opacity-80"
                  >
                    Upgrade now
                  </button>
                </div>
              )}
            </div>

            {/* AI & Manual Job Applies Meter */}
            <div className="p-8 rounded-[32px] bg-white border border-slate-200/80 shadow-xl shadow-slate-100/60 space-y-6">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                    <Send className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-black text-slate-900">
                      {currentTier === 'free' ? "Job Applications" : "Today's Job Applies"}
                    </h3>
                    <p className="text-xs font-medium text-slate-500">
                      {currentTier === 'free'
                        ? "Subscription required to apply manually or with AI"
                        : `AI Auto-Applies & Manual Applies (${isUnlimitedPlan ? 'Unlimited manual' : `${manualRemaining}/${manualLimit} manual left`})`}
                    </p>
                  </div>
                </div>

                <div className="text-right">
                  <p className="text-2xl font-black text-slate-900">
                    {appliesUsed}
                    <span className="text-sm text-slate-400 font-bold">
                      {` / ${appliesLimit}`}
                    </span>
                  </p>
                  <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                    {currentTier === 'free' ? 'Locked on Starter' : `${appliesRemaining} AI left today`}
                  </p>
                </div>
              </div>

              {/* Progress Bar (safe against 0 denominator on Starter) */}
              <div className="space-y-2">
                <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                  <motion.div 
                    initial={{ width: 0 }}
                    animate={{ 
                      width: appliesLimit > 0
                        ? `${Math.min(100, (appliesUsed / appliesLimit) * 100)}%`
                        : '0%'
                    }}
                    className={`h-full rounded-full ${
                      appliesRemaining === 0 
                        ? 'bg-amber-500' 
                        : isUnlimitedPlan 
                        ? 'bg-gradient-to-r from-purple-500 to-indigo-500' 
                        : 'bg-indigo-600'
                    }`}
                  />
                </div>
                <div className="flex justify-between text-xs font-semibold text-slate-500">
                  <span>
                    {currentTier === 'free'
                      ? '0 AI • 0 Manual'
                      : `${appliesUsed}/${appliesLimit} AI • ${manualUsed}${isUnlimitedPlan ? ' Manual (Unlimited)' : `/${manualLimit} Manual`}`}
                  </span>
                  <span>
                    {currentTier === 'free' ? 'Paid plan required' : `${appliesRemaining} AI remaining`}
                  </span>
                </div>
              </div>

              {/* Notice if free or limit reached */}
              {(currentTier === 'free' || appliesRemaining === 0) && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-center justify-between">
                  <span>
                    {currentTier === 'free' 
                      ? 'Choose Job Hunter Pro or Career Accelerator to apply for jobs.' 
                      : "Today's AI apply quota reached. Resets at midnight UTC."}
                  </span>
                  <button 
                    onClick={() => {
                      setUpgradeTargetTier(currentTier === 'free' ? 'pro' : 'unlimited');
                      setIsUpgradeModalOpen(true);
                    }}
                    className="underline text-amber-950 font-black hover:opacity-80 ml-2 shrink-0 cursor-pointer"
                  >
                    {currentTier === 'free' ? 'Select Plan' : 'Upgrade now'}
                  </button>
                </div>
              )}
            </div>

            {/* Interview Prep (Prepare Me) Meter */}
            <div className="p-8 rounded-[32px] bg-white border border-slate-200/80 shadow-xl shadow-slate-100/60 space-y-6">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600">
                    <MessageSquareCheck className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-black text-slate-900">Prepare Me Q&amp;A</h3>
                    <p className="text-xs font-medium text-slate-500">
                      {currentTier === 'free'
                        ? 'Starter trial interview workspace'
                        : 'Unlimited role-specific interview workspaces'}
                    </p>
                  </div>
                </div>

                <div className="text-right">
                  <p className="text-2xl font-black text-slate-900">
                    {qaUsed}
                    <span className="text-sm text-slate-400 font-bold">
                      {typeof qaLimit === 'number' ? ` / ${qaLimit}` : ' (Unlimited)'}
                    </span>
                  </p>
                  <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                    {qaRemaining === 'unlimited' ? 'Full Access' : `${qaRemaining} trial left`}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{
                      width:
                        qaLimit === 'unlimited'
                          ? '100%'
                          : `${Math.min(100, (qaUsed / (typeof qaLimit === 'number' ? qaLimit : 1)) * 100)}%`,
                    }}
                    className={`h-full rounded-full ${
                      qaLimit === 'unlimited'
                        ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                        : qaRemaining === 0
                        ? 'bg-amber-500'
                        : 'bg-emerald-600'
                    }`}
                  />
                </div>
                <div className="flex justify-between text-xs font-semibold text-slate-500">
                  <span>{qaUsed} workspace{qaUsed === 1 ? '' : 's'} created</span>
                  <span>{qaLimit === 'unlimited' ? 'Unlocked' : `${qaRemaining} remaining`}</span>
                </div>
              </div>

              {currentTier === 'free' && qaRemaining === 0 && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-center justify-between">
                  <span>Free interview prep trial used.</span>
                  <button
                    onClick={() => {
                      setUpgradeTargetTier('pro');
                      setIsUpgradeModalOpen(true);
                    }}
                    className="underline text-amber-950 font-black hover:opacity-80 ml-2 shrink-0"
                  >
                    Unlock Pro
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* SECTION 3: Manage Subscription & Invoicing */}
        {/* ========================================================================= */}
        <div className="p-8 sm:p-10 rounded-[32px] bg-slate-50 border border-slate-200/80 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-2xl font-black text-slate-900 tracking-tight">
                {isStoreManaged
                  ? `Managed via ${storeProviderLabel}`
                  : "Self-Serve Subscription Portal"}
              </h2>
              <p className="text-sm font-medium text-slate-500 mt-1">
                {isStoreManaged
                  ? `Your active subscription is billed through ${storeProviderLabel} and synced automatically with your web account. Manage renewals or switch tiers in your store settings.`
                  : "Download tax invoices, update payment methods, or modify your subscription anytime."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {isStoreManaged ? (
                <a
                  href={storeManagementUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2.5 px-6 py-3.5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs sm:text-sm transition-all shadow-md active:scale-95"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>Manage in {storeProviderLabel}</span>
                  <ExternalLink className="w-3.5 h-3.5 ml-0.5 text-slate-400" />
                </a>
              ) : (
                hasBillingProfile && (
                  <button
                    onClick={handleOpenPortal}
                    disabled={isOpeningPortal}
                    className="flex items-center gap-2.5 px-6 py-3.5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs sm:text-sm transition-all shadow-md active:scale-95 disabled:opacity-50"
                  >
                    {isOpeningPortal ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Opening Billing Portal...</span>
                      </>
                    ) : (
                      <>
                        <CreditCard className="w-4 h-4" />
                        <span>Open Customer Portal</span>
                        <ExternalLink className="w-3.5 h-3.5 ml-0.5 text-slate-400" />
                      </>
                    )}
                  </button>
                )
              )}

              <button
                onClick={scrollToPlans}
                className="flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-900 font-black text-xs sm:text-sm transition-all active:scale-95"
              >
                <span>Change or Upgrade Plan</span>
                <ArrowUpRight className="w-4 h-4 text-slate-500" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-200">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold text-slate-800">Secure Invoicing via Dodo Payments</p>
                <p className="text-xs text-slate-500">Download official tax invoices, receipts, and view payment history.</p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold text-slate-800">1-Click Cancel or Switch</p>
                <p className="text-xs text-slate-500">Zero lock-in. Cancel or switch tiers at any time without having to contact support.</p>
              </div>
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* SECTION 4: Available Plans Selector */}
        {/* ========================================================================= */}
        <div id="available-plans-section" className="space-y-8 pt-4">
          <div className="text-center max-w-2xl mx-auto space-y-2">
            <h2 className="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight">
              Compare & Switch Plans
            </h2>
            <p className="text-sm sm:text-base font-medium text-slate-500">
              Select the right plan for your career goals. Instantly activated with zero downtime.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 items-stretch">
            {PLANS.map((plan) => {
              const isCurrent = currentTier === plan.id;
              const isPro = plan.id === 'pro';
              const isUnlimited = plan.id === 'unlimited';

              return (
                <div
                  key={plan.id}
                  className={`relative rounded-[36px] p-8 sm:p-9 flex flex-col justify-between transition-all duration-300 ${
                    isCurrent
                      ? 'bg-white border-2 border-blue-600 shadow-2xl shadow-blue-500/10'
                      : isPro
                      ? 'bg-white border-2 border-slate-300 hover:border-blue-400 shadow-xl shadow-slate-200/50'
                      : 'bg-white border border-slate-200 hover:border-slate-300 shadow-lg shadow-slate-100'
                  }`}
                >
                  {/* Badge */}
                  {isCurrent && (
                    <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-4 py-1 rounded-full bg-blue-600 text-white text-[10px] font-black uppercase tracking-widest shadow-md">
                      Current Plan
                    </div>
                  )}

                  {!isCurrent && isPro && (
                    <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-4 py-1 rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-[10px] font-black uppercase tracking-widest shadow-md flex items-center gap-1">
                      <Flame className="w-3 h-3 fill-white" />
                      <span>Most Popular</span>
                    </div>
                  )}

                  {!isCurrent && isUnlimited && (
                    <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-4 py-1 rounded-full bg-gradient-to-r from-purple-600 to-pink-600 text-white text-[10px] font-black uppercase tracking-widest shadow-md flex items-center gap-1">
                      <Crown className="w-3 h-3 fill-white" />
                      <span>Maximum Velocity</span>
                    </div>
                  )}

                  <div>
                    {/* Header */}
                    <div className="mb-6">
                      <div className={`w-12 h-12 rounded-2xl flex items-center justify-center mb-4 ${
                        isUnlimited ? 'bg-purple-50 text-purple-600' : isPro ? 'bg-blue-50 text-blue-600' : 'bg-slate-100 text-slate-600'
                      }`}>
                        {isUnlimited ? <Crown className="w-6 h-6" /> : isPro ? <Zap className="w-6 h-6" /> : <Shield className="w-6 h-6" />}
                      </div>
                      <h3 className="text-2xl font-black text-slate-900">{plan.name}</h3>
                      <p className="text-xs sm:text-sm font-medium text-slate-500 mt-1 min-h-[40px] leading-relaxed">
                        {plan.description}
                      </p>
                    </div>

                    {/* Price */}
                    <div className="mb-6 pb-6 border-b border-slate-100 flex items-baseline gap-1">
                      <span className="text-4xl sm:text-5xl font-black text-slate-900">
                        ${plan.price}
                      </span>
                      <span className="text-slate-400 font-bold text-sm">
                        {plan.price === '0' ? "free forever" : "/month"}
                      </span>
                    </div>

                    {/* Key Limits Box */}
                    <div className="mb-6 p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-2 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-500 font-bold">Resumes:</span>
                        <span className="font-black text-slate-900">
                          {isUnlimited ? 'Unlimited' : isPro ? '5 Resumes' : '1 Resume'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500 font-bold">AI Auto-Applies:</span>
                        <span className={`font-black ${isPro || isUnlimited ? 'text-blue-600' : 'text-slate-500'}`}>
                          {isUnlimited
                            ? `${unlimitedDailyApplies} / day (~${(unlimitedDailyApplies * 30).toLocaleString()}/mo)`
                            : isPro
                            ? `${proDailyApplies} / day (~${(proDailyApplies * 30).toLocaleString()}/mo)`
                            : 'Paid plan required'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500 font-bold">Manual Applies:</span>
                        <span className={`font-black ${isPro || isUnlimited ? 'text-emerald-600' : 'text-slate-500'}`}>
                          {isUnlimited
                            ? 'Unlimited'
                            : isPro
                            ? `${proDailyManual} / day`
                            : 'Paid plan required'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500 font-bold">Interview Coach:</span>
                        <span className="font-black text-slate-900">
                          {isUnlimited ? 'Full + Voice Simulator' : isPro ? 'Full Access' : '1 Practice Session'}
                        </span>
                      </div>
                    </div>

                    {/* Features List */}
                    <div className="space-y-3 mb-8">
                      {plan.features.map((feature, idx) => (
                        <div key={idx} className="flex items-start gap-3">
                          <div className="w-5 h-5 rounded-full bg-emerald-50 border border-emerald-200/60 flex items-center justify-center shrink-0 mt-0.5">
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          </div>
                          <span className="text-xs sm:text-sm font-semibold text-slate-700 leading-snug">
                            {feature}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* CTA Button */}
                  <div>
                    {isCurrent ? (
                      <button
                        disabled
                        className="w-full py-4 rounded-2xl bg-slate-100 text-slate-400 font-black text-sm cursor-default"
                      >
                        Active Plan
                      </button>
                    ) : plan.priceId ? (
                      <button
                        disabled={isLoading}
                        onClick={() => handleDirectCheckout(plan.priceId!, plan.name)}
                        className={`w-full py-4 rounded-2xl font-black text-sm text-white shadow-xl transition-all active:scale-95 cursor-pointer disabled:opacity-50 ${
                          isUnlimited
                            ? 'bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 shadow-purple-600/20'
                            : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 shadow-blue-600/20'
                        }`}
                      >
                        {isLoading
                          ? "Processing..."
                          : currentTier !== "free"
                          ? `Switch to ${plan.name}`
                          : `Subscribe to ${plan.name}`}
                      </button>
                    ) : (
                      <button
                        disabled
                        className="w-full py-4 rounded-2xl bg-slate-100 text-slate-600 font-black text-sm"
                      >
                        Default Free
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Upgrade Modal */}
        <UpgradeModal
          isOpen={isUpgradeModalOpen}
          onClose={() => setIsUpgradeModalOpen(false)}
          targetTier={upgradeTargetTier}
        />
      </div>
    </DashboardLayout>
  );
}
