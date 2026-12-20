import { createHash, randomUUID } from "node:crypto";
import {
  NexusJobSchema,
  WorkerHeartbeatSchema,
  type NexusJob,
  type WorkerHeartbeat,
} from "@triapp/contracts";
import type { DatabaseClient } from "../../db/types.js";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../errors/app-error.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { FinancialGovernor } from "../financial/financial-governor.js";

export const NEXUS_RECONCILIATION_REQUIRED = "RECONCILIATION_REQUIRED:";

export interface SubmitNexusJobInput {
  workspaceId: string;
  jobType: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  estimatedCostCents: number;
  provider?: string;
  prepaidWalletVerified?: boolean;
  now?: Date;
}

export class NexusOrchestrator {
  private readonly db: DatabaseClient;
  private readonly financialGovernor: FinancialGovernor;
  private readonly outbox: EventOutboxService;

  public constructor(
    db: DatabaseClient,
    financialGovernor: FinancialGovernor,
    outbox: EventOutboxService,
  ) {
    this.db = db;
    this.financialGovernor = financialGovernor;
    this.outbox = outbox;
  }

  public async submitJob(input: SubmitNexusJobInput): Promise<NexusJob> {
    if (!input.jobType.trim() || !input.idempotencyKey.trim()) {
      throw new ValidationError("jobType and idempotencyKey are required");
    }
    if (!Number.isInteger(input.estimatedCostCents) || input.estimatedCostCents < 0) {
      throw new ValidationError("estimatedCostCents must be a non-negative integer");
    }

    const existing = await this.db.query<NexusJobRow>(
      `SELECT id, workspace_id, job_type, idempotency_key, status, estimated_cost_cents,
              reservation_id, leased_by, lease_expires_at, payload_json, result_json,
              last_error, created_at, updated_at
       FROM nexus_jobs WHERE workspace_id = $1 AND idempotency_key = $2`,
      [input.workspaceId, input.idempotencyKey],
    );
    if (existing.rows[0]) {
      return this.mapJobRow(existing.rows[0]);
    }

    let reservationId: string | null = null;
    if (input.estimatedCostCents > 0) {
      if (!input.provider?.trim()) {
        throw new ValidationError("provider is required for paid NEXUS jobs");
      }
      const reservation = await this.financialGovernor.reserveBudget({
        workspaceId: input.workspaceId,
        idempotencyKey: `nexus:${input.idempotencyKey}`,
        provider: input.provider.trim(),
        estimatedCostCents: input.estimatedCostCents,
        prepaidWalletVerified: input.prepaidWalletVerified ?? false,
        ...(input.now !== undefined ? { now: input.now } : {}),
      });
      reservationId = reservation.id;
    }

    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const id = randomUUID();
    const payloadJson = JSON.stringify(input.payload);

    const submittedId = await this.db.withTransaction(async (tx) => {
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO nexus_jobs
          (id, workspace_id, job_type, idempotency_key, status, estimated_cost_cents, reservation_id,
           leased_by, lease_expires_at, payload_json, result_json, last_error, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'pending', $5, $6, NULL, NULL, $7, NULL, NULL, $8, $9)
         ON CONFLICT (workspace_id, idempotency_key) DO NOTHING RETURNING id`,
        [
          id,
          input.workspaceId,
          input.jobType.trim(),
          input.idempotencyKey.trim(),
          input.estimatedCostCents,
          reservationId,
          payloadJson,
          nowIso,
          nowIso,
        ],
      );

      if (!inserted.rows[0]) {
        const winner = await tx.query<{ id: string }>(
          "SELECT id FROM nexus_jobs WHERE workspace_id = $1 AND idempotency_key = $2",
          [input.workspaceId, input.idempotencyKey.trim()],
        );
        if (!winner.rows[0]) throw new ConflictError("Concurrent job submission requires reconciliation");
        return winner.rows[0].id;
      }

      await this.outbox.enqueue(
        {
          eventId: `nexus.job.submitted:${id}`,
          workspaceId: input.workspaceId,
          eventType: "nexus.job.submitted",
          payload: {
            jobId: id,
            jobType: input.jobType.trim(),
            estimatedCostCents: input.estimatedCostCents,
            reservationId,
          },
          now,
        },
        tx,
      );
      return id;
    });

    return this.getJob(input.workspaceId, submittedId);
  }

  public async leaseNextJob(
    workspaceId: string,
    workerId: string,
    leaseSeconds = 60,
    now = new Date(),
  ): Promise<NexusJob | null> {
    if (!workerId.trim()) {
      throw new ValidationError("workerId is required");
    }
    const nowIso = now.toISOString();
    const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000).toISOString();

    return this.db.withTransaction(async (tx) => {
      const candidate = await tx.query<{ id: string }>(
        `SELECT id FROM nexus_jobs
         WHERE workspace_id = $1 AND job_type NOT LIKE 'protocol:%'
           AND (status = 'pending' OR (status = 'leased' AND reservation_id IS NULL AND estimated_cost_cents = 0 AND lease_expires_at <= $2))
         ORDER BY created_at ASC
         LIMIT 1`,
        [workspaceId, nowIso],
      );
      const next = candidate.rows[0];
      if (!next) {
        return null;
      }

      const claimed = await tx.query(
        `UPDATE nexus_jobs
         SET status = 'leased', leased_by = $1, lease_expires_at = $2, updated_at = $3
         WHERE id = $4 AND workspace_id = $5 AND job_type NOT LIKE 'protocol:%'
           AND (status = 'pending' OR (status = 'leased' AND reservation_id IS NULL AND estimated_cost_cents = 0 AND lease_expires_at <= $3))`,
        [workerId.trim(), leaseExpiresAt, nowIso, next.id, workspaceId],
      );
      if (claimed.rowCount !== 1) return null;

      const loaded = await tx.query<NexusJobRow>(
        `SELECT id, workspace_id, job_type, idempotency_key, status, estimated_cost_cents,
                reservation_id, leased_by, lease_expires_at, payload_json, result_json,
                last_error, created_at, updated_at
         FROM nexus_jobs WHERE id = $1 AND workspace_id = $2`,
        [next.id, workspaceId],
      );
      return loaded.rows[0] ? this.mapJobRow(loaded.rows[0]) : null;
    });
  }

  public async leaseSpecificJob(
    workspaceId: string,
    jobId: string,
    workerId: string,
    leaseSeconds = 60,
    now = new Date(),
  ): Promise<NexusJob | null> {
    if (!workerId.trim()) {
      throw new ValidationError("workerId is required");
    }
    const nowIso = now.toISOString();
    const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000).toISOString();

    return this.db.withTransaction(async (tx) => {
      const updated = await tx.query(
        `UPDATE nexus_jobs
         SET status = 'leased', leased_by = $1, lease_expires_at = $2, updated_at = $3
         WHERE id = $4 AND workspace_id = $5
           AND (status = 'pending' OR (status = 'leased' AND job_type NOT LIKE 'protocol:%' AND reservation_id IS NULL AND estimated_cost_cents = 0 AND lease_expires_at <= $3))`,
        [workerId.trim(), leaseExpiresAt, nowIso, jobId, workspaceId],
      );
      if (updated.rowCount === 0) {
        return null;
      }
      const loaded = await tx.query<NexusJobRow>(
        `SELECT id, workspace_id, job_type, idempotency_key, status, estimated_cost_cents,
                reservation_id, leased_by, lease_expires_at, payload_json, result_json,
                last_error, created_at, updated_at
         FROM nexus_jobs WHERE id = $1 AND workspace_id = $2`,
        [jobId, workspaceId],
      );
      return loaded.rows[0] ? this.mapJobRow(loaded.rows[0]) : null;
    });
  }

  public async completeJob(params: {
    workspaceId: string;
    jobId: string;
    workerId: string;
    result: Record<string, unknown>;
    actualCostCents?: number;
    now?: Date;
  }): Promise<NexusJob> {
    const job = await this.getJob(params.workspaceId, params.jobId);
    if (job.status !== "leased" || job.leasedBy !== params.workerId) {
      throw new ConflictError("Job is not actively leased by this worker");
    }

    if (params.actualCostCents !== undefined && (!Number.isSafeInteger(params.actualCostCents) || params.actualCostCents < 0)) {
      throw new ValidationError("Actual cost must be a non-negative integer");
    }
    if (job.reservationId === null && (job.estimatedCostCents > 0 || (params.actualCostCents ?? 0) > 0)) {
      throw new ConflictError("Paid job completion requires a held reservation");
    }
    if (job.reservationId !== null && params.actualCostCents === undefined) {
      throw new ValidationError("A paid job requires actual cost evidence before settlement");
    }

    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    await this.db.withTransaction(async (tx) => {
      const updated = await tx.query(
        `UPDATE nexus_jobs
         SET status = 'completed', result_json = $1, lease_expires_at = NULL, updated_at = $2
         WHERE id = $3 AND workspace_id = $4 AND status = 'leased' AND leased_by = $5 AND lease_expires_at = $6`,
        [JSON.stringify(params.result), nowIso, params.jobId, params.workspaceId, params.workerId, job.leaseExpiresAt],
      );
      if (updated.rowCount !== 1) throw new ConflictError("Job lease changed before completion; reconcile current state");
      if (job.reservationId !== null && params.actualCostCents !== undefined) {
        await this.financialGovernor.commitReservation(params.workspaceId, job.reservationId, params.actualCostCents, tx);
      }
      await this.outbox.enqueue(
        {
          eventId: `nexus.job.completed:${params.jobId}`,
          workspaceId: params.workspaceId,
          eventType: "nexus.job.completed",
          payload: { jobId: params.jobId, workerId: params.workerId },
          now,
        },
        tx,
      );
    });

    return this.getJob(params.workspaceId, params.jobId);
  }

  public async failJob(params: {
    workspaceId: string;
    jobId: string;
    workerId: string;
    errorMessage: string;
    releaseBudget?: boolean;
    now?: Date;
  }): Promise<NexusJob> {
    const job = await this.getJob(params.workspaceId, params.jobId);
    if (job.status !== "leased" || job.leasedBy !== params.workerId) {
      throw new ConflictError("Job is not actively leased by this worker");
    }

    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.withTransaction(async (tx) => {
      const updated = await tx.query(
        `UPDATE nexus_jobs
         SET status = 'failed', last_error = $1, lease_expires_at = NULL, updated_at = $2
         WHERE id = $3 AND workspace_id = $4 AND status = 'leased' AND leased_by = $5 AND lease_expires_at = $6`,
        [params.errorMessage.slice(0, 1000), nowIso, params.jobId, params.workspaceId, params.workerId, job.leaseExpiresAt],
      );
      if (updated.rowCount !== 1) throw new ConflictError("Job lease changed before failure; reconcile current state");
      if (job.reservationId !== null && params.releaseBudget === true) {
        await this.financialGovernor.releaseReservation(params.workspaceId, job.reservationId, tx);
      }
    });

    return this.getJob(params.workspaceId, params.jobId);
  }

  public async recordHeartbeat(input: {
    workerId: string;
    workspaceId?: string | null;
    status: "healthy" | "degraded" | "draining";
    metadata?: Record<string, unknown>;
    now?: Date;
  }): Promise<WorkerHeartbeat> {
    const nowIso = (input.now ?? new Date()).toISOString();
    const metadataJson = JSON.stringify(input.metadata ?? {});
    const workspaceId = input.workspaceId ?? null;

    await this.db.query(
      `INSERT INTO worker_heartbeats (worker_id, workspace_id, status, last_seen_at, metadata_json)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (worker_id) DO UPDATE SET
         workspace_id = EXCLUDED.workspace_id,
         status = EXCLUDED.status,
         last_seen_at = EXCLUDED.last_seen_at,
         metadata_json = EXCLUDED.metadata_json`,
      [input.workerId, workspaceId, input.status, nowIso, metadataJson],
    );

    return WorkerHeartbeatSchema.parse({
      workerId: input.workerId,
      workspaceId,
      status: input.status,
      lastSeenAt: nowIso,
      metadataJson,
    });
  }

  public async listFreshHeartbeats(
    maxAgeSeconds: number,
    now = new Date(),
  ): Promise<WorkerHeartbeat[]> {
    const cutoff = new Date(now.getTime() - maxAgeSeconds * 1000).toISOString();
    const res = await this.db.query<{
      worker_id: string;
      workspace_id: string | null;
      status: string;
      last_seen_at: string;
      metadata_json: string;
    }>(
      `SELECT worker_id, workspace_id, status, last_seen_at, metadata_json
       FROM worker_heartbeats
       WHERE last_seen_at >= $1
       ORDER BY last_seen_at DESC`,
      [cutoff],
    );
    return res.rows.map((row) =>
      WorkerHeartbeatSchema.parse({
        workerId: row.worker_id,
        workspaceId: row.workspace_id,
        status: row.status,
        lastSeenAt: row.last_seen_at,
        metadataJson: row.metadata_json,
      }),
    );
  }

  public async recoverStaleLeases(
    now = new Date(),
  ): Promise<{ recoveredCount: number; jobIds: string[]; reconciliationRequiredJobIds: string[] }> {
    const nowIso = now.toISOString();
    return this.db.withTransaction(async (tx) => {
      const stale = await tx.query<{ id: string; workspace_id: string; leased_by: string | null; job_type: string }>(
        `SELECT id, workspace_id, leased_by, job_type
         FROM nexus_jobs
         WHERE status = 'leased' AND lease_expires_at IS NOT NULL AND lease_expires_at <= $1
           AND (job_type LIKE 'protocol:%' OR (reservation_id IS NULL AND estimated_cost_cents = 0))`,
        [nowIso],
      );
      const jobIds: string[] = [];
      const reconciliationRequiredJobIds: string[] = [];
      for (const row of stale.rows) {
        if (row.job_type.startsWith("protocol:")) {
          // Zero provider cost is not evidence that an executor made no external or durable changes.
          const retired = await tx.query(
            `UPDATE nexus_jobs
             SET status = 'failed', lease_expires_at = NULL, last_error = $1, updated_at = $2
             WHERE id = $3 AND workspace_id = $4 AND status = 'leased'
               AND job_type LIKE 'protocol:%' AND lease_expires_at <= $2`,
            [NEXUS_RECONCILIATION_REQUIRED + " expired governed execution; inspect effects and any held reservation before retry", nowIso, row.id, row.workspace_id],
          );
          if (retired.rowCount !== 1) continue;
          await this.outbox.enqueue({
            eventId: `nexus.lease.reconciliation_required:${row.id}`,
            workspaceId: row.workspace_id,
            eventType: "nexus.lease.reconciliation_required",
            payload: { jobId: row.id, previousWorkerId: row.leased_by, detectedAtUtc: nowIso },
            now,
          }, tx);
          reconciliationRequiredJobIds.push(row.id);
          continue;
        }
        const recovered = await tx.query(
          `UPDATE nexus_jobs
           SET status = 'pending', leased_by = NULL, lease_expires_at = NULL, updated_at = $1
           WHERE id = $2 AND workspace_id = $3 AND status = 'leased'
             AND job_type NOT LIKE 'protocol:%' AND reservation_id IS NULL AND estimated_cost_cents = 0 AND lease_expires_at <= $1`,
          [nowIso, row.id, row.workspace_id],
        );
        if (recovered.rowCount !== 1) continue;
        await this.outbox.enqueue({
          eventId: `nexus.lease.recovered:${row.id}:${nowIso}`,
          workspaceId: row.workspace_id,
          eventType: "nexus.lease.recovered",
          payload: { jobId: row.id, previousWorkerId: row.leased_by, recoveredAtUtc: nowIso },
          now,
        }, tx);
        jobIds.push(row.id);
      }
      return { recoveredCount: jobIds.length, jobIds, reconciliationRequiredJobIds };
    });
  }

  public async cancelJob(params: {
    workspaceId: string;
    jobId: string;
    reason?: string;
    now?: Date;
  }): Promise<NexusJob | null> {
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();

    return this.db.withTransaction(async (tx) => {
      const res = await tx.query<NexusJobRow>(
        `SELECT id, workspace_id, job_type, idempotency_key, status, estimated_cost_cents,
                reservation_id, leased_by, lease_expires_at, payload_json, result_json,
                last_error, created_at, updated_at
         FROM nexus_jobs WHERE id = $1 AND workspace_id = $2`,
        [params.jobId, params.workspaceId],
      );
      const row = res.rows[0];
      if (!row) {
        return null;
      }
      if (row.status === "completed" || row.status === "failed" || row.status === "cancelled") {
        return this.mapJobRow(row);
      }

      if (row.reservation_id && row.status === "leased") {
        throw new ConflictError("Leased paid job requires cost and external-effect reconciliation before cancellation");
      }

      const reason = (params.reason ?? "Cancelled by owner").slice(0, 500);
      const updatedStatus = await tx.query(
        `UPDATE nexus_jobs
         SET status = 'cancelled', leased_by = NULL, lease_expires_at = NULL, last_error = $1, updated_at = $2
         WHERE id = $3 AND workspace_id = $4 AND status = $5`,
        [reason, nowIso, params.jobId, params.workspaceId, row.status],
      );
      if (updatedStatus.rowCount !== 1) throw new ConflictError("Job state changed before cancellation");
      if (row.reservation_id) await this.financialGovernor.releaseReservation(params.workspaceId, row.reservation_id, tx);
      await this.outbox.enqueue(
        {
          eventId: `nexus.job.cancelled:${params.jobId}`,
          workspaceId: params.workspaceId,
          eventType: "nexus.job.cancelled",
          payload: { jobId: params.jobId, reason },
          now,
        },
        tx,
      );

      const updated = await tx.query<NexusJobRow>(
        `SELECT id, workspace_id, job_type, idempotency_key, status, estimated_cost_cents,
                reservation_id, leased_by, lease_expires_at, payload_json, result_json,
                last_error, created_at, updated_at
         FROM nexus_jobs WHERE id = $1 AND workspace_id = $2`,
        [params.jobId, params.workspaceId],
      );
      return this.mapJobRow(updated.rows[0]!);
    });
  }

  /** Read-only, tenant-scoped queue telemetry; heartbeat counts are not live commissioning proof. */
  public async inspectWorkspaceQueue(workspaceId: string, now = new Date()) {
    const queue = await this.db.query<{ status: string; cnt: number | string }>(
      "SELECT status, COUNT(*) AS cnt FROM nexus_jobs WHERE workspace_id = $1 GROUP BY status",
      [workspaceId],
    );
    const workers = await this.db.query<{ status: string; cnt: number | string }>(
      "SELECT status, COUNT(*) AS cnt FROM worker_heartbeats WHERE workspace_id = $1 AND last_seen_at >= $2 GROUP BY status",
      [workspaceId, new Date(now.getTime() - 120_000).toISOString()],
    );
    return {
      queue: Object.fromEntries(queue.rows.map(row => [row.status, Number(row.cnt)])),
      freshWorkspaceWorkers: Object.fromEntries(workers.rows.map(row => [row.status, Number(row.cnt)])),
      checkedAt: now.toISOString(),
    };
  }

  public async findJobByIdempotencyKey(workspaceId: string, key: string): Promise<NexusJob | null> {
    const found = await this.db.query<{ id: string }>(
      "SELECT id FROM nexus_jobs WHERE workspace_id = $1 AND idempotency_key = $2", [workspaceId, key],
    );
    return found.rows[0] ? this.getJob(workspaceId, found.rows[0].id) : null;
  }

  /** Replay only independent inspection evidence which matches the durable output. */
  public async readVerifiedCheckReceipt(workspaceId: string, jobId: string): Promise<string | null> {
    const job = await this.getJob(workspaceId, jobId);
    if (job.status !== "completed" || job.estimatedCostCents !== 0 || job.reservationId !== null ||
        !job.jobType.startsWith("protocol:") || !job.resultJson) return null;
    let result: { output?: unknown; sentinelInspectionId?: unknown };
    try { result = JSON.parse(job.resultJson) as typeof result; } catch { return null; }
    if (!result || typeof result.sentinelInspectionId !== "string" || !result.output ||
        typeof result.output !== "object" || Array.isArray(result.output)) return null;
    const hash = createHash("sha256").update(JSON.stringify(result.output)).digest("hex").slice(0, 16);
    const inspected = await this.db.query<{ id: string; passed: boolean | number; evidence_summary: string }>(
      "SELECT id, passed, evidence_summary FROM quality_inspections WHERE workspace_id = $1 AND target_id = $2 AND target_type = 'mission_output' AND inspector = 'SENTINEL' ORDER BY inspected_at DESC, id DESC LIMIT 1",
      [workspaceId, jobId],
    );
    const latest = inspected.rows[0];
    if (!latest || !Boolean(latest.passed) || latest.id !== result.sentinelInspectionId) return null;
    const summary = latest.evidence_summary;
    return summary?.startsWith("[SENTINEL_INDEPENDENT_V1 ") && summary.includes(` sha256=${hash}]`)
      ? result.sentinelInspectionId : null;
  }

  public async getJob(workspaceId: string, jobId: string): Promise<NexusJob> {
    const res = await this.db.query<NexusJobRow>(
      `SELECT id, workspace_id, job_type, idempotency_key, status, estimated_cost_cents,
              reservation_id, leased_by, lease_expires_at, payload_json, result_json,
              last_error, created_at, updated_at
       FROM nexus_jobs WHERE id = $1 AND workspace_id = $2`,
      [jobId, workspaceId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError(`NEXUS job not found: ${jobId}`);
    }
    return this.mapJobRow(row);
  }

  private mapJobRow(row: NexusJobRow): NexusJob {
    return NexusJobSchema.parse({
      id: row.id,
      workspaceId: row.workspace_id,
      jobType: row.job_type,
      idempotencyKey: row.idempotency_key,
      status: row.status,
      estimatedCostCents: Number(row.estimated_cost_cents),
      reservationId: row.reservation_id,
      leasedBy: row.leased_by,
      leaseExpiresAt: row.lease_expires_at,
      payloadJson: row.payload_json,
      resultJson: row.result_json,
      lastError: row.last_error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }
}

interface NexusJobRow extends Record<string, unknown> {
  id: string;
  workspace_id: string;
  job_type: string;
  idempotency_key: string;
  status: string;
  estimated_cost_cents: number | string;
  reservation_id: string | null;
  leased_by: string | null;
  lease_expires_at: string | null;
  payload_json: string;
  result_json: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}
