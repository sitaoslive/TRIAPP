import { BudgetPolicyError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { QueryExecutor } from "../../db/types.js";
import type { FinancialGovernor } from "../financial/financial-governor.js";

import type { OptimizerDispatchGate } from "./optimizer-dispatch-gate.js";
export class UnexpectedFreeChargeError extends Error { constructor(){super("Unexpected OmniRoute charge evidence; free lane halted");} }

export type ModelTaskTier = "routine" | "standard" | "reasoning";

export interface VerifiedModelDescriptor {
  provider: string;
  modelId: string;
  tier: ModelTaskTier;
  supportsTools: boolean;
  supportsStructuredOutput: boolean;
  maxCostCentsPerCall: number;
  catalogueVerified: boolean;
  freeOnly?: boolean;
  contextWindow?: number;
  maxOutputTokens?: number;
  usdMicrosPerMillionTokens?: number;
}

export interface ModelProviderAdapter {
  readonly provider: string;
  healthCheck(): Promise<{ healthy: boolean; reason?: string }>;
  listVerifiedModels(): readonly VerifiedModelDescriptor[];
  refreshModels?(): Promise<unknown>;
  invokeFree?(request: {modelId:string;prompt:string;maxOutputTokens:number;idempotencyKey:string}): Promise<{text:string;actualCostCents:number|null}>;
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
  freeFirst?: boolean;
  allowFree?: boolean;
  allowPaidFallback?: boolean;
}

export class CanonicalModelGateway {
  private readonly adapters = new Map<string, ModelProviderAdapter>();
  private readonly financial: FinancialGovernor;
  private readonly emergency: EmergencyControlsService;
  private readonly dispatchGate: OptimizerDispatchGate | undefined;

  public constructor(deps: {
    financial: FinancialGovernor;
    emergency: EmergencyControlsService;
    dispatchGate?: OptimizerDispatchGate;
  }) {
    this.financial = deps.financial;
    this.emergency = deps.emergency;
    this.dispatchGate = deps.dispatchGate;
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
    freeOnly?: boolean;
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
        if (criteria.freeOnly ? (!model.freeOnly || adapter.provider !== "omniroute" || !adapter.invokeFree || model.maxCostCentsPerCall !== 0) : (model.freeOnly || !Number.isSafeInteger(model.maxCostCentsPerCall) || model.maxCostCentsPerCall <= 0 || model.maxCostCentsPerCall > criteria.maxCostCents)) continue;
        let outputTokens = criteria.maxOutputTokens ?? suggested;
        if (criteria.optimizeOutput) outputTokens = Math.min(outputTokens, suggested);
        if (model.maxOutputTokens !== undefined) outputTokens = Math.min(outputTokens, model.maxOutputTokens);
        if (inputTokens !== null && model.contextWindow !== undefined) {
          outputTokens = Math.min(outputTokens, model.contextWindow - inputTokens);
        }
        if (outputTokens < 1) continue;
        let estimate = model.maxCostCentsPerCall;
        let costScore = estimate;
        if (!model.freeOnly && inputTokens !== null && model.usdMicrosPerMillionTokens !== undefined) {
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

  public listReviewedModels(): VerifiedModelDescriptor[] {
    return [...this.adapters.values()].flatMap(adapter => adapter.listVerifiedModels().filter(model => model.catalogueVerified && model.provider === adapter.provider));
  }

  public async refreshModels(allowedProvider?: string): Promise<void> {
    const adapters = [...this.adapters.values()].filter(a => !allowedProvider || a.provider === allowedProvider);
    await Promise.allSettled(adapters.map(a => a.refreshModels?.()));
  }

  public async planOptimized(criteria: Parameters<CanonicalModelGateway["selectModel"]>[0] & {allowFree:boolean;allowPaidFallback:boolean}) {
    if (criteria.allowFree && this.dispatchGate && (!criteria.allowedProvider || criteria.allowedProvider === "omniroute")) {
      await this.refreshModels("omniroute");
      let free: ReturnType<CanonicalModelGateway["selectModel"]> | undefined;
      try { free=this.selectModel({...criteria,allowedProvider:"omniroute",freeOnly:true}); } catch(error) { if (!(error instanceof PolicyBlockedError)) throw error; }
      if (free && await this.dispatchGate.canUseFree((free.estimatedTokens??128)+free.outputTokens)) return free;
    }
    if (!criteria.allowPaidFallback || criteria.maxCostCents<=0) throw new PolicyBlockedError("No eligible free model; paid fallback is not authorized","TRANSPORT_UNCONFIGURED",503);
    if(criteria.allowedProvider && criteria.allowedProvider!=="neokens") throw new PolicyBlockedError("Paid fallback must use Neokens","TRANSPORT_UNCONFIGURED",503);
    await this.refreshModels("neokens");
    return this.selectModel({...criteria,allowedProvider:"neokens",freeOnly:false});
  }

  public async execute(request: ModelExecutionRequest): Promise<{
    provider: string;
    modelId: string;
    reservationId: string | null;
    text: string;
    actualCostCents: number | null;
    authorizedCostCents?: number;
    dispatchId?: string;
  }> {
    if (!request.prompt.trim() || !Number.isSafeInteger(request.maxOutputTokens) || request.maxOutputTokens <= 0 || request.maxOutputTokens > 65536) {
      throw new ValidationError("prompt and positive maxOutputTokens are required");
    }
    if (!Number.isSafeInteger(request.maxCostCents) || request.maxCostCents < 0 || (!request.freeFirst && request.maxCostCents === 0) || request.maxCostCents>500) {
      throw new BudgetPolicyError(
        "Model execution requires nonnegative integer maxCostCents",
        "UNKNOWN_COST_BLOCKED",
      );
    }

    if (!request.freeFirst) await this.refreshModels(request.allowedProvider);
    const criteria = {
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
    };
    if (request.freeFirst && !this.dispatchGate) throw new PolicyBlockedError("Optimizer dispatch ledger unavailable","TRANSPORT_UNCONFIGURED",503);
    const {adapter,model,outputTokens,estimatedTokens}=request.freeFirst ? await this.planOptimized({...criteria,allowFree:request.allowFree===true,allowPaidFallback:request.allowPaidFallback===true}) : this.selectModel(criteria);

    await this.emergency.assertNotHalted([
      { scopeType: "global_paid_execution", scopeId: "global" },
      { scopeType: "workspace", scopeId: request.workspaceId },
      { scopeType: "provider", scopeId: adapter.provider },
    ]);

    const reserve = (tx?: QueryExecutor) => this.financial.reserveBudget({
      workspaceId: request.workspaceId,
      idempotencyKey: `model:${request.idempotencyKey}`,
      provider: adapter.provider,
      estimatedCostCents: model.maxCostCentsPerCall,
      prepaidWalletVerified: request.prepaidWalletVerified,
      rejectReplay: true,
    }, tx);
    let reservationId: string | null = null;
    const dispatchId = request.freeFirst && this.dispatchGate ? await this.dispatchGate.claim({
      workspaceId:request.workspaceId,idempotencyKey:request.idempotencyKey,provider:adapter.provider,modelId:model.modelId,plannedTokens:(estimatedTokens??128)+outputTokens,
    }, new Date(), model.freeOnly ? undefined : async tx => { reservationId = (await reserve(tx)).id; }) : undefined;
    if (model.freeOnly) {
      if (!dispatchId || !this.dispatchGate || !adapter.invokeFree) throw new PolicyBlockedError("Free dispatch not admitted","TRANSPORT_UNCONFIGURED",503);
      try {
        const result=await adapter.invokeFree({modelId:model.modelId,prompt:request.prompt,maxOutputTokens:outputTokens,idempotencyKey:request.idempotencyKey});
        if(result.actualCostCents!==null && result.actualCostCents!==0) throw new UnexpectedFreeChargeError();
        await this.dispatchGate.finish(dispatchId,"completed");
        return {provider:adapter.provider,modelId:model.modelId,reservationId:null,dispatchId,text:result.text,actualCostCents:result.actualCostCents,authorizedCostCents:0};
      } catch(error) {
        await this.dispatchGate.finish(dispatchId,error instanceof UnexpectedFreeChargeError?"unexpected_charge":"ambiguous");
        throw error;
      }
    }
    // Non-optimizer callers still use the same reservation service directly.
    if (!dispatchId) reservationId = (await reserve()).id;
    if (!reservationId) throw new BudgetPolicyError("Paid dispatch reservation missing","UNKNOWN_COST_BLOCKED");
    const heldId = reservationId;
    let response: Awaited<ReturnType<ModelProviderAdapter["invoke"]>>;
    try {
      response = await adapter.invoke({
        modelId: model.modelId,
        prompt: request.prompt,
        maxOutputTokens: outputTokens,
        idempotencyKey: request.idempotencyKey,
      });
      if (dispatchId && this.dispatchGate) {
        await this.dispatchGate.finish(dispatchId, "completed", async tx => {
          await this.financial.commitReservation(request.workspaceId, heldId, response.actualCostCents, tx);
        });
      } else await this.financial.commitReservation(request.workspaceId, heldId, response.actualCostCents);
    } catch (error) {
      // Once dispatch has been attempted, timeout/error is not proof of zero cost.
      if (dispatchId && this.dispatchGate) await this.dispatchGate.finish(dispatchId, "ambiguous");
      throw error;
    }

    return {
      ...(dispatchId ? {dispatchId} : {}),
      provider: adapter.provider,
      modelId: model.modelId,
      reservationId: heldId,
      text: response.text,
      actualCostCents: response.actualCostCents,
    };
  }
}
