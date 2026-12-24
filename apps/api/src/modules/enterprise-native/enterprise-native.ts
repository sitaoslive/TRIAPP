import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseClient, QueryExecutor } from "../../db/types.js";
import { AppError } from "../../errors/app-error.js";

/**
 * Stage 4 native enterprise integration (RC 80dd670 ported to TRIAPP).
 *
 * Ports the behaviors proven in the isolated enterprise-core / stage4-native
 * reference implementation (42 + 13 executable tests) onto TRIAPP's real
 * DatabaseClient: PostgreSQL in staging/production (claim uses
 * SELECT ... FOR UPDATE SKIP LOCKED), SQLite in tests (BEGIN IMMEDIATE
 * serialization via SqliteDatabaseClient.withTransaction). Tables are
 * enterprise_-prefixed; see supabase/migrations/20261224120000_*.
 *
 * No simulated metrics: every read derives from persisted rows. Synthetic
 * ledger entries never count as real revenue. Production remains NO-GO
 * until independently certified and explicitly authorized by the owner.
 */

export class EnterpriseGateError extends AppError {
  public constructor(message: string, statusCode = 403) {
    super({
      code: statusCode === 401 ? "AUTHENTICATION_INVALID"
        : statusCode === 404 ? "NOT_FOUND"
        : statusCode === 409 ? "CONFLICT"
        : statusCode === 400 || statusCode === 413 ? "VALIDATION_ERROR"
        : statusCode === 503 ? "SERVICE_UNAVAILABLE"
        : "AUTHORIZATION_DENIED",
      statusCode,
      message,
    });
    this.name = "EnterpriseGateError";
  }
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function canon(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canon).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${canon(v)}`);
  return `{${entries.join(",")}}`;
}

const nowSec = (): number => Date.now() / 1000;

export const ENTERPRISE_NATIVE_SCHEMA = `
CREATE TABLE IF NOT EXISTS enterprise_principals (
  id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, scopes TEXT NOT NULL,
  businesses TEXT NOT NULL, expires_at DOUBLE PRECISION, revoked INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS enterprise_requirements (
  id TEXT PRIMARY KEY, parent_id TEXT, business TEXT NOT NULL, type TEXT NOT NULL,
  title TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL,
  dependencies TEXT DEFAULT '[]', evidence TEXT DEFAULT '[]', superseded_by TEXT,
  version INTEGER DEFAULT 1, updated_at DOUBLE PRECISION);
CREATE TABLE IF NOT EXISTS enterprise_missions (
  id TEXT PRIMARY KEY, idempotency_key TEXT UNIQUE NOT NULL, requirement_id TEXT,
  business TEXT NOT NULL, title TEXT NOT NULL, status TEXT DEFAULT 'queued',
  priority INTEGER DEFAULT 50, budget_cents INTEGER DEFAULT 0,
  spent_cents INTEGER DEFAULT 0, worker TEXT, fence INTEGER DEFAULT 0,
  lease_expires_at DOUBLE PRECISION, attempts INTEGER DEFAULT 0,
  max_attempts INTEGER DEFAULT 3, checkpoint TEXT, result TEXT,
  created_at DOUBLE PRECISION, updated_at DOUBLE PRECISION);
CREATE INDEX IF NOT EXISTS enterprise_missions_claim_idx
  ON enterprise_missions(status, priority, created_at);
CREATE TABLE IF NOT EXISTS enterprise_mission_events (
  id TEXT PRIMARY KEY, mission_id TEXT, business TEXT, kind TEXT, detail TEXT,
  cost_cents INTEGER DEFAULT 0, ts DOUBLE PRECISION);
CREATE TABLE IF NOT EXISTS enterprise_approvals (
  id TEXT PRIMARY KEY, business TEXT NOT NULL, action_hash TEXT NOT NULL,
  nonce TEXT NOT NULL, expires_at DOUBLE PRECISION NOT NULL,
  consumed_at DOUBLE PRECISION, created_at DOUBLE PRECISION);
CREATE TABLE IF NOT EXISTS enterprise_inbox (
  provider TEXT, event_id TEXT, payload TEXT, status TEXT DEFAULT 'received',
  PRIMARY KEY (provider, event_id));
CREATE TABLE IF NOT EXISTS enterprise_outbox (
  id TEXT PRIMARY KEY, idempotency_key TEXT UNIQUE NOT NULL, business TEXT NOT NULL,
  effect TEXT NOT NULL, status TEXT DEFAULT 'pending', result TEXT,
  created_at DOUBLE PRECISION);
CREATE TABLE IF NOT EXISTS enterprise_ledger (
  id TEXT PRIMARY KEY, idempotency_key TEXT UNIQUE NOT NULL, business TEXT NOT NULL,
  kind TEXT NOT NULL, amount_cents INTEGER NOT NULL, synthetic INTEGER DEFAULT 0,
  ts DOUBLE PRECISION);
CREATE TABLE IF NOT EXISTS enterprise_learning (
  id TEXT PRIMARY KEY, topic TEXT, failure TEXT, correction TEXT,
  regression TEXT, ts DOUBLE PRECISION);
`;

type Row = Record<string, unknown>;

export const ENTERPRISE_METHOD_SCOPES: Record<string, string> = {
  capabilities: "read", state: "read", "mission.create": "mission:write",
  "mission.status": "read", "mission.cancel": "mission:write",
  "mission.resume": "mission:write", "mission.claim": "mission:write",
  "mission.complete": "mission:write", evidence: "read",
  "requirement.upsert": "admin", "requirement.mission": "mission:write",
  "jarvis.today": "read", "jarvis.money": "read", "jarvis.missions": "read",
  "jarvis.activity": "read", "jarvis.requirements": "read", "jarvis.approvals": "read",
};

export interface EnterpriseNativeOptions {
  /** Bootstrap service identity (e.g. INTERNAL_WORKER_SECRET). Hashed at rest. */
  bootstrapToken?: string | undefined;
}

export class EnterpriseNativeService {
  private readonly db: DatabaseClient;
  private readonly bootstrapToken: string | undefined;
  private schemaReady: Promise<void> | undefined;

  public constructor(db: DatabaseClient, opts: EnterpriseNativeOptions = {}) {
    this.db = db;
    this.bootstrapToken = opts.bootstrapToken?.trim() || undefined;
  }

  public async ensureSchema(): Promise<void> {
    if (!this.schemaReady) {
      this.schemaReady = (async () => {
        await this.db.exec(ENTERPRISE_NATIVE_SCHEMA);
        if (this.bootstrapToken) {
          await this.db.query(
            `INSERT INTO enterprise_principals (id, token_hash, scopes, businesses, expires_at, revoked)
             VALUES ($1, $2, $3, $4, NULL, 0) ON CONFLICT (token_hash) DO NOTHING`,
            [randomUUID(), hash(this.bootstrapToken),
             JSON.stringify(["read", "mission:write", "admin"]), JSON.stringify(["*"])],
          );
        }
      })();
    }
    return this.schemaReady;
  }

  private async event(tx: QueryExecutor, missionId: string, business: string,
                      kind: string, detail = "", costCents = 0): Promise<void> {
    await tx.query(
      `INSERT INTO enterprise_mission_events (id, mission_id, business, kind, detail, cost_cents, ts)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [randomUUID(), missionId, business, kind, detail, costCents, nowSec()],
    );
  }

  // --- scoped service identities: hashed tokens, expiry, revocation
  public async addPrincipal(token: string, scopes: string[], businesses: string[],
                            expiresAt?: number): Promise<string> {
    await this.ensureSchema();
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO enterprise_principals (id, token_hash, scopes, businesses, expires_at, revoked)
       VALUES ($1, $2, $3, $4, $5, 0)`,
      [id, hash(token), JSON.stringify(scopes), JSON.stringify(businesses), expiresAt ?? null],
    );
    return id;
  }

  public async revokePrincipal(id: string): Promise<void> {
    await this.ensureSchema();
    await this.db.query(`UPDATE enterprise_principals SET revoked = 1 WHERE id = $1`, [id]);
  }

  public async authenticate(token: string, scope: string, business?: string): Promise<string> {
    await this.ensureSchema();
    if (!token) throw new EnterpriseGateError("unauthorized", 401);
    const { rows } = await this.db.query(
      `SELECT id, token_hash, scopes, businesses, expires_at, revoked
       FROM enterprise_principals WHERE token_hash = $1`, [hash(token)],
    );
    const row = rows[0] as Row | undefined;
    if (!row || Number(row.revoked) === 1) throw new EnterpriseGateError("unauthorized", 401);
    const stored = Buffer.from(String(row.token_hash));
    const presented = Buffer.from(hash(token));
    if (stored.length !== presented.length || !timingSafeEqual(stored, presented)) {
      throw new EnterpriseGateError("unauthorized", 401);
    }
    if (row.expires_at !== null && row.expires_at !== undefined && nowSec() > Number(row.expires_at)) {
      throw new EnterpriseGateError("credential expired", 401);
    }
    const scopes = JSON.parse(String(row.scopes)) as string[];
    if (!scopes.includes(scope) && !scopes.includes("*")) {
      throw new EnterpriseGateError(`missing scope ${scope}`);
    }
    if (business) {
      const businesses = JSON.parse(String(row.businesses)) as string[];
      if (!businesses.includes(business) && !businesses.includes("*")) {
        throw new EnterpriseGateError("cross-business access denied");
      }
    }
    return String(row.id);
  }

  // --- requirements registry, computed dashboard, requirement -> mission
  public async upsertRequirement(input: {
    id: string; business: string; type: string; title: string; source: string;
    status?: string | undefined; parentId?: string | undefined;
    dependencies?: string[] | undefined; evidence?: unknown[] | undefined;
  }): Promise<number> {
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      const old = await tx.query(
        `SELECT version FROM enterprise_requirements WHERE id = $1`, [input.id]);
      const version = old.rows[0] ? Number((old.rows[0] as Row).version) + 1 : 1;
      await tx.query(
        `INSERT INTO enterprise_requirements
           (id, parent_id, business, type, title, source, status, dependencies, evidence, superseded_by, version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, $10, $11)
         ON CONFLICT (id) DO UPDATE SET parent_id = EXCLUDED.parent_id,
           business = EXCLUDED.business, type = EXCLUDED.type, title = EXCLUDED.title,
           source = EXCLUDED.source, status = EXCLUDED.status,
           dependencies = EXCLUDED.dependencies, evidence = EXCLUDED.evidence,
           version = EXCLUDED.version, updated_at = EXCLUDED.updated_at`,
        [input.id, input.parentId ?? null, input.business, input.type, input.title,
         input.source, input.status ?? "discovered",
         JSON.stringify(input.dependencies ?? []), JSON.stringify(input.evidence ?? []),
         version, nowSec()],
      );
      return version;
    });
  }

  public async dashboard(): Promise<{ total: number; byStatus: Record<string, number> }> {
    await this.ensureSchema();
    const { rows } = await this.db.query(
      `SELECT status, COUNT(*) AS c FROM enterprise_requirements GROUP BY status`);
    const byStatus: Record<string, number> = {};
    let total = 0;
    for (const r of rows as Row[]) {
      byStatus[String(r.status)] = Number(r.c);
      total += Number(r.c);
    }
    return { total, byStatus };
  }

  public async ensureMissionForRequirement(requirementId: string): Promise<Row | null> {
    await this.ensureSchema();
    const { rows } = await this.db.query(
      `SELECT id, parent_id, business, type, title, source, status, dependencies, evidence, superseded_by, version, updated_at FROM enterprise_requirements WHERE id = $1`, [requirementId]);
    const req = rows[0] as Row | undefined;
    if (!req) throw new EnterpriseGateError("unknown requirement", 404);
    if (["independently_verified", "commercially_proven", "superseded"].includes(String(req.status))) {
      return null;
    }
    const deps = JSON.parse(String(req.dependencies ?? "[]")) as string[];
    for (const dep of deps) {
      const d = await this.db.query(
        `SELECT status FROM enterprise_requirements WHERE id = $1`, [dep]);
      const status = d.rows[0] ? String((d.rows[0] as Row).status) : "";
      if (!["independently_verified", "commercially_proven", "deployed"].includes(status)) {
        throw new EnterpriseGateError(`broken dependency ${dep}`, 409);
      }
    }
    return this.createMission({
      idempotencyKey: `req:${requirementId}:v${Number(req.version)}`,
      business: String(req.business),
      title: `Resolve ${requirementId}: ${String(req.title)}`,
      requirementId,
    });
  }

  // --- missions: idempotent create, leased claim + fencing, DLQ, budget
  public async createMission(input: {
    idempotencyKey: string; business: string; title: string;
    priority?: number | undefined; budgetCents?: number | undefined;
    requirementId?: string | undefined; maxAttempts?: number | undefined;
  }): Promise<Row> {
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      const old = await tx.query(
        `SELECT id, idempotency_key, requirement_id, business, title, status, priority, budget_cents, spent_cents, worker, fence, lease_expires_at, attempts, max_attempts, checkpoint, result, created_at, updated_at FROM enterprise_missions WHERE idempotency_key = $1`, [input.idempotencyKey]);
      if (old.rows[0]) return { ...(old.rows[0] as Row), duplicate: true };
      const id = randomUUID();
      const now = nowSec();
      await tx.query(
        `INSERT INTO enterprise_missions
           (id, idempotency_key, requirement_id, business, title, priority, budget_cents, max_attempts, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [id, input.idempotencyKey, input.requirementId ?? null, input.business, input.title,
         input.priority ?? 50, input.budgetCents ?? 0, input.maxAttempts ?? 3, now, now],
      );
      const created = await tx.query(
        `SELECT id, idempotency_key, requirement_id, business, title, status, priority, budget_cents, spent_cents, worker, fence, lease_expires_at, attempts, max_attempts, checkpoint, result, created_at, updated_at FROM enterprise_missions WHERE idempotency_key = $1`, [input.idempotencyKey]);
      const row = created.rows[0] as Row;
      if (String(row.id) === id) await this.event(tx, id, input.business, "created", input.title);
      return { ...row, duplicate: String(row.id) !== id };
    });
  }

  public async claim(worker: string, leaseSeconds = 60): Promise<Row | null> {
    await this.ensureSchema();
    const now = nowSec();
    if (this.db.engine === "postgres") {
      // Real concurrency: row lock + SKIP LOCKED, single statement.
      const { rows } = await this.db.query(
        `UPDATE enterprise_missions SET status = 'running', worker = $1,
           fence = fence + 1, lease_expires_at = $2, attempts = attempts + 1, updated_at = $3
         WHERE id = (SELECT id FROM enterprise_missions
                     WHERE status = 'queued'
                        OR (status = 'running' AND lease_expires_at < $3)
                     ORDER BY priority DESC, created_at ASC
                     FOR UPDATE SKIP LOCKED LIMIT 1)
         RETURNING id, idempotency_key, requirement_id, business, title, status, priority, budget_cents, spent_cents, worker, fence, lease_expires_at, attempts, max_attempts, checkpoint, result, created_at, updated_at`,
        [worker, now + leaseSeconds, now],
      );
      const row = rows[0] as Row | undefined;
      if (!row) return null;
      await this.event(this.db, String(row.id), String(row.business), "claimed",
                       `${worker} fence=${Number(row.fence)}`);
      return row;
    }
    return this.db.withTransaction(async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, idempotency_key, requirement_id, business, title, status, priority, budget_cents, spent_cents, worker, fence, lease_expires_at, attempts, max_attempts, checkpoint, result, created_at, updated_at FROM enterprise_missions
         WHERE status = 'queued' OR (status = 'running' AND lease_expires_at < $1)
         ORDER BY priority DESC, created_at ASC LIMIT 1`, [now]);
      const row = rows[0] as Row | undefined;
      if (!row) return null;
      const fence = Number(row.fence) + 1;
      await tx.query(
        `UPDATE enterprise_missions SET status = 'running', worker = $1, fence = $2,
           lease_expires_at = $3, attempts = attempts + 1, updated_at = $4 WHERE id = $5`,
        [worker, fence, now + leaseSeconds, now, String(row.id)],
      );
      await this.event(tx, String(row.id), String(row.business), "claimed",
                       `${worker} fence=${fence}`);
      const after = await tx.query(
        `SELECT id, idempotency_key, requirement_id, business, title, status, priority, budget_cents, spent_cents, worker, fence, lease_expires_at, attempts, max_attempts, checkpoint, result, created_at, updated_at FROM enterprise_missions WHERE id = $1`, [String(row.id)]);
      return after.rows[0] as Row;
    });
  }

  private async leased(tx: QueryExecutor, missionId: string, worker: string,
                       fence: number): Promise<Row> {
    const { rows } = await tx.query(
      `SELECT id, idempotency_key, requirement_id, business, title, status, priority, budget_cents, spent_cents, worker, fence, lease_expires_at, attempts, max_attempts, checkpoint, result, created_at, updated_at FROM enterprise_missions WHERE id = $1`, [missionId]);
    const row = rows[0] as Row | undefined;
    if (!row) throw new EnterpriseGateError("unknown mission", 404);
    if (String(row.status) !== "running" || String(row.worker) !== worker
        || Number(row.fence) !== fence) {
      throw new EnterpriseGateError("stale worker / fencing mismatch", 409);
    }
    if (row.lease_expires_at !== null && row.lease_expires_at !== undefined
        && nowSec() > Number(row.lease_expires_at)) {
      throw new EnterpriseGateError("lease expired", 409);
    }
    return row;
  }

  public async heartbeat(missionId: string, worker: string, fence: number,
                         leaseSeconds = 60): Promise<boolean> {
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      await this.leased(tx, missionId, worker, fence);
      const now = nowSec();
      await tx.query(
        `UPDATE enterprise_missions SET lease_expires_at = $1, updated_at = $2 WHERE id = $3`,
        [now + leaseSeconds, now, missionId]);
      return true;
    });
  }

  public async checkpoint(missionId: string, worker: string, fence: number,
                          note: string): Promise<boolean> {
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      const row = await this.leased(tx, missionId, worker, fence);
      await tx.query(
        `UPDATE enterprise_missions SET checkpoint = $1, updated_at = $2 WHERE id = $3`,
        [note, nowSec(), missionId]);
      await this.event(tx, missionId, String(row.business), "checkpoint", note);
      return true;
    });
  }

  public async spend(missionId: string, worker: string, fence: number,
                     cents: number): Promise<boolean> {
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      const row = await this.leased(tx, missionId, worker, fence);
      if (Number(row.spent_cents) + cents > Number(row.budget_cents)) {
        throw new EnterpriseGateError("budget exhausted (fail-closed)", 402);
      }
      await tx.query(
        `UPDATE enterprise_missions SET spent_cents = spent_cents + $1, updated_at = $2 WHERE id = $3`,
        [cents, nowSec(), missionId]);
      await this.event(tx, missionId, String(row.business), "spend", "", cents);
      return true;
    });
  }

  public async complete(missionId: string, worker: string, fence: number,
                        result: unknown): Promise<boolean> {
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      const row = await this.leased(tx, missionId, worker, fence);
      await tx.query(
        `UPDATE enterprise_missions SET status = 'completed', result = $1, updated_at = $2 WHERE id = $3`,
        [canon(result), nowSec(), missionId]);
      await this.event(tx, missionId, String(row.business), "completed", canon(result).slice(0, 200));
      return true;
    });
  }

  public async fail(missionId: string, worker: string, fence: number,
                    error: string): Promise<string> {
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      const row = await this.leased(tx, missionId, worker, fence);
      const status = Number(row.attempts) >= Number(row.max_attempts) ? "dead_letter" : "queued";
      await tx.query(
        `UPDATE enterprise_missions SET status = $1, worker = NULL, lease_expires_at = NULL, updated_at = $2 WHERE id = $3`,
        [status, nowSec(), missionId]);
      await this.event(tx, missionId, String(row.business), "failed", `${error} -> ${status}`);
      return status;
    });
  }

  public async cancel(missionId: string): Promise<boolean> {
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, idempotency_key, requirement_id, business, title, status, priority, budget_cents, spent_cents, worker, fence, lease_expires_at, attempts, max_attempts, checkpoint, result, created_at, updated_at FROM enterprise_missions WHERE id = $1`, [missionId]);
      const row = rows[0] as Row | undefined;
      if (!row) throw new EnterpriseGateError("unknown mission", 404);
      await tx.query(
        `UPDATE enterprise_missions SET status = 'cancelled', fence = fence + 1, worker = NULL, updated_at = $1 WHERE id = $2`,
        [nowSec(), missionId]);
      await this.event(tx, missionId, String(row.business), "cancelled");
      return true;
    });
  }

  public async resume(missionId: string): Promise<boolean> {
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, idempotency_key, requirement_id, business, title, status, priority, budget_cents, spent_cents, worker, fence, lease_expires_at, attempts, max_attempts, checkpoint, result, created_at, updated_at FROM enterprise_missions WHERE id = $1`, [missionId]);
      const row = rows[0] as Row | undefined;
      if (!row || !["cancelled", "dead_letter", "failed"].includes(String(row.status))) {
        throw new EnterpriseGateError("mission not resumable", 409);
      }
      await tx.query(
        `UPDATE enterprise_missions SET status = 'queued', attempts = 0, updated_at = $1 WHERE id = $2`,
        [nowSec(), missionId]);
      await this.event(tx, missionId, String(row.business), "resumed");
      return true;
    });
  }

  public async mission(missionId: string): Promise<Row | null> {
    await this.ensureSchema();
    const { rows } = await this.db.query(
      `SELECT id, idempotency_key, requirement_id, business, title, status, priority, budget_cents, spent_cents, worker, fence, lease_expires_at, attempts, max_attempts, checkpoint, result, created_at, updated_at FROM enterprise_missions WHERE id = $1`, [missionId]);
    return (rows[0] as Row | undefined) ?? null;
  }

  // --- approvals: exact-action hash, expiry, single-use
  public async createApproval(business: string, action: unknown, ttlSeconds = 3600): Promise<string> {
    await this.ensureSchema();
    const nonce = randomBytes(8).toString("hex");
    const id = randomUUID();
    const expiresAt = nowSec() + ttlSeconds;
    const actionHash = hash(canon({ business, action, nonce, exp: expiresAt }));
    await this.db.query(
      `INSERT INTO enterprise_approvals (id, business, action_hash, nonce, expires_at, consumed_at, created_at)
       VALUES ($1, $2, $3, $4, $5, NULL, $6)`,
      [id, business, actionHash, nonce, expiresAt, nowSec()],
    );
    return id;
  }

  public async consumeApproval(id: string, business: string, action: unknown): Promise<boolean> {
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, business, action_hash, nonce, expires_at, consumed_at, created_at FROM enterprise_approvals WHERE id = $1`, [id]);
      const row = rows[0] as Row | undefined;
      if (!row) throw new EnterpriseGateError("unknown approval", 404);
      if (row.consumed_at !== null && row.consumed_at !== undefined) {
        throw new EnterpriseGateError("approval replay rejected", 409);
      }
      if (nowSec() > Number(row.expires_at)) {
        throw new EnterpriseGateError("approval expired", 410);
      }
      const expected = hash(canon({
        business, action, nonce: String(row.nonce), exp: Number(row.expires_at),
      }));
      const a = Buffer.from(expected);
      const b = Buffer.from(String(row.action_hash));
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        throw new EnterpriseGateError("approval does not bind this exact action/business");
      }
      const upd = await tx.query(
        `UPDATE enterprise_approvals SET consumed_at = $1 WHERE id = $2 AND consumed_at IS NULL`,
        [nowSec(), id]);
      if (upd.rowCount === 0) throw new EnterpriseGateError("approval replay rejected", 409);
      return true;
    });
  }

  // --- inbox/outbox: duplicate webhooks, durable external effects
  public async inboxEvent(provider: string, eventId: string,
                          payload: unknown): Promise<{ duplicate: boolean }> {
    await this.ensureSchema();
    const res = await this.db.query(
      `INSERT INTO enterprise_inbox (provider, event_id, payload, status)
       VALUES ($1, $2, $3, 'received') ON CONFLICT (provider, event_id) DO NOTHING`,
      [provider, eventId, canon(payload)],
    );
    return { duplicate: res.rowCount === 0 };
  }

  public async outboxEnqueue(idempotencyKey: string, business: string,
                             effect: unknown): Promise<Row> {
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      const old = await tx.query(
        `SELECT id, idempotency_key, business, effect, status, result, created_at FROM enterprise_outbox WHERE idempotency_key = $1`, [idempotencyKey]);
      if (old.rows[0]) return { ...(old.rows[0] as Row), duplicate: true };
      const id = randomUUID();
      await tx.query(
        `INSERT INTO enterprise_outbox (id, idempotency_key, business, effect, status, result, created_at)
         VALUES ($1, $2, $3, $4, 'pending', NULL, $5)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [id, idempotencyKey, business, canon(effect), nowSec()],
      );
      const created = await tx.query(
        `SELECT id, idempotency_key, business, effect, status, result, created_at FROM enterprise_outbox WHERE idempotency_key = $1`, [idempotencyKey]);
      const row = created.rows[0] as Row;
      return { ...row, duplicate: String(row.id) !== id };
    });
  }

  public async outboxResolve(id: string, outcome: string, result?: unknown): Promise<string> {
    await this.ensureSchema();
    const map: Record<string, string> = {
      sent: "sent", uncertain: "uncertain",
      reconciled_sent: "sent", reconciled_not_applied: "pending",
    };
    const status = map[outcome];
    if (!status) throw new EnterpriseGateError("bad outcome", 400);
    await this.db.query(
      `UPDATE enterprise_outbox SET status = $1, result = $2 WHERE id = $3`,
      [status, canon(result ?? {}), id]);
    return status;
  }

  // --- ledger: synthetic/test never counts as real revenue
  public async ledgerPost(key: string, business: string, kind: string,
                          amountCents: number, synthetic = false): Promise<{ duplicate: boolean }> {
    await this.ensureSchema();
    const res = await this.db.query(
      `INSERT INTO enterprise_ledger (id, idempotency_key, business, kind, amount_cents, synthetic, ts)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (idempotency_key) DO NOTHING`,
      [randomUUID(), key, business, kind, amountCents, synthetic ? 1 : 0, nowSec()],
    );
    return { duplicate: res.rowCount === 0 };
  }

  public async money(business: string): Promise<Row> {
    await this.ensureSchema();
    const real = await this.db.query(
      `SELECT COALESCE(SUM(amount_cents), 0) AS s FROM enterprise_ledger
       WHERE business = $1 AND synthetic = 0`, [business]);
    const synth = await this.db.query(
      `SELECT COALESCE(SUM(amount_cents), 0) AS s FROM enterprise_ledger
       WHERE business = $1 AND synthetic = 1`, [business]);
    return {
      business,
      realCents: Number((real.rows[0] as Row).s),
      syntheticCentsExcluded: Number((synth.rows[0] as Row).s),
    };
  }

  // --- learning (Business Brain reference-case mechanism)
  public async learn(topic: string, failure: string, correction: string,
                     regression: string): Promise<void> {
    await this.ensureSchema();
    await this.db.query(
      `INSERT INTO enterprise_learning (id, topic, failure, correction, regression, ts)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), topic, failure, correction, regression, nowSec()]);
  }

  public async recall(topic: string): Promise<Row[]> {
    await this.ensureSchema();
    const { rows } = await this.db.query(
      `SELECT id, topic, failure, correction, regression, ts FROM enterprise_learning WHERE topic LIKE $1`, [`%${topic}%`]);
    return rows as Row[];
  }

  /** Route-layer alias so HTTP handlers authenticate explicitly. */
  public async authenticateRequest(token: string, scope: string,
                                   business?: string): Promise<string> {
    return this.authenticate(token, scope, business);
  }

  // --- authenticated MUSE bridge + Jarvis read APIs (persisted rows only)
  public async dispatch(token: string, method: string,
                        params: Record<string, unknown> = {}): Promise<unknown> {
    const scopes = ENTERPRISE_METHOD_SCOPES;
    const scope = scopes[method];
    if (!scope) throw new EnterpriseGateError(`unknown method ${method}`, 400);
    const business = typeof params.business === "string" ? params.business : undefined;
    await this.authenticate(token, scope, business);
    switch (method) {
      case "capabilities":
        return { methods: Object.keys(scopes).sort(), engine: this.db.engine,
                 production: "NO-GO", verifiedRevenueCents: 0 };
      case "mission.create":
        return this.createMission({
          idempotencyKey: String(params.idempotency_key ?? ""),
          business: business ?? "", title: String(params.title ?? ""),
          priority: Number(params.priority ?? 50),
          budgetCents: Number(params.budget_cents ?? 0),
          requirementId: typeof params.requirement_id === "string" ? params.requirement_id : undefined,
        });
      case "mission.status":
        return this.mission(String(params.mission_id ?? ""));
      case "mission.cancel":
        return { cancelled: await this.cancel(String(params.mission_id ?? "")) };
      case "mission.resume":
        return { resumed: await this.resume(String(params.mission_id ?? "")) };
      case "mission.claim":
        return this.claim(String(params.worker ?? "muse"), Number(params.lease_seconds ?? 60));
      case "mission.complete":
        return { completed: await this.complete(
          String(params.mission_id ?? ""), String(params.worker ?? ""),
          Number(params.fence ?? -1), params.result ?? {}) };
      case "requirement.upsert":
        return { version: await this.upsertRequirement({
          id: String(params.id ?? ""), business: business ?? "",
          type: String(params.type ?? "functional"), title: String(params.title ?? ""),
          source: String(params.source ?? "muse"),
          status: typeof params.status === "string" ? params.status : undefined,
          dependencies: Array.isArray(params.dependencies)
            ? params.dependencies.map(String) : undefined,
        }) };
      case "requirement.mission":
        return this.ensureMissionForRequirement(String(params.requirement_id ?? ""));
      case "evidence": {
        const { rows } = await this.db.query(
          `SELECT id, mission_id, business, kind, detail, cost_cents, ts FROM enterprise_mission_events WHERE mission_id = $1 ORDER BY ts ASC`,
          [String(params.mission_id ?? "")]);
        return rows;
      }
      case "jarvis.money":
        return this.money(business ?? "");
      case "jarvis.missions": {
        const { rows } = await this.db.query(
          `SELECT id, business, title, status, priority, attempts, spent_cents,
                  budget_cents, checkpoint, result, requirement_id, updated_at
           FROM enterprise_missions ORDER BY created_at DESC LIMIT 50`);
        return rows;
      }
      case "jarvis.activity": {
        const { rows } = await this.db.query(
          `SELECT id, mission_id, business, kind, detail, cost_cents, ts FROM enterprise_mission_events ORDER BY ts DESC LIMIT 50`);
        return rows;
      }
      case "jarvis.approvals": {
        const { rows } = await this.db.query(
          `SELECT id, business, expires_at, consumed_at FROM enterprise_approvals
           ORDER BY created_at DESC LIMIT 50`);
        return rows;
      }
      default: { // state | jarvis.today | jarvis.requirements
        const { rows } = await this.db.query(
          `SELECT status, COUNT(*) AS c FROM enterprise_missions GROUP BY status`);
        const missionsByStatus: Record<string, number> = {};
        for (const r of rows as Row[]) missionsByStatus[String(r.status)] = Number(r.c);
        return {
          requirements: await this.dashboard(),
          missionsByStatus,
          money: business ? await this.money(business) : null,
          production: "NO-GO",
        };
      }
    }
  }

  /**
   * Owner-session Jarvis reads. Caller (http/routes.ts) MUST authenticate
   * the owner session first; this uses the server-side bootstrap identity
   * and fails closed when it is not configured. Never expose the token.
   */
  public async ownerJarvisRead(method: string,
                               params: Record<string, unknown> = {}): Promise<unknown> {
    if (!method.startsWith("jarvis.") && method !== "state") {
      throw new EnterpriseGateError("owner Jarvis read is read-only", 403);
    }
    if (!this.bootstrapToken) {
      throw new EnterpriseGateError("enterprise bridge not configured", 503);
    }
    return this.dispatch(this.bootstrapToken, method, params);
  }
}

function bearerToken(req: IncomingMessage): string {
  const header = req.headers.authorization;
  return typeof header === "string" && header.startsWith("Bearer ")
    ? header.slice("Bearer ".length).trim() : "";
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buf.length;
    if (size > 1024 * 1024) throw new EnterpriseGateError("body too large", 413);
    chunks.push(buf);
  }
  if (size === 0) return {};
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new EnterpriseGateError("JSON object body required", 400);
  }
  return parsed as Record<string, unknown>;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Length", Buffer.byteLength(payload));
  res.end(payload);
}

export interface EnterpriseRouteDefinition {
  method: "GET" | "POST";
  path: string;
  handler: (ctx: { req: IncomingMessage; res: ServerResponse; url: URL }) => Promise<void>;
}

/**
 * Authenticated HTTP surface. Service-token bearer auth on every route;
 * the token is a server-side secret (INTERNAL_WORKER_SECRET bootstrap or a
 * scoped principal) and must never ship to the Jarvis frontend — Jarvis
 * reads go through the owner-session routes in http/routes.ts, which call
 * dispatch() server-side with the bootstrap identity.
 */
export function createEnterpriseNativeRoutes(
  service: EnterpriseNativeService,
): EnterpriseRouteDefinition[] {
  const handle = (method: string, paramsFrom: (ctx: { url: URL; body: Record<string, unknown> }) => Record<string, unknown>) =>
    async (ctx: { req: IncomingMessage; res: ServerResponse; url: URL }): Promise<void> => {
      try {
        const body = ctx.req.method === "POST" ? await readJson(ctx.req) : {};
        const result = await service.dispatch(bearerToken(ctx.req), method, paramsFrom({ url: ctx.url, body }));
        send(ctx.res, 200, { ok: true, result });
      } catch (error) {
        if (error instanceof EnterpriseGateError) {
          send(ctx.res, error.statusCode, { ok: false, error: error.message });
        } else {
          send(ctx.res, 500, { ok: false, error: "enterprise-native failure" });
        }
      }
    };
  const query = (url: URL): Record<string, unknown> =>
    Object.fromEntries(url.searchParams.entries());
  return [
    { method: "POST", path: "/v1/enterprise/dispatch",
      handler: async (ctx) => {
        try {
          const body = await readJson(ctx.req);
          const params = (body.params && typeof body.params === "object" && !Array.isArray(body.params))
            ? body.params as Record<string, unknown> : {};
          const result = await service.dispatch(bearerToken(ctx.req), String(body.method ?? ""), params);
          send(ctx.res, 200, { ok: true, result });
        } catch (error) {
          if (error instanceof EnterpriseGateError) {
            send(ctx.res, error.statusCode, { ok: false, error: error.message });
          } else {
            send(ctx.res, 500, { ok: false, error: "enterprise-native failure" });
          }
        }
      } },
    { method: "POST", path: "/v1/enterprise/missions",
      handler: handle("mission.create", ({ body }) => body) },
    { method: "GET", path: "/v1/enterprise/mission",
      handler: handle("mission.status", ({ url }) => query(url)) },
    { method: "GET", path: "/v1/enterprise/jarvis/today",
      handler: handle("jarvis.today", ({ url }) => query(url)) },
    { method: "GET", path: "/v1/enterprise/jarvis/missions",
      handler: handle("jarvis.missions", ({ url }) => query(url)) },
    { method: "GET", path: "/v1/enterprise/jarvis/activity",
      handler: handle("jarvis.activity", ({ url }) => query(url)) },
    { method: "GET", path: "/v1/enterprise/jarvis/requirements",
      handler: handle("jarvis.requirements", ({ url }) => query(url)) },
    { method: "GET", path: "/v1/enterprise/jarvis/money",
      handler: handle("jarvis.money", ({ url }) => query(url)) },
    { method: "GET", path: "/v1/enterprise/jarvis/approvals",
      handler: handle("jarvis.approvals", ({ url }) => query(url)) },
  ];
}
