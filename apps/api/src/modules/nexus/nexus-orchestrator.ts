import { randomUUID } from "node:crypto";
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
import { EmergencyControlsService } from "../control/emergency-controls.js";

export interface SubmitNexusJobInput {
  workspaceId: string;
  jobType: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  estimatedCostCents: number;
  provider?: string;
  prepaidWalletVerified?: boolean;
  approvalId?: string;
  actorUserId?: string;
  now?: Date;
}

export class NexusOrchestrator {
  private readonly db: DatabaseClient;
  private readonly financialGovernor: FinancialGovernor;
  private readonly outbox: EventOutboxService;
  /** Reused canonical halt service over the same DB (P0-10); no second store. */
  private readonly emergency: EmergencyControlsService;

  public constructor(
    db: DatabaseClient,
    financialGovernor: FinancialGovernor,
    outbox: EventOutboxService,
  ) {
    this.db = db;
    this.financialGovernor = financialGovernor;
    this.outbox = outbox;
    this.emergency = new EmergencyControlsService(db);
  }

  /**
   * P0-10 halt gate shared by direct API submission, scheduler enqueue
   * (workflow-executor) and background execution (NexusWorkerRuntime).
   * Mobile reaches the same API, so this is the API-side enforcement point.
   */
  public async assertExecutionNotHalted(
    workspaceId: string,
    options: { paid?: boolean; externalComms?: boolean } = {},
  ): Promise<void> {
    await this.emergency.assertExecutionNotHalted(workspaceId, options);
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
      // Idempotent replay of an already-accepted job creates no new effect,
      // so it stays readable during a halt; new work below is halt-gated.
      return this.mapJobRow(existing.rows[0]);
    }

    await this.assertExecutionNotHalted(input.workspaceId, {
      paid: input.estimatedCostCents > 0,
      externalComms:
        input.payload.externalMutation === true ||
        input.payload.externalSideEffect === true ||
        input.payload.sideEffectPolicy === "external_mutation",
    });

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
        ...(input.approvalId !== undefined ? {
          approvalId: input.approvalId,
          approvalActionType: input.jobType.trim(),
          approvalTargetId: input.idempotencyKey.trim(),
          approvalPayload: input.payload,
        } : {}),
        ...(input.actorUserId !== undefined ? { actorUserId: input.actorUserId } : {}),
        ...(input.now !== undefined ? { now: input.now } : {}),
      });
      reservationId = reservation.id;
    }

    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const id = randomUUID();
    const payloadJson = JSON.stringify(input.payload);

    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO nexus_jobs
          (id, workspace_id, job_type, idempotency_key, status, estimated_cost_cents, reservation_id,
           leased_by, lease_expires_at, payload_json, result_json, last_error, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'pending', $5, $6, NULL, NULL, $7, NULL, NULL, $8, $9)`,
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
    });

    return this.getJob(input.workspaceId, id);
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
         WHERE workspace_id = $1
           AND ((status = 'pending' AND (lease_expires_at IS NULL OR lease_expires_at <= $2)) OR (status = 'leased' AND lease_expires_at <= $2))
         ORDER BY created_at ASC
         LIMIT 1`,
        [workspaceId, nowIso],
      );
      const next = candidate.rows[0];
      if (!next) {
        return null;
      }

      await tx.query(
        `UPDATE nexus_jobs
         SET status = 'leased', leased_by = $1, lease_expires_at = $2, updated_at = $3
         WHERE id = $4 AND workspace_id = $5`,
        [workerId.trim(), leaseExpiresAt, nowIso, next.id, workspaceId],
      );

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
           AND ((status = 'pending' AND (lease_expires_at IS NULL OR lease_expires_at <= $3)) OR (status = 'leased' AND lease_expires_at <= $3))`,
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

    if (job.reservationId !== null) {
      const settled = params.actualCostCents ?? job.estimatedCostCents;
      await this.financialGovernor.commitReservation(
        params.workspaceId,
        job.reservationId,
        settled,
      );
    }

    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE nexus_jobs
         SET status = 'completed', result_json = $1, lease_expires_at = NULL, updated_at = $2
         WHERE id = $3 AND workspace_id = $4`,
        [JSON.stringify(params.result), nowIso, params.jobId, params.workspaceId],
      );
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
    retryable?: boolean;
    attempt?: number;
    maxAttempts?: number;
    now?: Date;
  }): Promise<NexusJob & { retryScheduled: boolean; nextAttemptAt: string | null }> {
    const job = await this.getJob(params.workspaceId, params.jobId);
    if (job.status !== "leased" || job.leasedBy !== params.workerId) {
      throw new ConflictError("Job is not actively leased by this worker");
    }
    const attempt = Math.max(1, Math.floor(params.attempt ?? 1));
    const maxAttempts = Math.max(1, Math.min(params.maxAttempts ?? 5, 20));
    const willRetry = (params.retryable ?? false) && attempt < maxAttempts;
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    const nextAttemptAt = willRetry
      ? new Date(now.getTime() + Math.min(3600, 5 * 2 ** (attempt - 1)) * 1000).toISOString()
      : null;
    const stored = `attempt:${attempt}/${maxAttempts}:${params.errorMessage}`.slice(0, 1000);
    if (job.reservationId !== null && (params.releaseBudget ?? true) && !willRetry) {
      await this.financialGovernor.releaseReservation(params.workspaceId, job.reservationId);
    }
    if (willRetry) {
      await this.db.query(
        `UPDATE nexus_jobs SET status = 'pending', leased_by = NULL, lease_expires_at = $1,
                last_error = $2, updated_at = $3 WHERE id = $4 AND workspace_id = $5`,
        [nextAttemptAt, stored, nowIso, params.jobId, params.workspaceId],
      );
    } else {
      const terminal = params.retryable ? `dead_letter:${stored}`.slice(0, 1000) : stored;
      await this.db.withTransaction(async (tx) => {
        await tx.query(
          `UPDATE nexus_jobs SET status = 'failed', last_error = $1, lease_expires_at = NULL,
                  updated_at = $2 WHERE id = $3 AND workspace_id = $4`,
          [terminal, nowIso, params.jobId, params.workspaceId],
        );
        await this.outbox.enqueue({
          eventId: `nexus.job.dead_letter:${params.jobId}`,
          workspaceId: params.workspaceId,
          eventType: "nexus.job.dead_letter",
          payload: { jobId: params.jobId, attempt, error: params.errorMessage.slice(0, 500) },
          now,
        }, tx);
      });
    }
    const updated = await this.getJob(params.workspaceId, params.jobId);
    return { ...updated, retryScheduled: willRetry, nextAttemptAt };
  }

  public async extendLease(params: {
    workspaceId: string; jobId: string; workerId: string; leaseSeconds?: number; now?: Date;
  }): Promise<string> {
    const now = params.now ?? new Date();
    const expires = new Date(now.getTime() + (params.leaseSeconds ?? 60) * 1000).toISOString();
    const res = await this.db.query(
      `UPDATE nexus_jobs SET lease_expires_at = $1, updated_at = $2
       WHERE id = $3 AND workspace_id = $4 AND status = 'leased' AND leased_by = $5`,
      [expires, now.toISOString(), params.jobId, params.workspaceId, params.workerId],
    );
    if (res.rowCount === 0) throw new ConflictError("Job is not actively leased by this worker");
    await this.recordHeartbeat({ workerId: params.workerId, workspaceId: params.workspaceId, status: "healthy", now });
    return expires;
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
       ORDER BY last_seen_at DESC
       LIMIT 100`,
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
  ): Promise<{ recoveredCount: number; jobIds: string[] }> {
    const nowIso = now.toISOString();
    return this.db.withTransaction(async (tx) => {
      const stale = await tx.query<{ id: string; workspace_id: string; leased_by: string | null }>(
        `SELECT id, workspace_id, leased_by
         FROM nexus_jobs
         WHERE status = 'leased' AND lease_expires_at IS NOT NULL AND lease_expires_at <= $1 LIMIT 100`,
        [nowIso],
      );
      if (stale.rows.length === 0) {
        return { recoveredCount: 0, jobIds: [] };
      }

      const jobIds: string[] = [];
      for (const row of stale.rows) {
        await tx.query(
          `UPDATE nexus_jobs
           SET status = 'pending', leased_by = NULL, lease_expires_at = NULL, updated_at = $1
           WHERE id = $2 AND workspace_id = $3 AND status = 'leased'`,
          [nowIso, row.id, row.workspace_id],
        );
        await this.outbox.enqueue(
          {
            eventId: `nexus.lease.recovered:${row.id}:${nowIso}`,
            workspaceId: row.workspace_id,
            eventType: "nexus.lease.recovered",
            payload: {
              jobId: row.id,
              previousWorkerId: row.leased_by,
              recoveredAtUtc: nowIso,
            },
            now,
          },
          tx,
        );
        jobIds.push(row.id);
      }

      return { recoveredCount: jobIds.length, jobIds };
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

      if (row.reservation_id) {
        await this.financialGovernor.releaseReservation(params.workspaceId, row.reservation_id);
      }

      const reason = (params.reason ?? "Cancelled by owner").slice(0, 500);
      await tx.query(
        `UPDATE nexus_jobs
         SET status = 'cancelled', leased_by = NULL, lease_expires_at = NULL, last_error = $1, updated_at = $2
         WHERE id = $3 AND workspace_id = $4`,
        [reason, nowIso, params.jobId, params.workspaceId],
      );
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
