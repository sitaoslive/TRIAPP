import {
  AppError,
  AuthorizationError,
  BudgetPolicyError,
  PolicyBlockedError,
  ValidationError,
} from "../../errors/app-error.js";
import type { CostSource, ModelProviderAdapter, VerifiedModelDescriptor } from "./model-gateway.js";
import { assertSafeOutboundUrl } from "../security/outbound-url.js";

export interface ProviderUsageMetrics {
  promptTokens: number;
  completionTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
}

export interface HttpProviderInvocationResult {
  text: string;
  actualCostCents: number;
  costSource: CostSource;
  usage: ProviderUsageMetrics;
  providerRequestId: string | null;
}

export interface OmniRouteAdapterConfig {
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  verifiedModels?: readonly VerifiedModelDescriptor[];
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  sleepImpl?: (ms: number) => Promise<void>;
}

export interface NeokensAdapterConfig {
  baseUrl?: string;
  apiKey?: string;
  protocol?: "anthropic" | "openai_compatible";
  timeoutMs?: number;
  verifiedModels?: readonly VerifiedModelDescriptor[];
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  sleepImpl?: (ms: number) => Promise<void>;
}

function normalizeBaseUrl(raw: string, provider: string): string {
  return assertSafeOutboundUrl(raw, provider);
}

function classifyHttpFailure(
  provider: string,
  status: number,
  detail: string,
): AppError {
  if (status === 429) {
    return new AppError({
      code: "RATE_LIMITED",
      statusCode: 429,
      message: `${provider} rate limited (HTTP 429): ${detail}`,
    });
  }
  if (status === 402) {
    return new BudgetPolicyError(
      `${provider} quota or prepaid balance exhausted (HTTP 402): ${detail}`,
      "BUDGET_EXCEEDED",
    );
  }
  if (status === 401 || status === 403) {
    return new AuthorizationError(`${provider} authentication rejected (HTTP ${status})`);
  }
  return new AppError({
    code: "INTERNAL_ERROR",
    statusCode: 503,
    message: `${provider} upstream error (HTTP ${status}): ${detail}`,
  });
}

export async function fetchWithBoundedRetry(
  fetchImpl: typeof fetch, url: string, init: RequestInit,
  opts: { timeoutMs: number; maxRetries?: number; sleepImpl?: (ms: number) => Promise<void> },
): Promise<Response> {
  const maxRetries = Math.max(0, Math.min(opts.maxRetries ?? 2, 5));
  const sleep = opts.sleepImpl ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await fetchImpl(url, { ...init, redirect: "error", signal: AbortSignal.timeout(opts.timeoutMs) });
      const method = (init.method ?? "GET").toUpperCase();
      const retryable = response.status === 429
        || (response.status >= 500 && (method === "GET" || method === "HEAD"));
      if (retryable && attempt < maxRetries) {
        const retryAfter = Number(response.headers.get("retry-after") ?? "");
        const delay = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 5000) : Math.min(250 * 2 ** attempt, 4000);
        await response.text().catch(() => "");
        await sleep(delay);
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      const method = (init.method ?? "GET").toUpperCase();
      if (attempt >= maxRetries || (method !== "GET" && method !== "HEAD")) throw error;
      await sleep(Math.min(250 * 2 ** attempt, 4000));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("provider fetch failed");
}

function settleCost(header: string | null, descriptor: VerifiedModelDescriptor | undefined,
  usage: { promptTokens: number; completionTokens: number }): { cents: number; source: CostSource } {
  if (header !== null && /^\d+$/.test(header.trim())) {
    return { cents: Number(header.trim()), source: "provider_reported" };
  }
  if (descriptor?.verifiedFree && descriptor.maxCostCentsPerCall === 0) return { cents: 0, source: "verified_free" };
  if (descriptor?.inputCentsPer1kTokens !== undefined && descriptor.outputCentsPer1kTokens !== undefined
      && (usage.promptTokens > 0 || usage.completionTokens > 0)) {
    return { cents: Math.max(1, Math.ceil((usage.promptTokens * descriptor.inputCentsPer1kTokens
      + usage.completionTokens * descriptor.outputCentsPer1kTokens) / 1000)), source: "usage_priced" };
  }
  if (descriptor && descriptor.maxCostCentsPerCall > 0) {
    return { cents: descriptor.maxCostCentsPerCall, source: "conservative_estimate" };
  }
  // Unknown cost: surface as conservative estimate of 0 only with explicit source;
  // ModelGateway.settleCost rejects this for paid/unknown routes (B-007).
  return { cents: 0, source: "conservative_estimate" };
}

/**
 * Prompt 05 Sections 6, 11–14: Real HTTP adapter for OmniRoute OpenAI-compatible gateway.
 * Fails closed when unconfigured; never fabricates responses or balances.
 */
export class OmniRouteHttpAdapter implements ModelProviderAdapter {
  public readonly provider = "omniroute";
  private readonly baseUrl: string | undefined;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private models: readonly VerifiedModelDescriptor[];
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly sleepImpl: ((ms: number) => Promise<void>) | undefined;

  public constructor(config: OmniRouteAdapterConfig) {
    this.baseUrl = config.baseUrl ? normalizeBaseUrl(config.baseUrl, "omniroute") : undefined;
    this.apiKey = config.apiKey?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.maxRetries = config.maxRetries ?? 2;
    this.sleepImpl = config.sleepImpl;
    this.models = config.verifiedModels ?? [];
  }

  public isConfigured(): boolean {
    return Boolean(this.baseUrl && this.apiKey);
  }

  public listVerifiedModels(): readonly VerifiedModelDescriptor[] {
    return this.models;
  }

  public setVerifiedModels(models: readonly VerifiedModelDescriptor[]): void {
    this.models = models;
  }

  public async healthCheck(): Promise<{ healthy: boolean; reason?: string }> {
    if (!this.baseUrl || !this.apiKey) {
      return { healthy: false, reason: "OMNIROUTE_BASE_URL or OMNIROUTE_API_KEY not configured" };
    }
    try {
      const response = await fetchWithBoundedRetry(this.fetchImpl, `${this.baseUrl}/models`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: "application/json",
        },
      }, { timeoutMs: this.timeoutMs, maxRetries: this.maxRetries, ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}) });
      if (!response.ok) {
        return { healthy: false, reason: `HTTP ${response.status}` };
      }
      return { healthy: true };
    } catch (error) {
      return {
        healthy: false,
        reason: error instanceof Error ? error.message : "Network error",
      };
    }
  }

  public async discoverModels(): Promise<string[]> {
    if (!this.baseUrl || !this.apiKey) {
      throw new PolicyBlockedError(
        "OmniRoute adapter is not configured (OMNIROUTE_BASE_URL / OMNIROUTE_API_KEY missing)",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    const response = await fetchWithBoundedRetry(this.fetchImpl, `${this.baseUrl}/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: "application/json",
      },
    }, { timeoutMs: this.timeoutMs, maxRetries: this.maxRetries, ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}) });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw classifyHttpFailure("omniroute", response.status, body.slice(0, 200));
    }
    const payload = (await response.json()) as { data?: Array<{ id?: string }> };
    return (payload.data ?? [])
      .map((item) => item.id)
      .filter((id): id is string => typeof id === "string" && id.trim().length > 0);
  }

  public async invoke(request: {
    modelId: string;
    prompt: string;
    maxOutputTokens: number;
    idempotencyKey: string;
  }): Promise<HttpProviderInvocationResult> {
    if (!this.baseUrl || !this.apiKey) {
      throw new PolicyBlockedError(
        "OmniRoute adapter is not configured (OMNIROUTE_BASE_URL / OMNIROUTE_API_KEY missing)",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    const response = await fetchWithBoundedRetry(this.fetchImpl, `${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Idempotency-Key": request.idempotencyKey,
      },
      body: JSON.stringify({
        model: request.modelId,
        max_tokens: request.maxOutputTokens,
        messages: [{ role: "user", content: request.prompt }],
      }),
    }, { timeoutMs: this.timeoutMs, maxRetries: this.maxRetries, ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}) });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw classifyHttpFailure("omniroute", response.status, detail.slice(0, 240));
    }

    const payload = (await response.json()) as {
      id?: string;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
      };
    };

    const text = payload.choices?.[0]?.message?.content;
    if (typeof text !== "string") {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: 502,
        message: "OmniRoute returned malformed completion payload without message content",
      });
    }

    const descriptor = this.models.find((m) => m.modelId === request.modelId);
    const usage = {
      promptTokens: Number(payload.usage?.prompt_tokens ?? 0),
      completionTokens: Number(payload.usage?.completion_tokens ?? 0),
    };
    const settled = settleCost(response.headers.get("x-omniroute-cost-cents"), descriptor, usage);
    return {
      text,
      actualCostCents: settled.cents,
      costSource: settled.source,
      usage: {
        ...usage,
        cachedReadTokens: Number(payload.usage?.prompt_tokens_details?.cached_tokens ?? 0),
        cachedWriteTokens: 0,
      },
      providerRequestId: typeof payload.id === "string" ? payload.id : null,
    };
  }

  public async embed(input: string, modelId = "text-embedding-3-small"): Promise<number[]> {
    if (!this.baseUrl || !this.apiKey) {
      throw new PolicyBlockedError(
        "OmniRoute embedding transport is not configured",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    if (!input.trim()) {
      throw new ValidationError("Embedding input must be non-empty");
    }
    const response = await fetchWithBoundedRetry(this.fetchImpl, `${this.baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ model: modelId, input: input.trim() }),
    }, { timeoutMs: this.timeoutMs, maxRetries: this.maxRetries, ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}) });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw classifyHttpFailure("omniroute", response.status, detail.slice(0, 240));
    }
    const payload = (await response.json()) as {
      data?: Array<{ embedding?: number[] }>;
    };
    const vector = payload.data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.length === 0 || !vector.every((n) => typeof n === "number" && Number.isFinite(n))) {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: 502,
        message: "OmniRoute returned malformed embedding vector",
      });
    }
    return vector;
  }
}

/**
 * Prompt 05 Sections 5, 17–21: Real HTTP adapter for Neokens (Claude Strategic Intelligence).
 * Supports both native Anthropic Messages API (with ephemeral prompt caching) and OpenAI-compatible endpoints.
 */
export class NeokensHttpAdapter implements ModelProviderAdapter {
  public readonly provider = "neokens";
  private readonly baseUrl: string | undefined;
  private readonly apiKey: string | undefined;
  private readonly protocol: "anthropic" | "openai_compatible";
  private readonly timeoutMs: number;
  private models: readonly VerifiedModelDescriptor[];
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly sleepImpl: ((ms: number) => Promise<void>) | undefined;

  public constructor(config: NeokensAdapterConfig) {
    this.baseUrl = config.baseUrl ? normalizeBaseUrl(config.baseUrl, "neokens") : undefined;
    this.apiKey = config.apiKey?.trim() || undefined;
    this.protocol = config.protocol ?? "anthropic";
    this.timeoutMs = config.timeoutMs ?? 45_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.maxRetries = config.maxRetries ?? 2;
    this.sleepImpl = config.sleepImpl;
    this.models = config.verifiedModels ?? [];
  }

  public isConfigured(): boolean {
    return Boolean(this.baseUrl && this.apiKey);
  }

  public listVerifiedModels(): readonly VerifiedModelDescriptor[] {
    return this.models;
  }

  public setVerifiedModels(models: readonly VerifiedModelDescriptor[]): void {
    this.models = models;
  }

  public async healthCheck(): Promise<{ healthy: boolean; reason?: string }> {
    if (!this.baseUrl || !this.apiKey) {
      return { healthy: false, reason: "NEOKENS_BASE_URL or NEOKENS_API_KEY not configured" };
    }
    try {
      const response = await fetchWithBoundedRetry(this.fetchImpl, `${this.baseUrl}/models`, {
        method: "GET",
        headers:
          this.protocol === "anthropic"
            ? { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01" }
            : { Authorization: `Bearer ${this.apiKey}` },
      }, { timeoutMs: this.timeoutMs, maxRetries: this.maxRetries, ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}) });
      if (!response.ok) {
        return { healthy: false, reason: `HTTP ${response.status}` };
      }
      return { healthy: true };
    } catch (error) {
      return {
        healthy: false,
        reason: error instanceof Error ? error.message : "Network error",
      };
    }
  }

  public async discoverModels(): Promise<string[]> {
    if (!this.baseUrl || !this.apiKey) {
      throw new PolicyBlockedError(
        "Neokens adapter is not configured (NEOKENS_BASE_URL / NEOKENS_API_KEY missing)",
        "TRANSPORT_UNCONFIGURED", 503);
    }
    const headers: Record<string, string> = this.protocol === "anthropic"
      ? { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01", Accept: "application/json" }
      : { Authorization: `Bearer ${this.apiKey}`, Accept: "application/json" };
    const response = await fetchWithBoundedRetry(this.fetchImpl, `${this.baseUrl}/models`, {
      method: "GET", headers,
    }, { timeoutMs: this.timeoutMs, maxRetries: this.maxRetries,
      ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}) });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw classifyHttpFailure("neokens", response.status, body.slice(0, 200));
    }
    const payload = await response.json() as { data?: Array<{ id?: string }> };
    return (payload.data ?? []).map((m) => String(m.id ?? "")).filter(Boolean).slice(0, 500);
  }

  public async invoke(request: {
    modelId: string;
    prompt: string;
    maxOutputTokens: number;
    idempotencyKey: string;
    systemPrompt?: string;
    enablePromptCache?: boolean;
  }): Promise<HttpProviderInvocationResult> {
    if (!this.baseUrl || !this.apiKey) {
      throw new PolicyBlockedError(
        "Neokens adapter is not configured (NEOKENS_BASE_URL / NEOKENS_API_KEY missing)",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }

    const descriptor = this.models.find((m) => m.modelId === request.modelId);

    if (this.protocol === "anthropic") {
      const systemBlock = request.systemPrompt
        ? [
            {
              type: "text",
              text: request.systemPrompt,
              ...(request.enablePromptCache ? { cache_control: { type: "ephemeral" } } : {}),
            },
          ]
        : undefined;

      const response = await fetchWithBoundedRetry(this.fetchImpl, `${this.baseUrl}/messages`, {
        method: "POST",
        headers: {
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
          "Content-Type": "application/json",
          "Idempotency-Key": request.idempotencyKey,
        },
        body: JSON.stringify({
          model: request.modelId,
          max_tokens: request.maxOutputTokens,
          ...(systemBlock ? { system: systemBlock } : {}),
          messages: [{ role: "user", content: request.prompt }],
        }),
      }, { timeoutMs: this.timeoutMs, maxRetries: this.maxRetries, ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}) });

      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw classifyHttpFailure("neokens", response.status, detail.slice(0, 240));
      }

      const payload = (await response.json()) as {
        id?: string;
        content?: Array<{ type?: string; text?: string }>;
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          cache_read_input_tokens?: number;
          cache_creation_input_tokens?: number;
        };
      };

      const text = (payload.content ?? [])
        .filter((b) => b.type === "text" && typeof b.text === "string")
        .map((b) => b.text)
        .join("\n");

      if (!text) {
        throw new AppError({
          code: "INTERNAL_ERROR",
          statusCode: 502,
          message: "Neokens returned empty text content from Messages API",
        });
      }

      const settled = settleCost(response.headers.get("x-neokens-cost-cents"), descriptor, {
        promptTokens: Number(payload.usage?.input_tokens ?? 0),
        completionTokens: Number(payload.usage?.output_tokens ?? 0),
      });
      return {
        text,
        actualCostCents: settled.cents,
        costSource: settled.source,
        usage: {
          promptTokens: Number(payload.usage?.input_tokens ?? 0),
          completionTokens: Number(payload.usage?.output_tokens ?? 0),
          cachedReadTokens: Number(payload.usage?.cache_read_input_tokens ?? 0),
          cachedWriteTokens: Number(payload.usage?.cache_creation_input_tokens ?? 0),
        },
        providerRequestId: typeof payload.id === "string" ? payload.id : null,
      };
    }

    const response = await fetchWithBoundedRetry(this.fetchImpl, `${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": request.idempotencyKey,
      },
      body: JSON.stringify({
        model: request.modelId,
        max_tokens: request.maxOutputTokens,
        messages: [
          ...(request.systemPrompt ? [{ role: "system", content: request.systemPrompt }] : []),
          { role: "user", content: request.prompt },
        ],
      }),
    }, { timeoutMs: this.timeoutMs, maxRetries: this.maxRetries, ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}) });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw classifyHttpFailure("neokens", response.status, detail.slice(0, 240));
    }

    const payload = (await response.json()) as {
      id?: string;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = payload.choices?.[0]?.message?.content;
    if (typeof text !== "string") {
      throw new AppError({
        code: "INTERNAL_ERROR",
        statusCode: 502,
        message: "Neokens returned malformed OpenAI-compatible payload",
      });
    }

    const settled = settleCost(response.headers.get("x-neokens-cost-cents"), descriptor, {
      promptTokens: Number(payload.usage?.prompt_tokens ?? 0),
      completionTokens: Number(payload.usage?.completion_tokens ?? 0),
    });
    return {
      text,
      actualCostCents: settled.cents,
      costSource: settled.source,
      usage: {
        promptTokens: Number(payload.usage?.prompt_tokens ?? 0),
        completionTokens: Number(payload.usage?.completion_tokens ?? 0),
        cachedReadTokens: 0,
        cachedWriteTokens: 0,
      },
      providerRequestId: typeof payload.id === "string" ? payload.id : null,
    };
  }
}

export interface DirectProviderAdapterConfig {
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  verifiedModels?: readonly VerifiedModelDescriptor[];
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  sleepImpl?: (ms: number) => Promise<void>;
}

/**
 * B-002 direct OpenAI-compatible adapter (also usable for any operator-
 * configured OpenAI-compatible endpoint). Fail-closed: no key, no verified
 * catalog entry for the requested model, or malformed payload = no result.
 * The catalog is operator-supplied; discovery only intersects it, the
 * adapter never invents routable models.
 */
export class OpenAiCompatibleHttpAdapter implements ModelProviderAdapter {
  public readonly provider: string;
  private readonly baseUrl: string | undefined;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private models: readonly VerifiedModelDescriptor[];
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly sleepImpl: ((ms: number) => Promise<void>) | undefined;

  public constructor(config: DirectProviderAdapterConfig) {
    this.provider = (config.provider ?? "openai").trim() || "openai";
    this.baseUrl = config.baseUrl ? normalizeBaseUrl(config.baseUrl, this.provider) : undefined;
    this.apiKey = config.apiKey?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.maxRetries = config.maxRetries ?? 2;
    this.sleepImpl = config.sleepImpl;
    this.models = config.verifiedModels ?? [];
  }

  public isConfigured(): boolean { return Boolean(this.baseUrl && this.apiKey); }
  public listVerifiedModels(): readonly VerifiedModelDescriptor[] { return this.models; }
  public setVerifiedModels(models: readonly VerifiedModelDescriptor[]): void { this.models = models; }

  private requireConfigured(): { baseUrl: string; apiKey: string } {
    if (!this.baseUrl || !this.apiKey) {
      throw new PolicyBlockedError(
        `${this.provider} adapter is not configured (base URL / API key missing)`,
        "TRANSPORT_UNCONFIGURED", 503);
    }
    return { baseUrl: this.baseUrl, apiKey: this.apiKey };
  }

  public async healthCheck(): Promise<{ healthy: boolean; reason?: string }> {
    if (!this.isConfigured()) return { healthy: false, reason: `${this.provider} not configured` };
    try {
      const ids = await this.discoverModels();
      return { healthy: ids.length > 0, ...(ids.length ? {} : { reason: "empty model discovery" }) };
    } catch (error) {
      return { healthy: false, reason: error instanceof Error ? error.message : "network error" };
    }
  }

  public async discoverModels(): Promise<string[]> {
    const { baseUrl, apiKey } = this.requireConfigured();
    const response = await fetchWithBoundedRetry(this.fetchImpl, `${baseUrl}/models`, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    }, { timeoutMs: this.timeoutMs, maxRetries: this.maxRetries,
      ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}) });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw classifyHttpFailure(this.provider, response.status, body.slice(0, 200));
    }
    const payload = await response.json() as { data?: Array<{ id?: string }> };
    return (payload.data ?? []).map((m) => String(m.id ?? "")).filter(Boolean).slice(0, 500);
  }

  public async invoke(request: {
    modelId: string; prompt: string; maxOutputTokens: number; idempotencyKey: string;
  }): Promise<HttpProviderInvocationResult> {
    const { baseUrl, apiKey } = this.requireConfigured();
    const descriptor = this.models.find((m) => m.modelId === request.modelId && m.catalogueVerified);
    if (!descriptor) {
      throw new PolicyBlockedError(
        `${this.provider} model "${request.modelId}" is not in the verified catalog; fail-closed`,
        "TRANSPORT_UNCONFIGURED", 503);
    }
    const response = await fetchWithBoundedRetry(this.fetchImpl, `${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json",
        Accept: "application/json", "Idempotency-Key": request.idempotencyKey },
      body: JSON.stringify({ model: request.modelId, max_tokens: request.maxOutputTokens,
        messages: [{ role: "user", content: request.prompt }] }),
    }, { timeoutMs: this.timeoutMs, maxRetries: this.maxRetries,
      ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}) });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw classifyHttpFailure(this.provider, response.status, detail.slice(0, 240));
    }
    const payload = await response.json() as {
      id?: string; choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = payload.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502,
        message: `${this.provider} returned malformed/empty completion` });
    }
    const usage = { promptTokens: Number(payload.usage?.prompt_tokens ?? 0),
      completionTokens: Number(payload.usage?.completion_tokens ?? 0) };
    const settled = settleCost(response.headers.get(`x-${this.provider}-cost-cents`), descriptor, usage);
    return { text, actualCostCents: settled.cents, costSource: settled.source,
      usage: { ...usage, cachedReadTokens: 0, cachedWriteTokens: 0 },
      providerRequestId: typeof payload.id === "string" ? payload.id : null };
  }
}

/**
 * B-002 direct Claude (Anthropic Messages) adapter. Same fail-closed
 * catalog contract as the OpenAI-compatible adapter; distinct from the
 * Neokens relay so each route's cost/budget identity stays separate.
 */
export class ClaudeHttpAdapter implements ModelProviderAdapter {
  public readonly provider = "claude";
  private readonly baseUrl: string | undefined;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private models: readonly VerifiedModelDescriptor[];
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly sleepImpl: ((ms: number) => Promise<void>) | undefined;

  public constructor(config: Omit<DirectProviderAdapterConfig, "provider">) {
    this.baseUrl = config.baseUrl ? normalizeBaseUrl(config.baseUrl, "claude") : undefined;
    this.apiKey = config.apiKey?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 45_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.maxRetries = config.maxRetries ?? 2;
    this.sleepImpl = config.sleepImpl;
    this.models = config.verifiedModels ?? [];
  }

  public isConfigured(): boolean { return Boolean(this.baseUrl && this.apiKey); }
  public listVerifiedModels(): readonly VerifiedModelDescriptor[] { return this.models; }
  public setVerifiedModels(models: readonly VerifiedModelDescriptor[]): void { this.models = models; }

  private requireConfigured(): { baseUrl: string; apiKey: string } {
    if (!this.baseUrl || !this.apiKey) {
      throw new PolicyBlockedError(
        "claude adapter is not configured (ANTHROPIC_BASE_URL / ANTHROPIC_API_KEY missing)",
        "TRANSPORT_UNCONFIGURED", 503);
    }
    return { baseUrl: this.baseUrl, apiKey: this.apiKey };
  }

  private headers(apiKey: string): Record<string, string> {
    return { "x-api-key": apiKey, "anthropic-version": "2023-06-01", Accept: "application/json" };
  }

  public async healthCheck(): Promise<{ healthy: boolean; reason?: string }> {
    if (!this.isConfigured()) return { healthy: false, reason: "claude not configured" };
    try {
      const ids = await this.discoverModels();
      return { healthy: ids.length > 0, ...(ids.length ? {} : { reason: "empty model discovery" }) };
    } catch (error) {
      return { healthy: false, reason: error instanceof Error ? error.message : "network error" };
    }
  }

  public async discoverModels(): Promise<string[]> {
    const { baseUrl, apiKey } = this.requireConfigured();
    const response = await fetchWithBoundedRetry(this.fetchImpl, `${baseUrl}/models`, {
      method: "GET", headers: this.headers(apiKey),
    }, { timeoutMs: this.timeoutMs, maxRetries: this.maxRetries,
      ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}) });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw classifyHttpFailure("claude", response.status, body.slice(0, 200));
    }
    const payload = await response.json() as { data?: Array<{ id?: string }> };
    return (payload.data ?? []).map((m) => String(m.id ?? "")).filter(Boolean).slice(0, 500);
  }

  public async invoke(request: {
    modelId: string; prompt: string; maxOutputTokens: number; idempotencyKey: string;
  }): Promise<HttpProviderInvocationResult> {
    const { baseUrl, apiKey } = this.requireConfigured();
    const descriptor = this.models.find((m) => m.modelId === request.modelId && m.catalogueVerified);
    if (!descriptor) {
      throw new PolicyBlockedError(
        `claude model "${request.modelId}" is not in the verified catalog; fail-closed`,
        "TRANSPORT_UNCONFIGURED", 503);
    }
    const response = await fetchWithBoundedRetry(this.fetchImpl, `${baseUrl}/messages`, {
      method: "POST",
      headers: { ...this.headers(apiKey), "Content-Type": "application/json",
        "Idempotency-Key": request.idempotencyKey },
      body: JSON.stringify({ model: request.modelId, max_tokens: request.maxOutputTokens,
        messages: [{ role: "user", content: request.prompt }] }),
    }, { timeoutMs: this.timeoutMs, maxRetries: this.maxRetries,
      ...(this.sleepImpl ? { sleepImpl: this.sleepImpl } : {}) });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw classifyHttpFailure("claude", response.status, detail.slice(0, 240));
    }
    const payload = await response.json() as {
      id?: string; content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number;
        cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
    };
    const text = (payload.content ?? [])
      .filter((b) => b.type === "text" && typeof b.text === "string")
      .map((b) => b.text).join("\n");
    if (!text.trim()) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502,
        message: "claude returned empty text content" });
    }
    const usage = { promptTokens: Number(payload.usage?.input_tokens ?? 0),
      completionTokens: Number(payload.usage?.output_tokens ?? 0) };
    const settled = settleCost(response.headers.get("x-claude-cost-cents"), descriptor, usage);
    return { text, actualCostCents: settled.cents, costSource: settled.source,
      usage: { ...usage,
        cachedReadTokens: Number(payload.usage?.cache_read_input_tokens ?? 0),
        cachedWriteTokens: Number(payload.usage?.cache_creation_input_tokens ?? 0) },
      providerRequestId: typeof payload.id === "string" ? payload.id : null };
  }
}
