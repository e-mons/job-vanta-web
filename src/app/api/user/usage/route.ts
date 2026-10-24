import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { PLANS } from "@/config/plans";

export const dynamic = "force-dynamic";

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

    // 1. Fetch user subscription details
    const { data: subData } = await supabase
      .from("subscriptions")
      .select("status, plan_id, current_period_end, dodo_customer_id, daily_ai_applies_count, daily_usage_date")
      .eq("user_id", user.id)
      .maybeSingle();

    // 2. Count total resumes created by user
    const { count: resumesCount, error: resumeCountError } = await supabase
      .from("resumes")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id);

    if (resumeCountError) {
      console.warn("[Usage API] Error counting resumes:", resumeCountError.message);
    }

    const currentResumes = resumesCount || 0;

    // 3. Determine active plan tier
    const status = subData?.status || "none";
    const planId = subData?.plan_id || null;
    const isActive = status === "active" || status === "trialing";

    let planTier: "free" | "pro" | "unlimited" = "free";
    if (isActive) {
      if (
        planId === "pdt_0NqOHdBLk0mXOwlVKsvuu" ||
        planId === "pdt_0NewgKeXYMkBEofXpxy9Z" ||
        planId === "unlimited" ||
        planId === "enterprise"
      ) {
        planTier = "unlimited";
      } else if (
        planId === "pdt_0NqOH0eHaZwO6jYa8QIrG" ||
        planId === "pdt_0Newfu26VwAPCKJBoT8z5" ||
        planId === "pro"
      ) {
        planTier = "pro";
      } else {
        const matched = PLANS.find(p => p.priceId === planId || p.id === planId);
        if (matched?.id === 'unlimited') planTier = 'unlimited';
        else if (matched?.id === 'pro') planTier = 'pro';
      }
    }

    // 4. Calculate today's AI apply count (resetting automatically if date is earlier)
    const today = new Date().toISOString().split("T")[0];
    const subUsageDate = subData?.daily_usage_date ? String(subData.daily_usage_date).split("T")[0] : null;
    const aiAppliesUsedToday = (subUsageDate === today && typeof subData?.daily_ai_applies_count === "number")
      ? subData.daily_ai_applies_count
      : 0;

    // Fetch system quotas configured by super admin
    const { data: quotas } = await supabase
      .from("system_quotas")
      .select("free_daily_ai_applies, pro_daily_ai_applies, unlimited_daily_ai_applies, free_max_resumes, pro_max_resumes, ai_kill_switch")
      .eq("id", "global")
      .maybeSingle();

    const freeDailyApplies = quotas?.free_daily_ai_applies ?? 3;
    const proDailyApplies = quotas?.pro_daily_ai_applies ?? 15;
    const unlimitedDailyApplies = quotas?.unlimited_daily_ai_applies ?? 50;
    const freeMaxResumes = quotas?.free_max_resumes ?? 1;
    const proMaxResumes = quotas?.pro_max_resumes ?? 5;
    const aiKillSwitch = Boolean(quotas?.ai_kill_switch);

    // Count QA preparation workspaces to track Starter free trial session hook
    const { count: qaWorkspacesCount } = await supabase
      .from("application_qa_workspaces")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id);

    const freeQAUsed = qaWorkspacesCount || 0;
    const freeQAMax = 1;
    const freeQARemaining = Math.max(0, freeQAMax - freeQAUsed);

    // 5. Compute limits and remaining quotas according to dynamic quotas
    if (planTier === "unlimited") {
      return NextResponse.json({
        planTier: "unlimited",
        planName: "Career Accelerator",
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
          aiAppliesUsedToday,
          aiAppliesRemainingToday: Math.max(0, unlimitedDailyApplies - aiAppliesUsedToday),
          freeInterviewSessionsUsed: freeQAUsed,
          freeInterviewSessionsRemaining: "unlimited",
          isUnlimited: true,
        },
        quotas: {
          aiKillSwitch,
          freeDailyApplies,
          proDailyApplies,
          unlimitedDailyApplies,
          freeMaxResumes,
          proMaxResumes,
        },
      });
    }

    if (planTier === "pro") {
      const resumesLimit = proMaxResumes;
      const dailyAppliesLimit = proDailyApplies;
      return NextResponse.json({
        planTier: "pro",
        planName: "Job Hunter Pro",
        subscription: {
          status,
          planId,
          currentPeriodEnd: subData?.current_period_end || null,
          dodoCustomerId: subData?.dodo_customer_id || null,
        },
        limits: {
          resumes: resumesLimit,
          dailyAIApplies: dailyAppliesLimit,
          prepareMe: true,
          freeInterviewSessions: "unlimited",
        },
        usage: {
          resumesCreated: currentResumes,
          resumesRemaining: Math.max(0, resumesLimit - currentResumes),
          aiAppliesUsedToday,
          aiAppliesRemainingToday: Math.max(0, dailyAppliesLimit - aiAppliesUsedToday),
          freeInterviewSessionsUsed: freeQAUsed,
          freeInterviewSessionsRemaining: "unlimited",
          isUnlimited: false,
        },
        quotas: {
          aiKillSwitch,
          freeDailyApplies,
          proDailyApplies,
          freeMaxResumes,
          proMaxResumes,
        },
      });
    }

    // Free tier defaults derived from dynamic system_quotas with 1 Free Interview Practice hook
    const resumesLimit = freeMaxResumes;
    const dailyAppliesLimit = freeDailyApplies;
    return NextResponse.json({
      planTier: "free",
      planName: "Starter",
      subscription: {
        status: status === "none" ? "free" : status,
        planId: null,
        currentPeriodEnd: null,
        dodoCustomerId: null,
      },
      limits: {
        resumes: resumesLimit,
        dailyAIApplies: dailyAppliesLimit,
        prepareMe: freeQARemaining > 0,
        freeInterviewSessions: freeQAMax,
      },
      usage: {
        resumesCreated: currentResumes,
        resumesRemaining: Math.max(0, resumesLimit - currentResumes),
        aiAppliesUsedToday,
        aiAppliesRemainingToday: Math.max(0, dailyAppliesLimit - aiAppliesUsedToday),
        freeInterviewSessionsUsed: freeQAUsed,
        freeInterviewSessionsRemaining: freeQARemaining,
        isUnlimited: false,
      },
      quotas: {
        aiKillSwitch,
        freeDailyApplies,
        proDailyApplies,
        freeMaxResumes,
        proMaxResumes,
      },
    });
  } catch (err: any) {
    console.error("[API /api/user/usage] Error:", err);
    return NextResponse.json({ error: err.message || "Failed to retrieve usage details" }, { status: 500 });
  }
}
