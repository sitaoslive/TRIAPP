import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { ValidationError } from "../../errors/app-error.js";
import { routeJarvisMessage } from "./command-center.js";

/**
 * Muse ↔ Jarvis bridge queue — governed, enhance-only.
 *
 * Jarvis enqueues a message; the Muse operator (owner session, cron/hook
 * poll) claims it, executes inside Dani's gates, and writes the result
 * back; Jarvis polls the message for the reply. Publish/send/spend/
 * production intents are never queued as executable work — they return
 * approval_required and must go through the exact one-tap approval lane.
 *
 * Stores: DurableBridgeQueue (jarvis_bridge_messages on the real
 * DatabaseClient — PostgreSQL staging/production, SQLite tests; survives
 * deploys, atomic claim) is wired in app.ts whenever a database engine
 * is configured. The single-instance in-memory functions remain only as
 * the honestly-labeled fallback when no database is configured and for
 * unit tests. Capped, TTL-pruned, idempotent on client key. No new
 * secret is introduced: every route requires the owner session.
 * liveOperatorPoll stays false until an operator poll is live-run.
 */

export type BridgeStatus =
  | "queued" | "claimed" | "completed" | "failed" | "approval_required";

export interface BridgeMessage {
  id: string;
  workspaceId: string;
  text: string;
  route: string;
  status: BridgeStatus;
  idempotencyKey: string;
  createdAt: string;
  claimedAt: string | null;
  completedAt: string | null;
  result: string | null;
  evidence: string | null;
}

const MAX_QUEUE = 100;
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_TEXT = 2000;
const MAX_RESULT = 4000;

const store = new Map<string, BridgeMessage>();
const byIdempotency = new Map<string, string>();

export interface BridgeQueueStatus {
  mode: "governed_queue_poll_writeback";
  store: string;
  durableStore: boolean;
  liveOperatorPoll: false;
  counts: Record<BridgeStatus, number>;
  next: string;
}

/** Async store contract routes depend on (durable DB or memory fallback). */
export interface BridgeQueueStore {
  status(): Promise<BridgeQueueStatus>;
  enqueue(input: { workspaceId: string; text: string; idempotencyKey?: string | undefined }):
    Promise<{ message: BridgeMessage; deduplicated: boolean }>;
  poll(workspaceId: string, limit?: number): Promise<BridgeMessage[]>;
  claim(id: string): Promise<BridgeMessage>;
  writeBack(input: { id: string; result: string; evidence?: string | undefined; failed?: boolean | undefined }):
    Promise<BridgeMessage>;
  get(id: string): Promise<BridgeMessage>;
}

function validatedText(raw: string): string {
  const text = raw.trim();
  if (!text) throw new ValidationError("bridge message text is required");
  if (text.length > MAX_TEXT) {
    throw new ValidationError(`bridge message exceeds ${MAX_TEXT} characters`);
  }
  return text;
}

function idempotencyKeyFor(workspaceId: string, text: string, provided?: string): string {
  return (provided?.trim() ||
    createHash("sha256").update(`${workspaceId}:${text}`).digest("hex")).slice(0, 128);
}

function newBridgeMessage(workspaceId: string, text: string, key: string): BridgeMessage {
  const routing = routeJarvisMessage(text);
  const approval = routing.route === "approval_required";
  return {
    id: randomUUID(),
    workspaceId,
    text,
    route: routing.route,
    status: approval ? "approval_required" : "queued",
    idempotencyKey: key,
    createdAt: new Date().toISOString(),
    claimedAt: null,
    completedAt: null,
    result: approval
      ? "That publishes, sends, spends or deploys — it needs Dani's exact one-tap approval, not bridge execution."
      : null,
    evidence: approval ? "governed_approval_gate" : null,
  };
}

function validatedResult(raw: string): string {
  const result = raw.trim();
  if (!result) throw new ValidationError("bridge result is required");
  if (result.length > MAX_RESULT) {
    throw new ValidationError(`bridge result exceeds ${MAX_RESULT} characters`);
  }
  return result;
}

function prune(now = Date.now()): void {
  for (const [id, m] of store) {
    if (now - Date.parse(m.createdAt) > TTL_MS) {
      store.delete(id);
      byIdempotency.delete(m.idempotencyKey);
    }
  }
}

export function bridgeStatus(): BridgeQueueStatus {
  prune();
  const counts: Record<BridgeStatus, number> = {
    queued: 0, claimed: 0, completed: 0, failed: 0, approval_required: 0,
  };
  for (const m of store.values()) counts[m.status] += 1;
  return {
    mode: "governed_queue_poll_writeback" as const,
    store: "single_instance_memory_resets_on_deploy" as const,
    durableStore: false,
    liveOperatorPoll: false,
    counts,
    next: "claude_operator_cron_poll_then_durable_db_store",
  };
}

export function enqueueBridgeMessage(input: {
  workspaceId: string; text: string; idempotencyKey?: string | undefined;
}): { message: BridgeMessage; deduplicated: boolean } {
  prune();
  const text = validatedText(input.text);
  const key = idempotencyKeyFor(input.workspaceId, text, input.idempotencyKey);
  const existingId = byIdempotency.get(key);
  if (existingId) {
    const existing = store.get(existingId);
    if (existing) return { message: existing, deduplicated: true };
  }
  if (store.size >= MAX_QUEUE) {
    throw new ValidationError("bridge queue is full; operator poll required");
  }
  const message = newBridgeMessage(input.workspaceId, text, key);
  store.set(message.id, message);
  byIdempotency.set(key, message.id);
  return { message, deduplicated: false };
}

/** Operator poll: returns queued messages for a workspace, oldest first.
 * Polling never claims; claim is explicit so a crashed poll loses nothing. */
export function pollBridgeQueue(workspaceId: string, limit = 10): BridgeMessage[] {
  prune();
  return [...store.values()]
    .filter((m) => m.workspaceId === workspaceId && m.status === "queued")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(0, Math.min(Math.max(limit, 1), 25));
}

export function claimBridgeMessage(id: string): BridgeMessage {
  prune();
  const m = store.get(id);
  if (!m) throw new ValidationError("bridge message not found");
  if (m.status === "claimed") return m; // idempotent re-claim by operator
  if (m.status !== "queued") {
    throw new ValidationError(`bridge message is ${m.status}, not claimable`);
  }
  m.status = "claimed";
  m.claimedAt = new Date().toISOString();
  return m;
}

export function writeBackBridgeResult(input: {
  id: string; result: string; evidence?: string | undefined; failed?: boolean | undefined;
}): BridgeMessage {
  prune();
  const m = store.get(input.id);
  if (!m) throw new ValidationError("bridge message not found");
  const result = validatedResult(input.result);
  if (m.status === "completed" || m.status === "failed") {
    if (m.result === result) return m; // idempotent replay
    throw new ValidationError("bridge message already finalized with a different result");
  }
  if (m.status !== "claimed") {
    throw new ValidationError(`bridge message is ${m.status}; claim before write-back`);
  }
  m.status = input.failed ? "failed" : "completed";
  m.result = result;
  m.evidence = input.evidence?.trim().slice(0, 500) || "operator_writeback";
  m.completedAt = new Date().toISOString();
  return m;
}

export function getBridgeMessage(id: string): BridgeMessage {
  prune();
  const m = store.get(id);
  if (!m) throw new ValidationError("bridge message not found");
  return m;
}

/** Test-only reset so suites never leak queue state between cases. */
export function resetBridgeQueueForTests(): void {
  store.clear();
  byIdempotency.clear();
}

/** In-memory fallback adapter (no database configured; labeled honestly). */
export const memoryBridgeQueue: BridgeQueueStore = {
  status: async () => bridgeStatus(),
  enqueue: async (input) => enqueueBridgeMessage(input),
  poll: async (workspaceId, limit) => pollBridgeQueue(workspaceId, limit),
  claim: async (id) => claimBridgeMessage(id),
  writeBack: async (input) => writeBackBridgeResult(input),
  get: async (id) => getBridgeMessage(id),
};

export const JARVIS_BRIDGE_SCHEMA = `
CREATE TABLE IF NOT EXISTS jarvis_bridge_messages (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  text TEXT NOT NULL,
  route TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'claimed', 'completed', 'failed', 'approval_required')),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  claimed_at TEXT,
  completed_at TEXT,
  result TEXT,
  evidence TEXT
);
CREATE INDEX IF NOT EXISTS idx_jarvis_bridge_messages_workspace_status
  ON jarvis_bridge_messages (workspace_id, status, created_at);
`;

interface BridgeRow extends Record<string, unknown> {
  id: string; workspace_id: string; text: string; route: string;
  status: string; idempotency_key: string; created_at: string;
  claimed_at: string | null; completed_at: string | null;
  result: string | null; evidence: string | null;
}

const BRIDGE_COLUMNS =
  "id, workspace_id, text, route, status, idempotency_key, created_at, claimed_at, completed_at, result, evidence";

function isoOrNull(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function toBridgeMessage(r: BridgeRow): BridgeMessage {
  return {
    id: r.id, workspaceId: r.workspace_id, text: r.text, route: r.route,
    status: r.status as BridgeStatus, idempotencyKey: r.idempotency_key,
    createdAt: isoOrNull(r.created_at) ?? "", claimedAt: isoOrNull(r.claimed_at),
    completedAt: isoOrNull(r.completed_at), result: r.result, evidence: r.evidence,
  };
}

/**
 * Durable bridge queue on the real DatabaseClient. Canonical DDL lives
 * in supabase/migrations/*_triapp_jarvis_bridge_messages.sql (triapp
 * schema, RLS workspace policy) with SQLite mirrors in db/schema.ts and
 * the Python worker; ensureSchema() applies the same additive DDL
 * idempotently so staging works before/after the migration is applied
 * (search_path=triapp on PostgreSQL). Claim is a single conditional
 * UPDATE, so two operator polls can never both claim one message.
 */
export class DurableBridgeQueue implements BridgeQueueStore {
  private schemaReady: Promise<void> | undefined;

  public constructor(private readonly db: DatabaseClient) {}

  public async ensureSchema(): Promise<void> {
    if (!this.schemaReady) {
      this.schemaReady = this.db.exec(JARVIS_BRIDGE_SCHEMA).catch((error: unknown) => {
        this.schemaReady = undefined; // retry next call, never cache failure
        throw error;
      });
    }
    return this.schemaReady;
  }

  private async prune(): Promise<void> {
    await this.ensureSchema();
    const cutoff = new Date(Date.now() - TTL_MS).toISOString();
    await this.db.query(
      "DELETE FROM jarvis_bridge_messages WHERE created_at < $1", [cutoff]);
  }

  private async byId(id: string): Promise<BridgeMessage | null> {
    const { rows } = await this.db.query<BridgeRow>(
      `SELECT ${BRIDGE_COLUMNS} FROM jarvis_bridge_messages WHERE id = $1`, [id]);
    return rows[0] ? toBridgeMessage(rows[0]) : null;
  }

  public async status(): Promise<BridgeQueueStatus> {
    await this.prune();
    const { rows } = await this.db.query<{ status: string; c: number | string }>(
      "SELECT status, COUNT(*) AS c FROM jarvis_bridge_messages GROUP BY status");
    const counts: Record<BridgeStatus, number> = {
      queued: 0, claimed: 0, completed: 0, failed: 0, approval_required: 0,
    };
    for (const r of rows) {
      if (r.status in counts) counts[r.status as BridgeStatus] = Number(r.c);
    }
    return {
      mode: "governed_queue_poll_writeback",
      store: `durable_db_${this.db.engine}`,
      durableStore: true,
      liveOperatorPoll: false,
      counts,
      next: "claude_operator_cron_poll_live_run",
    };
  }

  public async enqueue(input: {
    workspaceId: string; text: string; idempotencyKey?: string | undefined;
  }): Promise<{ message: BridgeMessage; deduplicated: boolean }> {
    await this.prune();
    const text = validatedText(input.text);
    const key = idempotencyKeyFor(input.workspaceId, text, input.idempotencyKey);
    const existing = await this.db.query<BridgeRow>(
      `SELECT ${BRIDGE_COLUMNS} FROM jarvis_bridge_messages WHERE idempotency_key = $1`,
      [key]);
    if (existing.rows[0]) {
      return { message: toBridgeMessage(existing.rows[0]), deduplicated: true };
    }
    const size = await this.db.query<{ c: number | string }>(
      "SELECT COUNT(*) AS c FROM jarvis_bridge_messages");
    if (Number(size.rows[0]?.c ?? 0) >= MAX_QUEUE) {
      throw new ValidationError("bridge queue is full; operator poll required");
    }
    const message = newBridgeMessage(input.workspaceId, text, key);
    const inserted = await this.db.query(
      `INSERT INTO jarvis_bridge_messages
         (id, workspace_id, text, route, status, idempotency_key, created_at, claimed_at, completed_at, result, evidence)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, NULL, $8, $9)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [message.id, message.workspaceId, message.text, message.route,
       message.status, message.idempotencyKey, message.createdAt,
       message.result, message.evidence]);
    if (inserted.rowCount === 0) { // concurrent enqueue won the key
      const winner = await this.db.query<BridgeRow>(
        `SELECT ${BRIDGE_COLUMNS} FROM jarvis_bridge_messages WHERE idempotency_key = $1`,
        [key]);
      if (winner.rows[0]) {
        return { message: toBridgeMessage(winner.rows[0]), deduplicated: true };
      }
    }
    return { message, deduplicated: false };
  }

  public async poll(workspaceId: string, limit = 10): Promise<BridgeMessage[]> {
    await this.prune();
    const bounded = Math.min(Math.max(limit, 1), 25);
    const { rows } = await this.db.query<BridgeRow>(
      `SELECT ${BRIDGE_COLUMNS} FROM jarvis_bridge_messages
       WHERE workspace_id = $1 AND status = 'queued'
       ORDER BY created_at ASC LIMIT $2`,
      [workspaceId, bounded]);
    return rows.map(toBridgeMessage);
  }

  public async claim(id: string): Promise<BridgeMessage> {
    await this.prune();
    const now = new Date().toISOString();
    const claimed = await this.db.query(
      `UPDATE jarvis_bridge_messages SET status = 'claimed', claimed_at = $1
       WHERE id = $2 AND status = 'queued'`, [now, id]);
    const message = await this.byId(id);
    if (!message) throw new ValidationError("bridge message not found");
    if (claimed.rowCount > 0 || message.status === "claimed") return message;
    throw new ValidationError(`bridge message is ${message.status}, not claimable`);
  }

  public async writeBack(input: {
    id: string; result: string; evidence?: string | undefined; failed?: boolean | undefined;
  }): Promise<BridgeMessage> {
    await this.prune();
    const result = validatedResult(input.result);
    const current = await this.byId(input.id);
    if (!current) throw new ValidationError("bridge message not found");
    if (current.status === "completed" || current.status === "failed") {
      if (current.result === result) return current; // idempotent replay
      throw new ValidationError("bridge message already finalized with a different result");
    }
    if (current.status !== "claimed") {
      throw new ValidationError(`bridge message is ${current.status}; claim before write-back`);
    }
    const updated = await this.db.query(
      `UPDATE jarvis_bridge_messages
       SET status = $1, result = $2, evidence = $3, completed_at = $4
       WHERE id = $5 AND status = 'claimed'`,
      [input.failed ? "failed" : "completed", result,
       input.evidence?.trim().slice(0, 500) || "operator_writeback",
       new Date().toISOString(), input.id]);
    const after = await this.byId(input.id);
    if (!after) throw new ValidationError("bridge message not found");
    if (updated.rowCount === 0 && after.result !== result) {
      throw new ValidationError("bridge message already finalized with a different result");
    }
    return after;
  }

  public async get(id: string): Promise<BridgeMessage> {
    await this.prune();
    const message = await this.byId(id);
    if (!message) throw new ValidationError("bridge message not found");
    return message;
  }
}
