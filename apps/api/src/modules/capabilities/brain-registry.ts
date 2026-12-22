import { GOVERNED_TOOL_IDS } from "../agents/governed-tools.js";
import {
  GATED_JOB_TYPES,
  JOB_GATES_BY_TYPE,
  SEPARATE_PATH_BY_TYPE,
} from "../nexus/job-gates.js";
import { EXECUTABLE_JOB_TYPES } from "../nexus/worker-runtime.js";

/**
 * Governed brain registry (2026-12-22 unblock layer): the 25 intelligence
 * departments mapped onto modules that already exist — no 25 new agents, no
 * second fabric (Layer 11 agent-fabric owns orchestration, Layer 13 owns
 * tool-use). Each brain declares its existing modules, governed tools, and
 * NEXUS job types; required approvals/transports and current state are
 * derived from the job-gate registry, never hand-asserted. No brain is
 * live-verified until its transports pass readback roundtrips in staging.
 */

export type BrainJobState =
  | "executable"
  | "approval_gated"
  | "transport_blocked"
  | "separate_path"
  | "unregistered";

export interface BrainDefinition {
  brainId: string;
  name: string;
  modules: readonly string[];
  governedTools: readonly string[];
  jobTypes: readonly string[];
  missingIntegration: string;
}

export interface BrainRegistryEntry extends BrainDefinition {
  jobStates: Record<string, BrainJobState>;
  requiredApprovals: string[];
  requiredTransports: string[];
  state: "executable" | "mixed_gated" | "gated" | "live_verified";
  liveVerified: false;
}

const brain = (
  brainId: string,
  name: string,
  modules: readonly string[],
  governedTools: readonly string[],
  jobTypes: readonly string[],
  missingIntegration: string,
): BrainDefinition => ({ brainId, name, modules, governedTools, jobTypes, missingIntegration });

export const BRAIN_REGISTRY: readonly BrainDefinition[] = [
  brain("executive_apex", "Executive Brain — APEX",
    ["apex/apex-executive-engine", "missions/mission-engine", "intelligence/goal-and-autonomy-engine"],
    ["mission.propose", "briefing.prepare", "nexus.job.submit"],
    ["apex.morning_briefing", "apex.evening_review", "apex.weekly_review", "executive.approval-escalation", "revenue.strategy-improvement"],
    "continuous objective-driven execution loop with verified executive decisions"),
  brain("personal_tri", "Personal Brain — TRI",
    ["memory/memory-service", "proactive/proactive-evaluator", "jarvis/command-router"],
    ["memory.query", "memory.store", "briefing.prepare"],
    ["executive.morning-briefing", "executive.evening-review", "memory.hygiene_sweep", "knowledge.freshness"],
    "personal sources, persistent context, proactive mobile interactions (Samsung gate)"),
  brain("opportunity", "Opportunity Brain",
    ["revenue-engine/opportunity-scoring", "ventures/discovery", "growth/knowledge"],
    ["acquisition.markets", "acquisition.pilot"],
    ["product.opportunity-discovery", "commercial.opportunity-review", "revenue.market-opportunity-discovery", "revenue.business-discovery"],
    "live demand signals and autonomous opportunity discovery transport"),
  brain("market", "Market Brain",
    ["ventures/seo", "growth/marketing", "quant/market-data"],
    ["acquisition.markets", "apify.approved.run"],
    ["market.intelligence", "revenue.brand-intelligence-pack"],
    "commissioned research providers and evidence refresh"),
  brain("customer", "Customer Brain",
    ["revenue/customer-journey", "integrations/ghl-sync-registry"],
    ["acquisition.prospect.upsert", "acquisition.response.classify"],
    ["inbox.urgent_triage", "revenue.customer-feedback", "commercial.client-onboarding"],
    "live CRM (GHL) with consented customer history and behavioral feedback"),
  brain("product", "Product Brain",
    ["revenue-engine/digital-products", "revenue-engine/kdp", "commerce/commerce-ledger"],
    ["acquisition.offer.recommend", "asset.verify"],
    ["product.quality-certification", "fulfillment.digital-product", "customer.delivery"],
    "durable product creation, validation, storefront and delivery live paths"),
  brain("pricing", "Pricing Brain",
    ["revenue-engine/unit-economics", "revenue/profit-engine", "financial/financial-governor"],
    ["finance.pnl.compute", "acquisition.unit-economics"],
    ["revenue.unit-economics", "finance.profitability_analysis", "revenue.offer-selection"],
    "real conversion data, price experiments, financial reconciliation"),
  brain("creative", "Creative Brain",
    ["cinema/creative-studio", "cinema/providers", "cinema/creative-sandbox"],
    ["cinema.campaign.plan", "cinema.scene.schedule", "cinema.image.generate"],
    ["creative.image-generation", "creative.video-generation", "creative.semantic-inspection", "revenue.creative-preview"],
    "executable image/video/voice/rendering pipelines with commissioned transports"),
  brain("design", "Design Brain",
    ["cinema/brand-tokens", "cinema/creative-qa", "commerce/design-showroom"],
    ["cinema.campaign.plan", "asset.verify"],
    ["revenue.preview-quality-review", "creative.semantic-inspection"],
    "visual quality feedback and owner-approved taste calibration"),
  brain("marketing", "Marketing Brain",
    ["growth/marketing", "growth/execution", "revenue-engine/portfolio-finance"],
    ["acquisition.markets", "cinema.campaign.plan"],
    ["marketing.content-strategy", "content.planning", "revenue.experiment-review"],
    "actual campaign execution and attribution"),
  brain("social_media", "Social Media Brain",
    ["growth/execution", "integrations/external-adapters"],
    ["cinema.scene.schedule"],
    ["social.publishing", "social.distribution_reconcile"],
    "publishing transport, platform analytics, automatic optimization"),
  brain("youtube", "YouTube Brain",
    ["youtube/youtube-business-engine", "youtube/youtube-api-adapter", "youtube/youtube-package"],
    ["cinema.scene.schedule", "asset.verify"],
    ["youtube.production_pipeline_tick", "youtube.analytics", "youtube.channel-intelligence", "youtube.postproduction", "youtube.performance-deep-dive"],
    "full production, upload, analytics and monetization reconciliation"),
  brain("sales", "Sales Brain",
    ["growth/sales", "revenue/acquisition-factory"],
    ["acquisition.prospect.score", "acquisition.discovery.briefing", "acquisition.stage.transition"],
    ["sales.pipeline_inspection", "commercial.prospect-qualification", "commercial.proposal-generation", "revenue.checkout-preparation", "revenue.follow-up-review"],
    "automated prospect-to-payment journey with consent and suppression"),
  brain("crm", "CRM Brain",
    ["integrations/ghl-adapter", "integrations/ghl-sync-registry", "webhooks/webhook-gateway"],
    ["ghl.sync.register", "acquisition.stage.transition"],
    ["ghl.sync", "commercial.crm-upsert", "webhooks.reconciliation"],
    "trusted GHL synchronization, communications and event handling (P0 layer)"),
  brain("partnership", "Partnership Brain",
    ["revenue/customer-journey", "ventures/acquisition"],
    ["acquisition.portfolio.register", "acquisition.feedback.record"],
    ["revenue.referral-management", "revenue.portfolio-authorization", "revenue.subscription-opportunity"],
    "dedicated affiliate, referral and partnership execution"),
  brain("financial", "Financial Brain",
    ["financial/financial-governor", "commerce/commerce-ledger", "integrations/stripe-checkout"],
    ["finance.pnl.compute", "finance.policy.read", "finance.reconcile"],
    ["finance.daily_reconciliation", "finance.budget-monitoring", "finance.unknown-cost-recovery", "payment.verification", "payment.refund-review", "payment.dispute-review"],
    "settlement and external cost reconciliation with live processors"),
  brain("operations", "Operations Brain",
    ["nexus/nexus-orchestrator", "workflows/workflow-executor", "platform/universal-platform-ops"],
    ["nexus.job.submit", "nexus.job.lease", "nexus.heartbeat.record"],
    ["worker.heartbeat", "nexus.failed_job_recovery", "system.scheduler-recovery", "operations.automation-roi-review", "backup.verification", "skills.regression"],
    "real fulfillment and support workflows in staging/production"),
  brain("customer_experience", "Customer Experience Brain",
    ["revenue/customer-journey", "hermes/hermes-router"],
    ["acquisition.delivery.manifest", "acquisition.feedback.record"],
    ["customer.delivery", "revenue.customer-delivery", "revenue.authorized-delivery", "revenue.revision-management", "revenue.repeat-order-review"],
    "persistent customer journey and real delivery integrations"),
  brain("engineering", "Engineering Brain",
    ["agent-fabric/agent-fabric", "skills/skill-factory", "integrity/integrity-engine"],
    ["skill.proposal.invoke", "sentinel.inspect", "audit.read"],
    ["operations.skill-creation", "operations.skill-certification", "engineering.release-certification"],
    "isolated execution, patch creation, independent verification, staging"),
  brain("security", "Security Brain",
    ["security/pii-filter", "security/outbound-url", "control/emergency-controls", "governance/governance-service"],
    ["sentinel.inspect", "audit.read"],
    ["sentinel.integrity_audit", "system.health-check"],
    "production policies, credential commissioning, monitored enforcement"),
  brain("sentinel_quality", "SENTINEL Quality Brain",
    ["growth/sentinel-qa", "integrity/integrity-engine", "quant/sentinel-controls"],
    ["sentinel.inspect", "asset.verify"],
    ["sentinel.integrity_audit", "revenue.quality-certification", "revenue.preview-quality-review"],
    "independent inspection of actual creative and commercial outputs"),
  brain("learning", "Learning Brain",
    ["learning/learning-engine", "knowledge/document-ingestion"],
    ["memory.query", "memory.store"],
    ["learning.experiment_evaluate", "revenue.experiment-review", "knowledge.freshness"],
    "continuous closed-loop learning from real business results"),
  brain("recovery", "Recovery Brain",
    ["events/outbox-service", "platform/deployment-readiness"],
    ["nexus.job.lease", "audit.read"],
    ["nexus.failed_job_recovery", "system.worker-recovery", "commerce.fulfillment_recovery", "system.backup-verification", "outbox.dispatch"],
    "live recovery, reconciliation and disaster-recovery drills"),
  brain("model_intelligence", "Model Intelligence Brain",
    ["providers/model-gateway", "providers/model-routing", "providers/qwen4"],
    ["finance.policy.read"],
    ["providers.health", "content.planning"],
    "live model discovery, pricing verification, measured routing (Qwen4 pinned revision)"),
  brain("profit", "Profit Brain",
    ["revenue/profit-engine", "revenue-engine/portfolio-finance", "wealth/wealth-expansion-service"],
    ["finance.pnl.compute", "acquisition.unit-economics"],
    ["wealth.weekly_review", "revenue.daily-review", "revenue.pipeline_health_check", "revenue.payment-reconciliation", "revenue.seven-day-pilot-review"],
    "actual revenue attribution and profit-based resource allocation (revenue USD 0 today)"),
];

function jobStateFor(jobType: string): BrainJobState {
  if (EXECUTABLE_JOB_TYPES.has(jobType)) return "executable";
  const gate = JOB_GATES_BY_TYPE.get(jobType);
  if (gate) return gate.requiresApproval ? "approval_gated" : "transport_blocked";
  if (SEPARATE_PATH_BY_TYPE.has(jobType)) return "separate_path";
  return "unregistered";
}

export function buildBrainRegistry(): {
  brains: BrainRegistryEntry[];
  summary: {
    total: number;
    executable: number;
    mixedGated: number;
    gated: number;
    liveVerified: number;
    unregisteredJobs: string[];
    unapprovedTools: string[];
  };
} {
  const approvedTools = new Set(GOVERNED_TOOL_IDS);
  const unregisteredJobs: string[] = [];
  const unapprovedTools: string[] = [];
  const brains = BRAIN_REGISTRY.map((definition) => {
    const jobStates: Record<string, BrainJobState> = {};
    const requiredApprovals = new Set<string>();
    const requiredTransports = new Set<string>();
    for (const jobType of definition.jobTypes) {
      const state = jobStateFor(jobType);
      jobStates[jobType] = state;
      if (state === "unregistered") unregisteredJobs.push(`${definition.brainId}:${jobType}`);
      const gate = JOB_GATES_BY_TYPE.get(jobType);
      if (gate?.requiresApproval) requiredApprovals.add(jobType);
      if (gate?.transportId) requiredTransports.add(gate.transportId);
    }
    for (const tool of definition.governedTools) {
      if (!approvedTools.has(tool)) unapprovedTools.push(`${definition.brainId}:${tool}`);
    }
    const states = Object.values(jobStates);
    const gatedCount = states.filter((s) => s === "approval_gated" || s === "transport_blocked").length;
    const state: BrainRegistryEntry["state"] =
      gatedCount === 0 ? "executable"
        : gatedCount === states.length ? "gated"
          : "mixed_gated";
    return {
      ...definition,
      jobStates,
      requiredApprovals: [...requiredApprovals].sort(),
      requiredTransports: [...requiredTransports].sort(),
      state,
      liveVerified: false as const,
    };
  });
  return {
    brains,
    summary: {
      total: brains.length,
      executable: brains.filter((b) => b.state === "executable").length,
      mixedGated: brains.filter((b) => b.state === "mixed_gated").length,
      gated: brains.filter((b) => b.state === "gated").length,
      liveVerified: 0,
      unregisteredJobs,
      unapprovedTools,
    },
  };
}
