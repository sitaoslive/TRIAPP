import { createHash } from "node:crypto";
import type { ParamSpec, Strategy } from "./strategies.js";
import {
  QuantError,
  seededRng,
  type AssetClass,
  type QuantMode,
  type Signal,
} from "./types.js";

/**
 * TRINITY QUANT §6 — standardized strategy specification.
 *
 * A StrategySpec is the complete, machine-validatable contract for a
 * strategy: what it trades, what data it needs, how it enters/exits, how it
 * sizes, what execution/risk assumptions it was validated under, its
 * parameter bounds, benchmark, validation status and required approvals.
 *
 * Hard rules encoded here:
 * - Default mode is paper (research/backtest/paper only). Live is never a
 *   default and `restricted_live` in allowedModes requires an explicit
 *   owner live-authorization approval entry.
 * - Parameters are validated against declared bounds; out-of-bounds or
 *   unknown parameters are rejected, never silently clamped.
 * - Every signal must carry provenance: strategy id + version, the data
 *   timestamp it was decided on, and a hash fingerprint of the exact
 *   decision inputs, so a decision can be replayed and audited.
 * - Replay is deterministic: same spec + inputs + seed must produce the
 *   identical fingerprint and output ordering, verified by running the
 *   evaluator twice and comparing canonical forms.
 * Nothing here claims profitability or creates orders.
 */

export type StrategyValidationStatus =
  | "unvalidated"
  | "in_validation"
  | "validated_paper"
  | "certified"
  | "rejected"
  | "deprecated";

export type RebalancingFrequency =
  | "intraday"
  | "daily"
  | "weekly"
  | "monthly"
  | "quarterly"
  | "event_driven"
  | "none";

export type RequiredApproval =
  | "owner"
  | "owner_live_authorization"
  | "risk_review"
  | "compliance_review";

export interface DataRequirement {
  /** e.g. "ohlcv_bars", "quotes", "fundamentals", "corporate_actions". */
  kind: string;
  /** Minimum history (bars/observations) before the strategy may signal. */
  minHistory: number;
  /** Maximum acceptable age of the newest datum, ms. Fail-closed beyond it. */
  maxAgeMs: number;
  required: boolean;
}

export interface UniverseSpec {
  /** Explicit symbols, or empty when `selectionRule` defines the universe. */
  symbols: string[];
  /** Human/machine readable selection rule when symbols are not fixed. */
  selectionRule?: string;
  minSymbols: number;
  maxSymbols: number;
}

export interface PositionSizingRules {
  method: "equal_weight" | "volatility_target" | "kelly_capped" | "fixed_fraction" | "risk_parity" | "custom";
  /** Max absolute weight for a single position, in (0, 1]. */
  maxPositionWeight: number;
  /** Max sum of absolute weights. >1 implies leverage and needs risk review. */
  maxGrossExposure: number;
  allowShort: boolean;
  allowLeverage: boolean;
}

export interface ExecutionAssumptions {
  /** Assumed slippage per trade, basis points. Must be >= 0 (never negative). */
  slippageBps: number;
  commissionBps: number;
  /** Signal at t executes no earlier than t + latencyBars. >= 1 avoids same-bar fills. */
  latencyBars: number;
  fillAssumption: "next_open" | "next_close" | "vwap" | "limit_only";
  partialFillsPossible: boolean;
}

export interface RiskConstraints {
  /** Hard stop on strategy drawdown, fraction in (0, 1]. */
  maxDrawdownPct: number;
  maxDailyLossPct: number;
  /** Per-position stop-loss fraction in (0, 1], when used. */
  stopLossPct?: number;
  maxOpenPositions: number;
  /** Kill-switch / halt conditions, stated explicitly. */
  haltConditions: string[];
}

export interface ParameterBound extends ParamSpec {
  description?: string;
  /** When true, only integer values are accepted. */
  integer?: boolean;
}

export interface StrategySpec {
  id: string;
  version: string;
  description: string;
  attribution: string;
  assetClasses: AssetClass[];
  universe: UniverseSpec;
  dataRequirements: DataRequirement[];
  /** Reference to the signal-logic implementation, e.g. "strategies.ts#trendFollowingStrategy". */
  signalLogicRef: string;
  entryConditions: string[];
  exitConditions: string[];
  positionSizing: PositionSizingRules;
  executionAssumptions: ExecutionAssumptions;
  riskConstraints: RiskConstraints;
  rebalancingFrequency: RebalancingFrequency;
  parameters: ParameterBound[];
  benchmark: { symbol: string; description: string };
  validationStatus: StrategyValidationStatus;
  requiredApprovals: RequiredApproval[];
  /** Paper by default; live can never be the default. */
  defaultMode: Exclude<QuantMode, "restricted_live" | "shadow">;
  allowedModes: QuantMode[];
}

const ASSET_CLASSES: readonly AssetClass[] = [
  "equity", "etf", "bond_etf", "commodity_etf", "fx_spot",
  "crypto_spot", "option", "future", "derivative", "leveraged_etf",
];
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

export interface SpecValidationReport {
  valid: boolean;
  issues: string[];
}

/** Validate a complete strategy specification. Returns all issues found. */
export function validateStrategySpec(spec: StrategySpec): SpecValidationReport {
  const issues: string[] = [];
  const bad = (msg: string): void => { issues.push(msg); };

  if (!ID_PATTERN.test(spec.id)) bad(`id "${spec.id}" must be kebab-case alphanumeric`);
  if (!VERSION_PATTERN.test(spec.version)) bad(`version "${spec.version}" must be semver x.y.z`);
  if (!spec.description.trim()) bad("description is required");
  if (!spec.attribution.trim()) bad("attribution is required");
  if (!spec.signalLogicRef.trim()) bad("signalLogicRef is required");

  if (spec.assetClasses.length === 0) bad("at least one asset class is required");
  for (const ac of spec.assetClasses) {
    if (!ASSET_CLASSES.includes(ac)) bad(`unknown asset class "${ac}"`);
  }
  if (new Set(spec.assetClasses).size !== spec.assetClasses.length) bad("duplicate asset classes");

  const u = spec.universe;
  if (u.symbols.length === 0 && !(u.selectionRule ?? "").trim()) {
    bad("universe needs explicit symbols or a selectionRule");
  }
  if (new Set(u.symbols).size !== u.symbols.length) bad("duplicate universe symbols");
  if (u.symbols.some((s) => !s.trim())) bad("universe symbols must be non-empty");
  if (!Number.isInteger(u.minSymbols) || u.minSymbols < 1) bad("universe.minSymbols must be an integer >= 1");
  if (!Number.isInteger(u.maxSymbols) || u.maxSymbols < u.minSymbols) {
    bad("universe.maxSymbols must be an integer >= minSymbols");
  }
  if (u.symbols.length > 0 && (u.symbols.length < u.minSymbols || u.symbols.length > u.maxSymbols)) {
    bad("explicit universe size outside [minSymbols, maxSymbols]");
  }

  if (spec.dataRequirements.length === 0) bad("at least one data requirement is required");
  if (!spec.dataRequirements.some((d) => d.required)) bad("at least one data requirement must be required");
  for (const d of spec.dataRequirements) {
    if (!d.kind.trim()) bad("data requirement kind is required");
    if (!Number.isInteger(d.minHistory) || d.minHistory < 1) bad(`data "${d.kind}": minHistory must be an integer >= 1`);
    if (!(d.maxAgeMs > 0) || !Number.isFinite(d.maxAgeMs)) bad(`data "${d.kind}": maxAgeMs must be finite and > 0`);
  }

  if (spec.entryConditions.length === 0 || spec.entryConditions.some((c) => !c.trim())) {
    bad("entryConditions must be non-empty strings");
  }
  if (spec.exitConditions.length === 0 || spec.exitConditions.some((c) => !c.trim())) {
    bad("exitConditions must be non-empty strings");
  }

  const ps = spec.positionSizing;
  if (!(ps.maxPositionWeight > 0 && ps.maxPositionWeight <= 1)) bad("maxPositionWeight must be in (0, 1]");
  if (!(ps.maxGrossExposure > 0) || !Number.isFinite(ps.maxGrossExposure)) bad("maxGrossExposure must be finite and > 0");
  if (ps.maxGrossExposure > 1 && !ps.allowLeverage) bad("maxGrossExposure > 1 requires allowLeverage");
  if (ps.allowLeverage && !spec.requiredApprovals.includes("risk_review")) {
    bad("leverage requires a risk_review approval");
  }
  if (ps.allowShort && !spec.requiredApprovals.includes("risk_review")) {
    bad("shorting requires a risk_review approval");
  }

  const ex = spec.executionAssumptions;
  if (!(ex.slippageBps >= 0) || !Number.isFinite(ex.slippageBps)) bad("slippageBps must be finite and >= 0");
  if (!(ex.commissionBps >= 0) || !Number.isFinite(ex.commissionBps)) bad("commissionBps must be finite and >= 0");
  if (!Number.isInteger(ex.latencyBars) || ex.latencyBars < 1) {
    bad("latencyBars must be an integer >= 1 (no same-bar fills)");
  }

  const rc = spec.riskConstraints;
  if (!(rc.maxDrawdownPct > 0 && rc.maxDrawdownPct <= 1)) bad("maxDrawdownPct must be in (0, 1]");
  if (!(rc.maxDailyLossPct > 0 && rc.maxDailyLossPct <= 1)) bad("maxDailyLossPct must be in (0, 1]");
  if (rc.stopLossPct !== undefined && !(rc.stopLossPct > 0 && rc.stopLossPct <= 1)) {
    bad("stopLossPct must be in (0, 1] when present");
  }
  if (!Number.isInteger(rc.maxOpenPositions) || rc.maxOpenPositions < 1) {
    bad("maxOpenPositions must be an integer >= 1");
  }
  if (rc.haltConditions.length === 0 || rc.haltConditions.some((c) => !c.trim())) {
    bad("haltConditions must state at least one explicit halt condition");
  }

  const seenParams = new Set<string>();
  for (const p of spec.parameters) {
    if (!p.name.trim()) bad("parameter name is required");
    if (seenParams.has(p.name)) bad(`duplicate parameter "${p.name}"`);
    seenParams.add(p.name);
    if (!Number.isFinite(p.min) || !Number.isFinite(p.max) || p.min >= p.max) {
      bad(`parameter "${p.name}": bounds must be finite with min < max`);
    } else if (!Number.isFinite(p.default) || p.default < p.min || p.default > p.max) {
      bad(`parameter "${p.name}": default ${p.default} outside [${p.min}, ${p.max}]`);
    }
    if (p.integer && (!Number.isInteger(p.min) || !Number.isInteger(p.max) || !Number.isInteger(p.default))) {
      bad(`parameter "${p.name}": integer parameter needs integer bounds/default`);
    }
  }

  if (!spec.benchmark.symbol.trim()) bad("benchmark symbol is required");
  if (!spec.benchmark.description.trim()) bad("benchmark description is required");

  if (!spec.requiredApprovals.includes("owner")) bad("owner approval is always required");
  if (spec.allowedModes.length === 0) bad("allowedModes must be non-empty");
  if (!spec.allowedModes.includes(spec.defaultMode)) bad("defaultMode must be in allowedModes");
  if (spec.allowedModes.includes("restricted_live")) {
    if (!spec.requiredApprovals.includes("owner_live_authorization")) {
      bad("restricted_live in allowedModes requires owner_live_authorization approval");
    }
    if (spec.validationStatus !== "certified") {
      bad("restricted_live in allowedModes requires validationStatus=certified");
    }
  }
  if (spec.validationStatus === "rejected" && spec.allowedModes.some((m) => m !== "research")) {
    bad("a rejected strategy may only run in research mode");
  }

  return { valid: issues.length === 0, issues };
}

export function assertValidStrategySpec(spec: StrategySpec): StrategySpec {
  const report = validateStrategySpec(spec);
  if (!report.valid) {
    throw new QuantError("STRATEGY_SPEC_INVALID", report.issues.join("; "));
  }
  return spec;
}

/**
 * Resolve parameters against the spec bounds. Unknown, non-finite,
 * non-integer (when declared integer) or out-of-bounds values are rejected —
 * never clamped — so an experiment can never silently run different
 * parameters than the ones recorded.
 */
export function validateParamsAgainstSpec(
  spec: StrategySpec,
  overrides: Record<string, number> = {},
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const bound of spec.parameters) {
    const v = overrides[bound.name] ?? bound.default;
    if (!Number.isFinite(v)) {
      throw new QuantError("PARAM_INVALID", `${spec.id}.${bound.name} must be finite, got ${v}`);
    }
    if (bound.integer && !Number.isInteger(v)) {
      throw new QuantError("PARAM_INVALID", `${spec.id}.${bound.name}=${v} must be an integer`);
    }
    if (v < bound.min || v > bound.max) {
      throw new QuantError(
        "PARAM_OUT_OF_BOUNDS",
        `${spec.id}.${bound.name}=${v} outside [${bound.min}, ${bound.max}]`,
      );
    }
    out[bound.name] = v;
  }
  for (const key of Object.keys(overrides)) {
    if (!spec.parameters.some((p) => p.name === key)) {
      throw new QuantError("PARAM_UNKNOWN", `${spec.id} has no parameter ${key}`);
    }
  }
  return out;
}

/**
 * Build a spec for an existing framework Strategy (strategies.ts /
 * methodology.ts) without duplicating its logic: id, version, description,
 * attribution and parameter bounds come from the strategy; the caller
 * supplies the remaining contract fields, with conservative paper defaults.
 */
export function specFromStrategy(
  strategy: Strategy,
  overrides: Partial<Omit<StrategySpec, "id" | "version" | "description" | "attribution" | "parameters">> & {
    parameters?: ParameterBound[];
  } = {},
): StrategySpec {
  const spec: StrategySpec = {
    id: strategy.id,
    version: strategy.version,
    description: strategy.description,
    attribution: strategy.attribution,
    assetClasses: ["etf"],
    universe: { symbols: [], selectionRule: "caller-supplied validated BarSeries universe", minSymbols: 1, maxSymbols: 500 },
    dataRequirements: [{ kind: "ohlcv_bars", minHistory: 30, maxAgeMs: 4 * 24 * 3600 * 1000, required: true }],
    signalLogicRef: `strategy:${strategy.id}@${strategy.version}`,
    entryConditions: ["signal targetWeight > 0 from strategy generate()"],
    exitConditions: ["signal targetWeight == 0 from strategy generate()"],
    positionSizing: {
      method: "equal_weight", maxPositionWeight: 1, maxGrossExposure: 1,
      allowShort: false, allowLeverage: false,
    },
    executionAssumptions: {
      slippageBps: 5, commissionBps: 0, latencyBars: 1,
      fillAssumption: "next_open", partialFillsPossible: true,
    },
    riskConstraints: {
      maxDrawdownPct: 0.2, maxDailyLossPct: 0.03, maxOpenPositions: 50,
      haltConditions: ["emergency halt engaged", "stale market data"],
    },
    rebalancingFrequency: "daily",
    parameters: overrides.parameters ?? strategy.params.map((p) => ({ ...p })),
    benchmark: { symbol: "SPY", description: "broad-market ETF benchmark (caller may override)" },
    validationStatus: "unvalidated",
    requiredApprovals: ["owner"],
    defaultMode: "paper",
    allowedModes: ["research", "backtest", "paper"],
    ...overrides,
  };
  return assertValidStrategySpec(spec);
}

// --- Canonical form, fingerprints, signal provenance -------------------------

/** Stable canonical JSON: sorted keys, -0 normalized, undefined dropped. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new QuantError("CANONICALIZE", "non-finite numbers cannot be fingerprinted");
      return JSON.stringify(value === 0 ? 0 : value);
    }
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) return `[${value.map((v) => canonicalize(v)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(",")}}`;
}

/** SHA-256 fingerprint of the canonical form of any JSON-able value. */
export function sha256Fingerprint(value: unknown): string {
  return createHash("sha256").update(canonicalize(value)).digest("hex");
}

export interface SignalProvenance {
  strategyId: string;
  strategyVersion: string;
  /** Timestamp of the newest data the decision used. */
  dataTimestamp: string;
  /** SHA-256 of the exact decision inputs (bars, params, universe, …). */
  decisionInputsHash: string;
  /** SHA-256 of the resolved parameters used. */
  paramsHash: string;
  seed: number;
}

export type ProvenancedSignal = Signal & { provenance: SignalProvenance };

/**
 * Attach provenance to a signal. The signal's own strategy id/version and
 * data timestamp must agree with the spec/provenance — a mismatch is a
 * provenance failure, not something to paper over.
 */
export function attachProvenance(
  signal: Signal,
  spec: StrategySpec,
  decisionInputs: unknown,
  params: Record<string, number>,
  seed: number,
): ProvenancedSignal {
  const resolved = validateParamsAgainstSpec(spec, params);
  if (signal.strategyId !== spec.id || signal.strategyVersion !== spec.version) {
    throw new QuantError(
      "SIGNAL_PROVENANCE",
      `signal ${signal.strategyId}@${signal.strategyVersion} does not match spec ${spec.id}@${spec.version}`,
    );
  }
  const provenance: SignalProvenance = {
    strategyId: spec.id,
    strategyVersion: spec.version,
    dataTimestamp: signal.dataTimestamp,
    decisionInputsHash: sha256Fingerprint(decisionInputs),
    paramsHash: sha256Fingerprint(resolved),
    seed,
  };
  const out: ProvenancedSignal = { ...signal, provenance };
  assertSignalProvenance(out, spec, decisionInputs);
  return out;
}

/**
 * Verify a signal carries complete, consistent provenance. Rejects missing
 * provenance, spec mismatch, unparseable/future data timestamps
 * (generatedAt before the data it claims to use = lookahead), and — when
 * the decision inputs are supplied — any hash mismatch.
 */
export function assertSignalProvenance(
  signal: Signal & { provenance?: SignalProvenance },
  spec?: StrategySpec,
  decisionInputs?: unknown,
): asserts signal is ProvenancedSignal {
  const p = signal.provenance;
  if (!p) throw new QuantError("SIGNAL_PROVENANCE", `signal for ${signal.symbol} has no provenance`);
  if (!p.strategyId?.trim() || !p.strategyVersion?.trim()) {
    throw new QuantError("SIGNAL_PROVENANCE", "provenance strategy id/version required");
  }
  if (p.strategyId !== signal.strategyId || p.strategyVersion !== signal.strategyVersion) {
    throw new QuantError("SIGNAL_PROVENANCE", "provenance does not match signal strategy id/version");
  }
  if (!/^[0-9a-f]{64}$/.test(p.decisionInputsHash ?? "") || !/^[0-9a-f]{64}$/.test(p.paramsHash ?? "")) {
    throw new QuantError("SIGNAL_PROVENANCE", "provenance input/params hashes must be SHA-256 hex");
  }
  if (!Number.isInteger(p.seed)) throw new QuantError("SIGNAL_PROVENANCE", "provenance seed must be an integer");
  const dataTs = Date.parse(p.dataTimestamp);
  const genTs = Date.parse(signal.generatedAt);
  if (Number.isNaN(dataTs) || Number.isNaN(genTs)) {
    throw new QuantError("SIGNAL_PROVENANCE", "provenance/signal timestamps must be ISO timestamps");
  }
  if (p.dataTimestamp !== signal.dataTimestamp) {
    throw new QuantError("SIGNAL_PROVENANCE", "provenance dataTimestamp does not match signal dataTimestamp");
  }
  if (genTs < dataTs) {
    throw new QuantError("SIGNAL_PROVENANCE", "signal generated before its data timestamp (lookahead)");
  }
  if (spec && (p.strategyId !== spec.id || p.strategyVersion !== spec.version)) {
    throw new QuantError("SIGNAL_PROVENANCE", `provenance ${p.strategyId}@${p.strategyVersion} != spec ${spec.id}@${spec.version}`);
  }
  if (decisionInputs !== undefined && sha256Fingerprint(decisionInputs) !== p.decisionInputsHash) {
    throw new QuantError("SIGNAL_PROVENANCE", "decision inputs hash mismatch — inputs differ from those recorded");
  }
}

// --- Deterministic replay ----------------------------------------------------

export interface ReplayContext {
  params: Record<string, number>;
  seed: number;
  /** Seeded PRNG: the only sanctioned randomness inside an evaluator. */
  rng: () => number;
}

export interface ReplayResult {
  /** Signals in canonical order (symbol, then dataTimestamp). */
  signals: ProvenancedSignal[];
  /** Fingerprint of spec id/version + params + inputs + seed + ordered signals. */
  fingerprint: string;
  decisionInputsHash: string;
  seed: number;
  params: Record<string, number>;
}

function canonicalSignalOrder(signals: ProvenancedSignal[]): ProvenancedSignal[] {
  return [...signals].sort((a, b) =>
    a.symbol === b.symbol
      ? (a.dataTimestamp < b.dataTimestamp ? -1 : a.dataTimestamp > b.dataTimestamp ? 1 : 0)
      : (a.symbol < b.symbol ? -1 : 1),
  );
}

/**
 * Deterministic replay helper. Runs the evaluator twice with the same
 * spec/params/inputs/seed and requires byte-identical canonical output;
 * a non-deterministic evaluator (Date.now, Math.random, iteration over
 * unordered state, …) is rejected instead of being recorded as if it were
 * reproducible. Same inputs + seed => identical fingerprint and ordering.
 */
export function deterministicReplay(
  spec: StrategySpec,
  decisionInputs: unknown,
  seed: number,
  params: Record<string, number>,
  evaluator: (ctx: ReplayContext) => Signal[],
): ReplayResult {
  assertValidStrategySpec(spec);
  if (!Number.isInteger(seed)) throw new QuantError("REPLAY_INPUT", "seed must be an integer");
  const resolved = validateParamsAgainstSpec(spec, params);

  const runOnce = (): ProvenancedSignal[] => {
    const raw = evaluator({ params: { ...resolved }, seed, rng: seededRng(seed) });
    return canonicalSignalOrder(
      raw.map((s) => attachProvenance(s, spec, decisionInputs, resolved, seed)),
    );
  };

  const first = runOnce();
  const second = runOnce();
  if (canonicalize(first) !== canonicalize(second)) {
    throw new QuantError(
      "REPLAY_NON_DETERMINISTIC",
      `${spec.id} produced different signals for identical inputs+seed; refusing to record as reproducible`,
    );
  }

  const decisionInputsHash = sha256Fingerprint(decisionInputs);
  return {
    signals: first,
    fingerprint: sha256Fingerprint({
      strategyId: spec.id, strategyVersion: spec.version,
      params: resolved, decisionInputsHash, seed, signals: first,
    }),
    decisionInputsHash,
    seed,
    params: resolved,
  };
}
