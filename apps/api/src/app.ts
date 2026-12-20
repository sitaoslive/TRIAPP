import type { Server } from "node:http";
import type { AppConfig } from "./config/env.js";
import type { DatabaseClient } from "./db/types.js";
import { createOptimizerRoutes } from "./http/optimizer-routes.js";
import { OptimizerDispatchGate } from "./modules/providers/optimizer-dispatch-gate.js";
import { parseOmniFreePolicy } from "./modules/providers/omniroute-free-policy.js";
import { parseNeokensPolicy } from "./modules/providers/neokens-catalogue.js";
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
import { HermesRouter, type HermesTransportAdapter } from "./modules/hermes/hermes-router.js";
import { HermesSessionService } from "./modules/hermes/hermes-session-service.js";
import {
  ApifyHttpAdapter,
  ElevenLabsHttpAdapter,
  GhlRestV2Adapter,
  RenderWorkflowsAdapter,
  StripeHttpAdapter,
} from "./modules/integrations/external-adapters.js";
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
import { CanonicalModelGateway } from "./modules/providers/model-gateway.js";
import { ClientAcquisitionFactory } from "./modules/revenue/acquisition-factory.js";
import { RevenueIntelligenceEngine } from "./modules/revenue/revenue-engine.js";
import { SkillFactoryEngine } from "./modules/skills/skill-factory.js";
import { SkillRegistryService } from "./modules/skills/skill-registry.js";
import { ToolGateway } from "./modules/tools/tool-gateway.js";
import { VoiceSessionService } from "./modules/voice/voice-session-service.js";
import { WealthAndExpansionService } from "./modules/wealth/wealth-expansion-service.js";
import { WebhookGateway } from "./modules/webhooks/webhook-gateway.js";
import { WorkspaceService } from "./modules/workspaces/workspace-service.js";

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
    };
  };
}

export function buildApiApplication(deps: {
  config: AppConfig;
  db: DatabaseClient;
  logger: Logger;
  transports?: readonly HermesTransportAdapter[];
}): BuiltApiApplication {
  const auth = new AuthTokenService({
    secret: deps.config.TRINITY_AUTH_TOKEN_SECRET,
    issuer: deps.config.TRINITY_AUTH_ISSUER,
    audience: deps.config.TRINITY_AUTH_AUDIENCE,
  });
  const workspaces = new WorkspaceService(deps.db);
  const financial = new FinancialGovernor(
    deps.db,
    deps.config.TRINITY_PREPAID_ONLY,
    deps.config.TRINITY_MAX_DAILY_BUDGET_CENTS,
    deps.config.NODE_ENV === "production" || deps.config.NODE_ENV === "staging",
  );
  const outbox = new EventOutboxService(deps.db);
  const nexus = new NexusOrchestrator(deps.db, financial, outbox);
  const hermes = new HermesRouter(
    deps.db,
    deps.transports ? { transports: deps.transports } : undefined,
  );
  const emergency = new EmergencyControlsService(deps.db);
  const toolGateway = new ToolGateway({ workspaces, financial, emergency });
  const memory = new ScopedMemoryService(deps.db, workspaces);
  const missions = new MissionAndSentinelEngine(deps.db, workspaces, outbox);
  const commerce = new CommerceAndFinancialLedger(deps.db, outbox);
  const governance = new GovernanceService(deps.db, workspaces, outbox);
  const flags = new FeatureFlagService(deps.db);
  const webhooks = new WebhookGateway(deps.db, outbox);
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
    freePolicies: parseOmniFreePolicy(deps.config.OMNIROUTE_FREE_MODEL_POLICY_JSON),
    ...(deps.config.OMNIROUTE_BASE_URL ? { baseUrl: deps.config.OMNIROUTE_BASE_URL } : {}),
    ...(deps.config.OMNIROUTE_API_KEY ? { apiKey: deps.config.OMNIROUTE_API_KEY } : {}),
    timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
  });
  const neokensPolicies = parseNeokensPolicy(deps.config.NEOKENS_MODEL_POLICY_JSON);
  const balance = deps.config.NEOKENS_VERIFIED_BALANCE_CENTS;
  const verifiedAt = deps.config.NEOKENS_BALANCE_VERIFIED_AT;
  if (balance !== undefined && verifiedAt) {
    const timestamp = new Date(verifiedAt);
    if (Number.isFinite(timestamp.getTime()) && timestamp.getTime() <= Date.now() && Date.now() - timestamp.getTime() < 900000) {
      financial.registerVerifiedPrepaidWallet("neokens", balance, 900, timestamp);
    }
  }
  const neokensAdapter = new NeokensHttpAdapter({
    reviewedPolicies: neokensPolicies,
    ...(deps.config.NEOKENS_BASE_URL ? { baseUrl: deps.config.NEOKENS_BASE_URL } : {}),
    ...(deps.config.NEOKENS_API_KEY ? { apiKey: deps.config.NEOKENS_API_KEY } : {}),
    protocol: deps.config.NEOKENS_PROTOCOL,
    timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
  });
  const modelGateway = new CanonicalModelGateway({ financial, emergency, dispatchGate: new OptimizerDispatchGate(deps.db, deps.config.OMNIROUTE_FREE_DAILY_REQUESTS, deps.config.OMNIROUTE_FREE_DAILY_TOKENS, deps.config.OMNIROUTE_FREE_MAX_IN_FLIGHT) });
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
  });
  const learning = new ContinuousLearningEngine({
    db: deps.db,
    workspaces,
    outbox,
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
    nexus,
    emergency,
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
      ...(deps.config.GHL_WORKSPACE_ID ? { workspaceId: deps.config.GHL_WORKSPACE_ID } : {}),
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
      ...(deps.config.RENDER_WORKFLOW_SLUG ? { workflowSlug: deps.config.RENDER_WORKFLOW_SLUG } : {}),
      activeAccount: deps.config.RENDER_ACTIVE_ACCOUNT,
      ...(deps.config.RENDER_SECONDARY_API_KEY ? { secondaryApiKey: deps.config.RENDER_SECONDARY_API_KEY } : {}),
      ...(deps.config.RENDER_SECONDARY_WORKFLOW_SLUG ? { secondaryWorkflowSlug: deps.config.RENDER_SECONDARY_WORKFLOW_SLUG } : {}),
      backupEnabled: deps.config.N8N_BACKUP_ENABLED,
      ...(deps.config.N8N_BACKUP_WEBHOOK_URL
        ? { backupWebhookUrl: deps.config.N8N_BACKUP_WEBHOOK_URL }
        : {}),
      ...(deps.config.N8N_BACKUP_SIGNING_SECRET
        ? { backupSigningSecret: deps.config.N8N_BACKUP_SIGNING_SECRET }
        : {}),
      timeoutMs: deps.config.PROVIDER_HTTP_TIMEOUT_MS,
    }),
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
  const capabilities = new CapabilityStoreService(deps.db, agents, mcpServers, protocol, modelGateway);
  const jarvis = new JarvisCommandRouter({
    protocol,
    capabilities,
    nexus,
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
  const delegations = new SpecialistDelegationService(workspaces, emergency);
  const evaluator = new AgentEvaluationRunner(jarvis);
  const cinema = new CinemaService({
    ghl: integrations.ghl,
    assets,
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

  const routes = createCoreRoutes({
    internalWorkerSecret: deps.config.INTERNAL_WORKER_SECRET,
    apexExternalPlanningWorkspaceSlug: deps.config.APEX_EXTERNAL_PLANNING_WORKSPACE_SLUG,
    modelGateway,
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
    routes: [...routes, ...createOptimizerRoutes({
      auth,
      workspaces,
      modelGateway,
      neokensAdapter,
      omnirouteAdapter,
      cache: agentManager.cache,
      logger: deps.logger,
    })],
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
