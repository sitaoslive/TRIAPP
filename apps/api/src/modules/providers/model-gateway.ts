import { BudgetPolicyError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { FinancialGovernor } from "../financial/financial-governor.js";

export type ModelTaskTier = "routine" | "standard" | "reasoning";

export interface VerifiedModelDescriptor {
  provider: string;
  modelId: string;
  tier: ModelTaskTier;
  supportsTools: boolean;
  supportsStructuredOutput: boolean;
  maxCostCentsPerCall: number;
  catalogueVerified: boolean;
  contextWindow?: number;
  maxOutputTokens?: number;
  usdMicrosPerMillionTokens?: number;
}

export interface ModelProviderAdapter {
  readonly provider: string;
  healthCheck(): Promise<{ healthy: boolean; reason?: string }>;
  listVerifiedModels(): readonly VerifiedModelDescriptor[];
  refreshModels?(): Promise<unknown>;
  invoke(request: {
    modelId: string;
    prompt: string;
    maxOutputTokens: number;
    idempotencyKey: string;
  }): Promise<{ text: string; actualCostCents: number }>;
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
  allowedProvider?: string;
  optimizeOutput?: boolean;
}

export class CanonicalModelGateway {
  private readonly adapters = new Map<string, ModelProviderAdapter>();
  private readonly financial: FinancialGovernor;
  private readonly emergency: EmergencyControlsService;

  public constructor(deps: {
    financial: FinancialGovernor;
    emergency: EmergencyControlsService;
  }) {
    this.financial = deps.financial;
    this.emergency = deps.emergency;
  }

  public registerAdapter(adapter: ModelProviderAdapter): void {
    if (!adapter.provider.trim()) {
      throw new ValidationError("Provider name is required");
    }
    this.adapters.set(adapter.provider, adapter);
  }

  public selectModel(criteria: {
    tier: ModelTaskTier;
    requireTools?: boolean;
    requireStructuredOutput?: boolean;
    maxCostCents: number;
    prompt?: string;
    maxOutputTokens?: number;
    allowedProvider?: string;
    optimizeOutput?: boolean;
  }): { adapter: ModelProviderAdapter; model: VerifiedModelDescriptor; outputTokens: number; estimatedTokens: number | null; estimatedCostCents: number } {
    const candidates: Array<{ adapter: ModelProviderAdapter; model: VerifiedModelDescriptor; outputTokens: number; estimatedTokens: number | null; estimatedCostCents: number; costScore: number }> = [];
    // UTF-8 byte count plus envelope allowance is a conservative planning heuristic,
    // not an exact provider tokenizer or financial settlement.
    const inputTokens = criteria.prompt === undefined ? null : Buffer.byteLength(criteria.prompt, "utf8") + 128;
    const suggested = criteria.tier === "routine" ? 512 : criteria.tier === "standard" ? 2048 : 8192;
    for (const adapter of this.adapters.values()) {
      if (criteria.allowedProvider && criteria.allowedProvider !== adapter.provider) continue;
      for (const model of adapter.listVerifiedModels()) {
        if (!model.catalogueVerified || model.provider !== adapter.provider) continue;
        if (model.tier !== criteria.tier) continue;
        if (criteria.requireTools && !model.supportsTools) continue;
        if (criteria.requireStructuredOutput && !model.supportsStructuredOutput) continue;
        if (!Number.isSafeInteger(model.maxCostCentsPerCall) || model.maxCostCentsPerCall <= 0 || model.maxCostCentsPerCall > criteria.maxCostCents) continue;
        let outputTokens = criteria.maxOutputTokens ?? suggested;
        if (criteria.optimizeOutput) outputTokens = Math.min(outputTokens, suggested);
        if (model.maxOutputTokens !== undefined) outputTokens = Math.min(outputTokens, model.maxOutputTokens);
        if (inputTokens !== null && model.contextWindow !== undefined) {
          outputTokens = Math.min(outputTokens, model.contextWindow - inputTokens);
        }
        if (outputTokens < 1) continue;
        let estimate = model.maxCostCentsPerCall;
        let costScore = estimate;
        if (inputTokens !== null && model.usdMicrosPerMillionTokens !== undefined) {
          const rate = model.usdMicrosPerMillionTokens;
          if (!Number.isSafeInteger(rate) || rate <= 0) continue;
          const affordable = Math.floor(model.maxCostCentsPerCall * 10000000000 / rate) - inputTokens;
          outputTokens = Math.min(outputTokens, affordable);
          if (outputTokens < 1) continue;
          costScore = (inputTokens + outputTokens) * rate / 10000000000;
          estimate = Math.max(1, Math.ceil(costScore));
        }
        candidates.push({ adapter, model, outputTokens, estimatedTokens: inputTokens, estimatedCostCents: estimate, costScore });
      }
    }
    // Compare projected cost, then prefer a larger output allowance, then stable ID.
    candidates.sort((a, b) => a.costScore - b.costScore || a.model.maxCostCentsPerCall - b.model.maxCostCentsPerCall || b.outputTokens - a.outputTokens || a.model.modelId.localeCompare(b.model.modelId));
    const chosen = candidates[0];
    if (!chosen) {
      throw new PolicyBlockedError(
        `No verified model available for tier "${criteria.tier}" within ${criteria.maxCostCents} cents`,
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    return chosen;
  }

  public async refreshModels(allowedProvider?: string): Promise<void> {
    const adapters = [...this.adapters.values()].filter(a => !allowedProvider || a.provider === allowedProvider);
    await Promise.allSettled(adapters.map(a => a.refreshModels?.()));
  }

  public async execute(request: ModelExecutionRequest): Promise<{
    provider: string;
    modelId: string;
    reservationId: string;
    text: string;
    actualCostCents: number;
  }> {
    if (!request.prompt.trim() || !Number.isSafeInteger(request.maxOutputTokens) || request.maxOutputTokens <= 0 || request.maxOutputTokens > 65536) {
      throw new ValidationError("prompt and positive maxOutputTokens are required");
    }
    if (!Number.isInteger(request.maxCostCents) || request.maxCostCents <= 0) {
      throw new BudgetPolicyError(
        "Model execution requires positive integer maxCostCents",
        "UNKNOWN_COST_BLOCKED",
      );
    }

    await this.refreshModels(request.allowedProvider);
    const { adapter, model, outputTokens } = this.selectModel({
      tier: request.tier,
      ...(request.requireTools !== undefined ? { requireTools: request.requireTools } : {}),
      ...(request.requireStructuredOutput !== undefined
        ? { requireStructuredOutput: request.requireStructuredOutput }
        : {}),
      maxCostCents: request.maxCostCents,
      prompt: request.prompt,
      maxOutputTokens: request.maxOutputTokens,
      ...(request.allowedProvider ? { allowedProvider: request.allowedProvider } : {}),
      ...(request.optimizeOutput !== undefined ? { optimizeOutput: request.optimizeOutput } : {}),
    });

    await this.emergency.assertNotHalted([
      { scopeType: "global_paid_execution", scopeId: "global" },
      { scopeType: "workspace", scopeId: request.workspaceId },
      { scopeType: "provider", scopeId: adapter.provider },
    ]);

    const reservation = await this.financial.reserveBudget({
      workspaceId: request.workspaceId,
      idempotencyKey: `model:${request.idempotencyKey}`,
      provider: adapter.provider,
      estimatedCostCents: model.maxCostCentsPerCall,
      prepaidWalletVerified: request.prepaidWalletVerified,
      rejectReplay: true,
    });

    const response = await adapter.invoke({
      modelId: model.modelId,
      prompt: request.prompt,
      maxOutputTokens: outputTokens,
      idempotencyKey: request.idempotencyKey,
    });

    await this.financial.commitReservation(
      request.workspaceId,
      reservation.id,
      response.actualCostCents,
    );

    return {
      provider: adapter.provider,
      modelId: model.modelId,
      reservationId: reservation.id,
      text: response.text,
      actualCostCents: response.actualCostCents,
    };
  }
}
