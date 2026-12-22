/**
 * NEXUS capability-gate registry (2026-12-22 unblock layer).
 *
 * Replaces the static BLOCKED_JOB_TYPES map: every formerly blocked job type
 * now resolves to exactly one honest class —
 *   - "separate_path": not a worker job; executed by a named scheduler/HTTP
 *     path, never enqueued as a NEXUS job.
 *   - "capability_gated": a real handler exists and executes once its gates
 *     pass (recorded owner approval where required, commissioned transport,
 *     budget reservation where cost can occur). Until then it ends blocked
 *     with a machine-readable reason naming the exact missing gate and the
 *     commissioning action. Nothing is fake-executed; sandbox execution is
 *     labeled sandbox and never claims a live external action.
 * Directly executable job types stay in worker-runtime REAL_HANDLER_TYPES.
 */

export type JobGateClass = "approval" | "transport" | "approval_and_transport";

export interface JobGateDefinition {
  jobType: string;
  gateClass: JobGateClass;
  /** Transport that must be commissioned before live execution (null = none). */
  transportId: string | null;
  /** Credential env names checked for presence only; values never read out. */
  credentialEnvNames: readonly string[];
  requiresApproval: boolean;
  /** Extra recorded consent reference required in payload (e.g. customer). */
  requiresConsentRef: boolean;
  /** Independent SENTINEL evidence reference required in payload. */
  requiresSentinelEvidence: boolean;
  /** Cost can occur: a budget reservation must exist before execution. */
  costClass: "zero_cost" | "prepaid_budgeted";
  /** Internal action the sandbox path really performs (DB/outbox/evidence). */
  sandboxAction: string;
  /** Exact owner action that commissions the live path. */
  commissioningAction: string;
}

export interface SeparatePathDefinition {
  jobType: string;
  executedBy: string;
  reason: string;
}

export const SEPARATE_PATH_JOB_TYPES: readonly SeparatePathDefinition[] = [
  {
    jobType: "outbox.dispatch",
    executedBy: "scheduler_outbox_sink",
    reason: "outbox drain runs via the scheduler sink (EventOutboxService), not as a NEXUS job",
  },
  {
    jobType: "nexus.due_missions",
    executedBy: "scheduler_mission_submit",
    reason: "mission dispatch is owned by the TS scheduler submit path, not as a NEXUS job",
  },
  {
    jobType: "payment.webhook-intake",
    executedBy: "http_webhook_ingress",
    reason: "webhook intake is an HTTP ingress route, not a worker job",
  },
];

const gate = (
  jobType: string,
  gateClass: JobGateClass,
  transportId: string | null,
  credentialEnvNames: readonly string[],
  costClass: "zero_cost" | "prepaid_budgeted",
  sandboxAction: string,
  commissioningAction: string,
  extra: Partial<Pick<JobGateDefinition, "requiresConsentRef" | "requiresSentinelEvidence">> = {},
): JobGateDefinition => ({
  jobType,
  gateClass,
  transportId,
  credentialEnvNames,
  requiresApproval: gateClass !== "transport",
  requiresConsentRef: extra.requiresConsentRef ?? false,
  requiresSentinelEvidence: extra.requiresSentinelEvidence ?? false,
  costClass,
  sandboxAction,
  commissioningAction,
});

export const JOB_GATE_REGISTRY: readonly JobGateDefinition[] = [
  // --- Transport not commissioned (no owner approval needed to run) ---
  gate("ghl.sync", "transport", "ghl", ["GHL_API_KEY", "GHL_LOCATION_ID"], "zero_cost",
    "reconcile local integration_sync_mappings and record sync evidence; no GHL call",
    "store GHL_API_KEY + GHL_LOCATION_ID, pass the GHL roundtrip harness with readback, wire the GHL transport into the worker"),
  gate("commercial.crm-upsert", "transport", "ghl", ["GHL_API_KEY", "GHL_LOCATION_ID"], "zero_cost",
    "stage the CRM upsert in integration_sync_mappings and record evidence; no GHL call",
    "store GHL_API_KEY + GHL_LOCATION_ID, pass the GHL roundtrip harness with readback, wire the GHL transport into the worker"),
  gate("content.planning", "transport", "model_gateway", ["OMNIROUTE_API_KEY"], "prepaid_budgeted",
    "build a deterministic draft content plan from DB state and record it as evidence; no model call",
    "commission OmniRoute free-first catalog (exact Qwen4 rules) or store OMNIROUTE_API_KEY and pass the model roundtrip harness"),
  gate("marketing.content-strategy", "transport", "model_gateway", ["OMNIROUTE_API_KEY"], "prepaid_budgeted",
    "build a deterministic content-strategy brief from DB state and record evidence; no model call",
    "commission OmniRoute free-first catalog (exact Qwen4 rules) or store OMNIROUTE_API_KEY and pass the model roundtrip harness"),
  gate("youtube.analytics", "transport", "youtube", ["YOUTUBE_API_KEY"], "zero_cost",
    "aggregate verified YouTube plan metrics already in DB and record evidence; no YouTube call",
    "store YOUTUBE_API_KEY (or OAuth tokens), pass the YouTube roundtrip harness with readback, wire the transport into the worker"),
  gate("youtube.channel-intelligence", "transport", "youtube", ["YOUTUBE_API_KEY"], "zero_cost",
    "aggregate verified channel metrics already in DB and record evidence; no YouTube call",
    "store YOUTUBE_API_KEY (or OAuth tokens), pass the YouTube roundtrip harness with readback, wire the transport into the worker"),
  gate("market.intelligence", "transport", "market_data", ["APIFY_API_TOKEN"], "prepaid_budgeted",
    "score existing commercial_opportunities from DB evidence only and record the review; no external fetch",
    "commission an authorized market-data source (e.g. store APIFY_API_TOKEN with approved actors) and pass its roundtrip harness"),
  gate("commercial.prospect-discovery", "transport", "external_source", ["APIFY_API_TOKEN"], "prepaid_budgeted",
    "review existing prospect_businesses with suppression applied; no external discovery",
    "commission an authorized, consent-compliant prospect source and pass its roundtrip harness; outbound stays off"),
  gate("revenue.market-opportunity-discovery", "transport", "market_data", ["APIFY_API_TOKEN"], "prepaid_budgeted",
    "score existing revenue opportunities from DB evidence only; no external fetch",
    "commission an authorized market-data source and pass its roundtrip harness"),
  gate("revenue.business-discovery", "transport", "external_source", ["APIFY_API_TOKEN"], "prepaid_budgeted",
    "review existing venture proposals from DB evidence only; no external discovery",
    "commission an authorized business-discovery source and pass its roundtrip harness"),
  gate("backup.verification", "transport", "backup_bundle", [], "zero_cost",
    "verify backup evidence records in DB and enqueue a verification event; no bundle read",
    "configure the offline backup bundle path for the worker and run the restore drill"),
  gate("system.backup-verification", "transport", "backup_bundle", [], "zero_cost",
    "verify backup evidence records in DB and enqueue a verification event; no bundle read",
    "configure the offline backup bundle path for the worker and run the restore drill"),
  gate("skills.regression", "transport", "skill_runner", [], "zero_cost",
    "inventory skill_packages/evaluation runs in DB and record the regression review; no skill execution",
    "commission the isolated skill regression runner in the worker"),
  gate("webhooks.reconciliation", "transport", "webhook_provider", ["STRIPE_WEBHOOK_SECRET"], "zero_cost",
    "reconcile webhook_receipts already in DB and record gaps; no provider call",
    "store provider webhook secrets and pass the webhook roundtrip harness with readback"),

  // --- Approval + transport ---
  gate("social.publishing", "approval_and_transport", "social", [], "zero_cost",
    "verify the approved publication_schedule row and record a sandbox publish receipt; nothing is posted",
    "record owner approval per post and commission the social publishing transport (Meta) with readback"),
  gate("creative.image-generation", "approval_and_transport", "image_model", ["OPENAI_API_KEY"], "prepaid_budgeted",
    "record the approved image brief as a media_generation_jobs sandbox entry; no image generated",
    "record owner approval and commission a verified image model catalog within the USD 5/day prepaid ceiling"),
  gate("creative.video-generation", "approval_and_transport", "ltx_video", ["LTX_API_KEY"], "prepaid_budgeted",
    "record the approved video brief as a media_generation_jobs sandbox entry; no video generated",
    "record owner approval, store LTX_API_KEY, pass the LTX roundtrip harness within the USD 5/day prepaid ceiling"),
  gate("youtube.postproduction", "approval_and_transport", "media_pipeline", ["LTX_API_KEY"], "prepaid_budgeted",
    "verify plan rights/stage in DB and record a sandbox postproduction manifest; no render, no upload",
    "record owner approval and commission the media pipeline transport with readback"),
  gate("revenue.authorized-delivery", "approval_and_transport", "hermes", ["HERMES_WEBHOOK_URL"], "zero_cost",
    "verify payment + delivery record in DB and enqueue a sandbox delivery manifest; nothing sent",
    "record owner approval and commission the Hermes delivery transport with readback"),
  gate("revenue.customer-delivery", "approval_and_transport", "hermes", ["HERMES_WEBHOOK_URL"], "zero_cost",
    "verify payment + delivery record in DB and enqueue a sandbox delivery manifest; nothing sent",
    "record owner approval and commission the Hermes delivery transport with readback"),
  gate("revenue.private-presentation", "approval_and_transport", "hermes", ["HERMES_WEBHOOK_URL"], "zero_cost",
    "record the approved presentation manifest as evidence; nothing sent",
    "record owner approval and commission the Hermes delivery transport with readback"),
  gate("commercial.proposal-generation", "approval_and_transport", "model_gateway", ["OMNIROUTE_API_KEY"], "prepaid_budgeted",
    "assemble a deterministic proposal draft from sales_proposals/offers in DB; no model call, nothing sent",
    "record owner approval and commission the model gateway catalog (OmniRoute free-first)"),
  gate("revenue.proposal-generation", "approval_and_transport", "model_gateway", ["OMNIROUTE_API_KEY"], "prepaid_budgeted",
    "assemble a deterministic proposal draft from DB state; no model call, nothing sent",
    "record owner approval and commission the model gateway catalog (OmniRoute free-first)"),
  gate("revenue.creative-preview", "approval_and_transport", "model_gateway", ["OMNIROUTE_API_KEY"], "prepaid_budgeted",
    "record the approved creative preview brief from creative_previews in DB; no generation",
    "record owner approval and commission the model gateway catalog (OmniRoute free-first)"),
  gate("revenue.follow-up-review", "approval_and_transport", "hermes", ["HERMES_WEBHOOK_URL"], "zero_cost",
    "prepare the follow-up review from DB with suppression/consent checks; nothing sent",
    "record owner approval, verify consent/suppression, and commission the Hermes transport; outbound stays off until then"),
  gate("executive.approval-escalation", "approval_and_transport", "hermes", ["HERMES_WEBHOOK_URL"], "zero_cost",
    "record the escalation evidence and enqueue an owner-escalation event; nothing sent externally",
    "record owner approval and commission the Hermes transport with readback"),
  gate("payment.refund-review", "approval_and_transport", "stripe", ["STRIPE_SECRET_KEY"], "zero_cost",
    "assemble the refund review from verified ledger rows in DB; no refund issued",
    "record owner approval, store STRIPE_SECRET_KEY (test-mode first), pass the Stripe roundtrip harness"),
  gate("payment.dispute-review", "approval_and_transport", "stripe", ["STRIPE_SECRET_KEY"], "zero_cost",
    "assemble the dispute review from verified ledger rows in DB; no dispute response submitted",
    "record owner approval, store STRIPE_SECRET_KEY (test-mode first), pass the Stripe roundtrip harness"),

  // --- Approval only (internal action once approved) ---
  gate("operations.skill-creation", "approval", null, [], "zero_cost",
    "record the approved skill-creation proposal as evidence; no skill activated",
    "record owner approval bound to the skill proposal scope"),
  gate("engineering.release-certification", "approval", null, [], "zero_cost",
    "record the certification evidence bundle; certification itself stays with independent SENTINEL",
    "record owner approval plus independent SENTINEL evidence reference",
    { requiresSentinelEvidence: true }),
  gate("revenue.strategy-improvement", "approval", null, [], "zero_cost",
    "record the approved strategy change as evidence; no strategy applied automatically",
    "record owner approval bound to the exact strategy change scope"),
  gate("revenue.subscription-opportunity", "approval", null, [], "zero_cost",
    "record the approved subscription opportunity review; no offer sent",
    "record owner approval bound to the subscription offer scope"),
  gate("revenue.portfolio-authorization", "approval", null, [], "zero_cost",
    "record the portfolio authorization evidence; no portfolio item published",
    "record explicit customer consent reference plus owner approval",
    { requiresConsentRef: true }),
];

export const GATED_JOB_TYPES: ReadonlySet<string> = new Set(
  JOB_GATE_REGISTRY.map((entry) => entry.jobType),
);

export const JOB_GATES_BY_TYPE: ReadonlyMap<string, JobGateDefinition> = new Map(
  JOB_GATE_REGISTRY.map((entry) => [entry.jobType, entry]),
);

export const SEPARATE_PATH_BY_TYPE: ReadonlyMap<string, SeparatePathDefinition> = new Map(
  SEPARATE_PATH_JOB_TYPES.map((entry) => [entry.jobType, entry]),
);

/**
 * Handler-depth audit of the 69 directly executable handlers (2026-12-22).
 * "completes_action": performs the named internal action (DB mutation,
 * recovery, verification, or the exact computation the name promises).
 * "durable_review": inspect/report by design, but now persists a durable
 * evidence record (audit log + outbox event) so the review itself is a
 * completed, traceable internal action; externalActionTaken stays false.
 * No handler claims an external action it did not take.
 */
export type HandlerDepthClass = "completes_action" | "durable_review";

export const HANDLER_DEPTH_AUDIT: Readonly<Record<string, HandlerDepthClass>> = {
  "system.diagnostic.ping": "completes_action",
  "wealth.weekly_review": "durable_review",
  "apex.weekly_review": "durable_review",
  "apex.morning_briefing": "durable_review",
  "apex.evening_review": "durable_review",
  "executive.morning-briefing": "durable_review",
  "executive.evening-review": "durable_review",
  "revenue.daily-review": "durable_review",
  "revenue.pipeline_health_check": "durable_review",
  "sales.pipeline_inspection": "durable_review",
  "system.health-check": "durable_review",
  "providers.health": "durable_review",
  "worker.heartbeat": "durable_review",
  "finance.daily_reconciliation": "completes_action",
  "finance.reconciliation": "completes_action",
  "finance.daily-reconciliation": "completes_action",
  "finance.budget-monitoring": "durable_review",
  "finance.profitability_analysis": "completes_action",
  "finance.unknown-cost-recovery": "completes_action",
  "revenue.unit-economics": "completes_action",
  "revenue.payment-reconciliation": "completes_action",
  "memory.hygiene_sweep": "completes_action",
  "memory.expiration_sweep": "completes_action",
  "knowledge.freshness": "durable_review",
  "nexus.failed_job_recovery": "completes_action",
  "system.worker-recovery": "completes_action",
  "system.scheduler-recovery": "completes_action",
  "sandbox.scenario": "completes_action",
  "commerce.fulfillment_recovery": "completes_action",
  "customer.delivery": "completes_action",
  "fulfillment.digital-product": "completes_action",
  "inbox.urgent_triage": "completes_action",
  "operations.inbox-review": "completes_action",
  "sentinel.integrity_audit": "completes_action",
  "youtube.production_pipeline_tick": "completes_action",
  "youtube.performance-deep-dive": "durable_review",
  "social.distribution_reconcile": "completes_action",
  "learning.experiment_evaluate": "completes_action",
  "revenue.experiment-review": "completes_action",
  "hermes.session_checkpoint": "completes_action",
  "commercial.prospect-qualification": "durable_review",
  "revenue.prospect-normalization": "durable_review",
  "revenue.prospect-qualification": "durable_review",
  "revenue.brand-intelligence-pack": "durable_review",
  "revenue.acquisition-business-case": "durable_review",
  "revenue.preview-quality-review": "durable_review",
  "revenue.quality-certification": "durable_review",
  "product.quality-certification": "durable_review",
  "creative.semantic-inspection": "durable_review",
  "revenue.communication-eligibility": "durable_review",
  "revenue.outreach-draft": "durable_review",
  "revenue.response-classification": "durable_review",
  "revenue.discovery-call-preparation": "durable_review",
  "revenue.discovery-call-analysis": "durable_review",
  "revenue.offer-selection": "durable_review",
  "revenue.checkout-preparation": "durable_review",
  "revenue.paid-production-activation": "durable_review",
  "revenue.production-mission": "durable_review",
  "revenue.revision-management": "durable_review",
  "revenue.customer-feedback": "durable_review",
  "revenue.repeat-order-review": "durable_review",
  "revenue.referral-management": "durable_review",
  "revenue.seven-day-pilot-review": "durable_review",
  "payment.verification": "durable_review",
  "product.opportunity-discovery": "durable_review",
  "commercial.opportunity-review": "durable_review",
  "commercial.client-onboarding": "durable_review",
  "operations.skill-certification": "durable_review",
  "operations.automation-roi-review": "completes_action",
};
