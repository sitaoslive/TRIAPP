import type { DatabaseClient } from "../../db/types.js";
import type { Logger } from "../../logging/logger.js";
import type { NexusOrchestrator } from "./nexus-orchestrator.js";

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

/** Bounded NEXUS worker tick (D-001): heartbeat, lease, handler, retry/DLQ. */
export class NexusWorkerRuntime {
  private readonly nexus: NexusOrchestrator;
  private readonly handlers: Map<string, NexusJobHandler>;
  private readonly logger: Logger | undefined;
  private readonly alertHook: ((kind: string, detail: Record<string, unknown>) => void) | undefined;

  public constructor(deps: {
    nexus: NexusOrchestrator;
    handlers: Record<string, NexusJobHandler>;
    logger?: Logger;
    alertHook?: (kind: string, detail: Record<string, unknown>) => void;
  }) {
    this.nexus = deps.nexus;
    this.handlers = new Map(Object.entries(deps.handlers));
    this.logger = deps.logger;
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
    const job = await this.nexus.leaseNextJob(
      params.workspaceId, params.workerId, params.leaseSeconds ?? 60, now);
    if (!job) return { outcome: "idle", jobId: null };
    const match = /^(?:dead_letter:)?attempt:(\d+)\//.exec(job.lastError ?? "");
    const attempt = match ? Number(match[1]) + 1 : 1;
    const handler = this.handlers.get(job.jobType);
    if (!handler) {
      await this.nexus.failJob({
        workspaceId: params.workspaceId, jobId: job.id, workerId: params.workerId,
        errorMessage: `UNSUPPORTED_JOB_TYPE: no registered handler for ${job.jobType}`,
        attempt, now,
      });
      this.alertHook?.("nexus_unsupported_job_type", { jobId: job.id, jobType: job.jobType });
      return { outcome: "blocked", jobId: job.id, jobType: job.jobType, reason: "UNSUPPORTED_JOB_TYPE", attempt };
    }
    let payload: Record<string, unknown> = {};
    try { payload = JSON.parse(job.payloadJson) as Record<string, unknown>; } catch { payload = {}; }
    try {
      await this.nexus.extendLease({
        workspaceId: params.workspaceId, jobId: job.id, workerId: params.workerId,
        leaseSeconds: params.leaseSeconds ?? 60, now,
      });
      const { result, actualCostCents } = await handler({
        id: job.id, workspaceId: job.workspaceId, jobType: job.jobType,
        payload, attempt, estimatedCostCents: job.estimatedCostCents,
      });
      if (job.estimatedCostCents > 0 && actualCostCents === undefined) {
        throw new BlockedJobError("UNKNOWN_COST_BLOCKED", "Paid handler must report actualCostCents");
      }
      if (actualCostCents !== undefined
        && (!Number.isInteger(actualCostCents) || actualCostCents < 0 || actualCostCents > job.estimatedCostCents)) {
        throw new BlockedJobError("COST_SETTLEMENT_BLOCKED", "actualCostCents outside 0..estimated");
      }
      await this.nexus.completeJob({
        workspaceId: params.workspaceId, jobId: job.id, workerId: params.workerId, result,
        ...(actualCostCents !== undefined ? { actualCostCents } : {}), now,
      });
      this.logger?.info("nexus_job_completed", { correlationId: params.correlationId,
        jobId: job.id, jobType: job.jobType, attempt });
      return { outcome: "completed", jobId: job.id, jobType: job.jobType, attempt };
    } catch (error) {
      if (error instanceof BlockedJobError) {
        await this.nexus.failJob({
          workspaceId: params.workspaceId, jobId: job.id, workerId: params.workerId,
          errorMessage: `${error.code}: ${error.message}`, attempt, now,
        });
        return { outcome: "blocked", jobId: job.id, jobType: job.jobType, reason: error.code, attempt };
      }
      const failure = await this.nexus.failJob({
        workspaceId: params.workspaceId, jobId: job.id, workerId: params.workerId,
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
      if (outcome.outcome === "idle") break;
    }
    return outcomes;
  }
}

/** Real deterministic TS handlers backed by DB state; external work blocked. */
export function buildNexusHandlers(db: DatabaseClient): Record<string, NexusJobHandler> {
  const count = async (sql: string, params: unknown[]): Promise<number> => {
    const res = await db.query<{ c: number | string }>(sql, params as never[]);
    return Number(res.rows[0]?.c ?? 0);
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
  const blocked = (code: string, message: string): NexusJobHandler => async () => {
    throw new BlockedJobError(code, message);
  };
  const snapHandler = (status: string): NexusJobHandler => async (job) => ({
    result: { ok: true, status, workspaceId: job.workspaceId, ...(await snapshot(job.workspaceId)) },
    actualCostCents: 0,
  });

  return {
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
    "revenue.pipeline_health_check": snapHandler("pipeline_snapshot_from_db"),
    "sales.pipeline_inspection": snapHandler("pipeline_snapshot_from_db"),
    "system.health-check": snapHandler("health_snapshot_from_db"),
    "providers.health": snapHandler("health_snapshot_from_db"),
    "worker.heartbeat": snapHandler("health_snapshot_from_db"),
    "finance.daily_reconciliation": snapHandler("reconciled_from_db"),
    "finance.reconciliation": snapHandler("reconciled_from_db"),
    "finance.daily-reconciliation": snapHandler("reconciled_from_db"),
    "finance.budget-monitoring": snapHandler("reconciled_from_db"),
    "memory.hygiene_sweep": async (job) => {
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
    },
    "nexus.failed_job_recovery": async (job) => {
      const now = new Date();
      const rows = await db.query<{ id: string }>(
        `SELECT id FROM nexus_jobs WHERE workspace_id=$1 AND status='leased'
         AND lease_expires_at IS NOT NULL AND lease_expires_at <= $2 AND id <> $3 LIMIT 50`,
        [job.workspaceId, now.toISOString(), job.id]);
      for (const row of rows.rows) {
        await db.query(
          "UPDATE nexus_jobs SET status='pending', leased_by=NULL, lease_expires_at=NULL, updated_at=$1 WHERE id=$2 AND workspace_id=$3 AND status='leased'",
          [now.toISOString(), row.id, job.workspaceId]);
      }
      return { result: { ok: true, status: "stale_leases_recovered", recoveredCount: rows.rows.length },
        actualCostCents: 0 };
    },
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
    "ghl.sync": blocked("NOT_CONFIGURED", "GHL transport not configured in NEXUS worker"),
    "content.planning": blocked("NOT_CONFIGURED", "model gateway catalog not configured for content planning"),
    "social.publishing": blocked("APPROVAL_REQUIRED", "social publishing requires owner approval + verified transport"),
    "youtube.analytics": blocked("NOT_CONFIGURED", "YouTube analytics transport not configured"),
    "market.intelligence": blocked("NOT_CONFIGURED", "market data/model transport not configured"),
    "backup.verification": blocked("NOT_CONFIGURED", "backup bundle path not configured"),
    "system.backup-verification": blocked("NOT_CONFIGURED", "backup bundle path not configured"),
    "skills.regression": blocked("NOT_CONFIGURED", "skill regression runner not configured"),
    "webhooks.reconciliation": blocked("NOT_CONFIGURED", "provider webhook reconciliation not configured"),
    "outbox.dispatch": blocked("NOT_CONFIGURED", "outbox drain runs via scheduler sink, not as a job"),
  };
}
