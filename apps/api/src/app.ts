import type { Server } from "node:http";
import type { AppConfig } from "./config/env.js";
import type { DatabaseClient } from "./db/types.js";
import { createCoreRoutes } from "./http/routes.js";
import { createApiServer } from "./http/server.js";
import type { Logger } from "./logging/logger.js";
import type { RateLimitStore } from "./modules/security/rate-limit-store.js";
import { UniversalAgentManager } from "./modules/agent-manager/agent-manager.js";
import { SlashCommandEngine } from "./modules/agent-manager/slash-commands.js";
import { AgentManifestRegistry, createFullAgentRegistry } from "./modules/agents/agent-registry.js";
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
import { OmniRouteVisionAdapter } from "./modules/commerce/vision-adapter.js";
import { PushTokenService } from "./modules/push/push-token-service.js";
import { PhoneReadService } from "./modules/phone/phone-read-service.js";
import { UnifiedCommercialOsService } from "./modules/commerce/unified-commercial-os.js";
import { EmergencyControlsService } from "./modules/control/emergency-controls.js";
import { EventOutboxService } from "./modules/events/outbox-service.js";
import { FinancialGovernor } from "./modules/financial/financial-governor.js";
import { FeatureFlagService } from "./modules/flags/feature-flags.js";
import { GovernanceService } from "./modules/governance/governance-service.js";
import { HermesRouter, HttpChannelHermesTransport, WebhookHermesTransport, type HermesTransportAdapter } from "./modules/hermes/hermes-router.js";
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
import { DurableRevenueCatalogue } from "./modules/revenue-engine/durable-catalogue.js";
import { DurableCustomerJourney } from "./modules/revenue/durable-customer-journey.js";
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
import { EnterpriseNativeService } from "./modules/enterprise-native/enterprise-native.js";
import { DurableBridgeQueue, type BridgeQueueStore } from "./modules/jarvis/bridge-queue.js";
import { DurableAgentFabric } from "./modules/agent-fabric/durable-agent-fabric.js";
import { AGENT_MISSION_JOB_TYPE, NexusOrchestrator } from "./modules/nexus/nexus-orchestrator.js";
import { UniversalPlatformOpsService } from "./modules/platform/universal-platform-ops.js";
import { ProactiveTriggerEvaluator } from "./modules/proactive/proactive-evaluator.js";
import { GovernedExecutionProtocol } from "./modules/protocol/execution-protocol.js";
import { ClaudeHttpAdapter, NeokensHttpAdapter, OmniRouteHttpAdapter, OpenAiCompatibleHttpAdapter } from "./modules/providers/http-adapters.js";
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
    enterpriseNative: EnterpriseNativeService;
    bridgeQueue: BridgeQueueStore | undefined;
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
    agentMissionFabric: DurableAgentFabric;
    nexusWorker: NexusWorkerRuntime;
    workerInvokerConfig: { workerUrl: string | null; secretConfigured: boolean };
    outboxSink: (event: { eventId: string; workspaceId: string; eventType: string; payload: Record<string, unknown> }) => Promise<void>;
    omnirouteAdapter: OmniRouteHttpAdapter;
    neokensAdapter: NeokensHttpAdapter;
    openaiAdapter: OpenAiCompatibleHttpAdapter;
    claudeAdapter: ClaudeHttpAdapter;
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
    pushTokens: PushTokenService;
    phone: PhoneReadService;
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
      customerJourney: DurableCustomerJourney;
      revenueCatalogue: DurableRevenueCatalogue;
    };
  };
}

export function buildApiApplication(deps: {
  config: AppConfig;
  db: DatabaseClient;
  logger: Logger;
  transports?: readonly HermesTransportAdapter[];
  /** Integrator env additions (see report): verified catalogs / worker / webhook. */
  verifiedCatalogs?: { omniroute?: string; neokens?: string; openai?: string; claude?: string };
  workerUrl?: string;
  hermesWebhookUrl?: string;
  outboxSinkUrl?: string;
  /** Test/commissioning injection; defaults to engine-selected store. */
  rateLimitStore?: RateLimitStore;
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
  const emergency = new EmergencyControlsService(deps.db);
  const governance = new GovernanceService(deps.db, workspaces, outbox);
  const hermesSessions = new HermesSessionService(deps.db, workspaces);
  const hermesWebhookUrl = deps.hermesWebhookUrl ?? deps.config.HERMES_WEBHOOK_URL;
  const hermesSecret = deps.config.INTERNAL_WORKER_SECRET
    ? { secret: deps.config.INTERNAL_WORKER_SECRET } : {};
  const hermes = new HermesRouter(deps.db, {
    governance, outbox, sessions: hermesSessions,
    transports: [
      ...(deps.transports ?? []),
      ...(hermesWebhookUrl
        ? [new WebhookHermesTransport({ url: hermesWebhookUrl, ...hermesSecret })] : []),
      ...(deps.config.HERMES_EMAIL_WEBHOOK_URL
        ? [new HttpChannelHermesTransport("email", { url: deps.config.HERMES_EMAIL_WEBHOOK_URL, ...hermesSecret })] : []),
      ...(deps.config.HERMES_SMS_WEBHOOK_URL
        ? [new HttpChannelHermesTransport("sms", { url: deps.config.HERMES_SMS_WEBHOOK_URL, ...hermesSecret })] : []),
      ...(deps.config.HERMES_PUSH_WEBHOOK_URL
        ? [new HttpChannelHermesTransport("push", { url: deps.config.HERMES_PUSH_WEBHOOK_URL, ...hermesSecret })] : []),
    ],
  });
  const toolGateway = new ToolGateway({ workspaces, financial, emergency, db: deps.db, logger: deps.logger, governance });
  const memory = new ScopedMemoryService(deps.db, workspaces);
  const missions = new MissionAndSentinelEngine(deps.db, workspaces, outbox);
  // Stage 4 native enterprise integration: registry/missions/bridge/Jarvis
  // reads on the real DatabaseClient. Bootstrap identity is the existing
  // INTERNAL_WORKER_SECRET (hashed at rest, never sent to the frontend);
  // unset = bridge fails closed. Production remains NO-GO.
  const enterpriseNative = new EnterpriseNativeService(deps.db, {
    bootstrapToken: deps.config.INTERNAL_WORKER_SECRET,
  });
  // Jarvis V6: durable bridge queue on the real DatabaseClient whenever
  // an engine is configured; no engine = honestly-labeled memory fallback
  // inside routes. VAPID keys gate push subscribe; sender stays off.
  const bridgeQueue: BridgeQueueStore | undefined =
    deps.db.engine === "none" ? undefined : new DurableBridgeQueue(deps.db);
  const vapid = {
    ...(deps.config.TRINITY_VAPID_PUBLIC_KEY
      ? { publicKey: deps.config.TRINITY_VAPID_PUBLIC_KEY } : {}),
    ...(deps.config.TRINITY_VAPID_PRIVATE_KEY
      ? { privateKey: deps.config.TRINITY_VAPID_PRIVATE_KEY } : {}),
    ...(deps.config.TRINITY_VAPID_SUBJECT
      ? { subject: deps.config.TRINITY_VAPID_SUBJECT } : {}),
  };
  const commerce = new CommerceAndFinancialLedger(deps.db, outbox);
  const flags = new FeatureFlagService(deps.db);
  const webhooks = new WebhookGateway(deps.db, outbox, {
    providerSecrets: WebhookGateway.providerSecretsFromEnv(
      deps.config as unknown as Record<string, string | undefined>),
  });
  // B-001: core + 15 commercial specialist manifests (20 agents).
  const agents = createFullAgentRegistry();
  const assets = new PrivateAssetService(deps.db, workspaces);
  const skills = new SkillRegistryService(deps.db, workspaces, agents);
  const mcpServers = new McpServerRegistry(deps.db);
  const documents = new DocumentIngestionService(deps.db, workspaces);
  const agentManager = new UniversalAgentManager({
    db: deps.db,
    workspaces,
    financial,
    emergency,
  });
  const omniVerifiedModels = parseVerifiedModelCatalog(
    deps.verifiedCatalogs?.omniroute ?? extraConfig.OMNIROUTE_VERIFIED_MODELS_JSON, "omniroute");
  const omnirouteAdapter = new OmniRouteHttpAdapter({
    ...(deps.config.OMNIROUTE_BASE_URL ? { baseUrl: deps.config.OMNIROUTE_BASE_URL } : {}),
    ...(deps.config.OMNIROUTE_API_KEY ? { apiKey: deps.config.OMNIROUTE_API_KEY } : {}),
    timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    verifiedModels: omniVerifiedModels,
  });
  const neokensAdapter = new NeokensHttpAdapter({
    ...(deps.config.NEOKENS_BASE_URL ? { baseUrl: deps.config.NEOKENS_BASE_URL } : {}),
    ...(deps.config.NEOKENS_API_KEY ? { apiKey: deps.config.NEOKENS_API_KEY } : {}),
    protocol: deps.config.NEOKENS_PROTOCOL,
    timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    verifiedModels: parseVerifiedModelCatalog(
      deps.verifiedCatalogs?.neokens ?? extraConfig.NEOKENS_VERIFIED_MODELS_JSON, "neokens"),
  });
  const openaiAdapter = new OpenAiCompatibleHttpAdapter({
    provider: "openai",
    ...(deps.config.OPENAI_BASE_URL ? { baseUrl: deps.config.OPENAI_BASE_URL } : {}),
    ...(deps.config.OPENAI_API_KEY ? { apiKey: deps.config.OPENAI_API_KEY } : {}),
    timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    verifiedModels: parseVerifiedModelCatalog(
      deps.verifiedCatalogs?.openai ?? deps.config.OPENAI_VERIFIED_MODELS_JSON, "openai"),
  });
  const claudeAdapter = new ClaudeHttpAdapter({
    ...(deps.config.ANTHROPIC_BASE_URL ? { baseUrl: deps.config.ANTHROPIC_BASE_URL } : {}),
    ...(deps.config.ANTHROPIC_API_KEY ? { apiKey: deps.config.ANTHROPIC_API_KEY } : {}),
    timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    verifiedModels: parseVerifiedModelCatalog(
      deps.verifiedCatalogs?.claude ?? deps.config.ANTHROPIC_VERIFIED_MODELS_JSON, "claude"),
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
  if (openaiAdapter.isConfigured()) {
    modelGateway.registerAdapter(openaiAdapter);
  }
  if (claudeAdapter.isConfigured()) {
    modelGateway.registerAdapter(claudeAdapter);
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
  const ghlSync = new GhlSyncRegistryService(deps.db);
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
    // P0-07: durable creative store from env when set; unset stays
    // fail-closed (unconfigured store), never a silent in-memory default.
    creativeStudio: new CreativeStudioPipeline({
      ...(process.env.CREATIVE_STUDIO_STORE_PATH?.trim()
        ? { storePath: process.env.CREATIVE_STUDIO_STORE_PATH.trim() }
        : {}),
    }),
    profitEngine: new ProfitEngine(),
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
    ghl: integrations.ghlAdapter,
    db: deps.db,
    workspaces,
    financial,
    emergency,
    outbox,
  });
  const customerJourney = new DurableCustomerJourney({ db: deps.db, workspaces, governance, emergency, flags,
    ghl: integrations.ghlAdapter, ghlSync, ...(deps.config.GHL_LOCATION_ID ? { ghlLocationId: deps.config.GHL_LOCATION_ID } : {}),
    stripe: integrations.stripeCheckout, outbox });
  const commercialIntegrations = { ...integrations, customerJourney, revenueCatalogue: new DurableRevenueCatalogue(deps.db, workspaces) };
  const youtube = new YouTubeBusinessEngine(deps.db);
  const contextCompiler = new KnowledgeContextCompiler(deps.db);
  const goalAutonomy = new GoalAndAutonomyEngine(deps.db);
  const unifiedCommercial = new UnifiedCommercialOsService({
    db: deps.db,
    workspaces,
    outbox,
    allowFixturePublication: deps.config.NODE_ENV === "test",
  });
  // C-014: concrete vision adapter, wired only for an operator-verified
  // FREE vision model (paid vision needs budget reservation first — no
  // silent spend). Otherwise undefined = fail-closed 503, never faked.
  const visionModel = omniVerifiedModels.find(
    (m) => m.catalogueVerified && m.supportsVision && m.verifiedFree);
  const visionAdapter = visionModel && deps.config.OMNIROUTE_BASE_URL && deps.config.OMNIROUTE_API_KEY
    ? new OmniRouteVisionAdapter({
        baseUrl: deps.config.OMNIROUTE_BASE_URL,
        apiKey: deps.config.OMNIROUTE_API_KEY,
        modelId: visionModel.modelId,
        timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
      })
    : undefined;
  const designShowroom = new DesignShowroomService({
    db: deps.db,
    workspaces,
    outbox,
    unifiedCommercial,
    commerce,
    ...(visionAdapter ? { visionProvider: visionAdapter } : {}),
  });
  const pushTokens = new PushTokenService(deps.db);
  const phone = new PhoneReadService(deps.db, workspaces, {
    signingSecret: deps.config.TRINITY_AUTH_TOKEN_SECRET,
    youtubeConfigured: Boolean(deps.config.YOUTUBE_CLIENT_ID && deps.config.YOUTUBE_CLIENT_SECRET && deps.config.YOUTUBE_REFRESH_TOKEN),
    firebaseConfigured: Boolean(extraConfig.FIREBASE_PROJECT_ID && extraConfig.FIREBASE_SERVICE_ACCOUNT_JSON),
  });
  const platformOps = new UniversalPlatformOpsService({
    db: deps.db,
    workspaces,
  });

  // B-001: single canonical governed-tool registration (core + commercial)
  // backed by real services; unconfigured backings stay blocked in readiness.
  registerGovernedTools(toolGateway, { db: deps.db, memory, nexus, apex, commerce, financial,
    acquisition, cinema, ghlSync, apify: integrations.apify, skillFactory });
  // Non-blocking catalog verification: fail-closed inside gateway if discovery
  // is unavailable; startup must not depend on live providers.
  void modelGateway.verifyCatalogAgainstDiscovery().catch(() => undefined);
  const agentRuntime = new GovernedAgentRuntime({
    agents, tools: toolGateway, gateway: modelGateway, db: deps.db, logger: deps.logger,
    workspaces,
    checkpoint: async ({ workspaceId, actorUserId, sessionId, turn }) => {
      await hermesSessions.checkpointSession({ sessionId, workspaceId, actorUserId, turn });
    },
    promptHints: async (workspaceId, actorUserId) =>
      (await learning.getActiveAdjustments({ workspaceId, actorUserId }).catch(() => []))
        .filter((a) => a.kind === "prompt_hint").map((a) => a.value),
  });
  const agentMissionFabric = new DurableAgentFabric({ db: deps.db, workspaces, nexus, agents, tools: toolGateway,
    agentRuntime, missions, hermesSessions, emergency, flags, goalAutonomy });
  const nexusWorker = new NexusWorkerRuntime({
    nexus, handlers: { ...buildNexusHandlers(deps.db), [AGENT_MISSION_JOB_TYPE]: job => agentMissionFabric.execute(job) },
    allowAgentMissionSteps: true, logger: deps.logger,
  });
  const workerUrl = deps.workerUrl ?? extraConfig.INTERNAL_WORKER_URL ?? null;
  const outboxSinkUrl = deps.outboxSinkUrl ?? extraConfig.OUTBOX_SINK_URL;
  const outboxSink = async (event: { eventId: string; workspaceId: string; eventType: string; payload: Record<string, unknown> }): Promise<void> => {
    // Internal consumers first (real work), then optional external webhook.
    // Produce durable workspace-scoped notifications from actual committed domain events.
    // No model, paid operation, or external notification is needed for this action.
    await proactive.observeTrustedEvent(event);
    await learning.observeTrustedOutcome(event);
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
    enterpriseNative,
    ...(bridgeQueue ? { bridgeQueue } : {}),
    ghlReadAdapter: integrations.ghlAdapter,
    vapid,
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
    agentRuntime,
    agentMissionFabric,
    modelGateway,
    toolGateway,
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
    pushTokens,
    phone,
    wealthExpansion,
    platformOps,
    integrations: commercialIntegrations,
  });

  const server = createApiServer({
    config: deps.config,
    db: deps.db,
    logger: deps.logger,
    routes,
    ...(deps.rateLimitStore ? { rateLimitStore: deps.rateLimitStore } : {}),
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
      enterpriseNative,
      bridgeQueue,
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
    agentMissionFabric,
      nexusWorker,
      workerInvokerConfig: { workerUrl, secretConfigured: Boolean(deps.config.INTERNAL_WORKER_SECRET) },
      outboxSink,
      omnirouteAdapter,
      neokensAdapter,
      openaiAdapter,
      claudeAdapter,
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
      pushTokens,
      phone,
      wealthExpansion,
      platformOps,
      integrations: commercialIntegrations,
    },
  };
}
