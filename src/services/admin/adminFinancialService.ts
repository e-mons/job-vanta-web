import { createAdminClient } from "@/utils/supabase/admin";
import { recordAdminAuditLog } from "@/services/admin/qaAuditService";
import {
  DEFAULT_SYSTEM_QUOTAS,
  PLAN_PRICING_MONTHLY_USD,
  getPlanMonthlyPrice,
  isPaidPlanTier,
  resolvePlanTier,
} from "@/config/planCatalog";
import { invalidateSystemQuotasCache } from "@/utils/systemGuard";
import {
  calculatePaidMrrSummary,
  filterSubscriptionsByQuery,
  getStartOfCurrentUtcMonthIso,
  sanitizePostgrestSearchTerm,
} from "@/utils/adminCommercialHelpers";
import {
  classifyTelemetryFeatureBucket,
  estimateGeminiCostUsd,
  type SystemQuotasUpdateInput,
} from "@/utils/aiTelemetryHelpers";
import type {
  ExecutiveFinancialOverview,
  AdminSubscriptionRecord,
  AdminUserRecord,
  AICostTelemetry,
  SystemQuotas,
  PromoCode,
} from "@shared/types";

export class AdminCommercialError extends Error {
  code: "PROMO_DUPLICATE" | "NOT_FOUND";

  constructor(code: "PROMO_DUPLICATE" | "NOT_FOUND", message: string) {
    super(message);
    this.name = "AdminCommercialError";
    this.code = code;
  }
}

export class AdminFinancialService {
  /**
   * Retrieves high-level financial & conversion pulse for the Super Admin
   */
  static async getExecutiveOverview(): Promise<ExecutiveFinancialOverview> {
    const adminClient = createAdminClient();

    // 1. Fetch all subscriptions ordered by most recent update
    const { data: subsData } = await adminClient
      .from("subscriptions")
      .select("*")
      .order("updated_at", { ascending: false });

    const allSubs = subsData || [];
    const { mrr, arr, activePaidCount, proCount, unlimitedCount } =
      calculatePaidMrrSummary(allSubs);

    // 2. Fetch profiles count
    const { count: totalProfilesCount } = await adminClient
      .from("profiles")
      .select("id", { count: "exact", head: true });

    const totalUsers = totalProfilesCount || allSubs.length || 0;
    const activeSubscribersCount = activePaidCount;
    const freeUsersCount = Math.max(0, totalUsers - activeSubscribersCount);
    const conversionRate =
      totalUsers > 0
        ? Number(((activeSubscribersCount / totalUsers) * 100).toFixed(1))
        : 0;

    // 3. Fetch current-month token logs across BOTH qa_generation_logs and ai_usage_logs
    const monthStartIso = getStartOfCurrentUtcMonthIso();
    const [{ data: qaLogs }, { data: aiLogs }] = await Promise.all([
      adminClient
        .from("qa_generation_logs")
        .select("prompt_tokens, completion_tokens, estimated_cost_usd, model_name, created_at")
        .gte("created_at", monthStartIso)
        .limit(5000),
      adminClient
        .from("ai_usage_logs")
        .select("prompt_tokens, completion_tokens, estimated_cost_usd, model_name, created_at")
        .gte("created_at", monthStartIso)
        .limit(5000),
    ]);

    let calculatedAiCost = 0;

    [...(qaLogs || []), ...(aiLogs || [])].forEach((log) => {
      const pTokens = log.prompt_tokens || 0;
      const cTokens = log.completion_tokens || 0;
      const rowCost = log.estimated_cost_usd
        ? Number(log.estimated_cost_usd)
        : estimateGeminiCostUsd(log.model_name, pTokens, cTokens);
      calculatedAiCost += rowCost;
    });

    const totalAiCostThisMonth = Number(calculatedAiCost.toFixed(4));
    const grossRevenueThisMonth = mrr;
    const grossRevenueToday = Number((mrr / 30).toFixed(2));
    const netProfitMargin =
      grossRevenueThisMonth > 0
        ? Number(
            (
              ((grossRevenueThisMonth - totalAiCostThisMonth) / grossRevenueThisMonth) *
              100
            ).toFixed(1)
          )
        : 0;

    // 4. Paywall Hitters: Free users who reached or exceeded the free trial quota
    const quotas = await AdminFinancialService.getSystemQuotas();
    const freeQuotaThreshold = Math.max(1, quotas.free_daily_ai_applies);

    const activePaidUserIds = new Set(
      allSubs
        .filter((s) => isPaidPlanTier(resolvePlanTier(s.plan_id, s.status)))
        .map((s) => s.user_id)
    );
    const today = new Date().toISOString().split("T")[0];
    const { data: usageData } = await adminClient
      .from("user_daily_usage")
      .select("user_id, ai_applies_count, resumes_created_count, updated_at")
      .eq("usage_date", today)
      .gte("ai_applies_count", freeQuotaThreshold)
      .limit(20);

    // Only surface actual free-tier candidates who hit the quota
    const truePaywallHitters = (usageData || []).filter(
      (u) => !activePaidUserIds.has(u.user_id)
    );

    const paywallUserIds = truePaywallHitters.map((u) => u.user_id);
    let userEmailMap = new Map<string, string>();
    if (paywallUserIds.length > 0) {
      const { data: profiles } = await adminClient
        .from("profiles")
        .select("id, full_name, email")
        .in("id", paywallUserIds);

      (profiles || []).forEach((p) => {
        userEmailMap.set(p.id, p.email || p.full_name || "Candidate");
      });
    }

    const paywallHitters = truePaywallHitters.slice(0, 10).map((u) => ({
      userId: u.user_id,
      email: userEmailMap.get(u.user_id) || `User (${u.user_id.slice(0, 6)}...)`,
      appliesCount: u.ai_applies_count,
      resumesCount: u.resumes_created_count || 1,
      lastActive: u.updated_at,
    }));

    // 5. Recent transactions from real customer subscription records
    const recentSubUserIds = allSubs.slice(0, 8).map((s) => s.user_id);
    let subProfileMap = new Map<string, { email?: string; full_name?: string }>();
    if (recentSubUserIds.length > 0) {
      const { data: subProfiles } = await adminClient
        .from("profiles")
        .select("id, full_name, email")
        .in("id", recentSubUserIds);

      (subProfiles || []).forEach((p) => {
        subProfileMap.set(p.id, { email: p.email, full_name: p.full_name });
      });
    }

    const recentTransactions = allSubs.slice(0, 8).map((s) => {
      const profile = subProfileMap.get(s.user_id);
      const lastPayment = s.last_payment_details as any;
      const customerEmail = lastPayment?.customer?.email || profile?.email || s.dodo_customer_id || `Customer (${s.user_id.slice(0, 6)}...)`;
      const tier = resolvePlanTier(s.plan_id);

      return {
        id: s.id,
        userEmail: customerEmail,
        plan: tier.toUpperCase(),
        amount: getPlanMonthlyPrice(tier),
        status: s.status,
        date: s.created_at,
      };
    });

    return {
      mrr,
      arr,
      grossRevenueThisMonth,
      grossRevenueToday,
      activeSubscribersCount,
      proCount,
      unlimitedCount,
      freeUsersCount,
      conversionRate,
      totalAiCostThisMonth,
      netProfitMargin,
      recentTransactions,
      paywallHitters,
    };
  }

  /**
   * Lists all subscriber accounts with details
   */
  static async listSubscriptions(filters: {
    status?: string;
    search?: string;
  }): Promise<AdminSubscriptionRecord[]> {
    const adminClient = createAdminClient();

    let query = adminClient
      .from("subscriptions")
      .select("*")
      .order("created_at", { ascending: false });

    if (filters.status && filters.status !== "all") {
      query = query.eq("status", filters.status);
    }

    const { data: subs, error } = await query;
    if (error) {
      throw new Error(`Failed to list subscriptions: ${error.message}`);
    }

    const userIds = (subs || []).map((s) => s.user_id);
    let profileMap = new Map<string, { email?: string; full_name?: string }>();

    if (userIds.length > 0) {
      const { data: profiles } = await adminClient
        .from("profiles")
        .select("id, full_name, email")
        .in("id", userIds);

      (profiles || []).forEach((p) => {
        profileMap.set(p.id, { email: p.email, full_name: p.full_name });
      });
    }

    const records: AdminSubscriptionRecord[] = (subs || []).map((s) => {
      const profile = profileMap.get(s.user_id);
      const tier = resolvePlanTier(s.plan_id);
      return {
        id: s.id,
        userId: s.user_id,
        userEmail: profile?.email || profile?.full_name || s.dodo_customer_id || s.user_id,
        userName: profile?.full_name || "JobVanta Candidate",
        planId: tier,
        status: s.status,
        amountMonthly: getPlanMonthlyPrice(tier),
        currentPeriodEnd: s.current_period_end,
        dodoSubscriptionId: s.dodo_subscription_id,
        dodoPaymentId: s.dodo_payment_id,
        createdAt: s.created_at,
        updatedAt: s.updated_at,
      };
    });

    return filterSubscriptionsByQuery(records, filters.search);
  }

  /**
   * Super Admin manual override: gift Pro, change plan, or activate subscription
   */
  static async overrideUserSubscription(params: {
    userId: string;
    planId: "free" | "pro" | "unlimited";
    status: "active" | "canceled" | "past_due";
    durationDays?: number;
    reason?: string;
    adminUserId: string;
    adminEmail?: string;
  }): Promise<void> {
    const adminClient = createAdminClient();

    const periodEnd = new Date(
      Date.now() + (params.durationDays || 30) * 24 * 60 * 60 * 1000
    ).toISOString();

    // Upsert subscription
    const { error } = await adminClient
      .from("subscriptions")
      .upsert({
        user_id: params.userId,
        plan_id: params.planId,
        status: params.status,
        current_period_end: periodEnd,
        cancel_at_period_end: false,
        payment_provider: params.planId === "free" ? "none" : "admin_grant",
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });

    if (error) {
      throw new Error(`Failed to override subscription: ${error.message}`);
    }

    // Record immutable audit log with valid `admin_id` + `admin_email` columns
    await recordAdminAuditLog({
      adminId: params.adminUserId,
      adminEmail: params.adminEmail || "admin@jobvanta.ai",
      action: "override_subscription",
      targetType: "user",
      targetId: params.userId,
      reason: params.reason || "Manual super admin override",
      details: {
        planId: params.planId,
        status: params.status,
        durationDays: params.durationDays || 30,
      },
    });
  }

  /**
   * Resets a user's AI apply counters (both `user_daily_usage` and `subscriptions`)
   * so both daily paid limits and Starter lifetime trial limits reset immediately.
   */
  static async resetUserDailyUsage(
    userId: string,
    adminUserId: string,
    adminEmail?: string
  ): Promise<void> {
    const adminClient = createAdminClient();
    const today = new Date().toISOString().split("T")[0];
    const nowIso = new Date().toISOString();

    // Check tier so counters reset cleanly across AI and manual applications
    const { data: subRow } = await adminClient
      .from("subscriptions")
      .select("plan_id, status, current_period_end")
      .eq("user_id", userId)
      .maybeSingle();

    const tier = resolvePlanTier(subRow?.plan_id, subRow?.status, subRow?.current_period_end);

    if (tier === "free") {
      await adminClient
        .from("user_daily_usage")
        .update({
          ai_applies_count: 0,
          manual_applies_count: 0,
          resumes_created_count: 0,
          updated_at: nowIso,
        })
        .eq("user_id", userId);
    }

    await adminClient
      .from("user_daily_usage")
      .upsert({
        user_id: userId,
        usage_date: today,
        ai_applies_count: 0,
        manual_applies_count: 0,
        resumes_created_count: 0,
        updated_at: nowIso,
      }, { onConflict: "user_id,usage_date" });

    await adminClient
      .from("subscriptions")
      .update({
        daily_ai_applies_count: 0,
        daily_manual_applies_count: 0,
        daily_usage_date: today,
        updated_at: nowIso,
      })
      .eq("user_id", userId);

    await recordAdminAuditLog({
      adminId: adminUserId,
      adminEmail: adminEmail || "admin@jobvanta.ai",
      action: "reset_daily_usage",
      targetType: "user",
      targetId: userId,
      reason: "Manual quota refresh",
      details: { date: today, tier },
    });
  }

  /**
   * Lists candidate users with aggregated intelligence
   */
  static async listCandidateUsersWithCount(params: {
    search?: string;
    limit?: number;
  }): Promise<{ users: AdminUserRecord[]; totalCount: number }> {
    const adminClient = createAdminClient();
    const safeLimit = Math.min(200, Math.max(1, Math.floor(params.limit || 50)));
    const safeSearch = sanitizePostgrestSearchTerm(params.search);

    let query = adminClient
      .from("profiles")
      .select("id, full_name, email, created_at, updated_at", { count: "exact" })
      .order("created_at", { ascending: false })
      .limit(safeLimit);

    if (safeSearch) {
      query = query.or(`full_name.ilike.%${safeSearch}%,email.ilike.%${safeSearch}%`);
    }

    const { data: profiles, count, error } = await query;
    if (error) {
      throw new Error(`Failed to list candidate users: ${error.message}`);
    }

    const userIds = (profiles || []).map((p) => p.id);
    if (userIds.length === 0) return { users: [], totalCount: count || 0 };

    // Fetch related counts in parallel
    const today = new Date().toISOString().split("T")[0];
    const [subsRes, resumesRes, appsRes, usageRes, ticketsRes] = await Promise.all([
      adminClient.from("subscriptions").select("user_id, plan_id, status").in("user_id", userIds),
      adminClient.from("resumes").select("user_id, content").in("user_id", userIds),
      adminClient.from("job_applications").select("user_id").in("user_id", userIds),
      adminClient.from("user_daily_usage").select("user_id, ai_applies_count").eq("usage_date", today).in("user_id", userIds),
      adminClient.from("support_tickets").select("user_id").in("user_id", userIds),
    ]);

    const subMap = new Map<string, { plan: string; status: string }>();
    (subsRes.data || []).forEach((s) => subMap.set(s.user_id, { plan: s.plan_id, status: s.status }));

    const resumeCountMap = new Map<string, { count: number; totalAts: number; atsScoredCount: number }>();
    (resumesRes.data || []).forEach((r) => {
      const prev = resumeCountMap.get(r.user_id) || { count: 0, totalAts: 0, atsScoredCount: 0 };
      const content = r.content as Record<string, any> | null;
      const rawAts = content?.atsScore ?? content?.ats_score ?? content?.healthScore;
      const numericAts = typeof rawAts === "number" && Number.isFinite(rawAts) ? rawAts : null;
      resumeCountMap.set(r.user_id, {
        count: prev.count + 1,
        totalAts: prev.totalAts + (numericAts ?? 0),
        atsScoredCount: prev.atsScoredCount + (numericAts !== null ? 1 : 0),
      });
    });

    const appCountMap = new Map<string, number>();
    (appsRes.data || []).forEach((a) => {
      appCountMap.set(a.user_id, (appCountMap.get(a.user_id) || 0) + 1);
    });

    const usageMap = new Map<string, number>();
    (usageRes.data || []).forEach((u) => {
      usageMap.set(u.user_id, u.ai_applies_count || 0);
    });

    const ticketCountMap = new Map<string, number>();
    (ticketsRes.data || []).forEach((t) => {
      ticketCountMap.set(t.user_id, (ticketCountMap.get(t.user_id) || 0) + 1);
    });

    const users = (profiles || []).map((p) => {
      const sub = subMap.get(p.id);
      const tier = resolvePlanTier(sub?.plan, sub?.status);
      const isSub = isPaidPlanTier(tier);
      const resumeStat = resumeCountMap.get(p.id) || { count: 0, totalAts: 0, atsScoredCount: 0 };
      const avgAts = resumeStat.atsScoredCount > 0 ? Math.round(resumeStat.totalAts / resumeStat.atsScoredCount) : 0;

      return {
        id: p.id,
        email: p.email || "No email on file",
        fullName: p.full_name || "JobVanta User",
        createdAt: p.created_at || p.updated_at || new Date().toISOString(),
        plan: tier.toUpperCase(),
        isSubscriber: isSub,
        resumesCount: resumeStat.count,
        avgAtsScore: avgAts,
        applicationsCount: appCountMap.get(p.id) || 0,
        todayAppliesCount: usageMap.get(p.id) || 0,
        supportTicketsCount: ticketCountMap.get(p.id) || 0,
      };
    });

    return { users, totalCount: count ?? users.length };
  }

  static async listCandidateUsers(params: {
    search?: string;
    limit?: number;
  }): Promise<AdminUserRecord[]> {
    const res = await AdminFinancialService.listCandidateUsersWithCount(params);
    return res.users;
  }

  /**
   * Retrieves current-month AI Token & Cost Telemetry across BOTH `qa_generation_logs`
   * and `ai_usage_logs` (Resume, Cover Letter, Coach, Compatibility, Support Chat, Auto-Apply).
   */
  static async getAICostTelemetry(): Promise<AICostTelemetry> {
    const adminClient = createAdminClient();
    const monthStartIso = getStartOfCurrentUtcMonthIso();

    const [{ data: qaLogs }, { data: aiLogs }] = await Promise.all([
      adminClient
        .from("qa_generation_logs")
        .select(
          "prompt_tokens, completion_tokens, feature, estimated_cost_usd, model_name, user_id, created_at"
        )
        .gte("created_at", monthStartIso)
        .limit(5000),
      adminClient
        .from("ai_usage_logs")
        .select(
          "prompt_tokens, completion_tokens, feature, estimated_cost_usd, model_name, user_id, created_at"
        )
        .gte("created_at", monthStartIso)
        .limit(5000),
    ]);

    let totalInput = 0;
    let totalOutput = 0;
    let totalRealCost = 0;
    const userUsageMap = new Map<string, number>();

    const buckets = {
      resumeOptimization: 0,
      coverLetters: 0,
      interviewQa: 0,
      voicePractice: 0,
    };

    [...(qaLogs || []), ...(aiLogs || [])].forEach((l) => {
      const pTokens = l.prompt_tokens || 0;
      const cTokens = l.completion_tokens || 0;
      totalInput += pTokens;
      totalOutput += cTokens;

      const rowCost = l.estimated_cost_usd
        ? Number(l.estimated_cost_usd)
        : estimateGeminiCostUsd(l.model_name, pTokens, cTokens);

      totalRealCost += rowCost;

      const bucket = classifyTelemetryFeatureBucket(l.feature);
      buckets[bucket] += rowCost;

      if (l.user_id) {
        userUsageMap.set(l.user_id, (userUsageMap.get(l.user_id) || 0) + rowCost);
      }
    });

    const negativeMarginUsers: AICostTelemetry["negativeMarginUsers"] = [];
    if (userUsageMap.size > 0) {
      const userIds = Array.from(userUsageMap.keys());
      const [{ data: userSubs }, { data: userProfiles }] = await Promise.all([
        adminClient.from("subscriptions").select("user_id, plan_id, status").in("user_id", userIds),
        adminClient.from("profiles").select("id, full_name, email").in("id", userIds),
      ]);

      const subMap = new Map((userSubs || []).map((s) => [s.user_id, s]));
      const profMap = new Map((userProfiles || []).map((p) => [p.id, p]));

      userIds.forEach((uid) => {
        const cost = userUsageMap.get(uid) || 0;
        const sub = subMap.get(uid);
        const tier = resolvePlanTier(sub?.plan_id, sub?.status);
        const monthlyFee = getPlanMonthlyPrice(tier);
        const margin = monthlyFee - cost;

        // If monthly AI spend exceeds subscription fee, flag negative margin
        if (cost > 0 && margin < 0) {
          const prof = profMap.get(uid);
          negativeMarginUsers.push({
            userId: uid,
            email: prof?.email || prof?.full_name || `User (${uid.slice(0, 6)}...)`,
            plan: tier.toUpperCase(),
            monthlyFee,
            estimatedAiCost: Number(cost.toFixed(4)),
            margin: Number(margin.toFixed(4)),
          });
        }
      });

      negativeMarginUsers.sort((a, b) => a.margin - b.margin);
    }

    return {
      totalEstimatedCost: Number(totalRealCost.toFixed(4)),
      totalTokensConsumed: totalInput + totalOutput,
      byFeature: {
        resumeOptimization: Number(buckets.resumeOptimization.toFixed(4)),
        coverLetters: Number(buckets.coverLetters.toFixed(4)),
        interviewQa: Number(buckets.interviewQa.toFixed(4)),
        voicePractice: Number(buckets.voicePractice.toFixed(4)),
      },
      negativeMarginUsers,
    };
  }

  /**
   * System Quotas
   */
  static async getSystemQuotas(): Promise<SystemQuotas> {
    const adminClient = createAdminClient();
    const { data, error } = await adminClient
      .from("system_quotas")
      .select("*")
      .eq("id", "global")
      .single();

    if (error || !data) {
      return {
        id: DEFAULT_SYSTEM_QUOTAS.id,
        free_daily_ai_applies: DEFAULT_SYSTEM_QUOTAS.free_daily_ai_applies,
        pro_daily_ai_applies: DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies,
        unlimited_daily_ai_applies: DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies,
        free_daily_manual_applies: DEFAULT_SYSTEM_QUOTAS.free_daily_manual_applies,
        pro_daily_manual_applies: DEFAULT_SYSTEM_QUOTAS.pro_daily_manual_applies,
        unlimited_daily_manual_applies: DEFAULT_SYSTEM_QUOTAS.unlimited_daily_manual_applies,
        free_max_resumes: DEFAULT_SYSTEM_QUOTAS.free_max_resumes,
        pro_max_resumes: DEFAULT_SYSTEM_QUOTAS.pro_max_resumes,
        ai_kill_switch: DEFAULT_SYSTEM_QUOTAS.ai_kill_switch,
        updated_at: new Date().toISOString(),
      };
    }

    return data as SystemQuotas;
  }

  static async updateSystemQuotas(
    quotas: SystemQuotasUpdateInput,
    adminContext?: { adminUserId: string; adminEmail?: string }
  ): Promise<SystemQuotas> {
    const adminClient = createAdminClient();
    const previous = await AdminFinancialService.getSystemQuotas();

    const safePayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (quotas.free_daily_ai_applies !== undefined) {
      safePayload.free_daily_ai_applies = quotas.free_daily_ai_applies;
    }
    if (quotas.pro_daily_ai_applies !== undefined) {
      safePayload.pro_daily_ai_applies = quotas.pro_daily_ai_applies;
    }
    if (quotas.unlimited_daily_ai_applies !== undefined) {
      safePayload.unlimited_daily_ai_applies = quotas.unlimited_daily_ai_applies;
    }
    if (quotas.free_daily_manual_applies !== undefined) {
      safePayload.free_daily_manual_applies = quotas.free_daily_manual_applies;
    }
    if (quotas.pro_daily_manual_applies !== undefined) {
      safePayload.pro_daily_manual_applies = quotas.pro_daily_manual_applies;
    }
    if (quotas.unlimited_daily_manual_applies !== undefined) {
      safePayload.unlimited_daily_manual_applies = quotas.unlimited_daily_manual_applies;
    }
    if (quotas.free_max_resumes !== undefined) {
      safePayload.free_max_resumes = quotas.free_max_resumes;
    }
    if (quotas.pro_max_resumes !== undefined) {
      safePayload.pro_max_resumes = quotas.pro_max_resumes;
    }
    if (quotas.ai_kill_switch !== undefined) {
      safePayload.ai_kill_switch = quotas.ai_kill_switch;
    }

    const { data, error } = await adminClient
      .from("system_quotas")
      .update(safePayload)
      .eq("id", "global")
      .select("*")
      .single();

    if (error) {
      throw new Error(`Failed to update system quotas: ${error.message}`);
    }

    // Immediately bust in-memory guard cache so kill-switch/quota edits apply right away
    invalidateSystemQuotasCache();

    if (adminContext) {
      const killSwitchChanged =
        quotas.ai_kill_switch !== undefined &&
        quotas.ai_kill_switch !== previous.ai_kill_switch;

      await recordAdminAuditLog({
        adminId: adminContext.adminUserId,
        adminEmail: adminContext.adminEmail || "admin@jobvanta.ai",
        action: killSwitchChanged ? "system.ai_kill_switch_toggled" : "system.quotas_updated",
        targetType: "system_quotas",
        targetId: "global",
        details: {
          previous: {
            free_daily_ai_applies: previous.free_daily_ai_applies,
            pro_daily_ai_applies: previous.pro_daily_ai_applies,
            unlimited_daily_ai_applies: previous.unlimited_daily_ai_applies,
            free_daily_manual_applies: previous.free_daily_manual_applies,
            pro_daily_manual_applies: previous.pro_daily_manual_applies,
            unlimited_daily_manual_applies: previous.unlimited_daily_manual_applies,
            free_max_resumes: previous.free_max_resumes,
            pro_max_resumes: previous.pro_max_resumes,
            ai_kill_switch: previous.ai_kill_switch,
          },
          updated: quotas,
        },
      });
    }

    return data as SystemQuotas;
  }

  /**
   * Promo Codes
   */
  static async listPromoCodes(): Promise<PromoCode[]> {
    const adminClient = createAdminClient();
    const { data, error } = await adminClient
      .from("promo_codes")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      throw new Error(`Failed to list promo codes: ${error.message}`);
    }

    return (data || []) as PromoCode[];
  }

  static async createPromoCode(data: {
    code: string;
    discountType: "percentage" | "fixed_amount";
    discountValue: number;
    planId?: string;
    maxRedemptions?: number | null;
    expiresAt?: string | null;
    adminUserId: string;
    adminEmail?: string;
  }): Promise<PromoCode> {
    const adminClient = createAdminClient();
    const cleanCode = data.code.trim().toUpperCase();

    const { data: created, error } = await adminClient
      .from("promo_codes")
      .insert({
        code: cleanCode,
        discount_type: data.discountType,
        discount_value: data.discountValue,
        plan_id: data.planId || "all",
        max_redemptions: data.maxRedemptions || null,
        expires_at: data.expiresAt || null,
        created_by: data.adminUserId,
      })
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505" || error.message?.toLowerCase().includes("duplicate")) {
        throw new AdminCommercialError(
          "PROMO_DUPLICATE",
          `Promo code '${cleanCode}' already exists.`
        );
      }
      throw new Error(`Failed to create promo code: ${error.message}`);
    }

    await recordAdminAuditLog({
      adminId: data.adminUserId,
      adminEmail: data.adminEmail || "admin@jobvanta.ai",
      action: "promo.created",
      targetType: "promo_code",
      targetId: created.id,
      details: {
        code: cleanCode,
        discountType: data.discountType,
        discountValue: data.discountValue,
        planId: data.planId || "all",
        maxRedemptions: data.maxRedemptions || null,
        expiresAt: data.expiresAt || null,
      },
    });

    return created as PromoCode;
  }

  static async togglePromoCode(
    id: string,
    isActive: boolean,
    adminContext?: { adminUserId: string; adminEmail?: string }
  ): Promise<void> {
    const adminClient = createAdminClient();
    const { data, error } = await adminClient
      .from("promo_codes")
      .update({ is_active: isActive, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("id, code")
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to toggle promo code: ${error.message}`);
    }
    if (!data) {
      throw new AdminCommercialError("NOT_FOUND", "Promo code not found.");
    }

    if (adminContext) {
      await recordAdminAuditLog({
        adminId: adminContext.adminUserId,
        adminEmail: adminContext.adminEmail || "admin@jobvanta.ai",
        action: isActive ? "promo.activated" : "promo.deactivated",
        targetType: "promo_code",
        targetId: data.id,
        details: { code: data.code, isActive },
      });
    }
  }
}
