import { randomUUID } from "node:crypto";
import {
  DomainEventEnvelopeSchema,
  OutboxRecordSchema,
  type DomainEventEnvelope,
  type OutboxRecord,
} from "@triapp/contracts";
import type { DatabaseClient, QueryExecutor } from "../../db/types.js";
import { NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { Logger } from "../../logging/logger.js";

export interface EnqueueEventInput {
  eventId?: string;
  workspaceId: string;
  eventType: string;
  payload: Record<string, unknown>;
  maxAttempts?: number;
  now?: Date;
}

export type OutboxSink = (event: OutboxRecord & { payload: Record<string, unknown> }) => Promise<void>;

export class EventOutboxService {
  private readonly db: DatabaseClient;
  private readonly logger: Logger | undefined;
  private readonly alertHook: ((kind: string, detail: Record<string, unknown>) => void) | undefined;

  public constructor(db: DatabaseClient, opts?: {
    logger?: Logger;
    alertHook?: (kind: string, detail: Record<string, unknown>) => void;
  }) {
    this.db = db;
    this.logger = opts?.logger;
    this.alertHook = opts?.alertHook;
  }

  public async enqueue(
    input: EnqueueEventInput,
    executor: QueryExecutor = this.db,
  ): Promise<{ record: OutboxRecord; deduplicated: boolean }> {
    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const eventId = input.eventId?.trim() || randomUUID();
    const maxAttempts = input.maxAttempts ?? 5;

    if (!Number.isInteger(maxAttempts) || maxAttempts <= 0 || maxAttempts > 50) {
      throw new ValidationError("maxAttempts must be an integer between 1 and 50");
    }

    const envelope: DomainEventEnvelope = DomainEventEnvelopeSchema.parse({
      schemaVersion: 1,
      eventId,
      workspaceId: input.workspaceId,
      eventType: input.eventType,
      occurredAt: nowIso,
      payload: input.payload,
    });

    const existing = await executor.query<{
      event_id: string;
      workspace_id: string;
      event_type: string;
      payload_json: string;
      status: string;
      attempts: number;
      max_attempts: number;
      next_attempt_at: string;
      last_error: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT event_id, workspace_id, event_type, payload_json, status, attempts, max_attempts, next_attempt_at, last_error, created_at, updated_at
       FROM event_outbox WHERE event_id = $1`,
      [eventId],
    );

    if (existing.rows[0]) {
      return {
        record: this.mapRow(existing.rows[0]),
        deduplicated: true,
      };
    }

    const payloadJson = JSON.stringify(envelope);
    await executor.query(
      `INSERT INTO event_outbox
        (event_id, workspace_id, event_type, payload_json, status, attempts, max_attempts, next_attempt_at, last_error, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'pending', 0, $5, $6, NULL, $7, $8)`,
      [
        eventId,
        input.workspaceId,
        input.eventType,
        payloadJson,
        maxAttempts,
        nowIso,
        nowIso,
        nowIso,
      ],
    );

    return {
      record: OutboxRecordSchema.parse({
        eventId,
        workspaceId: input.workspaceId,
        eventType: input.eventType,
        payloadJson,
        status: "pending",
        attempts: 0,
        maxAttempts,
        nextAttemptAt: nowIso,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
      deduplicated: false,
    };
  }

  public async listDuePending(limit = 50, now = new Date(), workspaceId?: string): Promise<OutboxRecord[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const res = await this.db.query<{
      event_id: string;
      workspace_id: string;
      event_type: string;
      payload_json: string;
      status: string;
      attempts: number;
      max_attempts: number;
      next_attempt_at: string;
      last_error: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT event_id, workspace_id, event_type, payload_json, status, attempts, max_attempts, next_attempt_at, last_error, created_at, updated_at
       FROM event_outbox
       WHERE status = 'pending' AND next_attempt_at <= $1
         AND ($3 IS NULL OR workspace_id = $3)
       ORDER BY created_at ASC
       LIMIT $2`,
      [now.toISOString(), safeLimit, workspaceId ?? null],
    );
    return res.rows.map((row) => this.mapRow(row));
  }

  /**
   * Claim + publish due events (D-001). Claim pushes next_attempt_at to a lease
   * expiry via conditional update; only the winner publishes. Sink must honor
   * eventId idempotency (at-least-once). No sink -> fail-closed, never fake publish.
   */
  public async drain(params: {
    sink?: OutboxSink;
    limit?: number;
    workspaceId?: string;
    leaseSeconds?: number;
    now?: Date;
    correlationId?: string;
  }): Promise<{ processed: number; published: number; failed: number; deadLettered: number; claimed: number }> {
    if (!params.sink) {
      throw new PolicyBlockedError(
        "Outbox sink not configured; drain fails closed (events remain pending)",
        "TRANSPORT_UNCONFIGURED", 503);
    }
    const now = params.now ?? new Date();
    const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 25)));
    const leaseUntil = new Date(now.getTime() + Math.max(10, Math.min(params.leaseSeconds ?? 120, 3600)) * 1000).toISOString();
    const due = await this.listDuePending(limit, now, params.workspaceId);
    let published = 0, failed = 0, deadLettered = 0, claimed = 0;
    for (const event of due) {
      const claim = await this.db.query(
        `UPDATE event_outbox SET next_attempt_at = $1, updated_at = $2
         WHERE event_id = $3 AND status = 'pending' AND next_attempt_at = $4`,
        [leaseUntil, now.toISOString(), event.eventId, event.nextAttemptAt],
      );
      if (claim.rowCount === 0) continue;
      claimed += 1;
      let payload: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(event.payloadJson) as { payload?: Record<string, unknown> };
        payload = parsed.payload ?? (parsed as Record<string, unknown>);
      } catch { payload = {}; }
      try {
        await params.sink({ ...event, payload });
        await this.markPublished(event.eventId, now);
        published += 1;
      } catch (error) {
        const updated = await this.recordFailure(event.eventId,
          error instanceof Error ? error.message : String(error), now);
        if (updated.status === "dead_letter") {
          deadLettered += 1;
          this.alertHook?.("outbox_dead_letter", { eventId: event.eventId, workspaceId: event.workspaceId });
        } else failed += 1;
        this.logger?.warn("outbox_publish_failed", { correlationId: params.correlationId,
          eventId: event.eventId, status: updated.status });
      }
    }
    this.logger?.info("outbox_drain_completed", { correlationId: params.correlationId,
      processed: due.length, claimed, published, failed, deadLettered });
    return { processed: due.length, published, failed, deadLettered, claimed };
  }

  public async markPublished(eventId: string, now = new Date()): Promise<OutboxRecord> {
    const nowIso = now.toISOString();
    const res = await this.db.query(
      `UPDATE event_outbox
       SET status = 'published', last_error = NULL, updated_at = $1
       WHERE event_id = $2 AND status = 'pending'`,
      [nowIso, eventId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundError(`Outbox event not found: ${eventId}`);
    }
    return this.getById(eventId);
  }

  public async recordFailure(
    eventId: string,
    errorMessage: string,
    now = new Date(),
  ): Promise<OutboxRecord> {
    const current = await this.getById(eventId);
    const nextAttempts = current.attempts + 1;
    const deadLetter = nextAttempts >= current.maxAttempts;
    const backoffSeconds = Math.min(3600, Math.pow(2, nextAttempts) * 5);
    const nextAttemptAt = new Date(now.getTime() + backoffSeconds * 1000).toISOString();
    const nowIso = now.toISOString();

    await this.db.query(
      `UPDATE event_outbox
       SET status = $1, attempts = $2, next_attempt_at = $3, last_error = $4, updated_at = $5
       WHERE event_id = $6`,
      [
        deadLetter ? "dead_letter" : "pending",
        nextAttempts,
        nextAttemptAt,
        errorMessage.slice(0, 1000),
        nowIso,
        eventId,
      ],
    );

    return this.getById(eventId);
  }

  public async getById(eventId: string): Promise<OutboxRecord> {
    const res = await this.db.query<{
      event_id: string;
      workspace_id: string;
      event_type: string;
      payload_json: string;
      status: string;
      attempts: number;
      max_attempts: number;
      next_attempt_at: string;
      last_error: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT event_id, workspace_id, event_type, payload_json, status, attempts, max_attempts, next_attempt_at, last_error, created_at, updated_at
       FROM event_outbox WHERE event_id = $1`,
      [eventId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError(`Outbox event not found: ${eventId}`);
    }
    return this.mapRow(row);
  }

  public async listRecentEvents(
    workspaceId: string,
    limit = 25,
  ): Promise<OutboxRecord[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const res = await this.db.query<{
      event_id: string;
      workspace_id: string;
      event_type: string;
      payload_json: string;
      status: string;
      attempts: number;
      max_attempts: number;
      next_attempt_at: string;
      last_error: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT event_id, workspace_id, event_type, payload_json, status, attempts, max_attempts, next_attempt_at, last_error, created_at, updated_at
       FROM event_outbox
       WHERE workspace_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [workspaceId, safeLimit],
    );
    return res.rows.map((r) => this.mapRow(r));
  }

  private mapRow(row: {
    event_id: string;
    workspace_id: string;
    event_type: string;
    payload_json: string;
    status: string;
    attempts: number;
    max_attempts: number;
    next_attempt_at: string;
    last_error: string | null;
    created_at: string;
    updated_at: string;
  }): OutboxRecord {
    return OutboxRecordSchema.parse({
      eventId: row.event_id,
      workspaceId: row.workspace_id,
      eventType: row.event_type,
      payloadJson: row.payload_json,
      status: row.status,
      attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts),
      nextAttemptAt: row.next_attempt_at,
      lastError: row.last_error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }
}
