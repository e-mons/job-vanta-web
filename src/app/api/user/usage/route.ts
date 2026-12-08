import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import {
  DEFAULT_SYSTEM_QUOTAS,
  getPlanDisplayName,
  resolvePlanTier,
} from "@/config/planCatalog";
import { computeTodayUsageCounts } from "@/services/automation/applyHelpers";
import { getCachedSystemQuotas } from "@/utils/systemGuard";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";

export const dynamic = "force-dynamic";

const usageLimiter = createUserRateLimiter(60, 60_000);

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const limit = usageLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many usage requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const today = new Date().toISOString().split("T")[0];

    const [
      { data: subData },
      { count: resumesCount, error: resumeCountError },
      { count: qaWorkspacesCount },
      { data: usageRows },
      quotas,
    ] = await Promise.all([
      supabase
        .from("subscriptions")
        .select(
          "status, plan_id, current_period_end, cancel_at_period_end, payment_provider, dodo_customer_id, dodo_subscription_id, daily_ai_applies_count, daily_manual_applies_count, daily_usage_date"
        )
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase
        .from("resumes")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id),
      supabase
        .from("application_qa_workspaces")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id),
      supabase
        .from("user_daily_usage")
        .select("usage_date, ai_applies_count, manual_applies_count")
        .eq("user_id", user.id)
        .eq("usage_date", today),
      getCachedSystemQuotas(),
    ]);

    if (resumeCountError) {
      console.warn("[Usage API] Error counting resumes:", resumeCountError.message);
    }

    const currentResumes = resumesCount || 0;
    const status = subData?.status || "none";
    const planId = subData?.plan_id || null;
    const currentPeriodEnd = subData?.current_period_end || null;
    const cancelAtPeriodEnd = Boolean(subData?.cancel_at_period_end);
    const paymentProvider = subData?.payment_provider || "none";
    const planTier = resolvePlanTier(planId, status, currentPeriodEnd);

    const { aiAppliesUsedToday, manualAppliesUsedToday } = computeTodayUsageCounts(
      subData,
      usageRows,
      today
    );

    const freeDailyApplies = quotas.free_daily_ai_applies;
    const proDailyApplies = quotas.pro_daily_ai_applies;
    const unlimitedDailyApplies = quotas.unlimited_daily_ai_applies;
    const freeDailyManualApplies = quotas.free_daily_manual_applies;
    const proDailyManualApplies = quotas.pro_daily_manual_applies;
    const unlimitedDailyManualApplies = quotas.unlimited_daily_manual_applies;
    const freeMaxResumes = quotas.free_max_resumes;
    const proMaxResumes = quotas.pro_max_resumes;
    const aiKillSwitch = quotas.ai_kill_switch;

    const freeQAUsed = qaWorkspacesCount || 0;
    const freeQAMax = DEFAULT_SYSTEM_QUOTAS.free_trial_qa_sessions;
    const freeQARemaining = Math.max(0, freeQAMax - freeQAUsed);

    const subscriptionPayload = {
      status: planTier === "free" && status === "none" ? "free" : status,
      planId,
      currentPeriodEnd,
      cancelAtPeriodEnd,
      paymentProvider,
      dodoCustomerId: subData?.dodo_customer_id || null,
      dodoSubscriptionId: subData?.dodo_subscription_id || null,
    };

    const quotasPayload = {
      aiKillSwitch,
      freeDailyApplies,
      proDailyApplies,
      unlimitedDailyApplies,
      freeDailyManualApplies,
      proDailyManualApplies,
      unlimitedDailyManualApplies,
      freeMaxResumes,
      proMaxResumes,
    };

    if (planTier === "unlimited") {
      return NextResponse.json({
        planTier: "unlimited",
        planName: getPlanDisplayName("unlimited"),
        canApply: true,
        subscription: subscriptionPayload,
        limits: {
          resumes: "unlimited",
          dailyAIApplies: unlimitedDailyApplies,
          dailyManualApplies: unlimitedDailyManualApplies,
          prepareMe: true,
          freeInterviewSessions: "unlimited",
        },
        usage: {
          resumesCreated: currentResumes,
          resumesRemaining: "unlimited",
          aiAppliesUsedToday,
          aiAppliesRemainingToday: Math.max(0, unlimitedDailyApplies - aiAppliesUsedToday),
          manualAppliesUsedToday,
          manualAppliesRemainingToday: Math.max(
            0,
            unlimitedDailyManualApplies - manualAppliesUsedToday
          ),
          freeInterviewSessionsUsed: freeQAUsed,
          freeInterviewSessionsRemaining: "unlimited",
          isUnlimited: true,
        },
        quotas: quotasPayload,
      });
    }

    if (planTier === "pro") {
      return NextResponse.json({
        planTier: "pro",
        planName: getPlanDisplayName("pro"),
        canApply: true,
        subscription: subscriptionPayload,
        limits: {
          resumes: proMaxResumes,
          dailyAIApplies: proDailyApplies,
          dailyManualApplies: proDailyManualApplies,
          prepareMe: true,
          freeInterviewSessions: "unlimited",
        },
        usage: {
          resumesCreated: currentResumes,
          resumesRemaining: Math.max(0, proMaxResumes - currentResumes),
          aiAppliesUsedToday,
          aiAppliesRemainingToday: Math.max(0, proDailyApplies - aiAppliesUsedToday),
          manualAppliesUsedToday,
          manualAppliesRemainingToday: Math.max(0, proDailyManualApplies - manualAppliesUsedToday),
          freeInterviewSessionsUsed: freeQAUsed,
          freeInterviewSessionsRemaining: "unlimited",
          isUnlimited: false,
        },
        quotas: quotasPayload,
      });
    }

    // Free (Starter) tier: 0 AI applies and 0 manual applies — must subscribe to apply
    return NextResponse.json({
      planTier: "free",
      planName: getPlanDisplayName("free"),
      canApply: false,
      subscription: subscriptionPayload,
      limits: {
        resumes: freeMaxResumes,
        dailyAIApplies: 0,
        dailyManualApplies: 0,
        prepareMe: freeQARemaining > 0,
        freeInterviewSessions: freeQAMax,
      },
      usage: {
        resumesCreated: currentResumes,
        resumesRemaining: Math.max(0, freeMaxResumes - currentResumes),
        aiAppliesUsedToday: 0,
        aiAppliesRemainingToday: 0,
        manualAppliesUsedToday: 0,
        manualAppliesRemainingToday: 0,
        freeInterviewSessionsUsed: freeQAUsed,
        freeInterviewSessionsRemaining: freeQARemaining,
        isUnlimited: false,
      },
      quotas: quotasPayload,
    });
  } catch (err: any) {
    console.error("[API /api/user/usage] Error:", err?.message || err);
    return NextResponse.json(
      { error: "Failed to retrieve usage details" },
      { status: 500 }
    );
  }
}
