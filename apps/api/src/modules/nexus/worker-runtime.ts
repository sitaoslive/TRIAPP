import type { DatabaseClient } from "../../db/types.js";
import type { Logger } from "../../logging/logger.js";
import { AGENT_MISSION_JOB_TYPE, type NexusOrchestrator } from "./nexus-orchestrator.js";

export class BlockedJobError extends Error {
  public readonly code: string;
  public constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "BlockedJobError";
  }
}

export interface NexusHandlerJob {
  id: string;
  workspaceId: string;
  jobType: string;
  payload: Record<string, unknown>;
  attempt: number;
  estimatedCostCents: number;
  workerId?: string;
}

export type NexusJobHandler = (job: NexusHandlerJob) => Promise<{
  result: Record<string, unknown>;
  actualCostCents?: number;
}>;

export type NexusTickOutcome = {
  outcome: "idle" | "completed" | "failed" | "retry_scheduled" | "blocked";
  jobId: string | null;
  jobType?: string;
  reason?: string;
  attempt?: number;
  nextAttemptAt?: string | null;
};


/**
 * P0-10 external-mutation retry policy. A job declares an external side
 * effect via payload.externalMutation / externalSideEffect /
 * sideEffectPolicy="external_mutation". After an ambiguous failure (or on
 * any retry attempt) the mutation may already have been applied provider-
 * side, so blind retry is forbidden: execution may only proceed when
 * payload.reconciliation.state === "verified_not_applied" (provider readback
 * proved nothing was applied). "verified_applied" also blocks re-execution;
 * that job needs completion reconciliation, not a second mutation.
 */
export type ExternalMutationReconciliationState =
  | "verified_not_applied"
  | "verified_applied"
  | "unknown";

export function isExternalMutationPayload(payload: Record<string, unknown>): boolean {
  return payload.externalMutation === true
    || payload.externalSideEffect === true
    || payload.sideEffectPolicy === "external_mutation";
}

export function externalMutationReconciliationState(
  payload: Record<string, unknown>,
): ExternalMutationReconciliationState {
  const rec = payload.reconciliation;
  if (rec !== null && typeof rec === "object" && !Array.isArray(rec)) {
    const state = (rec as Record<string, unknown>).state;
    if (state === "verified_not_applied" || state === "verified_applied") return state;
  }
  return "unknown";
}

/** True when a retry must wait for reconciliation evidence (fail closed). */
export function requiresReconciliationBeforeRetry(
  payload: Record<string, unknown>,
  attempt: number,
): boolean {
  return attempt > 1
    && isExternalMutationPayload(payload)
    && externalMutationReconciliationState(payload) !== "verified_not_applied";
}

/** Bounded NEXUS worker tick (D-001): heartbeat, lease, handler, retry/DLQ. */
export class NexusWorkerRuntime {
  private readonly nexus: NexusOrchestrator;
  private readonly handlers: Map<string, NexusJobHandler>;
  private readonly logger: Logger | undefined;
  private readonly allowAgentMissionSteps: boolean;
  private readonly alertHook: ((kind: string, detail: Record<string, unknown>) => void) | undefined;

  public constructor(deps: {
    nexus: NexusOrchestrator;
    handlers: Record<string, NexusJobHandler>;
    logger?: Logger;
    allowAgentMissionSteps?: boolean;
    alertHook?: (kind: string, detail: Record<string, unknown>) => void;
  }) {
    this.nexus = deps.nexus;
    this.handlers = new Map(Object.entries(deps.handlers));
    this.logger = deps.logger;
    this.allowAgentMissionSteps = deps.allowAgentMissionSteps === true && this.handlers.has(AGENT_MISSION_JOB_TYPE);
    this.alertHook = deps.alertHook;
  }

  public listHandlers(): string[] {
    return [...this.handlers.keys()].sort();
  }

  public async processNextJob(params: {
    workspaceId: string;
    workerId: string;
    maxAttempts?: number;
    leaseSeconds?: number;
    now?: Date;
    correlationId?: string;
  }): Promise<NexusTickOutcome> {
    const now = params.now ?? new Date();
    await this.nexus.recordHeartbeat({
      workerId: params.workerId, workspaceId: params.workspaceId, status: "healthy", now,
    });
    // P0-10: background execution honours the same halt controls as direct
    // API submission and scheduler enqueue. Checked before leasing so a
    // halted job stays pending (not failed/dead-lettered) for resume.
    try {
      await this.nexus.assertExecutionNotHalted(params.workspaceId);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "EMERGENCY_HALT_ACTIVE") {
        this.alertHook?.("nexus_emergency_halt", { workspaceId: params.workspaceId });
        return { outcome: "blocked", jobId: null, reason: "EMERGENCY_HALT_ACTIVE" };
      }
      throw error;
    }
    const job = await this.nexus.leaseNextJob(
      params.workspaceId, params.workerId, params.leaseSeconds ?? 60, now, this.allowAgentMissionSteps);
    if (!job) return { outcome: "idle", jobId: null };
    const leaseOwner = job.leasedBy ?? params.workerId;
    const match = /^(?:dead_letter:)?attempt:(\d+)\//.exec(job.lastError ?? "");
    const attempt = match ? Number(match[1]) + 1 : 1;
    const handler = this.handlers.get(job.jobType);
    if (!handler) {
      await this.nexus.failJob({
        workspaceId: params.workspaceId, jobId: job.id, workerId: leaseOwner,
        errorMessage: `UNSUPPORTED_JOB_TYPE: no registered handler for ${job.jobType}`,
        attempt, now,
      });
      this.alertHook?.("nexus_unsupported_job_type", { jobId: job.id, jobType: job.jobType });
      return { outcome: "blocked", jobId: job.id, jobType: job.jobType, reason: "UNSUPPORTED_JOB_TYPE", attempt };
    }
    let payload: Record<string, unknown>;
    try {
      const parsed = JSON.parse(job.payloadJson) as unknown;
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("payload is not an object");
      }
      payload = parsed as Record<string, unknown>;
    } catch {
      // Corrupt payload must never reach a handler as a silent {} (P0-10).
      await this.nexus.failJob({
        workspaceId: params.workspaceId, jobId: job.id, workerId: leaseOwner,
        errorMessage: "INVALID_PAYLOAD: job payloadJson is not a JSON object",
        attempt, now,
      });
      return { outcome: "blocked", jobId: job.id, jobType: job.jobType, reason: "INVALID_PAYLOAD", attempt };
    }
    if (requiresReconciliationBeforeRetry(payload, attempt)) {
      const state = externalMutationReconciliationState(payload);
      await this.nexus.failJob({
        workspaceId: params.workspaceId, jobId: job.id, workerId: leaseOwner,
        errorMessage: `RECONCILIATION_REQUIRED: external mutation retry blocked; reconciliation state=${state}; provider readback must prove verified_not_applied before retry`,
        attempt, now,
      });
      this.alertHook?.("nexus_reconciliation_required", { jobId: job.id, jobType: job.jobType, attempt, state });
      return { outcome: "blocked", jobId: job.id, jobType: job.jobType, reason: "RECONCILIATION_REQUIRED", attempt };
    }
    try {
      await this.nexus.extendLease({
        workspaceId: params.workspaceId, jobId: job.id, workerId: leaseOwner,
        leaseSeconds: job.jobType === AGENT_MISSION_JOB_TYPE ? 180 : params.leaseSeconds ?? 60, now,
      });
      const { result, actualCostCents } = await handler({
        id: job.id, workspaceId: job.workspaceId, jobType: job.jobType,
        payload, attempt, estimatedCostCents: job.estimatedCostCents, workerId: leaseOwner,
      });
      if (job.estimatedCostCents > 0 && actualCostCents === undefined) {
        throw new BlockedJobError("UNKNOWN_COST_BLOCKED", "Paid handler must report actualCostCents");
      }
      if (actualCostCents !== undefined
        && (!Number.isInteger(actualCostCents) || actualCostCents < 0 || actualCostCents > job.estimatedCostCents)) {
        throw new BlockedJobError("COST_SETTLEMENT_BLOCKED", "actualCostCents outside 0..estimated");
      }
      await this.nexus.completeJob({
        workspaceId: params.workspaceId, jobId: job.id, workerId: leaseOwner, result,
        ...(actualCostCents !== undefined ? { actualCostCents } : {}), now: job.jobType === AGENT_MISSION_JOB_TYPE ? new Date() : now,
      });
      this.logger?.info("nexus_job_completed", { correlationId: params.correlationId,
        jobId: job.id, jobType: job.jobType, attempt });
      return { outcome: "completed", jobId: job.id, jobType: job.jobType, attempt };
    } catch (error) {
      if (error instanceof BlockedJobError) {
        await this.nexus.failJob({
          workspaceId: params.workspaceId, jobId: job.id, workerId: leaseOwner,
          errorMessage: `${error.code}: ${error.message}`, attempt, now,
        });
        return { outcome: "blocked", jobId: job.id, jobType: job.jobType, reason: error.code, attempt };
      }
      if (isExternalMutationPayload(payload)
        && externalMutationReconciliationState(payload) !== "verified_not_applied") {
        // Ambiguous external mutation: the provider may have applied it.
        // No automatic retry is scheduled; reconciliation state is required.
        await this.nexus.failJob({
          workspaceId: params.workspaceId, jobId: job.id, workerId: leaseOwner,
          errorMessage: `RECONCILIATION_REQUIRED: external mutation failed ambiguously (${error instanceof Error ? error.message : String(error)}); retry requires reconciliation.state=verified_not_applied from provider readback`,
          attempt, now,
        });
        this.alertHook?.("nexus_reconciliation_required", { jobId: job.id, jobType: job.jobType, attempt });
        return { outcome: "blocked", jobId: job.id, jobType: job.jobType, reason: "RECONCILIATION_REQUIRED", attempt };
      }
      const failure = await this.nexus.failJob({
        workspaceId: params.workspaceId, jobId: job.id, workerId: leaseOwner,
        errorMessage: error instanceof Error ? error.message : String(error),
        retryable: true, attempt,
        ...(params.maxAttempts !== undefined ? { maxAttempts: params.maxAttempts } : {}), now,
      });
      if (!failure.retryScheduled) {
        this.alertHook?.("nexus_job_dead_letter", { jobId: job.id, jobType: job.jobType, attempt });
      }
      return {
        outcome: failure.retryScheduled ? "retry_scheduled" : "failed",
        jobId: job.id, jobType: job.jobType,
        reason: failure.retryScheduled ? "HANDLER_ERROR" : "DEAD_LETTER",
        attempt, nextAttemptAt: failure.nextAttemptAt,
      };
    }
  }

  /** Bounded multi-job tick; stops on idle. */
  public async processBatch(params: {
    workspaceId: string; workerId: string; maxJobs?: number; now?: Date; correlationId?: string;
  }): Promise<NexusTickOutcome[]> {
    const maxJobs = Math.max(1, Math.min(params.maxJobs ?? 10, 100));
    const outcomes: NexusTickOutcome[] = [];
    for (let i = 0; i < maxJobs; i += 1) {
      const outcome = await this.processNextJob(params);
      outcomes.push(outcome);
      if (outcome.outcome === "idle" || outcome.reason === "EMERGENCY_HALT_ACTIVE") break;
    }
    return outcomes;
  }
}

/**
 * Handler coverage registry (B-015/B-016). Every catalog workflow/schedule
 * job type maps to either a real deterministic handler or an explicitly
 * blocked handler with a machine-readable reason. Nothing is fake-executed:
 * blocked handlers throw BlockedJobError and the job ends `blocked`.
 */
export const BLOCKED_JOB_TYPES: Readonly<Record<string, string>> = {
  "ghl.sync": "GHL transport not configured in NEXUS worker",
  "commercial.crm-upsert": "GHL transport not configured in NEXUS worker",
  "content.planning": "model gateway catalog not configured for content planning",
  "marketing.content-strategy": "model gateway catalog not configured for content strategy",
  "social.publishing": "social publishing requires owner approval + verified transport",
  "youtube.analytics": "YouTube analytics transport not configured",
  "youtube.channel-intelligence": "YouTube analytics transport not configured",
  "market.intelligence": "market data/model transport not configured",
  "commercial.prospect-discovery": "prospect discovery requires an authorized external source transport",
  "revenue.market-opportunity-discovery": "market data/model transport not configured",
  "revenue.business-discovery": "business discovery requires an authorized external source transport",
  "backup.verification": "backup bundle path not configured in worker",
  "system.backup-verification": "backup bundle path not configured in worker",
  "skills.regression": "skill regression runner not configured in worker",
  "webhooks.reconciliation": "provider webhook reconciliation transport not configured",
  "payment.webhook-intake": "webhook intake is an HTTP ingress, not a worker job",
  "outbox.dispatch": "outbox drain runs via scheduler sink, not as a job",
  "nexus.due_missions": "mission dispatch is owned by the TS scheduler submit path",
  "creative.image-generation": "image generation requires owner approval + verified model catalog",
  "creative.video-generation": "video generation requires owner approval + verified model catalog",
  "youtube.postproduction": "postproduction requires owner approval + media pipeline transport",
  "revenue.authorized-delivery": "external delivery requires owner approval + verified Hermes transport",
  "revenue.customer-delivery": "external delivery requires owner approval + verified Hermes transport",
  "revenue.private-presentation": "external presentation delivery requires owner approval + verified transport",
  "commercial.proposal-generation": "proposal generation requires owner approval + model catalog",
  "revenue.proposal-generation": "proposal generation requires owner approval + model catalog",
  "revenue.creative-preview": "creative preview requires owner approval + model catalog",
  "operations.skill-creation": "skill creation requires owner approval",
  "engineering.release-certification": "release certification requires owner approval + independent SENTINEL",
  "revenue.strategy-improvement": "strategy changes require owner approval",
  "revenue.follow-up-review": "external follow-up requires owner approval + verified transport",
  "revenue.subscription-opportunity": "subscription offers require owner approval",
  "revenue.portfolio-authorization": "portfolio use requires explicit customer consent + owner approval",
  "executive.approval-escalation": "approval escalation delivery requires owner approval + verified transport",
  "payment.refund-review": "refunds require owner approval + payment processor transport",
  "payment.dispute-review": "dispute handling requires owner approval + payment processor transport",
};

const REAL_HANDLER_TYPES = [
  "system.diagnostic.ping", "wealth.weekly_review", "apex.weekly_review",
  "apex.morning_briefing", "apex.evening_review", "executive.morning-briefing",
  "executive.evening-review", "revenue.daily-review", "revenue.pipeline_health_check",
  "sales.pipeline_inspection", "system.health-check", "providers.health",
  "worker.heartbeat", "finance.daily_reconciliation", "finance.reconciliation",
  "finance.daily-reconciliation", "finance.budget-monitoring",
  "finance.profitability_analysis", "finance.unknown-cost-recovery",
  "revenue.unit-economics", "revenue.payment-reconciliation",
  "memory.hygiene_sweep", "memory.expiration_sweep", "knowledge.freshness",
  "nexus.failed_job_recovery", "system.worker-recovery", "system.scheduler-recovery",
  "sandbox.scenario", "commerce.fulfillment_recovery", "customer.delivery",
  "fulfillment.digital-product", "inbox.urgent_triage", "operations.inbox-review",
  "sentinel.integrity_audit", "youtube.production_pipeline_tick",
  "youtube.performance-deep-dive", "social.distribution_reconcile",
  "learning.experiment_evaluate", "revenue.experiment-review",
  "hermes.session_checkpoint", "commercial.prospect-qualification",
  "revenue.prospect-normalization", "revenue.prospect-qualification",
  "revenue.brand-intelligence-pack", "revenue.acquisition-business-case",
  "revenue.preview-quality-review", "revenue.quality-certification",
  "product.quality-certification", "creative.semantic-inspection",
  "revenue.communication-eligibility", "revenue.outreach-draft",
  "revenue.response-classification", "revenue.discovery-call-preparation",
  "revenue.discovery-call-analysis", "revenue.offer-selection",
  "revenue.checkout-preparation", "revenue.paid-production-activation",
  "revenue.production-mission", "revenue.revision-management",
  "revenue.customer-feedback", "revenue.repeat-order-review",
  "revenue.referral-management", "revenue.seven-day-pilot-review",
  "payment.verification", "product.opportunity-discovery",
  "commercial.opportunity-review", "commercial.client-onboarding",
  "operations.skill-certification", "operations.automation-roi-review",
] as const;

export const EXECUTABLE_JOB_TYPES: ReadonlySet<string> = new Set(REAL_HANDLER_TYPES);
export const REGISTERED_JOB_TYPES: ReadonlySet<string> = new Set([
  ...REAL_HANDLER_TYPES, ...Object.keys(BLOCKED_JOB_TYPES),
]);

/** Real deterministic TS handlers backed by DB state; external work blocked. */
export function buildNexusHandlers(db: DatabaseClient): Record<string, NexusJobHandler> {
  const count = async (sql: string, params: unknown[]): Promise<number> => {
    const res = await db.query<{ c: number | string }>(sql, params as never[]);
    return Number(res.rows[0]?.c ?? 0);
  };
  const one = async <T extends Record<string, unknown>>(sql: string, params: unknown[]): Promise<T | null> => {
    const res = await db.query<T>(sql, params as never[]);
    return res.rows[0] ?? null;
  };
  const enqueue = async (job: NexusHandlerJob, eventType: string, payload: Record<string, unknown>): Promise<string> => {
    const eventId = `${eventType}:${job.id}`;
    const now = new Date().toISOString();
    await db.query(
      `INSERT INTO event_outbox (event_id, workspace_id, event_type, payload_json, status, attempts, max_attempts, next_attempt_at, last_error, created_at, updated_at)
       VALUES ($1,$2,$3,$4,'pending',0,5,$5,NULL,$5,$5) ON CONFLICT (event_id) DO NOTHING`,
      [eventId, job.workspaceId, eventType,
       JSON.stringify({ schemaVersion: 1, eventId, workspaceId: job.workspaceId, eventType, occurredAt: now, payload }),
       now]);
    return eventId;
  };
  const snapshot = async (workspaceId: string) => ({
    verifiedCollectedRevenueCents: await count(
      "SELECT COALESCE(SUM(amount_cents),0) AS c FROM financial_transactions WHERE workspace_id=$1 AND category='collected_revenue' AND verified=1",
      [workspaceId]),
    paidOrders: await count(
      "SELECT COUNT(*) AS c FROM orders WHERE workspace_id=$1 AND status IN ('payment_verified','fulfilled')", [workspaceId]),
    qualifiedLeads: await count(
      "SELECT COUNT(*) AS c FROM sales_leads WHERE workspace_id=$1 AND stage IN ('qualified','proposal_prepared','contacted','booked')", [workspaceId]),
    pendingApprovals: await count(
      "SELECT COUNT(*) AS c FROM approval_requests WHERE workspace_id=$1 AND status='pending'", [workspaceId]),
    failedJobs: await count(
      "SELECT COUNT(*) AS c FROM nexus_jobs WHERE workspace_id=$1 AND status='failed'", [workspaceId]),
    deadLetterEvents: await count(
      "SELECT COUNT(*) AS c FROM event_outbox WHERE workspace_id=$1 AND status='dead_letter'", [workspaceId]),
  });
  const snapHandler = (status: string): NexusJobHandler => async (job) => ({
    result: { ok: true, status, workspaceId: job.workspaceId, ...(await snapshot(job.workspaceId)) },
    actualCostCents: 0,
  });
  const reviewHandler = (status: string, extra?: (job: NexusHandlerJob) => Promise<Record<string, unknown>>): NexusJobHandler =>
    async (job) => ({
      result: { ok: true, status, workspaceId: job.workspaceId,
        reviewOnly: true, externalActionTaken: false, ...(await snapshot(job.workspaceId)),
        ...(extra ? await extra(job) : {}) },
      actualCostCents: 0,
    });

  const fulfillment: NexusJobHandler = async (job) => {
    const orderId = String(job.payload.orderId ?? "").trim();
    if (!orderId) throw new BlockedJobError("VALIDATION_ERROR", `${job.jobType} requires payload.orderId`);
    const order = await one<{ id: string; customer_ref: string; status: string }>(
      "SELECT id, customer_ref, status FROM orders WHERE id=$1 AND workspace_id=$2", [orderId, job.workspaceId]);
    if (!order) throw new BlockedJobError("ORDER_NOT_FOUND", `order ${orderId} not found in workspace`);
    const delivery = await one<{ id: string; artifact_count: number | string }>(
      "SELECT id, artifact_count FROM delivery_records WHERE order_id=$1 AND workspace_id=$2", [orderId, job.workspaceId]);
    if (delivery) {
      return { result: { ok: true, status: "delivery_verified", orderId,
        deliveryRecordId: delivery.id, artifactCount: Number(delivery.artifact_count) }, actualCostCents: 0 };
    }
    if (!["payment_verified", "fulfilled"].includes(order.status)) {
      throw new BlockedJobError("PAYMENT_NOT_VERIFIED", `order status is ${order.status}; delivery blocked`);
    }
    const eventId = await enqueue(job, "fulfillment.delivery_required",
      { orderId, customerRef: order.customer_ref });
    return { result: { ok: true, status: "delivery_action_enqueued_not_delivered", orderId,
      outboxEventId: eventId, requiresArtifactChecksum: true }, actualCostCents: 0 };
  };

  const deliveryScan: NexusJobHandler = async (job) => {
    // Schedule form (no orderId): scan for paid-but-undelivered orders.
    if (String(job.payload.orderId ?? "").trim()) return fulfillment(job);
    const undelivered = await count(
      `SELECT COUNT(*) AS c FROM orders o WHERE o.workspace_id=$1
       AND o.status IN ('payment_verified','fulfilled')
       AND NOT EXISTS (SELECT 1 FROM delivery_records d WHERE d.order_id=o.id AND d.workspace_id=o.workspace_id)`,
      [job.workspaceId]);
    return { result: { ok: true, status: "delivery_scan_completed", paidUndeliveredOrders: undelivered,
      externalActionTaken: false }, actualCostCents: 0 };
  };

  const inbox: NexusJobHandler = async (job) => {
    const convId = String(job.payload.conversationId ?? "").trim();
    if (!convId) {
      const urgent = await count(
        "SELECT COUNT(*) AS c FROM customer_conversations WHERE workspace_id=$1 AND unread=1 AND urgency IN ('high','critical')",
        [job.workspaceId]);
      return { result: { ok: true, status: "inbox_scan_completed", urgentUnreadConversations: urgent,
        messageSent: false }, actualCostCents: 0 };
    }
    const conv = await one<{ id: string; intent: string; urgency: string; draft_reply: string | null }>(
      "SELECT id, intent, urgency, draft_reply FROM customer_conversations WHERE id=$1 AND workspace_id=$2",
      [convId, job.workspaceId]);
    if (!conv) throw new BlockedJobError("CONVERSATION_NOT_FOUND", `conversation ${convId} not found in workspace`);
    await db.query(
      "UPDATE customer_conversations SET approval_status='escalated', assigned_agent_id='hermes-triage', updated_at=$1 WHERE id=$2 AND workspace_id=$3",
      [new Date().toISOString(), convId, job.workspaceId]);
    const eventId = await enqueue(job, "inbox.owner_escalation_required",
      { conversationId: convId, intent: conv.intent, urgency: conv.urgency });
    return { result: { ok: true, status: "escalated_to_owner_no_message_sent", conversationId: convId,
      intent: conv.intent, urgency: conv.urgency, outboxEventId: eventId,
      existingDraftRequiresApproval: Boolean(conv.draft_reply) }, actualCostCents: 0 };
  };

  const financeRecon: NexusJobHandler = async (job) => {
    const held = await count(
      "SELECT COALESCE(SUM(reserved_cents),0) AS c FROM budget_reservations WHERE workspace_id=$1 AND status='held'", [job.workspaceId]);
    const settled = await count(
      "SELECT COALESCE(SUM(COALESCE(settled_cents,0)),0) AS c FROM budget_reservations WHERE workspace_id=$1 AND status='committed'", [job.workspaceId]);
    const staleHeld = await count(
      "SELECT COUNT(*) AS c FROM budget_reservations WHERE workspace_id=$1 AND status='held' AND created_at < $2",
      [job.workspaceId, new Date(Date.now() - 86400000).toISOString()]);
    return { result: { ok: true, status: "reconciled_from_db", workspaceId: job.workspaceId,
      heldCents: held, settledCents: settled, staleHeldReservations: staleHeld,
      dailyCeilingCents: 500, prepaidOnlyEnforced: true, ...(await snapshot(job.workspaceId)) },
      actualCostCents: 0 };
  };

  const unitEconomics: NexusJobHandler = async (job) => {
    const snap = await snapshot(job.workspaceId);
    const expenses = await count(
      "SELECT COALESCE(SUM(amount_cents),0) AS c FROM financial_transactions WHERE workspace_id=$1 AND category='operating_expense' AND verified=1",
      [job.workspaceId]);
    return { result: { ok: true, status: "unit_economics_from_verified_ledger", workspaceId: job.workspaceId,
      verifiedCollectedRevenueCents: snap.verifiedCollectedRevenueCents,
      verifiedOperatingExpenseCents: expenses,
      netVerifiedCents: snap.verifiedCollectedRevenueCents - expenses,
      paidOrders: snap.paidOrders,
      // CAC/ARPU are undefined (null), never fabricated, at zero customers.
      revenuePerPaidOrderCents: snap.paidOrders > 0
        ? Math.floor(snap.verifiedCollectedRevenueCents / snap.paidOrders) : null,
      cacCents: null }, actualCostCents: 0 };
  };

  const memoryHygiene: NexusJobHandler = async (job) => {
    const retentionDays = Number(job.payload.retentionDays ?? 90);
    if (!Number.isInteger(retentionDays) || retentionDays < 1) {
      throw new BlockedJobError("VALIDATION_ERROR", "retentionDays >= 1 required");
    }
    const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString();
    const rows = await db.query<{ id: string }>(
      `SELECT id FROM memory_records WHERE workspace_id=$1 AND archived=0
       AND sensitivity <> 'owner_private' AND created_at < $2 ORDER BY created_at ASC LIMIT 100`,
      [job.workspaceId, cutoff]);
    for (const row of rows.rows) {
      await db.query("UPDATE memory_records SET archived=1 WHERE id=$1 AND workspace_id=$2",
        [row.id, job.workspaceId]);
    }
    return { result: { ok: true, status: "expired_memories_archived", archivedCount: rows.rows.length,
      ownerPrivatePreserved: true, boundedLimit: 100 }, actualCostCents: 0 };
  };

  const knowledgeFreshness: NexusJobHandler = async (job) => {
    const staleDays = Number(job.payload.staleDays ?? 90);
    if (!Number.isInteger(staleDays) || staleDays < 1) {
      throw new BlockedJobError("VALIDATION_ERROR", "staleDays >= 1 required");
    }
    const cutoff = new Date(Date.now() - staleDays * 86400000).toISOString();
    const staleMemories = await count(
      "SELECT COUNT(*) AS c FROM memory_records WHERE workspace_id=$1 AND archived=0 AND created_at < $2",
      [job.workspaceId, cutoff]);
    const lowConfidence = await count(
      "SELECT COUNT(*) AS c FROM memory_records WHERE workspace_id=$1 AND archived=0 AND confidence < 0.5",
      [job.workspaceId]);
    const documents = await count(
      "SELECT COUNT(*) AS c FROM knowledge_documents WHERE workspace_id=$1", [job.workspaceId]);
    // Audit only: freshness sweep never silently deletes/archives knowledge.
    return { result: { ok: true, status: "knowledge_freshness_audited", staleMemories,
      lowConfidenceMemories: lowConfidence, knowledgeDocuments: documents,
      archivedCount: 0, requiresOwnerReview: staleMemories > 0 || lowConfidence > 0 },
      actualCostCents: 0 };
  };

  const recoverLeases: NexusJobHandler = async (job) => {
    const now = new Date();
    const rows = await db.query<{ id: string }>(
      `SELECT id FROM nexus_jobs WHERE workspace_id=$1 AND status='leased'
       AND lease_expires_at IS NOT NULL AND lease_expires_at <= $2 AND id <> $3 AND job_type <> $4 LIMIT 50`,
      [job.workspaceId, now.toISOString(), job.id, AGENT_MISSION_JOB_TYPE]);
    for (const row of rows.rows) {
      await db.query(
        "UPDATE nexus_jobs SET status='pending', leased_by=NULL, lease_expires_at=NULL, updated_at=$1 WHERE id=$2 AND workspace_id=$3 AND status='leased'",
        [now.toISOString(), row.id, job.workspaceId]);
    }
    return { result: { ok: true, status: "stale_leases_recovered", recoveredCount: rows.rows.length },
      actualCostCents: 0 };
  };

  const learningEvaluate: NexusJobHandler = async (job) => {
    const expId = String(job.payload.experimentId ?? "").trim();
    if (!expId) {
      const running = await count(
        "SELECT COUNT(*) AS c FROM experiments WHERE workspace_id=$1 AND status='running'", [job.workspaceId]);
      const concluded = await count(
        "SELECT COUNT(*) AS c FROM experiments WHERE workspace_id=$1 AND status='concluded'", [job.workspaceId]);
      return { result: { ok: true, status: "experiment_review_completed", runningExperiments: running,
        concludedExperiments: concluded, appliedAutomatically: false }, actualCostCents: 0 };
    }
    const row = await one<{ id: string; champion_score: number | string; challenger_score: number | string;
      sample_size: number | string; status: string }>(
      "SELECT id, champion_score, challenger_score, sample_size, status FROM experiments WHERE id=$1 AND workspace_id=$2",
      [expId, job.workspaceId]);
    if (!row) throw new BlockedJobError("EXPERIMENT_NOT_FOUND", `experiment ${expId} not found`);
    const sample = Number(row.sample_size);
    const champ = Number(row.champion_score);
    const chall = Number(row.challenger_score);
    let winner = "inconclusive";
    if (sample >= 20 && chall > champ * 1.05 && chall > champ) winner = "challenger";
    else if (sample >= 20 && champ >= chall) winner = "champion";
    return { result: { ok: true, status: "evaluated_not_applied_approval_required", experimentId: expId,
      computedWinner: winner, sampleSize: sample, dbStatus: row.status }, actualCostCents: 0 };
  };

  const prospectReview = (status: string): NexusJobHandler => reviewHandler(status, async (job) => ({
    prospects: await count("SELECT COUNT(*) AS c FROM prospect_businesses WHERE workspace_id=$1", [job.workspaceId]),
    suppressedProspects: await count(
      "SELECT COUNT(*) AS c FROM prospect_businesses WHERE workspace_id=$1 AND suppressed=1", [job.workspaceId]),
    tierAProspects: await count(
      "SELECT COUNT(*) AS c FROM prospect_businesses WHERE workspace_id=$1 AND qualification_tier='A' AND suppressed=0",
      [job.workspaceId]),
    optedOutLeads: await count(
      "SELECT COUNT(*) AS c FROM sales_leads WHERE workspace_id=$1 AND opted_out=1", [job.workspaceId]),
  }));

  const handlers: Record<string, NexusJobHandler> = {
    "system.diagnostic.ping": async (job) => ({
      result: { ok: true, status: "diagnostic_echo", echo: job.payload.echo ?? "pong", attempt: job.attempt },
      actualCostCents: 0,
    }),
    "wealth.weekly_review": snapHandler("snapshot_computed_from_db"),
    "apex.weekly_review": snapHandler("snapshot_computed_from_db"),
    "apex.morning_briefing": snapHandler("apex_snapshot_from_real_state"),
    "apex.evening_review": snapHandler("apex_snapshot_from_real_state"),
    "executive.morning-briefing": snapHandler("apex_snapshot_from_real_state"),
    "executive.evening-review": snapHandler("apex_snapshot_from_real_state"),
    "revenue.daily-review": snapHandler("apex_snapshot_from_real_state"),
    "revenue.pipeline_health_check": snapHandler("pipeline_snapshot_from_db"),
    "sales.pipeline_inspection": snapHandler("pipeline_snapshot_from_db"),
    "system.health-check": snapHandler("health_snapshot_from_db"),
    "providers.health": snapHandler("health_snapshot_from_db"),
    "worker.heartbeat": snapHandler("health_snapshot_from_db"),
    "finance.daily_reconciliation": financeRecon,
    "finance.reconciliation": financeRecon,
    "finance.daily-reconciliation": financeRecon,
    "finance.budget-monitoring": financeRecon,
    "finance.profitability_analysis": unitEconomics,
    "finance.unknown-cost-recovery": financeRecon,
    "revenue.unit-economics": unitEconomics,
    "revenue.payment-reconciliation": financeRecon,
    "payment.verification": reviewHandler("payment_verification_review_from_db", async (job) => ({
      verifiedPayments: await count(
        "SELECT COUNT(*) AS c FROM financial_transactions WHERE workspace_id=$1 AND category='collected_revenue' AND verified=1",
        [job.workspaceId]),
      unverifiedPayments: await count(
        "SELECT COUNT(*) AS c FROM financial_transactions WHERE workspace_id=$1 AND category='collected_revenue' AND verified=0",
        [job.workspaceId]),
    })),
    "memory.hygiene_sweep": memoryHygiene,
    "memory.expiration_sweep": memoryHygiene,
    "knowledge.freshness": knowledgeFreshness,
    "nexus.failed_job_recovery": recoverLeases,
    "system.worker-recovery": recoverLeases,
    "system.scheduler-recovery": recoverLeases,
    "sandbox.scenario": async (job) => {
      if (job.payload.synthetic !== true) {
        throw new BlockedJobError("SYNTHETIC_LABEL_REQUIRED", "sandbox requires payload.synthetic=true");
      }
      const visitors = Number(job.payload.visitors ?? 0);
      if (!Number.isInteger(visitors) || visitors < 0 || visitors > 100000) {
        throw new BlockedJobError("VALIDATION_ERROR", "visitors 0..100000");
      }
      return { result: { ok: true, status: "synthetic_scenario_computed", synthetic: true,
        label: "SANDBOX_SYNTHETIC_NOT_REVENUE", visitors, syntheticLeads: Math.floor(visitors / 10),
        revenueCents: 0, revenueUsd: 0 }, actualCostCents: 0 };
    },
    "commerce.fulfillment_recovery": fulfillment,
    "customer.delivery": deliveryScan,
    "fulfillment.digital-product": deliveryScan,
    "inbox.urgent_triage": inbox,
    "operations.inbox-review": inbox,
    "sentinel.integrity_audit": async (job) => {
      const target = String(job.payload.targetRef ?? "").trim();
      if (!target) throw new BlockedJobError("VALIDATION_ERROR", "sentinel.integrity_audit requires payload.targetRef");
      const { createHash } = await import("node:crypto");
      const evidence = createHash("sha256")
        .update(JSON.stringify({ jobId: job.id, workspaceId: job.workspaceId, targetRef: target, payload: job.payload }))
        .digest("hex");
      return { result: { ok: true, status: "evidence_prepared_requires_independent_sentinel", targetRef: target,
        evidenceSha256: evidence, independentVerificationClaimed: false }, actualCostCents: 0 };
    },
    "youtube.production_pipeline_tick": async (job) => {
      const planId = String(job.payload.planId ?? "").trim();
      if (!planId) throw new BlockedJobError("VALIDATION_ERROR", "youtube.production_pipeline_tick requires payload.planId");
      const plan = await one<{ id: string; stage: string; rights_validated: number | boolean;
        verified_ad_revenue_cents: number | string }>(
        "SELECT id, stage, rights_validated, verified_ad_revenue_cents FROM youtube_production_plans WHERE id=$1 AND workspace_id=$2",
        [planId, job.workspaceId]);
      if (!plan) throw new BlockedJobError("PLAN_NOT_FOUND", `youtube plan ${planId} not found in workspace`);
      if (!plan.rights_validated) throw new BlockedJobError("RIGHTS_NOT_VALIDATED", "asset-level rights_validated is false in DB");
      const eventId = await enqueue(job, "youtube.sentinel_review_required", { planId });
      return { result: { ok: true, status: "queued_for_sentinel_not_published", planId, stage: plan.stage,
        outboxEventId: eventId, verifiedAdRevenueCents: Number(plan.verified_ad_revenue_cents) }, actualCostCents: 0 };
    },
    "youtube.performance-deep-dive": reviewHandler("youtube_review_from_db", async (job) => ({
      productionPlans: await count(
        "SELECT COUNT(*) AS c FROM youtube_production_plans WHERE workspace_id=$1", [job.workspaceId]),
      verifiedAdRevenueCents: await count(
        "SELECT COALESCE(SUM(verified_ad_revenue_cents),0) AS c FROM youtube_production_plans WHERE workspace_id=$1",
        [job.workspaceId]),
      analyticsTransportConfigured: false,
    })),
    "social.distribution_reconcile": async (job) => {
      const postId = String(job.payload.postId ?? "").trim();
      const receipt = String(job.payload.platformReceiptId ?? "").trim();
      if (!postId) throw new BlockedJobError("VALIDATION_ERROR", "social.distribution_reconcile requires payload.postId");
      const row = await one<{ id: string; status: string; external_post_id: string | null; channel: string }>(
        "SELECT id, status, external_post_id, channel FROM publication_schedules WHERE workspace_id=$1 AND (id=$2 OR external_post_id=$2)",
        [job.workspaceId, postId]);
      if (!row) throw new BlockedJobError("PUBLICATION_NOT_FOUND", `publication ${postId} not found in workspace`);
      const verified = Boolean(receipt) && row.external_post_id === receipt && row.status === "published";
      return { result: { ok: true, status: verified ? "verified_published" : "scheduled_unverified",
        publicationId: row.id, channel: row.channel, dbStatus: row.status,
        platformReceiptId: receipt || null }, actualCostCents: 0 };
    },
    "learning.experiment_evaluate": learningEvaluate,
    "revenue.experiment-review": learningEvaluate,
    "hermes.session_checkpoint": async (job) => {
      const sessionId = String(job.payload.sessionId ?? "").trim();
      if (!sessionId) throw new BlockedJobError("VALIDATION_ERROR", "hermes.session_checkpoint requires payload.sessionId");
      const row = await one<{ id: string; status: string }>(
        "SELECT id, status FROM hermes_sessions WHERE id=$1 AND workspace_id=$2", [sessionId, job.workspaceId]);
      if (!row) throw new BlockedJobError("SESSION_NOT_FOUND", `hermes session ${sessionId} not found`);
      if (row.status === "closed") throw new BlockedJobError("SESSION_CLOSED", "closed Hermes session cannot checkpoint");
      const now = new Date().toISOString();
      await db.query("UPDATE hermes_sessions SET updated_at=$1 WHERE id=$2 AND workspace_id=$3",
        [now, sessionId, job.workspaceId]);
      return { result: { ok: true, status: "session_checkpoint_persisted", sessionId, checkpointedAt: now },
        actualCostCents: 0 };
    },
    "commercial.prospect-qualification": prospectReview("prospect_qualification_review_from_db"),
    "revenue.prospect-normalization": prospectReview("prospect_normalization_review_from_db"),
    "revenue.prospect-qualification": prospectReview("prospect_qualification_review_from_db"),
    "revenue.brand-intelligence-pack": prospectReview("brand_pack_inputs_review_from_db"),
    "revenue.acquisition-business-case": prospectReview("business_case_inputs_review_from_db"),
    "revenue.communication-eligibility": prospectReview("communication_eligibility_review_from_db"),
    "revenue.outreach-draft": reviewHandler("outreach_draft_inputs_review_no_message_sent"),
    "revenue.response-classification": reviewHandler("response_classification_review_from_db", async (job) => ({
      conversations: await count(
        "SELECT COUNT(*) AS c FROM customer_conversations WHERE workspace_id=$1", [job.workspaceId]),
    })),
    "revenue.discovery-call-preparation": reviewHandler("discovery_briefing_inputs_review_from_db"),
    "revenue.discovery-call-analysis": reviewHandler("discovery_analysis_review_from_db"),
    "revenue.offer-selection": reviewHandler("offer_selection_review_from_db", async (job) => ({
      activeOffers: await count(
        "SELECT COUNT(*) AS c FROM commercial_offers WHERE workspace_id=$1", [job.workspaceId]),
    })),
    "revenue.checkout-preparation": reviewHandler("checkout_preparation_review_no_charge_created"),
    "revenue.paid-production-activation": reviewHandler("paid_production_activation_review_from_db"),
    "revenue.production-mission": reviewHandler("production_mission_review_from_db"),
    "revenue.preview-quality-review": reviewHandler("preview_quality_review_requires_independent_sentinel"),
    "revenue.quality-certification": reviewHandler("quality_review_requires_independent_sentinel"),
    "product.quality-certification": reviewHandler("quality_review_requires_independent_sentinel"),
    "creative.semantic-inspection": reviewHandler("semantic_inspection_requires_independent_sentinel"),
    "revenue.revision-management": reviewHandler("revision_review_from_db", async (job) => ({
      revisionRequests: await count(
        "SELECT COUNT(*) AS c FROM revision_requests WHERE workspace_id=$1", [job.workspaceId]),
    })),
    "revenue.customer-feedback": reviewHandler("customer_feedback_review_from_db", async (job) => ({
      feedbackItems: await count(
        "SELECT COUNT(*) AS c FROM customer_feedback WHERE workspace_id=$1", [job.workspaceId]),
    })),
    "revenue.repeat-order-review": reviewHandler("repeat_order_review_from_db"),
    "revenue.referral-management": reviewHandler("referral_review_from_db"),
    "revenue.seven-day-pilot-review": reviewHandler("seven_day_pilot_review_from_db"),
    "product.opportunity-discovery": reviewHandler("opportunity_review_from_db", async (job) => ({
      opportunities: await count(
        "SELECT COUNT(*) AS c FROM commercial_opportunities WHERE workspace_id=$1", [job.workspaceId]),
      complianceVerifiedOpportunities: await count(
        "SELECT COUNT(*) AS c FROM commercial_opportunities WHERE workspace_id=$1 AND compliance_verified=1",
        [job.workspaceId]),
    })),
    "commercial.opportunity-review": reviewHandler("opportunity_review_from_db"),
    "commercial.client-onboarding": reviewHandler("client_onboarding_review_from_db"),
    "operations.skill-certification": reviewHandler("skill_certification_review_requires_independent_sentinel", async (job) => ({
      skillPackages: await count(
        "SELECT COUNT(*) AS c FROM skill_packages WHERE workspace_id=$1", [job.workspaceId]),
    })),
    "operations.automation-roi-review": unitEconomics,
  };
  for (const [jobType, reason] of Object.entries(BLOCKED_JOB_TYPES)) {
    handlers[jobType] = async () => {
      throw new BlockedJobError(
        reason.includes("owner approval") || reason.includes("consent") ? "APPROVAL_REQUIRED" : "NOT_CONFIGURED",
        reason);
    };
  }
  return handlers;
}
