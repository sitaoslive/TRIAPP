import { randomUUID } from "node:crypto";
import { BudgetPolicyError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { Logger } from "../../logging/logger.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import { isAmbiguousProviderOutcome, type FinancialGovernor } from "../financial/financial-governor.js";

export type ModelTaskTier = "routine" | "standard" | "reasoning";
export type CostSource = "provider_reported" | "usage_priced" | "conservative_estimate" | "verified_free";

export interface VerifiedModelDescriptor {
  provider: string;
  modelId: string;
  tier: ModelTaskTier;
  supportsTools: boolean;
  supportsStructuredOutput: boolean;
  /** C-014: operator-verified vision capability (showroom photo path). */
  supportsVision?: boolean;
  maxCostCentsPerCall: number;
  catalogueVerified: boolean;
  /** True only when operator verified a genuinely free quota/local route. */
  verifiedFree?: boolean;
  inputCentsPer1kTokens?: number;
  outputCentsPer1kTokens?: number;
  contextWindow?: number;
  billingCategory?: string;
}

export interface ModelInvokeResult {
  text: string;
  actualCostCents: number;
  costSource?: CostSource;
  usage?: { promptTokens: number; completionTokens: number };
  providerRequestId?: string | null;
}

export interface ModelProviderAdapter {
  readonly provider: string;
  healthCheck(): Promise<{ healthy: boolean; reason?: string }>;
  listVerifiedModels(): readonly VerifiedModelDescriptor[];
  /** Optional live catalog discovery used to verify operator catalogs. */
  discoverModels?(): Promise<string[]>;
  setVerifiedModels?(models: readonly VerifiedModelDescriptor[]): void;
  invoke(request: {
    modelId: string;
    prompt: string;
    maxOutputTokens: number;
    idempotencyKey: string;
    correlationId?: string;
  }): Promise<ModelInvokeResult>;
}

export interface ModelExecutionRequest {
  workspaceId: string;
  idempotencyKey: string;
  tier: ModelTaskTier;
  requireTools?: boolean;
  requireStructuredOutput?: boolean;
  maxCostCents: number;
  maxOutputTokens: number;
  prompt: string;
  prepaidWalletVerified: boolean;
  /** NeoKens paid overflow: never silent, explicit per-request only. */
  neokensExplicitlyAuthorized?: boolean;
  correlationId?: string;
  maxFallbacks?: number;
}

export interface CircuitPersistenceHook {
  onSuccess(provider: string, modelId: string): Promise<void> | void;
  onFailure(provider: string, modelId: string, error: unknown): Promise<void> | void;
  isOpen?(provider: string, modelId: string): Promise<boolean> | boolean;
}


export const BILLING_CATEGORIES = new Set([
  "free_quota", "local", "subscription_allowance", "deterministic", "cached",
  "prepaid_credits", "metered_paid", "promo_credits", "unknown",
]);
/** Cost-class rank: verified-free < self-hosted < included < paid < neokens. */
export function gatewayCostClassRank(m: VerifiedModelDescriptor): number {
  if (m.provider.toLowerCase() === "neokens") return 4;
  if (m.verifiedFree && m.maxCostCentsPerCall === 0 && (m.billingCategory ?? "free_quota") === "free_quota") return 0;
  if (m.billingCategory === "local") return 1;
  if (["subscription_allowance", "deterministic", "cached"].includes(m.billingCategory ?? "")) return 2;
  return 3;
}
/** Routing-policy rejection reason, or null when eligible. */
export function gatewayPolicyRejection(
  m: VerifiedModelDescriptor, opts: { neokensExplicitlyAuthorized?: boolean } = {},
): string | null {
  if (!Number.isSafeInteger(m.maxCostCentsPerCall) || m.maxCostCentsPerCall < 0 || m.maxCostCentsPerCall > 500)
    return "invalid or unknown model cost ceiling";
  if (m.verifiedFree && (m.maxCostCentsPerCall !== 0 ||
      (m.inputCentsPer1kTokens ?? 0) > 0 || (m.outputCentsPer1kTokens ?? 0) > 0 ||
      ["prepaid_credits", "metered_paid", "promo_credits"].includes(m.billingCategory ?? "")))
    return "verifiedFree contradicts cost or billing metadata";
  if (m.billingCategory === "unknown" || (m.billingCategory !== undefined && !BILLING_CATEGORIES.has(m.billingCategory)))
    return `unknown billingCategory ${m.billingCategory}`;
  if (/qwen/i.test(m.modelId)) {
    const exact = m.modelId === "Qwen/Qwen4-35B-A3B" || m.modelId === "Qwen/Qwen4-35B-A3B-FP8";
    if (!exact) return "Qwen substitution rejected; exact Qwen4 only";
    if (!(m.provider.toLowerCase() === "omniroute" && m.verifiedFree && m.maxCostCentsPerCall === 0))
      return "exact Qwen4 only on verified-free OmniRoute route";
  }
  if (m.provider.toLowerCase() === "neokens" && opts.neokensExplicitlyAuthorized !== true)
    return "NeoKens requires explicit per-request authorization";
  return null;
}

/** Parse operator-supplied verified catalog JSON. Never invents models:
 * entries must be explicit and are marked catalogueVerified only here. */
export function parseVerifiedModelCatalog(
  raw: string | undefined,
  provider: string,
): VerifiedModelDescriptor[] {
  if (!raw?.trim()) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch {
    throw new ValidationError(`Verified model catalog for ${provider} is not valid JSON`);
  }
  if (!Array.isArray(parsed)) throw new ValidationError(`Verified model catalog for ${provider} must be a JSON array`);
  const seen = new Set<string>();
  return parsed.slice(0, 100).map((item, i) => {
    if (!item || typeof item !== "object" || Array.isArray(item))
      throw new ValidationError(`Verified model catalog ${provider}[${i}] must be an object`);
    const m = item as Record<string, unknown>;
    const modelId = typeof m.modelId === "string" ? m.modelId.trim() : "";
    const tier = (m.tier ?? "routine") as ModelTaskTier;
    // Never coerce null, false, empty strings or numeric strings into a free quote.
    const maxCost = m.maxCostCentsPerCall;

    if (!modelId || !["routine", "standard", "reasoning"].includes(tier)
      || typeof maxCost !== "number" || !Number.isSafeInteger(maxCost) || maxCost < 0 || maxCost > 500) {
      throw new ValidationError(`Verified model catalog ${provider}[${i}] invalid modelId/tier/maxCostCentsPerCall`);
    }
    if (seen.has(modelId)) {
      throw new ValidationError(`Verified model catalog ${provider}[${i}] duplicates modelId ${modelId}`);
    }
    seen.add(modelId);
    const pricing = [m.inputCentsPer1kTokens, m.outputCentsPer1kTokens];
    if (pricing.some((v) => v !== undefined && (typeof v !== "number" || !Number.isFinite(v) || v < 0))) {
      throw new ValidationError(`Verified model catalog ${provider}[${i}] invalid token pricing`);
    }
    if (m.verifiedFree === true && maxCost > 0) {
      throw new ValidationError(`Verified model catalog ${provider}[${i}] verifiedFree requires maxCostCentsPerCall=0`);
    }
    const billingCategory = m.billingCategory === undefined ? (maxCost === 0 ? "free_quota" : "prepaid_credits") : m.billingCategory;
    if (typeof billingCategory !== "string" || !BILLING_CATEGORIES.has(billingCategory)) {
      throw new ValidationError(`Verified model catalog ${provider}[${i}] unknown billingCategory ${billingCategory}`);
    }
    if (m.verifiedFree === true && (pricing.some(v => typeof v === "number" && v > 0) ||
        ["prepaid_credits", "metered_paid", "promo_credits", "unknown"].includes(billingCategory))) {
      throw new ValidationError(`Verified model catalog ${provider}[${i}] verifiedFree contradicts pricing/billingCategory`);
    }
    return {
      provider, modelId, tier,
      supportsTools: m.supportsTools === true,
      supportsStructuredOutput: m.supportsStructuredOutput === true,
      supportsVision: m.supportsVision === true,
      maxCostCentsPerCall: maxCost,
      catalogueVerified: true,
      verifiedFree: m.verifiedFree === true && maxCost === 0,
      ...(typeof m.inputCentsPer1kTokens === "number" ? { inputCentsPer1kTokens: m.inputCentsPer1kTokens } : {}),
      ...(typeof m.outputCentsPer1kTokens === "number" ? { outputCentsPer1kTokens: m.outputCentsPer1kTokens } : {}),
      ...(typeof m.contextWindow === "number" ? { contextWindow: m.contextWindow } : {}),
      billingCategory,
    };
  });
}

export interface CatalogVerificationState {
  provider: string;
  verification: "discovery_intersected" | "operator_catalog_only" | "discovery_failed" | "not_yet_verified";
  kept: string[];
  dropped: string[];
  verifiedAt: string | null;
}

export class CanonicalModelGateway {
  private readonly adapters = new Map<string, ModelProviderAdapter>();
  /** Operator catalog snapshot per provider: discovery intersects this, so a
   * transient discovery failure (fail-closed, routable catalog cleared) can
   * be restored by a later successful re-verification (B-002). */
  private readonly operatorCatalogs = new Map<string, VerifiedModelDescriptor[]>();
  private readonly verificationStates = new Map<string, CatalogVerificationState>();
  private readonly financial: FinancialGovernor;
  private readonly emergency: EmergencyControlsService;
  private readonly logger: Logger | undefined;
  private readonly circuit: CircuitPersistenceHook | undefined;
  private readonly alertHook: ((kind: string, detail: Record<string, unknown>) => void) | undefined;

  public constructor(deps: {
    financial: FinancialGovernor;
    emergency: EmergencyControlsService;
    logger?: Logger;
    circuit?: CircuitPersistenceHook;
    alertHook?: (kind: string, detail: Record<string, unknown>) => void;
  }) {
    this.financial = deps.financial;
    this.emergency = deps.emergency;
    this.logger = deps.logger;
    this.circuit = deps.circuit;
    this.alertHook = deps.alertHook;
  }

  public registerAdapter(adapter: ModelProviderAdapter): void {
    if (!adapter.provider.trim()) throw new ValidationError("Provider name is required");
    this.adapters.set(adapter.provider, adapter);
    this.operatorCatalogs.set(adapter.provider, [...adapter.listVerifiedModels()]);
    this.verificationStates.set(adapter.provider, {
      provider: adapter.provider, verification: "not_yet_verified",
      kept: adapter.listVerifiedModels().map((m) => m.modelId), dropped: [], verifiedAt: null,
    });
  }

  public catalogVerificationStates(): CatalogVerificationState[] {
    return [...this.verificationStates.values()];
  }

  /**
   * Verify operator catalogs against live provider discovery (B-002): models
   * the provider does not list are dropped from the adapter catalog (never
   * routed). Adapters without discovery keep operator catalog but are
   * reported as unverified-by-discovery. No discovery call is made for
   * unconfigured adapters (they are not registered).
   */
  public async verifyCatalogAgainstDiscovery(now = new Date()): Promise<CatalogVerificationState[]> {
    const report: CatalogVerificationState[] = [];
    for (const adapter of this.adapters.values()) {
      const catalog = this.operatorCatalogs.get(adapter.provider) ?? [...adapter.listVerifiedModels()];
      if (!adapter.discoverModels) {
        adapter.setVerifiedModels?.(catalog);
        const state: CatalogVerificationState = { provider: adapter.provider,
          kept: catalog.map((m) => m.modelId), dropped: [],
          verification: "operator_catalog_only", verifiedAt: now.toISOString() };
        this.verificationStates.set(adapter.provider, state);
        report.push(state);
        continue;
      }
      try {
        const discovered = new Set(await adapter.discoverModels());
        const kept = catalog.filter((m) => discovered.has(m.modelId));
        const dropped = catalog.filter((m) => !discovered.has(m.modelId)).map((m) => m.modelId);
        adapter.setVerifiedModels?.(kept);
        const state: CatalogVerificationState = { provider: adapter.provider,
          kept: kept.map((m) => m.modelId), dropped,
          verification: "discovery_intersected", verifiedAt: now.toISOString() };
        this.verificationStates.set(adapter.provider, state);
        report.push(state);
      } catch {
        // Discovery failure: fail closed by clearing the routable catalog.
        // The operator snapshot is retained for a later re-verification.
        adapter.setVerifiedModels?.([]);
        const state: CatalogVerificationState = { provider: adapter.provider, kept: [],
          dropped: catalog.map((m) => m.modelId),
          verification: "discovery_failed", verifiedAt: now.toISOString() };
        this.verificationStates.set(adapter.provider, state);
        report.push(state);
      }
    }
    return report;
  }

  public listVerifiedModels(): VerifiedModelDescriptor[] {
    return [...this.adapters.values()].flatMap((a) => a.listVerifiedModels().filter((m) => m.catalogueVerified));
  }

  public readiness(): { configuredProviders: string[]; verifiedModelCount: number; freeModelCount: number; status: "ready" | "blocked_not_configured"; catalogVerification: CatalogVerificationState[]; models: Array<{ provider: string; modelId: string; tier: ModelTaskTier; maxCostCentsPerCall: number; verifiedFree: boolean }> } {
    const models = this.listVerifiedModels();
    return {
      configuredProviders: [...this.adapters.keys()],
      verifiedModelCount: models.length,
      freeModelCount: models.filter((m) => m.maxCostCentsPerCall === 0 && m.verifiedFree).length,
      status: models.length > 0 ? "ready" : "blocked_not_configured",
      catalogVerification: this.catalogVerificationStates(),
      models: models.map((m) => ({ provider: m.provider, modelId: m.modelId, tier: m.tier,
        maxCostCentsPerCall: m.maxCostCentsPerCall, verifiedFree: Boolean(m.verifiedFree) })),
    };
  }

  public listCandidates(criteria: {
    tier: ModelTaskTier; requireTools?: boolean; requireStructuredOutput?: boolean; maxCostCents: number;
    neokensExplicitlyAuthorized?: boolean;
  }): Array<{ adapter: ModelProviderAdapter; model: VerifiedModelDescriptor }> {
    const candidates: Array<{ adapter: ModelProviderAdapter; model: VerifiedModelDescriptor }> = [];
    for (const adapter of this.adapters.values()) {
      for (const model of adapter.listVerifiedModels()) {
        if (!model.catalogueVerified || model.tier !== criteria.tier || model.provider !== adapter.provider) continue;
        if (criteria.requireTools && !model.supportsTools) continue;
        if (criteria.requireStructuredOutput && !model.supportsStructuredOutput) continue;
        if (model.maxCostCentsPerCall > criteria.maxCostCents) continue;
        if (model.maxCostCentsPerCall === 0 && !model.verifiedFree) continue; // unknown-cost zero blocked
        if (gatewayPolicyRejection(model, criteria)) continue; // free-first/Qwen/NeoKens policy
        candidates.push({ adapter, model });
      }
    }
    // Free-first, then cheapest conservative ceiling.
    candidates.sort((a, b) => gatewayCostClassRank(a.model) - gatewayCostClassRank(b.model)
      || a.model.maxCostCentsPerCall - b.model.maxCostCentsPerCall
      || a.model.provider.localeCompare(b.model.provider) || a.model.modelId.localeCompare(b.model.modelId));
    return candidates;
  }

  public selectModel(criteria: {
    tier: ModelTaskTier; requireTools?: boolean; requireStructuredOutput?: boolean; maxCostCents: number;
  }): { adapter: ModelProviderAdapter; model: VerifiedModelDescriptor } {
    const chosen = this.listCandidates(criteria)[0];
    if (!chosen) {
      throw new PolicyBlockedError(
        `No verified model available for tier "${criteria.tier}" within ${criteria.maxCostCents} cents (catalog empty or unconfigured; fail-closed)`,
        "TRANSPORT_UNCONFIGURED", 503);
    }
    return chosen;
  }

  private settleCost(model: VerifiedModelDescriptor, response: ModelInvokeResult): { cents: number; source: CostSource } {
    if (response.costSource === "provider_reported" || response.costSource === "usage_priced" || response.costSource === "verified_free") {
      if (!Number.isInteger(response.actualCostCents) || response.actualCostCents < 0) {
        throw new BudgetPolicyError("Provider reported invalid cost", "UNKNOWN_COST_BLOCKED");
      }
      return { cents: response.actualCostCents, source: response.costSource };
    }
    if (model.verifiedFree && model.maxCostCentsPerCall === 0) return { cents: 0, source: "verified_free" };
    if (response.usage && model.inputCentsPer1kTokens !== undefined && model.outputCentsPer1kTokens !== undefined) {
      const cents = Math.ceil((response.usage.promptTokens * model.inputCentsPer1kTokens
        + response.usage.completionTokens * model.outputCentsPer1kTokens) / 1000);
      return { cents: Math.max(1, cents), source: "usage_priced" };
    }
    if (Number.isInteger(response.actualCostCents) && response.actualCostCents > 0) {
      return { cents: response.actualCostCents, source: "provider_reported" };
    }
    // B-007: never silently settle 0 for a paid/unknown route.
    if (model.maxCostCentsPerCall > 0) {
      return { cents: model.maxCostCentsPerCall, source: "conservative_estimate" };
    }
    throw new BudgetPolicyError(
      `Unknown cost for ${model.provider}/${model.modelId}: no provider usage, pricing, or verified-free flag`,
      "UNKNOWN_COST_BLOCKED");
  }

  public async execute(request: ModelExecutionRequest): Promise<{
    provider: string; modelId: string; reservationId: string | null; text: string;
    actualCostCents: number; costSource: CostSource; correlationId: string;
    attempts: Array<{ provider: string; modelId: string; outcome: string }>;
  }> {
    if (!request.prompt.trim() || request.prompt.length > 100000
      || request.maxOutputTokens <= 0 || request.maxOutputTokens > 32000) {
      throw new ValidationError("prompt and maxOutputTokens 1..32000 are required");
    }
    if (!Number.isInteger(request.maxCostCents) || request.maxCostCents < 0 || request.maxCostCents > 500) {
      throw new BudgetPolicyError("Model execution requires integer maxCostCents 0..500", "UNKNOWN_COST_BLOCKED");
    }
    const correlationId = request.correlationId ?? randomUUID();
    const candidates = this.listCandidates({
      tier: request.tier,
      ...(request.requireTools !== undefined ? { requireTools: request.requireTools } : {}),
      ...(request.requireStructuredOutput !== undefined ? { requireStructuredOutput: request.requireStructuredOutput } : {}),
      maxCostCents: request.maxCostCents,
      ...(request.neokensExplicitlyAuthorized !== undefined
        ? { neokensExplicitlyAuthorized: request.neokensExplicitlyAuthorized } : {}),
    });
    if (candidates.length === 0) {
      throw new PolicyBlockedError(
        `No verified model for tier "${request.tier}" within ${request.maxCostCents} cents; fail-closed without keys/catalog`,
        "TRANSPORT_UNCONFIGURED", 503);
    }
    const maxAttempts = Math.min(candidates.length, 1 + Math.max(0, Math.min(request.maxFallbacks ?? 2, 5)));
    const attempts: Array<{ provider: string; modelId: string; outcome: string }> = [];
    let lastError: unknown;
    for (const { adapter, model } of candidates.slice(0, maxAttempts)) {
      if (this.circuit?.isOpen && await this.circuit.isOpen(adapter.provider, model.modelId)) {
        attempts.push({ provider: adapter.provider, modelId: model.modelId, outcome: "circuit_open" });
        continue;
      }
      await this.emergency.assertNotHalted([
        ...(model.maxCostCentsPerCall > 0 ? [{ scopeType: "global_paid_execution" as const, scopeId: "global" }] : []),
        { scopeType: "workspace", scopeId: request.workspaceId },
        { scopeType: "provider", scopeId: adapter.provider },
      ]);
      let reservationId: string | null = null;
      if (model.maxCostCentsPerCall > 0) {
        const reservation = await this.financial.reserveBudget({
          workspaceId: request.workspaceId,
          idempotencyKey: `model:${request.idempotencyKey}:${adapter.provider}:${model.modelId}`,
          provider: adapter.provider,
          estimatedCostCents: model.maxCostCentsPerCall,
          prepaidWalletVerified: request.prepaidWalletVerified,
        });
        reservationId = reservation.id;
      }
      try {
        const response = await adapter.invoke({
          modelId: model.modelId, prompt: request.prompt,
          maxOutputTokens: request.maxOutputTokens,
          idempotencyKey: `${request.idempotencyKey}:${adapter.provider}:${model.modelId}`,
          correlationId,
        });
        if (typeof response.text !== "string" || !response.text.trim()) {
          throw new PolicyBlockedError(
            `Provider ${adapter.provider}/${model.modelId} returned empty text; not a fake success`,
            "TRANSPORT_UNCONFIGURED", 502);
        }
        const settled = this.settleCost(model, response);
        if (settled.cents > request.maxCostCents || settled.cents > model.maxCostCentsPerCall) {
          throw new BudgetPolicyError(
            `Settled cost ${settled.cents} exceeds ceiling ${Math.min(request.maxCostCents, model.maxCostCentsPerCall)}`,
            "BUDGET_EXCEEDED");
        }
        if (reservationId) await this.financial.commitReservation(request.workspaceId, reservationId, settled.cents);
        await this.circuit?.onSuccess(adapter.provider, model.modelId);
        attempts.push({ provider: adapter.provider, modelId: model.modelId, outcome: "succeeded" });
        this.logger?.info("model_gateway_execution", { correlationId, provider: adapter.provider,
          modelId: model.modelId, actualCostCents: settled.cents, costSource: settled.source });
        return { provider: adapter.provider, modelId: model.modelId, reservationId,
          text: response.text, actualCostCents: settled.cents, costSource: settled.source,
          correlationId, attempts };
      } catch (error) {
        lastError = error;
        attempts.push({ provider: adapter.provider, modelId: model.modelId, outcome: "failed" });
        const ambiguous = isAmbiguousProviderOutcome(error)
          || error instanceof BudgetPolicyError || error instanceof PolicyBlockedError;
        if (reservationId && !ambiguous) {
          await this.financial.releaseReservation(request.workspaceId, reservationId).catch(() => undefined);
        }
        if (reservationId && ambiguous) {
          attempts[attempts.length - 1] = { provider: adapter.provider, modelId: model.modelId,
            outcome: "ambiguous_hold_retained" };
          this.alertHook?.("model_gateway_ambiguous_hold", { correlationId, reservationId,
            provider: adapter.provider, modelId: model.modelId });
          throw error; // never fall back: provider may already have charged
        }
        await this.circuit?.onFailure(adapter.provider, model.modelId, error);
        this.logger?.warn("model_gateway_attempt_failed", { correlationId, provider: adapter.provider,
          modelId: model.modelId, error: error instanceof Error ? error.message : String(error) });
        // Budget/policy blocks are terminal; transport failures fall back.
        if (error instanceof BudgetPolicyError || error instanceof PolicyBlockedError) throw error;
      }
    }
    this.alertHook?.("model_gateway_all_candidates_failed", { correlationId, attempts });
    throw lastError instanceof Error ? lastError
      : new PolicyBlockedError("All model candidates failed or circuit-open", "TRANSPORT_UNCONFIGURED", 503);
  }
}
