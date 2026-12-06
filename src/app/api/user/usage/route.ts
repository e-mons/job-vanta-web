import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import {
  DEFAULT_SYSTEM_QUOTAS,
  getPlanDisplayName,
  resolvePlanTier,
} from "@/config/planCatalog";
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

    // 1. Fetch user subscription, resumes count, QA workspaces count, usage rows, and system quotas in parallel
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
          "status, plan_id, current_period_end, dodo_customer_id, daily_ai_applies_count, daily_usage_date"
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
        .select("usage_date, ai_applies_count")
        .eq("user_id", user.id),
      getCachedSystemQuotas(),
    ]);

    if (resumeCountError) {
      console.warn("[Usage API] Error counting resumes:", resumeCountError.message);
    }

    const currentResumes = resumesCount || 0;
    const status = subData?.status || "none";
    const planId = subData?.plan_id || null;
    const planTier = resolvePlanTier(planId, status);

    // 2. Compute AI applies usage:
    //    - Starter (free): lifetime trial sum across all usage dates
    //    - Paid (pro / unlimited): daily counter resetting at UTC midnight
    const subUsageDate = subData?.daily_usage_date
      ? String(subData.daily_usage_date).split("T")[0]
      : null;
    const subTodayCount =
      subUsageDate === today && typeof subData?.daily_ai_applies_count === "number"
        ? subData.daily_ai_applies_count
        : 0;

    const allUsageRows = usageRows || [];
    const todayUsageRow = allUsageRows.find(
      (r) => String(r.usage_date).split("T")[0] === today
    );
    const todayCount = Math.max(subTodayCount, todayUsageRow?.ai_applies_count || 0);
    const lifetimeCount = Math.max(
      allUsageRows.reduce((sum, r) => sum + (r.ai_applies_count || 0), 0),
      subTodayCount
    );

    const aiAppliesUsed = planTier === "free" ? lifetimeCount : todayCount;

    const freeDailyApplies = quotas.free_daily_ai_applies;
    const proDailyApplies = quotas.pro_daily_ai_applies;
    const unlimitedDailyApplies = quotas.unlimited_daily_ai_applies;
    const freeMaxResumes = quotas.free_max_resumes;
    const proMaxResumes = quotas.pro_max_resumes;
    const aiKillSwitch = quotas.ai_kill_switch;

    const freeQAUsed = qaWorkspacesCount || 0;
    const freeQAMax = DEFAULT_SYSTEM_QUOTAS.free_trial_qa_sessions;
    const freeQARemaining = Math.max(0, freeQAMax - freeQAUsed);

    const quotasPayload = {
      aiKillSwitch,
      freeDailyApplies,
      proDailyApplies,
      unlimitedDailyApplies,
      freeMaxResumes,
      proMaxResumes,
      freeAppliesResetMode: "lifetime_trial" as const,
    };

    if (planTier === "unlimited") {
      return NextResponse.json({
        planTier: "unlimited",
        planName: getPlanDisplayName("unlimited"),
        subscription: {
          status,
          planId,
          currentPeriodEnd: subData?.current_period_end || null,
          dodoCustomerId: subData?.dodo_customer_id || null,
        },
        limits: {
          resumes: "unlimited",
          dailyAIApplies: unlimitedDailyApplies,
          prepareMe: true,
          freeInterviewSessions: "unlimited",
        },
        usage: {
          resumesCreated: currentResumes,
          resumesRemaining: "unlimited",
          aiAppliesUsedToday: aiAppliesUsed,
          aiAppliesRemainingToday: Math.max(0, unlimitedDailyApplies - aiAppliesUsed),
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
        subscription: {
          status,
          planId,
          currentPeriodEnd: subData?.current_period_end || null,
          dodoCustomerId: subData?.dodo_customer_id || null,
        },
        limits: {
          resumes: proMaxResumes,
          dailyAIApplies: proDailyApplies,
          prepareMe: true,
          freeInterviewSessions: "unlimited",
        },
        usage: {
          resumesCreated: currentResumes,
          resumesRemaining: Math.max(0, proMaxResumes - currentResumes),
          aiAppliesUsedToday: aiAppliesUsed,
          aiAppliesRemainingToday: Math.max(0, proDailyApplies - aiAppliesUsed),
          freeInterviewSessionsUsed: freeQAUsed,
          freeInterviewSessionsRemaining: "unlimited",
          isUnlimited: false,
        },
        quotas: quotasPayload,
      });
    }

    return NextResponse.json({
      planTier: "free",
      planName: getPlanDisplayName("free"),
      subscription: {
        status: status === "none" ? "free" : status,
        planId: planId,
        currentPeriodEnd: subData?.current_period_end || null,
        dodoCustomerId: subData?.dodo_customer_id || null,
      },
      limits: {
        resumes: freeMaxResumes,
        dailyAIApplies: freeDailyApplies,
        prepareMe: freeQARemaining > 0,
        freeInterviewSessions: freeQAMax,
      },
      usage: {
        resumesCreated: currentResumes,
        resumesRemaining: Math.max(0, freeMaxResumes - currentResumes),
        aiAppliesUsedToday: aiAppliesUsed,
        aiAppliesRemainingToday: Math.max(0, freeDailyApplies - aiAppliesUsed),
        aiAppliesLifetimeUsed: lifetimeCount,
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
