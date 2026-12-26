import { createHash } from "node:crypto";
import { publicationReadbackMatches } from "../cinema/cinema-service.js";
import { approvalPayloadHash } from "../governance/governance-service.js";
import type { DatabaseClient } from "../../db/types.js";
import {
  GATED_JOB_TYPES,
  JOB_GATE_REGISTRY,
  SEPARATE_PATH_JOB_TYPES,
  type JobGateDefinition,
} from "./job-gates.js";
import { inspectExpiredReservations } from "../financial/financial-governor.js";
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
 * Handler coverage registry (B-015/B-016, unblocked 2026-12-22). Every
 * catalog workflow/schedule job type resolves to exactly one class:
 * directly executable (REAL_HANDLER_TYPES), capability-gated
 * (JOB_GATE_REGISTRY in job-gates.ts: real handler, executes once approval /
 * transport / budget gates pass, otherwise ends blocked naming the exact
 * missing gate), or separate-path (SEPARATE_PATH_JOB_TYPES: executed by a
 * named scheduler/HTTP path, never as a worker job). There are zero
 * static-blocked entries; nothing is fake-executed.
 */
export {
  GATED_JOB_TYPES,
  JOB_GATE_REGISTRY,
  SEPARATE_PATH_JOB_TYPES,
} from "./job-gates.js";
export type { JobGateDefinition } from "./job-gates.js";

/** @deprecated Static blocked map retired 2026-12-22; always empty. */
export const BLOCKED_JOB_TYPES: Readonly<Record<string, string>> = {};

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
  ...REAL_HANDLER_TYPES,
  ...GATED_JOB_TYPES,
  ...SEPARATE_PATH_JOB_TYPES.map((entry) => entry.jobType),
]);

/** Injected live/test transport executor for a gated job type. */
export type GatedTransportExecutor = (
  job: NexusHandlerJob,
  gate: JobGateDefinition,
) => Promise<{ result: Record<string, unknown>; actualCostCents?: number }>;

export interface NexusHandlerOptions {
  /**
   * Commissioned transport executors by job type. Absent by default: live
   * gated execution stays fail-closed (TRANSPORT_NOT_WIRED) until a
   * transport is commissioned and wired here with readback evidence.
   */
  transports?: Readonly<Record<string, GatedTransportExecutor>>;
  /** Credential presence source (names only are reported, never values). */
  env?: Readonly<Record<string, string | undefined>>;
  now?: () => Date;
}

/** Real deterministic TS handlers backed by DB state; external work blocked. */
export function buildNexusHandlers(
  db: DatabaseClient,
  options: NexusHandlerOptions = {},
): Record<string, NexusJobHandler> {
  const env = options.env ?? process.env;
  const nowOf = options.now ?? (() => new Date());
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
  /** Durable evidence record for a completed internal action/review. */
  const recordEvidence = async (
    job: NexusHandlerJob,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<string> => {
    const evidenceId = `evidence:${job.id}:${action}`;
    await db.query(
      `INSERT INTO audit_logs (id, workspace_id, actor_id, action, resource_type, resource_id, outcome, metadata_json, created_at)
       VALUES ($1,$2,'nexus-worker',$3,'nexus_job',$4,'allowed',$5,$6) ON CONFLICT (id) DO NOTHING`,
      [evidenceId, job.workspaceId, action, job.id,
       JSON.stringify({ jobType: job.jobType, ...metadata }), nowOf().toISOString()]);
    return evidenceId;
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
  const snapHandler = (status: string): NexusJobHandler => async (job) => {
    const snap = await snapshot(job.workspaceId);
    const evidenceId = await recordEvidence(job, "nexus.snapshot.completed", { status, ...snap });
    return {
      result: { ok: true, status, workspaceId: job.workspaceId, evidenceId, ...snap },
      actualCostCents: 0,
    };
  };
  const reviewHandler = (status: string, extra?: (job: NexusHandlerJob) => Promise<Record<string, unknown>>): NexusJobHandler =>
    async (job) => {
      const detail = { ...(await snapshot(job.workspaceId)), ...(extra ? await extra(job) : {}) };
      const evidenceId = await recordEvidence(job, "nexus.review.completed", { status, ...detail });
      return {
        result: { ok: true, status, workspaceId: job.workspaceId,
          reviewOnly: true, externalActionTaken: false, evidenceId, ...detail },
        actualCostCents: 0,
      };
    };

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
    // Audit only: freshness sweep never silently deletes/archives knowledge,
    // but a stale result now completes a durable owner-review escalation.
    const requiresOwnerReview = staleMemories > 0 || lowConfidence > 0;
    const evidenceId = await recordEvidence(job, "nexus.knowledge_freshness.audited",
      { staleMemories, lowConfidenceMemories: lowConfidence, knowledgeDocuments: documents });
    const outboxEventId = requiresOwnerReview
      ? await enqueue(job, "knowledge.owner_review_required",
          { staleMemories, lowConfidenceMemories: lowConfidence })
      : null;
    return { result: { ok: true, status: "knowledge_freshness_audited", staleMemories,
      lowConfidenceMemories: lowConfidence, knowledgeDocuments: documents,
      archivedCount: 0, requiresOwnerReview, evidenceId, outboxEventId },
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
    "finance.unknown-cost-recovery": async (job) => {
      const maxAgeSeconds = Number(job.payload.maxAgeSeconds ?? 86400);
      if (!Number.isInteger(maxAgeSeconds) || maxAgeSeconds < 900) {
        throw new BlockedJobError("VALIDATION_ERROR", "maxAgeSeconds >= 900 required");
      }
      const review = await inspectExpiredReservations(db, maxAgeSeconds, nowOf(), job.workspaceId);
      const evidenceId = await recordEvidence(job, "nexus.unknown_cost.reviewed", { ...review, maxAgeSeconds });
      return { result: { ok: true, status: review.pendingReconciliationCount > 0 ? "provider_readback_required" : "no_stale_holds",
        ...review, evidenceId, dailyCeilingCents: 500, prepaidOnlyEnforced: true }, actualCostCents: 0 };
    },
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
      // Read schedule, authorization binding and immutable evidence in one DB snapshot.
      const matches = await db.query<{ id: string; status: string; external_post_id: string | null; channel: string;
        ghl_account_ref: string; caption: string; scheduled_for: string;
        evidence_id: string | null; metadata_json: string | null; external_account_id: string | null }>(
        `SELECT p.id, p.status, p.external_post_id, p.channel, p.ghl_account_ref, p.caption, p.scheduled_for,
                a.id AS evidence_id, a.metadata_json, m.external_account_id
         FROM publication_schedules p
         LEFT JOIN audit_logs a ON a.workspace_id=p.workspace_id AND a.resource_id=p.id
           AND a.resource_type='publication_schedule' AND a.action='cinema.publication.readback'
           AND a.outcome='allowed' AND a.actor_id='ghl-readback' AND a.id=$3
         LEFT JOIN integration_sync_mappings m ON m.workspace_id=p.workspace_id
           AND m.external_provider='ghl' AND m.external_entity_type='social_post' AND m.internal_entity_id=p.id
           AND m.external_entity_id=$4 AND m.source_of_truth='ghl' AND m.sync_status IN ('pending_verification','synced')
         WHERE p.workspace_id=$1 AND (p.id=$2 OR p.external_post_id=$2)`,
        [job.workspaceId, postId, "cinema.publication.readback:" + createHash("sha256").update(receipt).digest("hex"), receipt]);
      const row = matches.rows[0];
      if (!row) throw new BlockedJobError("PUBLICATION_NOT_FOUND", `publication ${postId} not found in workspace`);
      if (matches.rows.length !== 1) throw new BlockedJobError("PUBLICATION_AMBIGUOUS", "Publication identifier matches multiple rows");
      const verified = Boolean(receipt) && row.external_post_id === receipt && row.status === "published" &&
        !!row.external_account_id && !!row.evidence_id && !!row.metadata_json &&
        publicationReadbackMatches(row.metadata_json, { externalPostId: receipt,
          accountId: row.ghl_account_ref, caption: row.caption, scheduledFor: row.scheduled_for, locationId: row.external_account_id });
      return { result: { ok: true, status: verified ? "verified_published" : "scheduled_unverified",
        publicationId: row.id, channel: row.channel, dbStatus: row.status,
        platformReceiptId: receipt || null, evidenceId: verified ? row.evidence_id : null,
        verificationScope: verified ? "provider_status_account_caption_schedule" : null,
        mediaVerified: false, analyticsVerified: false }, actualCostCents: 0 };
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
  // --- Capability-gated handlers (formerly static-blocked) ---
  const verifyApproval = async (job: NexusHandlerJob, gate: JobGateDefinition): Promise<string> => {
    const approvalId = String(job.payload.approvalId ?? "").trim();
    if (!approvalId) {
      throw new BlockedJobError("APPROVAL_REQUIRED",
        `${gate.jobType} requires a recorded owner approval (payload.approvalId) bound to job type + workspace + scope + expiry; commissioning: ${gate.commissioningAction}`);
    }
    const row = await one<{ id: string; action_type: string; target_id: string;
      status: string; expires_at: string | null; payload_hash: string | null;
      consumed_at: string | null; estimated_cost_cents: number | string }>(
      `SELECT id, action_type, target_id, status, expires_at, payload_hash, consumed_at, estimated_cost_cents
       FROM approval_requests WHERE id=$1 AND workspace_id=$2`,
      [approvalId, job.workspaceId]);
    if (!row) throw new BlockedJobError("APPROVAL_NOT_FOUND",
      `approval ${approvalId} not found in workspace for ${gate.jobType}`);
    if (row.status !== "approved") throw new BlockedJobError("APPROVAL_NOT_APPROVED",
      `approval ${approvalId} status is ${row.status}; ${gate.jobType} requires status=approved`);
    const expiresAt = row.expires_at ? Date.parse(row.expires_at) : NaN;
    if (!Number.isFinite(expiresAt) || expiresAt <= nowOf().getTime()) {
      throw new BlockedJobError("APPROVAL_EXPIRED",
        `approval ${approvalId} has no future expires_at; ${gate.jobType} requires an unexpired approval`);
    }
    const allowedActions = new Set([
      `job:${gate.jobType}`, `workflow:${gate.jobType}`, `schedule:${gate.jobType}`,
    ]);
    const social = gate.jobType === "social.publishing";
    const postId = typeof job.payload.postId === "string" ? job.payload.postId.trim() : "";
    if (social && !postId) {
      throw new BlockedJobError("PUBLICATION_REQUIRED", "Social publishing requires a durable publication schedule ID");
    }
    const scopeTarget = social ? postId : String(
      job.payload.approvalTargetId ?? job.payload.targetId ?? job.payload.orderId
      ?? job.payload.postId ?? job.payload.planId ?? job.id);
    const targetMatches = row.target_id === scopeTarget ||
      (!social && (row.target_id === job.id || row.target_id === `${gate.jobType}:${scopeTarget}`));
    if (!allowedActions.has(row.action_type) || !targetMatches) {
      throw new BlockedJobError("APPROVAL_SCOPE_MISMATCH",
        `approval ${approvalId} action_type=${row.action_type} target_id=${row.target_id} does not bind ${gate.jobType} scope ${scopeTarget}`);
    }
    if (social) {
      // The caller cannot replace postId with a different approval target.
      // A schedule approval is bound to the current stored snapshot, not job payload claims.
      const post = await one<{ id: string; status: string; external_post_id: string | null; campaign_id: string; channel: string;
        ghl_account_ref: string; approved_asset_id: string; approved_asset_version: number | string;
        caption: string; scheduled_for: string; timezone: string; sha256_checksum: string }>(
        `SELECT p.id, p.status, p.external_post_id, p.campaign_id, p.channel, p.ghl_account_ref, p.approved_asset_id,
                p.approved_asset_version, p.caption, p.scheduled_for, p.timezone, a.sha256_checksum
         FROM publication_schedules p
         JOIN creative_campaigns c ON c.id=p.campaign_id AND c.workspace_id=p.workspace_id
         JOIN private_assets a ON a.id=p.approved_asset_id AND a.workspace_id=p.workspace_id
           AND a.version=p.approved_asset_version AND a.deleted_at IS NULL
         WHERE p.id=$1 AND p.workspace_id=$2`, [postId, job.workspaceId]);
      if (!post) throw new BlockedJobError("PUBLICATION_NOT_FOUND", "Current publication and approved asset version not found in workspace");
      if (post.status !== "scheduled" || post.external_post_id !== null) throw new BlockedJobError("PUBLICATION_STATE_INVALID", "Only an unsubmitted scheduled publication can pass the gate");
      if (row.consumed_at !== null || Number(row.estimated_cost_cents) !== 0 || job.estimatedCostCents !== 0 ||
          !/^[a-f0-9]{64}$/i.test(post.sha256_checksum) || !Number.isFinite(Date.parse(post.scheduled_for)) ||
          row.payload_hash !== approvalPayloadHash({ actionType: row.action_type, targetId: postId,
            estimatedCostCents: 0, payload: { campaignId: post.campaign_id, channel: post.channel,
              ghlAccountRef: post.ghl_account_ref, approvedAssetId: post.approved_asset_id,
              approvedAssetVersion: Number(post.approved_asset_version), assetSha256: post.sha256_checksum,
              caption: post.caption, scheduledForIso: new Date(post.scheduled_for).toISOString(), timezone: post.timezone } })) {
        throw new BlockedJobError("APPROVAL_PAYLOAD_MISMATCH", "Social approval must bind the exact current schedule and asset checksum");
      }
    }
    return approvalId;
  };

  const gatedHandler = (gate: JobGateDefinition): NexusJobHandler => async (job) => {
    const sandbox = job.payload.sandbox === true;
    // Gate 1: recorded owner approval (+ consent / SENTINEL evidence).
    const approvalId = gate.requiresApproval ? await verifyApproval(job, gate) : null;
    if (gate.requiresConsentRef && !String(job.payload.customerConsentRef ?? "").trim()) {
      throw new BlockedJobError("CONSENT_REQUIRED",
        `${gate.jobType} requires payload.customerConsentRef (explicit customer consent); commissioning: ${gate.commissioningAction}`);
    }
    if (gate.requiresSentinelEvidence && !String(job.payload.sentinelEvidenceRef ?? "").trim()) {
      throw new BlockedJobError("SENTINEL_EVIDENCE_REQUIRED",
        `${gate.jobType} requires payload.sentinelEvidenceRef from independent SENTINEL; commissioning: ${gate.commissioningAction}`);
    }
    // Gate 2: budget reservation where cost can occur (live path).
    if (gate.costClass === "prepaid_budgeted" && !sandbox && job.estimatedCostCents <= 0) {
      throw new BlockedJobError("BUDGET_RESERVATION_REQUIRED",
        `${gate.jobType} can incur cost; submit with estimatedCostCents>0 so a prepaid reservation (USD 5/day ceiling) is held before execution`);
    }
    if (job.estimatedCostCents > 0) {
      const jobRow = await one<{ reservation_id: string | null }>(
        "SELECT reservation_id FROM nexus_jobs WHERE id=$1 AND workspace_id=$2",
        [job.id, job.workspaceId]);
      if (jobRow && !jobRow.reservation_id) {
        throw new BlockedJobError("BUDGET_RESERVATION_REQUIRED",
          `${gate.jobType} estimatedCostCents=${job.estimatedCostCents} but no budget reservation is held for this job`);
      }
    }
    // Real internal preconditions shared by sandbox and live paths.
    const orderId = String(job.payload.orderId ?? "").trim();
    if (orderId && gate.transportId === "hermes") {
      const order = await one<{ id: string; status: string }>(
        "SELECT id, status FROM orders WHERE id=$1 AND workspace_id=$2", [orderId, job.workspaceId]);
      if (!order) throw new BlockedJobError("ORDER_NOT_FOUND", `order ${orderId} not found in workspace`);
      if (!["payment_verified", "fulfilled"].includes(order.status)) {
        throw new BlockedJobError("PAYMENT_NOT_VERIFIED",
          `order status is ${order.status}; ${gate.jobType} blocked until payment is verified`);
      }
    }
    // Social publishing has no commissioned durable write/claim adapter yet.
    // Even a supplied generic executor must not turn preflight into a live publication.
    if (!sandbox && gate.jobType === "social.publishing") {
      throw new BlockedJobError("TRANSPORT_NOT_WIRED", "Social publishing requires a durable approval-consuming provider dispatch and readback adapter");
    }
    // Gate 3: commissioned transport (live) or labeled sandbox execution.
    if (sandbox) {
      const evidenceId = await recordEvidence(job, "nexus.gated_job.sandbox_executed", {
        gateClass: gate.gateClass, transportId: gate.transportId, approvalId,
        sandboxAction: gate.sandboxAction, externalActionTaken: false,
      });
      const outboxEventId = await enqueue(job, "nexus.gated_job.sandbox_executed", {
        jobType: gate.jobType, transportId: gate.transportId, approvalId, evidenceId,
      });
      return {
        result: { ok: true, status: "sandbox_executed_external_action_not_taken",
          mode: "sandbox", jobType: gate.jobType, gateClass: gate.gateClass,
          transportId: gate.transportId, approvalId, sandboxAction: gate.sandboxAction,
          externalActionTaken: false, liveVerified: false, evidenceId, outboxEventId },
        actualCostCents: 0,
      };
    }
    if (gate.transportId !== null) {
      const missing = gate.credentialEnvNames.filter((name) => !String(env[name] ?? "").trim());
      if (missing.length > 0) {
        throw new BlockedJobError("TRANSPORT_NOT_COMMISSIONED",
          `${gate.jobType} transport ${gate.transportId} not commissioned; missing credential names: ${missing.join(", ")}; commissioning: ${gate.commissioningAction}`);
      }
      const executor = options.transports?.[gate.jobType];
      if (!executor) {
        throw new BlockedJobError("TRANSPORT_NOT_WIRED",
          `${gate.jobType} transport ${gate.transportId} credentials present by name but no commissioned executor with readback is wired into the worker; commissioning: ${gate.commissioningAction}`);
      }
      // A commissioned executor may have changed external state before failing.
      // Do not blindly retry or report success without its readback.
      let executed: Awaited<ReturnType<GatedTransportExecutor>>;
      try {
        executed = await executor(job, gate);
      } catch {
        throw new BlockedJobError("RECONCILIATION_REQUIRED",
          "Transport outcome is ambiguous; reconcile provider state before another execution");
      }
      if (executed.result.readbackVerified !== true) {
        throw new BlockedJobError("RECONCILIATION_REQUIRED",
          "Transport did not return verified readback; reconcile provider state before another execution");
      }
      if (job.estimatedCostCents > 0 && executed.actualCostCents === undefined) {
        throw new BlockedJobError("UNKNOWN_COST_BLOCKED", "Transport must report actual cost before completion");
      }
      const evidenceId = await recordEvidence(job, "nexus.gated_job.transport_executed", {
        gateClass: gate.gateClass, transportId: gate.transportId, approvalId,
      });
      return {
        result: { ...executed.result, ok: true, status: "transport_executed", mode: "transport",
          jobType: gate.jobType, transportId: gate.transportId, approvalId,
          evidenceId },
        actualCostCents: executed.actualCostCents ?? 0,
      };
    }
    // Approval-only internal action: completes once approval gates pass.
    const evidenceId = await recordEvidence(job, "nexus.gated_job.approved_internal_action", {
      gateClass: gate.gateClass, approvalId, sandboxAction: gate.sandboxAction,
    });
    const outboxEventId = await enqueue(job, "nexus.gated_job.approved_internal_action", {
      jobType: gate.jobType, approvalId, evidenceId,
    });
    return {
      result: { ok: true, status: "approved_internal_action_recorded",
        mode: "internal", jobType: gate.jobType, gateClass: gate.gateClass,
        approvalId, action: gate.sandboxAction, externalActionTaken: false,
        liveVerified: false, evidenceId, outboxEventId },
      actualCostCents: 0,
    };
  };
  for (const gate of JOB_GATE_REGISTRY) {
    handlers[gate.jobType] = gatedHandler(gate);
  }
  for (const separate of SEPARATE_PATH_JOB_TYPES) {
    handlers[separate.jobType] = async () => {
      throw new BlockedJobError("SEPARATE_PATH",
        `${separate.jobType} is executed by ${separate.executedBy}: ${separate.reason}`);
    };
  }
  return handlers;
}
