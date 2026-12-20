import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { FinancialGovernor } from "../financial/financial-governor.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";
import { InferenceCacheEngine, type PrivacyTier } from "./cache-engine.js";
import { ProviderCircuitBreaker, type ProviderHealthState } from "./circuit-breaker.js";
import { SemanticCacheEngine } from "./semantic-cache.js";
import type { CanonicalModelGateway, ModelExecutionRequest } from "../providers/model-gateway.js";

export type BillingCategory =
  | "deterministic"
  | "cached"
  | "local"
  | "free_quota"
  | "subscription_allowance"
  | "promo_credits"
  | "prepaid_credits"
  | "metered_paid"
  | "unknown";

export type OperatingMode =
  | "FREE_ONLY"
  | "ECONOMY"
  | "BALANCED"
  | "PREMIUM"
  | "SUBSCRIPTION_PREFERRED"
  | "EMERGENCY";

export interface ModelRegistryEntry {
  canonicalModelId: string;
  provider: string;
  providerModelId: string;
  routeCombo: string;
  billingCategory: BillingCategory;
  contextWindow: number;
  supportsTools: boolean;
  supportsStructuredOutput: boolean;
  supportsVision: boolean;
  maxPrivacyTier: PrivacyTier;
  commercialEligible: boolean;
  estimatedCostCentsPerCall: number;
  healthStatus: ProviderHealthState;
}

export interface RouteSelectionRequest {
  requestId: string;
  workspaceId: string;
  actorUserId: string;
  agentId: string;
  operatingMode: OperatingMode;
  requestedCapability: string;
  routeCombo?: string;
  privacyTier: PrivacyTier;
  requireTools?: boolean;
  requireStructuredOutput?: boolean;
  requireCommercialEligibility?: boolean;
  maxCostCents: number;
  normalizedInput?: string;
  embedding?: readonly number[];
  enableSemanticCache?: boolean;
  semanticMinSimilarity?: number;
  promptVersion?: string;
  dependencyVersion?: string;
  prepaidWalletVerified?: boolean;
  now?: Date;
}

export interface RouteSelectionDecision {
  decisionId: string;
  selectedModelId: string;
  selectedProvider: string;
  billingCategory: BillingCategory;
  cacheHit: boolean;
  cachedResponse?: Record<string, unknown>;
  reservationId: string | null;
  estimatedCostCents: number;
  routingReason: string;
}

export interface StrategicPlanContract {
  objective: string;
  workspaceId: string;
  deliverables: string[];
  tasks: Array<{ taskId: string; title: string; suggestedTier: string; dependencies: string[] }>;
  budgetCapCents: number;
  stopConditions: string[];
  acceptanceCriteria: string[];
}

const PRIVACY_RANK: Record<PrivacyTier, number> = {
  public: 0,
  internal: 1,
  confidential: 2,
  highly_restricted: 3,
};

const PAID_BILLING_CATEGORIES = new Set<BillingCategory>([
  "prepaid_credits",
  "metered_paid",
  "promo_credits",
]);

/**
 * Prompt 05: Universal AI Agent Manager.
 * Single canonical routing, model registry, prompt registry, knowledge pack,
 * cache, circuit breaker, subscription entitlement & cost-governance engine.
 */
export class UniversalAgentManager {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly financial: FinancialGovernor;
  private readonly emergency: EmergencyControlsService;
  public readonly cache: InferenceCacheEngine;
  public readonly semanticCache: SemanticCacheEngine;
  public readonly circuitBreaker: ProviderCircuitBreaker;
  private modelGateway: CanonicalModelGateway | undefined;

  public constructor(deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    financial: FinancialGovernor;
    emergency: EmergencyControlsService;
  }) {
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.financial = deps.financial;
    this.emergency = deps.emergency;
    this.cache = new InferenceCacheEngine(deps.db);
    this.semanticCache = new SemanticCacheEngine(deps.db);
    this.circuitBreaker = new ProviderCircuitBreaker();
  }

  /** B-003: ModelGateway is routing authority when it has a verified catalog. */
  public attachModelGateway(gateway: CanonicalModelGateway): void {
    this.modelGateway = gateway;
  }

  public async syncVerifiedCatalogFromGateway(now = new Date()): Promise<number> {
    if (!this.modelGateway) return 0;
    const models = this.modelGateway.listVerifiedModels();
    for (const m of models.slice(0, 100)) {
      await this.registerModel({
        canonicalModelId: `${m.provider}:${m.modelId}`,
        provider: m.provider,
        providerModelId: m.modelId,
        routeCombo: m.tier,
        billingCategory: (m.billingCategory as BillingCategory | undefined)
          ?? (m.maxCostCentsPerCall === 0 ? "free_quota" : "prepaid_credits"),
        contextWindow: m.contextWindow ?? 8192,
        supportsTools: m.supportsTools,
        supportsStructuredOutput: m.supportsStructuredOutput,
        supportsVision: false,
        maxPrivacyTier: m.maxCostCentsPerCall === 0 ? "internal" : "confidential",
        commercialEligible: true,
        estimatedCostCentsPerCall: m.maxCostCentsPerCall,
        healthStatus: this.circuitBreaker.getState(`${m.provider}:${m.provider}:${m.modelId}`),
      }, now);
    }
    return models.length;
  }

  /**
   * Production caller for ModelGateway (B-002/B-003): one governed path —
   * catalog sync, gateway execution (budget/emergency/circuit inside the
   * gateway, single reservation), and a persisted routing decision with the
   * settled cost. No parallel DB-only routing decision is made here.
   */
  public async routeAndExecute(params: {
    workspaceId: string; actorUserId: string; agentId: string;
    requestId: string; operatingMode: OperatingMode;
    tier: ModelExecutionRequest["tier"]; prompt: string;
    maxCostCents: number; maxOutputTokens?: number;
    requireTools?: boolean; requireStructuredOutput?: boolean;
    prepaidWalletVerified?: boolean; now?: Date;
  }): Promise<{
    decisionId: string; provider: string; modelId: string; text: string;
    actualCostCents: number; costSource: string; reservationId: string | null;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    if (!this.modelGateway) {
      throw new PolicyBlockedError("ModelGateway not attached; execution fail-closed", "TRANSPORT_UNCONFIGURED", 503);
    }
    const now = params.now ?? new Date();
    await this.syncVerifiedCatalogFromGateway(now);
    const maxCost = (params.operatingMode === "FREE_ONLY" || params.operatingMode === "EMERGENCY")
      ? 0 : Math.max(0, Math.min(params.maxCostCents, 500));
    const result = await this.modelGateway.execute({
      workspaceId: params.workspaceId,
      idempotencyKey: params.requestId,
      tier: params.tier,
      ...(params.requireTools !== undefined ? { requireTools: params.requireTools } : {}),
      ...(params.requireStructuredOutput !== undefined
        ? { requireStructuredOutput: params.requireStructuredOutput } : {}),
      maxCostCents: maxCost,
      maxOutputTokens: params.maxOutputTokens ?? 1024,
      prompt: params.prompt,
      prepaidWalletVerified: params.prepaidWalletVerified ?? false,
    });
    const decisionId = randomUUID();
    await this.recordDecision({
      id: decisionId, requestId: params.requestId, workspaceId: params.workspaceId,
      agentId: params.agentId, operatingMode: params.operatingMode,
      requestedCapability: params.tier,
      selectedModelId: `${result.provider}:${result.modelId}`,
      selectedProvider: result.provider,
      billingCategory: result.actualCostCents === 0 ? "free_quota" : "prepaid_credits",
      cacheHit: false, estimatedCostCents: maxCost,
      actualCostCents: result.actualCostCents,
      routingReason: `ModelGateway unified routing tier=${params.tier} costSource=${result.costSource}`,
      outcome: "succeeded", nowIso: now.toISOString(),
    });
    return { decisionId, provider: result.provider, modelId: result.modelId,
      text: result.text, actualCostCents: result.actualCostCents,
      costSource: result.costSource, reservationId: result.reservationId };
  }

  public async executeViaGateway(request: ModelExecutionRequest) {
    if (!this.modelGateway) {
      throw new PolicyBlockedError("ModelGateway not attached; execution fail-closed", "TRANSPORT_UNCONFIGURED", 503);
    }
    return this.modelGateway.execute(request);
  }

  /** Persist circuit state into model_registry.health_status (existing schema). */
  public async persistCircuitState(): Promise<number> {
    let updated = 0;
    for (const entry of this.circuitBreaker.snapshot().slice(0, 100)) {
      const [provider, ...rest] = entry.key.split(":");
      const modelId = rest.join(":");
      const res = await this.db.query(
        "UPDATE model_registry SET health_status = $1, updated_at = $2 WHERE provider = $3 AND provider_model_id = $4",
        [entry.state, new Date().toISOString(), provider ?? "", modelId],
      );
      updated += res.rowCount;
    }
    return updated;
  }

  public async restoreCircuitState(): Promise<number> {
    const models = await this.listModels(500);
    this.circuitBreaker.restore(models
      .filter((m) => m.healthStatus !== "healthy")
      .map((m) => ({
        key: `${m.provider}:${m.canonicalModelId}`,
        consecutiveFailures: m.healthStatus === "degraded" ? 1 : 3,
        state: m.healthStatus,
        openedUntilMs: m.healthStatus === "disabled" ? null : Date.now() + 30_000,
      })));
    return models.length;
  }

  public async registerModel(entry: ModelRegistryEntry, now = new Date()): Promise<ModelRegistryEntry> {
    if (!entry.canonicalModelId.trim() || !entry.provider.trim()) {
      throw new ValidationError("canonicalModelId and provider are required");
    }
    const nowIso = now.toISOString();
    await this.db.query(
      `INSERT INTO model_registry
        (canonical_model_id, provider, provider_model_id, route_combo, billing_category,
         context_window, supports_tools, supports_structured_output, supports_vision,
         max_privacy_tier, commercial_eligible, estimated_cost_cents_per_call, health_status,
         created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (canonical_model_id) DO UPDATE SET
         provider = EXCLUDED.provider,
         provider_model_id = EXCLUDED.provider_model_id,
         route_combo = EXCLUDED.route_combo,
         billing_category = EXCLUDED.billing_category,
         context_window = EXCLUDED.context_window,
         supports_tools = EXCLUDED.supports_tools,
         supports_structured_output = EXCLUDED.supports_structured_output,
         supports_vision = EXCLUDED.supports_vision,
         max_privacy_tier = EXCLUDED.max_privacy_tier,
         commercial_eligible = EXCLUDED.commercial_eligible,
         estimated_cost_cents_per_call = EXCLUDED.estimated_cost_cents_per_call,
         health_status = EXCLUDED.health_status,
         updated_at = EXCLUDED.updated_at`,
      [
        entry.canonicalModelId.trim(),
        entry.provider.trim(),
        entry.providerModelId.trim(),
        entry.routeCombo.trim(),
        entry.billingCategory,
        entry.contextWindow,
        entry.supportsTools,
        entry.supportsStructuredOutput,
        entry.supportsVision,
        entry.maxPrivacyTier,
        entry.commercialEligible,
        entry.estimatedCostCentsPerCall,
        entry.healthStatus,
        nowIso,
        nowIso,
      ],
    );
    return entry;
  }

  public async listModels(limit = 200): Promise<ModelRegistryEntry[]> {
    const res = await this.db.query<{
      canonical_model_id: string;
      provider: string;
      provider_model_id: string;
      route_combo: string;
      billing_category: BillingCategory;
      context_window: number | string;
      supports_tools: boolean | number;
      supports_structured_output: boolean | number;
      supports_vision: boolean | number;
      max_privacy_tier: PrivacyTier;
      commercial_eligible: boolean | number;
      estimated_cost_cents_per_call: number | string;
      health_status: ProviderHealthState;
    }>(`SELECT canonical_model_id, provider, provider_model_id, route_combo, billing_category,
               context_window, supports_tools, supports_structured_output, supports_vision,
               max_privacy_tier, commercial_eligible, estimated_cost_cents_per_call, health_status
        FROM model_registry ORDER BY estimated_cost_cents_per_call ASC, canonical_model_id ASC
        LIMIT $1`, [Math.max(1, Math.min(500, Math.floor(limit)))]);

    return res.rows.map((r) => ({
      canonicalModelId: r.canonical_model_id,
      provider: r.provider,
      providerModelId: r.provider_model_id,
      routeCombo: r.route_combo,
      billingCategory: r.billing_category,
      contextWindow: Number(r.context_window),
      supportsTools: Boolean(r.supports_tools),
      supportsStructuredOutput: Boolean(r.supports_structured_output),
      supportsVision: Boolean(r.supports_vision),
      maxPrivacyTier: r.max_privacy_tier,
      commercialEligible: Boolean(r.commercial_eligible),
      estimatedCostCentsPerCall: Number(r.estimated_cost_cents_per_call),
      healthStatus: r.health_status,
    }));
  }

  /**
   * Prompt 05 Sections 13–15, 27–30 & 88: Intelligent Routing Hierarchy with hard eligibility gates.
   */
  public async selectRoute(req: RouteSelectionRequest): Promise<RouteSelectionDecision> {
    await this.workspaces.assertWorkspaceAccess(req.workspaceId, req.actorUserId, "member");
    const now = req.now ?? new Date();
    const nowIso = now.toISOString();

    // Level 3: Exact workspace-isolated cache check first (0 cents!)
    if (req.normalizedInput) {
      const cacheKey = InferenceCacheEngine.buildCacheKey({
        workspaceId: req.workspaceId,
        actorScope: req.agentId,
        routeId: req.routeCombo ?? req.requestedCapability,
        promptVersion: req.promptVersion ?? "v1",
        dependencyVersion: req.dependencyVersion ?? "v1",
        privacyTier: req.privacyTier,
        normalizedInput: req.normalizedInput,
      });
      const cached = await this.cache.get(req.workspaceId, cacheKey, req.privacyTier, now);
      if (cached) {
        const decisionId = randomUUID();
        await this.recordDecision({
          id: decisionId,
          requestId: req.requestId,
          workspaceId: req.workspaceId,
          agentId: req.agentId,
          operatingMode: req.operatingMode,
          requestedCapability: req.requestedCapability,
          selectedModelId: "cache:exact",
          selectedProvider: "trinity_cache",
          billingCategory: "cached",
          cacheHit: true,
          estimatedCostCents: 0,
          actualCostCents: 0,
          routingReason: "Level 3 exact workspace-isolated cache hit (0¢)",
          outcome: "succeeded",
          nowIso,
        });
        return {
          decisionId,
          selectedModelId: "cache:exact",
          selectedProvider: "trinity_cache",
          billingCategory: "cached",
          cacheHit: true,
          cachedResponse: cached.response,
          reservationId: null,
          estimatedCostCents: 0,
          routingReason: "Level 3 exact workspace-isolated cache hit (0¢)",
        };
      }

      if (req.enableSemanticCache || (req.embedding && req.embedding.length > 0)) {
        const semanticHit = await this.semanticCache.lookup({
          workspaceId: req.workspaceId,
          routeId: req.routeCombo ?? req.requestedCapability,
          promptVersion: req.promptVersion ?? "v1",
          dependencyVersion: req.dependencyVersion ?? "v1",
          privacyTier: req.privacyTier,
          normalizedInput: req.normalizedInput,
          ...(req.embedding ? { embedding: req.embedding } : {}),
          ...(req.semanticMinSimilarity !== undefined
            ? { minSimilarity: req.semanticMinSimilarity }
            : {}),
          now,
        });
        if (semanticHit) {
          const decisionId = randomUUID();
          const reason = `Level 3b calibrated L2 semantic cache hit (similarity=${semanticHit.similarity}, 0¢)`;
          await this.recordDecision({
            id: decisionId,
            requestId: req.requestId,
            workspaceId: req.workspaceId,
            agentId: req.agentId,
            operatingMode: req.operatingMode,
            requestedCapability: req.requestedCapability,
            selectedModelId: "cache:semantic",
            selectedProvider: "trinity_semantic_cache",
            billingCategory: "cached",
            cacheHit: true,
            estimatedCostCents: 0,
            actualCostCents: 0,
            routingReason: reason,
            outcome: "succeeded",
            nowIso,
          });
          return {
            decisionId,
            selectedModelId: "cache:semantic",
            selectedProvider: "trinity_semantic_cache",
            billingCategory: "cached",
            cacheHit: true,
            cachedResponse: semanticHit.response,
            reservationId: null,
            estimatedCostCents: 0,
            routingReason: reason,
          };
        }
      }
    }

    // B-003 unified routing: auto-sync the gateway verified catalog into
    // model_registry (previously sync was never called, so the registry
    // stayed empty in production wiring). When the catalog is non-empty it
    // is the eligibility authority; execution always goes through the
    // gateway (routeAndExecute), which fails closed without a catalog.
    if (this.modelGateway) {
      await this.syncVerifiedCatalogFromGateway(now);
    }
    let models = await this.listModels();
    if (this.modelGateway && this.modelGateway.listVerifiedModels().length > 0) {
      const allowed = new Set(this.modelGateway.listVerifiedModels().map((m) => `${m.provider}:${m.modelId}`));
      models = models.filter((m) => allowed.has(m.canonicalModelId) || allowed.has(`${m.provider}:${m.providerModelId}`));
    }
    const requiredPrivacyRank = PRIVACY_RANK[req.privacyTier];

    // Apply hard eligibility gates before scoring
    const eligible = models.filter((m) => {
      if (m.billingCategory === "unknown") return false; // Section 13: block unknown billing
      if (m.healthStatus === "disabled" || m.healthStatus === "unavailable") return false;
      if (!this.circuitBreaker.isAllowed(`${m.provider}:${m.canonicalModelId}`, now.getTime())) {
        return false;
      }
      if (req.routeCombo && m.routeCombo !== req.routeCombo) return false;
      if (req.requireTools && !m.supportsTools) return false;
      if (req.requireStructuredOutput && !m.supportsStructuredOutput) return false;
      if (req.requireCommercialEligibility && !m.commercialEligible) return false;

      // Section 80: Confidential / highly_restricted data cannot route to free external providers
      if (PRIVACY_RANK[m.maxPrivacyTier] < requiredPrivacyRank) return false;
      if (
        (req.privacyTier === "confidential" || req.privacyTier === "highly_restricted") &&
        m.billingCategory === "free_quota"
      ) {
        return false;
      }

      const isPaid = PAID_BILLING_CATEGORIES.has(m.billingCategory) || m.estimatedCostCentsPerCall > 0;
      if (req.operatingMode === "FREE_ONLY" && isPaid) return false;
      if (req.operatingMode === "EMERGENCY" && isPaid) return false;
      if (m.estimatedCostCentsPerCall > req.maxCostCents) return false;

      return true;
    });

    if (eligible.length === 0) {
      throw new PolicyBlockedError(
        `No eligible model satisfies mode=${req.operatingMode}, privacy=${req.privacyTier}, maxCost=${req.maxCostCents}¢`,
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }

    // Lowest marginal cost first; prefer free_quota/local/subscription before paid
    eligible.sort((a, b) => a.estimatedCostCentsPerCall - b.estimatedCostCentsPerCall);
    const chosen = eligible[0]!;
    const isPaid = PAID_BILLING_CATEGORIES.has(chosen.billingCategory) || chosen.estimatedCostCentsPerCall > 0;

    let reservationId: string | null = null;
    if (isPaid && chosen.estimatedCostCentsPerCall > 0) {
      await this.emergency.assertNotHalted([
        { scopeType: "global_paid_execution", scopeId: "global" },
        { scopeType: "workspace", scopeId: req.workspaceId },
      ]);
      const reservation = await this.financial.reserveBudget({
        workspaceId: req.workspaceId,
        idempotencyKey: `agent-mgr:${req.requestId}`,
        provider: chosen.provider,
        estimatedCostCents: chosen.estimatedCostCentsPerCall,
        prepaidWalletVerified: req.prepaidWalletVerified ?? false,
        now,
      });
      reservationId = reservation.id;
    }

    const decisionId = randomUUID();
    const reason = `Selected ${chosen.canonicalModelId} (${chosen.billingCategory}, ${chosen.estimatedCostCentsPerCall}¢) under mode=${req.operatingMode}`;
    await this.recordDecision({
      id: decisionId,
      requestId: req.requestId,
      workspaceId: req.workspaceId,
      agentId: req.agentId,
      operatingMode: req.operatingMode,
      requestedCapability: req.requestedCapability,
      selectedModelId: chosen.canonicalModelId,
      selectedProvider: chosen.provider,
      billingCategory: chosen.billingCategory,
      cacheHit: false,
      estimatedCostCents: chosen.estimatedCostCentsPerCall,
      actualCostCents: 0,
      routingReason: reason,
      outcome: "succeeded",
      nowIso,
    });

    return {
      decisionId,
      selectedModelId: chosen.canonicalModelId,
      selectedProvider: chosen.provider,
      billingCategory: chosen.billingCategory,
      cacheHit: false,
      reservationId,
      estimatedCostCents: chosen.estimatedCostCentsPerCall,
      routingReason: reason,
    };
  }

  /**
   * Prompt 05 Section 18: Strict Strategic Plan Contract Validation.
   */
  public validateStrategicPlan(plan: StrategicPlanContract): { valid: true; taskCount: number } {
    if (!plan.objective.trim() || plan.deliverables.length === 0 || plan.tasks.length === 0) {
      throw new ValidationError("Strategic plan requires objective, deliverables, and tasks");
    }
    if (plan.budgetCapCents < 0 || plan.budgetCapCents > 500) {
      throw new ValidationError("Strategic plan budgetCapCents exceeds USD $5/day ceiling");
    }
    if (plan.stopConditions.length === 0 || plan.acceptanceCriteria.length === 0) {
      throw new ValidationError("Strategic plan requires stopConditions and acceptanceCriteria");
    }
    return { valid: true, taskCount: plan.tasks.length };
  }

  /**
   * Prompt 05 Section 22: Owner-Assisted ChatGPT Image Generation Brief.
   * Explicitly returns `waiting_for_owner` — never pretends to be unattended.
   */
  public async prepareOwnerAssistedImageBrief(params: {
    workspaceId: string;
    actorUserId: string;
    prompt: string;
    dimensions: string;
    brandRules: string[];
    now?: Date;
  }): Promise<{
    workflowMode: "owner_assisted";
    status: "waiting_for_owner";
    briefId: string;
    prompt: string;
    dimensions: string;
    brandRules: string[];
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const briefId = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.recordDecision({
      id: briefId,
      requestId: `owner-img:${briefId}`,
      workspaceId: params.workspaceId,
      agentId: "agent-apex-omni",
      operatingMode: "SUBSCRIPTION_PREFERRED",
      requestedCapability: "image_generation",
      selectedModelId: "chatgpt:owner_assisted",
      selectedProvider: "chatgpt_subscription",
      billingCategory: "subscription_allowance",
      cacheHit: false,
      estimatedCostCents: 0,
      actualCostCents: 0,
      routingReason: "Owner-assisted ChatGPT image workflow; waiting for owner asset import",
      outcome: "waiting_for_owner",
      nowIso,
    });
    return {
      workflowMode: "owner_assisted",
      status: "waiting_for_owner",
      briefId,
      prompt: params.prompt.trim(),
      dimensions: params.dimensions.trim(),
      brandRules: params.brandRules,
    };
  }

  public async registerPrompt(params: {
    promptId: string;
    version: string;
    workspaceId: string;
    actorUserId: string;
    agentRole: string;
    purpose: string;
    systemPrompt: string;
    tokenBudget: number;
    approvalState?: "draft" | "approved" | "deprecated";
    now?: Date;
  }): Promise<{ promptId: string; version: string }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO prompt_registry
        (prompt_id, version, workspace_id, agent_role, purpose, system_prompt, token_budget, approval_state, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (prompt_id, version, workspace_id) DO UPDATE SET
         system_prompt = EXCLUDED.system_prompt,
         token_budget = EXCLUDED.token_budget,
         approval_state = EXCLUDED.approval_state,
         updated_at = EXCLUDED.updated_at`,
      [
        params.promptId.trim(),
        params.version.trim(),
        params.workspaceId,
        params.agentRole.trim(),
        params.purpose.trim(),
        params.systemPrompt.trim(),
        params.tokenBudget,
        params.approvalState ?? "draft",
        nowIso,
        nowIso,
      ],
    );
    return { promptId: params.promptId.trim(), version: params.version.trim() };
  }

  public async registerKnowledgePack(params: {
    packId: string;
    version: string;
    workspaceId: string;
    actorUserId: string;
    domain: string;
    content: Record<string, unknown>;
    privacyTier: PrivacyTier;
    now?: Date;
  }): Promise<{ packId: string; version: string; contentSha256: string }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const contentJson = JSON.stringify(params.content);
    const contentSha256 = createHash("sha256").update(contentJson).digest("hex");
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO knowledge_packs
        (pack_id, version, workspace_id, domain, content_json, privacy_tier, content_sha256, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (pack_id, version, workspace_id) DO UPDATE SET
         content_json = EXCLUDED.content_json,
         privacy_tier = EXCLUDED.privacy_tier,
         content_sha256 = EXCLUDED.content_sha256,
         updated_at = EXCLUDED.updated_at`,
      [
        params.packId.trim(),
        params.version.trim(),
        params.workspaceId,
        params.domain.trim(),
        contentJson,
        params.privacyTier,
        contentSha256,
        nowIso,
        nowIso,
      ],
    );
    // Invalidate workspace L1 exact + L2 semantic caches on knowledge pack update (Section 36)
    await this.cache.invalidateWorkspace(params.workspaceId);
    await this.semanticCache.invalidateWorkspace(params.workspaceId);
    return { packId: params.packId.trim(), version: params.version.trim(), contentSha256 };
  }

  public async registerSubscription(params: {
    workspaceId: string;
    actorUserId: string;
    provider: string;
    planName: string;
    integrationMode: "official_oauth" | "owner_assisted" | "api_credits";
    eligibleCapabilities: string[];
    status: "active" | "unverified" | "exhausted" | "revoked";
    now?: Date;
  }): Promise<{ id: string; provider: string; status: string }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO subscription_entitlements
        (id, workspace_id, provider, plan_name, integration_mode, eligible_capabilities_json,
         status, last_verified_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        params.workspaceId,
        params.provider.trim(),
        params.planName.trim(),
        params.integrationMode,
        JSON.stringify(params.eligibleCapabilities),
        params.status,
        params.status === "active" ? nowIso : null,
        nowIso,
        nowIso,
      ],
    );
    return { id, provider: params.provider.trim(), status: params.status };
  }

  public async getRoutingDashboard(workspaceId: string, actorUserId: string): Promise<{
    totalDecisions: number;
    cacheHits: number;
    freeModelCalls: number;
    paidModelCalls: number;
    totalEstimatedCostCents: number;
    cacheHitRate: number;
  }> {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const res = await this.db.query<{
      total: number | string; cache_hits: number | string; free_calls: number | string;
      paid_calls: number | string; total_cost: number | string;
    }>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN cache_hit THEN 1 ELSE 0 END) AS cache_hits,
              SUM(CASE WHEN NOT cache_hit AND billing_category IN ('free_quota','local') THEN 1 ELSE 0 END) AS free_calls,
              SUM(CASE WHEN NOT cache_hit AND estimated_cost_cents > 0 THEN 1 ELSE 0 END) AS paid_calls,
              COALESCE(SUM(estimated_cost_cents),0) AS total_cost
       FROM routing_decisions WHERE workspace_id = $1`,
      [workspaceId],
    );
    const agg = res.rows[0];
    const cacheHits = Number(agg?.cache_hits ?? 0);
    const freeModelCalls = Number(agg?.free_calls ?? 0);
    const paidModelCalls = Number(agg?.paid_calls ?? 0);
    const totalEstimatedCostCents = Number(agg?.total_cost ?? 0);
    const totalDecisions = Number(agg?.total ?? 0);
    return {
      totalDecisions,
      cacheHits,
      freeModelCalls,
      paidModelCalls,
      totalEstimatedCostCents,
      cacheHitRate: totalDecisions > 0 ? Math.round((cacheHits / totalDecisions) * 1000) / 1000 : 0,
    };
  }

  /**
   * Reconciles actual provider cost, latency, Financial Governor reservation, and Circuit Breaker state.
   */
  public async reconcileRoutingOutcome(params: {
    workspaceId: string;
    actorUserId: string;
    decisionId: string;
    actualCostCents: number;
    latencyMs: number;
    outcome: "succeeded" | "failed";
    reservationId?: string | null;
  }): Promise<{ decisionId: string; outcome: "succeeded" | "failed"; actualCostCents: number }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    if (!Number.isInteger(params.actualCostCents) || params.actualCostCents < 0) {
      throw new ValidationError("actualCostCents must be a non-negative integer");
    }

    const rowRes = await this.db.query<{ selected_provider: string; selected_model_id: string }>(
      "SELECT selected_provider, selected_model_id FROM routing_decisions WHERE id = $1 AND workspace_id = $2",
      [params.decisionId, params.workspaceId],
    );
    const row = rowRes.rows[0];
    if (!row) {
      throw new ValidationError(`Routing decision not found: ${params.decisionId}`);
    }

    if (params.reservationId) {
      if (params.outcome === "succeeded") {
        await this.financial.commitReservation(
          params.workspaceId,
          params.reservationId,
          params.actualCostCents,
        );
      } else {
        await this.financial.releaseReservation(params.workspaceId, params.reservationId);
      }
    }

    const cbKey = `${row.selected_provider}:${row.selected_model_id}`;
    if (params.outcome === "succeeded") {
      this.circuitBreaker.recordSuccess(cbKey);
    } else {
      this.circuitBreaker.recordFailure(cbKey, "unavailable");
    }

    await this.persistCircuitState().catch(() => 0);
    await this.db.query(
      `UPDATE routing_decisions
       SET actual_cost_cents = $1, latency_ms = $2, outcome = $3
       WHERE id = $4 AND workspace_id = $5`,
      [
        params.actualCostCents,
        Math.max(0, Math.floor(params.latencyMs)),
        params.outcome,
        params.decisionId,
        params.workspaceId,
      ],
    );

    return {
      decisionId: params.decisionId,
      outcome: params.outcome,
      actualCostCents: params.actualCostCents,
    };
  }

  private async recordDecision(p: {
    id: string;
    requestId: string;
    workspaceId: string;
    agentId: string;
    operatingMode: OperatingMode;
    requestedCapability: string;
    selectedModelId: string;
    selectedProvider: string;
    billingCategory: string;
    cacheHit: boolean;
    estimatedCostCents: number;
    actualCostCents: number;
    routingReason: string;
    outcome: "succeeded" | "blocked" | "failed" | "waiting_for_owner";
    nowIso: string;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO routing_decisions
        (id, request_id, workspace_id, agent_id, operating_mode, requested_capability,
         selected_model_id, selected_provider, billing_category, cache_hit,
         estimated_cost_cents, actual_cost_cents, routing_reason, latency_ms, outcome, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 0, $14, $15)`,
      [
        p.id,
        p.requestId,
        p.workspaceId,
        p.agentId,
        p.operatingMode,
        p.requestedCapability,
        p.selectedModelId,
        p.selectedProvider,
        p.billingCategory,
        p.cacheHit,
        p.estimatedCostCents,
        p.actualCostCents,
        p.routingReason,
        p.outcome,
        p.nowIso,
      ],
    );
  }
}
