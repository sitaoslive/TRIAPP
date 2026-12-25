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
import { EmergencyControlsService } from "../control/emergency-controls.js";

/** Reserved for the durable owner-authorized mission graph; generic API/tool submission cannot claim it. */
export const AGENT_MISSION_JOB_TYPE = "agent.fabric.step";

export interface AgentMissionGraphStep {
  key: string;
  dependsOn: readonly string[];
  spec: Record<string, unknown>;
}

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
    if (input.jobType.trim() === AGENT_MISSION_JOB_TYPE) {
      throw new ValidationError("Agent mission steps must be submitted through the owner-authorized mission graph");
    }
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

  /**
   * Persist only immutable graph metadata; nexus_jobs is the sole execution queue.
   * The mission status CAS serializes concurrent submissions, including PostgreSQL.
   * No provider call or budget reservation occurs here.
   */
  public async submitAgentMissionGraph(input: {
    workspaceId: string; missionId: string; actorUserId: string;
    planSha256: string; steps: readonly AgentMissionGraphStep[]; now?: Date;
  }): Promise<{ missionId: string; planSha256: string; replayed: boolean; jobs: Array<{ stepKey: string; jobId: string }> }> {
    await this.assertExecutionNotHalted(input.workspaceId);
    if (!/^[a-f0-9]{64}$/.test(input.planSha256) || input.steps.length < 1 || input.steps.length > 12) {
      throw new ValidationError("Invalid bounded agent mission graph");
    }
    const now = input.now ?? new Date();
    const at = now.toISOString();
    return this.db.withTransaction(async (tx) => {
      const owner = await tx.query<{ role: string }>(
        "SELECT role FROM workspace_memberships WHERE workspace_id=$1 AND user_id=$2 AND role='owner'",
        [input.workspaceId, input.actorUserId]);
      if (!owner.rows[0]) throw new ConflictError("Mission graph requires a current workspace owner");
      // UPDATE locks the mission row. An existing graph is never rewritten.
      const changed = await tx.query(
        "UPDATE missions SET status='running', updated_at=$1 WHERE id=$2 AND workspace_id=$3 AND status='approved' AND autonomy_level>=2",
        [at, input.missionId, input.workspaceId]);
      const existing = await tx.query<{ step_key: string; job_id: string; plan_sha256: string; actor_user_id: string }>(
        "SELECT step_key, job_id, plan_sha256, actor_user_id FROM mission_agent_steps WHERE workspace_id=$1 AND mission_id=$2 ORDER BY step_key",
        [input.workspaceId, input.missionId]);
      if (existing.rows.length) {
        if (changed.rowCount !== 0 || existing.rows.length !== input.steps.length || existing.rows.some(r =>
          r.plan_sha256 !== input.planSha256 || r.actor_user_id !== input.actorUserId)) {
          throw new ConflictError("Mission already has a different immutable agent plan");
        }
        return { missionId: input.missionId, planSha256: input.planSha256, replayed: true,
          jobs: existing.rows.map(r => ({ stepKey: r.step_key, jobId: r.job_id })) };
      }
      if (changed.rowCount !== 1) throw new ConflictError("Approved internal-autonomy mission required");
      const project = await tx.query<{ status: string }>(
        "SELECT p.status FROM projects p JOIN missions m ON m.project_id=p.id AND m.workspace_id=p.workspace_id WHERE m.workspace_id=$1 AND m.id=$2",
        [input.workspaceId, input.missionId]);
      if (project.rows[0]?.status !== "active") throw new ConflictError("Mission project is not active");
      const jobs = input.steps.map(step => ({ stepKey: step.key, jobId: randomUUID() }));
      const ids = new Map(jobs.map(j => [j.stepKey, j.jobId]));
      if (ids.size !== input.steps.length) throw new ValidationError("Duplicate graph step key");
      for (const step of input.steps) {
        const jobId = ids.get(step.key)!;
        const payload = JSON.stringify({ missionId: input.missionId, stepKey: step.key, planSha256: input.planSha256 });
        await tx.query(
          `INSERT INTO nexus_jobs (id,workspace_id,job_type,idempotency_key,status,estimated_cost_cents,reservation_id,leased_by,lease_expires_at,payload_json,result_json,last_error,created_at,updated_at)
           VALUES ($1,$2,$3,$4,'pending',0,NULL,NULL,NULL,$5,NULL,NULL,$6,$6)`,
          [jobId, input.workspaceId, AGENT_MISSION_JOB_TYPE, `agent-mission:${input.missionId}:${step.key}`, payload, at]);
        await tx.query(
          `INSERT INTO mission_agent_steps (job_id,workspace_id,mission_id,step_key,actor_user_id,plan_sha256,spec_json,created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [jobId, input.workspaceId, input.missionId, step.key, input.actorUserId, input.planSha256, JSON.stringify(step.spec), at]);
        await this.outbox.enqueue({ eventId: `nexus.job.submitted:${jobId}`, workspaceId: input.workspaceId,
          eventType: "nexus.job.submitted", payload: { jobId, jobType: AGENT_MISSION_JOB_TYPE, missionId: input.missionId, estimatedCostCents: 0 }, now }, tx);
      }
      for (const step of input.steps) for (const dependency of step.dependsOn) {
        const prerequisite = ids.get(dependency);
        if (!prerequisite || dependency === step.key) throw new ValidationError("Invalid graph dependency");
        await tx.query("INSERT INTO mission_agent_dependencies (workspace_id,job_id,prerequisite_job_id) VALUES ($1,$2,$3)",
          [input.workspaceId, ids.get(step.key)!, prerequisite]);
      }
      await tx.query(`INSERT INTO audit_logs (id,workspace_id,actor_id,action,resource_type,resource_id,outcome,metadata_json,created_at)
        VALUES ($1,$2,$3,'agent.mission.plan.authorized','mission',$4,'allowed',$5,$6)`,
        [`agent-plan:${input.missionId}`, input.workspaceId, input.actorUserId, input.missionId,
          JSON.stringify({ planSha256: input.planSha256, jobIds: jobs.map(j=>j.jobId), maxCostCents: 0 }), at]);
      return { missionId: input.missionId, planSha256: input.planSha256, replayed: false, jobs };
    });
  }

  public async leaseNextJob(
    workspaceId: string,
    workerId: string,
    leaseSeconds = 60,
    now = new Date(),
    allowAgentMissionSteps = false,
  ): Promise<NexusJob | null> {
    if (!workerId.trim()) {
      throw new ValidationError("workerId is required");
    }
    const nowIso = now.toISOString();
    const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000).toISOString();

    return this.db.withTransaction(async (tx) => {
      const candidate = await tx.query<{ id: string; job_type: string }>(
        `SELECT j.id, j.job_type FROM nexus_jobs j
         WHERE j.workspace_id = $1
           AND ((j.status = 'pending' AND (j.lease_expires_at IS NULL OR j.lease_expires_at <= $2)) OR (j.status = 'leased' AND j.lease_expires_at <= $2))
           AND (j.job_type <> $3 OR ($4 = 1
             AND EXISTS (SELECT 1 FROM mission_agent_steps s JOIN missions m ON m.id=s.mission_id AND m.workspace_id=s.workspace_id
               WHERE s.job_id=j.id AND s.workspace_id=j.workspace_id AND m.status='running')
             AND NOT EXISTS (SELECT 1 FROM mission_agent_dependencies d LEFT JOIN nexus_jobs p ON p.id=d.prerequisite_job_id AND p.workspace_id=d.workspace_id
               WHERE d.job_id=j.id AND d.workspace_id=j.workspace_id AND (p.id IS NULL OR p.status<>'completed'))))
         ORDER BY j.created_at ASC, j.id ASC
         LIMIT 1${this.db.engine === "postgres" ? " FOR UPDATE SKIP LOCKED" : ""}`,
        [workspaceId, nowIso, AGENT_MISSION_JOB_TYPE, allowAgentMissionSteps ? 1 : 0],
      );
      const next = candidate.rows[0];
      if (!next) {
        return null;
      }

      await tx.query(
        `UPDATE nexus_jobs
         SET status = 'leased', leased_by = $1, lease_expires_at = $2, updated_at = $3
         WHERE id = $4 AND workspace_id = $5`,
        [next.job_type === AGENT_MISSION_JOB_TYPE ? `${workerId.trim()}:${randomUUID()}` : workerId.trim(),
          next.job_type === AGENT_MISSION_JOB_TYPE ? new Date(now.getTime() + 180_000).toISOString() : leaseExpiresAt, nowIso, next.id, workspaceId],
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
         WHERE id = $4 AND workspace_id = $5 AND job_type <> $6
           AND ((status = 'pending' AND (lease_expires_at IS NULL OR lease_expires_at <= $3)) OR (status = 'leased' AND lease_expires_at <= $3))`,
        [workerId.trim(), leaseExpiresAt, nowIso, jobId, workspaceId, AGENT_MISSION_JOB_TYPE],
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
      if (job.jobType === AGENT_MISSION_JOB_TYPE) {
        if (!job.leaseExpiresAt || job.leaseExpiresAt <= nowIso) throw new ConflictError("Agent mission lease expired");
        const r = params.result;
        const digest = createHash("sha256").update(JSON.stringify({ draft: r.draft, runId: r.runId, evidenceSha256: r.evidenceSha256 })).digest("hex");
        if (typeof r.draft !== "string" || !r.draft.trim() || r.artifactHash !== digest ||
            !/^[a-f0-9]{64}$/.test(String(r.evidenceSha256)) || params.actualCostCents !== 0 ||
            r.status !== "sentinel_verified_draft" || r.verifiedRevenue !== false) {
          throw new ConflictError("Agent mission step requires persisted independent SENTINEL inspection and zero-cost evidence");
        }
        const binding = await tx.query<{mission_id: string; spec_json: string; actor_user_id: string}>(
          "SELECT mission_id,spec_json,actor_user_id FROM mission_agent_steps WHERE job_id=$1 AND workspace_id=$2",
          [params.jobId, params.workspaceId]);
        const step = binding.rows[0];
        if (!step) throw new ConflictError("Missing agent mission binding");
        const lock = await tx.query("UPDATE missions SET updated_at=$1 WHERE workspace_id=$2 AND id=$3 AND status='running'",
          [nowIso, params.workspaceId, step.mission_id]);
        if (lock.rowCount !== 1) throw new ConflictError("Agent mission is no longer running");
        const agentId = JSON.parse(step.spec_json).step.agentId;
        const verified = await tx.query<{ id: string }>(
          `SELECT q.id FROM quality_inspections q
           JOIN execution_traces t ON t.workspace_id=q.workspace_id AND t.id=$5 AND t.agent_id=$6 AND t.status='completed' AND t.cost_cents=0 AND t.evidence_ref=$7
           JOIN hermes_sessions h ON h.workspace_id=q.workspace_id AND h.id=$8 AND h.mission_id=$9 AND h.owner_user_id=$10 AND h.status='closed'
           WHERE q.id=$1 AND q.workspace_id=$2 AND q.target_id=$3 AND q.target_type='mission_output' AND q.passed=$4
             AND q.evidence_summary LIKE $11`,
          [String(r.inspectionId ?? ""), params.workspaceId, params.jobId, true, String(r.runId), agentId,
            "sha256:" + r.evidenceSha256, String(r.hermesSessionId), step.mission_id, step.actor_user_id,
            "[SENTINEL_INDEPENDENT_V1 policy=% sha256=" + digest.slice(0,16) + "] producer=" + agentId + " %"]);
        if (!verified.rows[0]) throw new ConflictError("Agent mission step requires persisted independent SENTINEL inspection, trace and closed Hermes checkpoint");

      }
      const updated = await tx.query(
        `UPDATE nexus_jobs
         SET status = 'completed', result_json = $1, lease_expires_at = NULL, updated_at = $2
         WHERE id = $3 AND workspace_id = $4 AND status='leased' AND leased_by=$5 AND (job_type <> $6 OR lease_expires_at > $2)`,
        [JSON.stringify(params.result), nowIso, params.jobId, params.workspaceId, params.workerId, AGENT_MISSION_JOB_TYPE],
      );
      if (updated.rowCount !== 1) throw new ConflictError("Job lease lost before completion");
      if (job.jobType === AGENT_MISSION_JOB_TYPE) {
        const linked = await tx.query<{ mission_id: string }>(
          "SELECT mission_id FROM mission_agent_steps WHERE workspace_id=$1 AND job_id=$2",
          [params.workspaceId, params.jobId]);
        const missionId = linked.rows[0]?.mission_id;
        if (!missionId) throw new ConflictError("Missing mission graph binding");
        // Serialize final-state evaluation across concurrently completed siblings.
        await tx.query("UPDATE missions SET updated_at=$1 WHERE workspace_id=$2 AND id=$3 AND status='running'",
          [nowIso, params.workspaceId, missionId]);
        const done = await tx.query(
          `UPDATE missions SET status='completed', updated_at=$1 WHERE workspace_id=$2 AND id=$3 AND status='running'
           AND NOT EXISTS (SELECT 1 FROM mission_agent_steps s JOIN nexus_jobs j ON j.id=s.job_id AND j.workspace_id=s.workspace_id
             WHERE s.workspace_id=$2 AND s.mission_id=$3 AND j.status<>'completed')`,
          [nowIso, params.workspaceId, missionId]);
        if (done.rowCount === 1) await this.outbox.enqueue({
          eventId: `mission.completed:${missionId}`, workspaceId: params.workspaceId, eventType: "mission.completed",
          payload: { missionId, evidenceType: "sentinel_verified_drafts", verifiedRevenue: false }, now }, tx);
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
    const willRetry = job.jobType !== AGENT_MISSION_JOB_TYPE && (params.retryable ?? false) && attempt < maxAttempts;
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
        if (job.jobType === AGENT_MISSION_JOB_TYPE) {
          await tx.query(`UPDATE missions SET status='failed',updated_at=$1 WHERE workspace_id=$2 AND status='running'
            AND id IN (SELECT mission_id FROM mission_agent_steps WHERE workspace_id=$2 AND job_id=$3)`,
            [nowIso, params.workspaceId, params.jobId]);
        }
        const failed = await tx.query(
          `UPDATE nexus_jobs SET status = 'failed', last_error = $1, lease_expires_at = NULL,
                  updated_at = $2 WHERE id = $3 AND workspace_id = $4 AND status='leased' AND leased_by=$5`,
          [terminal, nowIso, params.jobId, params.workspaceId, params.workerId],
        );
        if (failed.rowCount !== 1) throw new ConflictError("Job lease lost before failure settlement");
        if (job.jobType === AGENT_MISSION_JOB_TYPE) {
          const link = await tx.query<{ mission_id: string }>(
            "SELECT mission_id FROM mission_agent_steps WHERE workspace_id=$1 AND job_id=$2",
            [params.workspaceId, params.jobId]);
          const missionId = link.rows[0]?.mission_id;
          if (missionId) {
            await tx.query("UPDATE missions SET status='failed', updated_at=$1 WHERE id=$2 AND workspace_id=$3 AND status='running'",
              [nowIso, missionId, params.workspaceId]);
            await tx.query(`UPDATE nexus_jobs SET status='cancelled',leased_by=NULL,lease_expires_at=NULL,last_error='Dependency or mission failed',updated_at=$1
              WHERE workspace_id=$2 AND status IN ('pending','leased') AND id IN (SELECT job_id FROM mission_agent_steps WHERE workspace_id=$2 AND mission_id=$3)`,
              [nowIso, params.workspaceId, missionId]);
          }
        }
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
       WHERE id = $3 AND workspace_id = $4 AND status = 'leased' AND leased_by = $5
         AND (job_type <> $6 OR lease_expires_at > $7)`,
      [expires, now.toISOString(), params.jobId, params.workspaceId, params.workerId, AGENT_MISSION_JOB_TYPE, now.toISOString()],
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
        const recovered = await tx.query(
          `UPDATE nexus_jobs
           SET status = 'pending', leased_by = NULL, lease_expires_at = NULL, updated_at = $1
           WHERE id = $2 AND workspace_id = $3 AND status = 'leased' AND lease_expires_at <= $1`,
          [nowIso, row.id, row.workspace_id],
        );
        if (recovered.rowCount !== 1) continue;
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

  /**
   * Emergency mission controls (owner-only): pause / resume / cancel /
   * recover a mission with CAS-guarded status transitions.
   *  - pause:   approved|running -> paused; leased steps return to pending
   *             (lease cleared) so no worker can complete into a paused
   *             mission (leaseNextJob/completeJob already require running).
   *  - resume:  paused -> running (agent graph) or approved (no graph);
   *             the canonical emergency halt scopes are honoured first, so
   *             a halted workspace/global scope can never resume execution.
   *  - cancel:  proposed|approved|running|paused|failed -> cancelled;
   *             pending/leased steps are cancelled and their held budget
   *             reservations released in the same transaction.
   *  - recover: failed|cancelled -> paused with non-completed steps reset
   *             to pending (reservation link cleared; a released hold is
   *             never resurrected), or running -> running reclaiming only
   *             expired leases. Recovery never starts execution: the owner
   *             must resume explicitly, which re-checks halt scopes.
   * Pause/cancel/recover-to-paused stay available during an emergency
   * halt — stopping work must never be blocked by the halt itself.
   * Every transition emits an outbox event in the same transaction.
   */
  public async transitionMission(params: {
    workspaceId: string;
    missionId: string;
    actorUserId: string;
    action: "pause" | "resume" | "cancel" | "recover";
    reason?: string;
    now?: Date;
  }): Promise<{
    missionId: string;
    action: string;
    fromStatus: string;
    toStatus: string;
    affectedJobIds: string[];
    releasedReservationIds: string[];
  }> {
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    const reason = (params.reason ?? `Mission ${params.action} by owner`).slice(0, 500);
    if (params.action === "resume") {
      await this.assertExecutionNotHalted(params.workspaceId);
    }
    return this.db.withTransaction(async (tx) => {
      const owner = await tx.query<{ role: string }>(
        "SELECT role FROM workspace_memberships WHERE workspace_id=$1 AND user_id=$2 AND role='owner'",
        [params.workspaceId, params.actorUserId],
      );
      if (!owner.rows[0]) {
        throw new ConflictError(`Mission ${params.action} requires a current workspace owner`);
      }
      const current = await tx.query<{ status: string }>(
        "SELECT status FROM missions WHERE id=$1 AND workspace_id=$2",
        [params.missionId, params.workspaceId],
      );
      const from = current.rows[0]?.status;
      if (!from) throw new NotFoundError("Mission not found in workspace");
      const steps = await tx.query<{ job_id: string; status: string; reservation_id: string | null; lease_expires_at: string | null }>(
        `SELECT s.job_id, j.status, j.reservation_id, j.lease_expires_at
         FROM mission_agent_steps s JOIN nexus_jobs j ON j.id=s.job_id AND j.workspace_id=s.workspace_id
         WHERE s.workspace_id=$1 AND s.mission_id=$2 ORDER BY s.step_key`,
        [params.workspaceId, params.missionId],
      );
      const allowed: Record<string, string[]> = {
        pause: ["approved", "running"],
        resume: ["paused"],
        cancel: ["proposed", "approved", "running", "paused", "failed"],
        recover: ["failed", "cancelled", "running"],
      };
      if (!allowed[params.action]!.includes(from)) {
        throw new ConflictError(`Mission cannot ${params.action} from status "${from}"`);
      }
      const to =
        params.action === "pause" ? "paused"
        : params.action === "cancel" ? "cancelled"
        : params.action === "recover" ? (from === "running" ? "running" : "paused")
        : steps.rows.length > 0 ? "running" : "approved";
      // CAS: the status predicate is the guard against concurrent transitions.
      const cas = await tx.query(
        `UPDATE missions SET status=$1, updated_at=$2 WHERE id=$3 AND workspace_id=$4 AND status=$5`,
        [to, nowIso, params.missionId, params.workspaceId, from],
      );
      if (cas.rowCount !== 1) {
        throw new ConflictError("Mission status changed concurrently; transition requires re-read");
      }
      const affectedJobIds: string[] = [];
      const releasedReservationIds: string[] = [];
      const stepIds = steps.rows.map((s) => s.job_id);
      if (params.action === "pause") {
        for (const s of steps.rows.filter((x) => x.status === "leased")) {
          const r = await tx.query(
            `UPDATE nexus_jobs SET status='pending', leased_by=NULL, lease_expires_at=NULL, updated_at=$1
             WHERE id=$2 AND workspace_id=$3 AND status='leased'`,
            [nowIso, s.job_id, params.workspaceId],
          );
          if (r.rowCount === 1) affectedJobIds.push(s.job_id);
        }
      } else if (params.action === "cancel") {
        for (const s of steps.rows.filter((x) => x.status === "pending" || x.status === "leased")) {
          const r = await tx.query(
            `UPDATE nexus_jobs SET status='cancelled', leased_by=NULL, lease_expires_at=NULL, last_error=$1, updated_at=$2
             WHERE id=$3 AND workspace_id=$4 AND status IN ('pending','leased')`,
            [reason, nowIso, s.job_id, params.workspaceId],
          );
          if (r.rowCount !== 1) continue;
          affectedJobIds.push(s.job_id);
          if (s.reservation_id) {
            // Same held->released CAS as FinancialGovernor.releaseReservation,
            // inline so it commits atomically with the cancellation (the
            // governor opens its own transaction; nesting would deadlock
            // the serialized SQLite writer and split Postgres atomicity).
            const rel = await tx.query(
              `UPDATE budget_reservations SET status='released', settled_cents=0, updated_at=$1
               WHERE id=$2 AND workspace_id=$3 AND status='held'`,
              [nowIso, s.reservation_id, params.workspaceId],
            );
            if (rel.rowCount === 1) releasedReservationIds.push(s.reservation_id);
          }
        }
      } else if (params.action === "recover" && from === "running") {
        for (const s of steps.rows.filter(
          (x) => x.status === "leased" && x.lease_expires_at !== null && x.lease_expires_at <= nowIso,
        )) {
          const r = await tx.query(
            `UPDATE nexus_jobs SET status='pending', leased_by=NULL, lease_expires_at=NULL, updated_at=$1
             WHERE id=$2 AND workspace_id=$3 AND status='leased' AND lease_expires_at <= $1`,
            [nowIso, s.job_id, params.workspaceId],
          );
          if (r.rowCount === 1) affectedJobIds.push(s.job_id);
        }
      } else if (params.action === "recover") {
        for (const s of steps.rows.filter((x) => x.status !== "completed")) {
          const r = await tx.query(
            `UPDATE nexus_jobs SET status='pending', leased_by=NULL, lease_expires_at=NULL,
                    reservation_id=NULL, result_json=NULL, last_error=NULL, updated_at=$1
             WHERE id=$2 AND workspace_id=$3 AND status <> 'completed'`,
            [nowIso, s.job_id, params.workspaceId],
          );
          if (r.rowCount === 1) affectedJobIds.push(s.job_id);
        }
      }
      await this.outbox.enqueue(
        {
          eventId: `mission.${params.action === "resume" ? "resumed" : params.action === "pause" ? "paused" : params.action === "cancel" ? "cancelled" : "recovered"}:${params.missionId}:${nowIso}`,
          workspaceId: params.workspaceId,
          eventType: `mission.${params.action === "resume" ? "resumed" : params.action === "pause" ? "paused" : params.action === "cancel" ? "cancelled" : "recovered"}`,
          payload: {
            missionId: params.missionId, fromStatus: from, toStatus: to,
            actorUserId: params.actorUserId, reason,
            affectedJobIds, releasedReservationIds, stepCount: stepIds.length,
          },
          now,
        },
        tx,
      );
      return {
        missionId: params.missionId, action: params.action,
        fromStatus: from, toStatus: to, affectedJobIds, releasedReservationIds,
      };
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

      if (row.job_type === AGENT_MISSION_JOB_TYPE) {
        const link = await tx.query<{ mission_id: string }>(
          "SELECT mission_id FROM mission_agent_steps WHERE workspace_id=$1 AND job_id=$2",
          [params.workspaceId, params.jobId]);
        if (link.rows[0]) {
          await tx.query("UPDATE missions SET status='cancelled',updated_at=$1 WHERE workspace_id=$2 AND id=$3 AND status='running'",
            [nowIso, params.workspaceId, link.rows[0].mission_id]);
          await tx.query(`UPDATE nexus_jobs SET status='cancelled',leased_by=NULL,lease_expires_at=NULL,last_error='Mission cancelled',updated_at=$1
            WHERE workspace_id=$2 AND status IN ('pending','leased') AND id IN (SELECT job_id FROM mission_agent_steps WHERE workspace_id=$2 AND mission_id=$3)`,
            [nowIso, params.workspaceId, link.rows[0].mission_id]);
        }
      }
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
