import type { OmsOrder } from "./oms.js";
import { QuantError, fingerprint, type Bar, type QuantMode, type Side } from "./types.js";

/**
 * Quant persistence snapshot wiring — PURE mapping layer, no DB/network.
 *
 * Maps in-memory quant service state to/from the row shapes of the
 * quant_* tables in supabase/migrations/20261222000000_triapp_revenue_quant.sql
 * (quant_accounts, quant_strategies, quant_experiments, quant_backtests,
 * quant_signals, quant_risk_policies, quant_order_intents, quant_orders,
 * quant_positions, quant_risk_events, quant_market_snapshots). The actual
 * INSERT/SELECT (RLS workspace_member_all, service role) is a routes-layer
 * integration step; this module only produces/consumes row objects.
 *
 * Safety invariants enforced on BOTH snapshot and restore (fail-closed):
 *  - Workspace scoping: every row carries the snapshot workspace_id; a row
 *    from another workspace is rejected on restore, never merged.
 *  - Paper/live separation: environment defaults to 'paper';
 *    live_authorized defaults to false and a true value is rejected
 *    unless an explicit owner authorization record for that account is
 *    supplied. Live-environment order intents/positions likewise require
 *    that record. An AI/system actor can never supply it.
 *  - Simulated flags are preserved and cannot be laundered: backtests
 *    must be is_simulated=true (DB CHECK agrees); anything else throws.
 *  - Risk-policy capability flags (leverage/short/derivatives) must be
 *    false, matching the DB CHECK constraints.
 *  - Duplicate ids and duplicate (workspace, idempotency_key) intents are
 *    rejected; enum columns are validated against the migration CHECKs.
 */

export type QuantEnvironment = "paper" | "live";
export type AccountStatus = "active" | "paused" | "killed";
export type PersistedCertificationStatus = "research" | "backtested" | "paper" | "certified" | "rejected";

export interface PersistenceOwnerAuthorizationRecord {
  actorKind: "owner";
  authorizedBy: string;
  authorizedAt: string;
  /** Account the authorization covers; "*" is NOT accepted (explicit only). */
  accountId: string;
}

// ------------------------------------------------------------ service state

interface BaseEntity {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface QuantAccountState extends BaseEntity {
  name: string;
  environment: QuantEnvironment;
  mode: QuantMode;
  liveAuthorized: boolean;
  certificationExpiresAt?: string;
  status: AccountStatus;
}

export interface QuantStrategyState extends BaseEntity {
  code: string;
  version: string;
  methodology: string;
  params: Record<string, unknown>;
  certificationStatus: PersistedCertificationStatus;
}

export interface QuantExperimentState extends BaseEntity {
  strategyId?: string;
  datasetFingerprint: string;
  codeVersion: string;
  params: Record<string, unknown>;
  seed: number;
  assumptions: Record<string, unknown>;
  results: Record<string, unknown>;
  certified: boolean;
}

export interface QuantBacktestState extends BaseEntity {
  experimentId?: string;
  metrics: Record<string, unknown>;
  /** Always true; backtests are simulated by definition. */
  isSimulated: true;
}

export interface QuantSignalState extends BaseEntity {
  strategyId?: string;
  symbol: string;
  side: Side | "hold";
  dataTimestamp: string;
  payload: Record<string, unknown>;
}

export interface QuantRiskPolicyState extends BaseEntity {
  accountId?: string;
  limits: Record<string, unknown>;
  leverageAllowed: false;
  shortAllowed: false;
  derivativesAllowed: false;
}

export interface QuantOrderIntentState extends BaseEntity {
  accountId?: string;
  strategyId?: string;
  symbol: string;
  side: Side;
  quantity: number;
  environment: QuantEnvironment;
  status: string;
  idempotencyKey: string;
  riskDecision: Record<string, unknown>;
}

export interface QuantOrderState extends BaseEntity {
  intentId?: string;
  brokerRef?: string;
  status: string;
  filledQuantity: number;
  /** Minor units (cents), matching avg_fill_price_minor bigint. */
  avgFillPriceMinor?: number;
}

export interface QuantPositionState extends BaseEntity {
  accountId?: string;
  symbol: string;
  quantity: number;
  environment: QuantEnvironment;
}

export interface QuantRiskEventState extends BaseEntity {
  accountId?: string;
  kind: string;
  detail: Record<string, unknown>;
}

export interface QuantMarketSnapshotState extends BaseEntity {
  symbol: string;
  source: string;
  dataTimestamp: string;
  bars: Bar[];
  provenance: Record<string, unknown>;
}

export interface QuantServiceState {
  workspaceId: string;
  accounts: QuantAccountState[];
  strategies: QuantStrategyState[];
  experiments: QuantExperimentState[];
  backtests: QuantBacktestState[];
  signals: QuantSignalState[];
  riskPolicies: QuantRiskPolicyState[];
  orderIntents: QuantOrderIntentState[];
  orders: QuantOrderState[];
  positions: QuantPositionState[];
  riskEvents: QuantRiskEventState[];
  marketSnapshots: QuantMarketSnapshotState[];
}

// ---------------------------------------------------------------- row shapes
// Column-for-column mirrors of the migration. jsonb => object, numeric =>
// number, bigint => number (minor units stay well inside JS safe range),
// timestamptz => ISO string.

interface RowBase {
  id: string;
  workspace_id: string;
  created_at: string;
  updated_at: string;
}

export interface QuantAccountRow extends RowBase {
  name: string;
  environment: QuantEnvironment;
  mode: QuantMode;
  live_authorized: boolean;
  certification_expires_at: string | null;
  status: AccountStatus;
}
export interface QuantStrategyRow extends RowBase {
  code: string;
  version: string;
  methodology: string;
  params: Record<string, unknown>;
  certification_status: PersistedCertificationStatus;
}
export interface QuantExperimentRow extends RowBase {
  strategy_id: string | null;
  dataset_fingerprint: string;
  code_version: string;
  params: Record<string, unknown>;
  seed: number;
  assumptions: Record<string, unknown>;
  results: Record<string, unknown>;
  certified: boolean;
}
export interface QuantBacktestRow extends RowBase {
  experiment_id: string | null;
  metrics: Record<string, unknown>;
  is_simulated: boolean;
}
export interface QuantSignalRow extends RowBase {
  strategy_id: string | null;
  symbol: string;
  side: Side | "hold";
  data_timestamp: string;
  payload: Record<string, unknown>;
}
export interface QuantRiskPolicyRow extends RowBase {
  account_id: string | null;
  limits: Record<string, unknown>;
  leverage_allowed: boolean;
  short_allowed: boolean;
  derivatives_allowed: boolean;
}
export interface QuantOrderIntentRow extends RowBase {
  account_id: string | null;
  strategy_id: string | null;
  symbol: string;
  side: Side;
  quantity: number;
  environment: QuantEnvironment;
  status: string;
  idempotency_key: string;
  risk_decision: Record<string, unknown>;
}
export interface QuantOrderRow extends RowBase {
  intent_id: string | null;
  broker_ref: string | null;
  status: string;
  filled_quantity: number;
  avg_fill_price_minor: number | null;
}
export interface QuantPositionRow extends RowBase {
  account_id: string | null;
  symbol: string;
  quantity: number;
  environment: QuantEnvironment;
}
export interface QuantRiskEventRow extends RowBase {
  account_id: string | null;
  kind: string;
  detail: Record<string, unknown>;
}
export interface QuantMarketSnapshotRow extends RowBase {
  symbol: string;
  source: string;
  data_timestamp: string;
  bars: Bar[];
  provenance: Record<string, unknown>;
}

export interface QuantRowSnapshot {
  workspace_id: string;
  exported_at: string;
  tables: {
    quant_accounts: QuantAccountRow[];
    quant_strategies: QuantStrategyRow[];
    quant_experiments: QuantExperimentRow[];
    quant_backtests: QuantBacktestRow[];
    quant_signals: QuantSignalRow[];
    quant_risk_policies: QuantRiskPolicyRow[];
    quant_order_intents: QuantOrderIntentRow[];
    quant_orders: QuantOrderRow[];
    quant_positions: QuantPositionRow[];
    quant_risk_events: QuantRiskEventRow[];
    quant_market_snapshots: QuantMarketSnapshotRow[];
  };
}

// ------------------------------------------------------------------ helpers

const MODES: readonly string[] = ["research", "backtest", "paper", "shadow", "restricted_live"];
const ENVIRONMENTS: readonly string[] = ["paper", "live"];
const ACCOUNT_STATUSES: readonly string[] = ["active", "paused", "killed"];
const CERT_STATUSES: readonly string[] = ["research", "backtested", "paper", "certified", "rejected"];

function assertOwnerAuth(
  authorizations: readonly PersistenceOwnerAuthorizationRecord[] | undefined,
  accountId: string | undefined,
  what: string,
): void {
  const ok = (authorizations ?? []).some(
    (a) => a.actorKind === "owner" && a.authorizedBy.trim() !== "" && a.accountId === accountId,
  );
  if (!ok) {
    throw new QuantError(
      "QUANT_PERSIST_LIVE_NOT_AUTHORIZED",
      `${what} requires an explicit owner authorization record for account ${accountId ?? "(none)"}; ` +
        "live_authorized defaults to false and AI/system actors cannot authorize live",
    );
  }
}

function assertUniqueIds(table: string, rows: ReadonlyArray<{ id: string }>): void {
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.id.trim()) throw new QuantError("QUANT_PERSIST_INPUT", `${table}: empty id`);
    if (seen.has(r.id)) throw new QuantError("QUANT_PERSIST_DUPLICATE", `${table}: duplicate id ${r.id}`);
    seen.add(r.id);
  }
}

function assertEnum(table: string, field: string, value: string, allowed: readonly string[]): void {
  if (!allowed.includes(value)) {
    throw new QuantError("QUANT_PERSIST_ENUM", `${table}.${field}='${value}' not in (${allowed.join(", ")})`);
  }
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(",")}}`;
}

/** Deterministic content fingerprint of a row snapshot (tamper evidence). */
export function quantSnapshotFingerprint(snapshot: QuantRowSnapshot): string {
  const canonical = stableStringify(snapshot.tables);
  return `${fingerprint(canonical)}${fingerprint(`#${canonical}`)}`;
}

// ------------------------------------------------------------------ snapshot

export interface SnapshotOptions {
  now?: Date;
  /** Required iff any account is liveAuthorized or any row is live-env. */
  ownerAuthorizations?: PersistenceOwnerAuthorizationRecord[];
}

export function snapshotToRows(state: QuantServiceState, options: SnapshotOptions = {}): QuantRowSnapshot {
  const ws = state.workspaceId.trim();
  if (!ws) throw new QuantError("QUANT_PERSIST_INPUT", "workspaceId required");
  const now = (options.now ?? new Date()).toISOString();
  const auths = options.ownerAuthorizations;
  const base = (e: BaseEntity): RowBase => ({
    id: e.id, workspace_id: ws, created_at: e.createdAt, updated_at: e.updatedAt,
  });

  for (const a of state.accounts) {
    assertEnum("quant_accounts", "environment", a.environment, ENVIRONMENTS);
    assertEnum("quant_accounts", "mode", a.mode, MODES);
    assertEnum("quant_accounts", "status", a.status, ACCOUNT_STATUSES);
    if (a.liveAuthorized) assertOwnerAuth(auths, a.id, `account ${a.id} live_authorized=true`);
    if (a.environment === "live" && !a.liveAuthorized) {
      throw new QuantError(
        "QUANT_PERSIST_LIVE_NOT_AUTHORIZED",
        `account ${a.id} has environment=live but live_authorized=false (paper/live separation)`,
      );
    }
  }
  for (const s of state.strategies) {
    assertEnum("quant_strategies", "certification_status", s.certificationStatus, CERT_STATUSES);
  }
  for (const b of state.backtests) {
    if ((b.isSimulated as boolean) !== true) {
      throw new QuantError("QUANT_PERSIST_SIMULATED_FLAG", `backtest ${b.id} must be is_simulated=true`);
    }
  }
  for (const p of state.riskPolicies) {
    if (p.leverageAllowed || p.shortAllowed || p.derivativesAllowed) {
      throw new QuantError(
        "QUANT_PERSIST_CAPABILITY_FLAG",
        `risk policy ${p.id}: leverage/short/derivatives must remain false`,
      );
    }
  }
  const intentKeys = new Set<string>();
  for (const i of state.orderIntents) {
    assertEnum("quant_order_intents", "environment", i.environment, ENVIRONMENTS);
    if (!(i.quantity > 0)) throw new QuantError("QUANT_PERSIST_INPUT", `intent ${i.id} quantity must be > 0`);
    if (!i.idempotencyKey.trim()) throw new QuantError("QUANT_PERSIST_INPUT", `intent ${i.id} idempotencyKey required`);
    if (intentKeys.has(i.idempotencyKey)) {
      throw new QuantError("QUANT_PERSIST_DUPLICATE", `duplicate idempotency_key ${i.idempotencyKey} in workspace ${ws}`);
    }
    intentKeys.add(i.idempotencyKey);
    if (i.environment === "live") assertOwnerAuth(auths, i.accountId, `live order intent ${i.id}`);
  }
  for (const pos of state.positions) {
    assertEnum("quant_positions", "environment", pos.environment, ENVIRONMENTS);
    if (pos.environment === "live") assertOwnerAuth(auths, pos.accountId, `live position ${pos.id}`);
  }
  for (const o of state.orders) {
    if (!(o.filledQuantity >= 0)) throw new QuantError("QUANT_PERSIST_INPUT", `order ${o.id} filledQuantity must be >= 0`);
  }

  const tables: QuantRowSnapshot["tables"] = {
    quant_accounts: state.accounts.map((a) => ({
      ...base(a), name: a.name, environment: a.environment, mode: a.mode,
      live_authorized: a.liveAuthorized ?? false,
      certification_expires_at: a.certificationExpiresAt ?? null, status: a.status,
    })),
    quant_strategies: state.strategies.map((s) => ({
      ...base(s), code: s.code, version: s.version, methodology: s.methodology,
      params: structuredClone(s.params), certification_status: s.certificationStatus,
    })),
    quant_experiments: state.experiments.map((e) => ({
      ...base(e), strategy_id: e.strategyId ?? null,
      dataset_fingerprint: e.datasetFingerprint, code_version: e.codeVersion,
      params: structuredClone(e.params), seed: e.seed,
      assumptions: structuredClone(e.assumptions), results: structuredClone(e.results),
      certified: e.certified,
    })),
    quant_backtests: state.backtests.map((b) => ({
      ...base(b), experiment_id: b.experimentId ?? null,
      metrics: structuredClone(b.metrics), is_simulated: true,
    })),
    quant_signals: state.signals.map((s) => ({
      ...base(s), strategy_id: s.strategyId ?? null, symbol: s.symbol, side: s.side,
      data_timestamp: s.dataTimestamp, payload: structuredClone(s.payload),
    })),
    quant_risk_policies: state.riskPolicies.map((p) => ({
      ...base(p), account_id: p.accountId ?? null, limits: structuredClone(p.limits),
      leverage_allowed: false, short_allowed: false, derivatives_allowed: false,
    })),
    quant_order_intents: state.orderIntents.map((i) => ({
      ...base(i), account_id: i.accountId ?? null, strategy_id: i.strategyId ?? null,
      symbol: i.symbol, side: i.side, quantity: i.quantity, environment: i.environment,
      status: i.status, idempotency_key: i.idempotencyKey,
      risk_decision: structuredClone(i.riskDecision),
    })),
    quant_orders: state.orders.map((o) => ({
      ...base(o), intent_id: o.intentId ?? null, broker_ref: o.brokerRef ?? null,
      status: o.status, filled_quantity: o.filledQuantity,
      avg_fill_price_minor: o.avgFillPriceMinor ?? null,
    })),
    quant_positions: state.positions.map((p) => ({
      ...base(p), account_id: p.accountId ?? null, symbol: p.symbol,
      quantity: p.quantity, environment: p.environment,
    })),
    quant_risk_events: state.riskEvents.map((e) => ({
      ...base(e), account_id: e.accountId ?? null, kind: e.kind,
      detail: structuredClone(e.detail),
    })),
    quant_market_snapshots: state.marketSnapshots.map((m) => ({
      ...base(m), symbol: m.symbol, source: m.source, data_timestamp: m.dataTimestamp,
      bars: structuredClone(m.bars), provenance: structuredClone(m.provenance),
    })),
  };
  for (const [table, rows] of Object.entries(tables)) assertUniqueIds(table, rows);
  return { workspace_id: ws, exported_at: now, tables };
}

// ------------------------------------------------------------------- restore

export interface RestoreOptions {
  /** Workspace the caller is restoring into; rows must all match it. */
  workspaceId: string;
  ownerAuthorizations?: PersistenceOwnerAuthorizationRecord[];
}

export interface RestoreResult {
  state: QuantServiceState;
  /** Non-fatal observations (e.g. dangling FKs the DB would SET NULL). */
  warnings: string[];
}

export function restoreFromRows(snapshot: QuantRowSnapshot, options: RestoreOptions): RestoreResult {
  const ws = options.workspaceId.trim();
  if (!ws) throw new QuantError("QUANT_PERSIST_INPUT", "workspaceId required");
  if (snapshot.workspace_id !== ws) {
    throw new QuantError(
      "QUANT_PERSIST_CROSS_WORKSPACE",
      `snapshot workspace ${snapshot.workspace_id} does not match restore workspace ${ws}`,
    );
  }
  const t = snapshot.tables;
  const warnings: string[] = [];
  // Workspace scoping on EVERY row, before anything is trusted.
  for (const [table, rows] of Object.entries(t)) {
    assertUniqueIds(table, rows as Array<{ id: string }>);
    for (const row of rows as RowBase[]) {
      if (row.workspace_id !== ws) {
        throw new QuantError(
          "QUANT_PERSIST_CROSS_WORKSPACE",
          `${table} row ${row.id} belongs to workspace ${row.workspace_id}, not ${ws}; cross-workspace rows are rejected, never merged`,
        );
      }
    }
  }
  const auths = options.ownerAuthorizations;
  for (const a of t.quant_accounts) {
    assertEnum("quant_accounts", "environment", a.environment, ENVIRONMENTS);
    assertEnum("quant_accounts", "mode", a.mode, MODES);
    assertEnum("quant_accounts", "status", a.status, ACCOUNT_STATUSES);
    if (a.live_authorized === true) {
      assertOwnerAuth(auths, a.id, `restore of account ${a.id} with live_authorized=true`);
    }
    if (a.environment === "live" && a.live_authorized !== true) {
      throw new QuantError(
        "QUANT_PERSIST_LIVE_NOT_AUTHORIZED",
        `account ${a.id} environment=live without live_authorized=true`,
      );
    }
  }
  for (const s of t.quant_strategies) {
    assertEnum("quant_strategies", "certification_status", s.certification_status, CERT_STATUSES);
  }
  for (const b of t.quant_backtests) {
    if (b.is_simulated !== true) {
      throw new QuantError(
        "QUANT_PERSIST_SIMULATED_FLAG",
        `backtest ${b.id} is_simulated=${String(b.is_simulated)}; simulated flags cannot be laundered into live results`,
      );
    }
  }
  for (const p of t.quant_risk_policies) {
    if (p.leverage_allowed || p.short_allowed || p.derivatives_allowed) {
      throw new QuantError(
        "QUANT_PERSIST_CAPABILITY_FLAG",
        `risk policy ${p.id}: leverage/short/derivatives flags must be false`,
      );
    }
  }
  const intentKeys = new Set<string>();
  for (const i of t.quant_order_intents) {
    assertEnum("quant_order_intents", "environment", i.environment, ENVIRONMENTS);
    if (!(i.quantity > 0)) throw new QuantError("QUANT_PERSIST_INPUT", `intent ${i.id} quantity must be > 0`);
    if (intentKeys.has(i.idempotency_key)) {
      throw new QuantError("QUANT_PERSIST_DUPLICATE", `duplicate idempotency_key ${i.idempotency_key}`);
    }
    intentKeys.add(i.idempotency_key);
    if (i.environment === "live") {
      assertOwnerAuth(auths, i.account_id ?? undefined, `restore of live order intent ${i.id}`);
    }
  }
  for (const pos of t.quant_positions) {
    assertEnum("quant_positions", "environment", pos.environment, ENVIRONMENTS);
    if (pos.environment === "live") {
      assertOwnerAuth(auths, pos.account_id ?? undefined, `restore of live position ${pos.id}`);
    }
  }
  for (const o of t.quant_orders) {
    if (!(o.filled_quantity >= 0)) {
      throw new QuantError("QUANT_PERSIST_INPUT", `order ${o.id} filled_quantity must be >= 0`);
    }
  }
  // Referential observations (DB FKs are SET NULL / CASCADE; a partial
  // snapshot is restorable, but dangling references are surfaced).
  const strategyIds = new Set(t.quant_strategies.map((s) => s.id));
  const accountIds = new Set(t.quant_accounts.map((a) => a.id));
  const experimentIds = new Set(t.quant_experiments.map((e) => e.id));
  const intentIds = new Set(t.quant_order_intents.map((i) => i.id));
  const dangling = (table: string, id: string, field: string, ref: string | null, known: Set<string>) => {
    if (ref !== null && !known.has(ref)) warnings.push(`${table} ${id}.${field} references missing ${ref}`);
  };
  for (const e of t.quant_experiments) dangling("quant_experiments", e.id, "strategy_id", e.strategy_id, strategyIds);
  for (const b of t.quant_backtests) dangling("quant_backtests", b.id, "experiment_id", b.experiment_id, experimentIds);
  for (const s of t.quant_signals) dangling("quant_signals", s.id, "strategy_id", s.strategy_id, strategyIds);
  for (const p of t.quant_risk_policies) dangling("quant_risk_policies", p.id, "account_id", p.account_id, accountIds);
  for (const i of t.quant_order_intents) {
    dangling("quant_order_intents", i.id, "account_id", i.account_id, accountIds);
    dangling("quant_order_intents", i.id, "strategy_id", i.strategy_id, strategyIds);
  }
  for (const o of t.quant_orders) dangling("quant_orders", o.id, "intent_id", o.intent_id, intentIds);
  for (const p of t.quant_positions) dangling("quant_positions", p.id, "account_id", p.account_id, accountIds);
  for (const e of t.quant_risk_events) dangling("quant_risk_events", e.id, "account_id", e.account_id, accountIds);

  const base = (r: RowBase): BaseEntity => ({ id: r.id, createdAt: r.created_at, updatedAt: r.updated_at });
  const opt = <K extends string, V>(key: K, value: V | null): Record<K, V> | Record<string, never> =>
    value === null ? {} : ({ [key]: value } as Record<K, V>);

  const state: QuantServiceState = {
    workspaceId: ws,
    accounts: t.quant_accounts.map((a) => ({
      ...base(a), name: a.name, environment: a.environment, mode: a.mode,
      liveAuthorized: a.live_authorized === true,
      ...opt("certificationExpiresAt", a.certification_expires_at),
      status: a.status,
    })),
    strategies: t.quant_strategies.map((s) => ({
      ...base(s), code: s.code, version: s.version, methodology: s.methodology,
      params: structuredClone(s.params), certificationStatus: s.certification_status,
    })),
    experiments: t.quant_experiments.map((e) => ({
      ...base(e), ...opt("strategyId", e.strategy_id),
      datasetFingerprint: e.dataset_fingerprint, codeVersion: e.code_version,
      params: structuredClone(e.params), seed: e.seed,
      assumptions: structuredClone(e.assumptions), results: structuredClone(e.results),
      certified: e.certified,
    })),
    backtests: t.quant_backtests.map((b) => ({
      ...base(b), ...opt("experimentId", b.experiment_id),
      metrics: structuredClone(b.metrics), isSimulated: true as const,
    })),
    signals: t.quant_signals.map((s) => ({
      ...base(s), ...opt("strategyId", s.strategy_id), symbol: s.symbol, side: s.side,
      dataTimestamp: s.data_timestamp, payload: structuredClone(s.payload),
    })),
    riskPolicies: t.quant_risk_policies.map((p) => ({
      ...base(p), ...opt("accountId", p.account_id), limits: structuredClone(p.limits),
      leverageAllowed: false as const, shortAllowed: false as const, derivativesAllowed: false as const,
    })),
    orderIntents: t.quant_order_intents.map((i) => ({
      ...base(i), ...opt("accountId", i.account_id), ...opt("strategyId", i.strategy_id),
      symbol: i.symbol, side: i.side, quantity: i.quantity, environment: i.environment,
      status: i.status, idempotencyKey: i.idempotency_key,
      riskDecision: structuredClone(i.risk_decision),
    })),
    orders: t.quant_orders.map((o) => ({
      ...base(o), ...opt("intentId", o.intent_id), ...opt("brokerRef", o.broker_ref),
      status: o.status, filledQuantity: o.filled_quantity,
      ...opt("avgFillPriceMinor", o.avg_fill_price_minor),
    })),
    positions: t.quant_positions.map((p) => ({
      ...base(p), ...opt("accountId", p.account_id), symbol: p.symbol,
      quantity: p.quantity, environment: p.environment,
    })),
    riskEvents: t.quant_risk_events.map((e) => ({
      ...base(e), ...opt("accountId", e.account_id), kind: e.kind,
      detail: structuredClone(e.detail),
    })),
    marketSnapshots: t.quant_market_snapshots.map((m) => ({
      ...base(m), symbol: m.symbol, source: m.source, dataTimestamp: m.data_timestamp,
      bars: structuredClone(m.bars), provenance: structuredClone(m.provenance),
    })),
  };
  return { state, warnings };
}

// ------------------------------------------------------------- OMS wiring

/**
 * Map a NEXUS OMS order (oms.ts) to its intent + order state pair, so OMS
 * activity persists into quant_order_intents / quant_orders. The risk
 * proof (never a secret) is recorded in risk_decision for audit; an order
 * without a proof records approved=false, which is exactly why it could
 * not have been submitted.
 */
export function omsOrderToState(order: OmsOrder): {
  intent: QuantOrderIntentState;
  order: QuantOrderState;
} {
  return {
    intent: {
      id: order.id,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      accountId: order.payload.accountId,
      strategyId: order.payload.strategyId,
      symbol: order.payload.symbol,
      side: order.payload.side,
      quantity: order.payload.quantity,
      environment: order.payload.environment,
      status: order.state,
      idempotencyKey: order.idempotencyKey,
      riskDecision: order.riskProof
        ? {
            approved: true,
            proofId: order.riskProof.proofId,
            payloadHash: order.riskProof.payloadHash,
            notional: order.riskProof.notional,
            evaluatedAt: order.riskProof.evaluatedAt,
            evaluator: order.riskProof.evaluator,
            simulated: order.simulated,
          }
        : { approved: false, rejections: order.riskRejections, simulated: order.simulated },
    },
    order: {
      id: `${order.id}_ord`,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      intentId: order.id,
      ...(order.brokerOrderId !== undefined ? { brokerRef: order.brokerOrderId } : {}),
      status: order.state,
      filledQuantity: order.filledQuantity,
      ...(order.filledQuantity > 0
        ? { avgFillPriceMinor: Math.round(order.averageFillPrice * 100) }
        : {}),
    },
  };
}
