import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { DatabaseClient, QueryExecutor } from "../../db/types.js";
import { AppError } from "../../errors/app-error.js";
import { isIsolatedBusiness, normalizeBusinessId } from "../execution-readiness/priorities-6-15.js";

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
const requiredText = (value: unknown, field: string): string => {
  if (typeof value !== "string" || !value.trim()) {
    throw new EnterpriseGateError(`${field} required`, 400);
  }
  return value.trim();
};
const requiredBusiness = (value: unknown): string => {
  const business = normalizeBusinessId(requiredText(value, "business"));
  if (!business || isIsolatedBusiness(business)) {
    throw new EnterpriseGateError("isolated/unknown business denied", 403);
  }
  return business;
};
const boundedInt = (value: number, field: string, min: number, max: number): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new EnterpriseGateError(`${field} must be an integer ${min}..${max}`, 400);
  }
  return value;
};
const strictInt = (value: unknown, field: string, min: number, max: number): number =>
  boundedInt(value as number, field, min, max);
const ISOLATED_SQL = (column = "business", engine = "sqlite"): string => {
  let norm = `COALESCE(${column}, '')`;
  for (const [from, to] of [
    ["É", "e"], ["È", "e"], ["Ê", "e"], ["Á", "a"], ["Í", "i"],
    ["Ó", "o"], ["Ú", "u"], ["é", "e"], ["è", "e"], ["ê", "e"],
    ["á", "a"], ["í", "i"], ["ó", "o"], ["ú", "u"],
  ] as const) norm = `REPLACE(${norm}, '${from}', '${to}')`;
  norm = `LOWER(${norm})`;
  for (const sep of ["_", " ", "/", ".", ":", ";", ",", "(", ")", "[", "]",
                     "+", "=", "@", "#", "!", "?", "*", "&", "%", "$",
                     "~", "`", "^", "|", "\\", "\t", "\n", "\r"]) {
    norm = `REPLACE(${norm}, '${sep}', '-')`;
  }
  // Strip every leading/trailing separator so double-space,
  // double-hyphen and whitespace-only rows cannot pass.
  norm = engine === "postgres" ? `BTRIM(${norm}, '-')` : `TRIM(${norm}, '-')`;
  const allowlist = engine === "postgres"
    ? `${norm} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`
    : `${norm} NOT GLOB '*[^a-z0-9-]*' AND ${norm} NOT LIKE '%--%'`;
  return `${norm} <> '' AND ${allowlist} ` +
    `AND ${norm} NOT IN ('atome','lex','personal') ` +
    `AND ${norm} NOT LIKE 'atome-%' AND ${norm} NOT LIKE 'lex-%' ` +
    `AND ${norm} NOT LIKE 'personal-%'`;
};
const parseStringArray = (value: unknown): string[] | null => {
  try {
    const parsed = JSON.parse(String(value)) as unknown;
    return Array.isArray(parsed) && parsed.every((v) => typeof v === "string")
      ? parsed : null;
  } catch { return null; }
};
const REQUIREMENT_STATUSES = new Set([
  "discovered", "planned", "in_progress", "implemented", "tested",
  "integrated", "sandbox_verified", "deployed", "blocked", "superseded",
]);
export interface EnterprisePrincipal {
  id: string; scopes: string[]; businesses: string[];
}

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
    requiredText(token, "token");
    if (!Array.isArray(scopes) || scopes.length === 0 ||
        scopes.some((v) => typeof v !== "string" || !v.trim()) ||
        !Array.isArray(businesses) || businesses.length === 0 ||
        businesses.some((v) => typeof v !== "string" || !v.trim()) ||
        (expiresAt !== undefined && !Number.isFinite(expiresAt))) {
      throw new EnterpriseGateError("principal scopes/businesses invalid", 400);
    }
    if (businesses.some((b) => b.trim() === "*" && b !== "*")) {
      throw new EnterpriseGateError("principal scopes/businesses invalid", 400);
    }
    const normalizedBusinesses = [...new Set(businesses.map((b) =>
      b === "*" ? "*" : requiredBusiness(b)))];
    const normalizedScopes = [...new Set(scopes.map((v) => v.trim()))];
    await this.ensureSchema();
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO enterprise_principals (id, token_hash, scopes, businesses, expires_at, revoked)
       VALUES ($1, $2, $3, $4, $5, 0)`,
      [id, hash(token), JSON.stringify(normalizedScopes),
       JSON.stringify(normalizedBusinesses), expiresAt ?? null],
    );
    return id;
  }

  public async revokePrincipal(id: string): Promise<void> {
    await this.ensureSchema();
    await this.db.query(`UPDATE enterprise_principals SET revoked = 1 WHERE id = $1`, [id]);
  }

  public async authenticatePrincipal(token: string, scope: string,
                                     business?: string): Promise<EnterprisePrincipal> {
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
    if (row.expires_at !== null && row.expires_at !== undefined &&
        (!Number.isFinite(Number(row.expires_at)) || nowSec() > Number(row.expires_at))) {
      throw new EnterpriseGateError("credential expired", 401);
    }
    const scopes = parseStringArray(row.scopes);
    const storedBusinesses = parseStringArray(row.businesses);
    if (!scopes || !storedBusinesses) throw new EnterpriseGateError("unauthorized", 401);
    if (!scopes.includes(scope) && !scopes.includes("*")) {
      throw new EnterpriseGateError(`missing scope ${scope}`);
    }
    const businesses = [...new Set(storedBusinesses
      .filter((b) => b === "*" || b.trim() !== "*")
      .map((b) => b === "*" ? b : normalizeBusinessId(b))
      .filter((b) => b === "*" || (b.length > 0 && !isIsolatedBusiness(b))))];
    if (businesses.length === 0) throw new EnterpriseGateError("unauthorized", 401);
    if (business) {
      const requested = requiredBusiness(business);
      if (!businesses.includes(requested) && !businesses.includes("*")) {
        throw new EnterpriseGateError("cross-business access denied");
      }
    }
    return { id: String(row.id), scopes, businesses };
  }

  public async authenticate(token: string, scope: string, business?: string): Promise<string> {
    return (await this.authenticatePrincipal(token, scope, business)).id;
  }

  // --- requirements registry, computed dashboard, requirement -> mission
  public async upsertRequirement(input: {
    id: string; business: string; type: string; title: string; source: string;
    status?: string | undefined; parentId?: string | undefined;
    dependencies?: string[] | undefined; evidence?: unknown[] | undefined;
  }): Promise<number> {
    const status = input.status === undefined ? "discovered" :
      requiredText(input.status, "status");
    if (!REQUIREMENT_STATUSES.has(status)) {
      throw new EnterpriseGateError(
        "requirement status cannot self-certify verified/proven states", 400);
    }
    if (["sandbox_verified", "deployed"].includes(status) &&
        (!Array.isArray(input.evidence) || input.evidence.length === 0 ||
         input.evidence.some((e) => typeof e !== "string" || !e.trim()))) {
      throw new EnterpriseGateError(
        "sandbox_verified/deployed requirement status requires evidence", 400);
    }
    if (input.dependencies !== undefined &&
        (!Array.isArray(input.dependencies) ||
         input.dependencies.some((d) => typeof d !== "string" || !d.trim()))) {
      throw new EnterpriseGateError("dependencies must be non-empty strings", 400);
    }
    if (input.parentId !== undefined) {
      input = { ...input, parentId: requiredText(input.parentId, "parent_id") };
    }
    if (input.dependencies !== undefined) {
      input = { ...input, dependencies: input.dependencies.map((d) => d.trim()) };
    }
    if (input.parentId === input.id || input.dependencies?.includes(input.id)) {
      throw new EnterpriseGateError("requirement cannot link to itself", 400);
    }
    input = { ...input, id: requiredText(input.id, "requirement id"),
      business: requiredBusiness(input.business), type: requiredText(input.type, "type"),
      title: requiredText(input.title, "title"), source: requiredText(input.source, "source"),
      status };
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      const old = await tx.query(
        `SELECT version, business FROM enterprise_requirements WHERE id = $1`, [input.id]);
      if (old.rows[0] && normalizeBusinessId(String((old.rows[0] as Row).business)) !== input.business) {
        throw new EnterpriseGateError("requirement business cannot be moved", 409);
      }
      for (const linkedId of [input.parentId, ...(input.dependencies ?? [])]) {
        if (!linkedId) continue;
        const linked = await tx.query(
          `SELECT business FROM enterprise_requirements WHERE id = $1`, [linkedId]);
        if (!linked.rows[0]) {
          throw new EnterpriseGateError(`unknown linked requirement ${linkedId}`, 404);
        }
        if (normalizeBusinessId(String((linked.rows[0] as Row).business)) !== input.business) {
          throw new EnterpriseGateError("linked requirement belongs to another business", 409);
        }
      }
      const version = old.rows[0] ? Number((old.rows[0] as Row).version) + 1 : 1;
      const upserted = await tx.query(
        `INSERT INTO enterprise_requirements
           (id, parent_id, business, type, title, source, status, dependencies, evidence, superseded_by, version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, $10, $11)
         ON CONFLICT (id) DO UPDATE SET parent_id = EXCLUDED.parent_id,
           business = EXCLUDED.business, type = EXCLUDED.type, title = EXCLUDED.title,
           source = EXCLUDED.source, status = EXCLUDED.status,
           dependencies = EXCLUDED.dependencies, evidence = EXCLUDED.evidence,
           version = enterprise_requirements.version + 1,
           updated_at = EXCLUDED.updated_at
         WHERE enterprise_requirements.business = EXCLUDED.business`,
        [input.id, input.parentId ?? null, input.business, input.type, input.title,
         input.source, status,
         JSON.stringify(input.dependencies ?? []), JSON.stringify(input.evidence ?? []),
         version, nowSec()],
      );
      if (upserted.rowCount === 0) {
        throw new EnterpriseGateError("requirement business cannot be moved", 409);
      }
      return version;
    });
  }

  public async dashboard(businesses?: string[] | null):
      Promise<{ total: number; byStatus: Record<string, number> }> {
    await this.ensureSchema();
    const visible = businesses?.map((b) => requiredBusiness(b));
    const filter = visible === undefined || visible === null ?
      `WHERE ${ISOLATED_SQL("business", this.db.engine)}` :
      visible.length ? `WHERE business IN (${visible.map((_, i) => `$${i + 1}`).join(",")}) AND ${ISOLATED_SQL("business", this.db.engine)}` : "WHERE 1 = 0";
    const { rows } = await this.db.query(
      `SELECT status, COUNT(*) AS c FROM enterprise_requirements ${filter} GROUP BY status`,
      visible ?? []);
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
    input = { ...input,
      idempotencyKey: requiredText(input.idempotencyKey, "idempotency_key"),
      business: requiredBusiness(input.business), title: requiredText(input.title, "title"),
      priority: boundedInt(input.priority ?? 50, "priority", 0, 100),
      budgetCents: boundedInt(input.budgetCents ?? 0, "budget_cents", 0, 1_000_000),
      maxAttempts: boundedInt(input.maxAttempts ?? 3, "max_attempts", 1, 10),
      requirementId: input.requirementId === undefined ? undefined :
        requiredText(input.requirementId, "requirement_id") };
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      if (input.requirementId) {
        const req = await tx.query(
          `SELECT business FROM enterprise_requirements WHERE id = $1`,
          [input.requirementId]);
        if (!req.rows[0]) throw new EnterpriseGateError("unknown requirement", 404);
        if (normalizeBusinessId(String((req.rows[0] as Row).business)) !== input.business) {
          throw new EnterpriseGateError("requirement belongs to another business", 409);
        }
      }
      const old = await tx.query(
        `SELECT id, idempotency_key, requirement_id, business, title, status, priority, budget_cents, spent_cents, worker, fence, lease_expires_at, attempts, max_attempts, checkpoint, result, created_at, updated_at FROM enterprise_missions WHERE idempotency_key = $1`, [input.idempotencyKey]);
      if (old.rows[0]) {
        if (normalizeBusinessId(String((old.rows[0] as Row).business)) !== input.business) {
          throw new EnterpriseGateError("idempotency key belongs to another business", 409);
        }
        return { ...(old.rows[0] as Row), duplicate: true };
      }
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
      if (normalizeBusinessId(String(row.business)) !== input.business) {
        throw new EnterpriseGateError("idempotency key belongs to another business", 409);
      }
      if (String(row.id) === id) await this.event(tx, id, input.business, "created", input.title);
      return { ...row, duplicate: String(row.id) !== id };
    });
  }

  public async claim(worker: string, leaseSeconds = 60,
                     businesses?: string[] | null): Promise<Row | null> {
    worker = requiredText(worker, "worker");
    if (!Number.isFinite(leaseSeconds) || leaseSeconds < 0 || leaseSeconds > 3600) {
      throw new EnterpriseGateError("lease_seconds must be 0..3600", 400);
    }
    await this.ensureSchema();
    const now = nowSec();
    const allowed = businesses === undefined ? null :
      businesses?.map((b) => requiredBusiness(b)) ?? null;
    if (this.db.engine === "postgres") {
      const filter = allowed === null ? `AND ${ISOLATED_SQL("business", this.db.engine)}` : allowed.length ?
        `AND business IN (${allowed.map((_, i) => `$${i + 4}`).join(",")}) AND ${ISOLATED_SQL("business", this.db.engine)}` : "AND 1 = 0";
      // Real concurrency: row lock + SKIP LOCKED, single statement.
      const { rows } = await this.db.query(
        `UPDATE enterprise_missions SET status = 'running', worker = $1,
           fence = fence + 1, lease_expires_at = $2, attempts = attempts + 1, updated_at = $3
         WHERE id = (SELECT id FROM enterprise_missions
                     WHERE (status = 'queued'
                        OR (status = 'running' AND lease_expires_at < $3)) ${filter}
                     ORDER BY priority DESC, created_at ASC
                     FOR UPDATE SKIP LOCKED LIMIT 1)
         RETURNING id, idempotency_key, requirement_id, business, title, status, priority, budget_cents, spent_cents, worker, fence, lease_expires_at, attempts, max_attempts, checkpoint, result, created_at, updated_at`,
        [worker, now + leaseSeconds, now, ...(allowed ?? [])],
      );
      const row = rows[0] as Row | undefined;
      if (!row) return null;
      await this.event(this.db, String(row.id), String(row.business), "claimed",
                       `${worker} fence=${Number(row.fence)}`);
      return row;
    }
    return this.db.withTransaction(async (tx) => {
      const filter = allowed === null ? `AND ${ISOLATED_SQL("business", this.db.engine)}` : allowed.length ?
        `AND business IN (${allowed.map((_, i) => `$${i + 2}`).join(",")}) AND ${ISOLATED_SQL("business", this.db.engine)}` : "AND 1 = 0";
      const { rows } = await tx.query(
        `SELECT id, idempotency_key, requirement_id, business, title, status, priority, budget_cents, spent_cents, worker, fence, lease_expires_at, attempts, max_attempts, checkpoint, result, created_at, updated_at FROM enterprise_missions
         WHERE (status = 'queued' OR (status = 'running' AND lease_expires_at < $1)) ${filter}
         ORDER BY priority DESC, created_at ASC LIMIT 1`, [now, ...(allowed ?? [])]);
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
    boundedInt(cents, "cents", 1, 1_000_000);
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
    business = requiredBusiness(business);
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
    business = requiredBusiness(business);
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
    idempotencyKey = requiredText(idempotencyKey, "idempotency_key");
    business = requiredBusiness(business);
    await this.ensureSchema();
    return this.db.withTransaction(async (tx) => {
      const old = await tx.query(
        `SELECT id, idempotency_key, business, effect, status, result, created_at FROM enterprise_outbox WHERE idempotency_key = $1`, [idempotencyKey]);
      if (old.rows[0]) {
        if (normalizeBusinessId(String((old.rows[0] as Row).business)) !== business) {
          throw new EnterpriseGateError("idempotency key belongs to another business", 409);
        }
        return { ...(old.rows[0] as Row), duplicate: true };
      }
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
      if (normalizeBusinessId(String(row.business)) !== business) {
        throw new EnterpriseGateError("idempotency key belongs to another business", 409);
      }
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
    key = requiredText(key, "idempotency_key");
    business = requiredBusiness(business);
    kind = requiredText(kind, "kind");
    boundedInt(amountCents, "amount_cents", -1_000_000_000, 1_000_000_000);
    await this.ensureSchema();
    const res = await this.db.query(
      `INSERT INTO enterprise_ledger (id, idempotency_key, business, kind, amount_cents, synthetic, ts)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (idempotency_key) DO NOTHING`,
      [randomUUID(), key, business, kind, amountCents, synthetic ? 1 : 0, nowSec()],
    );
    if (res.rowCount === 0) {
      const old = await this.db.query(
        `SELECT business FROM enterprise_ledger WHERE idempotency_key = $1`, [key]);
      if (old.rows[0] &&
          normalizeBusinessId(String((old.rows[0] as Row).business)) !== business) {
        throw new EnterpriseGateError("idempotency key belongs to another business", 409);
      }
    }
    return { duplicate: res.rowCount === 0 };
  }

  public async money(business: string): Promise<Row> {
    business = requiredBusiness(business);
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
    await this.authenticatePrincipal(token, scope);
    const requestedBusiness = params.business === undefined ? undefined :
      requiredBusiness(params.business);
    const principal = await this.authenticatePrincipal(token, scope, requestedBusiness);
    const allowed: string[] | null = principal.businesses.includes("*") ? null :
      principal.businesses;
    const visibleBusinesses = requestedBusiness ? [requestedBusiness] : allowed;
    const assertAllowed = (business: unknown): string => {
      const normalized = requiredBusiness(business);
      if (allowed !== null && !allowed.includes(normalized)) {
        throw new EnterpriseGateError("cross-business access denied");
      }
      if (requestedBusiness && requestedBusiness !== normalized) {
        throw new EnterpriseGateError("business scope mismatch");
      }
      return normalized;
    };
    const missionForPrincipal = async (): Promise<Row> => {
      const missionId = requiredText(params.mission_id, "mission_id");
      const row = await this.mission(missionId);
      if (!row) throw new EnterpriseGateError("unknown mission", 404);
      assertAllowed(row.business);
      return row;
    };
    const businessFilter = (column = "business"): { sql: string; values: string[] } => {
      if (visibleBusinesses === null) {
        return { sql: `WHERE ${ISOLATED_SQL(column, this.db.engine)}`, values: [] };
      }
      if (visibleBusinesses.length === 0) return { sql: "WHERE 1 = 0", values: [] };
      return {
        sql: `WHERE ${column} IN (${visibleBusinesses.map((_, i) => `$${i + 1}`).join(",")}) AND ${ISOLATED_SQL(column, this.db.engine)}`,
        values: visibleBusinesses,
      };
    };
    switch (method) {
      case "capabilities":
        return { methods: Object.keys(scopes).sort(), engine: this.db.engine,
                 production: "NO-GO", verifiedRevenueCents: 0 };
      case "mission.create": {
        const business = assertAllowed(requestedBusiness);
        return this.createMission({
          idempotencyKey: requiredText(params.idempotency_key, "idempotency_key"),
          business, title: requiredText(params.title, "title"),
          priority: params.priority === undefined ? 50 :
            strictInt(params.priority, "priority", 0, 100),
          budgetCents: params.budget_cents === undefined ? 0 :
            strictInt(params.budget_cents, "budget_cents", 0, 1_000_000),
          requirementId: params.requirement_id === undefined ? undefined :
            requiredText(params.requirement_id, "requirement_id"),
          maxAttempts: params.max_attempts === undefined ? undefined :
            strictInt(params.max_attempts, "max_attempts", 1, 10),
        });
      }
      case "mission.status":
        return missionForPrincipal();
      case "mission.cancel": {
        const row = await missionForPrincipal();
        return { cancelled: await this.cancel(String(row.id)) };
      }
      case "mission.resume": {
        const row = await missionForPrincipal();
        return { resumed: await this.resume(String(row.id)) };
      }
      case "mission.claim":
        return this.claim(requiredText(params.worker ?? "muse", "worker"),
          params.lease_seconds === undefined ? 60 :
            strictInt(params.lease_seconds, "lease_seconds", 0, 3600),
          visibleBusinesses);
      case "mission.complete": {
        const row = await missionForPrincipal();
        return { completed: await this.complete(
          String(row.id), requiredText(params.worker, "worker"),
          strictInt(params.fence, "fence", 0, Number.MAX_SAFE_INTEGER),
          params.result ?? {}) };
      }
      case "requirement.upsert": {
        const business = assertAllowed(requestedBusiness);
        if (params.dependencies !== undefined &&
            (!Array.isArray(params.dependencies) ||
             params.dependencies.some((d) => typeof d !== "string" || !d.trim()))) {
          throw new EnterpriseGateError("dependencies must be non-empty strings", 400);
        }
        return { version: await this.upsertRequirement({
          id: requiredText(params.id, "id"), business,
          type: requiredText(params.type ?? "functional", "type"),
          title: requiredText(params.title, "title"),
          source: requiredText(params.source ?? "muse", "source"),
          status: params.status === undefined ? undefined :
            requiredText(params.status, "status"),
          parentId: params.parent_id === undefined ? undefined :
            requiredText(params.parent_id, "parent_id"),
          dependencies: params.dependencies as string[] | undefined,
          evidence: params.evidence === undefined ? undefined :
            Array.isArray(params.evidence) ? params.evidence :
            (() => { throw new EnterpriseGateError("evidence must be an array", 400); })(),
        }) };
      }
      case "requirement.mission": {
        const requirementId = requiredText(params.requirement_id, "requirement_id");
        const { rows } = await this.db.query(
          `SELECT business FROM enterprise_requirements WHERE id = $1`, [requirementId]);
        if (!rows[0]) throw new EnterpriseGateError("unknown requirement", 404);
        assertAllowed((rows[0] as Row).business);
        return this.ensureMissionForRequirement(requirementId);
      }
      case "evidence": {
        const row = await missionForPrincipal();
        const { rows } = await this.db.query(
          `SELECT id, mission_id, business, kind, detail, cost_cents, ts FROM enterprise_mission_events WHERE mission_id = $1 ORDER BY ts ASC`,
          [String(row.id)]);
        return rows;
      }
      case "jarvis.money":
        return this.money(assertAllowed(requestedBusiness));
      case "jarvis.missions": {
        const filter = businessFilter();
        const { rows } = await this.db.query(
          `SELECT id, business, title, status, priority, attempts, spent_cents,
                  budget_cents, checkpoint, result, requirement_id, updated_at
           FROM enterprise_missions ${filter.sql}
           ORDER BY created_at DESC LIMIT 50`, filter.values);
        return rows;
      }
      case "jarvis.activity": {
        const filter = businessFilter();
        const { rows } = await this.db.query(
          `SELECT id, mission_id, business, kind, detail, cost_cents, ts
           FROM enterprise_mission_events ${filter.sql}
           ORDER BY ts DESC LIMIT 50`, filter.values);
        return rows;
      }
      case "jarvis.approvals": {
        const filter = businessFilter();
        const { rows } = await this.db.query(
          `SELECT id, business, expires_at, consumed_at FROM enterprise_approvals
           ${filter.sql} ORDER BY created_at DESC LIMIT 50`, filter.values);
        return rows;
      }
      default: { // state | jarvis.today | jarvis.requirements
        const filter = businessFilter();
        const { rows } = await this.db.query(
          `SELECT status, COUNT(*) AS c FROM enterprise_missions ${filter.sql} GROUP BY status`,
          filter.values);
        const missionsByStatus: Record<string, number> = {};
        for (const r of rows as Row[]) missionsByStatus[String(r.status)] = Number(r.c);
        return {
          requirements: await this.dashboard(visibleBusinesses),
          missionsByStatus,
          money: requestedBusiness ? await this.money(requestedBusiness) : null,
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
