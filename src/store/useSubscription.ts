import { create } from 'zustand';
import { createClient } from '@/utils/supabase/client';
import { resolvePlanTier } from '@/config/planCatalog';

export type SubscriptionStatus =
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'unpaid'
  | 'incomplete'
  | 'incomplete_expired'
  | 'none';

export interface UserDailyUsage {
  planTier: 'free' | 'pro' | 'unlimited';
  planName: string;
  canApply?: boolean;
  subscription: {
    status: string;
    planId: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd?: boolean;
    paymentProvider?: string | null;
    dodoCustomerId: string | null;
    dodoSubscriptionId?: string | null;
  };
  limits: {
    resumes: number | 'unlimited';
    dailyAIApplies: number | 'unlimited';
    dailyManualApplies?: number | 'unlimited';
    prepareMe: boolean;
    freeInterviewSessions?: number | 'unlimited';
  };
  usage: {
    resumesCreated: number;
    resumesRemaining: number | 'unlimited';
    aiAppliesUsedToday: number;
    aiAppliesRemainingToday: number | 'unlimited';
    manualAppliesUsedToday?: number;
    manualAppliesRemainingToday?: number | 'unlimited';
    aiAppliesLifetimeUsed?: number;
    freeInterviewSessionsUsed?: number;
    freeInterviewSessionsRemaining?: number | 'unlimited';
    isUnlimited: boolean;
  };
  quotas?: {
    aiKillSwitch: boolean;
    freeDailyApplies: number;
    proDailyApplies: number;
    unlimitedDailyApplies?: number;
    freeDailyManualApplies?: number;
    proDailyManualApplies?: number;
    unlimitedDailyManualApplies?: number;
    freeMaxResumes: number;
    proMaxResumes: number;
    freeAppliesResetMode?: 'lifetime_trial' | 'daily';
  };
}

export interface PromoValidationResponse {
  valid: boolean;
  code?: string;
  discountLabel?: string;
  originalPriceUsd?: number;
  discountedPriceUsd?: number;
  message?: string;
  error?: string;
}

export interface ChangePlanResponse {
  success: boolean;
  planId?: string;
  planName?: string;
  status?: string;
  cancelAtPeriodEnd?: boolean;
  currentPeriodEnd?: string | null;
  message?: string;
  error?: string;
  code?: string;
}

interface SubscriptionState {
  status: SubscriptionStatus;
  planId: string | null;
  isLoading: boolean;
  error: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  paymentProvider: string | null;
  dodoSubscriptionId: string | null;
  usage: UserDailyUsage | null;
  fetchSubscription: () => Promise<void>;
  fetchUsage: () => Promise<UserDailyUsage | null>;
  isPremium: () => boolean;
  getPlanTier: () => 'free' | 'pro' | 'unlimited';
  validatePromoCode: (code: string, productId: string) => Promise<PromoValidationResponse>;
  createCheckoutSession: (
    productId: string,
    redirectPath?: string,
    discountCode?: string
  ) => Promise<void>;
  changePlan: (productId: string, discountCode?: string) => Promise<ChangePlanResponse>;
  openCustomerPortal: (returnUrl?: string) => Promise<string | null>;
  verifyAndSync: (paymentId?: string, subscriptionId?: string) => Promise<string>;
  reset: () => void;
}

export const useSubscriptionStore = create<SubscriptionState>((set, get) => ({
  status: 'none',
  planId: null,
  isLoading: false,
  error: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  paymentProvider: null,
  dodoSubscriptionId: null,
  usage: null,

  fetchSubscription: async () => {
    set({ isLoading: true, error: null });
    const supabase = createClient();

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        set({
          status: 'none',
          planId: null,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          paymentProvider: null,
          dodoSubscriptionId: null,
          usage: null,
          isLoading: false,
        });
        return;
      }

      const { data, error } = await supabase
        .from('subscriptions')
        .select(
          'status, plan_id, current_period_end, cancel_at_period_end, payment_provider, dodo_subscription_id'
        )
        .eq('user_id', user.id)
        .maybeSingle();

      if (error) throw error;

      if (data) {
        set({
          status: (data.status || 'none') as SubscriptionStatus,
          planId: data.plan_id,
          currentPeriodEnd: data.current_period_end,
          cancelAtPeriodEnd: Boolean(data.cancel_at_period_end),
          paymentProvider: data.payment_provider || null,
          dodoSubscriptionId: data.dodo_subscription_id || null,
          isLoading: false,
        });
      } else {
        set({
          status: 'none',
          planId: null,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          paymentProvider: null,
          dodoSubscriptionId: null,
          isLoading: false,
        });
      }

      await get().fetchUsage();
    } catch (err: any) {
      set({ error: err.message, isLoading: false });
    }
  },

  fetchUsage: async () => {
    try {
      const res = await fetch('/api/user/usage');
      if (!res.ok) return null;
      const usageData: UserDailyUsage = await res.json();
      set({ usage: usageData });
      return usageData;
    } catch (err) {
      console.warn('[useSubscriptionStore] Failed to fetch usage:', err);
      return null;
    }
  },

  isPremium: () => {
    const tier = get().getPlanTier();
    return tier === 'pro' || tier === 'unlimited';
  },

  getPlanTier: () => {
    const { status, planId, currentPeriodEnd, usage } = get();
    if (usage?.planTier) return usage.planTier;
    return resolvePlanTier(planId, status, currentPeriodEnd);
  },

  validatePromoCode: async (code: string, productId: string) => {
    try {
      const res = await fetch('/api/dodopayments/promo/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim(), productId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { valid: false, error: data?.error || 'Could not verify promo code.' };
      }
      return data as PromoValidationResponse;
    } catch {
      return { valid: false, error: 'Could not verify promo code.' };
    }
  },

  /**
   * Explicitly syncs recent Dodo Payments records (called after checkout return or manual Restore button).
   */
  verifyAndSync: async (paymentId?: string, subscriptionId?: string) => {
    try {
      const res = await fetch('/api/dodopayments/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(paymentId ? { paymentId } : {}),
          ...(subscriptionId ? { subscriptionId } : {}),
        }),
      });
      const result = await res.json().catch(() => ({}));

      if (result.status === 'synced' || result.status === 'already_active') {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user) {
          const { data } = await supabase
            .from('subscriptions')
            .select(
              'status, plan_id, current_period_end, cancel_at_period_end, payment_provider, dodo_subscription_id'
            )
            .eq('user_id', user.id)
            .maybeSingle();

          if (data) {
            set({
              status: (data.status || 'none') as SubscriptionStatus,
              planId: data.plan_id,
              currentPeriodEnd: data.current_period_end,
              cancelAtPeriodEnd: Boolean(data.cancel_at_period_end),
              paymentProvider: data.payment_provider || null,
              dodoSubscriptionId: data.dodo_subscription_id || null,
              isLoading: false,
            });
          }
        }
        await get().fetchUsage();
        return result.status;
      }

      set({ isLoading: false });
      return result.status || 'no_payment_found';
    } catch {
      set({ isLoading: false });
      return 'error';
    }
  },

  changePlan: async (productId: string, discountCode?: string) => {
    set({ isLoading: true, error: null });
    try {
      const response = await fetch('/api/dodopayments/change-plan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          productId,
          ...(discountCode && discountCode.trim() ? { discountCode: discountCode.trim() } : {}),
        }),
      });

      const data: ChangePlanResponse = await response.json().catch(() => ({ success: false }));
      if (!response.ok || !data.success) {
        const msg = data.error || 'Failed to switch subscription plan.';
        set({ error: msg, isLoading: false });
        throw new Error(msg);
      }

      await get().fetchSubscription();
      await get().fetchUsage();
      set({ isLoading: false });
      return data;
    } catch (err: any) {
      set({ error: err.message, isLoading: false });
      throw err;
    }
  },

  createCheckoutSession: async (productId: string, redirectPath?: string, discountCode?: string) => {
    set({ isLoading: true, error: null });

    try {
      const currentPath =
        typeof window !== 'undefined'
          ? window.location.pathname + window.location.search + window.location.hash
          : '/dashboard/billing';
      const targetPath = redirectPath || currentPath || '/dashboard/billing';

      const response = await fetch('/api/dodopayments/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          productId,
          redirectPath: targetPath,
          ...(discountCode && discountCode.trim() ? { discountCode: discountCode.trim() } : {}),
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        if (response.status === 409 && data.code === 'USE_CHANGE_PLAN') {
          // Seamlessly perform prorated in-place plan change so user is never double-billed
          await get().changePlan(productId, discountCode);
          return;
        }
        throw new Error(data.error || 'Failed to create checkout session');
      }

      if (data.url) {
        window.location.href = data.url;
      } else {
        set({ isLoading: false });
      }
    } catch (err: any) {
      set({ error: err.message, isLoading: false });
      throw err;
    }
  },

  openCustomerPortal: async (returnUrl?: string) => {
    set({ isLoading: true });
    try {
      const response = await fetch('/api/dodopayments/portal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(returnUrl ? { returnUrl } : {}),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Failed to open customer portal');
      }

      if (data.url) {
        window.location.href = data.url;
        return data.url;
      }
      return null;
    } catch (err: any) {
      set({ error: err.message, isLoading: false });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  reset: () =>
    set({
      status: 'none',
      planId: null,
      isLoading: false,
      error: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      paymentProvider: null,
      dodoSubscriptionId: null,
      usage: null,
    }),
}));
