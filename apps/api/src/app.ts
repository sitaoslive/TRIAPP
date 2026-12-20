import type { Server } from "node:http";
import { z } from "zod";
import type { AppConfig } from "./config/env.js";
import type { DatabaseClient } from "./db/types.js";
import { createCoreRoutes } from "./http/routes.js";
import { createApiServer } from "./http/server.js";
import type { Logger } from "./logging/logger.js";
import { UniversalAgentManager } from "./modules/agent-manager/agent-manager.js";
import { SlashCommandEngine } from "./modules/agent-manager/slash-commands.js";
import { AgentManifestRegistry } from "./modules/agents/agent-registry.js";
import {
  AgentEvaluationRunner,
  SpecialistDelegationService,
} from "./modules/agents/team-delegation.js";
import { ApexExecutiveEngine } from "./modules/apex/apex-executive-engine.js";
import { PrivateAssetService } from "./modules/assets/asset-service.js";
import { AuthTokenService } from "./modules/auth/token-service.js";
import { CapabilityStoreService } from "./modules/capabilities/capability-store.js";
import { CinemaService } from "./modules/cinema/cinema-service.js";
import { CommerceAndFinancialLedger } from "./modules/commerce/commerce-ledger.js";
import { DesignShowroomService } from "./modules/commerce/design-showroom.js";
import { UnifiedCommercialOsService } from "./modules/commerce/unified-commercial-os.js";
import { EmergencyControlsService } from "./modules/control/emergency-controls.js";
import { EventOutboxService } from "./modules/events/outbox-service.js";
import { FinancialGovernor } from "./modules/financial/financial-governor.js";
import { FeatureFlagService } from "./modules/flags/feature-flags.js";
import { GovernanceService } from "./modules/governance/governance-service.js";
import { HermesRouter, WebhookHermesTransport, type HermesTransportAdapter } from "./modules/hermes/hermes-router.js";
import { HermesSessionService } from "./modules/hermes/hermes-session-service.js";
import {
  ApifyHttpAdapter,
  ElevenLabsHttpAdapter,
  GhlRestV2Adapter,
  RenderWorkflowsAdapter,
  StripeHttpAdapter,
} from "./modules/integrations/external-adapters.js";
import { GhlAdapter } from "./modules/integrations/ghl-adapter.js";
import { StripeCheckoutAdapter } from "./modules/integrations/stripe-checkout.js";
import { SupabaseStorageAdapter } from "./modules/integrations/storage-adapter.js";
import { YouTubeApiAdapter } from "./modules/youtube/youtube-api-adapter.js";
import { CreativeStudioPipeline } from "./modules/cinema/creative-studio.js";
import { ProfitEngine } from "./modules/revenue/profit-engine.js";
import { CustomerJourneyEngine } from "./modules/revenue/customer-journey.js";
import { GhlSyncRegistryService } from "./modules/integrations/ghl-sync-registry.js";
import { KnowledgeContextCompiler } from "./modules/intelligence/context-compiler.js";
import { GoalAndAutonomyEngine } from "./modules/intelligence/goal-and-autonomy-engine.js";
import { YouTubeBusinessEngine } from "./modules/youtube/youtube-business-engine.js";
import { SystemIntegrityEngine } from "./modules/integrity/integrity-engine.js";
import { JarvisCommandRouter } from "./modules/jarvis/command-router.js";
import { DocumentIngestionService } from "./modules/knowledge/document-ingestion.js";
import { ContinuousLearningEngine } from "./modules/learning/learning-engine.js";
import { McpServerRegistry } from "./modules/mcp/mcp-registry.js";
import { ScopedMemoryService } from "./modules/memory/memory-service.js";
import { MissionAndSentinelEngine } from "./modules/missions/mission-engine.js";
import { NexusOrchestrator } from "./modules/nexus/nexus-orchestrator.js";
import { UniversalPlatformOpsService } from "./modules/platform/universal-platform-ops.js";
import { ProactiveTriggerEvaluator } from "./modules/proactive/proactive-evaluator.js";
import { GovernedExecutionProtocol } from "./modules/protocol/execution-protocol.js";
import { NeokensHttpAdapter, OmniRouteHttpAdapter } from "./modules/providers/http-adapters.js";
import { CanonicalModelGateway, parseVerifiedModelCatalog } from "./modules/providers/model-gateway.js";
import { GovernedAgentRuntime } from "./modules/agents/agent-runtime.js";
import { registerGovernedTools } from "./modules/agents/governed-tools.js";
import { createHermesOutboxSink } from "./modules/hermes/hermes-router.js";
import { NexusWorkerRuntime, buildNexusHandlers } from "./modules/nexus/worker-runtime.js";
import { ClientAcquisitionFactory } from "./modules/revenue/acquisition-factory.js";
import { RevenueIntelligenceEngine } from "./modules/revenue/revenue-engine.js";
import { SkillFactoryEngine } from "./modules/skills/skill-factory.js";
import { SkillRegistryService } from "./modules/skills/skill-registry.js";
import { ToolGateway } from "./modules/tools/tool-gateway.js";
import { VoiceSessionService } from "./modules/voice/voice-session-service.js";
import { WealthAndExpansionService } from "./modules/wealth/wealth-expansion-service.js";
import { WebhookGateway } from "./modules/webhooks/webhook-gateway.js";
import { WorkspaceService } from "./modules/workspaces/workspace-service.js";
import { assertSafeOutboundUrl } from "./modules/security/outbound-url.js";

export interface BuiltApiApplication {
  server: Server;
  services: {
    auth: AuthTokenService;
    workspaces: WorkspaceService;
    financial: FinancialGovernor;
    outbox: EventOutboxService;
    nexus: NexusOrchestrator;
    hermes: HermesRouter;
    emergency: EmergencyControlsService;
    toolGateway: ToolGateway;
    memory: ScopedMemoryService;
    missions: MissionAndSentinelEngine;
    commerce: CommerceAndFinancialLedger;
    governance: GovernanceService;
    flags: FeatureFlagService;
    webhooks: WebhookGateway;
    agents: AgentManifestRegistry;
    assets: PrivateAssetService;
    hermesSessions: HermesSessionService;
    skills: SkillRegistryService;
    mcpServers: McpServerRegistry;
    documents: DocumentIngestionService;
    jarvis: JarvisCommandRouter;
    voice: VoiceSessionService;
    proactive: ProactiveTriggerEvaluator;
    capabilities: CapabilityStoreService;
    delegations: SpecialistDelegationService;
    evaluator: AgentEvaluationRunner;
    cinema: CinemaService;
    agentManager: UniversalAgentManager;
    slashCommands: SlashCommandEngine;
    modelGateway: CanonicalModelGateway;
    agentRuntime: GovernedAgentRuntime;
    nexusWorker: NexusWorkerRuntime;
    workerInvokerConfig: { workerUrl: string | null; secretConfigured: boolean };
    outboxSink: (event: { eventId: string; workspaceId: string; eventType: string; payload: Record<string, unknown> }) => Promise<void>;
    omnirouteAdapter: OmniRouteHttpAdapter;
    neokensAdapter: NeokensHttpAdapter;
    integrity: SystemIntegrityEngine;
    revenue: RevenueIntelligenceEngine;
    apex: ApexExecutiveEngine;
    learning: ContinuousLearningEngine;
    protocol: GovernedExecutionProtocol;
    skillFactory: SkillFactoryEngine;
    acquisition: ClientAcquisitionFactory;
    ghlSync: GhlSyncRegistryService;
    youtube: YouTubeBusinessEngine;
    contextCompiler: KnowledgeContextCompiler;
    goalAutonomy: GoalAndAutonomyEngine;
    unifiedCommercial: UnifiedCommercialOsService;
    designShowroom: DesignShowroomService;
    wealthExpansion: WealthAndExpansionService;
    platformOps: UniversalPlatformOpsService;
    integrations: {
      ghl: GhlRestV2Adapter;
      stripe: StripeHttpAdapter;
      elevenlabs: ElevenLabsHttpAdapter;
      apify: ApifyHttpAdapter;
      render: RenderWorkflowsAdapter;
      ghlAdapter: GhlAdapter;
      stripeCheckout: StripeCheckoutAdapter;
      youtubeApi: YouTubeApiAdapter;
      storage: SupabaseStorageAdapter;
      creativeStudio: CreativeStudioPipeline;
      profitEngine: ProfitEngine;
      customerJourney: CustomerJourneyEngine;
    };
  };
}

export function buildApiApplication(deps: {
  config: AppConfig;
  db: DatabaseClient;
  logger: Logger;
  transports?: readonly HermesTransportAdapter[];
  /** Integrator env additions (see report): verified catalogs / worker / webhook. */
  verifiedCatalogs?: { omniroute?: string; neokens?: string };
  workerUrl?: string;
  hermesWebhookUrl?: string;
  outboxSinkUrl?: string;
}): BuiltApiApplication {
  const extraConfig = deps.config as unknown as Record<string, string | undefined>;
  const auth = new AuthTokenService({
    secret: deps.config.TRINITY_AUTH_TOKEN_SECRET,
    issuer: deps.config.TRINITY_AUTH_ISSUER,
    audience: deps.config.TRINITY_AUTH_AUDIENCE,
  });
  const workspaces = new WorkspaceService(deps.db);
  const financial = new FinancialGovernor(
    deps.db,
    deps.config.TRINITY_PREPAID_ONLY,
    undefined,
    deps.config.NODE_ENV !== "test",
  );
  const outbox = new EventOutboxService(deps.db, { logger: deps.logger });
  const nexus = new NexusOrchestrator(deps.db, financial, outbox);
  const hermesWebhookUrl = deps.hermesWebhookUrl ?? extraConfig.HERMES_WEBHOOK_URL;
  const hermes = new HermesRouter(deps.db, {
    transports: [
      ...(deps.transports ?? []),
      ...(hermesWebhookUrl
        ? [new WebhookHermesTransport({ url: hermesWebhookUrl,
            ...(deps.config.INTERNAL_WORKER_SECRET ? { secret: deps.config.INTERNAL_WORKER_SECRET } : {}) })]
        : []),
    ],
  });
  const emergency = new EmergencyControlsService(deps.db);
  const governance = new GovernanceService(deps.db, workspaces, outbox);
  const toolGateway = new ToolGateway({ workspaces, financial, emergency, db: deps.db, logger: deps.logger, governance });
  const memory = new ScopedMemoryService(deps.db, workspaces);
  const missions = new MissionAndSentinelEngine(deps.db, workspaces, outbox);
  const commerce = new CommerceAndFinancialLedger(deps.db, outbox);
  const flags = new FeatureFlagService(deps.db);
  const webhooks = new WebhookGateway(deps.db, outbox, {
    providerSecrets: WebhookGateway.providerSecretsFromEnv(
      deps.config as unknown as Record<string, string | undefined>),
  });
  const agents = new AgentManifestRegistry();
  const assets = new PrivateAssetService(deps.db, workspaces);
  const hermesSessions = new HermesSessionService(deps.db, workspaces);
  const skills = new SkillRegistryService(deps.db, workspaces, agents);
  const mcpServers = new McpServerRegistry(deps.db);
  const documents = new DocumentIngestionService(deps.db, workspaces);
  const agentManager = new UniversalAgentManager({
    db: deps.db,
    workspaces,
    financial,
    emergency,
  });
  const omnirouteAdapter = new OmniRouteHttpAdapter({
    ...(deps.config.OMNIROUTE_BASE_URL ? { baseUrl: deps.config.OMNIROUTE_BASE_URL } : {}),
    ...(deps.config.OMNIROUTE_API_KEY ? { apiKey: deps.config.OMNIROUTE_API_KEY } : {}),
    timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    verifiedModels: parseVerifiedModelCatalog(
      deps.verifiedCatalogs?.omniroute ?? extraConfig.OMNIROUTE_VERIFIED_MODELS_JSON, "omniroute"),
  });
  const neokensAdapter = new NeokensHttpAdapter({
    ...(deps.config.NEOKENS_BASE_URL ? { baseUrl: deps.config.NEOKENS_BASE_URL } : {}),
    ...(deps.config.NEOKENS_API_KEY ? { apiKey: deps.config.NEOKENS_API_KEY } : {}),
    protocol: deps.config.NEOKENS_PROTOCOL,
    timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    verifiedModels: parseVerifiedModelCatalog(
      deps.verifiedCatalogs?.neokens ?? extraConfig.NEOKENS_VERIFIED_MODELS_JSON, "neokens"),
  });
  const modelGateway = new CanonicalModelGateway({
    financial, emergency, logger: deps.logger,
    circuit: {
      onSuccess: (provider, modelId) => {
        agentManager.circuitBreaker.recordSuccess(`${provider}:${provider}:${modelId}`);
        return agentManager.persistCircuitState().then(() => undefined);
      },
      onFailure: (provider, modelId) => {
        agentManager.circuitBreaker.recordFailure(`${provider}:${provider}:${modelId}`, "unavailable");
        return agentManager.persistCircuitState().then(() => undefined);
      },
      isOpen: (provider, modelId) =>
        !agentManager.circuitBreaker.isAllowed(`${provider}:${provider}:${modelId}`),
    },
  });
  agentManager.attachModelGateway(modelGateway);
  if (omnirouteAdapter.isConfigured()) {
    memory.setEmbeddingAdapter({
      configured: true,
      embed: (text: string) => omnirouteAdapter.embed(text),
    });
  }
  if (omnirouteAdapter.isConfigured()) {
    modelGateway.registerAdapter(omnirouteAdapter);
  }
  if (neokensAdapter.isConfigured()) {
    modelGateway.registerAdapter(neokensAdapter);
  }
  const integrity = new SystemIntegrityEngine({
    db: deps.db,
    workspaces,
    emergency,
    omniroute: omnirouteAdapter,
    neokens: neokensAdapter,
  });
  const revenue = new RevenueIntelligenceEngine({
    db: deps.db,
    workspaces,
    outbox,
  });
  const apex = new ApexExecutiveEngine({
    db: deps.db,
    workspaces,
    commerce,
    agentManager,
    integrity,
    revenue,
    modelGateway,
    nexus,
    governance,
  });
  const learning = new ContinuousLearningEngine({
    db: deps.db,
    workspaces,
    outbox,
    governance,
  });
  const protocol = new GovernedExecutionProtocol({
    workspaces,
    nexus,
    financial,
    missions,
    memory,
    emergency,
    outbox,
  });
  const skillFactory = new SkillFactoryEngine({
    db: deps.db,
    workspaces,
    outbox,
    revenue,
    commerce,
    assets,
    protocol,
  });
  const acquisition = new ClientAcquisitionFactory({
    db: deps.db,
    workspaces,
    assets,
    commerce,
    outbox,
  });
  const integrations = {
    ghl: new GhlRestV2Adapter({
      ...(deps.config.GHL_API_KEY ? { apiKey: deps.config.GHL_API_KEY } : {}),
      ...(deps.config.GHL_LOCATION_ID ? { locationId: deps.config.GHL_LOCATION_ID } : {}),
      timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    }),
    stripe: new StripeHttpAdapter({
      ...(deps.config.STRIPE_SECRET_KEY ? { secretKey: deps.config.STRIPE_SECRET_KEY } : {}),
      ...(deps.config.STRIPE_WEBHOOK_SECRET ? { webhookSecret: deps.config.STRIPE_WEBHOOK_SECRET } : {}),
      timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    }),
    elevenlabs: new ElevenLabsHttpAdapter({
      ...(deps.config.ELEVENLABS_API_KEY ? { apiKey: deps.config.ELEVENLABS_API_KEY } : {}),
      ...(deps.config.ELEVENLABS_VOICE_ID ? { defaultVoiceId: deps.config.ELEVENLABS_VOICE_ID } : {}),
      timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    }),
    apify: new ApifyHttpAdapter({
      ...(deps.config.APIFY_API_TOKEN ? { token: deps.config.APIFY_API_TOKEN } : {}),
      timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    }),
    render: new RenderWorkflowsAdapter({
      ...(deps.config.RENDER_API_BASE_URL ? { baseUrl: deps.config.RENDER_API_BASE_URL } : {}),
      ...(deps.config.RENDER_API_KEY ? { apiKey: deps.config.RENDER_API_KEY } : {}),
      ...(deps.config.RENDER_WORKFLOW_SERVICE_ID
        ? { serviceId: deps.config.RENDER_WORKFLOW_SERVICE_ID }
        : {}),
      backupEnabled: deps.config.N8N_BACKUP_ENABLED,
      ...(deps.config.N8N_BACKUP_WEBHOOK_URL
        ? { backupWebhookUrl: deps.config.N8N_BACKUP_WEBHOOK_URL }
        : {}),
      ...(deps.config.N8N_BACKUP_SIGNING_SECRET
        ? { backupSigningSecret: deps.config.N8N_BACKUP_SIGNING_SECRET }
        : {}),
      timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    }),
    // C-lot adapters: fail-closed without credentials; no fake success.
    ghlAdapter: new GhlAdapter({
      ...(deps.config.GHL_API_KEY ? { apiKey: deps.config.GHL_API_KEY } : {}),
      ...(deps.config.GHL_LOCATION_ID ? { locationId: deps.config.GHL_LOCATION_ID } : {}),
      ...(deps.config.GHL_WEBHOOK_PUBLIC_KEY ? { webhookPublicKey: deps.config.GHL_WEBHOOK_PUBLIC_KEY } : {}),
      timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    }),
    stripeCheckout: new StripeCheckoutAdapter({
      ...(deps.config.STRIPE_SECRET_KEY ? { secretKey: deps.config.STRIPE_SECRET_KEY } : {}),
      ...(deps.config.STRIPE_CHECKOUT_SUCCESS_URL ? { successUrl: deps.config.STRIPE_CHECKOUT_SUCCESS_URL } : {}),
      ...(deps.config.STRIPE_CHECKOUT_CANCEL_URL ? { cancelUrl: deps.config.STRIPE_CHECKOUT_CANCEL_URL } : {}),
      allowLive: deps.config.STRIPE_ALLOW_LIVE,
      timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    }),
    youtubeApi: new YouTubeApiAdapter({
      ...(deps.config.YOUTUBE_ACCESS_TOKEN ? { accessToken: deps.config.YOUTUBE_ACCESS_TOKEN } : {}),
      ...(deps.config.YOUTUBE_CLIENT_ID ? { clientId: deps.config.YOUTUBE_CLIENT_ID } : {}),
      ...(deps.config.YOUTUBE_CLIENT_SECRET ? { clientSecret: deps.config.YOUTUBE_CLIENT_SECRET } : {}),
      ...(deps.config.YOUTUBE_REFRESH_TOKEN ? { refreshToken: deps.config.YOUTUBE_REFRESH_TOKEN } : {}),
      timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    }),
    storage: new SupabaseStorageAdapter({
      ...(deps.config.SUPABASE_URL ? { supabaseUrl: deps.config.SUPABASE_URL } : {}),
      ...(deps.config.SUPABASE_SERVICE_ROLE_KEY ? { serviceRoleKey: deps.config.SUPABASE_SERVICE_ROLE_KEY } : {}),
      timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    }),
    creativeStudio: new CreativeStudioPipeline({}),
    profitEngine: new ProfitEngine(),
    customerJourney: new CustomerJourneyEngine({}),
  };
  const slashCommands = new SlashCommandEngine({
    workspaces,
    agentManager,
    commerce,
    omniroute: omnirouteAdapter,
    neokens: neokensAdapter,
  });
  const wealthExpansion = new WealthAndExpansionService({
    db: deps.db,
    workspaces,
    commerce,
  });
  const jarvis = new JarvisCommandRouter({
    workspaces,
    emergency,
    commerce,
    agents,
    memory,
    slashCommands,
    apex,
    revenue,
    integrity,
    skillFactory,
    acquisition,
    wealthExpansion,
  });
  const voice = new VoiceSessionService(deps.db, workspaces, jarvis, nexus);
  const proactive = new ProactiveTriggerEvaluator(deps.db, workspaces, outbox);
  const capabilities = new CapabilityStoreService(deps.db, agents, mcpServers);
  const delegations = new SpecialistDelegationService(workspaces, emergency);
  const evaluator = new AgentEvaluationRunner(jarvis);
  const cinema = new CinemaService({
    db: deps.db,
    workspaces,
    financial,
    emergency,
    outbox,
  });
  const ghlSync = new GhlSyncRegistryService(deps.db);
  const youtube = new YouTubeBusinessEngine(deps.db);
  const contextCompiler = new KnowledgeContextCompiler(deps.db);
  const goalAutonomy = new GoalAndAutonomyEngine(deps.db);
  const unifiedCommercial = new UnifiedCommercialOsService({
    db: deps.db,
    workspaces,
    outbox,
  });
  const designShowroom = new DesignShowroomService({
    db: deps.db,
    workspaces,
    outbox,
    unifiedCommercial,
    commerce,
  });
  const platformOps = new UniversalPlatformOpsService({
    db: deps.db,
    workspaces,
  });

  // B-001: registered governed tools (real services; unregistered = blocked).
  toolGateway.register({
    toolId: "memory.query", description: "Hybrid memory retrieval (lexical labeled / embedding)",
    requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(50).optional() }),
    outputSchema: z.object({ results: z.array(z.object({ id: z.string(), content: z.string(), score: z.number(), retrievalMode: z.string() })) }),
    execute: async (input, ctx) => {
      const results = await memory.semanticRetrieve({
        workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId,
        query: input.query, limit: input.limit ?? 10, allowLexicalFallback: true,
      });
      return { output: { results: results.map((r) => ({ id: r.record.id, content: r.record.content, score: r.score, retrievalMode: r.retrievalMode })) }, actualCostCents: 0 };
    },
  });
  toolGateway.register({
    toolId: "memory.store", description: "Store scoped memory (approval-gated)",
    requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true,
    inputSchema: z.object({ content: z.string().min(1), category: z.enum(["executive", "personal", "business", "project", "episodic", "semantic", "procedural", "creative", "technical", "commercial", "financial"]).default("semantic") }),
    outputSchema: z.object({ id: z.string() }),
    execute: async (input, ctx) => {
      const record = await memory.store({
        workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId,
        category: input.category ?? "semantic", epistemicType: "verified_fact",
        provenance: `agent_tool:${ctx.idempotencyKey}`, confidence: 0.9,
        sensitivity: "internal", content: input.content,
      });
      return { output: { id: record.id }, actualCostCents: 0 };
    },
  });
  toolGateway.register({
    toolId: "nexus.job.submit", description: "Submit bounded NEXUS job",
    requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({ jobType: z.string().min(1), payload: z.record(z.unknown()).default({}) }),
    outputSchema: z.object({ jobId: z.string(), status: z.string() }),
    execute: async (input, ctx) => {
      const job = await nexus.submitJob({
        workspaceId: ctx.workspaceId, jobType: input.jobType,
        idempotencyKey: ctx.idempotencyKey, payload: input.payload ?? {}, estimatedCostCents: 0,
      });
      return { output: { jobId: job.id, status: job.status }, actualCostCents: 0 };
    },
  });
  toolGateway.register({
    toolId: "mission.propose", description: "Propose mission as NEXUS job (no execution)",
    requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({ title: z.string().min(1), rationale: z.string().default("") }),
    outputSchema: z.object({ jobId: z.string(), status: z.string() }),
    execute: async (input, ctx) => {
      const job = await nexus.submitJob({
        workspaceId: ctx.workspaceId, jobType: "apex.morning_briefing",
        idempotencyKey: ctx.idempotencyKey,
        payload: { proposedMission: input.title, rationale: input.rationale },
        estimatedCostCents: 0,
      });
      return { output: { jobId: job.id, status: "proposed_not_executed" }, actualCostCents: 0 };
    },
  });
  toolGateway.register({
    toolId: "briefing.prepare", description: "APEX briefing from real state",
    requiredRole: "owner", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({ briefingType: z.enum(["morning", "end_of_day"]).default("morning") }),
    outputSchema: z.object({ executiveSummary: z.string(), alerts: z.number() }),
    execute: async (input, ctx) => {
      const briefing = await apex.generateBriefing({
        workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, briefingType: input.briefingType ?? "morning",
      });
      return { output: { executiveSummary: briefing.executiveSummary, alerts: briefing.alerts.length }, actualCostCents: 0 };
    },
  });
  toolGateway.register({
    toolId: "finance.pnl.compute", description: "Verified P&L from ledger",
    requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({}),
    outputSchema: z.object({ collectedRevenueCents: z.number(), netProfitCents: z.number() }),
    execute: async (_input, ctx) => {
      const pnl = await commerce.computeVerifiedProfitLoss(ctx.workspaceId);
      return { output: { collectedRevenueCents: pnl.collectedRevenueCents, netProfitCents: pnl.netProfitCents }, actualCostCents: 0 };
    },
  });
  toolGateway.register({
    toolId: "sentinel.inspect", description: "Prepare evidence hash (not independent certification)",
    requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({ targetRef: z.string().min(1) }),
    outputSchema: z.object({ status: z.string(), targetRef: z.string() }),
    execute: async (input, ctx) => {
      const job = await nexus.submitJob({
        workspaceId: ctx.workspaceId, jobType: "sentinel.integrity_audit",
        idempotencyKey: ctx.idempotencyKey, payload: { targetRef: input.targetRef },
        estimatedCostCents: 0,
      });
      return { output: { status: `queued:${job.id}:requires_independent_sentinel`, targetRef: input.targetRef }, actualCostCents: 0 };
    },
  });
  registerGovernedTools(toolGateway, { db: deps.db, memory, nexus, apex, commerce, financial });
  // Non-blocking catalog verification: fail-closed inside gateway if discovery
  // is unavailable; startup must not depend on live providers.
  void modelGateway.verifyCatalogAgainstDiscovery().catch(() => undefined);
  const agentRuntime = new GovernedAgentRuntime({
    agents, tools: toolGateway, gateway: modelGateway, db: deps.db, logger: deps.logger,
    promptHints: async (workspaceId, actorUserId) =>
      (await learning.getActiveAdjustments({ workspaceId, actorUserId }).catch(() => []))
        .filter((a) => a.kind === "prompt_hint").map((a) => a.value),
  });
  const nexusWorker = new NexusWorkerRuntime({
    nexus, handlers: buildNexusHandlers(deps.db), logger: deps.logger,
  });
  const workerUrl = deps.workerUrl ?? extraConfig.INTERNAL_WORKER_URL ?? null;
  const outboxSinkUrl = deps.outboxSinkUrl ?? extraConfig.OUTBOX_SINK_URL;
  const outboxSink = async (event: { eventId: string; workspaceId: string; eventType: string; payload: Record<string, unknown> }): Promise<void> => {
    // Internal consumers first (real work), then optional external webhook.
    if (event.eventType === "hermes.dispatch.requested") {
      await createHermesOutboxSink(hermes, governance)(event);
      return;
    }
    if (outboxSinkUrl) {
      assertSafeOutboundUrl(outboxSinkUrl, "outbox-sink");
      const response = await fetch(outboxSinkUrl, {
        method: "POST", redirect: "error",
        headers: { "Content-Type": "application/json", "Idempotency-Key": event.eventId,
          ...(deps.config.INTERNAL_WORKER_SECRET
            ? { "X-Internal-Worker-Secret": deps.config.INTERNAL_WORKER_SECRET } : {}) },
        body: JSON.stringify(event), signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error(`outbox sink HTTP ${response.status}`);
      return;
    }
    // Durable audit consumer for internal domain events (explicit, not external delivery).
    await deps.db.query(
      `INSERT INTO audit_logs (id, workspace_id, actor_id, action, resource_type, resource_id, outcome, metadata_json, created_at)
       VALUES ($1,$2,'outbox-dispatcher',$3,'event_outbox',$4,'allowed',$5,$6)
       ON CONFLICT (id) DO NOTHING`,
      [`outbox-consumed:${event.eventId}`, event.workspaceId, `outbox.consumed.${event.eventType}`,
       event.eventId, JSON.stringify({ eventType: event.eventType }), new Date().toISOString()],
    );
  };

  const routes = createCoreRoutes({
    auth,
    workspaces,
    outbox,
    financial,
    nexus,
    hermes,
    emergency,
    memory,
    missions,
    commerce,
    governance,
    flags,
    webhooks,
    agents,
    assets,
    hermesSessions,
    skills,
    mcpServers,
    documents,
    jarvis,
    voice,
    proactive,
    capabilities,
    delegations,
    cinema,
    agentManager,
    slashCommands,
    omnirouteAdapter,
    neokensAdapter,
    integrity,
    revenue,
    apex,
    learning,
    protocol,
    skillFactory,
    acquisition,
    ghlSync,
    youtube,
    contextCompiler,
    goalAutonomy,
    unifiedCommercial,
    designShowroom,
    wealthExpansion,
    platformOps,
    integrations,
  });

  const server = createApiServer({
    config: deps.config,
    db: deps.db,
    logger: deps.logger,
    routes,
  });

  return {
    server,
    services: {
      auth,
      workspaces,
      financial,
      outbox,
      nexus,
      hermes,
      emergency,
      toolGateway,
      memory,
      missions,
      commerce,
      governance,
      flags,
      webhooks,
      agents,
      assets,
      hermesSessions,
      skills,
      mcpServers,
      documents,
      jarvis,
      voice,
      proactive,
      capabilities,
      delegations,
      evaluator,
      cinema,
      agentManager,
      slashCommands,
      modelGateway,
      agentRuntime,
      nexusWorker,
      workerInvokerConfig: { workerUrl, secretConfigured: Boolean(deps.config.INTERNAL_WORKER_SECRET) },
      outboxSink,
      omnirouteAdapter,
      neokensAdapter,
      integrity,
      revenue,
      apex,
      learning,
      protocol,
      skillFactory,
      acquisition,
      ghlSync,
      youtube,
      contextCompiler,
      goalAutonomy,
      unifiedCommercial,
      designShowroom,
      wealthExpansion,
      platformOps,
      integrations,
    },
  };
}
