/**
 * Server-side System Quotas Cache & Global AI Kill Switch Guard.
 *
 * Reads `public.system_quotas` (`id = 'global'`) with a 15-second in-memory TTL
 * so high-frequency AI calls stay fast while Super Admin kill-switch / quota
 * changes propagate almost instantaneously.
 */

import { createAdminClient } from "@/utils/supabase/admin";
import { DEFAULT_SYSTEM_QUOTAS } from "@/config/planCatalog";
import type { SystemQuotas } from "@shared/types";

export class AITemporarilyPausedError extends Error {
  readonly code = "AI_TEMPORARILY_PAUSED";
  readonly status = 503;

  constructor(
    message = "AI features are temporarily paused for maintenance. Please try again shortly."
  ) {
    super(message);
    this.name = "AITemporarilyPausedError";
  }
}

export function isAIKillSwitchError(err: unknown): err is AITemporarilyPausedError {
  return (
    err instanceof AITemporarilyPausedError ||
    (typeof err === "object" &&
      err !== null &&
      (err as { code?: unknown }).code === "AI_TEMPORARILY_PAUSED")
  );
}

const CACHE_TTL_MS = 15_000;
let _cachedQuotas: SystemQuotas | null = null;
let _cachedAt = 0;

export function invalidateSystemQuotasCache(): void {
  _cachedQuotas = null;
  _cachedAt = 0;
}

export function setCachedSystemQuotasForTest(quotas: SystemQuotas | null): void {
  _cachedQuotas = quotas;
  _cachedAt = quotas ? Date.now() : 0;
}

function buildDefaultSystemQuotas(): SystemQuotas {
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

export async function getCachedSystemQuotas(options?: {
  forceRefresh?: boolean;
}): Promise<SystemQuotas> {
  const now = Date.now();
  if (!options?.forceRefresh && _cachedQuotas && now - _cachedAt < CACHE_TTL_MS) {
    return _cachedQuotas;
  }

  // Safely fall back in isolated test environments without Supabase credentials
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return _cachedQuotas ?? buildDefaultSystemQuotas();
  }

  try {
    const adminClient = createAdminClient();
    const { data, error } = await adminClient
      .from("system_quotas")
      .select(
        "id, free_daily_ai_applies, pro_daily_ai_applies, unlimited_daily_ai_applies, free_daily_manual_applies, pro_daily_manual_applies, unlimited_daily_manual_applies, free_max_resumes, pro_max_resumes, ai_kill_switch, updated_at"
      )
      .eq("id", "global")
      .maybeSingle();

    if (error || !data) {
      return _cachedQuotas ?? buildDefaultSystemQuotas();
    }

    const resolved: SystemQuotas = {
      id: data.id || "global",
      free_daily_ai_applies:
        typeof data.free_daily_ai_applies === "number"
          ? data.free_daily_ai_applies
          : DEFAULT_SYSTEM_QUOTAS.free_daily_ai_applies,
      pro_daily_ai_applies:
        typeof data.pro_daily_ai_applies === "number"
          ? data.pro_daily_ai_applies
          : DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies,
      unlimited_daily_ai_applies:
        typeof data.unlimited_daily_ai_applies === "number"
          ? data.unlimited_daily_ai_applies
          : DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies,
      free_daily_manual_applies:
        typeof data.free_daily_manual_applies === "number"
          ? data.free_daily_manual_applies
          : DEFAULT_SYSTEM_QUOTAS.free_daily_manual_applies,
      pro_daily_manual_applies:
        typeof data.pro_daily_manual_applies === "number"
          ? data.pro_daily_manual_applies
          : DEFAULT_SYSTEM_QUOTAS.pro_daily_manual_applies,
      unlimited_daily_manual_applies:
        typeof data.unlimited_daily_manual_applies === "number"
          ? data.unlimited_daily_manual_applies
          : DEFAULT_SYSTEM_QUOTAS.unlimited_daily_manual_applies,
      free_max_resumes:
        typeof data.free_max_resumes === "number"
          ? data.free_max_resumes
          : DEFAULT_SYSTEM_QUOTAS.free_max_resumes,
      pro_max_resumes:
        typeof data.pro_max_resumes === "number"
          ? data.pro_max_resumes
          : DEFAULT_SYSTEM_QUOTAS.pro_max_resumes,
      ai_kill_switch: Boolean(data.ai_kill_switch),
      updated_at: data.updated_at || new Date().toISOString(),
    };

    _cachedQuotas = resolved;
    _cachedAt = now;
    return resolved;
  } catch (err: any) {
    console.warn("[SystemGuard] Failed reading system_quotas, using safe defaults:", err?.message);
    return _cachedQuotas ?? buildDefaultSystemQuotas();
  }
}

/**
 * Throws `AITemporarilyPausedError` (503) whenever the Super Admin global AI kill switch is active.
 */
export async function assertAIEnabled(): Promise<void> {
  const quotas = await getCachedSystemQuotas();
  if (quotas.ai_kill_switch) {
    throw new AITemporarilyPausedError();
  }
}
