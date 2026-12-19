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
}

export interface ModelProviderAdapter {
  readonly provider: string;
  healthCheck(): Promise<{ healthy: boolean; reason?: string }>;
  listVerifiedModels(): readonly VerifiedModelDescriptor[];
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
  }): { adapter: ModelProviderAdapter; model: VerifiedModelDescriptor } {
    const candidates: Array<{ adapter: ModelProviderAdapter; model: VerifiedModelDescriptor }> = [];

    for (const adapter of this.adapters.values()) {
      for (const model of adapter.listVerifiedModels()) {
        if (!model.catalogueVerified) continue;
        if (model.tier !== criteria.tier) continue;
        if (criteria.requireTools && !model.supportsTools) continue;
        if (criteria.requireStructuredOutput && !model.supportsStructuredOutput) continue;
        if (model.maxCostCentsPerCall > criteria.maxCostCents) continue;
        candidates.push({ adapter, model });
      }
    }

    candidates.sort((a, b) => a.model.maxCostCentsPerCall - b.model.maxCostCentsPerCall);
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

  public async execute(request: ModelExecutionRequest): Promise<{
    provider: string;
    modelId: string;
    reservationId: string | null;
    text: string;
    actualCostCents: number;
  }> {
    if (!request.prompt.trim() || request.maxOutputTokens <= 0) {
      throw new ValidationError("prompt and positive maxOutputTokens are required");
    }
    if (!Number.isInteger(request.maxCostCents) || request.maxCostCents < 0) {
      throw new BudgetPolicyError(
        "Model execution requires nonnegative integer maxCostCents",
        "UNKNOWN_COST_BLOCKED",
      );
    }

    const { adapter, model } = this.selectModel({
      tier: request.tier,
      ...(request.requireTools !== undefined ? { requireTools: request.requireTools } : {}),
      ...(request.requireStructuredOutput !== undefined
        ? { requireStructuredOutput: request.requireStructuredOutput }
        : {}),
      maxCostCents: request.maxCostCents,
    });

    await this.emergency.assertNotHalted([
      { scopeType: "global_paid_execution", scopeId: "global" },
      { scopeType: "workspace", scopeId: request.workspaceId },
      { scopeType: "provider", scopeId: adapter.provider },
    ]);

    // Verified zero-cost models never take a paid reservation or fall back to a
    // paid model. A provider must return an explicit zero-cost execution result.
    if (model.maxCostCentsPerCall === 0) {
      const response = await adapter.invoke({ modelId: model.modelId, prompt: request.prompt,
        maxOutputTokens: request.maxOutputTokens, idempotencyKey: request.idempotencyKey });
      if (response.actualCostCents !== 0 || !response.text.trim()) {
        throw new BudgetPolicyError("Free provider did not return verified zero-cost output", "UNKNOWN_COST_BLOCKED");
      }
      return { provider: adapter.provider, modelId: model.modelId, reservationId: null,
        text: response.text, actualCostCents: 0 };
    }
    const reservation = await this.financial.reserveBudget({
      workspaceId: request.workspaceId,
      idempotencyKey: `model:${request.idempotencyKey}`,
      provider: adapter.provider,
      estimatedCostCents: model.maxCostCentsPerCall,
      prepaidWalletVerified: request.prepaidWalletVerified,
    });

    try {
      const response = await adapter.invoke({
        modelId: model.modelId,
        prompt: request.prompt,
        maxOutputTokens: request.maxOutputTokens,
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
    } catch (error) {
      await this.financial.releaseReservation(request.workspaceId, reservation.id);
      throw error;
    }
  }
}
