export type IntegrationIntegrityStatus =
  | "NOT_CONFIGURED"
  | "CONFIGURED"
  | "AUTHENTICATED"
  | "CAPABILITY_VERIFIED"
  | "CONTRACT_TESTED"
  | "SANDBOX_VERIFIED"
  | "PRODUCTION_VERIFIED"
  | "DEGRADED"
  | "BLOCKED"
  | "REVOKED";

export interface NativeWorkflowDefinition {
  readonly workflowId: string;
  readonly family:
    | "executive"
    | "commercial"
    | "payment"
    | "fulfillment"
    | "marketing"
    | "youtube"
    | "creative"
    | "product"
    | "finance"
    | "operations"
    | "engineering"
    | "system";
  readonly owningEngine: string;
  readonly executionBackend: "nexus_worker" | "render_cron" | "render_workflows_optional";
  readonly requiresOwnerApproval: boolean;
  readonly replacesLegacyN8n: boolean;
}

/**
 * Render Native Cloud OS (Section 34): Complete Native Workflow Catalog.
 * Zero duplication — maps every logical workflow family directly to its canonical
 * Trinity engine (APEX, SkillFactory, Revenue, Cinema, Commerce, Integrity, NEXUS).
 */
export const NATIVE_WORKFLOW_CATALOG: readonly NativeWorkflowDefinition[] = [
  // Executive
  { workflowId: "executive.morning-briefing", family: "executive", owningEngine: "ApexExecutiveEngine", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "executive.evening-review", family: "executive", owningEngine: "ApexExecutiveEngine", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "executive.approval-escalation", family: "executive", owningEngine: "GovernanceService", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  // Commercial & Autonomous Client Acquisition (Section 55 revenue.*)
  { workflowId: "commercial.prospect-discovery", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "commercial.prospect-qualification", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "commercial.crm-upsert", family: "commercial", owningEngine: "GhlSyncRegistryService", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "commercial.opportunity-review", family: "commercial", owningEngine: "SkillFactoryEngine", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "commercial.proposal-generation", family: "commercial", owningEngine: "SkillFactoryEngine", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "commercial.client-onboarding", family: "commercial", owningEngine: "SkillFactoryEngine", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.market-opportunity-discovery", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.business-discovery", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.prospect-normalization", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.prospect-qualification", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.brand-intelligence-pack", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.acquisition-business-case", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.creative-preview", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "revenue.preview-quality-review", family: "creative", owningEngine: "MissionAndSentinelEngine", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.private-presentation", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "revenue.communication-eligibility", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.outreach-draft", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.authorized-delivery", family: "commercial", owningEngine: "HermesRouter", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "revenue.response-classification", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.follow-up-review", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "revenue.discovery-call-preparation", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.discovery-call-analysis", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.offer-selection", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.proposal-generation", family: "commercial", owningEngine: "SkillFactoryEngine", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "revenue.checkout-preparation", family: "payment", owningEngine: "CommerceAndFinancialLedger", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.payment-reconciliation", family: "payment", owningEngine: "CommerceAndFinancialLedger", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.paid-production-activation", family: "fulfillment", owningEngine: "CinemaService", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.production-mission", family: "creative", owningEngine: "CinemaService", executionBackend: "render_workflows_optional", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.quality-certification", family: "creative", owningEngine: "MissionAndSentinelEngine", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.customer-delivery", family: "fulfillment", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "revenue.revision-management", family: "fulfillment", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.customer-feedback", family: "fulfillment", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.repeat-order-review", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.subscription-opportunity", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "revenue.referral-management", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.portfolio-authorization", family: "commercial", owningEngine: "ClientAcquisitionFactory", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "revenue.unit-economics", family: "finance", owningEngine: "ClientAcquisitionFactory", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.experiment-review", family: "commercial", owningEngine: "ContinuousLearningEngine", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.daily-review", family: "executive", owningEngine: "ApexExecutiveEngine", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "revenue.strategy-improvement", family: "executive", owningEngine: "WealthAndExpansionService", executionBackend: "render_cron", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "revenue.seven-day-pilot-review", family: "executive", owningEngine: "ClientAcquisitionFactory", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  // Payments & Fulfillment
  { workflowId: "payment.webhook-intake", family: "payment", owningEngine: "WebhookGateway", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "payment.verification", family: "payment", owningEngine: "CommerceAndFinancialLedger", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "payment.refund-review", family: "payment", owningEngine: "CommerceAndFinancialLedger", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "payment.dispute-review", family: "payment", owningEngine: "CommerceAndFinancialLedger", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "fulfillment.digital-product", family: "fulfillment", owningEngine: "CommerceAndFinancialLedger", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  // Marketing & YouTube
  { workflowId: "marketing.content-strategy", family: "marketing", owningEngine: "SlashCommandEngine", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "youtube.channel-intelligence", family: "youtube", owningEngine: "YouTubeBusinessEngine", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "youtube.postproduction", family: "youtube", owningEngine: "SkillFactoryEngine", executionBackend: "render_workflows_optional", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "youtube.performance-deep-dive", family: "youtube", owningEngine: "SkillFactoryEngine", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  // Creative Production
  { workflowId: "creative.image-generation", family: "creative", owningEngine: "CinemaService", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "creative.video-generation", family: "creative", owningEngine: "CinemaService", executionBackend: "render_workflows_optional", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "creative.semantic-inspection", family: "creative", owningEngine: "MissionAndSentinelEngine", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  // Digital Products
  { workflowId: "product.opportunity-discovery", family: "product", owningEngine: "RevenueIntelligenceEngine", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "product.quality-certification", family: "product", owningEngine: "MissionAndSentinelEngine", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  // Finance
  { workflowId: "finance.daily-reconciliation", family: "finance", owningEngine: "SkillFactoryEngine", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "finance.budget-monitoring", family: "finance", owningEngine: "FinancialGovernor", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "finance.unknown-cost-recovery", family: "finance", owningEngine: "FinancialGovernor", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  // Operations
  { workflowId: "operations.inbox-review", family: "operations", owningEngine: "SkillFactoryEngine", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "operations.skill-creation", family: "operations", owningEngine: "SkillFactoryEngine", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "operations.skill-certification", family: "operations", owningEngine: "SkillFactoryEngine", executionBackend: "nexus_worker", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "operations.automation-roi-review", family: "operations", owningEngine: "SkillFactoryEngine", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  // Engineering & Infrastructure
  { workflowId: "engineering.release-certification", family: "engineering", owningEngine: "SystemIntegrityEngine", executionBackend: "nexus_worker", requiresOwnerApproval: true, replacesLegacyN8n: true },
  { workflowId: "system.health-check", family: "system", owningEngine: "SystemIntegrityEngine", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "system.worker-recovery", family: "system", owningEngine: "NexusOrchestrator", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "system.scheduler-recovery", family: "system", owningEngine: "SkillFactoryEngine", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
  { workflowId: "system.backup-verification", family: "system", owningEngine: "SystemIntegrityEngine", executionBackend: "render_cron", requiresOwnerApproval: false, replacesLegacyN8n: true },
];
