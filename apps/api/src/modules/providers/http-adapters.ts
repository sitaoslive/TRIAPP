import {
  AppError,
  AuthorizationError,
  BudgetPolicyError,
  PolicyBlockedError,
  ValidationError,
} from "../../errors/app-error.js";
import { NeokensCatalogue, type CatalogueSnapshot, type NeokensModelPolicy } from "./neokens-catalogue.js";
import type { ModelProviderAdapter, VerifiedModelDescriptor } from "./model-gateway.js";
import type { OmniFreePolicy } from "./omniroute-free-policy.js";
import { UnexpectedFreeChargeError } from "./model-gateway.js";

export interface ProviderUsageMetrics {
  promptTokens: number;
  completionTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
}

export interface HttpProviderInvocationResult {
  text: string;
  actualCostCents: number;
  usage: ProviderUsageMetrics;
  providerRequestId: string | null;
}

export interface OmniRouteAdapterConfig {
  freePolicies?: readonly OmniFreePolicy[];
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  verifiedModels?: readonly VerifiedModelDescriptor[];
  fetchImpl?: typeof fetch;
}

export interface NeokensAdapterConfig {
  reviewedPolicies?: readonly NeokensModelPolicy[];
  baseUrl?: string;
  apiKey?: string;
  protocol?: "anthropic" | "openai_compatible";
  timeoutMs?: number;
  verifiedModels?: readonly VerifiedModelDescriptor[];
  fetchImpl?: typeof fetch;
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
    throw new ValidationError("Provider baseUrl must start with http:// or https://");
  }
  return trimmed;
}

// Estimated ceilings are not evidence of actual provider charges. Missing or
// invalid cost data must leave the financial reservation held for reconciliation.
function requireActualCost(response: Response, header: string): number {
  const raw = response.headers.get(header)?.trim();
  const cents = raw && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new BudgetPolicyError("Provider actual cost unavailable; reconciliation required", "UNKNOWN_COST_BLOCKED");
  }
  return cents;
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

/**
 * Prompt 05 Sections 6, 11–14: Real HTTP adapter for OmniRoute OpenAI-compatible gateway.
 * Fails closed when unconfigured; never fabricates responses or balances.
 */
export class OmniRouteHttpAdapter implements ModelProviderAdapter {
  public readonly provider = "omniroute";
  private readonly freePolicies: readonly OmniFreePolicy[] | undefined;
  private readonly freeCatalogue: NeokensCatalogue | undefined;
  private readonly baseUrl: string | undefined;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private readonly models: readonly VerifiedModelDescriptor[];
  private readonly fetchImpl: typeof fetch;

  public constructor(config: OmniRouteAdapterConfig) {
    this.baseUrl = config.baseUrl ? normalizeBaseUrl(config.baseUrl) : undefined;
    this.apiKey = config.apiKey?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.models = config.verifiedModels ?? [];
    this.freePolicies = config.freePolicies;
    if (config.freePolicies) {
      if (config.freePolicies.length && this.baseUrl) {
        const url = new URL(this.baseUrl);
        if (url.username || url.password || url.search || url.hash || url.pathname !== "/v1" || (url.protocol !== "https:" && !["localhost","127.0.0.1","[::1]"].includes(url.hostname))) throw new ValidationError("Free OmniRoute must use HTTPS or a loopback /v1 endpoint");
      }
      this.freeCatalogue = new NeokensCatalogue(async () => ({data:(await this.discoverModels()).map(id=>({id}))}), config.freePolicies.map(p=>({...p, maxCostCentsPerCall:0, usdMicrosPerMillionTokens:0, supportsTools:false, supportsStructuredOutput:false})),300000,()=>Date.now(),"omniroute");
    }
  }

  public isConfigured(): boolean {
    return Boolean(this.baseUrl && this.apiKey);
  }

  public listVerifiedModels(): readonly VerifiedModelDescriptor[] {
    return this.freeCatalogue ? this.freeCatalogue.verifiedModels() : this.models;
  }

  public async refreshModels(): Promise<CatalogueSnapshot | undefined> { return this.freeCatalogue?.refresh(); }

  public async invokeFree(request: {modelId:string;prompt:string;maxOutputTokens:number;idempotencyKey:string}): Promise<{text:string;actualCostCents:number|null}> {
    const policy=this.freePolicies?.find(p=>p.modelId===request.modelId);
    if (!this.baseUrl || !this.apiKey || !policy || !this.listVerifiedModels().some(m=>m.modelId===request.modelId && m.freeOnly)) throw new PolicyBlockedError("Free OmniRoute route is not reviewed and available", "TRANSPORT_UNCONFIGURED",503);
    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {method:"POST",headers:{Authorization:`Bearer ${this.apiKey}`,"Content-Type":"application/json","Idempotency-Key":request.idempotencyKey},body:JSON.stringify({model:request.modelId,max_tokens:request.maxOutputTokens,messages:[{role:"user",content:request.prompt}]}),redirect:"error",signal:AbortSignal.timeout(this.timeoutMs)});
    const cost=response.headers.get("x-omniroute-cost-cents");
    if (cost!==null && !/^0+$/.test(cost.trim())) throw new UnexpectedFreeChargeError();
    if (!response.ok) throw classifyHttpFailure("omniroute",response.status,"Free provider request failed");
    const payload=await response.json() as {model?:string;choices?:Array<{message?:{content?:string}}>};
    const text=payload.choices?.[0]?.message?.content;
    if (payload.model!==policy.responseModelId || typeof text!=="string" || !text.trim()) throw new PolicyBlockedError("Free provider model identity or response not verified", "TRANSPORT_UNCONFIGURED",502);
    return {text,actualCostCents:cost===null?null:0};
  }

  public async healthCheck(): Promise<{ healthy: boolean; reason?: string }> {
    if (!this.baseUrl || !this.apiKey) {
      return { healthy: false, reason: "OMNIROUTE_BASE_URL or OMNIROUTE_API_KEY not configured" };
    }
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/models`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: "application/json",
        },
        redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
      });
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
    const response = await this.fetchImpl(`${this.baseUrl}/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: "application/json",
      },
      redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw classifyHttpFailure("omniroute", response.status, "Catalogue request failed");
    }
    const body = await response.text();
    if (Buffer.byteLength(body)>2000000) throw new ValidationError("OmniRoute catalogue too large");
    const payload = JSON.parse(body) as { data?: Array<{ id?: string }> };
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
    if (this.freePolicies) throw new PolicyBlockedError("Use the governed free-only OmniRoute lane","TRANSPORT_UNCONFIGURED",503);
    if (!this.baseUrl || !this.apiKey) {
      throw new PolicyBlockedError(
        "OmniRoute adapter is not configured (OMNIROUTE_BASE_URL / OMNIROUTE_API_KEY missing)",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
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
      redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
    });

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

    const actualCostCents = requireActualCost(response, "x-omniroute-cost-cents");

    return {
      text,
      actualCostCents,
      usage: {
        promptTokens: Number(payload.usage?.prompt_tokens ?? 0),
        completionTokens: Number(payload.usage?.completion_tokens ?? 0),
        cachedReadTokens: Number(payload.usage?.prompt_tokens_details?.cached_tokens ?? 0),
        cachedWriteTokens: 0,
      },
      providerRequestId: typeof payload.id === "string" ? payload.id : null,
    };
  }

  public async embed(input: string, modelId = "text-embedding-3-small"): Promise<number[]> {
    if (this.freePolicies) throw new PolicyBlockedError("Embeddings require a separately reviewed policy","TRANSPORT_UNCONFIGURED",503);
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
    const response = await this.fetchImpl(`${this.baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ model: modelId, input: input.trim() }),
      redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
    });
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
  private readonly models: readonly VerifiedModelDescriptor[];
  private readonly fetchImpl: typeof fetch;
  private readonly catalogue: NeokensCatalogue | undefined;

  public constructor(config: NeokensAdapterConfig) {
    this.baseUrl = config.baseUrl ? normalizeBaseUrl(config.baseUrl) : undefined;
    this.apiKey = config.apiKey?.trim() || undefined;
    this.protocol = config.protocol ?? "anthropic";
    this.timeoutMs = config.timeoutMs ?? 45_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.models = config.verifiedModels ?? [];
    if (config.reviewedPolicies) this.catalogue = new NeokensCatalogue(() => this.fetchCatalogue(), config.reviewedPolicies);
  }

  public isConfigured(): boolean {
    return Boolean(this.baseUrl && this.apiKey);
  }

  public listVerifiedModels(): readonly VerifiedModelDescriptor[] {
    return this.catalogue ? this.catalogue.verifiedModels() : this.models;
  }

  public async refreshModels(): Promise<CatalogueSnapshot | undefined> {
    return this.catalogue?.refresh();
  }

  private async fetchCatalogue(): Promise<unknown> {
    if (!this.baseUrl || !this.apiKey) throw new ValidationError("Neokens not configured");
    const response = await this.fetchImpl(`${this.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
      redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new ValidationError("Neokens catalogue request failed");
    const body = await response.text();
    if (Buffer.byteLength(body) > 2000000) throw new ValidationError("Neokens catalogue too large");
    return JSON.parse(body) as unknown;
  }

  public async healthCheck(): Promise<{ healthy: boolean; reason?: string }> {
    if (!this.baseUrl || !this.apiKey) {
      return { healthy: false, reason: "NEOKENS_BASE_URL or NEOKENS_API_KEY not configured" };
    }
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/models`, {
        method: "GET",
        headers:
          this.protocol === "anthropic"
            ? { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01" }
            : { Authorization: `Bearer ${this.apiKey}` },
        redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
      });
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

    if (this.catalogue && !this.catalogue.verifiedModels().some(m => m.modelId === request.modelId)) {
      throw new PolicyBlockedError("Neokens model is not currently reviewed and available", "TRANSPORT_UNCONFIGURED", 503);
    }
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

      const response = await this.fetchImpl(`${this.baseUrl}/messages`, {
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
        redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        throw classifyHttpFailure("neokens", response.status, "Provider request failed");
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

      const actualCostCents = requireActualCost(response, "x-neokens-cost-cents");

      return {
        text,
        actualCostCents,
        usage: {
          promptTokens: Number(payload.usage?.input_tokens ?? 0),
          completionTokens: Number(payload.usage?.output_tokens ?? 0),
          cachedReadTokens: Number(payload.usage?.cache_read_input_tokens ?? 0),
          cachedWriteTokens: Number(payload.usage?.cache_creation_input_tokens ?? 0),
        },
        providerRequestId: typeof payload.id === "string" ? payload.id : null,
      };
    }

    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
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
      redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      throw classifyHttpFailure("neokens", response.status, "Provider request failed");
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

    const actualCostCents = requireActualCost(response, "x-neokens-cost-cents");

    return {
      text,
      actualCostCents,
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
