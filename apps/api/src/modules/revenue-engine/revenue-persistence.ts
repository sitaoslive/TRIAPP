import { ConflictError, ValidationError } from "../../errors/app-error.js";
import {
  assertCurrency,
  assertMonthBucket,
  assertNonEmpty,
  assertNonNegativeMinor,
  cloneRecord,
  parseIsoDate,
  sha256Hex,
  systemClock,
  type CurrencyCode,
  type EngineClock,
} from "./types.js";

/**
 * Layer 12 — revenue persistence (sandbox / fail-closed).
 *
 * Repository layer for the revenue entities whose tables already exist in
 * `apps/api/src/db/schema.ts` (revenue_businesses, revenue_opportunities,
 * revenue_research_evidence, revenue_royalties, revenue_payouts,
 * revenue_portfolio_entries; all workspace-scoped).
 *
 * Invariants:
 * - Parameterized SQL only. Identifiers (table/column names) come from the
 *   static allowlist below; every value travels as a bound parameter.
 * - Every query is workspace-scoped: `workspace_id` is a mandatory filter
 *   and a missing/blank workspace is rejected before any SQL is built.
 * - No executor configured => honest `not_configured` state, never a fake
 *   success. The in-memory implementation is explicitly labeled
 *   `in_memory_sandbox`; neither mode claims live verification.
 * - Restart recovery for the sandbox repo is a snapshot with a SHA-256
 *   integrity digest over a canonical serialization; tampering is rejected.
 * - Production remains NO-GO and verified revenue remains USD 0; this layer
 *   stores records, it does not create revenue.
 */

export type RevenueEntityKind =
  | "business"
  | "opportunity"
  | "evidence"
  | "royalty"
  | "payout"
  | "portfolio_entry";

export interface RevenueBusinessRecord {
  id: string;
  workspaceId: string;
  businessType: string;
  brandCode: string;
  name: string;
  status: "active" | "paused" | "emergency_stopped" | "archived";
  automationMode: "supervised" | "controlled" | "advanced";
  dailySpendLimitMinor: number;
  monthlyBudgetMinor: number;
  currency: CurrencyCode;
  snapshot: string; // JSON text, mirrors schema column
  createdAt: string;
  updatedAt: string;
}

export interface RevenueOpportunityRecord {
  id: string;
  workspaceId: string;
  businessId: string | null;
  title: string;
  scoreBps: number | null;
  decision:
    | "insufficient_evidence"
    | "rejected_compliance"
    | "rejected_budget"
    | "candidate"
    | "approved"
    | "rejected";
  evidence: string; // JSON text
  scenarios: string; // JSON text
  createdAt: string;
  updatedAt: string;
}

export interface RevenueEvidenceRecord {
  id: string;
  workspaceId: string;
  opportunityId: string | null;
  source: string;
  retrievedAt: string;
  confidenceBps: number;
  claim: string;
  createdAt: string;
  updatedAt: string;
}

export interface RevenueRoyaltyRecord {
  id: string;
  workspaceId: string;
  businessId: string | null;
  marketplace: string;
  asin: string | null;
  period: string;
  units: number;
  royaltyMinor: number;
  currency: CurrencyCode;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface RevenuePayoutRecord {
  id: string;
  workspaceId: string;
  businessId: string | null;
  marketplace: string;
  amountMinor: number;
  currency: CurrencyCode;
  status: "pending" | "received" | "failed";
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface RevenuePortfolioEntryRecord {
  id: string;
  workspaceId: string;
  businessId: string | null;
  kind: string;
  amountMinor: number;
  currency: CurrencyCode;
  marketplace: string | null;
  productRef: string | null;
  periodMonth: string;
  isForecast: boolean;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface RevenueRecordByKind {
  business: RevenueBusinessRecord;
  opportunity: RevenueOpportunityRecord;
  evidence: RevenueEvidenceRecord;
  royalty: RevenueRoyaltyRecord;
  payout: RevenuePayoutRecord;
  portfolio_entry: RevenuePortfolioEntryRecord;
}

export type AnyRevenueRecord = RevenueRecordByKind[RevenueEntityKind];

/** Minimal async SQL port so a real Postgres client (pg/Supabase) can plug in. */
export interface SqlExecutor {
  query(
    sql: string,
    params: readonly unknown[],
  ): Promise<{ rows: Record<string, unknown>[] }>;
}

export type PersistenceMode = "sql" | "in_memory_sandbox";

export interface PersistenceState {
  status: "not_configured" | "configured_not_live_verified" | "in_memory_sandbox";
  mode: PersistenceMode | null;
  liveVerified: false;
  productionGo: false;
  verifiedRevenueMinor: 0;
  reason: string;
}

/** Honest state: without an executor there is no persistence at all. */
export function persistenceState(executor?: SqlExecutor | null): PersistenceState {
  if (!executor) {
    return {
      status: "not_configured",
      mode: null,
      liveVerified: false,
      productionGo: false,
      verifiedRevenueMinor: 0,
      reason:
        "No SQL executor configured; revenue records are not persisted. " +
        "Use InMemoryRevenueRepository for sandbox work only.",
    };
  }
  return {
    status: "configured_not_live_verified",
    mode: "sql",
    liveVerified: false,
    productionGo: false,
    verifiedRevenueMinor: 0,
    reason:
      "SQL executor present but not live-verified against a real database " +
      "in this layer; production remains NO-GO.",
  };
}

export interface ListFilter {
  businessId?: string;
  opportunityId?: string;
  limit?: number;
}

export interface RevenueRepository {
  readonly mode: PersistenceMode;
  state(): PersistenceState;
  upsert<K extends RevenueEntityKind>(
    kind: K,
    record: RevenueRecordByKind[K],
  ): Promise<RevenueRecordByKind[K]>;
  get<K extends RevenueEntityKind>(
    kind: K,
    workspaceId: string,
    id: string,
  ): Promise<RevenueRecordByKind[K] | null>;
  list<K extends RevenueEntityKind>(
    kind: K,
    workspaceId: string,
    filter?: ListFilter,
  ): Promise<RevenueRecordByKind[K][]>;
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

export function assertWorkspaceId(workspaceId: string | null | undefined): string {
  if (workspaceId === null || workspaceId === undefined || !String(workspaceId).trim()) {
    throw new ValidationError(
      "workspaceId is required: every revenue query is workspace-scoped",
    );
  }
  return String(workspaceId).trim();
}

function assertBps(value: number, field: string): number {
  if (!Number.isInteger(value) || value < 0 || value > 10_000) {
    throw new ValidationError(`${field} must be an integer in [0, 10000], got: ${value}`);
  }
  return value;
}

function assertEnum<T extends string>(value: string, allowed: readonly T[], field: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new ValidationError(`${field} must be one of ${allowed.join("|")}, got: ${value}`);
  }
  return value as T;
}

function assertJsonText(value: string, field: string): string {
  const text = assertNonEmpty(value, field);
  try {
    JSON.parse(text);
  } catch {
    throw new ValidationError(`${field} must be valid JSON text`);
  }
  return text;
}

function baseFields(r: AnyRevenueRecord): void {
  assertNonEmpty(r.id, "id");
  assertWorkspaceId(r.workspaceId);
  parseIsoDate(r.createdAt, "createdAt");
  parseIsoDate(r.updatedAt, "updatedAt");
}

/** Validate + normalize a record exactly as the schema CHECKs require. */
export function validateRevenueRecord<K extends RevenueEntityKind>(
  kind: K,
  input: RevenueRecordByKind[K],
): RevenueRecordByKind[K] {
  const r = cloneRecord(input);
  baseFields(r);
  switch (kind) {
    case "business": {
      const b = r as RevenueBusinessRecord;
      assertNonEmpty(b.businessType, "businessType");
      assertNonEmpty(b.brandCode, "brandCode");
      assertNonEmpty(b.name, "name");
      b.status = assertEnum(b.status, ["active", "paused", "emergency_stopped", "archived"], "status");
      b.automationMode = assertEnum(b.automationMode, ["supervised", "controlled", "advanced"], "automationMode");
      assertNonNegativeMinor(b.dailySpendLimitMinor, "dailySpendLimitMinor");
      assertNonNegativeMinor(b.monthlyBudgetMinor, "monthlyBudgetMinor");
      b.currency = assertCurrency(b.currency);
      b.snapshot = assertJsonText(b.snapshot ?? "{}", "snapshot");
      break;
    }
    case "opportunity": {
      const o = r as RevenueOpportunityRecord;
      assertNonEmpty(o.title, "title");
      if (o.scoreBps !== null) assertBps(o.scoreBps, "scoreBps");
      o.decision = assertEnum(
        o.decision,
        ["insufficient_evidence", "rejected_compliance", "rejected_budget", "candidate", "approved", "rejected"],
        "decision",
      );
      o.evidence = assertJsonText(o.evidence ?? "[]", "evidence");
      o.scenarios = assertJsonText(o.scenarios ?? "{}", "scenarios");
      break;
    }
    case "evidence": {
      const e = r as RevenueEvidenceRecord;
      assertNonEmpty(e.source, "source");
      parseIsoDate(e.retrievedAt, "retrievedAt");
      assertBps(e.confidenceBps, "confidenceBps");
      assertNonEmpty(e.claim, "claim");
      break;
    }
    case "royalty": {
      const y = r as RevenueRoyaltyRecord;
      assertNonEmpty(y.marketplace, "marketplace");
      assertNonEmpty(y.period, "period");
      if (!Number.isInteger(y.units) || y.units < 0) {
        throw new ValidationError(`units must be a non-negative integer, got: ${y.units}`);
      }
      if (!Number.isInteger(y.royaltyMinor)) {
        throw new ValidationError(`royaltyMinor must be integer minor units, got: ${y.royaltyMinor}`);
      }
      y.currency = assertCurrency(y.currency);
      assertNonEmpty(y.idempotencyKey, "idempotencyKey");
      break;
    }
    case "payout": {
      const p = r as RevenuePayoutRecord;
      assertNonEmpty(p.marketplace, "marketplace");
      if (!Number.isInteger(p.amountMinor)) {
        throw new ValidationError(`amountMinor must be integer minor units, got: ${p.amountMinor}`);
      }
      p.currency = assertCurrency(p.currency);
      p.status = assertEnum(p.status, ["pending", "received", "failed"], "status");
      assertNonEmpty(p.idempotencyKey, "idempotencyKey");
      break;
    }
    case "portfolio_entry": {
      const f = r as RevenuePortfolioEntryRecord;
      assertNonEmpty(f.kind, "kind");
      if (!Number.isInteger(f.amountMinor)) {
        throw new ValidationError(`amountMinor must be integer minor units, got: ${f.amountMinor}`);
      }
      f.currency = assertCurrency(f.currency);
      assertMonthBucket(f.periodMonth, "periodMonth");
      if (typeof f.isForecast !== "boolean") {
        throw new ValidationError("isForecast must be a boolean");
      }
      assertNonEmpty(f.idempotencyKey, "idempotencyKey");
      break;
    }
  }
  return r;
}

function assertLimit(limit: number | undefined): number {
  const value = limit ?? 100;
  if (!Number.isInteger(value) || value < 1 || value > 500) {
    throw new ValidationError(`limit must be an integer in [1, 500], got: ${value}`);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* Table allowlist (identifiers never come from caller input)          */
/* ------------------------------------------------------------------ */

interface ColumnSpec {
  field: string;
  column: string;
  kind: "text" | "int" | "bool_int";
}

interface TableSpec {
  table: string;
  columns: readonly ColumnSpec[];
  filterColumns: Partial<Record<"businessId" | "opportunityId", string>>;
}

const c = (field: string, column: string, kind: ColumnSpec["kind"] = "text"): ColumnSpec => ({
  field,
  column,
  kind,
});
const BASE: readonly ColumnSpec[] = [
  c("id", "id"),
  c("workspaceId", "workspace_id"),
];
const TAIL: readonly ColumnSpec[] = [c("createdAt", "created_at"), c("updatedAt", "updated_at")];

export const REVENUE_TABLES: Record<RevenueEntityKind, TableSpec> = {
  business: {
    table: "revenue_businesses",
    columns: [
      ...BASE,
      c("businessType", "business_type"),
      c("brandCode", "brand_code"),
      c("name", "name"),
      c("status", "status"),
      c("automationMode", "automation_mode"),
      c("dailySpendLimitMinor", "daily_spend_limit_minor", "int"),
      c("monthlyBudgetMinor", "monthly_budget_minor", "int"),
      c("currency", "currency"),
      c("snapshot", "snapshot"),
      ...TAIL,
    ],
    filterColumns: {},
  },
  opportunity: {
    table: "revenue_opportunities",
    columns: [
      ...BASE,
      c("businessId", "business_id"),
      c("title", "title"),
      c("scoreBps", "score_bps", "int"),
      c("decision", "decision"),
      c("evidence", "evidence"),
      c("scenarios", "scenarios"),
      ...TAIL,
    ],
    filterColumns: { businessId: "business_id" },
  },
  evidence: {
    table: "revenue_research_evidence",
    columns: [
      ...BASE,
      c("opportunityId", "opportunity_id"),
      c("source", "source"),
      c("retrievedAt", "retrieved_at"),
      c("confidenceBps", "confidence_bps", "int"),
      c("claim", "claim"),
      ...TAIL,
    ],
    filterColumns: { opportunityId: "opportunity_id" },
  },
  royalty: {
    table: "revenue_royalties",
    columns: [
      ...BASE,
      c("businessId", "business_id"),
      c("marketplace", "marketplace"),
      c("asin", "asin"),
      c("period", "period"),
      c("units", "units", "int"),
      c("royaltyMinor", "royalty_minor", "int"),
      c("currency", "currency"),
      c("idempotencyKey", "idempotency_key"),
      ...TAIL,
    ],
    filterColumns: { businessId: "business_id" },
  },
  payout: {
    table: "revenue_payouts",
    columns: [
      ...BASE,
      c("businessId", "business_id"),
      c("marketplace", "marketplace"),
      c("amountMinor", "amount_minor", "int"),
      c("currency", "currency"),
      c("status", "status"),
      c("idempotencyKey", "idempotency_key"),
      ...TAIL,
    ],
    filterColumns: { businessId: "business_id" },
  },
  portfolio_entry: {
    table: "revenue_portfolio_entries",
    columns: [
      ...BASE,
      c("businessId", "business_id"),
      c("kind", "kind"),
      c("amountMinor", "amount_minor", "int"),
      c("currency", "currency"),
      c("marketplace", "marketplace"),
      c("productRef", "product_ref"),
      c("periodMonth", "period_month"),
      c("isForecast", "is_forecast", "bool_int"),
      c("idempotencyKey", "idempotency_key"),
      ...TAIL,
    ],
    filterColumns: { businessId: "business_id" },
  },
};

function toDbValue(spec: ColumnSpec, value: unknown): unknown {
  if (value === undefined) return null;
  if (spec.kind === "bool_int") return value === true ? 1 : 0;
  return value;
}

function fromDbValue(spec: ColumnSpec, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (spec.kind === "bool_int") return value === 1 || value === true || value === "1";
  if (spec.kind === "int") return typeof value === "number" ? value : Number(value);
  return typeof value === "string" ? value : String(value);
}

function rowToRecord<K extends RevenueEntityKind>(
  kind: K,
  row: Record<string, unknown>,
): RevenueRecordByKind[K] {
  const out: Record<string, unknown> = {};
  for (const spec of REVENUE_TABLES[kind].columns) {
    out[spec.field] = fromDbValue(spec, row[spec.column]);
  }
  return validateRevenueRecord(kind, out as unknown as RevenueRecordByKind[K]);
}

/* ------------------------------------------------------------------ */
/* SQL repository                                                      */
/* ------------------------------------------------------------------ */

export class SqlRevenueRepository implements RevenueRepository {
  public readonly mode = "sql" as const;
  private readonly executor: SqlExecutor;

  public constructor(executor: SqlExecutor) {
    if (!executor || typeof executor.query !== "function") {
      throw new ValidationError(
        "SqlRevenueRepository requires a SqlExecutor; without one persistence is not_configured",
      );
    }
    this.executor = executor;
  }

  public state(): PersistenceState {
    return persistenceState(this.executor);
  }

  public async upsert<K extends RevenueEntityKind>(
    kind: K,
    record: RevenueRecordByKind[K],
  ): Promise<RevenueRecordByKind[K]> {
    const valid = validateRevenueRecord(kind, record);
    assertWorkspaceId(valid.workspaceId);
    const spec = REVENUE_TABLES[kind];
    const columns = spec.columns.map((s) => s.column);
    const placeholders = spec.columns.map((_, i) => `$${i + 1}`);
    const updates = spec.columns
      .filter((s) => s.column !== "id" && s.column !== "workspace_id" && s.column !== "created_at")
      .map((s) => `${s.column} = EXCLUDED.${s.column}`)
      .join(", ");
    // The WHERE guard makes a cross-workspace id collision a no-op (zero
    // rows returned) instead of an overwrite of another workspace's row.
    const sql =
      `INSERT INTO ${spec.table} (${columns.join(", ")}) VALUES (${placeholders.join(", ")}) ` +
      `ON CONFLICT (id) DO UPDATE SET ${updates} ` +
      `WHERE ${spec.table}.workspace_id = EXCLUDED.workspace_id RETURNING ${columns.join(", ")}`;
    const params = spec.columns.map((s) =>
      toDbValue(s, (valid as unknown as Record<string, unknown>)[s.field]),
    );
    const { rows } = await this.executor.query(sql, params);
    const row = rows[0];
    if (!row) {
      throw new ConflictError(
        `Upsert blocked: ${kind} id already exists under a different workspace`,
      );
    }
    return rowToRecord(kind, row);
  }

  public async get<K extends RevenueEntityKind>(
    kind: K,
    workspaceId: string,
    id: string,
  ): Promise<RevenueRecordByKind[K] | null> {
    const ws = assertWorkspaceId(workspaceId);
    assertNonEmpty(id, "id");
    const spec = REVENUE_TABLES[kind];
    const columns = spec.columns.map((s) => s.column).join(", ");
    const sql = `SELECT ${columns} FROM ${spec.table} WHERE workspace_id = $1 AND id = $2`;
    const { rows } = await this.executor.query(sql, [ws, id]);
    const row = rows[0];
    return row ? rowToRecord(kind, row) : null;
  }

  public async list<K extends RevenueEntityKind>(
    kind: K,
    workspaceId: string,
    filter: ListFilter = {},
  ): Promise<RevenueRecordByKind[K][]> {
    const ws = assertWorkspaceId(workspaceId);
    const limit = assertLimit(filter.limit);
    const spec = REVENUE_TABLES[kind];
    const columns = spec.columns.map((s) => s.column).join(", ");
    const params: unknown[] = [ws];
    let where = "workspace_id = $1";
    for (const key of ["businessId", "opportunityId"] as const) {
      const value = filter[key];
      if (value === undefined) continue;
      const column = spec.filterColumns[key];
      if (!column) {
        throw new ValidationError(`Filter ${key} is not supported for ${kind}`);
      }
      params.push(assertNonEmpty(value, key));
      where += ` AND ${column} = $${params.length}`;
    }
    params.push(limit);
    const sql =
      `SELECT ${columns} FROM ${spec.table} WHERE ${where} ` +
      `ORDER BY created_at ASC, id ASC LIMIT $${params.length}`;
    const { rows } = await this.executor.query(sql, params);
    return rows.map((row) => rowToRecord(kind, row));
  }
}

/* ------------------------------------------------------------------ */
/* In-memory sandbox repository (identical semantics, honestly labeled) */
/* ------------------------------------------------------------------ */

export interface RevenueSnapshot {
  version: 1;
  mode: "in_memory_sandbox";
  exportedAt: string;
  entities: Record<RevenueEntityKind, AnyRevenueRecord[]>;
  /** SHA-256 over the canonical serialization of everything above. */
  integritySha256: string;
}

/** Canonical JSON: recursively sorted keys, so digests are stable. */
export function canonicalRevenueJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalRevenueJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalRevenueJson(v)}`).join(",")}}`;
}

const KINDS: readonly RevenueEntityKind[] = [
  "business",
  "opportunity",
  "evidence",
  "royalty",
  "payout",
  "portfolio_entry",
];

export class InMemoryRevenueRepository implements RevenueRepository {
  public readonly mode = "in_memory_sandbox" as const;
  private readonly clock: EngineClock;
  private readonly store = new Map<RevenueEntityKind, Map<string, AnyRevenueRecord>>();

  public constructor(clock: EngineClock = systemClock) {
    this.clock = clock;
    for (const kind of KINDS) this.store.set(kind, new Map());
  }

  public state(): PersistenceState {
    return {
      status: "in_memory_sandbox",
      mode: "in_memory_sandbox",
      liveVerified: false,
      productionGo: false,
      verifiedRevenueMinor: 0,
      reason:
        "Sandbox in-memory store only; data is lost on restart unless a " +
        "snapshot is exported and restored. Not live persistence.",
    };
  }

  private bucket(kind: RevenueEntityKind): Map<string, AnyRevenueRecord> {
    const found = this.store.get(kind);
    if (!found) throw new ValidationError(`Unknown revenue entity kind: ${kind}`);
    return found;
  }

  public async upsert<K extends RevenueEntityKind>(
    kind: K,
    record: RevenueRecordByKind[K],
  ): Promise<RevenueRecordByKind[K]> {
    const valid = validateRevenueRecord(kind, record);
    assertWorkspaceId(valid.workspaceId);
    const bucket = this.bucket(kind);
    // Same id under another workspace must never be overwritten.
    for (const existing of bucket.values()) {
      if (existing.id === valid.id && existing.workspaceId !== valid.workspaceId) {
        throw new ConflictError(
          `Upsert blocked: ${kind} id already exists under a different workspace`,
        );
      }
    }
    bucket.set(`${valid.workspaceId}\u0000${valid.id}`, cloneRecord(valid));
    return cloneRecord(valid);
  }

  public async get<K extends RevenueEntityKind>(
    kind: K,
    workspaceId: string,
    id: string,
  ): Promise<RevenueRecordByKind[K] | null> {
    const ws = assertWorkspaceId(workspaceId);
    assertNonEmpty(id, "id");
    const found = this.bucket(kind).get(`${ws}\u0000${id}`);
    return found ? (cloneRecord(found) as RevenueRecordByKind[K]) : null;
  }

  public async list<K extends RevenueEntityKind>(
    kind: K,
    workspaceId: string,
    filter: ListFilter = {},
  ): Promise<RevenueRecordByKind[K][]> {
    const ws = assertWorkspaceId(workspaceId);
    const limit = assertLimit(filter.limit);
    const spec = REVENUE_TABLES[kind];
    for (const key of ["businessId", "opportunityId"] as const) {
      if (filter[key] !== undefined && !spec.filterColumns[key]) {
        throw new ValidationError(`Filter ${key} is not supported for ${kind}`);
      }
    }
    return [...this.bucket(kind).values()]
      .filter((r) => r.workspaceId === ws)
      .filter(
        (r) =>
          filter.businessId === undefined ||
          (r as { businessId?: string | null }).businessId === filter.businessId,
      )
      .filter(
        (r) =>
          filter.opportunityId === undefined ||
          (r as { opportunityId?: string | null }).opportunityId === filter.opportunityId,
      )
      .sort((a, b) =>
        a.createdAt === b.createdAt
          ? a.id < b.id
            ? -1
            : 1
          : a.createdAt < b.createdAt
            ? -1
            : 1,
      )
      .slice(0, limit)
      .map((r) => cloneRecord(r) as RevenueRecordByKind[K]);
  }

  /** Restart-recovery snapshot with SHA-256 integrity digest. */
  public serializeSnapshot(): RevenueSnapshot {
    const entities = {} as Record<RevenueEntityKind, AnyRevenueRecord[]>;
    for (const kind of KINDS) {
      entities[kind] = [...this.bucket(kind).values()]
        .map((r) => cloneRecord(r))
        .sort((a, b) =>
          `${a.workspaceId}/${a.id}` < `${b.workspaceId}/${b.id}` ? -1 : 1,
        );
    }
    const unsigned = {
      version: 1 as const,
      mode: "in_memory_sandbox" as const,
      exportedAt: this.clock.now().toISOString(),
      entities,
    };
    return { ...unsigned, integritySha256: sha256Hex(canonicalRevenueJson(unsigned)) };
  }

  /**
   * Restore a snapshot into this repo (replacing contents). Any tampering,
   * version drift, or invalid record rejects the whole restore — partial
   * recovery of unverified state is not offered.
   */
  public restoreSnapshot(snapshot: RevenueSnapshot): { restored: number } {
    if (!snapshot || snapshot.version !== 1 || snapshot.mode !== "in_memory_sandbox") {
      throw new ValidationError("Unsupported revenue snapshot version/mode");
    }
    const { integritySha256, ...unsigned } = snapshot;
    if (!integritySha256 || sha256Hex(canonicalRevenueJson(unsigned)) !== integritySha256) {
      throw new ValidationError(
        "Revenue snapshot integrity check failed (sha256 mismatch); restore rejected",
      );
    }
    // Validate everything before mutating, so a bad snapshot changes nothing.
    const validated = new Map<RevenueEntityKind, AnyRevenueRecord[]>();
    let restored = 0;
    for (const kind of KINDS) {
      const records = snapshot.entities[kind] ?? [];
      if (!Array.isArray(records)) {
        throw new ValidationError(`Snapshot entities.${kind} must be an array`);
      }
      const checked = records.map((r) =>
        validateRevenueRecord(kind, r as RevenueRecordByKind[typeof kind]),
      );
      const seen = new Set<string>();
      for (const r of checked) {
        const key = `${r.workspaceId}\u0000${r.id}`;
        if (seen.has(key)) {
          throw new ValidationError(`Snapshot contains duplicate ${kind} ${r.id}`);
        }
        seen.add(key);
      }
      validated.set(kind, checked);
      restored += checked.length;
    }
    for (const kind of KINDS) {
      const bucket = this.bucket(kind);
      bucket.clear();
      for (const r of validated.get(kind) ?? []) {
        bucket.set(`${r.workspaceId}\u0000${r.id}`, cloneRecord(r));
      }
    }
    return { restored };
  }

  public static fromSnapshot(
    snapshot: RevenueSnapshot,
    clock: EngineClock = systemClock,
  ): InMemoryRevenueRepository {
    const repo = new InMemoryRevenueRepository(clock);
    repo.restoreSnapshot(snapshot);
    return repo;
  }
}
