/**
 * Shared Gemini AI utility using @google/genai SDK.
 * Provides fast live model selection, wall-clock deadline enforcement,
 * fail-fast auth error handling, self-healing model discovery,
 * global kill-switch enforcement, and non-blocking token/cost telemetry into `public.ai_usage_logs`.
 */
import { GoogleGenAI } from "@google/genai";
import { assertAIEnabled, isAIKillSwitchError } from "@/utils/systemGuard";
import { createAdminClient } from "@/utils/supabase/admin";
import {
  estimateGeminiCostUsd,
  type AIUsageFeature,
} from "@/utils/aiTelemetryHelpers";

export interface GeminiTelemetryContext {
  feature: AIUsageFeature;
  userId?: string | null;
}

export interface GeminiCallOptions {
  responseMimeType?: string;
  /** Optional JSON Schema for constrained decoding (`config.responseJsonSchema`). */
  responseJsonSchema?: Record<string, any>;
  /** Per-model attempt timeout in milliseconds (bounded by totalTimeoutMs). */
  timeoutMs?: number;
  /** Hard total wall-clock budget across all fallback models combined (default 48000ms). */
  totalTimeoutMs?: number;
  /** Optional model to try first (e.g. from admin qa_settings.active_gemini_model). */
  preferredModel?: string | null;
  /** Optional output token cap to prevent runaway generations. */
  maxOutputTokens?: number;
  telemetry?: GeminiTelemetryContext;
}

let _ai: GoogleGenAI | null = null;
let _cachedApiKey = "";

function getApiKey(): string {
  return process.env.GEMINI_API_KEY?.trim() || "";
}

function getAI(): GoogleGenAI {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }
  if (!_ai || _cachedApiKey !== apiKey) {
    _ai = new GoogleGenAI({ apiKey });
    _cachedApiKey = apiKey;
  }
  return _ai;
}

/**
 * Verified live Google Gemini models ordered fastest-first.
 * Flash-Lite models complete structured JSON generation in ~8-13s without hidden thinking stalls,
 * while 3.x Flash models serve as resilient fallbacks.
 */
export const STATIC_ACTIVE_MODELS = [
  "gemini-flash-lite-latest",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-flash-latest",
];

let _cachedModel: string | null = null;
let _dynamicallyDiscoveredModels: string[] | null = null;
let _lastDiscoveryTime = 0;
const DISCOVERY_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour cache for model list

export function getLastResolvedGeminiModel(): string | null {
  return _cachedModel;
}

/**
 * Persists real Gemini token & cost telemetry into `public.ai_usage_logs` asynchronously.
 * Never throws or slows down user-facing AI responses.
 */
function recordAIUsageTelemetry(params: {
  telemetry?: GeminiTelemetryContext;
  modelName: string;
  promptTokens?: number;
  completionTokens?: number;
  latencyMs: number;
  status: "success" | "failed" | "timeout" | "rate_limited";
}): void {
  if (!params.telemetry) return;
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return;
  }

  const promptTokens = Math.max(0, Math.round(params.promptTokens || 0));
  const completionTokens = Math.max(0, Math.round(params.completionTokens || 0));
  const estimatedCostUsd = estimateGeminiCostUsd(
    params.modelName,
    promptTokens,
    completionTokens
  );

  try {
    const adminClient = createAdminClient();
    void adminClient
      .from("ai_usage_logs")
      .insert({
        user_id: params.telemetry.userId || null,
        feature: params.telemetry.feature,
        model_name: params.modelName,
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        estimated_cost_usd: estimatedCostUsd,
        latency_ms: Math.max(0, Math.round(params.latencyMs)),
        status: params.status,
      })
      .then(({ error }) => {
        if (error) {
          console.warn("[Gemini Telemetry] Failed to persist ai_usage_logs:", error.message);
        }
      });
  } catch {
    // Non-blocking best-effort telemetry
  }
}

/**
 * Bounds external AI calls with a deterministic timeout to prevent hanging connections.
 */
async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number = 25000,
  context: string = "AI operation"
): Promise<T> {
  let timeoutId: NodeJS.Timeout;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`${context} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutId!);
  }
}

/**
 * Discovers currently available Gemini models from the Google API.
 * Prioritizes Flash-Lite -> Flash -> Pro to keep latency low.
 */
async function discoverLiveModels(): Promise<string[]> {
  const now = Date.now();
  if (_dynamicallyDiscoveredModels && now - _lastDiscoveryTime < DISCOVERY_COOLDOWN_MS) {
    return _dynamicallyDiscoveredModels;
  }
  try {
    const list = await withTimeout(
      getAI().models.list(),
      5000,
      "Gemini model discovery"
    );
    const discovered: string[] = [];
    for await (const m of list) {
      const name = m.name?.replace(/^models\//, "") || "";
      if (
        name.startsWith("gemini") &&
        (name.includes("flash") || name.includes("pro")) &&
        !name.includes("image") &&
        !name.includes("tts") &&
        !name.includes("omni") &&
        !name.includes("robotics") &&
        !name.includes("computer-use") &&
        !name.includes("embedding") &&
        !name.includes("transcribe") &&
        !name.includes("native-audio") &&
        !name.includes("customtools")
      ) {
        discovered.push(name);
      }
    }
    if (discovered.length > 0) {
      discovered.sort((a, b) => {
        const rank = (s: string) => {
          if (s.includes("flash-lite")) return 0;
          if (s.includes("flash")) return 1;
          return 2;
        };
        const rDiff = rank(a) - rank(b);
        if (rDiff !== 0) return rDiff;
        return b.localeCompare(a);
      });
      _dynamicallyDiscoveredModels = discovered;
      _lastDiscoveryTime = now;
      console.log(
        `[Gemini Discovery] Auto-discovered ${discovered.length} active models:`,
        discovered
      );
      return discovered;
    }
  } catch (err: any) {
    console.warn("[Gemini Discovery] Failed to query live models:", err.message);
  }
  return STATIC_ACTIVE_MODELS;
}

export function getModelCandidates(preferredModel?: string | null): string[] {
  const primaryOverride = process.env.GEMINI_PRIMARY_MODEL?.trim();
  const baseSource =
    _dynamicallyDiscoveredModels && _dynamicallyDiscoveredModels.length > 0
      ? _dynamicallyDiscoveredModels
      : STATIC_ACTIVE_MODELS;

  const candidates: string[] = [];
  const pushUnique = (model?: string | null) => {
    const trimmed = model?.trim();
    if (trimmed && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  pushUnique(primaryOverride);
  pushUnique(preferredModel);
  pushUnique(_cachedModel);
  for (const m of baseSource) {
    pushUnique(m);
  }
  return candidates;
}

function isModelUnavailableError(err: any): boolean {
  const msg: string = (err?.message || "").toLowerCase();
  const status = err?.status;
  return (
    status === 404 ||
    msg.includes("404") ||
    msg.includes("not_found") ||
    msg.includes("not found") ||
    msg.includes("no longer available") ||
    msg.includes("not supported")
  );
}

function isAuthOrPermissionError(err: any): boolean {
  const msg: string = (err?.message || "").toLowerCase();
  const status = err?.status;
  return (
    status === 401 ||
    status === 403 ||
    msg.includes("api_key_invalid") ||
    msg.includes("api key not valid") ||
    msg.includes("permission_denied") ||
    msg.includes("permission denied") ||
    msg.includes("gemini_api_key is not configured")
  );
}

function isRateLimitError(err: any): boolean {
  const msg: string = err?.message ?? "";
  return err?.status === 429 || msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED");
}

function isTimeoutMessage(msg: string): boolean {
  const lower = msg.toLowerCase();
  return lower.includes("timed out") || lower.includes("timeout") || lower.includes("deadline");
}

function buildRequestConfig(model: string, options: GeminiCallOptions): Record<string, any> | undefined {
  const cfg: Record<string, any> = {};
  if (options.responseMimeType) {
    cfg.responseMimeType = options.responseMimeType;
  }
  if (options.responseJsonSchema) {
    cfg.responseJsonSchema = options.responseJsonSchema;
  }
  if (typeof options.maxOutputTokens === "number" && options.maxOutputTokens > 0) {
    cfg.maxOutputTokens = options.maxOutputTokens;
  }
  // Cap thinking overhead on non-lite pinned 3.x flash models so they don't stall for 60s+
  // (Flash-Lite models reject thinkingBudget: 0 with 400 INVALID_ARGUMENT, so never set it on lite models)
  if (!model.includes("lite") && /^gemini-3\.\d+-flash$/.test(model)) {
    cfg.thinkingConfig = { thinkingBudget: 0 };
  }
  return Object.keys(cfg).length > 0 ? cfg : undefined;
}

export async function callGeminiWithFallback(
  prompt: string,
  options: GeminiCallOptions = {}
): Promise<string> {
  await assertAIEnabled();
  // Fail fast if API key is missing instead of looping through all fallback models
  getAI();

  let models = getModelCandidates(options.preferredModel);
  const totalBudgetMs = Math.max(8000, options.totalTimeoutMs || 48000);
  const perModelTimeoutMs = Math.max(5000, Math.min(options.timeoutMs || 25000, totalBudgetMs));
  const startedAt = Date.now();
  const deadline = startedAt + totalBudgetMs;

  let lastError: any;
  let hasTriedDiscovery = false;
  let sawUnavailableModel = false;

  for (let i = 0; i < models.length; i++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < 3000) {
      lastError = lastError ?? new Error(`Gemini generation timed out after ${totalBudgetMs}ms`);
      break;
    }

    const model = models[i];
    const attemptTimeoutMs = Math.min(perModelTimeoutMs, remainingMs);
    const config = buildRequestConfig(model, options);

    try {
      const response = await withTimeout(
        getAI().models.generateContent({
          model,
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          ...(config ? { config } : {}),
        }),
        attemptTimeoutMs,
        `Gemini (${model}) generation`
      );
      const text = response.text;
      if (text && text.trim()) {
        _cachedModel = model;
        recordAIUsageTelemetry({
          telemetry: options.telemetry,
          modelName: model,
          promptTokens: response.usageMetadata?.promptTokenCount,
          completionTokens: response.usageMetadata?.candidatesTokenCount,
          latencyMs: Date.now() - startedAt,
          status: "success",
        });
        return text;
      }
    } catch (err: any) {
      if (isAIKillSwitchError(err)) throw err;
      lastError = err;
      const msg: string = err?.message ?? "";

      if (isAuthOrPermissionError(err)) {
        recordAIUsageTelemetry({
          telemetry: options.telemetry,
          modelName: model,
          latencyMs: Date.now() - startedAt,
          status: "failed",
        });
        throw err;
      }

      if (isRateLimitError(err)) {
        recordAIUsageTelemetry({
          telemetry: options.telemetry,
          modelName: model,
          latencyMs: Date.now() - startedAt,
          status: "rate_limited",
        });
        throw new Error("AI quota exceeded. Please try again in a moment.");
      }

      if (isModelUnavailableError(err)) {
        sawUnavailableModel = true;
      }

      _cachedModel = null;
      console.warn(`[Gemini] Model ${model} failed: ${msg}`);

      if (
        i === models.length - 1 &&
        !hasTriedDiscovery &&
        sawUnavailableModel &&
        deadline - Date.now() >= 8000
      ) {
        hasTriedDiscovery = true;
        const live = await discoverLiveModels();
        const newModels = live.filter((m) => !models.includes(m));
        if (newModels.length > 0) {
          console.log("[Gemini] Retrying with newly discovered models:", newModels);
          models = newModels;
          i = -1;
        }
      }
    }
  }

  recordAIUsageTelemetry({
    telemetry: options.telemetry,
    modelName: models[models.length - 1] || "gemini-unknown",
    latencyMs: Date.now() - startedAt,
    status: isTimeoutMessage(String(lastError?.message || "")) ? "timeout" : "failed",
  });

  throw lastError ?? new Error("All Gemini models failed.");
}

export async function callGeminiWithAudioFallback(
  audioBuffer: Buffer,
  mimeType: string,
  prompt: string,
  options: GeminiCallOptions = {}
): Promise<string> {
  await assertAIEnabled();
  getAI();

  const base64Audio = audioBuffer.toString("base64");
  let models = getModelCandidates(options.preferredModel);
  const totalBudgetMs = Math.max(8000, options.totalTimeoutMs || 42000);
  const perModelTimeoutMs = Math.max(5000, Math.min(options.timeoutMs || 25000, totalBudgetMs));
  const startedAt = Date.now();
  const deadline = startedAt + totalBudgetMs;

  let lastError: any;
  let hasTriedDiscovery = false;
  let sawUnavailableModel = false;

  for (let i = 0; i < models.length; i++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < 3000) {
      lastError = lastError ?? new Error(`Gemini audio analysis timed out after ${totalBudgetMs}ms`);
      break;
    }

    const model = models[i];
    const attemptTimeoutMs = Math.min(perModelTimeoutMs, remainingMs);
    const config = buildRequestConfig(model, options);

    try {
      const response = await withTimeout(
        getAI().models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType,
                    data: base64Audio,
                  },
                },
              ],
            },
          ],
          ...(config ? { config } : {}),
        }),
        attemptTimeoutMs,
        `Gemini (${model}) audio analysis`
      );

      const text = response.text;
      if (text && text.trim()) {
        _cachedModel = model;
        recordAIUsageTelemetry({
          telemetry: options.telemetry,
          modelName: model,
          promptTokens: response.usageMetadata?.promptTokenCount,
          completionTokens: response.usageMetadata?.candidatesTokenCount,
          latencyMs: Date.now() - startedAt,
          status: "success",
        });
        return text;
      }
    } catch (err: any) {
      if (isAIKillSwitchError(err)) throw err;
      lastError = err;
      const msg: string = err?.message ?? "";

      if (isAuthOrPermissionError(err)) {
        recordAIUsageTelemetry({
          telemetry: options.telemetry,
          modelName: model,
          latencyMs: Date.now() - startedAt,
          status: "failed",
        });
        throw err;
      }

      if (isRateLimitError(err)) {
        recordAIUsageTelemetry({
          telemetry: options.telemetry,
          modelName: model,
          latencyMs: Date.now() - startedAt,
          status: "rate_limited",
        });
        throw new Error("AI quota exceeded. Please try again in a moment.");
      }

      if (isModelUnavailableError(err)) {
        sawUnavailableModel = true;
      }

      _cachedModel = null;
      console.warn(`[Gemini Audio] Model ${model} failed: ${msg}`);

      if (
        i === models.length - 1 &&
        !hasTriedDiscovery &&
        sawUnavailableModel &&
        deadline - Date.now() >= 8000
      ) {
        hasTriedDiscovery = true;
        const live = await discoverLiveModels();
        const newModels = live.filter((m) => !models.includes(m));
        if (newModels.length > 0) {
          models = newModels;
          i = -1;
        }
      }
    }
  }

  recordAIUsageTelemetry({
    telemetry: options.telemetry,
    modelName: models[models.length - 1] || "gemini-unknown",
    latencyMs: Date.now() - startedAt,
    status: isTimeoutMessage(String(lastError?.message || "")) ? "timeout" : "failed",
  });

  throw lastError ?? new Error("Audio analysis failed across all models.");
}

export async function callGeminiWithInlineDataFallback(
  base64Data: string,
  mimeType: string,
  prompt: string,
  options: GeminiCallOptions = {}
): Promise<string> {
  await assertAIEnabled();
  getAI();

  let models = getModelCandidates(options.preferredModel);
  const totalBudgetMs = Math.max(8000, options.totalTimeoutMs || 45000);
  const perModelTimeoutMs = Math.max(5000, Math.min(options.timeoutMs || 28000, totalBudgetMs));
  const startedAt = Date.now();
  const deadline = startedAt + totalBudgetMs;

  let lastError: any;
  let hasTriedDiscovery = false;
  let sawUnavailableModel = false;

  for (let i = 0; i < models.length; i++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < 3000) {
      lastError = lastError ?? new Error(`Gemini inline generation timed out after ${totalBudgetMs}ms`);
      break;
    }

    const model = models[i];
    const attemptTimeoutMs = Math.min(perModelTimeoutMs, remainingMs);
    const config = buildRequestConfig(model, options);

    try {
      const response = await withTimeout(
        getAI().models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                { text: prompt },
                { inlineData: { data: base64Data, mimeType } },
              ],
            },
          ],
          ...(config ? { config } : {}),
        }),
        attemptTimeoutMs,
        `Gemini (${model}) inline generation`
      );

      const text = response.text;
      if (text && text.trim()) {
        _cachedModel = model;
        recordAIUsageTelemetry({
          telemetry: options.telemetry,
          modelName: model,
          promptTokens: response.usageMetadata?.promptTokenCount,
          completionTokens: response.usageMetadata?.candidatesTokenCount,
          latencyMs: Date.now() - startedAt,
          status: "success",
        });
        return text;
      }
    } catch (err: any) {
      if (isAIKillSwitchError(err)) throw err;
      lastError = err;
      const msg: string = err?.message ?? "";

      if (isAuthOrPermissionError(err)) {
        recordAIUsageTelemetry({
          telemetry: options.telemetry,
          modelName: model,
          latencyMs: Date.now() - startedAt,
          status: "failed",
        });
        throw err;
      }

      if (isRateLimitError(err)) {
        recordAIUsageTelemetry({
          telemetry: options.telemetry,
          modelName: model,
          latencyMs: Date.now() - startedAt,
          status: "rate_limited",
        });
        throw new Error("AI quota exceeded. Please try again in a moment.");
      }

      if (isModelUnavailableError(err)) {
        sawUnavailableModel = true;
      }

      _cachedModel = null;
      console.warn(`[Gemini Inline] Model ${model} failed: ${msg}`);

      if (
        i === models.length - 1 &&
        !hasTriedDiscovery &&
        sawUnavailableModel &&
        deadline - Date.now() >= 8000
      ) {
        hasTriedDiscovery = true;
        const live = await discoverLiveModels();
        const newModels = live.filter((m) => !models.includes(m));
        if (newModels.length > 0) {
          console.log("[Gemini Inline] Retrying with newly discovered models:", newModels);
          models = newModels;
          i = -1;
        }
      }
    }
  }

  recordAIUsageTelemetry({
    telemetry: options.telemetry,
    modelName: models[models.length - 1] || "gemini-unknown",
    latencyMs: Date.now() - startedAt,
    status: isTimeoutMessage(String(lastError?.message || "")) ? "timeout" : "failed",
  });

  throw lastError ?? new Error("All Gemini models failed to process the document.");
}
