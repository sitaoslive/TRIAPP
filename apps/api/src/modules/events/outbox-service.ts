import { randomUUID } from "node:crypto";
import {
  DomainEventEnvelopeSchema,
  OutboxRecordSchema,
  type DomainEventEnvelope,
  type OutboxRecord,
} from "@triapp/contracts";
import type { DatabaseClient, QueryExecutor } from "../../db/types.js";
import { NotFoundError, ValidationError } from "../../errors/app-error.js";

export interface EnqueueEventInput {
  eventId?: string;
  workspaceId: string;
  eventType: string;
  payload: Record<string, unknown>;
  maxAttempts?: number;
  now?: Date;
}

export class EventOutboxService {
  private readonly db: DatabaseClient;

  public constructor(db: DatabaseClient) {
    this.db = db;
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

  public async listDuePending(limit = 50, now = new Date()): Promise<OutboxRecord[]> {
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
       ORDER BY created_at ASC
       LIMIT $2`,
      [now.toISOString(), limit],
    );
    return res.rows.map((row) => this.mapRow(row));
  }

  public async markPublished(eventId: string, now = new Date()): Promise<OutboxRecord> {
    const nowIso = now.toISOString();
    const res = await this.db.query(
      `UPDATE event_outbox
       SET status = 'published', last_error = NULL, updated_at = $1
       WHERE event_id = $2`,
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
