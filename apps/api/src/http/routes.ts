import { z } from "zod";
import {
  AutonomyLevelSchema,
  EmergencyControlScopeSchema,
  HermesChannelSchema,
  MemoryRecordSchema,
  MissionContractSchema,
  QualityInspectionContractSchema,
} from "@triapp/contracts";
import { AuthorizationError, PolicyBlockedError, ValidationError } from "../errors/app-error.js";
import type { UniversalAgentManager } from "../modules/agent-manager/agent-manager.js";
import type { SlashCommandEngine } from "../modules/agent-manager/slash-commands.js";
import {
  COMMERCIAL_DEPARTMENT_MANIFESTS,
  CORE_AGENT_MANIFESTS,
  type AgentManifestRegistry,
} from "../modules/agents/agent-registry.js";
import { APPROVED_APIFY_ACTORS } from "../modules/integrations/external-adapters.js";
import {
  SPECIALIST_TEAMS,
  type SpecialistDelegationService,
} from "../modules/agents/team-delegation.js";
import type { ApexDecisionKind, ApexExecutiveEngine } from "../modules/apex/apex-executive-engine.js";
import type { GovernedAgentRuntime } from "../modules/agents/agent-runtime.js";
import { hermesDispatchApprovalPayload } from "../modules/hermes/hermes-router.js";
import type { CanonicalModelGateway } from "../modules/providers/model-gateway.js";
import type { ToolGateway } from "../modules/tools/tool-gateway.js";
import type { PrivateAssetService } from "../modules/assets/asset-service.js";
import {
  buildClearSessionCookie, buildSessionCookie, type AuthTokenService,
} from "../modules/auth/token-service.js";
import type { PushTokenService } from "../modules/push/push-token-service.js";
import { assertPlatformAdmin, verifyOwnerLogin } from "../modules/auth/platform.js";
import type { CapabilityStoreService } from "../modules/capabilities/capability-store.js";
import type { CinemaService } from "../modules/cinema/cinema-service.js";
import type { CommerceAndFinancialLedger } from "../modules/commerce/commerce-ledger.js";
import {
  SHOWROOM_CONCEPTS,
  SHOWROOM_ROOMS,
  SHOWROOM_STYLES,
  type DesignShowroomService,
} from "../modules/commerce/design-showroom.js";
import type { UnifiedCommercialOsService } from "../modules/commerce/unified-commercial-os.js";
import type { EmergencyControlsService } from "../modules/control/emergency-controls.js";
import type { EventOutboxService } from "../modules/events/outbox-service.js";
import type { FinancialGovernor } from "../modules/financial/financial-governor.js";
import {
  FLAG_AUTONOMOUS_MISSIONS,
  FLAG_COMMERCE_CHECKOUT,
  FLAG_EXTERNAL_COMMS,
  FLAG_PAID_EXECUTION,
  type FeatureFlagService,
} from "../modules/flags/feature-flags.js";
import type { GovernanceService } from "../modules/governance/governance-service.js";
import type { HermesRouter } from "../modules/hermes/hermes-router.js";
import type { HermesSessionService } from "../modules/hermes/hermes-session-service.js";
import type {
  ApifyHttpAdapter,
  ElevenLabsHttpAdapter,
  GhlRestV2Adapter,
  RenderWorkflowsAdapter,
  StripeHttpAdapter,
} from "../modules/integrations/external-adapters.js";
import type { GhlSyncRegistryService } from "../modules/integrations/ghl-sync-registry.js";
import { runBusinessDigitalTwinSimulation } from "../modules/intelligence/business-digital-twin.js";
import type { KnowledgeContextCompiler } from "../modules/intelligence/context-compiler.js";
import type { GoalAndAutonomyEngine } from "../modules/intelligence/goal-and-autonomy-engine.js";
import {
  assertCommercialInvariantTransition,
  assertLegalDurableTransition,
} from "../modules/intelligence/state-transition-guard.js";
import {
  SOURCE_OF_TRUTH_REGISTRY,
  verifyGhlEd25519WebhookSignature,
} from "../modules/intelligence/source-of-truth-registry.js";
import type { YouTubeBusinessEngine } from "../modules/youtube/youtube-business-engine.js";
import { CANONICAL_AUTONOMOUS_SCHEDULES } from "../modules/workflows/autonomous-scheduler.js";
import type { SystemIntegrityEngine } from "../modules/integrity/integrity-engine.js";
import type { JarvisCommandRouter } from "../modules/jarvis/command-router.js";
import type { DocumentIngestionService } from "../modules/knowledge/document-ingestion.js";
import type { ContinuousLearningEngine } from "../modules/learning/learning-engine.js";
import type { McpServerRegistry } from "../modules/mcp/mcp-registry.js";
import type { ScopedMemoryService } from "../modules/memory/memory-service.js";
import type { MissionAndSentinelEngine } from "../modules/missions/mission-engine.js";
import type { NexusOrchestrator } from "../modules/nexus/nexus-orchestrator.js";
import type { UniversalPlatformOpsService } from "../modules/platform/universal-platform-ops.js";
import type { ProactiveTriggerEvaluator } from "../modules/proactive/proactive-evaluator.js";
import type { GovernedExecutionProtocol } from "../modules/protocol/execution-protocol.js";
import type { NeokensHttpAdapter, OmniRouteHttpAdapter } from "../modules/providers/http-adapters.js";
import type { ClientAcquisitionFactory } from "../modules/revenue/acquisition-factory.js";
import type { RevenueIntelligenceEngine } from "../modules/revenue/revenue-engine.js";
import type { SkillFactoryEngine } from "../modules/skills/skill-factory.js";
import type { SkillRegistryService } from "../modules/skills/skill-registry.js";
import type { VoiceSessionService } from "../modules/voice/voice-session-service.js";
import type { WealthAndExpansionService } from "../modules/wealth/wealth-expansion-service.js";
import type { WebhookGateway } from "../modules/webhooks/webhook-gateway.js";
import type { WorkspaceService } from "../modules/workspaces/workspace-service.js";
import { readJsonBody, readRawBody, sendJson, type RouteDefinition } from "./server.js";

const CreateWorkspaceBodySchema = z
  .object({
    slug: z.string().min(3).max(64),
    name: z.string().min(1).max(120),
  })
  .strict();

const SetBudgetPolicyBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    prepaidOnly: z.boolean().default(true),
    dailyCapCents: z.number().int().nonnegative(),
    weeklyCapCents: z.number().int().nonnegative(),
    monthlyCapCents: z.number().int().nonnegative(),
  })
  .strict();

const SubmitJobBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    jobType: z.string().min(1),
    idempotencyKey: z.string().min(1),
    payload: z.record(z.string(), z.unknown()).default({}),
    estimatedCostCents: z.number().int().nonnegative().default(0),
    provider: z.string().min(1).optional(),
    prepaidWalletVerified: z.boolean().default(false),
    approvalId: z.string().min(1).optional(),
  })
  .strict();

const LeaseJobBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    workerId: z.string().min(1),
    leaseSeconds: z.number().int().min(5).max(3600).default(60),
  })
  .strict();

const HeartbeatBodySchema = z
  .object({
    workerId: z.string().min(1),
    workspaceId: z.string().min(1),
    status: z.enum(["healthy", "degraded", "draining"]),
    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

const HermesDispatchBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    channel: HermesChannelSchema,
    recipient: z.string().min(1),
    subject: z.string().optional(),
    body: z.string().min(1),
    respectQuietHours: z.boolean().default(true),
    approvalId: z.string().min(1).optional(),
  })
  .strict();

const EmergencyControlBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    scopeType: EmergencyControlScopeSchema,
    scopeId: z.string().min(1),
    halted: z.boolean(),
    reason: z.string().min(1),
  })
  .strict();

const CreateProjectBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    name: z.string().min(1).max(160),
    objective: z.string().min(1).max(2000),
  })
  .strict();

const CreateMissionBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    projectId: z.string().min(1),
    objective: z.string().min(1).max(2000),
    priority: MissionContractSchema.shape.priority,
    autonomyLevel: AutonomyLevelSchema,
    budgetCapCents: z.number().int().nonnegative(),
    stopConditions: z.array(z.string().min(1)).min(1),
  })
  .strict();

const SentinelInspectBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    targetType: QualityInspectionContractSchema.shape.targetType,
    targetId: z.string().min(1),
    criticalDefects: z.array(z.string()).default([]),
    evidenceSummary: z.string().min(1),
  })
  .strict();

const CompleteMissionBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    missionId: z.string().min(1),
  })
  .strict();

const StoreMemoryBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    category: MemoryRecordSchema.shape.category,
    epistemicType: MemoryRecordSchema.shape.epistemicType,
    provenance: z.string().min(1),
    confidence: z.number().min(0).max(1),
    sensitivity: MemoryRecordSchema.shape.sensitivity,
    content: z.string().min(1),
  })
  .strict();

const RegisterProductBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    code: z.string().min(1).max(64),
    name: z.string().min(1).max(160),
    priceCents: z.number().int().nonnegative(),
    stripePriceId: z.string().min(1).nullable().optional(),
    checkoutEnabled: z.boolean().default(false),
  })
  .strict();

const CreateOrderBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    productId: z.string().min(1),
    customerRef: z.string().min(1),
  })
  .strict();

const VerifyPaymentBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    orderId: z.string().min(1),
    externalPaymentId: z.string().min(1),
    paymentFeeCents: z.number().int().nonnegative(),
    paymentSignatureVerified: z.boolean(),
  })
  .strict();

const CreateApprovalBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    actionType: z.string().min(1),
    targetId: z.string().min(1),
    summary: z.string().min(1),
    estimatedCostCents: z.number().int().nonnegative().max(500).default(0),
    payload: z.unknown().optional(),
    ttlSeconds: z.number().int().min(300).max(604800).optional(),
  })
  .strict();

const DecideApprovalBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    approvalId: z.string().min(1),
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().min(1),
  })
  .strict();

const SetFeatureFlagBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    flagKey: z.string().min(1),
    scopeType: z.enum(["global", "environment", "workspace", "provider", "agent", "commercial"]),
    scopeId: z.string().min(1),
    enabled: z.boolean(),
    purpose: z.string().min(1),
    rollbackBehavior: z.string().min(1),
  })
  .strict();

const RegisterAssetBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    assetType: z.enum([
      "digital_product",
      "art_design",
      "video",
      "image",
      "document",
      "software_artifact",
      "agent_evidence",
    ]),
    filename: z.string().min(1),
    mimeType: z.string().min(1),
    content: z.string(),
    version: z.number().int().min(1).default(1),
  })
  .strict();

const WebhookIngestBodySchema = z
  .object({
    provider: z.string().min(1),
    externalEventId: z.string().min(1),
    workspaceId: z.string().min(1),
    rawPayload: z.string().min(1),
    signatureHex: z.string().min(1),
    timestampSeconds: z.number().int().positive(),
    // C-007: no signingSecret field — server config only. Strict schema
    // rejects callers that try to supply their own secret.
  })
  .strict();

const CreateHermesSessionBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    agentRole: z.enum(["APEX", "TRINITY", "NEXUS", "SENTINEL", "FINANCE"]),
    projectId: z.string().min(1).nullable().optional(),
    missionId: z.string().min(1).nullable().optional(),
    modelConfig: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

const RegisterSkillBodySchema = z
  .object({
    skillId: z.string().min(1),
    version: z.string().min(1),
    workspaceId: z.string().min(1),
    category: z.string().min(1),
    purpose: z.string().min(1),
    procedure: z.array(z.string().min(1)).min(1),
    requiredTools: z.array(z.string().min(1)).default([]),
    maxCostCents: z.number().int().min(0).max(500).default(0),
    provenance: z.string().min(1),
  })
  .strict();

const PromoteSkillBodySchema = z
  .object({
    skillId: z.string().min(1),
    version: z.string().min(1),
    workspaceId: z.string().min(1),
    targetAgentId: z.string().min(1),
  })
  .strict();

const RegisterMcpServerBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    serverId: z.string().min(1),
    name: z.string().min(1),
    sourceRepo: z.string().min(1),
    pinnedVersion: z.string().min(1),
    license: z.string().min(1),
    permissionScope: z.string().min(1),
    networkPolicy: z.string().min(1),
    costPolicy: z.string().min(1),
    timeoutMs: z.number().int().positive().default(15000),
    enabled: z.boolean().default(false),
  })
  .strict();

const IngestDocumentBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    filename: z.string().min(1),
    mimeType: z.string().min(1),
    sourceAttribution: z.string().min(1),
    rawContent: z.string().min(1),
  })
  .strict();

const JarvisCommandBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    command: z.string().min(1).max(2000),
  })
  .strict();

const StartVoiceSessionBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    language: z.enum(["es", "en"]).default("es"),
  })
  .strict();

const VoiceUtteranceBodySchema = z
  .object({
    sessionId: z.string().min(1),
    transcript: z.string().min(1).max(2000),
    backgroundOperationId: z.string().min(1).optional(),
  })
  .strict();

const VoiceSessionActionBodySchema = z
  .object({
    sessionId: z.string().min(1),
  })
  .strict();

const ProactiveEvaluateBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    eventId: z.string().min(1),
    triggerType: z.enum([
      "payment.verified",
      "delivery.failed",
      "mission.completed",
      "budget.threshold",
      "emergency_control.halted",
      "opportunity.qualified",
    ]),
    summary: z.string().min(1),
    localHour: z.number().int().min(0).max(23).optional(),
  })
  .strict();

const DelegationValidateBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    projectId: z.string().min(1),
    missionId: z.string().min(1),
    team: z.enum(["research", "commercial", "creative", "engineering", "art", "product"]),
    role: z.string().min(1),
    objective: z.string().min(1),
    budgetCapCents: z.number().int().min(0).max(500),
    delegationDepth: z.number().int().min(0),
    maxDelegationDepth: z.number().int().min(0).max(3).optional(),
    acceptanceCriteria: z.array(z.string().min(1)).min(1),
    evidenceRequirements: z.array(z.string().min(1)).min(1),
  })
  .strict();

const CinemaBrandBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    brandName: z.string().min(1),
    positioning: z.string().min(1),
    voiceTone: z.string().min(1),
    palette: z.record(z.string(), z.string()),
    typography: z.record(z.string(), z.string()),
    prohibitedElements: z.array(z.string()).default([]),
    approvedClaims: z.array(z.string()).default([]),
  })
  .strict();

const CinemaCampaignBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    projectId: z.string().min(1).nullable().optional(),
    title: z.string().min(1),
    commercialObjective: z.string().min(1),
    budgetCapCents: z.number().int().min(0).max(500),
    visualBible: z.record(z.string(), z.unknown()).default({}),
    script: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

const CinemaMediaJobBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    campaignId: z.string().min(1),
    sceneId: z.string().min(1).nullable().optional(),
    provider: z.string().min(1),
    model: z.string().min(1),
    generationType: z.enum([
      "text_to_image",
      "image_edit",
      "text_to_video",
      "image_to_video",
      "narration",
    ]),
    idempotencyKey: z.string().min(1),
    prompt: z.string().min(1),
    estimatedCostCents: z.number().int().min(0).max(500),
    prepaidWalletVerified: z.boolean().default(false),
    keyframeAssetId: z.string().min(1).nullable().optional(),
    approvalId: z.string().min(1).optional(),
  })
  .strict();

const CinemaScheduleBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    campaignId: z.string().min(1),
    channel: z.enum([
      "instagram_reels",
      "instagram_carousel",
      "tiktok",
      "youtube_shorts",
      "facebook",
      "linkedin",
    ]),
    ghlAccountRef: z.string().min(1),
    approvedAssetId: z.string().min(1),
    approvedAssetVersion: z.number().int().min(1),
    caption: z.string().min(1),
    scheduledForIso: z.string().datetime(),
    timezone: z.string().min(1).default("America/New_York"),
    idempotencyKey: z.string().min(1),
    approvalId: z.string().min(1).optional(),
  })
  .strict();

const ResumeHermesSessionBodySchema = z
  .object({
    sessionId: z.string().min(1),
    expectedWorkspaceId: z.string().min(1),
  })
  .strict();

const CinemaProductRefBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    name: z.string().min(1),
    materialNotes: z.string().min(1),
    dimensions: z.record(z.string(), z.unknown()).default({}),
    preservationRules: z.array(z.string()).default([]),
    assetId: z.string().min(1).nullable().optional(),
  })
  .strict();

const CinemaCampaignTransitionBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    campaignId: z.string().min(1),
    nextStatus: z.enum([
      "draft",
      "researching",
      "strategy_ready",
      "concept_ready",
      "script_ready",
      "storyboard_ready",
      "generating_images",
      "inspecting_images",
      "generating_video",
      "editing",
      "inspecting_final_media",
      "awaiting_approval",
      "approved",
      "scheduled",
      "publishing",
      "published",
      "measuring_performance",
      "completed",
      "blocked",
      "failed",
      "cancelled",
    ]),
  })
  .strict();

const CinemaSceneBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    campaignId: z.string().min(1),
    sceneNumber: z.number().int().min(1),
    durationSeconds: z.number().int().min(1).max(60),
    imagePrompt: z.string().min(1),
    motionPrompt: z.string().default(""),
    keyframeAssetId: z.string().min(1).nullable().optional(),
  })
  .strict();

const CinemaTimelineBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    campaignId: z.string().min(1),
    version: z.number().int().min(1),
    tracks: z.array(z.record(z.string(), z.unknown())).min(1),
    exportSettings: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

const CinemaCarouselBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    campaignId: z.string().min(1),
    title: z.string().min(1),
    version: z.number().int().min(1),
    slides: z
      .array(
        z.object({
          index: z.number().int().min(1),
          headline: z.string().min(1),
          body: z.string().min(1),
          assetId: z.string().min(1).optional(),
        }),
      )
      .min(1),
  })
  .strict();

const CinemaConfirmPublishedBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    scheduleId: z.string().min(1),
    externalPostId: z.string().min(1),
  })
  .strict();

const RegisterModelBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    canonicalModelId: z.string().min(1),
    provider: z.string().min(1),
    providerModelId: z.string().min(1),
    routeCombo: z.string().min(1),
    billingCategory: z.enum([
      "deterministic",
      "cached",
      "local",
      "free_quota",
      "subscription_allowance",
      "promo_credits",
      "prepaid_credits",
      "metered_paid",
      "unknown",
    ]),
    contextWindow: z.number().int().positive(),
    supportsTools: z.boolean().default(false),
    supportsStructuredOutput: z.boolean().default(false),
    supportsVision: z.boolean().default(false),
    maxPrivacyTier: z.enum(["public", "internal", "confidential", "highly_restricted"]),
    commercialEligible: z.boolean().default(false),
    estimatedCostCentsPerCall: z.number().int().min(0).default(0),
    healthStatus: z
      .enum(["healthy", "degraded", "rate_limited", "quota_exhausted", "unavailable", "disabled"])
      .default("healthy"),
  })
  .strict();

const SelectRouteBodySchema = z
  .object({
    requestId: z.string().min(1),
    workspaceId: z.string().min(1),
    agentId: z.string().min(1),
    operatingMode: z.enum([
      "FREE_ONLY",
      "ECONOMY",
      "BALANCED",
      "PREMIUM",
      "SUBSCRIPTION_PREFERRED",
      "EMERGENCY",
    ]),
    requestedCapability: z.string().min(1),
    routeCombo: z.string().min(1).optional(),
    privacyTier: z.enum(["public", "internal", "confidential", "highly_restricted"]),
    requireTools: z.boolean().default(false),
    requireStructuredOutput: z.boolean().default(false),
    requireCommercialEligibility: z.boolean().default(false),
    maxCostCents: z.number().int().min(0).max(500),
    normalizedInput: z.string().optional(),
    promptVersion: z.string().optional(),
    dependencyVersion: z.string().optional(),
    prepaidWalletVerified: z.boolean().default(false),
  })
  .strict();

const OwnerAssistedImageBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    prompt: z.string().min(1),
    dimensions: z.string().min(1),
    brandRules: z.array(z.string()).default([]),
  })
  .strict();

const RegisterSubscriptionBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    provider: z.string().min(1),
    planName: z.string().min(1),
    integrationMode: z.enum(["official_oauth", "owner_assisted", "api_credits"]),
    eligibleCapabilities: z.array(z.string().min(1)).min(1),
    status: z.enum(["active", "unverified", "exhausted", "revoked"]),
  })
  .strict();

const RegisterPromptBodySchema = z
  .object({
    promptId: z.string().min(1),
    version: z.string().min(1),
    workspaceId: z.string().min(1),
    agentRole: z.string().min(1),
    purpose: z.string().min(1),
    systemPrompt: z.string().min(1),
    tokenBudget: z.number().int().positive(),
    approvalState: z.enum(["draft", "approved", "deprecated"]).default("draft"),
  })
  .strict();

const RegisterKnowledgePackBodySchema = z
  .object({
    packId: z.string().min(1),
    version: z.string().min(1),
    workspaceId: z.string().min(1),
    domain: z.string().min(1),
    content: z.record(z.string(), z.unknown()),
    privacyTier: z.enum(["public", "internal", "confidential", "highly_restricted"]),
  })
  .strict();

const ValidateStrategicPlanBodySchema = z
  .object({
    objective: z.string().min(1),
    workspaceId: z.string().min(1),
    deliverables: z.array(z.string().min(1)).min(1),
    tasks: z
      .array(
        z.object({
          taskId: z.string().min(1),
          title: z.string().min(1),
          suggestedTier: z.string().min(1),
          dependencies: z.array(z.string()),
        }),
      )
      .min(1),
    budgetCapCents: z.number().int().min(0).max(500),
    stopConditions: z.array(z.string().min(1)).min(1),
    acceptanceCriteria: z.array(z.string().min(1)).min(1),
  })
  .strict();

const InvalidateCacheBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    dependencyVersion: z.string().min(1).optional(),
  })
  .strict();

const ReconcileRoutingBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    decisionId: z.string().min(1),
    actualCostCents: z.number().int().min(0),
    latencyMs: z.number().int().min(0),
    outcome: z.enum(["succeeded", "failed"]),
    reservationId: z.string().min(1).nullable().optional(),
  })
  .strict();

const CloseHermesSessionBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    sessionId: z.string().min(1),
  })
  .strict();

const ExecuteSlashCommandBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    command: z.string().min(1),
  })
  .strict();

const SemanticCachePutBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    routeId: z.string().min(1),
    promptVersion: z.string().min(1).default("v1"),
    dependencyVersion: z.string().min(1).default("v1"),
    privacyTier: z.enum(["public", "internal", "confidential", "highly_restricted"]),
    normalizedInput: z.string().min(1),
    embedding: z.array(z.number().finite()).min(16).max(2048).optional(),
    response: z.record(z.string(), z.unknown()),
    tokensSaved: z.number().int().min(0).default(0),
    ttlSeconds: z.number().int().min(60).max(86400).default(3600),
  })
  .strict();

const SemanticCacheLookupBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    routeId: z.string().min(1),
    promptVersion: z.string().min(1).default("v1"),
    dependencyVersion: z.string().min(1).default("v1"),
    privacyTier: z.enum(["public", "internal", "confidential", "highly_restricted"]),
    normalizedInput: z.string().min(1),
    embedding: z.array(z.number().finite()).min(16).max(2048).optional(),
    minSimilarity: z.number().min(0.75).max(1.0).default(0.92),
  })
  .strict();

const RecordEvidenceBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    capabilityId: z.string().min(1),
    requirementId: z.string().min(1),
    testId: z.string().min(1),
    environment: z.enum(["development", "test", "sandbox", "staging", "production"]),
    sourceCommit: z.string().min(1),
    verificationMethod: z.enum([
      "static_verification",
      "simulated_verification",
      "sandbox_verification",
      "live_integration_verification",
      "physical_device_verification",
      "production_verification",
    ]),
    result: z.enum(["passed", "failed", "blocked"]),
    evidenceRef: z.string().min(1),
    limitations: z.string().optional(),
    expiresAt: z.string().optional(),
  })
  .strict();

const UpsertJourneyBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    journeyId: z.string().min(1),
    status: z.enum([
      "unverified",
      "static_verified",
      "sandbox_verified",
      "live_verified",
      "physical_device_verified",
      "externally_blocked",
      "failed",
    ]),
    verificationMethod: z.enum([
      "static_verification",
      "simulated_verification",
      "sandbox_verification",
      "live_integration_verification",
      "physical_device_verification",
      "production_verification",
    ]),
    evidenceRef: z.string().min(1),
    blockerReason: z.string().nullable().optional(),
  })
  .strict();

const SyntheticProbeBodySchema = z
  .object({
    workspaceId: z.string().min(1),
  })
  .strict();

const RecordRepairBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    capabilityId: z.string().min(1),
    severity: z.enum(["low", "medium", "high", "critical"]),
    rootCause: z.string().min(1),
    regressionTestRef: z.string().min(1),
    proposedBranch: z.string().min(1),
    touchesGovernanceOrFinance: z.boolean().default(false),
  })
  .strict();

const RegisterOfferBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    offerCode: z.string().min(1).max(64),
    name: z.string().min(1).max(160),
    category: z.enum(["high_ticket_service", "digital_product", "subscription", "custom_automation"]),
    activePriceCents: z.number().int().min(0),
    estimatedMarginBps: z.number().int().min(0).max(10000),
    turnaroundDays: z.number().int().min(0),
    deliverables: z.array(z.string().min(1)).min(1),
    active: z.boolean().default(true),
  })
  .strict();

const EvaluateOpportunityBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    title: z.string().min(1).max(180),
    category: z.string().min(1),
    estimatedRevenueCents: z.number().int().min(0),
    expectedMarginBps: z.number().int().min(0).max(10000),
    startupCostCents: z.number().int().min(0),
    timeToFirstSaleDays: z.number().int().min(1),
    riskScore: z.number().int().min(1).max(10),
    complianceVerified: z.boolean(),
    evidenceSummary: z.string().min(1),
  })
  .strict();

const CreateLeadBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    companyName: z.string().min(1),
    contactName: z.string().min(1),
    contactChannel: z.enum(["email", "instagram", "linkedin", "whatsapp", "ghl_form"]),
    contactHandle: z.string().min(1),
    qualificationScore: z.number().int().min(0).max(100),
    consentVerified: z.boolean().default(false),
    notes: z.string().optional(),
  })
  .strict();

const AdvanceLeadBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    leadId: z.string().min(1),
    nextStage: z.enum([
      "discovered",
      "qualified",
      "proposal_prepared",
      "contacted",
      "booked",
      "closed_won",
      "closed_lost",
    ]),
  })
  .strict();

const PrepareProposalBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    leadId: z.string().min(1),
    offerId: z.string().min(1),
    proposalSummary: z.string().min(1),
  })
  .strict();

const LexHandoffBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    anonymousMatterRef: z.string().min(1),
    status: z.string().min(1),
    urgency: z.enum(["low", "normal", "high", "critical"]),
    verifiedDeadline: z.string().nullable().optional(),
    requiredAction: z.string().min(1),
    estimatedMinutes: z.number().int().min(0),
    confidenceLevel: z.number().min(0).max(1),
    uncertainties: z.string().optional(),
  })
  .strict();

const RecordLearningBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    sourceDomain: z.enum([
      "sales",
      "content",
      "campaign",
      "tool_execution",
      "regression",
      "owner_feedback",
      "profitability",
      "workflow",
    ]),
    outcome: z.enum(["success", "failure", "mixed"]),
    observation: z.string().min(1),
    lessonLearned: z.string().min(1),
    proposedAction: z.string().min(1),
    touchesGovernanceOrFinance: z.boolean().default(false),
    evidenceRef: z.string().min(1),
  })
  .strict();

const CreateExperimentBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    name: z.string().min(1),
    domain: z.string().min(1),
    championRef: z.string().min(1),
    challengerRef: z.string().min(1),
    metricName: z.string().min(1),
  })
  .strict();

const EvaluateExperimentBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    experimentId: z.string().min(1),
    championScore: z.number(),
    challengerScore: z.number(),
    sampleSize: z.number().int().min(0),
  })
  .strict();

const ProtocolExecuteBodySchema = z
  .object({
    correlationId: z.string().min(1).optional(),
    workspaceId: z.string().min(1),
    producerAgent: z.string().min(1),
    capabilityId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    payload: z.record(z.string(), z.unknown()).default({}),
    estimatedCostCents: z.number().int().min(0).default(0),
    provider: z.string().min(1).optional(),
    prepaidWalletVerified: z.boolean().default(false),
  })
  .strict();

const ProtocolHandoffBodySchema = z
  .object({
    correlationId: z.string().min(1).optional(),
    workspaceId: z.string().min(1),
    fromAgent: z.string().min(1),
    toAgent: z.string().min(1),
    objective: z.string().min(1),
    idempotencyKey: z.string().min(1),
    visitedAgentChain: z.array(z.string().min(1)).default([]),
    maxHops: z.number().int().min(1).max(4).default(4),
    estimatedCostCents: z.number().int().min(0).default(0),
    payload: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

const ImportProcedureBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    title: z.string().min(1),
    department: z.string().min(1),
    sourceType: z.enum(["teach_apex", "sop_document", "transcript", "workflow_export"]),
    rawContent: z.string().min(1),
    requiredInputs: z.array(z.string().min(1)).default([]),
    expectedOutputs: z.array(z.string().min(1)).default([]),
    restrictions: z.array(z.string().min(1)).optional(),
  })
  .strict();

const RegisterSkillPackageBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    skillId: z.string().min(1),
    version: z.string().min(1),
    department: z.string().min(1),
    slashCommand: z.string().min(1).optional(),
    skillMarkdown: z.string().min(1),
    manifest: z.record(z.string(), z.unknown()).default({}),
    workflowGraph: z
      .array(
        z.object({
          id: z.string().min(1),
          type: z.enum([
            "trigger",
            "input_validation",
            "knowledge_retrieval",
            "deterministic_transform",
            "ai_reasoning",
            "tool_invocation",
            "condition",
            "human_approval",
            "quality_verification",
            "budget_reservation",
            "completion",
          ]),
          dependsOn: z.array(z.string().min(1)),
        }),
      )
      .min(1),
    riskLevel: z.enum(["low", "moderate", "high", "critical"]).default("moderate"),
    rollbackVersion: z.string().min(1).optional(),
    provenance: z.string().min(1),
  })
  .strict();

const EvaluateSkillBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    skillId: z.string().min(1),
    version: z.string().min(1),
    casesTotal: z.number().int().min(1),
    casesPassed: z.number().int().min(0),
    estimatedCostCents: z.number().int().min(0).default(0),
  })
  .strict();

const ActivateSkillBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    skillId: z.string().min(1),
    version: z.string().min(1),
  })
  .strict();

const CertifiedSkillIdSchema = z.enum([
  "commercial.client-proposal",
  "youtube.postproduction",
  "research.podcast-summary",
  "youtube.performance-deep-dive",
  "finance.daily-reconciliation",
  "executive.inbox-review",
  "commercial.opportunity-review",
  "commercial.client-onboarding",
  "customer-support.resolve-request",
]);

const InvokeSkillBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    skillId: CertifiedSkillIdSchema,
    idempotencyKey: z.string().min(1),
    input: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

const DiscoverAutomationBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    processName: z.string().min(1),
    department: z.string().min(1),
    executionsPerMonth: z.number().int().min(0),
    manualMinutesPerExec: z.number().int().min(0),
    reviewMinutesPerExec: z.number().int().min(0),
    hourlyLaborCents: z.number().int().min(0),
    monthlyAiCostCents: z.number().int().min(0),
  })
  .strict();

function parseBody<TOutput>(schema: z.ZodType<TOutput, z.ZodTypeDef, unknown>, raw: unknown): TOutput {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError("Request body validation failed", {
      issues: parsed.error.issues.map((i) => `${i.path.join(".") || "_root"}: ${i.message}`),
    });
  }
  return parsed.data;
}

function requireQueryParam(url: URL, name: string): string {
  const value = url.searchParams.get(name)?.trim();
  if (!value) {
    throw new ValidationError(`Missing required query parameter: ${name}`);
  }
  return value;
}

export interface CoreRouteServices {
  auth: AuthTokenService;
  workspaces: WorkspaceService;
  outbox: EventOutboxService;
  financial: FinancialGovernor;
  nexus: NexusOrchestrator;
  hermes: HermesRouter;
  emergency: EmergencyControlsService;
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
  cinema: CinemaService;
  agentManager: UniversalAgentManager;
  slashCommands: SlashCommandEngine;
  omnirouteAdapter: OmniRouteHttpAdapter;
  neokensAdapter: NeokensHttpAdapter;
  agentRuntime: GovernedAgentRuntime;
  modelGateway: CanonicalModelGateway;
  toolGateway: ToolGateway;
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
  wealthExpansion: WealthAndExpansionService;
  platformOps: UniversalPlatformOpsService;
  integrations: {
    ghl: GhlRestV2Adapter;
    stripe: StripeHttpAdapter;
    elevenlabs: ElevenLabsHttpAdapter;
    apify: ApifyHttpAdapter;
    render: RenderWorkflowsAdapter;
  };
}

export function createCoreRoutes(services: CoreRouteServices): RouteDefinition[] {
  /**
   * C-008 gate for historical direct side-effect routes (external send,
   * paid execution, publishing, financial commitment): a consumable
   * hash/TTL/single-use approval, OR an authenticated workspace-owner
   * direct action (explicitly audited as owner authorization). Non-owner
   * actors without approval are blocked. Agent/autonomous execution never
   * uses this helper — tool gateway/outbox always require approvals.
   */
  const requireApprovalOrOwnerDirect = async (params: {
    workspaceId: string; actorUserId: string; approvalId?: string;
    actionType: string; targetId: string; payload?: unknown; maxCostCents?: number;
    /** false when a downstream governor consumes the approval (nexus paid
     * jobs): route asserts validity, governor consumes single-use. */
    consumeApproval?: boolean;
  }): Promise<"approval_consumed" | "owner_direct"> => {
    const membership = await services.workspaces.assertWorkspaceAccess(
      params.workspaceId, params.actorUserId, "member");
    if (params.approvalId) {
      const gate = params.consumeApproval === false
        ? services.governance.assertApprovedForExecution.bind(services.governance)
        : services.governance.consumeApprovalForExecution.bind(services.governance);
      await gate({
        workspaceId: params.workspaceId, approvalId: params.approvalId,
        consumedBy: params.actorUserId, actionType: params.actionType,
        targetId: params.targetId,
        ...(params.payload !== undefined ? { payload: params.payload } : {}),
        ...(params.maxCostCents !== undefined ? { maxCostCents: params.maxCostCents } : {}),
      });
      return "approval_consumed";
    }
    if (membership.role === "owner") {
      await services.governance.recordAudit({
        workspaceId: params.workspaceId, actorId: params.actorUserId,
        action: "owner_direct_authorization", resourceType: params.actionType,
        resourceId: params.targetId, outcome: "allowed",
        metadata: { maxCostCents: params.maxCostCents ?? 0 },
      });
      return "owner_direct";
    }
    throw new PolicyBlockedError(
      `Action "${params.actionType}" requires a consumable owner approval (approvalId)`,
      "APPROVAL_REQUIRED", 403);
  };
  return [
    {
      method: "POST",
      path: "/v1/auth/login",
      handler: async (ctx) => {
        // A-003/C-010: env-configured owner credential (scrypt hash),
        // fail-closed when unconfigured. No hardcoded credentials.
        const body = parseBody(
          z
            .object({
              email: z.string().email().max(254),
              password: z.string().min(1).max(512),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const owner = verifyOwnerLogin(body);
        const token = services.auth.signToken(owner.userId, 900);
        // C-021: HttpOnly cookie for web + bearer in body for Android/API.
        const secure = ctx.req.headers["x-forwarded-proto"] === "https" ||
          process.env.NODE_ENV === "production" || process.env.NODE_ENV === "staging";
        ctx.res.setHeader("Set-Cookie", buildSessionCookie(token, 900, secure));
        sendJson(ctx.res, 200, {
          token,
          tokenType: "Bearer",
          expiresInSeconds: 900,
          userId: owner.userId,
          sessionCookie: "tri_session (HttpOnly, SameSite=Strict)",
        });
      },
    },
    {
      method: "GET",
      path: "/v1/auth/session",
      handler: async (ctx) => {
        // C-021 visible session state for web/Android (expiry countdown).
        const principal = services.auth.authenticateRequest(ctx.req);
        sendJson(ctx.res, 200, {
          userId: principal.userId,
          issuedAt: principal.issuedAt,
          expiresAt: principal.expiresAt,
          expiresInSeconds: Math.max(0, principal.expiresAt - Math.floor(Date.now() / 1000)),
        });
      },
    },
    {
      method: "POST",
      path: "/v1/auth/refresh",
      handler: async (ctx) => {
        // C-021 refresh with rotation: old token revoked immediately.
        const presented = services.auth.tokenFromRequest(ctx.req);
        if (!presented) {
          throw new AuthorizationError("Missing session token to refresh");
        }
        const refreshed = services.auth.refreshToken(presented, 900);
        const secure = ctx.req.headers["x-forwarded-proto"] === "https" ||
          process.env.NODE_ENV === "production" || process.env.NODE_ENV === "staging";
        ctx.res.setHeader("Set-Cookie", buildSessionCookie(refreshed.token, 900, secure));
        sendJson(ctx.res, 200, {
          token: refreshed.token,
          tokenType: "Bearer",
          expiresInSeconds: refreshed.expiresInSeconds,
          userId: refreshed.principal.userId,
        });
      },
    },
    {
      method: "POST",
      path: "/v1/auth/logout",
      handler: async (ctx) => {
        // C-021 logout: revoke jti + clear cookie + revoke push tokens.
        // Idempotent: an already-expired/absent session still clears state.
        let revokedPushTokens = 0;
        try {
          const principal = services.auth.authenticateRequest(ctx.req);
          services.auth.revokePrincipal(principal);
          revokedPushTokens = await services.pushTokens.revokeAllForUser(principal.userId);
        } catch { /* already logged out / expired: still clear cookie */ }
        const secure = ctx.req.headers["x-forwarded-proto"] === "https" ||
          process.env.NODE_ENV === "production" || process.env.NODE_ENV === "staging";
        ctx.res.setHeader("Set-Cookie", buildClearSessionCookie(secure));
        sendJson(ctx.res, 200, { loggedOut: true, revokedPushTokens });
      },
    },
    {
      method: "POST",
      path: "/v1/devices/push-token",
      handler: async (ctx) => {
        // C-015 FCM registration (hash-only storage; sending uncommissioned).
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z.object({
            platform: z.literal("android"),
            token: z.string().min(32).max(4096),
          }).strict(),
          await readJsonBody(ctx.req),
        );
        const record = await services.pushTokens.register({
          userId: principal.userId, platform: body.platform, token: body.token,
        });
        sendJson(ctx.res, 201, {
          pushToken: {
            id: record.id, platform: record.platform, tokenLast4: record.tokenLast4,
            status: record.status, lastSeenAt: record.lastSeenAt,
          },
          pushSending: "uncommissioned_no_firebase_config",
        });
      },
    },
    {
      method: "GET",
      path: "/v1/devices/push-token",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const records = await services.pushTokens.listForUser(principal.userId);
        sendJson(ctx.res, 200, {
          pushTokens: records.map((r) => ({
            id: r.id, platform: r.platform, tokenLast4: r.tokenLast4,
            status: r.status, createdAt: r.createdAt, lastSeenAt: r.lastSeenAt,
          })),
        });
      },
    },
    {
      method: "DELETE",
      path: "/v1/devices/push-token",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z.object({
            token: z.string().min(32).max(4096).optional(),
            id: z.string().min(1).max(128).optional(),
          }).strict(),
          await readJsonBody(ctx.req),
        );
        const revoked = await services.pushTokens.revoke({
          userId: principal.userId,
          ...(body.token ? { token: body.token } : {}),
          ...(body.id ? { id: body.id } : {}),
        });
        sendJson(ctx.res, 200, { revoked });
      },
    },
    {
      method: "POST",
      path: "/v1/workspaces",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CreateWorkspaceBodySchema, await readJsonBody(ctx.req));
        const created = await services.workspaces.createWorkspace({
          slug: body.slug,
          name: body.name,
          ownerUserId: principal.userId,
        });
        await services.governance.recordAudit({
          workspaceId: created.workspace.id,
          actorId: principal.userId,
          action: "workspace.created",
          resourceType: "workspace",
          resourceId: created.workspace.id,
          outcome: "allowed",
          metadata: { slug: created.workspace.slug },
        });
        sendJson(ctx.res, 201, created);
      },
    },
    {
      method: "GET",
      path: "/v1/workspaces",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const list = await services.workspaces.listWorkspacesWithRoleForUser(principal.userId);
        sendJson(ctx.res, 200, { workspaces: list });
      },
    },
    {
      method: "POST",
      path: "/v1/financial/policies",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(SetBudgetPolicyBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
        const policy = await services.financial.setPolicy(body);
        sendJson(ctx.res, 200, { policy });
      },
    },
    {
      method: "POST",
      path: "/v1/financial/prepaid-wallets",
      handler: async (ctx) => {
        // A-012: operator records server-side verified prepaid balance.
        // Platform-admin only; recording a balance never tops up / spends.
        const principal = services.auth.authenticateRequest(ctx.req);
        assertPlatformAdmin(principal.userId);
        const body = parseBody(
          z
            .object({
              provider: z.string().min(1).max(64),
              balanceCents: z.number().int().nonnegative().max(500),
              ttlSeconds: z.number().int().min(60).max(86400).default(3600),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.financial.registerVerifiedPrepaidWalletPersisted(
          body.provider,
          body.balanceCents,
          body.ttlSeconds,
        );
        sendJson(ctx.res, 200, {
          provider: body.provider.trim().toLowerCase(),
          balanceCents: body.balanceCents,
          ttlSeconds: body.ttlSeconds,
        });
      },
    },
    {
      method: "POST",
      path: "/v1/nexus/jobs",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(SubmitJobBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        if (body.estimatedCostCents > 0) {
          await services.emergency.assertNotHalted([
            { scopeType: "global_paid_execution", scopeId: "global" },
            { scopeType: "workspace", scopeId: body.workspaceId },
          ]);
          // D-002: paid_execution kill switch (global disable blocks;
          // unregistered workspace flag does not silently enable spend
          // beyond budget policy, so only explicit disable blocks here).
          await services.flags.assertEnabled(FLAG_PAID_EXECUTION, body.workspaceId, {
            allowWhenUnregistered: true,
          });
          await requireApprovalOrOwnerDirect({
            workspaceId: body.workspaceId, actorUserId: principal.userId,
            ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
            actionType: body.jobType, targetId: body.idempotencyKey,
            payload: body.payload, maxCostCents: body.estimatedCostCents,
            consumeApproval: false,
          });
        }
        const job = await services.nexus.submitJob({
          workspaceId: body.workspaceId,
          jobType: body.jobType,
          idempotencyKey: body.idempotencyKey,
          payload: body.payload,
          estimatedCostCents: body.estimatedCostCents,
          ...(body.provider !== undefined ? { provider: body.provider } : {}),
          prepaidWalletVerified: body.prepaidWalletVerified,
          ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { job });
      },
    },
    {
      method: "POST",
      path: "/v1/nexus/jobs/lease",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(LeaseJobBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const job = await services.nexus.leaseNextJob(
          body.workspaceId,
          body.workerId,
          body.leaseSeconds,
        );
        sendJson(ctx.res, 200, { job });
      },
    },
    {
      method: "POST",
      path: "/v1/nexus/heartbeats",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(HeartbeatBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const heartbeat = await services.nexus.recordHeartbeat({
          workerId: body.workerId,
          workspaceId: body.workspaceId,
          status: body.status,
          metadata: body.metadata,
        });
        sendJson(ctx.res, 200, { heartbeat });
      },
    },
    {
      method: "GET",
      path: "/v1/nexus/heartbeats",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        await services.workspaces.assertWorkspaceAccess(workspaceId, principal.userId, "viewer");
        const maxAge = Number(ctx.url.searchParams.get("maxAgeSeconds") ?? "120");
        const heartbeats = await services.nexus.listFreshHeartbeats(
          Number.isFinite(maxAge) && maxAge > 0 ? maxAge : 120,
        );
        sendJson(ctx.res, 200, {
          heartbeats: heartbeats.filter((h) => h.workspaceId === workspaceId || h.workspaceId === null),
        });
      },
    },
    {
      method: "POST",
      path: "/v1/hermes/dispatches",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(HermesDispatchBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        await services.emergency.assertNotHalted([
          { scopeType: "global_external_comms", scopeId: "global" },
          { scopeType: "workspace", scopeId: body.workspaceId },
        ]);
        await services.flags.assertEnabled(FLAG_EXTERNAL_COMMS, body.workspaceId, {
          allowWhenUnregistered: true,
        });
        // Approval is consumed inside HermesRouter after suppression/
        // quiet-hours/transport checks, so policy blocks never burn it.
        // Without an approvalId, only an audited owner-direct action passes.
        if (!body.approvalId) {
          await requireApprovalOrOwnerDirect({
            workspaceId: body.workspaceId, actorUserId: principal.userId,
            actionType: "hermes.dispatch", targetId: body.idempotencyKey,
            payload: hermesDispatchApprovalPayload({
              channel: body.channel, recipient: body.recipient, body: body.body }),
          });
        }
        const record = await services.hermes.dispatch({
          workspaceId: body.workspaceId,
          idempotencyKey: body.idempotencyKey,
          channel: body.channel,
          recipient: body.recipient,
          ...(body.subject !== undefined ? { subject: body.subject } : {}),
          body: body.body,
          respectQuietHours: body.respectQuietHours,
          actorUserId: principal.userId,
          ...(body.approvalId !== undefined
            ? { approvalId: body.approvalId }
            : { approvalAlreadyConsumed: true }),
        });
        sendJson(ctx.res, 201, { dispatch: record });
      },
    },
    {
      method: "POST",
      path: "/v1/controls/emergency",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(EmergencyControlBodySchema, await readJsonBody(ctx.req));
        // C-001: global/provider/agent/project scopes are platform-admin
        // only. A workspace owner may halt only their own workspace scope.
        if (body.scopeType === "workspace") {
          if (body.scopeId !== body.workspaceId) {
            throw new AuthorizationError(
              "Workspace emergency scope must match the workspace you own",
              "AUTHORIZATION_DENIED",
            );
          }
          await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
        } else {
          assertPlatformAdmin(principal.userId);
        }
        const control = await services.emergency.setControl({
          scopeType: body.scopeType,
          scopeId: body.scopeId,
          halted: body.halted,
          reason: body.reason,
          updatedBy: principal.userId,
        });
        await services.governance.recordAudit({
          workspaceId: body.workspaceId,
          actorId: principal.userId,
          action: body.halted ? "emergency_control.halted" : "emergency_control.resumed",
          resourceType: "emergency_control",
          resourceId: `${body.scopeType}:${body.scopeId}`,
          outcome: "allowed",
          metadata: { reason: body.reason },
        });
        sendJson(ctx.res, 200, { control });
      },
    },
    {
      method: "POST",
      path: "/v1/projects",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CreateProjectBodySchema, await readJsonBody(ctx.req));
        const project = await services.missions.createProject({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          name: body.name,
          objective: body.objective,
        });
        sendJson(ctx.res, 201, { project });
      },
    },
    {
      method: "POST",
      path: "/v1/missions",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CreateMissionBodySchema, await readJsonBody(ctx.req));
        await services.emergency.assertNotHalted([
          { scopeType: "global_autonomous_missions", scopeId: "global" },
          { scopeType: "workspace", scopeId: body.workspaceId },
        ]);
        await services.flags.assertEnabled(FLAG_AUTONOMOUS_MISSIONS, body.workspaceId, {
          allowWhenUnregistered: true,
        });
        const mission = await services.missions.createMission({
          workspaceId: body.workspaceId,
          projectId: body.projectId,
          actorUserId: principal.userId,
          objective: body.objective,
          priority: body.priority,
          autonomyLevel: body.autonomyLevel,
          budgetCapCents: body.budgetCapCents,
          stopConditions: body.stopConditions,
        });
        sendJson(ctx.res, 201, { mission });
      },
    },
    {
      method: "POST",
      path: "/v1/sentinel/inspect",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(SentinelInspectBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const inspection = await services.missions.recordSentinelInspection({
          workspaceId: body.workspaceId,
          targetType: body.targetType,
          targetId: body.targetId,
          criticalDefects: body.criticalDefects,
          evidenceSummary: body.evidenceSummary,
        });
        sendJson(ctx.res, 201, { inspection });
      },
    },
    {
      method: "POST",
      path: "/v1/missions/complete",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CompleteMissionBodySchema, await readJsonBody(ctx.req));
        const mission = await services.missions.completeMissionWithSentinelEvidence({
          workspaceId: body.workspaceId,
          missionId: body.missionId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { mission });
      },
    },
    {
      method: "POST",
      path: "/v1/memory",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(StoreMemoryBodySchema, await readJsonBody(ctx.req));
        const record = await services.memory.store({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          category: body.category,
          epistemicType: body.epistemicType,
          provenance: body.provenance,
          confidence: body.confidence,
          sensitivity: body.sensitivity,
          content: body.content,
        });
        sendJson(ctx.res, 201, { record });
      },
    },
    {
      method: "GET",
      path: "/v1/memory",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const records = await services.memory.queryWorkspaceMemories({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { records });
      },
    },
    {
      method: "POST",
      path: "/v1/commerce/products",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RegisterProductBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
        const product = await services.commerce.registerProduct({
          workspaceId: body.workspaceId,
          code: body.code,
          name: body.name,
          priceCents: body.priceCents,
          ...(body.stripePriceId !== undefined ? { stripePriceId: body.stripePriceId } : {}),
          checkoutEnabled: body.checkoutEnabled,
        });
        sendJson(ctx.res, 201, { product });
      },
    },
    {
      method: "POST",
      path: "/v1/commerce/orders",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CreateOrderBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        await services.flags.assertEnabled(FLAG_COMMERCE_CHECKOUT, body.workspaceId, {
          allowWhenUnregistered: true,
        });
        const order = await services.commerce.createOrder({
          workspaceId: body.workspaceId,
          productId: body.productId,
          customerRef: body.customerRef,
        });
        sendJson(ctx.res, 201, { order });
      },
    },
    {
      method: "POST",
      path: "/v1/commerce/orders/verify-payment",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        // C-007: caller-supplied payment verification is a test-sandbox
        // path only. Everywhere else, signed Stripe webhooks are the
        // sole payment evidence.
        if (process.env.NODE_ENV !== "test" || services.integrations.stripe.isConfigured()) {
          throw new AuthorizationError(
            "Caller-supplied payment verification is forbidden outside test sandbox; use cryptographically signed POST /v1/commerce/webhooks/stripe",
            "AUTHORIZATION_DENIED",
          );
        }
        const body = parseBody(VerifyPaymentBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
        const result = await services.commerce.verifyPaymentAndGrantEntitlement({
          workspaceId: body.workspaceId,
          orderId: body.orderId,
          externalPaymentId: body.externalPaymentId,
          paymentFeeCents: body.paymentFeeCents,
          paymentSignatureVerified: body.paymentSignatureVerified,
        });
        sendJson(ctx.res, 200, result);
      },
    },
    {
      method: "POST",
      path: "/v1/commerce/webhooks/stripe",
      handler: async (ctx) => {
        const rawBody = await readRawBody(ctx.req);
        const signatureHeader = ctx.req.headers["stripe-signature"];
        const stripeSignatureHeader = Array.isArray(signatureHeader)
          ? (signatureHeader[0] ?? "")
          : (signatureHeader ?? "");
        const result = await services.commerce.ingestSignedStripePaymentWebhook({
          rawBody,
          stripeSignatureHeader,
          stripeAdapter: services.integrations.stripe,
        });
        sendJson(ctx.res, 200, { verified: true, result });
      },
    },
    {
      method: "POST",
      path: "/v1/budgets/recover-expired",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              maxAgeSeconds: z.number().int().positive().default(900),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        // Scoped to the caller's workspace; global recovery is platform-only
        // and not exposed here.
        const recovered = await services.financial.recoverExpiredReservations(
          body.maxAgeSeconds,
          new Date(),
          body.workspaceId,
        );
        sendJson(ctx.res, 200, { recovered });
      },
    },
    {
      method: "GET",
      path: "/v1/protocol/capabilities",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const capabilities = services.protocol.listRegisteredCapabilities();
        sendJson(ctx.res, 200, { capabilities });
      },
    },
    {
      method: "GET",
      path: "/v1/commerce/pnl",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        await services.workspaces.assertWorkspaceAccess(workspaceId, principal.userId, "owner");
        const summary = await services.commerce.computeVerifiedProfitLoss(workspaceId);
        sendJson(ctx.res, 200, { summary });
      },
    },
    {
      method: "POST",
      path: "/v1/approvals",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CreateApprovalBodySchema, await readJsonBody(ctx.req));
        const approval = await services.governance.createApprovalRequest({
          workspaceId: body.workspaceId,
          requestedBy: principal.userId,
          actionType: body.actionType,
          targetId: body.targetId,
          summary: body.summary,
          estimatedCostCents: body.estimatedCostCents,
          ...(body.payload !== undefined ? { payload: body.payload } : {}),
          ...(body.ttlSeconds !== undefined ? { ttlSeconds: body.ttlSeconds } : {}),
        });
        sendJson(ctx.res, 201, { approval });
      },
    },
    {
      method: "POST",
      path: "/v1/approvals/decide",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(DecideApprovalBodySchema, await readJsonBody(ctx.req));
        const approval = await services.governance.decideApproval({
          workspaceId: body.workspaceId,
          approvalId: body.approvalId,
          decidedBy: principal.userId,
          decision: body.decision,
          reason: body.reason,
        });
        sendJson(ctx.res, 200, { approval });
      },
    },
    {
      method: "GET",
      path: "/v1/approvals",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const statusParam = ctx.url.searchParams.get("status");
        const validStatus =
          statusParam === "pending" ||
          statusParam === "approved" ||
          statusParam === "rejected" ||
          statusParam === "expired"
            ? statusParam
            : undefined;
        const approvals = await services.governance.listApprovals({
          workspaceId,
          actorUserId: principal.userId,
          ...(validStatus !== undefined ? { status: validStatus } : {}),
        });
        sendJson(ctx.res, 200, { approvals });
      },
    },
    {
      method: "GET",
      path: "/v1/audit-logs",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const logs = await services.governance.listAuditLogs({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { logs });
      },
    },
    {
      method: "GET",
      path: "/v1/agents",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        // Back-compat: default lists the 5 core agents; ?scope=all lists
        // core + 15 commercial specialists, ?scope=commercial only those.
        const scope = ctx.url.searchParams.get("scope");
        const all = services.agents.list();
        const agents = scope === "all" ? all
          : scope === "commercial"
            ? all.filter((a) => COMMERCIAL_DEPARTMENT_MANIFESTS.some((c) => c.agentId === a.agentId))
            : all.filter((a) => CORE_AGENT_MANIFESTS.some((c) => c.agentId === a.agentId));
        sendJson(ctx.res, 200, { agents, totalRegistered: all.length });
      },
    },
    {
      method: "GET",
      path: "/v1/agents/readiness",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        await services.workspaces.assertWorkspaceAccess(workspaceId, principal.userId, "viewer");
        sendJson(ctx.res, 200, { readiness: services.agentRuntime.readiness(),
          tools: services.toolGateway.listTools(),
          hermesTransports: services.hermes.transportStatus() });
      },
    },
    {
      method: "POST",
      path: "/v1/agents/run",
      handler: async (ctx) => {
        // B-001 governed LLM loop over HTTP. No approvedByOwner boolean:
        // approval-gated tools consume single-use approvalIds only.
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z.object({
            workspaceId: z.string().min(1), agentId: z.string().min(1),
            objective: z.string().min(1).max(8000), idempotencyKey: z.string().min(1),
            tier: z.enum(["routine", "standard", "reasoning"]).default("routine"),
            maxTurns: z.number().int().min(1).max(25).optional(),
            maxToolCalls: z.number().int().min(0).max(25).optional(),
            maxCostCents: z.number().int().min(0).max(500).optional(),
            approvalIds: z.array(z.string().min(1)).max(25).default([]),
            prepaidWalletVerified: z.boolean().default(false),
            hermesSessionId: z.string().min(1).optional(),
          }).strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        await services.emergency.assertNotHalted([
          { scopeType: "workspace", scopeId: body.workspaceId },
          { scopeType: "agent", scopeId: body.agentId },
        ]);
        const run = await services.agentRuntime.run({
          agentId: body.agentId, workspaceId: body.workspaceId,
          actorUserId: principal.userId, objective: body.objective,
          idempotencyKey: body.idempotencyKey, tier: body.tier,
          ...(body.maxTurns !== undefined ? { maxTurns: body.maxTurns } : {}),
          ...(body.maxToolCalls !== undefined ? { maxToolCalls: body.maxToolCalls } : {}),
          ...(body.maxCostCents !== undefined ? { maxCostCents: body.maxCostCents } : {}),
          approvalIds: body.approvalIds,
          prepaidWalletVerified: body.prepaidWalletVerified,
          ...(body.hermesSessionId !== undefined ? { hermesSessionId: body.hermesSessionId } : {}),
        });
        sendJson(ctx.res, run.status === "completed" ? 200 : 409, { run });
      },
    },
    {
      method: "GET",
      path: "/v1/model-gateway/readiness",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        await services.workspaces.assertWorkspaceAccess(workspaceId, principal.userId, "viewer");
        sendJson(ctx.res, 200, { readiness: services.modelGateway.readiness() });
      },
    },
    {
      method: "POST",
      path: "/v1/model-gateway/catalog/verify",
      handler: async (ctx) => {
        // B-002 re-verification against provider discovery (platform admin:
        // it mutates the routable catalog for every workspace).
        const principal = services.auth.authenticateRequest(ctx.req);
        assertPlatformAdmin(principal.userId);
        const catalogVerification = await services.modelGateway.verifyCatalogAgainstDiscovery();
        sendJson(ctx.res, 200, { catalogVerification,
          readiness: services.modelGateway.readiness() });
      },
    },
    {
      method: "POST",
      path: "/v1/hermes/inbound",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z.object({
            workspaceId: z.string().min(1), channel: HermesChannelSchema,
            sender: z.string().min(1), body: z.string().min(1).max(8000),
            externalMessageId: z.string().min(1),
            sessionId: z.string().min(1).optional(),
          }).strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const receipt = await services.hermes.receiveInbound({
          workspaceId: body.workspaceId, channel: body.channel, sender: body.sender,
          body: body.body, externalMessageId: body.externalMessageId,
          actorUserId: principal.userId,
          ...(body.sessionId !== undefined ? { sessionId: body.sessionId } : {}),
        });
        sendJson(ctx.res, receipt.deduplicated ? 200 : 201, { receipt });
      },
    },
    {
      method: "POST",
      path: "/v1/hermes/sessions/recover",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z.object({ workspaceId: z.string().min(1), sessionId: z.string().min(1) }).strict(),
          await readJsonBody(ctx.req),
        );
        const recovered = await services.hermesSessions.recoverSession({
          sessionId: body.sessionId, workspaceId: body.workspaceId,
          actorUserId: principal.userId });
        sendJson(ctx.res, 200, { recovered });
      },
    },
    {
      method: "GET",
      path: "/v1/hermes/sessions/recoverable",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const sessions = await services.hermesSessions.listRecoverableSessions(
          workspaceId, principal.userId);
        sendJson(ctx.res, 200, { sessions });
      },
    },
    {
      method: "POST",
      path: "/v1/apex/decision-cycle",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z.object({
            workspaceId: z.string().min(1),
            candidates: z.array(z.object({
              title: z.string().min(1), jobType: z.string().min(1),
              impactScore: z.number().min(0).max(100), riskScore: z.number().min(0).max(100),
              estimatedCostCents: z.number().int().min(0).max(500),
              deadlineDays: z.number().int().min(0).nullable().default(null),
              requiresApproval: z.boolean().default(false),
              rationale: z.string().min(1),
            }).strict()).min(1).max(50),
            enqueueTop: z.number().int().min(0).max(10).default(0),
            approvalIds: z.record(z.string(), z.string().min(1)).default({}),
            modelNarrative: z.object({
              maxCostCents: z.number().int().min(0).max(500),
              prepaidWalletVerified: z.boolean().default(false),
              idempotencyKey: z.string().min(1),
            }).strict().optional(),
          }).strict(),
          await readJsonBody(ctx.req),
        );
        const cycle = await services.apex.runExecutiveDecisionCycle({
          workspaceId: body.workspaceId, actorUserId: principal.userId,
          candidates: body.candidates, enqueueTop: body.enqueueTop,
          approvalIds: body.approvalIds,
          ...(body.modelNarrative !== undefined ? { modelNarrative: body.modelNarrative } : {}),
        });
        sendJson(ctx.res, 200, { cycle });
      },
    },
    {
      method: "GET",
      path: "/v1/apex/decisions",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const kindParam = ctx.url.searchParams.get("kind");
        const kinds = ["info", "recommendation", "proposed", "authorized",
          "completed", "failed", "unverified"];
        const decisions = await services.apex.listDecisionHistory({
          workspaceId, actorUserId: principal.userId,
          ...(kindParam && kinds.includes(kindParam)
            ? { kind: kindParam as ApexDecisionKind } : {}),
        });
        const followUpsDue = await services.apex.listFollowUpsDue({
          workspaceId, actorUserId: principal.userId });
        sendJson(ctx.res, 200, { decisions, followUpsDue });
      },
    },
    {
      method: "POST",
      path: "/v1/apex/delegate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z.object({
            workspaceId: z.string().min(1), title: z.string().min(1),
            jobType: z.string().min(1), assigneeAgentId: z.string().min(1),
            rationale: z.string().min(1), requiresApproval: z.boolean().default(false),
            approvalId: z.string().min(1).optional(),
            dueAt: z.string().datetime().optional(),
          }).strict(),
          await readJsonBody(ctx.req),
        );
        const delegation = await services.apex.delegateDecision({
          workspaceId: body.workspaceId, actorUserId: principal.userId,
          title: body.title, jobType: body.jobType,
          assigneeAgentId: body.assigneeAgentId, rationale: body.rationale,
          requiresApproval: body.requiresApproval,
          ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
          ...(body.dueAt !== undefined ? { dueAt: body.dueAt } : {}),
        });
        sendJson(ctx.res, delegation.status === "delegated" ? 201 : 202, { delegation });
      },
    },
    {
      method: "POST",
      path: "/v1/apex/briefing/model",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z.object({
            workspaceId: z.string().min(1),
            briefingType: z.enum(["morning", "end_of_day"]).default("morning"),
            language: z.enum(["es", "en"]).default("es"),
            maxCostCents: z.number().int().min(0).max(500),
            prepaidWalletVerified: z.boolean().default(false),
            idempotencyKey: z.string().min(1),
          }).strict(),
          await readJsonBody(ctx.req),
        );
        const briefing = await services.apex.generateBriefing({
          workspaceId: body.workspaceId, actorUserId: principal.userId,
          briefingType: body.briefingType, language: body.language,
          modelNarrative: { maxCostCents: body.maxCostCents,
            prepaidWalletVerified: body.prepaidWalletVerified,
            idempotencyKey: body.idempotencyKey },
        });
        sendJson(ctx.res, 200, { briefing });
      },
    },
    {
      method: "POST",
      path: "/v1/flags",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(SetFeatureFlagBodySchema, await readJsonBody(ctx.req));
        if (body.scopeType === "workspace") {
          if (body.scopeId !== body.workspaceId) {
            throw new AuthorizationError(
              "Workspace flag scope must match the workspace you own",
              "AUTHORIZATION_DENIED",
            );
          }
          await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
        } else {
          // C-001: global/environment/provider/agent/commercial flags are
          // platform-admin only.
          assertPlatformAdmin(principal.userId);
        }
        const flag = await services.flags.setFlag({
          flagKey: body.flagKey,
          scopeType: body.scopeType,
          scopeId: body.scopeId,
          enabled: body.enabled,
          owner: principal.userId,
          purpose: body.purpose,
          rollbackBehavior: body.rollbackBehavior,
        });
        sendJson(ctx.res, 200, { flag });
      },
    },
    {
      method: "GET",
      path: "/v1/flags/check",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const flagKey = requireQueryParam(ctx.url, "flagKey");
        const scopeType = requireQueryParam(ctx.url, "scopeType");
        const scopeId = requireQueryParam(ctx.url, "scopeId");
        if (
          scopeType !== "global" &&
          scopeType !== "environment" &&
          scopeType !== "workspace" &&
          scopeType !== "provider" &&
          scopeType !== "agent" &&
          scopeType !== "commercial"
        ) {
          throw new ValidationError(`Invalid scopeType: ${scopeType}`);
        }
        if (scopeType === "workspace") {
          await services.workspaces.assertWorkspaceAccess(scopeId, principal.userId, "viewer");
        }
        const enabled = await services.flags.isEnabled(flagKey, scopeType, scopeId);
        sendJson(ctx.res, 200, { flagKey, scopeType, scopeId, enabled });
      },
    },
    {
      method: "POST",
      path: "/v1/assets",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RegisterAssetBodySchema, await readJsonBody(ctx.req));
        const asset = await services.assets.registerAsset({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          assetType: body.assetType,
          filename: body.filename,
          mimeType: body.mimeType,
          content: body.content,
          version: body.version,
        });
        sendJson(ctx.res, 201, { asset });
      },
    },
    {
      method: "GET",
      path: "/v1/assets",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const assetId = requireQueryParam(ctx.url, "assetId");
        const asset = await services.assets.getAsset({
          workspaceId,
          actorUserId: principal.userId,
          assetId,
        });
        sendJson(ctx.res, 200, { asset });
      },
    },
    {
      method: "POST",
      path: "/v1/webhooks/ingest",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(WebhookIngestBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const receipt = await services.webhooks.ingest(body);
        sendJson(ctx.res, receipt.status === "duplicate" ? 200 : 202, { receipt });
      },
    },
    {
      method: "POST",
      path: "/v1/hermes/sessions",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CreateHermesSessionBodySchema, await readJsonBody(ctx.req));
        const session = await services.hermesSessions.createSession({
          workspaceId: body.workspaceId,
          ownerUserId: principal.userId,
          agentRole: body.agentRole,
          ...(body.projectId !== undefined ? { projectId: body.projectId } : {}),
          ...(body.missionId !== undefined ? { missionId: body.missionId } : {}),
          modelConfig: body.modelConfig,
        });
        sendJson(ctx.res, 201, { session });
      },
    },
    {
      method: "POST",
      path: "/v1/skills",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RegisterSkillBodySchema, await readJsonBody(ctx.req));
        const skill = await services.skills.registerExperimentalSkill({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { skill });
      },
    },
    {
      method: "POST",
      path: "/v1/skills/promote",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(PromoteSkillBodySchema, await readJsonBody(ctx.req));
        const skill = await services.skills.promoteSkill({
          ...body,
          ownerUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { skill });
      },
    },
    {
      method: "POST",
      path: "/v1/mcp/servers",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RegisterMcpServerBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
        const server = await services.mcpServers.registerServer(body);
        sendJson(ctx.res, 201, { server });
      },
    },
    {
      method: "GET",
      path: "/v1/mcp/servers",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const servers = await services.mcpServers.listServers();
        sendJson(ctx.res, 200, { servers });
      },
    },
    {
      method: "POST",
      path: "/v1/knowledge/documents",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(IngestDocumentBodySchema, await readJsonBody(ctx.req));
        const document = await services.documents.ingest({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, document.deduplicated ? 200 : 201, { document });
      },
    },
    {
      method: "POST",
      path: "/v1/jarvis/command",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(JarvisCommandBodySchema, await readJsonBody(ctx.req));
        const result = await services.jarvis.execute({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          command: body.command,
        });
        sendJson(ctx.res, 200, { result });
      },
    },
    {
      method: "POST",
      path: "/v1/voice/sessions",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(StartVoiceSessionBodySchema, await readJsonBody(ctx.req));
        const session = await services.voice.startSession({
          workspaceId: body.workspaceId,
          ownerUserId: principal.userId,
          language: body.language,
        });
        sendJson(ctx.res, 201, { session });
      },
    },
    {
      method: "POST",
      path: "/v1/voice/utterance",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(VoiceUtteranceBodySchema, await readJsonBody(ctx.req));
        const outcome = await services.voice.submitUtterance({
          sessionId: body.sessionId,
          actorUserId: principal.userId,
          transcript: body.transcript,
          ...(body.backgroundOperationId !== undefined
            ? { backgroundOperationId: body.backgroundOperationId }
            : {}),
        });
        sendJson(ctx.res, 200, outcome);
      },
    },
    {
      method: "POST",
      path: "/v1/voice/interrupt-audio",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(VoiceSessionActionBodySchema, await readJsonBody(ctx.req));
        const session = await services.voice.interruptAudioPlayback({
          sessionId: body.sessionId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { session });
      },
    },
    {
      method: "POST",
      path: "/v1/voice/cancel-operation",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(VoiceSessionActionBodySchema, await readJsonBody(ctx.req));
        const session = await services.voice.cancelOperation({
          sessionId: body.sessionId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { session });
      },
    },
    {
      method: "POST",
      path: "/v1/proactive/evaluate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(ProactiveEvaluateBodySchema, await readJsonBody(ctx.req));
        const decision = await services.proactive.evaluate({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          eventId: body.eventId,
          triggerType: body.triggerType,
          summary: body.summary,
          ...(body.localHour !== undefined ? { localHour: body.localHour } : {}),
        });
        sendJson(ctx.res, 200, { decision });
      },
    },
    {
      method: "GET",
      path: "/v1/capabilities",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        await services.workspaces.assertWorkspaceAccess(workspaceId, principal.userId, "viewer");
        const snapshot = await services.capabilities.getSnapshot(workspaceId);
        sendJson(ctx.res, 200, { capabilities: snapshot });
      },
    },
    {
      method: "GET",
      path: "/v1/teams",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        sendJson(ctx.res, 200, { teams: SPECIALIST_TEAMS });
      },
    },
    {
      method: "POST",
      path: "/v1/delegations/validate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(DelegationValidateBodySchema, await readJsonBody(ctx.req));
        const delegation = await services.delegations.validateAssignment(principal.userId, {
          workspaceId: body.workspaceId,
          projectId: body.projectId,
          missionId: body.missionId,
          team: body.team,
          role: body.role,
          objective: body.objective,
          budgetCapCents: body.budgetCapCents,
          delegationDepth: body.delegationDepth,
          ...(body.maxDelegationDepth !== undefined
            ? { maxDelegationDepth: body.maxDelegationDepth }
            : {}),
          acceptanceCriteria: body.acceptanceCriteria,
          evidenceRequirements: body.evidenceRequirements,
        });
        sendJson(ctx.res, 200, { delegation });
      },
    },
    {
      method: "POST",
      path: "/v1/cinema/brands",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CinemaBrandBodySchema, await readJsonBody(ctx.req));
        const brand = await services.cinema.upsertBrandProfile({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { brand });
      },
    },
    {
      method: "POST",
      path: "/v1/cinema/campaigns",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CinemaCampaignBodySchema, await readJsonBody(ctx.req));
        const campaign = await services.cinema.createCampaign({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          ...(body.projectId !== undefined ? { projectId: body.projectId } : {}),
          title: body.title,
          commercialObjective: body.commercialObjective,
          budgetCapCents: body.budgetCapCents,
          visualBible: body.visualBible,
          script: body.script,
        });
        sendJson(ctx.res, 201, { campaign });
      },
    },
    {
      method: "POST",
      path: "/v1/cinema/jobs",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CinemaMediaJobBodySchema, await readJsonBody(ctx.req));
        if (body.estimatedCostCents > 0) {
          await requireApprovalOrOwnerDirect({
            workspaceId: body.workspaceId, actorUserId: principal.userId,
            ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
            actionType: "cinema.media_job", targetId: body.idempotencyKey,
            payload: { campaignId: body.campaignId, provider: body.provider,
              model: body.model, generationType: body.generationType,
              estimatedCostCents: body.estimatedCostCents },
            maxCostCents: body.estimatedCostCents,
          });
        }
        const job = await services.cinema.submitMediaJob({
          workspaceId: body.workspaceId,
          campaignId: body.campaignId,
          ...(body.sceneId !== undefined ? { sceneId: body.sceneId } : {}),
          actorUserId: principal.userId,
          provider: body.provider,
          model: body.model,
          generationType: body.generationType,
          idempotencyKey: body.idempotencyKey,
          prompt: body.prompt,
          estimatedCostCents: body.estimatedCostCents,
          prepaidWalletVerified: body.prepaidWalletVerified,
          ...(body.keyframeAssetId !== undefined ? { keyframeAssetId: body.keyframeAssetId } : {}),
        });
        sendJson(ctx.res, job.deduplicated ? 200 : 201, { job });
      },
    },
    {
      method: "POST",
      path: "/v1/cinema/schedules",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CinemaScheduleBodySchema, await readJsonBody(ctx.req));
        await requireApprovalOrOwnerDirect({
          workspaceId: body.workspaceId, actorUserId: principal.userId,
          ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
          actionType: "cinema.publication_schedule", targetId: body.idempotencyKey,
          payload: { campaignId: body.campaignId, channel: body.channel,
            approvedAssetId: body.approvedAssetId, scheduledForIso: body.scheduledForIso },
        });
        const { approvalId: _scheduleApprovalId, ...scheduleBody } = body;
        const schedule = await services.cinema.schedulePublication({
          ...scheduleBody,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, schedule.deduplicated ? 200 : 201, { schedule });
      },
    },
    {
      method: "POST",
      path: "/v1/hermes/sessions/resume",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(ResumeHermesSessionBodySchema, await readJsonBody(ctx.req));
        const session = await services.hermesSessions.resumeSession({
          sessionId: body.sessionId,
          expectedWorkspaceId: body.expectedWorkspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { session });
      },
    },
    {
      method: "POST",
      path: "/v1/cinema/products",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CinemaProductRefBodySchema, await readJsonBody(ctx.req));
        const product = await services.cinema.registerProductReference({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          name: body.name,
          materialNotes: body.materialNotes,
          dimensions: body.dimensions,
          preservationRules: body.preservationRules,
          ...(body.assetId !== undefined ? { assetId: body.assetId } : {}),
        });
        sendJson(ctx.res, 201, { product });
      },
    },
    {
      method: "POST",
      path: "/v1/cinema/campaigns/transition",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CinemaCampaignTransitionBodySchema, await readJsonBody(ctx.req));
        const campaign = await services.cinema.transitionCampaignStatus({
          workspaceId: body.workspaceId,
          campaignId: body.campaignId,
          actorUserId: principal.userId,
          nextStatus: body.nextStatus,
        });
        sendJson(ctx.res, 200, { campaign });
      },
    },
    {
      method: "POST",
      path: "/v1/cinema/scenes",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CinemaSceneBodySchema, await readJsonBody(ctx.req));
        const scene = await services.cinema.addScene({
          workspaceId: body.workspaceId,
          campaignId: body.campaignId,
          actorUserId: principal.userId,
          sceneNumber: body.sceneNumber,
          durationSeconds: body.durationSeconds,
          imagePrompt: body.imagePrompt,
          motionPrompt: body.motionPrompt,
          ...(body.keyframeAssetId !== undefined ? { keyframeAssetId: body.keyframeAssetId } : {}),
        });
        sendJson(ctx.res, 201, { scene });
      },
    },
    {
      method: "POST",
      path: "/v1/cinema/timelines",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CinemaTimelineBodySchema, await readJsonBody(ctx.req));
        const timeline = await services.cinema.saveTimeline({
          workspaceId: body.workspaceId,
          campaignId: body.campaignId,
          actorUserId: principal.userId,
          version: body.version,
          tracks: body.tracks,
          exportSettings: body.exportSettings,
        });
        sendJson(ctx.res, 201, { timeline });
      },
    },
    {
      method: "POST",
      path: "/v1/cinema/carousels",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CinemaCarouselBodySchema, await readJsonBody(ctx.req));
        const carousel = await services.cinema.saveCarousel({
          workspaceId: body.workspaceId,
          campaignId: body.campaignId,
          actorUserId: principal.userId,
          title: body.title,
          version: body.version,
          slides: body.slides.map((s) => ({
            index: s.index,
            headline: s.headline,
            body: s.body,
            ...(s.assetId !== undefined ? { assetId: s.assetId } : {}),
          })),
        });
        sendJson(ctx.res, 201, { carousel });
      },
    },
    {
      method: "POST",
      path: "/v1/cinema/carousels/regenerate-slide",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              carouselId: z.string().min(1),
              slideIndex: z.number().int().min(1),
              headline: z.string().min(1),
              body: z.string().min(1),
              assetId: z.string().min(1).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const carousel = await services.cinema.regenerateCarouselSlide({
          workspaceId: body.workspaceId,
          carouselId: body.carouselId,
          actorUserId: principal.userId,
          slideIndex: body.slideIndex,
          headline: body.headline,
          body: body.body,
          ...(body.assetId !== undefined ? { assetId: body.assetId } : {}),
        });
        sendJson(ctx.res, 200, { carousel });
      },
    },
    {
      method: "POST",
      path: "/v1/cinema/schedules/confirm",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CinemaConfirmPublishedBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
        await services.cinema.confirmPublished({
          workspaceId: body.workspaceId,
          scheduleId: body.scheduleId,
          externalPostId: body.externalPostId,
        });
        sendJson(ctx.res, 200, { status: "published", scheduleId: body.scheduleId });
      },
    },
    {
      method: "POST",
      path: "/v1/agent-manager/models",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RegisterModelBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
        const model = await services.agentManager.registerModel(body);
        sendJson(ctx.res, 201, { model });
      },
    },
    {
      method: "GET",
      path: "/v1/agent-manager/models",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const models = await services.agentManager.listModels();
        sendJson(ctx.res, 200, { models });
      },
    },
    {
      method: "POST",
      path: "/v1/agent-manager/route",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(SelectRouteBodySchema, await readJsonBody(ctx.req));
        const decision = await services.agentManager.selectRoute({
          requestId: body.requestId,
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          agentId: body.agentId,
          operatingMode: body.operatingMode,
          requestedCapability: body.requestedCapability,
          ...(body.routeCombo !== undefined ? { routeCombo: body.routeCombo } : {}),
          privacyTier: body.privacyTier,
          requireTools: body.requireTools,
          requireStructuredOutput: body.requireStructuredOutput,
          requireCommercialEligibility: body.requireCommercialEligibility,
          maxCostCents: body.maxCostCents,
          ...(body.normalizedInput !== undefined ? { normalizedInput: body.normalizedInput } : {}),
          ...(body.promptVersion !== undefined ? { promptVersion: body.promptVersion } : {}),
          ...(body.dependencyVersion !== undefined
            ? { dependencyVersion: body.dependencyVersion }
            : {}),
          prepaidWalletVerified: body.prepaidWalletVerified,
        });
        sendJson(ctx.res, 200, { decision });
      },
    },
    {
      method: "GET",
      path: "/v1/agent-manager/dashboard",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const dashboard = await services.agentManager.getRoutingDashboard(
          workspaceId,
          principal.userId,
        );
        sendJson(ctx.res, 200, { dashboard });
      },
    },
    {
      method: "POST",
      path: "/v1/agent-manager/subscriptions",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RegisterSubscriptionBodySchema, await readJsonBody(ctx.req));
        const subscription = await services.agentManager.registerSubscription({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { subscription });
      },
    },
    {
      method: "POST",
      path: "/v1/agent-manager/images/owner-assisted",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(OwnerAssistedImageBodySchema, await readJsonBody(ctx.req));
        const brief = await services.agentManager.prepareOwnerAssistedImageBrief({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { brief });
      },
    },
    {
      method: "POST",
      path: "/v1/agent-manager/prompts",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RegisterPromptBodySchema, await readJsonBody(ctx.req));
        const prompt = await services.agentManager.registerPrompt({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { prompt });
      },
    },
    {
      method: "POST",
      path: "/v1/agent-manager/knowledge-packs",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RegisterKnowledgePackBodySchema, await readJsonBody(ctx.req));
        const pack = await services.agentManager.registerKnowledgePack({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { pack });
      },
    },
    {
      method: "POST",
      path: "/v1/agent-manager/plans/validate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(ValidateStrategicPlanBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const validation = services.agentManager.validateStrategicPlan(body);
        sendJson(ctx.res, 200, { validation });
      },
    },
    {
      method: "POST",
      path: "/v1/agent-manager/cache/invalidate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(InvalidateCacheBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const removedExact = await services.agentManager.cache.invalidateWorkspace(
          body.workspaceId,
          body.dependencyVersion,
        );
        const removedSemantic = await services.agentManager.semanticCache.invalidateWorkspace(
          body.workspaceId,
          body.dependencyVersion,
        );
        sendJson(ctx.res, 200, {
          invalidatedEntries: removedExact + removedSemantic,
          exactEntries: removedExact,
          semanticEntries: removedSemantic,
        });
      },
    },
    {
      method: "POST",
      path: "/v1/agent-manager/reconcile",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(ReconcileRoutingBodySchema, await readJsonBody(ctx.req));
        const result = await services.agentManager.reconcileRoutingOutcome({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          decisionId: body.decisionId,
          actualCostCents: body.actualCostCents,
          latencyMs: body.latencyMs,
          outcome: body.outcome,
          ...(body.reservationId !== undefined ? { reservationId: body.reservationId } : {}),
        });
        sendJson(ctx.res, 200, { reconciliation: result });
      },
    },
    {
      method: "GET",
      path: "/v1/hermes/sessions",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const sessions = await services.hermesSessions.listWorkspaceSessions(
          workspaceId,
          principal.userId,
        );
        sendJson(ctx.res, 200, { sessions });
      },
    },
    {
      method: "POST",
      path: "/v1/hermes/sessions/close",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CloseHermesSessionBodySchema, await readJsonBody(ctx.req));
        const closed = await services.hermesSessions.closeSession({
          workspaceId: body.workspaceId,
          sessionId: body.sessionId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { session: closed });
      },
    },
    {
      method: "GET",
      path: "/v1/agent-manager/slash-commands",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        sendJson(ctx.res, 200, { commands: services.slashCommands.listCommands() });
      },
    },
    {
      method: "POST",
      path: "/v1/agent-manager/slash-commands/execute",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(ExecuteSlashCommandBodySchema, await readJsonBody(ctx.req));
        const result = await services.slashCommands.execute({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          rawCommand: body.command,
        });
        sendJson(ctx.res, 200, { result });
      },
    },
    {
      method: "POST",
      path: "/v1/agent-manager/semantic-cache/put",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(SemanticCachePutBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "member");
        const entryId = await services.agentManager.semanticCache.put({
          workspaceId: body.workspaceId,
          routeId: body.routeId,
          promptVersion: body.promptVersion,
          dependencyVersion: body.dependencyVersion,
          privacyTier: body.privacyTier,
          normalizedInput: body.normalizedInput,
          ...(body.embedding ? { embedding: body.embedding } : {}),
          response: body.response,
          tokensSaved: body.tokensSaved,
          ttlSeconds: body.ttlSeconds,
        });
        sendJson(ctx.res, entryId ? 201 : 200, { cached: entryId !== null, entryId });
      },
    },
    {
      method: "POST",
      path: "/v1/agent-manager/semantic-cache/lookup",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(SemanticCacheLookupBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "member");
        const hit = await services.agentManager.semanticCache.lookup({
          workspaceId: body.workspaceId,
          routeId: body.routeId,
          promptVersion: body.promptVersion,
          dependencyVersion: body.dependencyVersion,
          privacyTier: body.privacyTier,
          normalizedInput: body.normalizedInput,
          ...(body.embedding ? { embedding: body.embedding } : {}),
          minSimilarity: body.minSimilarity,
        });
        sendJson(ctx.res, 200, { hit: hit !== null, result: hit });
      },
    },
    {
      method: "GET",
      path: "/v1/agent-manager/providers/health",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const [omniroute, neokens] = await Promise.all([
          services.omnirouteAdapter.healthCheck(),
          services.neokensAdapter.healthCheck(),
        ]);
        sendJson(ctx.res, 200, {
          providers: {
            omniroute: {
              configured: services.omnirouteAdapter.isConfigured(),
              ...omniroute,
            },
            neokens: {
              configured: services.neokensAdapter.isConfigured(),
              ...neokens,
            },
          },
        });
      },
    },
    {
      method: "GET",
      path: "/v1/integrity/dashboard",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const dashboard = await services.integrity.getIntegrityDashboard(
          workspaceId,
          principal.userId,
        );
        sendJson(ctx.res, 200, { dashboard });
      },
    },
    {
      method: "GET",
      path: "/v1/integrity/journeys",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const journeys = await services.integrity.listJourneys(workspaceId, principal.userId);
        sendJson(ctx.res, 200, { journeys });
      },
    },
    {
      method: "POST",
      path: "/v1/integrity/journeys",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(UpsertJourneyBodySchema, await readJsonBody(ctx.req));
        const journey = await services.integrity.upsertJourneyCertification({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          journeyId: body.journeyId,
          status: body.status,
          verificationMethod: body.verificationMethod,
          evidenceRef: body.evidenceRef,
          ...(body.blockerReason !== undefined ? { blockerReason: body.blockerReason } : {}),
        });
        sendJson(ctx.res, 200, { journey });
      },
    },
    {
      method: "POST",
      path: "/v1/integrity/evidence",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RecordEvidenceBodySchema, await readJsonBody(ctx.req));
        const evidence = await services.integrity.recordEvidence({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          capabilityId: body.capabilityId,
          requirementId: body.requirementId,
          testId: body.testId,
          environment: body.environment,
          sourceCommit: body.sourceCommit,
          verificationMethod: body.verificationMethod,
          result: body.result,
          evidenceRef: body.evidenceRef,
          ...(body.limitations !== undefined ? { limitations: body.limitations } : {}),
          ...(body.expiresAt !== undefined ? { expiresAt: body.expiresAt } : {}),
        });
        sendJson(ctx.res, 201, { evidence });
      },
    },
    {
      method: "POST",
      path: "/v1/integrity/synthetic-probe",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(SyntheticProbeBodySchema, await readJsonBody(ctx.req));
        const probes = await services.integrity.runSyntheticProbes(
          body.workspaceId,
          principal.userId,
        );
        sendJson(ctx.res, 200, { probes });
      },
    },
    {
      method: "GET",
      path: "/v1/integrity/release-gate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const commit = ctx.url.searchParams.get("commit") ?? undefined;
        const gate = await services.integrity.evaluateReleaseGate(
          workspaceId,
          principal.userId,
          new Date(),
          commit,
        );
        sendJson(ctx.res, 200, { gate });
      },
    },
    {
      method: "GET",
      path: "/v1/integrity/capabilities",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const capabilities = await services.integrity.getPlatformCapabilityRegistry(
          workspaceId,
          principal.userId,
        );
        sendJson(ctx.res, 200, { capabilities });
      },
    },
    {
      method: "POST",
      path: "/v1/integrity/repairs",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RecordRepairBodySchema, await readJsonBody(ctx.req));
        const repair = await services.integrity.recordRepairIncident({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          capabilityId: body.capabilityId,
          severity: body.severity,
          rootCause: body.rootCause,
          regressionTestRef: body.regressionTestRef,
          proposedBranch: body.proposedBranch,
          touchesGovernanceOrFinance: body.touchesGovernanceOrFinance,
        });
        sendJson(ctx.res, 201, { repair });
      },
    },
    {
      method: "POST",
      path: "/v1/revenue/offers",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RegisterOfferBodySchema, await readJsonBody(ctx.req));
        const offer = await services.revenue.registerOffer({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { offer });
      },
    },
    {
      method: "GET",
      path: "/v1/revenue/offers",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const offers = await services.revenue.listOffers(workspaceId, principal.userId);
        sendJson(ctx.res, 200, { offers });
      },
    },
    {
      method: "POST",
      path: "/v1/revenue/opportunities",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(EvaluateOpportunityBodySchema, await readJsonBody(ctx.req));
        const opportunity = await services.revenue.evaluateOpportunity({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { opportunity });
      },
    },
    {
      method: "GET",
      path: "/v1/revenue/opportunities",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const opportunities = await services.revenue.rankOpportunities(
          workspaceId,
          principal.userId,
        );
        sendJson(ctx.res, 200, { opportunities });
      },
    },
    {
      method: "POST",
      path: "/v1/revenue/leads",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CreateLeadBodySchema, await readJsonBody(ctx.req));
        const lead = await services.revenue.createLead({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          companyName: body.companyName,
          contactName: body.contactName,
          contactChannel: body.contactChannel,
          contactHandle: body.contactHandle,
          qualificationScore: body.qualificationScore,
          consentVerified: body.consentVerified,
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
        });
        sendJson(ctx.res, 201, { lead });
      },
    },
    {
      method: "POST",
      path: "/v1/revenue/leads/advance",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(AdvanceLeadBodySchema, await readJsonBody(ctx.req));
        const result = await services.revenue.advanceLeadStage({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { lead: result });
      },
    },
    {
      method: "POST",
      path: "/v1/revenue/proposals",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(PrepareProposalBodySchema, await readJsonBody(ctx.req));
        const proposal = await services.revenue.prepareProposal({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { proposal });
      },
    },
    {
      method: "POST",
      path: "/v1/apex/lex-handoffs",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(LexHandoffBodySchema, await readJsonBody(ctx.req));
        const handoff = await services.apex.recordLexExecutiveHandoff({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          anonymousMatterRef: body.anonymousMatterRef,
          status: body.status,
          urgency: body.urgency,
          ...(body.verifiedDeadline !== undefined ? { verifiedDeadline: body.verifiedDeadline } : {}),
          requiredAction: body.requiredAction,
          estimatedMinutes: body.estimatedMinutes,
          confidenceLevel: body.confidenceLevel,
          ...(body.uncertainties !== undefined ? { uncertainties: body.uncertainties } : {}),
        });
        sendJson(ctx.res, 201, { handoff });
      },
    },
    {
      method: "GET",
      path: "/v1/apex/briefing",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const rawType = ctx.url.searchParams.get("type");
        const briefingType = rawType === "end_of_day" ? "end_of_day" : "morning";
        const rawLang = ctx.url.searchParams.get("lang");
        const language = rawLang === "en" ? "en" : "es";
        const briefing = await services.apex.generateBriefing({
          workspaceId,
          actorUserId: principal.userId,
          briefingType,
          language,
        });
        sendJson(ctx.res, 200, { briefing });
      },
    },
    {
      method: "POST",
      path: "/v1/learning/records",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RecordLearningBodySchema, await readJsonBody(ctx.req));
        const record = await services.learning.recordLearning({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { record });
      },
    },
    {
      method: "POST",
      path: "/v1/learning/experiments",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CreateExperimentBodySchema, await readJsonBody(ctx.req));
        const experiment = await services.learning.createExperiment({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { experiment });
      },
    },
    {
      method: "POST",
      path: "/v1/learning/experiments/evaluate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(EvaluateExperimentBodySchema, await readJsonBody(ctx.req));
        const evaluation = await services.learning.evaluateExperiment({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { evaluation });
      },
    },
    {
      method: "GET",
      path: "/v1/integrations/health",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const integrations = [
          services.integrations.ghl.getHealth(),
          services.integrations.stripe.getHealth(),
          services.integrations.elevenlabs.getHealth(),
          services.integrations.apify.getHealth(),
          services.integrations.render.getHealth(),
          {
            id: "omniroute",
            configured: services.omnirouteAdapter.isConfigured(),
            healthState: services.omnirouteAdapter.isConfigured()
              ? "unverified"
              : "authentication_required",
            detail: services.omnirouteAdapter.isConfigured()
              ? "OmniRoute endpoint configured"
              : "OMNIROUTE_BASE_URL or OMNIROUTE_API_KEY missing (fail-closed)",
          },
          {
            id: "neokens",
            configured: services.neokensAdapter.isConfigured(),
            healthState: services.neokensAdapter.isConfigured()
              ? "unverified"
              : "authentication_required",
            detail: services.neokensAdapter.isConfigured()
              ? "Neokens endpoint configured"
              : "NEOKENS_BASE_URL or NEOKENS_API_KEY missing (fail-closed)",
          },
        ];
        const configuredCount = integrations.filter((i) => i.configured).length;
        sendJson(ctx.res, 200, {
          integrations,
          summary: {
            configuredCount,
            totalCount: integrations.length,
            renderPrimaryConfigured: services.integrations.render.isConfigured(),
            renderFailoverBackupArmed: services.integrations.render.isBackupConfigured(),
            zeroFalProviderAllowed: true,
            prepaidOnly: true,
            maxDailyBudgetCents: 500,
          },
        });
      },
    },
    {
      method: "POST",
      path: "/v1/protocol/execute",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(ProtocolExecuteBodySchema, await readJsonBody(ctx.req));
        const envelope = await services.protocol.executeStep({
          ...(body.correlationId !== undefined ? { correlationId: body.correlationId } : {}),
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          producerAgent: body.producerAgent,
          capabilityId: body.capabilityId,
          idempotencyKey: body.idempotencyKey,
          payload: body.payload,
          estimatedCostCents: body.estimatedCostCents,
          ...(body.provider !== undefined ? { provider: body.provider } : {}),
          prepaidWalletVerified: body.prepaidWalletVerified,
        });
        sendJson(ctx.res, envelope.status === "completed" ? 200 : 422, { envelope });
      },
    },
    {
      method: "POST",
      path: "/v1/protocol/handoff",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(ProtocolHandoffBodySchema, await readJsonBody(ctx.req));
        const envelope = await services.protocol.dispatchOrchestratedHandoff({
          ...(body.correlationId !== undefined ? { correlationId: body.correlationId } : {}),
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          fromAgent: body.fromAgent,
          toAgent: body.toAgent,
          objective: body.objective,
          idempotencyKey: body.idempotencyKey,
          visitedAgentChain: body.visitedAgentChain,
          maxHops: body.maxHops,
          estimatedCostCents: body.estimatedCostCents,
          payload: body.payload,
        });
        sendJson(ctx.res, envelope.status === "completed" ? 200 : 422, { envelope });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/procedures/import",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(ImportProcedureBodySchema, await readJsonBody(ctx.req));
        const procedure = await services.skillFactory.importProcedure({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          title: body.title,
          department: body.department,
          sourceType: body.sourceType,
          rawContent: body.rawContent,
          requiredInputs: body.requiredInputs,
          expectedOutputs: body.expectedOutputs,
          ...(body.restrictions !== undefined ? { restrictions: body.restrictions } : {}),
        });
        sendJson(ctx.res, 201, { procedure });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/packages",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(RegisterSkillPackageBodySchema, await readJsonBody(ctx.req));
        const skill = await services.skillFactory.registerSkillPackage({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          skillId: body.skillId,
          version: body.version,
          department: body.department,
          ...(body.slashCommand !== undefined ? { slashCommand: body.slashCommand } : {}),
          skillMarkdown: body.skillMarkdown,
          manifest: body.manifest,
          workflowGraph: body.workflowGraph,
          riskLevel: body.riskLevel,
          ...(body.rollbackVersion !== undefined ? { rollbackVersion: body.rollbackVersion } : {}),
          provenance: body.provenance,
        });
        sendJson(ctx.res, 201, { skill });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/packages/evaluate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(EvaluateSkillBodySchema, await readJsonBody(ctx.req));
        const evaluation = await services.skillFactory.evaluateAndCertifySkill({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { evaluation });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/packages/activate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(ActivateSkillBodySchema, await readJsonBody(ctx.req));
        const skill = await services.skillFactory.activateSkill({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { skill });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/packages/invoke",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(InvokeSkillBodySchema, await readJsonBody(ctx.req));
        const envelope = await services.skillFactory.invokeCertifiedSkill({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, envelope.status === "completed" ? 200 : 422, { envelope });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/opportunities/discover",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(DiscoverAutomationBodySchema, await readJsonBody(ctx.req));
        const opportunity = await services.skillFactory.discoverAutomationOpportunity({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { opportunity });
      },
    },
    {
      method: "GET",
      path: "/v1/skill-factory/dashboard",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const dashboard = await services.skillFactory.getDashboard(workspaceId, principal.userId);
        sendJson(ctx.res, 200, { dashboard });
      },
    },
    {
      method: "GET",
      path: "/v1/skill-factory/templates",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const templates = services.skillFactory.constructor
          ? (await import("../modules/skills/skill-factory.js")).SkillFactoryEngine.listAutomationTemplates()
          : [];
        sendJson(ctx.res, 200, { templates });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/packages/improve",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              skillId: z.string().min(1),
              baseVersion: z.string().min(1),
              newVersion: z.string().min(1),
              ownerCorrection: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const draft = await services.skillFactory.proposeSkillImprovement({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { draft });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/packages/rollback",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              skillId: z.string().min(1),
              targetVersion: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const rollback = await services.skillFactory.rollbackSkill({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { rollback });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/packages/discover",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              query: z.string().min(1),
              includeInstructions: z.boolean().default(false),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const matches = await services.skillFactory.discoverMatchingSkills({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { matches });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/packages/compose",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              idempotencyKey: z.string().min(1),
              steps: z
                .array(
                  z.object({
                    skillId: CertifiedSkillIdSchema,
                    input: z.record(z.string(), z.unknown()).default({}),
                  }),
                )
                .min(1),
              callStack: z.array(z.string().min(1)).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const composition = await services.skillFactory.invokeComposedSkill({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          idempotencyKey: body.idempotencyKey,
          steps: body.steps,
          ...(body.callStack !== undefined ? { callStack: body.callStack } : {}),
        });
        sendJson(ctx.res, composition.allCompleted ? 200 : 422, { composition });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/emergency/pause",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              scope: z.enum(["skill", "department", "workspace"]),
              skillId: z.string().min(1).optional(),
              department: z.string().min(1).optional(),
              reason: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const paused = await services.skillFactory.emergencyPause({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          scope: body.scope,
          ...(body.skillId !== undefined ? { skillId: body.skillId } : {}),
          ...(body.department !== undefined ? { department: body.department } : {}),
          reason: body.reason,
        });
        sendJson(ctx.res, 200, { paused });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/auto-build",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              ownerRequest: z.string().min(1),
              department: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const built = await services.skillFactory.autoBuildSkillFromRequest({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, built.reusedExistingSkillId ? 200 : 201, { built });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/events/dispatch",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              eventId: z.string().min(1),
              eventType: z.enum([
                "meeting.transcript.available",
                "commercial.payment.verified",
                "media.render.completed",
                "youtube.analytics.updated",
              ]),
              payload: z.record(z.string(), z.unknown()).default({}),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const dispatched = await services.skillFactory.dispatchEventTrigger({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, dispatched.envelope.status === "completed" ? 200 : 422, { dispatched });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/schedules",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              skillId: CertifiedSkillIdSchema,
              cronExpression: z.string().min(1),
              timezone: z.string().min(1).optional(),
              missedRunPolicy: z.enum(["skip", "run_once"]).optional(),
              maxExecutions: z.number().int().min(1).max(10000).optional(),
              input: z.record(z.string(), z.unknown()).optional(),
              nextRunAt: z.string().datetime(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const schedule = await services.skillFactory.registerSchedule({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          skillId: body.skillId,
          cronExpression: body.cronExpression,
          ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
          ...(body.missedRunPolicy !== undefined ? { missedRunPolicy: body.missedRunPolicy } : {}),
          ...(body.maxExecutions !== undefined ? { maxExecutions: body.maxExecutions } : {}),
          ...(body.input !== undefined ? { input: body.input } : {}),
          nextRunAt: new Date(body.nextRunAt),
        });
        sendJson(ctx.res, 201, { schedule });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/schedules/run-due",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z.object({ workspaceId: z.string().min(1) }).strict(),
          await readJsonBody(ctx.req),
        );
        const run = await services.skillFactory.runDueSchedules({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { run });
      },
    },
    {
      method: "GET",
      path: "/v1/workflows/catalog",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const { NATIVE_WORKFLOW_CATALOG } = await import(
          "../modules/workflows/native-workflow-catalog.js"
        );
        sendJson(ctx.res, 200, {
          runtimePlatform: "render_native",
          n8nDependencyRemoved: true,
          totalWorkflows: NATIVE_WORKFLOW_CATALOG.length,
          workflows: NATIVE_WORKFLOW_CATALOG,
        });
      },
    },
    {
      method: "GET",
      path: "/v1/render/readiness",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const integrations = [
          services.integrations.ghl.getHealth(),
          services.integrations.stripe.getHealth(),
          services.integrations.elevenlabs.getHealth(),
          services.integrations.apify.getHealth(),
          services.integrations.render.getHealth(),
        ];
        sendJson(ctx.res, 200, {
          platform: "render",
          blueprintFile: "render.yaml",
          n8nRuntimeDependency: false,
          services: [
            { name: "trinity-api", type: "web", status: "CONTRACT_TESTED" },
            { name: "trinity-web", type: "web", status: "CONTRACT_TESTED" },
            { name: "trinity-nexus-worker", type: "worker", status: "CONTRACT_TESTED" },
            { name: "trinity-scheduler-dispatcher", type: "cron", status: "CONTRACT_TESTED" },
          ],
          integrations: integrations.map((i) => ({
            id: i.id,
            status: i.configured ? "CONFIGURED" : "NOT_CONFIGURED",
            detail: i.detail,
          })),
        });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/prospects",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              businessName: z.string().min(1),
              domain: z.string().min(3),
              country: z.string().min(2).max(4).optional(),
              marketCategory: z.string().min(1),
              contactChannel: z.string().min(1).optional(),
              sourceProvenance: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const prospect = await services.acquisition.upsertProspectBusiness({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          businessName: body.businessName,
          domain: body.domain,
          ...(body.country !== undefined ? { country: body.country } : {}),
          marketCategory: body.marketCategory,
          ...(body.contactChannel !== undefined ? { contactChannel: body.contactChannel } : {}),
          sourceProvenance: body.sourceProvenance,
        });
        sendJson(ctx.res, prospect.deduplicated ? 200 : 201, { prospect });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/prospects/score",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              prospectId: z.string().min(1),
              scores: z.object({
                verifiedNeed: z.number().min(0).max(100),
                serviceFit: z.number().min(0).max(100),
                buyingSignals: z.number().min(0).max(100),
                expectedMargin: z.number().min(0).max(100),
                deliverability: z.number().min(0).max(100),
                repeatPotential: z.number().min(0).max(100),
                productionFeasibility: z.number().min(0).max(100),
                hardDisqualifier: z.string().min(1).optional(),
              }),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const qualification = await services.acquisition.scoreAndQualifyProspect({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          prospectId: body.prospectId,
          scores: {
            verifiedNeed: body.scores.verifiedNeed,
            serviceFit: body.scores.serviceFit,
            buyingSignals: body.scores.buyingSignals,
            expectedMargin: body.scores.expectedMargin,
            deliverability: body.scores.deliverability,
            repeatPotential: body.scores.repeatPotential,
            productionFeasibility: body.scores.productionFeasibility,
            ...(body.scores.hardDisqualifier !== undefined
              ? { hardDisqualifier: body.scores.hardDisqualifier }
              : {}),
          },
        });
        sendJson(ctx.res, 200, { qualification });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/previews",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              prospectId: z.string().min(1),
              previewType: z.enum(["product_hero", "visual_campaign", "storyboard", "brand_diagnosis"]),
              estimatedCostCents: z.number().int().min(0),
              estimatedSaleContributionCents: z.number().int().min(0),
              conservativeSaleProbability: z.number().min(0).max(1),
              conceptSummary: z.string().min(1),
              approvalId: z.string().min(1).optional(),
              rubric: z.object({
                brandFidelity: z.number().min(0).max(100),
                productFidelity: z.number().min(0).max(100),
                visualCraftsmanship: z.number().min(0).max(100),
                commercialRelevance: z.number().min(0).max(100),
                originality: z.number().min(0).max(100),
                technicalIntegrity: z.number().min(0).max(100),
                accessibility: z.number().min(0).max(100),
                hardFailureReason: z.string().min(1).optional(),
              }),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await requireApprovalOrOwnerDirect({
          workspaceId: body.workspaceId, actorUserId: principal.userId,
          ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
          actionType: "acquisition.preview.create", targetId: body.prospectId,
          payload: { previewType: body.previewType, estimatedCostCents: body.estimatedCostCents },
          maxCostCents: Math.min(body.estimatedCostCents, 500),
        });
        const preview = await services.acquisition.generateCreativePreview({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          prospectId: body.prospectId,
          previewType: body.previewType,
          estimatedCostCents: body.estimatedCostCents,
          estimatedSaleContributionCents: body.estimatedSaleContributionCents,
          conservativeSaleProbability: body.conservativeSaleProbability,
          conceptSummary: body.conceptSummary,
          rubric: {
            brandFidelity: body.rubric.brandFidelity,
            productFidelity: body.rubric.productFidelity,
            visualCraftsmanship: body.rubric.visualCraftsmanship,
            commercialRelevance: body.rubric.commercialRelevance,
            originality: body.rubric.originality,
            technicalIntegrity: body.rubric.technicalIntegrity,
            accessibility: body.rubric.accessibility,
            ...(body.rubric.hardFailureReason !== undefined
              ? { hardFailureReason: body.rubric.hardFailureReason }
              : {}),
          },
        });
        sendJson(ctx.res, preview.sentinelCertified ? 201 : 422, { preview });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/responses/classify",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              prospectId: z.string().min(1),
              messageText: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const result = await services.acquisition.classifyProspectResponse({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { result });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/subscriptions",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              customerName: z.string().min(1),
              offerCode: z.string().min(1),
              monthlyPriceCents: z.number().int().positive(),
              contractedDeliverablesPerPeriod: z.number().int().positive(),
              directCostCents: z.number().int().min(0),
              approvalId: z.string().min(1).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await requireApprovalOrOwnerDirect({
          workspaceId: body.workspaceId, actorUserId: principal.userId,
          ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
          actionType: "acquisition.subscription.activate", targetId: body.offerCode,
          payload: { customerName: body.customerName, monthlyPriceCents: body.monthlyPriceCents },
        });
        const { approvalId: _subApprovalId, ...subscriptionBody } = body;
        const subscription = await services.acquisition.activateSubscription({
          ...subscriptionBody,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { subscription });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/referrals",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              referringCustomer: z.string().min(1),
              referredBusiness: z.string().min(1),
              communicationEligible: z.boolean(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const referral = await services.acquisition.recordReferral({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { referral });
      },
    },
    {
      method: "GET",
      path: "/v1/acquisition/unit-economics",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const unitEconomics = await services.acquisition.computeUnitEconomics(
          workspaceId,
          principal.userId,
        );
        sendJson(ctx.res, 200, { unitEconomics });
      },
    },
    {
      method: "GET",
      path: "/v1/acquisition/dashboard",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const dashboard = await services.acquisition.getAcquisitionDashboard(
          workspaceId,
          principal.userId,
        );
        sendJson(ctx.res, 200, { dashboard });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/offers/recommend",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              needType: z.enum([
                "single_video",
                "product_launch",
                "recurring_content",
                "ai_automation",
                "brand_relaunch",
              ]),
              basePriceCents: z.number().int().positive(),
              requestedDiscountCents: z.number().int().min(0).default(0),
              directAiCostCents: z.number().int().min(0).default(0),
              allocatedLaborCents: z.number().int().min(0).default(0),
              paymentFeeBps: z.number().int().min(0).max(2000).optional(),
              minimumMarginBps: z.number().int().min(0).max(9500).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const recommendation = await services.acquisition.recommendOfferAndPrice({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          needType: body.needType,
          basePriceCents: body.basePriceCents,
          requestedDiscountCents: body.requestedDiscountCents,
          directAiCostCents: body.directAiCostCents,
          allocatedLaborCents: body.allocatedLaborCents,
          ...(body.paymentFeeBps !== undefined ? { paymentFeeBps: body.paymentFeeBps } : {}),
          ...(body.minimumMarginBps !== undefined ? { minimumMarginBps: body.minimumMarginBps } : {}),
        });
        sendJson(ctx.res, 200, { recommendation });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/revisions/evaluate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1).optional(),
              orderId: z.string().min(1).optional(),
              contractedRevisionsIncluded: z.number().int().min(0),
              revisionsAlreadyUsed: z.number().int().min(0),
              affectedSceneIds: z.array(z.string().min(1)).min(1),
              estimatedSceneCostCents: z.number().int().min(0),
              quoteRatePerExtraSceneCents: z.number().int().min(0).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const revision = body.workspaceId
          ? await services.acquisition.recordRevisionEvaluation({
              workspaceId: body.workspaceId,
              actorUserId: principal.userId,
              ...(body.orderId !== undefined ? { orderId: body.orderId } : {}),
              contractedRevisionsIncluded: body.contractedRevisionsIncluded,
              revisionsAlreadyUsed: body.revisionsAlreadyUsed,
              affectedSceneIds: body.affectedSceneIds,
              estimatedSceneCostCents: body.estimatedSceneCostCents,
              ...(body.quoteRatePerExtraSceneCents !== undefined
                ? { quoteRatePerExtraSceneCents: body.quoteRatePerExtraSceneCents }
                : {}),
            })
          : services.acquisition.evaluateRevisionRequest({
              contractedRevisionsIncluded: body.contractedRevisionsIncluded,
              revisionsAlreadyUsed: body.revisionsAlreadyUsed,
              affectedSceneIds: body.affectedSceneIds,
              estimatedSceneCostCents: body.estimatedSceneCostCents,
              ...(body.quoteRatePerExtraSceneCents !== undefined
                ? { quoteRatePerExtraSceneCents: body.quoteRatePerExtraSceneCents }
                : {}),
            });
        sendJson(ctx.res, 200, { revision });
      },
    },
    {
      method: "GET",
      path: "/v1/acquisition/markets",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        sendJson(ctx.res, 200, { markets: services.acquisition.listMarketProfiles() });
      },
    },
    {
      method: "GET",
      path: "/v1/acquisition/prospects",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = ctx.url.searchParams.get("workspaceId")?.trim();
        if (!workspaceId) {
          throw new ValidationError("workspaceId query parameter is required");
        }
        const tier = ctx.url.searchParams.get("tier") as "A" | "B" | "C" | "DISQUALIFIED" | null;
        const stage = ctx.url.searchParams.get("stage");
        const includeSuppressed = ctx.url.searchParams.get("includeSuppressed") !== "false";
        const prospects = await services.acquisition.listProspects(workspaceId, principal.userId, {
          ...(tier ? { tier } : {}),
          ...(stage ? { stage } : {}),
          includeSuppressed,
        });
        sendJson(ctx.res, 200, { prospects });
      },
    },
    {
      method: "GET",
      path: "/v1/acquisition/prospects/detail",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = ctx.url.searchParams.get("workspaceId")?.trim();
        const prospectId = ctx.url.searchParams.get("prospectId")?.trim();
        if (!workspaceId || !prospectId) {
          throw new ValidationError("workspaceId and prospectId query parameters are required");
        }
        const detail = await services.acquisition.getProspectDetail(
          workspaceId,
          principal.userId,
          prospectId,
        );
        sendJson(ctx.res, 200, { detail });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/prospects/stage",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              prospectId: z.string().min(1),
              targetStage: z.enum([
                "Discovered",
                "Qualified",
                "Preview Approved",
                "Contact Authorized",
                "Contacted",
                "Responded",
                "Interested",
                "Discovery Scheduled",
                "Proposal Prepared",
                "Proposal Sent",
                "Negotiation",
                "Payment Pending",
                "Paid",
                "Production",
                "Quality Review",
                "Delivered",
                "Repeat Opportunity",
                "Recurring Customer",
                "Closed Lost",
                "Suppressed",
              ]),
              evidenceNote: z.string().min(3),
              verifiedPaymentId: z.string().min(1).optional(),
              proposalId: z.string().min(1).optional(),
              approvalId: z.string().min(1).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        if (["Contacted", "Proposal Sent", "Paid", "Delivered", "Recurring Customer"]
          .includes(body.targetStage)) {
          await requireApprovalOrOwnerDirect({
            workspaceId: body.workspaceId, actorUserId: principal.userId,
            ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
            actionType: "acquisition.stage.transition", targetId: body.prospectId,
            payload: { targetStage: body.targetStage },
          });
        }
        const transition = await services.acquisition.transitionProspectStage({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          prospectId: body.prospectId,
          targetStage: body.targetStage,
          evidenceNote: body.evidenceNote,
          ...(body.verifiedPaymentId !== undefined ? { verifiedPaymentId: body.verifiedPaymentId } : {}),
          ...(body.proposalId !== undefined ? { proposalId: body.proposalId } : {}),
        });
        sendJson(ctx.res, 200, { transition });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/prospects/brand-pack",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              prospectId: z.string().min(1),
              verifiedProducts: z.array(z.string().min(1)).min(1),
              observedBrandColors: z.array(z.string().min(1)),
              verifiedFacts: z.array(z.string().min(1)).min(1),
              hypotheses: z.array(z.string().min(1)),
              assetAuthorizationStatus: z.enum(["authorized", "unverified", "prohibited"]),
              sourceReferences: z.array(z.string().min(1)).min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const brandPack = await services.acquisition.generateBrandIntelligencePack({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { brandPack });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/business-case",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              estimatedSellingPriceCents: z.number().int().min(1),
              estimatedProductionCostCents: z.number().int().min(0),
              estimatedRevisionCostCents: z.number().int().min(0),
              paymentFeeBps: z.number().int().min(0).max(2000).optional(),
              researchCostCents: z.number().int().min(0),
              previewCostCents: z.number().int().min(0),
              communicationCostCents: z.number().int().min(0),
              historicalSalesCount: z.number().int().min(0),
              historicalWinRate: z.number().min(0).max(1).optional(),
              maxExploratoryBudgetCents: z.number().int().min(0).optional(),
              approvedLearningBudget: z.boolean().optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const businessCase = services.acquisition.evaluateAcquisitionBusinessCase({
          estimatedSellingPriceCents: body.estimatedSellingPriceCents,
          estimatedProductionCostCents: body.estimatedProductionCostCents,
          estimatedRevisionCostCents: body.estimatedRevisionCostCents,
          researchCostCents: body.researchCostCents,
          previewCostCents: body.previewCostCents,
          communicationCostCents: body.communicationCostCents,
          historicalSalesCount: body.historicalSalesCount,
          ...(body.paymentFeeBps !== undefined ? { paymentFeeBps: body.paymentFeeBps } : {}),
          ...(body.historicalWinRate !== undefined ? { historicalWinRate: body.historicalWinRate } : {}),
          ...(body.maxExploratoryBudgetCents !== undefined
            ? { maxExploratoryBudgetCents: body.maxExploratoryBudgetCents }
            : {}),
          ...(body.approvedLearningBudget !== undefined
            ? { approvedLearningBudget: body.approvedLearningBudget }
            : {}),
        });
        sendJson(ctx.res, 200, { businessCase });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/communication/eligibility",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              prospectId: z.string().min(1),
              proposedChannel: z.string().min(1),
              priorOutboundCount: z.number().int().min(0),
              hasAuthorizedBasis: z.boolean(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const eligibility = await services.acquisition.evaluateCommunicationEligibility({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { eligibility });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/discovery/briefing",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z.object({ workspaceId: z.string().min(1), prospectId: z.string().min(1) }).strict(),
          await readJsonBody(ctx.req),
        );
        const briefing = await services.acquisition.prepareDiscoveryCallBriefing({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          prospectId: body.prospectId,
        });
        sendJson(ctx.res, 200, { briefing });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/discovery/analyze",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              prospectId: z.string().min(1),
              recordingConsentVerified: z.boolean(),
              transcriptText: z.string().min(1),
              requestedDeliverables: z.array(z.string().min(1)).min(1),
              targetTimelineDays: z.number().int().min(1),
              needType: z.enum([
                "single_video",
                "product_launch",
                "recurring_content",
                "ai_automation",
                "brand_relaunch",
              ]),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const analysis = await services.acquisition.analyzeDiscoveryTranscript({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { analysis });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/delivery/manifest",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              orderId: z.string().min(1),
              contractedDeliverables: z.array(z.string().min(1)).min(1),
              artifacts: z
                .array(
                  z
                    .object({
                      name: z.string().min(1),
                      mimeType: z.string().min(1),
                      content: z.string().min(1),
                      privatePath: z.string().min(1),
                    })
                    .strict(),
                )
                .min(1),
              approvalId: z.string().min(1).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await requireApprovalOrOwnerDirect({
          workspaceId: body.workspaceId, actorUserId: principal.userId,
          ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
          actionType: "acquisition.delivery.manifest", targetId: body.orderId,
          payload: { contractedDeliverables: body.contractedDeliverables },
        });
        const { approvalId: _deliveryApprovalId, ...manifestBody } = body;
        const manifest = await services.acquisition.generateDeliveryManifest({
          ...manifestBody,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { manifest });
      },
    },
    {
      method: "GET",
      path: "/v1/acquisition/pilot/report",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = ctx.url.searchParams.get("workspaceId")?.trim();
        if (!workspaceId) {
          throw new ValidationError("workspaceId query parameter is required");
        }
        const report = await services.acquisition.getSevenDayPilotReport(
          workspaceId,
          principal.userId,
        );
        sendJson(ctx.res, 200, { report });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/feedback",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              orderId: z.string().min(1),
              satisfactionScore: z.number().int().min(1).max(5),
              feedbackText: z.string().min(1),
              repeatOrderInterest: z.boolean(),
              testimonialAuthorized: z.boolean(),
              portfolioAuthorized: z.boolean(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const feedback = await services.acquisition.recordCustomerFeedback({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { feedback });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/portfolio",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              title: z.string().min(1),
              ownershipType: z.enum(["speculative_demo", "authorized_client_work"]),
              deliverableType: z.string().min(1),
              customerAuthorizationVerified: z.boolean(),
              publishingRestrictions: z.string().min(1).optional(),
              verifiedEvidenceSummary: z.string().optional(),
              approvalId: z.string().min(1).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        if (body.ownershipType === "authorized_client_work") {
          await requireApprovalOrOwnerDirect({
            workspaceId: body.workspaceId, actorUserId: principal.userId,
            ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
            actionType: "acquisition.portfolio.register", targetId: body.title,
            payload: { ownershipType: body.ownershipType, deliverableType: body.deliverableType },
          });
        }
        const item = await services.acquisition.registerPortfolioItem({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          title: body.title,
          ownershipType: body.ownershipType,
          deliverableType: body.deliverableType,
          customerAuthorizationVerified: body.customerAuthorizationVerified,
          ...(body.publishingRestrictions !== undefined
            ? { publishingRestrictions: body.publishingRestrictions }
            : {}),
          ...(body.verifiedEvidenceSummary !== undefined
            ? { verifiedEvidenceSummary: body.verifiedEvidenceSummary }
            : {}),
        });
        sendJson(ctx.res, 201, { item });
      },
    },
    {
      method: "GET",
      path: "/v1/acquisition/portfolio",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = ctx.url.searchParams.get("workspaceId")?.trim();
        if (!workspaceId) {
          throw new ValidationError("workspaceId query parameter is required");
        }
        const items = await services.acquisition.listPortfolioItems(workspaceId, principal.userId);
        sendJson(ctx.res, 200, { items });
      },
    },
    {
      method: "GET",
      path: "/v1/acquisition/roles",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        sendJson(ctx.res, 200, {
          roles: COMMERCIAL_DEPARTMENT_MANIFESTS,
          count: COMMERCIAL_DEPARTMENT_MANIFESTS.length,
        });
      },
    },
    {
      method: "GET",
      path: "/v1/acquisition/apify/actors",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        sendJson(ctx.res, 200, { actors: APPROVED_APIFY_ACTORS });
      },
    },
    {
      method: "POST",
      path: "/v1/acquisition/stop-rules/evaluate",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              remainingDailyBudgetCents: z.number().int(),
              projectedCostCents: z.number().int().min(0),
              actualMarginBps: z.number().int(),
              minimumMarginFloorBps: z.number().int().min(0),
              externalStatusUncertain: z.boolean(),
              paymentConditionsSatisfied: z.boolean(),
              revisionsCount: z.number().int().min(0),
              maxEconomicalRevisions: z.number().int().min(0),
              consecutiveProviderFailures: z.number().int().min(0),
              permissionsRevoked: z.boolean(),
              channelComplaintRateBps: z.number().int().min(0),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const evaluation = services.acquisition.evaluateFinancialStopRules(body);
        sendJson(ctx.res, 200, { evaluation });
      },
    },
    {
      method: "GET",
      path: "/v1/events/stream",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        await services.workspaces.assertWorkspaceAccess(workspaceId, principal.userId, "viewer");
        const once = ctx.url.searchParams.get("once") === "true";
        const events = await services.outbox.listRecentEvents(workspaceId, 25);

        ctx.res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });

        for (const evt of events) {
          ctx.res.write(
            `id: ${evt.eventId}\nevent: ${evt.eventType}\ndata: ${evt.payloadJson}\n\n`,
          );
        }
        ctx.res.write(
          `event: heartbeat\ndata: ${JSON.stringify({ workspaceId, streamedCount: events.length, timestamp: new Date().toISOString() })}\n\n`,
        );

        if (once) {
          ctx.res.end();
          return;
        }

        const timer = setInterval(() => {
          if (ctx.res.writableEnded) {
            clearInterval(timer);
            return;
          }
          ctx.res.write(
            `event: heartbeat\ndata: ${JSON.stringify({ workspaceId, timestamp: new Date().toISOString() })}\n\n`,
          );
        }, 15_000);

        ctx.req.once("close", () => {
          clearInterval(timer);
        });
      },
    },
    {
      method: "POST",
      path: "/v1/memory/explain",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              query: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const explanation = await services.memory.explainKnowledge({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          query: body.query,
        });
        sendJson(ctx.res, 200, { explanation });
      },
    },
    {
      method: "GET",
      path: "/v1/memory/conflicts",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const conflicts = await services.memory.detectKnowledgeConflicts({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { conflicts });
      },
    },
    {
      method: "GET",
      path: "/v1/ghl/capabilities",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        sendJson(ctx.res, 200, { capabilities: services.ghlSync.getCapabilityMatrix() });
      },
    },
    {
      method: "POST",
      path: "/v1/ghl/sync",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              locationId: z.string().min(1),
              entityType: z.enum(["contact", "opportunity", "social_post", "product", "order"]),
              internalEntityId: z.string().min(1),
              externalEntityId: z.string().min(1),
              sourceOfTruth: z.enum(["ghl", "triapp", "payment_processor"]),
              verifiedReadAfterWrite: z.boolean(),
              incomingVersion: z.number().int().positive().optional(),
              approvalId: z.string().min(1).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        await requireApprovalOrOwnerDirect({
          workspaceId: body.workspaceId, actorUserId: principal.userId,
          ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
          actionType: "ghl.sync.register", targetId: body.internalEntityId,
          payload: { entityType: body.entityType, externalEntityId: body.externalEntityId,
            verifiedReadAfterWrite: body.verifiedReadAfterWrite },
        });
        const record = await services.ghlSync.recordSyncMapping({
          workspaceId: body.workspaceId,
          locationId: body.locationId,
          entityType: body.entityType,
          internalEntityId: body.internalEntityId,
          externalEntityId: body.externalEntityId,
          sourceOfTruth: body.sourceOfTruth,
          verifiedReadAfterWrite: body.verifiedReadAfterWrite,
          ...(body.incomingVersion !== undefined ? { incomingVersion: body.incomingVersion } : {}),
        });
        sendJson(ctx.res, 200, { record });
      },
    },
    {
      method: "POST",
      path: "/v1/ghl/workflows/analyze",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              workflows: z
                .array(
                  z
                    .object({
                      id: z.string().min(1),
                      name: z.string().min(1),
                      source: z.enum(["ghl", "trinity_native"]),
                      triggerEvent: z.string().min(1),
                      outboundChannels: z.array(z.string()),
                      nextWorkflowIds: z.array(z.string()),
                    })
                    .strict(),
                )
                .min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "viewer");
        const analysis = services.ghlSync.analyzeWorkflowGraph(body.workflows);
        sendJson(ctx.res, 200, { analysis });
      },
    },
    {
      method: "POST",
      path: "/v1/youtube/plans",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              channelHandle: z.string().min(1),
              format: z.enum(["educational_faceless", "original_ranking_editorial", "product_showcase"]),
              topic: z.string().min(1),
              licenseType: z.enum(["original_trinity", "licensed_stock", "public_domain", "unauthorized_viral_clip"]),
              rightsEvidence: z
                .object({
                  evidenceSha256: z.string().regex(/^[a-f0-9]{64}$/i),
                  provenanceSource: z.string().min(5),
                  verifiedBy: z.string().min(3),
                })
                .strict()
                .optional(),
              rankingTopics: z.array(z.string().min(1)).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const plan = await services.youtube.createOriginalProductionPlan({
          workspaceId: body.workspaceId,
          channelHandle: body.channelHandle,
          format: body.format,
          topic: body.topic,
          licenseType: body.licenseType,
          ...(body.rightsEvidence !== undefined ? { rightsEvidence: body.rightsEvidence } : {}),
          ...(body.rankingTopics !== undefined ? { rankingTopics: body.rankingTopics } : {}),
        });
        sendJson(ctx.res, 201, { plan });
      },
    },
    {
      method: "GET",
      path: "/v1/youtube/plans",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        await services.workspaces.assertWorkspaceAccess(workspaceId, principal.userId, "viewer");
        sendJson(ctx.res, 200, { plans: await services.youtube.listWorkspacePlans(workspaceId) });
      },
    },
    {
      method: "GET",
      path: "/v1/schedules/catalog",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        sendJson(ctx.res, 200, {
          timezone: "America/Bogota",
          totalSchedules: CANONICAL_AUTONOMOUS_SCHEDULES.length,
          schedules: CANONICAL_AUTONOMOUS_SCHEDULES,
        });
      },
    },
    {
      method: "GET",
      path: "/v1/intelligence/source-of-truth",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        sendJson(ctx.res, 200, { registry: SOURCE_OF_TRUTH_REGISTRY });
      },
    },
    {
      method: "POST",
      path: "/v1/intelligence/context/compile",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              agentRole: z.string().min(1),
              missionObjective: z.string().min(1),
              allowConfidential: z.boolean().default(false),
              remainingBudgetCents: z.number().int().nonnegative(),
              tokenBudget: z.number().int().positive(),
              asOf: z.string().optional(),
              candidateFacts: z.array(
                z.object({
                  id: z.string().min(1),
                  workspaceId: z.string().min(1),
                  topic: z.string().min(1),
                  content: z.string().min(1),
                  trustTier: z.enum([
                    "constitutional_policy",
                    "authoritative_provider_record",
                    "approved_internal_record",
                    "official_documentation",
                    "verified_primary_research",
                    "reputable_secondary_source",
                    "unverified_public_statement",
                    "ai_generated_hypothesis",
                  ]),
                  effectiveFrom: z.string().min(1),
                  effectiveUntil: z.string().nullable().optional(),
                  supersededAt: z.string().nullable().optional(),
                  verifiedAt: z.string().min(1),
                  sensitivity: z.enum(["public", "internal", "confidential", "owner_private"]),
                }),
              ),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "member");
        const compiled = services.contextCompiler.compileAgentContext({
          workspaceId: body.workspaceId,
          agentRole: body.agentRole,
          missionObjective: body.missionObjective,
          allowConfidential: body.allowConfidential,
          remainingBudgetCents: body.remainingBudgetCents,
          tokenBudget: body.tokenBudget,
          candidateFacts: body.candidateFacts.map((f) => ({
            ...f,
            ...(f.effectiveUntil !== undefined ? { effectiveUntil: f.effectiveUntil } : {}),
            ...(f.supersededAt !== undefined ? { supersededAt: f.supersededAt } : {}),
          })),
          ...(body.asOf !== undefined ? { asOf: new Date(body.asOf) } : {}),
        });
        sendJson(ctx.res, 200, { compiled });
      },
    },
    {
      method: "POST",
      path: "/v1/intelligence/goals",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              businessObjective: z.string().min(1),
              targetOutcome: z.string().min(1),
              currentBaseline: z.string().min(1),
              successMetric: z.string().min(1),
              priority: z.enum(["low", "medium", "high", "critical"]),
              autonomyLevel: z.enum([
                "L0_OBSERVE",
                "L1_PREPARE",
                "L2_EXECUTE_INTERNAL",
                "L3_DELEGATED_EXTERNAL",
                "L4_CONTINUOUS_MANAGED",
              ]),
              dependencies: z.array(z.string()).default([]),
              nextAction: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
        const goal = await services.goalAutonomy.createGoal(body);
        sendJson(ctx.res, 201, { goal });
      },
    },
    {
      method: "GET",
      path: "/v1/intelligence/goals",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        await services.workspaces.assertWorkspaceAccess(workspaceId, principal.userId, "viewer");
        sendJson(ctx.res, 200, { goals: await services.goalAutonomy.listWorkspaceGoals(workspaceId) });
      },
    },
    {
      method: "POST",
      path: "/v1/intelligence/autonomy/authorize",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              workspaceAutonomyLevel: z.enum([
                "L0_OBSERVE",
                "L1_PREPARE",
                "L2_EXECUTE_INTERNAL",
                "L3_DELEGATED_EXTERNAL",
                "L4_CONTINUOUS_MANAGED",
              ]),
              actionCategory: z.enum([
                "autonomous_internal",
                "delegated_external",
                "approval_required",
                "prohibited",
              ]),
              hasValidStandingDelegation: z.boolean().default(false),
              hasExplicitOwnerApproval: z.boolean().default(false),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const decision = services.goalAutonomy.authorizeAction(body);
        sendJson(ctx.res, 200, { decision });
      },
    },
    {
      method: "POST",
      path: "/v1/intelligence/simulation/digital-twin",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              offerName: z.string().min(1),
              observedPriceCents: z.number().int().positive(),
              observedFulfillmentCostCents: z.number().int().nonnegative(),
              observedPaymentFeeBps: z.number().int().nonnegative(),
              monthlyFixedOverheadCents: z.number().int().nonnegative(),
              assumedConversionRate: z.number().positive().max(1),
              assumedTrafficPerMonth: z.number().int().positive(),
              targetMonthlyNetProfitCents: z.number().int().nonnegative(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "member");
        const report = runBusinessDigitalTwinSimulation(body);
        sendJson(ctx.res, 200, { report });
      },
    },
    {
      method: "POST",
      path: "/v1/intelligence/transitions/validate",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              from: z.enum([
                "CREATED",
                "VALIDATED",
                "QUEUED",
                "RUNNING",
                "WAITING_PROVIDER",
                "WAITING_APPROVAL",
                "WAITING_EVENT",
                "RETRY_SCHEDULED",
                "RECONCILING",
                "COMPLETED",
                "FAILED",
                "BLOCKED",
                "CANCELLED",
              ]),
              to: z.enum([
                "CREATED",
                "VALIDATED",
                "QUEUED",
                "RUNNING",
                "WAITING_PROVIDER",
                "WAITING_APPROVAL",
                "WAITING_EVENT",
                "RETRY_SCHEDULED",
                "RECONCILING",
                "COMPLETED",
                "FAILED",
                "BLOCKED",
                "CANCELLED",
              ]),
              hasVerificationEvidence: z.boolean().default(false),
              commercialGuard: z
                .object({
                  rule: z.enum([
                    "unpaid_to_fulfilled",
                    "draft_to_published",
                    "disqualified_to_contacted",
                    "revoked_to_active",
                  ]),
                  authorized: z.boolean(),
                })
                .optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const transition = assertLegalDurableTransition({
          from: body.from,
          to: body.to,
          hasVerificationEvidence: body.hasVerificationEvidence,
        });
        if (body.commercialGuard) {
          assertCommercialInvariantTransition(body.commercialGuard);
        }
        sendJson(ctx.res, 200, { transition });
      },
    },
    {
      method: "PATCH",
      path: "/v1/intelligence/goals/progress",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              goalId: z.string().min(1),
              progressPct: z.number().int().min(0).max(100),
              status: z.enum(["active", "completed", "blocked", "paused"]),
              newEvidence: z.string().min(1).optional(),
              nextAction: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "member");
        const goal = await services.goalAutonomy.updateGoalProgress({
          workspaceId: body.workspaceId,
          goalId: body.goalId,
          progressPct: body.progressPct,
          status: body.status,
          nextAction: body.nextAction,
          ...(body.newEvidence !== undefined ? { newEvidence: body.newEvidence } : {}),
        });
        sendJson(ctx.res, 200, { goal });
      },
    },
    {
      method: "POST",
      path: "/v1/intelligence/knowledge/freshness",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              volatility: z.enum(["very_dynamic", "periodically_changing", "relatively_stable"]),
              lastVerifiedAtIso: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const freshness = services.contextCompiler.evaluateKnowledgeFreshness(body);
        sendJson(ctx.res, 200, { freshness });
      },
    },
    {
      method: "POST",
      path: "/v1/intelligence/missions/prioritize",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              candidates: z
                .array(
                  z
                    .object({
                      missionKey: z.string().min(1),
                      expectedContributionProfitCents: z.number().int(),
                      estimatedCostCents: z.number().int().min(0),
                      timeToOutcomeDays: z.number().int().min(1),
                      confidence: z.number().min(0).max(1),
                      riskScore: z.number().int().min(1).max(10),
                      hasVerifiedRevenueEvidence: z.boolean(),
                    })
                    .strict(),
                )
                .min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const ranked = services.goalAutonomy.rankCandidateMissionsByProfitFirst(body.candidates);
        sendJson(ctx.res, 200, { ranked });
      },
    },
    {
      method: "POST",
      path: "/v1/customers/profiles",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              email: z.string().min(3),
              phone: z.string().optional(),
              fullName: z.string().min(1),
              acquisitionSource: z.string().optional(),
              consentStatus: z.enum(["pending", "granted", "revoked", "opted_out"]).optional(),
              externalGhlContactId: z.string().optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const customer = await services.unifiedCommercial.upsertCustomerProfile({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          email: body.email,
          fullName: body.fullName,
          ...(body.phone !== undefined ? { phone: body.phone } : {}),
          ...(body.acquisitionSource !== undefined ? { acquisitionSource: body.acquisitionSource } : {}),
          ...(body.consentStatus !== undefined ? { consentStatus: body.consentStatus } : {}),
          ...(body.externalGhlContactId !== undefined ? { externalGhlContactId: body.externalGhlContactId } : {}),
        });
        sendJson(ctx.res, customer.deduplicated ? 200 : 201, { customer });
      },
    },
    {
      method: "POST",
      path: "/v1/customers/journey/transition",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              customerId: z.string().min(1),
              targetState: z.enum([
                "anonymous_visitor",
                "identified_lead",
                "qualified_lead",
                "engaged_prospect",
                "appointment_scheduled",
                "proposal_delivered",
                "checkout_initiated",
                "payment_pending",
                "payment_confirmed",
                "fulfillment_pending",
                "product_delivered",
                "active_customer",
                "support_requested",
                "renewal_pending",
                "retained_customer",
                "refunded_customer",
                "churned_customer",
              ]),
              verifiedOrderId: z.string().min(1).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const transition = await services.unifiedCommercial.transitionCustomerJourney({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          customerId: body.customerId,
          targetState: body.targetState,
          ...(body.verifiedOrderId !== undefined ? { verifiedOrderId: body.verifiedOrderId } : {}),
        });
        sendJson(ctx.res, 200, { transition });
      },
    },
    {
      method: "GET",
      path: "/v1/customers/360",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = ctx.url.searchParams.get("workspaceId")?.trim();
        const customerId = ctx.url.searchParams.get("customerId")?.trim();
        if (!workspaceId || !customerId) {
          throw new ValidationError("workspaceId and customerId query parameters are required");
        }
        const customer360 = await services.unifiedCommercial.getCustomer360(
          workspaceId,
          principal.userId,
          customerId,
        );
        sendJson(ctx.res, 200, { customer360 });
      },
    },
    {
      method: "POST",
      path: "/v1/inbox/messages",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              customerId: z.string().min(1),
              channel: z.enum(["ghl_email", "ghl_sms", "ghl_whatsapp", "inbound_form", "tri_portal"]),
              messageText: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const conversation = await services.unifiedCommercial.ingestConversationMessage({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { conversation });
      },
    },
    {
      method: "POST",
      path: "/v1/inbox/claim",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              conversationId: z.string().min(1),
              agentId: z.string().min(1),
              draftReply: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const claim = await services.unifiedCommercial.claimConversationOwnership({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { claim });
      },
    },
    {
      method: "GET",
      path: "/v1/inbox",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = ctx.url.searchParams.get("workspaceId")?.trim();
        if (!workspaceId) {
          throw new ValidationError("workspaceId query parameter is required");
        }
        const unreadOnly = ctx.url.searchParams.get("unreadOnly") === "true";
        const conversations = await services.unifiedCommercial.listUniversalInbox(
          workspaceId,
          principal.userId,
          unreadOnly,
        );
        sendJson(ctx.res, 200, { conversations });
      },
    },
    {
      method: "POST",
      path: "/v1/funnels",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              name: z.string().min(1),
              offerCode: z.string().min(1),
              funnelUrl: z.string().min(1),
              checkoutConfigured: z.boolean(),
              fulfillmentConnected: z.boolean(),
              mobileVerified: z.boolean(),
              sandboxCheckoutVerified: z.boolean(),
              visitorsCount: z.number().int().min(0).optional(),
              checkoutInitiations: z.number().int().min(0).optional(),
              completedPurchases: z.number().int().min(0).optional(),
              paymentFailures: z.number().int().min(0).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const funnel = await services.unifiedCommercial.createFunnel({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          name: body.name,
          offerCode: body.offerCode,
          funnelUrl: body.funnelUrl,
          checkoutConfigured: body.checkoutConfigured,
          fulfillmentConnected: body.fulfillmentConnected,
          mobileVerified: body.mobileVerified,
          sandboxCheckoutVerified: body.sandboxCheckoutVerified,
          ...(body.visitorsCount !== undefined ? { visitorsCount: body.visitorsCount } : {}),
          ...(body.checkoutInitiations !== undefined ? { checkoutInitiations: body.checkoutInitiations } : {}),
          ...(body.completedPurchases !== undefined ? { completedPurchases: body.completedPurchases } : {}),
          ...(body.paymentFailures !== undefined ? { paymentFailures: body.paymentFailures } : {}),
        });
        sendJson(ctx.res, 201, { funnel });
      },
    },
    {
      method: "POST",
      path: "/v1/funnels/publish",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z.object({ workspaceId: z.string().min(1), funnelId: z.string().min(1),
            approvalId: z.string().min(1).optional() }).strict(),
          await readJsonBody(ctx.req),
        );
        await requireApprovalOrOwnerDirect({
          workspaceId: body.workspaceId, actorUserId: principal.userId,
          ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
          actionType: "funnel.publish", targetId: body.funnelId,
          payload: { funnelId: body.funnelId },
        });
        const published = await services.unifiedCommercial.publishFunnel(
          body.workspaceId,
          principal.userId,
          body.funnelId,
        );
        sendJson(ctx.res, 200, { published });
      },
    },
    {
      method: "GET",
      path: "/v1/funnels/bottleneck",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = ctx.url.searchParams.get("workspaceId")?.trim();
        const funnelId = ctx.url.searchParams.get("funnelId")?.trim();
        if (!workspaceId || !funnelId) {
          throw new ValidationError("workspaceId and funnelId query parameters are required");
        }
        const analysis = await services.unifiedCommercial.analyzeFunnelBottleneck(
          workspaceId,
          principal.userId,
          funnelId,
        );
        sendJson(ctx.res, 200, { analysis });
      },
    },
    {
      method: "POST",
      path: "/v1/attribution/content",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              orderId: z.string().min(1),
              contentId: z.string().min(1),
              campaignId: z.string().min(1),
              platform: z.string().min(1),
              attributionModel: z.enum(["first_touch", "last_touch", "assisted", "direct", "unknown"]),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const attribution = await services.unifiedCommercial.recordContentAttribution({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, attribution.deduplicated ? 200 : 201, { attribution });
      },
    },
    {
      method: "POST",
      path: "/v1/search/global",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z.object({ workspaceId: z.string().min(1), query: z.string().min(1) }).strict(),
          await readJsonBody(ctx.req),
        );
        const results = await services.unifiedCommercial.globalSearch(
          body.workspaceId,
          principal.userId,
          body.query,
        );
        sendJson(ctx.res, 200, { results });
      },
    },
    {
      method: "POST",
      path: "/v1/webhooks/ghl",
      handler: async (ctx) => {
        const publicKeyPem = process.env.GHL_WEBHOOK_PUBLIC_KEY?.trim() ?? "";
        if (!publicKeyPem) {
          throw new AuthorizationError(
            "GHL_WEBHOOK_PUBLIC_KEY is not configured; inbound GHL webhooks fail closed",
            "AUTHORIZATION_DENIED",
          );
        }
        const rawBody = await readRawBody(ctx.req);
        const sigHeader = ctx.req.headers["x-wh-signature"];
        const signatureBase64 = Array.isArray(sigHeader) ? (sigHeader[0] ?? "") : (sigHeader ?? "");
        const verified = verifyGhlEd25519WebhookSignature({
          rawBody,
          signatureBase64,
          publicKeyPem,
        });
        if (!verified) {
          throw new AuthorizationError(
            "Invalid GHL Ed25519 webhook signature; payload rejected",
            "AUTHORIZATION_DENIED",
          );
        }
        let parsed: {
          type?: string;
          locationId?: string;
          id?: string;
          workspaceId?: string;
          origin?: string;
        };
        try {
          parsed = JSON.parse(rawBody) as typeof parsed;
        } catch {
          throw new ValidationError("Malformed JSON in signed GHL webhook body");
        }
        const workspaceId = parsed.workspaceId?.trim() || "ws-trinity-ad";
        const loopCheck = await services.ghlSync.isLoopbackWebhookEvent({
          ...(parsed.origin !== undefined ? { origin: parsed.origin } : {}),
          workspaceId,
          entityType: "contact",
          ...(parsed.id !== undefined ? { internalEntityId: parsed.id } : {}),
        });
        if (loopCheck.isLoop) {
          sendJson(ctx.res, 200, { accepted: true, ignoredLoop: true, reason: loopCheck.reason });
          return;
        }
        sendJson(ctx.res, 200, {
          accepted: true,
          ignoredLoop: false,
          verifiedEd25519: true,
          eventType: parsed.type ?? "unknown",
          locationId: parsed.locationId ?? null,
        });
      },
    },
    {
      method: "GET",
      path: "/v1/skill-factory/packages/export",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const skillKey = requireQueryParam(ctx.url, "skillKey");
        const version = ctx.url.searchParams.get("version") ?? undefined;
        const pkg = await services.skillFactory.exportPortableSkillPackage({
          workspaceId,
          actorUserId: principal.userId,
          skillKey,
          ...(version !== undefined ? { version } : {}),
        });
        sendJson(ctx.res, 200, { package: pkg });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/packages/compare",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              skillKey: z.string().min(1),
              versionA: z.string().min(1),
              versionB: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const diff = await services.skillFactory.compareSkillVersions({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          skillKey: body.skillKey,
          versionA: body.versionA,
          versionB: body.versionB,
        });
        sendJson(ctx.res, 200, { diff });
      },
    },
    {
      method: "POST",
      path: "/v1/skill-factory/test-lab/run",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              skillKey: z.string().min(1),
              version: z.string().min(1).optional(),
              fixtures: z.array(
                z.object({
                  name: z.string().min(1),
                  input: z.record(z.unknown()),
                  expectedKeys: z.array(z.string()),
                }),
              ),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const report = await services.skillFactory.runSkillTestLab({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          skillKey: body.skillKey,
          ...(body.version !== undefined ? { version: body.version } : {}),
          fixtures: body.fixtures,
        });
        sendJson(ctx.res, 200, { report });
      },
    },
    {
      method: "GET",
      path: "/v1/skill-factory/dependencies/impact",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const changedCapabilityId = requireQueryParam(ctx.url, "capabilityId");
        const impact = await services.skillFactory.analyzeSkillDependencies({
          workspaceId,
          actorUserId: principal.userId,
          changedCapabilityId,
        });
        sendJson(ctx.res, 200, { impact });
      },
    },
    // --- Part III: Autonomous Wealth Creation & Business Expansion OS ---
    {
      method: "GET",
      path: "/v1/wealth/center",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const unitMarginParam = ctx.url.searchParams.get("referenceUnitContributionCents");
        const referenceUnitContributionCents =
          unitMarginParam && /^\d+$/.test(unitMarginParam) ? Number(unitMarginParam) : undefined;
        const report = await services.wealthExpansion.getWealthCenterReport({
          workspaceId,
          actorUserId: principal.userId,
          ...(referenceUnitContributionCents !== undefined
            ? { referenceUnitContributionCents }
            : {}),
        });
        sendJson(ctx.res, 200, { report });
      },
    },
    {
      method: "POST",
      path: "/v1/wealth/scaling/evaluate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              unitPriceCents: z.number().int().nonnegative(),
              unitDirectCostCents: z.number().int().nonnegative(),
              cacCents: z.number().int().nonnegative(),
              ltvCents: z.number().int().nonnegative(),
              refundRatePct: z.number().min(0).max(100),
              fulfillmentReliabilityPct: z.number().min(0).max(100),
              supportCapacityVerified: z.boolean(),
              complianceVerified: z.boolean(),
              paymentProcessorVerified: z.boolean(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const evaluation = await services.wealthExpansion.evaluateScalingReadiness({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { evaluation });
      },
    },
    {
      method: "POST",
      path: "/v1/wealth/portfolio/rank",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              items: z
                .array(
                  z.object({
                    id: z.string().min(1),
                    name: z.string().min(1),
                    verifiedMonthlyProfitCents: z.number().int(),
                    estimatedDaysToNextSale: z.number().int().nonnegative(),
                    startupCostCents: z.number().int().nonnegative(),
                    contributionMarginPct: z.number().min(0).max(100),
                    automationPotentialScore: z.number().min(1).max(10),
                    evidenceQualityScore: z.number().min(1).max(10),
                    riskScore: z.number().min(1).max(10),
                  }),
                )
                .min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const ranked = services.wealthExpansion.rankPortfolioOpportunities(body.items);
        sendJson(ctx.res, 200, { ranked });
      },
    },
    {
      method: "POST",
      path: "/v1/wealth/scenarios",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              baseMonthlyUnits: z.number().int().nonnegative(),
              averageOrderValueCents: z.number().int().nonnegative(),
              variableCostPerUnitCents: z.number().int().nonnegative(),
              baseRefundRatePct: z.number().min(0).max(50),
              fixedOperatingExpensesCents: z.number().int().nonnegative(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const scenarios = services.wealthExpansion.computeFinancialScenarios(body);
        sendJson(ctx.res, 200, { scenarios });
      },
    },
    {
      method: "GET",
      path: "/v1/wealth/readiness",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const readiness = await services.wealthExpansion.evaluateCommercialReadiness({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { readiness });
      },
    },
    {
      method: "POST",
      path: "/v1/wealth/ideas",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              title: z.string().min(1).max(200),
              description: z.string().min(1).max(4000),
              businessArea: z.string().min(1).max(120),
              sourceChannel: z
                .enum(["tri_voice", "tri_text", "hq_console", "apex_discovery", "external_signal"])
                .optional(),
              priority: z.enum(["low", "normal", "high", "critical"]).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const result = await services.wealthExpansion.captureIdea({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          title: body.title,
          description: body.description,
          businessArea: body.businessArea,
          ...(body.sourceChannel !== undefined ? { sourceChannel: body.sourceChannel } : {}),
          ...(body.priority !== undefined ? { priority: body.priority } : {}),
        });
        sendJson(ctx.res, 201, result);
      },
    },
    {
      method: "GET",
      path: "/v1/wealth/ideas",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const ideas = await services.wealthExpansion.listIdeas({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { ideas });
      },
    },
    {
      method: "PATCH",
      path: "/v1/wealth/ideas/triage",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              ideaId: z.string().min(1),
              triageStatus: z.enum([
                "captured",
                "execute_now",
                "research",
                "attach_to_project",
                "defer",
                "archive",
              ]),
              attachedProjectId: z.string().min(1).nullable().optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const idea = await services.wealthExpansion.triageIdea({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          ideaId: body.ideaId,
          triageStatus: body.triageStatus,
          ...(body.attachedProjectId !== undefined
            ? { attachedProjectId: body.attachedProjectId }
            : {}),
        });
        sendJson(ctx.res, 200, { idea });
      },
    },
    {
      method: "POST",
      path: "/v1/wealth/ventures",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              name: z.string().min(1).max(160),
              businessModel: z.string().min(1).max(160),
              operatingStage: z
                .enum([
                  "IDEA",
                  "RESEARCHING",
                  "VALIDATING",
                  "BUILDING",
                  "LAUNCH_READY",
                  "ACTIVE",
                  "PROFITABLE",
                  "SCALING",
                  "PAUSED",
                  "RETIRED",
                ])
                .optional(),
              targetCustomer: z.string().min(1).max(240),
              problemStatement: z.string().min(1).max(2000),
              estimatedUnitPriceCents: z.number().int().nonnegative(),
              estimatedUnitCostCents: z.number().int().nonnegative(),
              validationBudgetCents: z.number().int().nonnegative().optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const venture = await services.wealthExpansion.createVentureProposal({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          name: body.name,
          businessModel: body.businessModel,
          ...(body.operatingStage !== undefined ? { operatingStage: body.operatingStage } : {}),
          targetCustomer: body.targetCustomer,
          problemStatement: body.problemStatement,
          estimatedUnitPriceCents: body.estimatedUnitPriceCents,
          estimatedUnitCostCents: body.estimatedUnitCostCents,
          ...(body.validationBudgetCents !== undefined
            ? { validationBudgetCents: body.validationBudgetCents }
            : {}),
        });
        sendJson(ctx.res, 201, { venture });
      },
    },
    {
      method: "GET",
      path: "/v1/wealth/ventures",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const ventures = await services.wealthExpansion.listVentureProposals({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { ventures });
      },
    },
    {
      method: "POST",
      path: "/v1/wealth/ventures/launch-gates",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              ventureId: z.string().min(1),
              gateUpdates: z.object({
                gate_1_problem_validated: z.boolean().optional(),
                gate_2_audience_identified: z.boolean().optional(),
                gate_3_unit_economics_positive: z.boolean().optional(),
                gate_4_offer_defined: z.boolean().optional(),
                gate_5_fulfillment_verified: z.boolean().optional(),
                gate_6_checkout_sandbox_verified: z.boolean().optional(),
                gate_7_compliance_cleared: z.boolean().optional(),
                gate_8_sentinel_quality_passed: z.boolean().optional(),
                gate_9_budget_cap_reserved: z.boolean().optional(),
                gate_10_owner_explicit_approval: z.boolean().optional(),
              }),
              requestLaunchApproval: z.boolean().optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const result = await services.wealthExpansion.evaluateVentureLaunchGates({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          ventureId: body.ventureId,
          gateUpdates: body.gateUpdates,
          ...(body.requestLaunchApproval !== undefined
            ? { requestLaunchApproval: body.requestLaunchApproval }
            : {}),
        });
        sendJson(ctx.res, 200, result);
      },
    },
    {
      method: "POST",
      path: "/v1/wealth/art/costing",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              resinAndMaterialCents: z.number().int().nonnegative(),
              printingTimeCents: z.number().int().nonnegative(),
              failedPrintAllowanceCents: z.number().int().nonnegative(),
              postProcessingCents: z.number().int().nonnegative(),
              finishingCents: z.number().int().nonnegative(),
              packagingCents: z.number().int().nonnegative(),
              shippingAndInsuranceCents: z.number().int().nonnegative(),
              paymentFeesCents: z.number().int().nonnegative(),
              returnsAllowanceCents: z.number().int().nonnegative(),
              targetPriceCents: z.number().int().nonnegative(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const economics = services.wealthExpansion.calculatePhysicalArtUnitEconomics(body);
        sendJson(ctx.res, 200, { economics });
      },
    },
    {
      method: "POST",
      path: "/v1/wealth/art/collections",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              title: z.string().min(1).max(200),
              tier: z.enum([
                "accessible",
                "signature",
                "collector_edition",
                "monumental",
                "custom_commission",
              ]),
              editionSize: z.number().int().min(1),
              physicalEngineeringValidated: z.boolean(),
              manufacturable: z.boolean(),
              costs: z.object({
                resinAndMaterialCents: z.number().int().nonnegative(),
                printingTimeCents: z.number().int().nonnegative(),
                failedPrintAllowanceCents: z.number().int().nonnegative(),
                postProcessingCents: z.number().int().nonnegative(),
                finishingCents: z.number().int().nonnegative(),
                packagingCents: z.number().int().nonnegative(),
                shippingAndInsuranceCents: z.number().int().nonnegative(),
                paymentFeesCents: z.number().int().nonnegative(),
                returnsAllowanceCents: z.number().int().nonnegative(),
                targetPriceCents: z.number().int().nonnegative(),
              }),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const collection = await services.wealthExpansion.registerArtCollection({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { collection });
      },
    },
    {
      method: "GET",
      path: "/v1/wealth/art/collections",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const collections = await services.wealthExpansion.listArtCollections({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { collections });
      },
    },
    {
      method: "POST",
      path: "/v1/wealth/playbooks",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              slug: z.string().min(1).max(120),
              title: z.string().min(1).max(200),
              category: z.enum([
                "acquisition",
                "fulfillment",
                "retention",
                "product_launch",
                "pricing",
                "operations",
                "expansion",
              ]),
              version: z.number().int().min(1).optional(),
              preconditions: z.array(z.string()).default([]),
              steps: z.array(z.string().min(1)).min(1),
              estimatedCostCents: z.number().int().nonnegative().optional(),
              riskLevel: z.enum(["low", "medium", "high", "critical"]).optional(),
              approvalRequired: z.boolean().optional(),
              successCriteria: z.string().min(1),
              validated: z.boolean().optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const playbook = await services.wealthExpansion.registerPlaybook({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          slug: body.slug,
          title: body.title,
          category: body.category,
          ...(body.version !== undefined ? { version: body.version } : {}),
          preconditions: body.preconditions,
          steps: body.steps,
          ...(body.estimatedCostCents !== undefined
            ? { estimatedCostCents: body.estimatedCostCents }
            : {}),
          ...(body.riskLevel !== undefined ? { riskLevel: body.riskLevel } : {}),
          ...(body.approvalRequired !== undefined
            ? { approvalRequired: body.approvalRequired }
            : {}),
          successCriteria: body.successCriteria,
          ...(body.validated !== undefined ? { validated: body.validated } : {}),
        });
        sendJson(ctx.res, 201, { playbook });
      },
    },
    {
      method: "GET",
      path: "/v1/wealth/playbooks",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const playbooks = await services.wealthExpansion.listPlaybooks({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { playbooks });
      },
    },
    {
      method: "GET",
      path: "/v1/wealth/weekly-review",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const review = await services.wealthExpansion.generateWeeklyExecutiveReview({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { review });
      },
    },
    // --- Part IV: Observability Traces, Open-Source Governance, Compute Benchmarks & DR ---
    {
      method: "POST",
      path: "/v1/observability/traces",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              projectId: z.string().min(1).nullable().optional(),
              agentId: z.string().min(1),
              capabilityId: z.string().min(1),
              status: z.enum(["started", "completed", "failed", "blocked", "halted"]),
              costCents: z.number().int().nonnegative(),
              durationMs: z.number().int().nonnegative(),
              errorClassification: z.string().nullable().optional(),
              evidenceRef: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const trace = await services.platformOps.recordExecutionTrace({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          ...(body.projectId !== undefined ? { projectId: body.projectId } : {}),
          agentId: body.agentId,
          capabilityId: body.capabilityId,
          status: body.status,
          costCents: body.costCents,
          durationMs: body.durationMs,
          ...(body.errorClassification !== undefined
            ? { errorClassification: body.errorClassification }
            : {}),
          evidenceRef: body.evidenceRef,
        });
        sendJson(ctx.res, 201, { trace });
      },
    },
    {
      method: "GET",
      path: "/v1/observability/traces",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const limitRaw = ctx.url.searchParams.get("limit");
        const limit = limitRaw && /^\d+$/.test(limitRaw) ? Number(limitRaw) : undefined;
        const traces = await services.platformOps.listExecutionTraces({
          workspaceId,
          actorUserId: principal.userId,
          ...(limit !== undefined ? { limit } : {}),
        });
        sendJson(ctx.res, 200, { traces });
      },
    },
    {
      method: "POST",
      path: "/v1/platform/oss-evaluations",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              name: z.string().min(1).max(120),
              repoUrl: z.string().url(),
              category: z.string().min(1).max(120),
              license: z.string().min(1).max(80),
              pinnedVersion: z.string().min(1).nullable().optional(),
              maintenanceScore: z.number().int().min(0).max(100),
              securityScore: z.number().int().min(0).max(100),
              compatibilityScore: z.number().int().min(0).max(100),
              commercialValueScore: z.number().int().min(0).max(100),
              decision: z.enum(["approved_poc", "approved_pinned", "deferred", "rejected"]),
              rationale: z.string().min(1).max(2000),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const evaluation = await services.platformOps.evaluateOssCandidate({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          name: body.name,
          repoUrl: body.repoUrl,
          category: body.category,
          license: body.license,
          ...(body.pinnedVersion !== undefined ? { pinnedVersion: body.pinnedVersion } : {}),
          maintenanceScore: body.maintenanceScore,
          securityScore: body.securityScore,
          compatibilityScore: body.compatibilityScore,
          commercialValueScore: body.commercialValueScore,
          decision: body.decision,
          rationale: body.rationale,
        });
        sendJson(ctx.res, 201, { evaluation });
      },
    },
    {
      method: "GET",
      path: "/v1/platform/oss-evaluations",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const evaluations = await services.platformOps.listOssEvaluations({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { evaluations });
      },
    },
    {
      method: "POST",
      path: "/v1/platform/compute-benchmarks",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              engine: z.enum([
                "ollama",
                "llama_cpp",
                "cloud_omniroute",
                "cloud_neokens",
                "deterministic",
              ]),
              modelName: z.string().min(1).max(160),
              reasoningScore: z.number().int().min(0).max(100),
              toolCallAccuracyPct: z.number().int().min(0).max(100),
              structuredOutputPct: z.number().int().min(0).max(100),
              latencyMs: z.number().int().nonnegative(),
              memoryMb: z.number().int().nonnegative(),
              estimatedCostPer1kCents: z.number().int().nonnegative(),
              paidGpuRequired: z.boolean(),
              ownerGpuApproved: z.boolean(),
              approvedForRouting: z.boolean(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const benchmark = await services.platformOps.recordComputeBenchmark({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { benchmark });
      },
    },
    {
      method: "GET",
      path: "/v1/platform/compute-benchmarks",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const benchmarks = await services.platformOps.listComputeBenchmarks({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { benchmarks });
      },
    },
    {
      method: "GET",
      path: "/v1/observability/dr-status",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const drStatus = await services.platformOps.getDisasterRecoveryStatus({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { drStatus });
      },
    },
    {
      method: "GET",
      path: "/v1/observability/traces/analyze",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const analysis = await services.platformOps.analyzeExecutionTraces({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { analysis });
      },
    },
    {
      method: "POST",
      path: "/v1/software-factory/signals",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              source: z.enum([
                "telemetry",
                "customer_support",
                "ci_failure",
                "owner_feedback",
                "security_finding",
                "trace_anomaly",
              ]),
              affectedService: z.string().min(1),
              summary: z.string().min(1),
              severity: z.enum(["low", "medium", "high", "critical"]),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const triage = await services.platformOps.ingestUntrustedSoftwareSignal({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, triage.quarantined ? 202 : 201, { triage });
      },
    },
    {
      method: "POST",
      path: "/v1/computer-control/authorize",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              sessionExpiresAt: z.string().min(1),
              targetApplication: z.string().min(1),
              permittedApplications: z.array(z.string().min(1)).min(1),
              actionCategory: z.enum([
                "read_ui_tree",
                "navigate_browser",
                "permitted_file_read",
                "payment",
                "external_communication",
                "install_app",
                "upload_private_file",
                "credential_change",
                "delete_data",
                "grant_access",
                "production_deploy",
                "legal_submission",
              ]),
              actionDescription: z.string().min(1),
              structuredApiAvailable: z.boolean(),
              ownerApproved: z.boolean(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const result = await services.platformOps.authorizeComputerControlAction({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, result.decision === "approved" ? 200 : 202, { authorization: result });
      },
    },
    {
      method: "GET",
      path: "/v1/agentic-commerce/catalog",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        await services.workspaces.assertWorkspaceAccess(workspaceId, principal.userId, "viewer");
        const catalog = await services.commerce.getAgenticCatalog(workspaceId);
        sendJson(ctx.res, 200, { catalog });
      },
    },
    {
      method: "POST",
      path: "/v1/agentic-commerce/quote",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              productCode: z.string().min(1),
              quantity: z.number().int().min(1).max(100),
              buyerAgentId: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "viewer");
        const quote = await services.commerce.generateAgenticQuote(body);
        sendJson(ctx.res, 200, { quote });
      },
    },
    {
      method: "POST",
      path: "/v1/agentic-commerce/checkout",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              productCode: z.string().min(1),
              customerRef: z.string().min(1),
              buyerAgentId: z.string().min(1),
              purchaseConfirmed: z.boolean(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "member");
        const checkout = await services.commerce.initiateAgenticCheckout(body);
        sendJson(ctx.res, 201, { checkout });
      },
    },
    {
      method: "POST",
      path: "/v1/learning/creative-taste",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              brandProfile: z.string().min(1),
              assetRef: z.string().min(1),
              decision: z.enum(["approved", "rejected"]),
              hookStrength: z.number().min(0).max(100),
              visualConsistency: z.number().min(0).max(100),
              productFidelity: z.number().min(0).max(100),
              brandFit: z.number().min(0).max(100),
              audioQuality: z.number().min(0).max(100),
              retentionPct: z.number().min(0).max(100).optional(),
              ownerNote: z.string().optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const signal = await services.learning.recordCreativeTasteSignal({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          brandProfile: body.brandProfile,
          assetRef: body.assetRef,
          decision: body.decision,
          hookStrength: body.hookStrength,
          visualConsistency: body.visualConsistency,
          productFidelity: body.productFidelity,
          brandFit: body.brandFit,
          audioQuality: body.audioQuality,
          ...(body.retentionPct !== undefined ? { retentionPct: body.retentionPct } : {}),
          ...(body.ownerNote !== undefined ? { ownerNote: body.ownerNote } : {}),
        });
        sendJson(ctx.res, 201, { signal });
      },
    },
    {
      method: "GET",
      path: "/v1/learning/creative-taste/profile",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const brandProfile = ctx.url.searchParams.get("brandProfile") ?? undefined;
        const profile = await services.learning.getCreativeTasteProfile({
          workspaceId,
          actorUserId: principal.userId,
          ...(brandProfile ? { brandProfile } : {}),
        });
        sendJson(ctx.res, 200, { profile });
      },
    },
    {
      method: "POST",
      path: "/v1/wealth/world-intelligence/analyze",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              layers: z
                .array(
                  z
                    .object({
                      layerId: z.string().min(1),
                      source: z.string().min(1),
                      license: z.string().min(1),
                      commercialUsePermitted: z.boolean(),
                      category: z.enum([
                        "market_demand",
                        "regional_economics",
                        "public_logistics",
                        "public_weather",
                        "authorized_locations",
                        "private_person_tracking",
                        "identity_surveillance",
                        "unauthorized_camera",
                      ]),
                      freshnessIso: z.string().min(1),
                      region: z.string().min(1),
                      demandScore: z.number().min(0).max(100),
                      operatingCostIndex: z.number().positive(),
                    })
                    .strict(),
                )
                .min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const report = await services.wealthExpansion.analyzeWorldIntelligenceMarkets({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          layers: body.layers,
        });
        sendJson(ctx.res, 200, { report });
      },
    },
    {
      method: "GET",
      path: "/v1/observability/incidents/correlate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const incidents = await services.platformOps.correlateIncidents({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { incidents });
      },
    },
    {
      method: "POST",
      path: "/v1/wealth/digital-twin/simulate",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              offerName: z.string().min(1),
              unitPriceCents: z.number().int().positive(),
              monthlyTraffic: z.number().int().nonnegative(),
              baseConversionRatePct: z.number().min(0).max(100),
              cacCents: z.number().int().nonnegative(),
              refundRatePct: z.number().min(0).max(100),
              paymentFeeRatePct: z.number().min(0).max(100),
              directDeliveryCostCents: z.number().int().nonnegative(),
              monthlyFixedOperatingCents: z.number().int().nonnegative(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const simulation = await services.wealthExpansion.simulateBusinessDigitalTwin({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { simulation });
      },
    },
    {
      method: "POST",
      path: "/v1/memory/correct",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              memoryId: z.string().min(1),
              correctedContent: z.string().min(1),
              correctionScope: z.enum([
                "temporary_task",
                "reusable_preference",
                "project_rule",
                "permanent_memory",
              ]),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const result = await services.memory.correctMemory({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { correction: result });
      },
    },
    {
      method: "POST",
      path: "/v1/memory/forget",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              memoryId: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const result = await services.memory.forgetMemory({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { forgotten: result });
      },
    },
    {
      method: "GET",
      path: "/v1/memory/export",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const exported = await services.memory.exportOwnerMemory({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { export: exported });
      },
    },
    {
      method: "POST",
      path: "/v1/voice/negotiate-mode",
      handler: async (ctx) => {
        services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              microphonePermissionGranted: z.boolean(),
              streamingSttAvailable: z.boolean(),
              streamingTtsAvailable: z.boolean(),
              measuredRttMs: z.number().nonnegative(),
              bilingualMode: z.enum(["es", "en", "mixed"]),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const negotiation = services.voice.negotiateLiveMode(body);
        sendJson(ctx.res, 200, { negotiation });
      },
    },
    {
      method: "GET",
      path: "/v1/sentinel/security-posture",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = requireQueryParam(ctx.url, "workspaceId");
        const posture = await services.platformOps.getSecurityPostureAudit({
          workspaceId,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 200, { posture });
      },
    },
    {
      method: "POST",
      path: "/v1/assets/documents/ingest",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              filename: z.string().min(1),
              mimeType: z.string().min(1),
              contentText: z.string(),
              confidential: z.boolean(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const ingested = await services.assets.ingestAndInspectDocument({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, 201, { ingested });
      },
    },
    {
      method: "POST",
      path: "/v1/cinema/inspect-quality",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              assetSha256: z.string().min(1),
              targetPlatform: z.enum(["youtube_long", "youtube_shorts", "instagram_reels", "carousel"]),
              widthPx: z.number().int().positive(),
              heightPx: z.number().int().positive(),
              durationSeconds: z.number().nonnegative(),
              audioPeakDb: z.number(),
              captionsSynchronized: z.boolean(),
              claimCopy: z.string(),
              regenerationAttempt: z.number().int().nonnegative(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const inspection = await services.cinema.inspectCreativeMediaArtifact({
          ...body,
          actorUserId: principal.userId,
        });
        sendJson(ctx.res, inspection.passed ? 200 : 422, { inspection });
      },
    },
    {
      method: "POST",
      path: "/v1/commerce/telegram/provision",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              orderId: z.string().min(1),
              telegramChannelRef: z.string().min(1),
              customerTelegramHandle: z.string().optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const provisioned = await services.commerce.provisionTelegramCourseEntitlement({
          workspaceId: body.workspaceId,
          orderId: body.orderId,
          telegramChannelRef: body.telegramChannelRef,
          ...(body.customerTelegramHandle !== undefined
            ? { customerTelegramHandle: body.customerTelegramHandle }
            : {}),
        });
        sendJson(ctx.res, 201, { telegramEntitlement: provisioned });
      },
    },
    {
      method: "POST",
      path: "/v1/commerce/telegram/revoke",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              orderId: z.string().min(1),
              reason: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const revocation = await services.commerce.revokeTelegramCourseEntitlement(body);
        sendJson(ctx.res, 200, { revocation });
      },
    },
    // =========================================================================
    // White-Label AI Design Showroom Engine (integrated from prompt-design-studio)
    // =========================================================================
    {
      method: "GET",
      path: "/v1/showroom/catalog",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const workspaceId = ctx.url.searchParams.get("workspaceId")?.trim() ?? "";
        const presetParam = ctx.url.searchParams.get("brandPreset")?.trim() ?? "atome_design";
        if (!workspaceId) {
          throw new ValidationError("workspaceId query parameter is required");
        }
        await services.workspaces.assertWorkspaceAccess(workspaceId, principal.userId, "viewer");
        const brandPreset =
          presetParam === "only_home_demo" || presetParam === "custom_workspace"
            ? presetParam
            : "atome_design";
        sendJson(ctx.res, 200, {
          brandPreset,
          palettes: services.designShowroom.getPalettes(),
          rooms: SHOWROOM_ROOMS,
          styles: SHOWROOM_STYLES,
          concepts: SHOWROOM_CONCEPTS,
          catalog: services.designShowroom.getCatalogForPreset(brandPreset),
        });
      },
    },
    {
      method: "POST",
      path: "/v1/showroom/analyze-room",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              currentRoom: z.enum(SHOWROOM_ROOMS).default("Sala"),
              notes: z.string().max(1000).optional(),
              hasPhoto: z.boolean().optional(),
              photoDataUrl: z.string().max(15_000_000).optional(),
              consentGranted: z.boolean().default(false),
            })
            .strict(),
          // C-014: photo data URLs need a route-scoped larger cap (the
          // global 1 MiB limit silently made real photos impossible).
          await readJsonBody(ctx.req, 15 * 1024 * 1024),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "viewer");
        const analysis = body.photoDataUrl
          ? await services.designShowroom.analyzeRoomPhoto({
              currentRoom: body.currentRoom,
              ...(body.notes !== undefined ? { notes: body.notes } : {}),
              photoDataUrl: body.photoDataUrl,
              consentGranted: body.consentGranted,
            })
          : services.designShowroom.analyzeRoom({
              currentRoom: body.currentRoom,
              ...(body.notes !== undefined ? { notes: body.notes } : {}),
              ...(body.hasPhoto !== undefined ? { hasPhoto: body.hasPhoto } : {}),
            });
        sendJson(ctx.res, 200, { analysis });
      },
    },
    {
      method: "POST",
      path: "/v1/showroom/recommend",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              brandPreset: z.enum(["atome_design", "only_home_demo", "custom_workspace"]).default("atome_design"),
              roomCategory: z.enum(SHOWROOM_ROOMS).default("Sala"),
              style: z.enum(SHOWROOM_STYLES).default("Orgánico moderno"),
              conceptTier: z.enum(SHOWROOM_CONCEPTS).default("Equilibrio"),
              budgetAmount: z.number().int().positive(),
              strictBudget: z.boolean().default(true),
              paletteIndex: z.number().int().min(0).max(5).optional(),
              styleNotes: z.string().max(1000).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "viewer");
        const recommendation = services.designShowroom.recommendLayout({
          brandPreset: body.brandPreset,
          roomCategory: body.roomCategory,
          style: body.style,
          conceptTier: body.conceptTier,
          budgetAmount: body.budgetAmount,
          strictBudget: body.strictBudget,
          ...(body.paletteIndex !== undefined ? { paletteIndex: body.paletteIndex } : {}),
          ...(body.styleNotes !== undefined ? { styleNotes: body.styleNotes } : {}),
        });
        sendJson(ctx.res, 200, { recommendation });
      },
    },
    {
      method: "POST",
      path: "/v1/showroom/sessions",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              sessionId: z.string().min(1).optional(),
              brandPreset: z.enum(["atome_design", "only_home_demo", "custom_workspace"]).default("atome_design"),
              mode: z.enum(["website", "showroom"]).optional(),
              style: z.enum(SHOWROOM_STYLES),
              paletteIndex: z.number().int().min(0).max(5),
              budgetAmount: z.number().int().positive(),
              strictBudget: z.boolean(),
              conceptTier: z.enum(SHOWROOM_CONCEPTS),
              rooms: z
                .array(
                  z
                    .object({
                      id: z.string().min(1).max(64),
                      category: z.enum(SHOWROOM_ROOMS),
                    })
                    .strict(),
                )
                .min(1)
                .max(5),
              items: z.array(
                z
                  .object({
                    id: z.string().min(1),
                    roomId: z.string().min(1),
                    quantity: z.number().int().min(1).max(20),
                    selected: z.boolean(),
                  })
                  .strict(),
              ),
              notes: z.string().max(2000).optional(),
              approved: z.boolean().optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const session = await services.designShowroom.saveSession({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          brandPreset: body.brandPreset,
          style: body.style,
          paletteIndex: body.paletteIndex,
          budgetAmount: body.budgetAmount,
          strictBudget: body.strictBudget,
          conceptTier: body.conceptTier,
          rooms: body.rooms,
          items: body.items,
          ...(body.sessionId !== undefined ? { sessionId: body.sessionId } : {}),
          ...(body.mode !== undefined ? { mode: body.mode } : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
          ...(body.approved !== undefined ? { approved: body.approved } : {}),
        });
        sendJson(ctx.res, body.sessionId ? 200 : 201, { session });
      },
    },
    {
      method: "POST",
      path: "/v1/showroom/shares",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              sessionId: z.string().min(1),
              ttlHours: z.number().int().min(1).max(720).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const share = await services.designShowroom.createImmutableShareLink({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          sessionId: body.sessionId,
          ...(body.ttlHours !== undefined ? { ttlHours: body.ttlHours } : {}),
        });
        sendJson(ctx.res, 201, { share });
      },
    },
    {
      method: "POST",
      path: "/v1/showroom/shares/resolve",
      handler: async (ctx) => {
        // A-018/C-013: public capability-token resolve (no bearer needed).
        // If a bearer + workspaceId are supplied, keep the stricter
        // membership-checked path for authenticated owners.
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1).optional(),
              shareToken: z.string().min(10),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const hasBearer =
          typeof ctx.req.headers.authorization === "string" &&
          ctx.req.headers.authorization.startsWith("Bearer ");
        if (hasBearer && body.workspaceId) {
          const principal = services.auth.authenticateRequest(ctx.req);
          const resolved = await services.designShowroom.resolveShareToken({
            workspaceId: body.workspaceId,
            actorUserId: principal.userId,
            shareToken: body.shareToken,
          });
          sendJson(ctx.res, 200, { share: resolved });
          return;
        }
        const resolved = await services.designShowroom.resolvePublicShareToken({
          shareToken: body.shareToken,
        });
        sendJson(ctx.res, 200, { share: resolved });
      },
    },
    {
      method: "POST",
      path: "/v1/showroom/shares/revoke",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              sessionId: z.string().min(1),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const revoked = await services.designShowroom.revokeSessionShares({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          sessionId: body.sessionId,
        });
        sendJson(ctx.res, 200, { revoked });
      },
    },
    {
      method: "POST",
      path: "/v1/showroom/convert-to-order",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(
          z
            .object({
              workspaceId: z.string().min(1),
              sessionId: z.string().min(1),
              customerName: z.string().min(2).max(200),
              customerEmail: z.string().email(),
              customerPhone: z.string().max(30).optional(),
              consentGranted: z.boolean(),
              productIdForCheckout: z.string().min(1).optional(),
            })
            .strict(),
          await readJsonBody(ctx.req),
        );
        const conversion = await services.designShowroom.convertSessionToLeadAndOrder({
          workspaceId: body.workspaceId,
          actorUserId: principal.userId,
          sessionId: body.sessionId,
          customerName: body.customerName,
          customerEmail: body.customerEmail,
          consentGranted: body.consentGranted,
          ...(body.customerPhone !== undefined ? { customerPhone: body.customerPhone } : {}),
          ...(body.productIdForCheckout !== undefined
            ? { productIdForCheckout: body.productIdForCheckout }
            : {}),
        });
        sendJson(ctx.res, 201, { conversion });
      },
    },
  ];
}
