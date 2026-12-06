/**
 * Shared Gemini AI utility using @google/genai SDK.
 * Provides self-healing model fallback, auto-discovery, global kill-switch enforcement,
 * and non-blocking token/cost telemetry into `public.ai_usage_logs`.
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
  timeoutMs?: number;
  telemetry?: GeminiTelemetryContext;
}

let _ai: GoogleGenAI | null = null;
let _cachedApiKey = "";

function getAI(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || "";
  if (!_ai || (apiKey && _cachedApiKey !== apiKey)) {
    _ai = new GoogleGenAI({ apiKey });
    _cachedApiKey = apiKey;
  }
  return _ai;
}

const STATIC_ACTIVE_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-flash-latest",
  "gemini-2.5-flash-lite",
  "gemini-2.5-pro",
  "gemini-pro-latest",
];

let _cachedModel: string | null = null;
let _dynamicallyDiscoveredModels: string[] | null = null;
let _lastDiscoveryTime = 0;
const DISCOVERY_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour cache for model list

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
  timeoutMs: number = 30000,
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
 * Ensures the system never permanently breaks when Google deprecates/updates models.
 */
async function discoverLiveModels(): Promise<string[]> {
  const now = Date.now();
  if (_dynamicallyDiscoveredModels && now - _lastDiscoveryTime < DISCOVERY_COOLDOWN_MS) {
    return _dynamicallyDiscoveredModels;
  }
  try {
    const list = await getAI().models.list();
    const discovered: string[] = [];
    for await (const m of list) {
      const name = m.name?.replace(/^models\//, "") || "";
      if (
        name.startsWith("gemini") &&
        (name.includes("flash") || name.includes("pro")) &&
        !name.includes("image") &&
        !name.includes("tts") &&
        !name.includes("robotics") &&
        !name.includes("computer-use") &&
        !name.includes("embedding") &&
        !name.includes("transcribe") &&
        !name.includes("native-audio")
      ) {
        discovered.push(name);
      }
    }
    if (discovered.length > 0) {
      discovered.sort((a, b) => {
        const aFlash = a.includes("flash");
        const bFlash = b.includes("flash");
        if (aFlash && !bFlash) return -1;
        if (!aFlash && bFlash) return 1;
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

function getModelCandidates(): string[] {
  const primaryOverride = process.env.GEMINI_PRIMARY_MODEL?.trim();
  const baseSource =
    _dynamicallyDiscoveredModels && _dynamicallyDiscoveredModels.length > 0
      ? _dynamicallyDiscoveredModels
      : STATIC_ACTIVE_MODELS;

  const candidates: string[] = [];
  if (primaryOverride) candidates.push(primaryOverride);
  if (_cachedModel && !candidates.includes(_cachedModel)) {
    candidates.push(_cachedModel);
  }
  for (const m of baseSource) {
    if (!candidates.includes(m)) candidates.push(m);
  }
  return candidates;
}

function isModelUnavailableError(err: any): boolean {
  const msg: string = (err?.message || "").toLowerCase();
  const status = err?.status;
  return (
    status === 404 ||
    msg.includes("not_found") ||
    msg.includes("not found") ||
    msg.includes("no longer available") ||
    msg.includes("not supported")
  );
}

export async function callGeminiWithFallback(
  prompt: string,
  options: GeminiCallOptions = {}
): Promise<string> {
  await assertAIEnabled();
  let models = getModelCandidates();
  const timeoutMs = options.timeoutMs || 60000;
  let lastError: any;
  let hasTriedDiscovery = false;
  const startedAt = Date.now();

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    try {
      const response = await withTimeout(
        getAI().models.generateContent({
          model,
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          ...(options.responseMimeType
            ? { config: { responseMimeType: options.responseMimeType } }
            : {}),
        }),
        timeoutMs,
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
      if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
        recordAIUsageTelemetry({
          telemetry: options.telemetry,
          modelName: model,
          latencyMs: Date.now() - startedAt,
          status: "rate_limited",
        });
        throw new Error("AI quota exceeded. Please try again in a moment.");
      }
      _cachedModel = null;
      console.warn(`[Gemini] Model ${model} failed: ${msg}`);

      if (i === models.length - 1 && !hasTriedDiscovery && isModelUnavailableError(err)) {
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
    status: String(lastError?.message || "").includes("timed out") ? "timeout" : "failed",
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
  const base64Audio = audioBuffer.toString("base64");
  let models = getModelCandidates();
  const timeoutMs = options.timeoutMs || 35000;
  let lastError: any;
  let hasTriedDiscovery = false;
  const startedAt = Date.now();

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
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
          ...(options.responseMimeType
            ? { config: { responseMimeType: options.responseMimeType } }
            : {}),
        }),
        timeoutMs,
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
      if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
        recordAIUsageTelemetry({
          telemetry: options.telemetry,
          modelName: model,
          latencyMs: Date.now() - startedAt,
          status: "rate_limited",
        });
        throw new Error("AI quota exceeded. Please try again in a moment.");
      }
      _cachedModel = null;
      console.warn(`[Gemini Audio] Model ${model} failed: ${msg}`);

      if (i === models.length - 1 && !hasTriedDiscovery && isModelUnavailableError(err)) {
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
    status: String(lastError?.message || "").includes("timed out") ? "timeout" : "failed",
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
  let models = getModelCandidates();
  const timeoutMs = options.timeoutMs || 45000;
  let lastError: any;
  let hasTriedDiscovery = false;
  const startedAt = Date.now();

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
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
          ...(options.responseMimeType
            ? { config: { responseMimeType: options.responseMimeType } }
            : {}),
        }),
        timeoutMs,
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
      if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
        recordAIUsageTelemetry({
          telemetry: options.telemetry,
          modelName: model,
          latencyMs: Date.now() - startedAt,
          status: "rate_limited",
        });
        throw new Error("AI quota exceeded. Please wait a moment and try again.");
      }
      _cachedModel = null;
      console.warn(`[Gemini Inline] Model ${model} failed: ${msg}`);

      if (i === models.length - 1 && !hasTriedDiscovery && isModelUnavailableError(err)) {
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
    status: String(lastError?.message || "").includes("timed out") ? "timeout" : "failed",
  });

  throw lastError ?? new Error("All Gemini models failed to process the document.");
}
