import { RESEARCH_ONLY_LABEL, type ResearchLabel } from "./research.js";
import {
  assertValidStrategySpec,
  canonicalize,
  sha256Fingerprint,
  validateParamsAgainstSpec,
  type ExecutionAssumptions,
  type StrategySpec,
} from "./strategy-spec.js";
import { QuantError, mean, stdev, type Actor } from "./types.js";

/**
 * TRINITY QUANT §8 — Strategy Lab + immutable experiment registry.
 *
 * Strategy Lab: experiment creation against a validated StrategySpec,
 * benchmark comparison records, parameter-sensitivity grids over a supplied
 * evaluator, feature-research records, and an approval workflow
 * (draft → in_review → approved/rejected). Approval requires an owner
 * approver who is not the experiment's creator — an AI actor can create and
 * submit experiments but can never approve (its own or anyone's).
 *
 * Immutable registry: append-oriented, hash-chained records capturing
 * dataset version, code commit, strategy version, parameters, seed, runtime
 * environment, model version, execution assumptions and results. Certified
 * records cannot be mutated or deleted (attempts throw); the hash chain
 * makes tampering detectable via verifyChain()/snapshot verification.
 * This complements experiments.ts (champion/challenger) rather than
 * duplicating it: the lab governs creation/approval, the registry here
 * governs tamper-evident provenance, experiments.ts governs promotion.
 *
 * Paper/research only. Nothing here creates orders or claims profitability;
 * benchmark/sensitivity outputs describe supplied results, with sample-size
 * warnings, and a good backtest number is never presented as expected return.
 */

// --- Shared provenance input ---------------------------------------------------

export interface ExperimentProvenance {
  datasetVersion: string;
  datasetFingerprint: string;
  codeCommit: string;
  strategyId: string;
  strategyVersion: string;
  parameters: Record<string, number>;
  seed: number;
  runtimeEnvironment: string;
  modelVersion: string;
  executionAssumptions: ExecutionAssumptions;
}

function assertProvenance(p: ExperimentProvenance): void {
  for (const [field, v] of Object.entries({
    datasetVersion: p.datasetVersion,
    datasetFingerprint: p.datasetFingerprint,
    codeCommit: p.codeCommit,
    strategyId: p.strategyId,
    strategyVersion: p.strategyVersion,
    runtimeEnvironment: p.runtimeEnvironment,
    modelVersion: p.modelVersion,
  })) {
    if (!v?.trim()) throw new QuantError("EXPERIMENT_INPUT", `${field} is required`);
  }
  if (!Number.isInteger(p.seed)) throw new QuantError("EXPERIMENT_INPUT", "seed must be an integer");
  for (const [k, v] of Object.entries(p.parameters)) {
    if (!Number.isFinite(v)) throw new QuantError("EXPERIMENT_INPUT", `parameter ${k} must be finite`);
  }
  const ex = p.executionAssumptions;
  if (!(ex.slippageBps >= 0) || !(ex.commissionBps >= 0) || !Number.isInteger(ex.latencyBars) || ex.latencyBars < 1) {
    throw new QuantError("EXPERIMENT_INPUT", "execution assumptions need slippage/commission >= 0 and latencyBars >= 1");
  }
}

function assertFiniteResults(results: Record<string, number>): void {
  for (const [k, v] of Object.entries(results)) {
    if (!Number.isFinite(v)) throw new QuantError("EXPERIMENT_INPUT", `result ${k} must be finite`);
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

// --- Immutable experiment registry ----------------------------------------------

export interface RegistryRecordInput extends ExperimentProvenance {
  results: Record<string, number>;
  createdAt: string;
  createdBy: Actor;
  /** Lab experiment this record certifies, when published from the lab. */
  labExperimentId?: string;
}

export interface RegistryRecord extends RegistryRecordInput {
  id: string;
  sequence: number;
  certified: boolean;
  certifiedBy?: string;
  certifiedAt?: string;
  prevHash: string;
  recordHash: string;
}

export interface RegistrySnapshot {
  version: 1;
  records: RegistryRecord[];
}

const GENESIS_HASH = "0".repeat(64);

function recordHashOf(record: Omit<RegistryRecord, "recordHash">): string {
  return sha256Fingerprint(record);
}

export class ImmutableExperimentRegistry {
  private records: RegistryRecord[] = [];
  private sequence = 0;

  public register(input: RegistryRecordInput): RegistryRecord {
    assertProvenance(input);
    assertFiniteResults(input.results);
    if (Number.isNaN(Date.parse(input.createdAt)) || !input.createdBy.id.trim()) {
      throw new QuantError("EXPERIMENT_INPUT", "createdAt (ISO) and createdBy.id are required");
    }
    this.sequence += 1;
    const prevHash = this.records[this.records.length - 1]?.recordHash ?? GENESIS_HASH;
    const base: Omit<RegistryRecord, "recordHash"> = {
      ...clone(input),
      id: `reg_${this.sequence}`,
      sequence: this.sequence,
      certified: false,
      prevHash,
    };
    const record: RegistryRecord = { ...base, recordHash: recordHashOf(base) };
    this.records.push(record);
    return deepFreeze(clone(record));
  }

  /** Certification is owner-only; certified records become immutable. */
  public certify(id: string, actor: Actor, certifiedAt: string): RegistryRecord {
    if (actor.kind !== "owner") {
      throw new QuantError("CERTIFY_FORBIDDEN", `${actor.kind} actors cannot certify experiment records; owner required`);
    }
    const idx = this.indexOf(id);
    const record = this.records[idx]!;
    if (record.certified) throw new QuantError("EXPERIMENT_IMMUTABLE", `${id} is already certified`);
    if (idx !== this.records.length - 1) {
      // Certifying mid-chain would rewrite hashes of later records.
      throw new QuantError(
        "EXPERIMENT_IMMUTABLE",
        `${id} is not the chain head; certify at registration time or append a certification record`,
      );
    }
    const { recordHash: _old, ...rest } = record;
    const base: Omit<RegistryRecord, "recordHash"> = {
      ...rest, certified: true, certifiedBy: actor.id, certifiedAt,
    };
    const certified: RegistryRecord = { ...base, recordHash: recordHashOf(base) };
    this.records[idx] = certified;
    return deepFreeze(clone(certified));
  }

  /**
   * Update an uncertified record. Certified records throw. Updating
   * re-chains this and later records, so it is also refused when any later
   * record is certified (its hash must never change).
   */
  public update(id: string, patch: Partial<Pick<RegistryRecordInput, "results" | "parameters">>): RegistryRecord {
    const idx = this.indexOf(id);
    const record = this.records[idx]!;
    if (record.certified) throw new QuantError("EXPERIMENT_IMMUTABLE", `${id} is certified and immutable`);
    if (this.records.slice(idx + 1).some((r) => r.certified)) {
      throw new QuantError("EXPERIMENT_IMMUTABLE", `${id} precedes a certified record; the chain cannot be rewritten`);
    }
    if (patch.results) assertFiniteResults(patch.results);
    const merged: RegistryRecord = {
      ...record,
      ...(patch.results ? { results: clone(patch.results) } : {}),
      ...(patch.parameters ? { parameters: clone(patch.parameters) } : {}),
    };
    this.records[idx] = merged;
    this.rechainFrom(idx);
    return deepFreeze(clone(this.records[idx]!));
  }

  /** Delete an uncertified record (re-chaining the rest). Certified throws. */
  public delete(id: string): void {
    const idx = this.indexOf(id);
    if (this.records[idx]!.certified) {
      throw new QuantError("EXPERIMENT_IMMUTABLE", `${id} is certified and cannot be deleted`);
    }
    if (this.records.slice(idx + 1).some((r) => r.certified)) {
      throw new QuantError("EXPERIMENT_IMMUTABLE", `${id} precedes a certified record; the chain cannot be rewritten`);
    }
    this.records.splice(idx, 1);
    this.rechainFrom(idx);
  }

  public get(id: string): RegistryRecord {
    return deepFreeze(clone(this.records[this.indexOf(id)]!));
  }

  public list(): RegistryRecord[] {
    return this.records.map((r) => deepFreeze(clone(r)));
  }

  /** Recompute every hash and link. Any tampering breaks the chain here. */
  public verifyChain(): { valid: boolean; checked: number; brokenAtId?: string; reason?: string } {
    return ImmutableExperimentRegistry.verifyRecords(this.records);
  }

  public snapshot(): RegistrySnapshot {
    return { version: 1, records: clone(this.records) };
  }

  /** Restore into this (empty) registry after verifying the snapshot chain. */
  public restore(snapshot: RegistrySnapshot): void {
    if (this.records.length > 0) {
      throw new QuantError("REGISTRY_NOT_EMPTY", "restore requires an empty registry");
    }
    const check = ImmutableExperimentRegistry.verifySnapshot(snapshot);
    if (!check.valid) {
      throw new QuantError("REGISTRY_TAMPERED", `snapshot failed hash-chain verification at ${check.brokenAtId}: ${check.reason}`);
    }
    this.records = clone(snapshot.records);
    this.sequence = this.records.reduce((a, r) => Math.max(a, r.sequence), 0);
  }

  public static fromSnapshot(snapshot: RegistrySnapshot): ImmutableExperimentRegistry {
    const registry = new ImmutableExperimentRegistry();
    registry.restore(snapshot);
    return registry;
  }

  public static verifySnapshot(
    snapshot: RegistrySnapshot,
  ): { valid: boolean; checked: number; brokenAtId?: string; reason?: string } {
    if (snapshot.version !== 1 || !Array.isArray(snapshot.records)) {
      return { valid: false, checked: 0, reason: "unsupported snapshot shape" };
    }
    return ImmutableExperimentRegistry.verifyRecords(snapshot.records);
  }

  private static verifyRecords(
    records: readonly RegistryRecord[],
  ): { valid: boolean; checked: number; brokenAtId?: string; reason?: string } {
    let prevHash = GENESIS_HASH;
    for (const record of records) {
      if (record.prevHash !== prevHash) {
        return { valid: false, checked: records.length, brokenAtId: record.id, reason: "prevHash link broken" };
      }
      const { recordHash, ...rest } = record;
      if (recordHashOf(rest) !== recordHash) {
        return { valid: false, checked: records.length, brokenAtId: record.id, reason: "recordHash mismatch — record content was altered" };
      }
      prevHash = recordHash;
    }
    return { valid: true, checked: records.length };
  }

  private indexOf(id: string): number {
    const idx = this.records.findIndex((r) => r.id === id);
    if (idx < 0) throw new QuantError("EXPERIMENT_NOT_FOUND", id);
    return idx;
  }

  private rechainFrom(start: number): void {
    for (let i = start; i < this.records.length; i++) {
      const prevHash = i === 0 ? GENESIS_HASH : this.records[i - 1]!.recordHash;
      const { recordHash: _old, ...rest } = this.records[i]!;
      const base: Omit<RegistryRecord, "recordHash"> = { ...rest, prevHash };
      this.records[i] = { ...base, recordHash: recordHashOf(base) };
    }
  }
}

// --- Strategy Lab -----------------------------------------------------------------

export type LabExperimentStatus = "draft" | "in_review" | "approved" | "rejected";

export interface LabTransition {
  from: LabExperimentStatus;
  to: LabExperimentStatus;
  actor: Actor;
  at: string;
  note?: string;
}

export interface LabExperiment {
  id: string;
  spec: StrategySpec;
  provenance: ExperimentProvenance;
  hypothesis: string;
  status: LabExperimentStatus;
  createdBy: Actor;
  createdAt: string;
  history: LabTransition[];
  results?: Record<string, number>;
}

export interface BenchmarkComparison extends ResearchLabel {
  experimentId: string;
  benchmarkSymbol: string;
  observations: number;
  strategy: { totalReturn: number; sharpe: number; maxDrawdown: number };
  benchmark: { totalReturn: number; sharpe: number; maxDrawdown: number };
  excessReturn: number;
  sharpeDifference: number;
  drawdownDifference: number;
  /** excessReturn / trackingError when tracking error is supplied, else null. */
  informationRatio: number | null;
  warnings: string[];
}

export interface SensitivityPoint {
  params: Record<string, number>;
  metric: number;
}

export interface SensitivityResult extends ResearchLabel {
  strategyId: string;
  metricName: string;
  points: SensitivityPoint[];
  best: SensitivityPoint;
  worst: SensitivityPoint;
  /** Per-parameter marginal sensitivity: sd of per-value mean metrics. */
  perParameter: Array<{ parameter: string; marginalMeans: Array<{ value: number; meanMetric: number }>; sensitivity: number }>;
  /** True when the metric changes sign across the grid — fragile result. */
  signFlip: boolean;
  warnings: string[];
}

export interface FeatureResearchRecord extends ResearchLabel {
  id: string;
  featureName: string;
  hypothesis: string;
  datasetVersion: string;
  metrics: Record<string, number>;
  /** Leakage checks performed, stated explicitly (point-in-time, lookahead, …). */
  leakageChecks: string[];
  createdBy: Actor;
  createdAt: string;
  status: "research_only";
}

export class StrategyLab {
  private readonly experiments = new Map<string, LabExperiment>();
  private readonly benchmarkComparisons: BenchmarkComparison[] = [];
  private readonly featureResearch: FeatureResearchRecord[] = [];
  private sequence = 0;

  /**
   * Create a draft experiment. The spec must validate, parameters must be
   * within spec bounds, and provenance must match the spec's strategy
   * id/version — an experiment can never silently test something else.
   */
  public createExperiment(input: {
    spec: StrategySpec;
    provenance: ExperimentProvenance;
    hypothesis: string;
    createdAt: string;
    results?: Record<string, number>;
  }, actor: Actor): LabExperiment {
    assertValidStrategySpec(input.spec);
    assertProvenance(input.provenance);
    if (!input.hypothesis.trim()) throw new QuantError("EXPERIMENT_INPUT", "hypothesis is required");
    if (Number.isNaN(Date.parse(input.createdAt))) throw new QuantError("EXPERIMENT_INPUT", "createdAt must be ISO");
    if (input.provenance.strategyId !== input.spec.id || input.provenance.strategyVersion !== input.spec.version) {
      throw new QuantError(
        "EXPERIMENT_INPUT",
        `provenance strategy ${input.provenance.strategyId}@${input.provenance.strategyVersion} != spec ${input.spec.id}@${input.spec.version}`,
      );
    }
    const resolved = validateParamsAgainstSpec(input.spec, input.provenance.parameters);
    if (input.results) assertFiniteResults(input.results);
    this.sequence += 1;
    const experiment: LabExperiment = {
      id: `lab_${this.sequence}`,
      spec: clone(input.spec),
      provenance: { ...clone(input.provenance), parameters: resolved },
      hypothesis: input.hypothesis,
      status: "draft",
      createdBy: actor,
      createdAt: input.createdAt,
      history: [],
      ...(input.results ? { results: clone(input.results) } : {}),
    };
    this.experiments.set(experiment.id, experiment);
    return clone(experiment);
  }

  public getExperiment(id: string): LabExperiment {
    return clone(this.mustGet(id));
  }

  public listExperiments(status?: LabExperimentStatus): LabExperiment[] {
    return [...this.experiments.values()]
      .filter((e) => status === undefined || e.status === status)
      .map((e) => clone(e));
  }

  public submitForReview(id: string, actor: Actor, at: string): LabExperiment {
    const exp = this.mustGet(id);
    this.transition(exp, "draft", "in_review", actor, at);
    return clone(exp);
  }

  /**
   * Approve: owner approver required, and the approver must not be the
   * creator. AI actors can never approve — including their own experiments.
   */
  public approve(id: string, actor: Actor, at: string, note?: string): LabExperiment {
    const exp = this.mustGet(id);
    this.assertApprover(exp, actor);
    this.transition(exp, "in_review", "approved", actor, at, note);
    return clone(exp);
  }

  public reject(id: string, actor: Actor, at: string, note?: string): LabExperiment {
    const exp = this.mustGet(id);
    this.assertApprover(exp, actor);
    this.transition(exp, "in_review", "rejected", actor, at, note);
    return clone(exp);
  }

  /** Record a benchmark comparison for an experiment (descriptive, not a promise). */
  public recordBenchmarkComparison(input: {
    experimentId: string;
    observations: number;
    strategy: { totalReturn: number; sharpe: number; maxDrawdown: number };
    benchmark: { totalReturn: number; sharpe: number; maxDrawdown: number };
    trackingError?: number;
  }): BenchmarkComparison {
    const exp = this.mustGet(input.experimentId);
    if (!Number.isInteger(input.observations) || input.observations < 1) {
      throw new QuantError("EXPERIMENT_INPUT", "observations must be an integer >= 1");
    }
    for (const [label, m] of [["strategy", input.strategy], ["benchmark", input.benchmark]] as const) {
      for (const [k, v] of Object.entries(m)) {
        if (!Number.isFinite(v)) throw new QuantError("EXPERIMENT_INPUT", `${label}.${k} must be finite`);
      }
      if (m.maxDrawdown > 0) {
        throw new QuantError("EXPERIMENT_INPUT", `${label}.maxDrawdown must be <= 0 (signed drawdown convention)`);
      }
    }
    const warnings: string[] = [
      "descriptive comparison of supplied results; past/backtest performance does not imply future returns",
    ];
    if (input.observations < 60) warnings.push(`only ${input.observations} observations — comparison is statistically weak`);
    if (input.trackingError === undefined) warnings.push("tracking error not supplied — information ratio withheld");
    const comparison: BenchmarkComparison = {
      ...RESEARCH_ONLY_LABEL,
      experimentId: exp.id,
      benchmarkSymbol: exp.spec.benchmark.symbol,
      observations: input.observations,
      strategy: { ...input.strategy },
      benchmark: { ...input.benchmark },
      excessReturn: input.strategy.totalReturn - input.benchmark.totalReturn,
      sharpeDifference: input.strategy.sharpe - input.benchmark.sharpe,
      drawdownDifference: input.strategy.maxDrawdown - input.benchmark.maxDrawdown,
      informationRatio: input.trackingError !== undefined && input.trackingError > 0
        ? (input.strategy.totalReturn - input.benchmark.totalReturn) / input.trackingError
        : null,
      warnings,
    };
    this.benchmarkComparisons.push(comparison);
    return clone(comparison);
  }

  public listBenchmarkComparisons(experimentId?: string): BenchmarkComparison[] {
    return this.benchmarkComparisons
      .filter((c) => experimentId === undefined || c.experimentId === experimentId)
      .map((c) => clone(c));
  }

  /**
   * Parameter sensitivity: cartesian grid over the supplied evaluator.
   * Every grid point is bounds-validated before evaluation (one
   * out-of-bounds value rejects the whole sweep), ordering is deterministic
   * (parameters sorted by name, values ascending), and the grid is capped
   * so a sweep can never run unbounded.
   */
  public parameterSensitivity(input: {
    spec: StrategySpec;
    baseParams?: Record<string, number>;
    grid: Record<string, number[]>;
    metricName: string;
    evaluator: (params: Record<string, number>) => number;
    maxCombinations?: number;
  }): SensitivityResult {
    assertValidStrategySpec(input.spec);
    const maxCombinations = input.maxCombinations ?? 512;
    const names = Object.keys(input.grid).sort();
    if (names.length === 0) throw new QuantError("EXPERIMENT_INPUT", "grid must vary at least one parameter");
    let combinations = 1;
    for (const name of names) {
      const values = input.grid[name]!;
      if (values.length === 0) throw new QuantError("EXPERIMENT_INPUT", `grid.${name} must be non-empty`);
      combinations *= values.length;
    }
    if (combinations > maxCombinations) {
      throw new QuantError("GRID_TOO_LARGE", `${combinations} combinations exceeds cap ${maxCombinations}`);
    }
    const base = validateParamsAgainstSpec(input.spec, input.baseParams ?? {});

    // Validate every grid value against bounds before running anything.
    for (const name of names) {
      for (const value of input.grid[name]!) {
        validateParamsAgainstSpec(input.spec, { ...base, [name]: value });
      }
    }

    const points: SensitivityPoint[] = [];
    const walk = (idx: number, acc: Record<string, number>): void => {
      if (idx === names.length) {
        const params = validateParamsAgainstSpec(input.spec, { ...base, ...acc });
        const metric = input.evaluator({ ...params });
        if (!Number.isFinite(metric)) {
          throw new QuantError("EVALUATOR_OUTPUT", `evaluator returned non-finite metric for ${canonicalize(params)}`);
        }
        points.push({ params, metric });
        return;
      }
      const name = names[idx]!;
      for (const value of [...input.grid[name]!].sort((a, b) => a - b)) {
        walk(idx + 1, { ...acc, [name]: value });
      }
    };
    walk(0, {});

    const sorted = [...points].sort((a, b) => a.metric - b.metric);
    const perParameter = names.map((name) => {
      const values = [...new Set(points.map((p) => p.params[name]!))].sort((a, b) => a - b);
      const marginalMeans = values.map((value) => ({
        value,
        meanMetric: mean(points.filter((p) => p.params[name] === value).map((p) => p.metric)),
      }));
      return {
        parameter: name,
        marginalMeans,
        sensitivity: stdev(marginalMeans.map((m) => m.meanMetric), false),
      };
    });
    const signFlip = sorted[0]!.metric < 0 && sorted[sorted.length - 1]!.metric > 0;
    const warnings = [
      "sensitivity describes the supplied evaluator on supplied data; the best grid point is in-sample-selected and must not be treated as expected performance",
    ];
    if (signFlip) warnings.push("metric changes sign across the grid — result is parameter-fragile");

    return {
      ...RESEARCH_ONLY_LABEL,
      strategyId: input.spec.id,
      metricName: input.metricName,
      points,
      best: sorted[sorted.length - 1]!,
      worst: sorted[0]!,
      perParameter,
      signFlip,
      warnings,
    };
  }

  /** Record feature research. Always research_only; never feeds orders directly. */
  public recordFeatureResearch(input: {
    featureName: string;
    hypothesis: string;
    datasetVersion: string;
    metrics: Record<string, number>;
    leakageChecks: string[];
    createdAt: string;
  }, actor: Actor): FeatureResearchRecord {
    if (!input.featureName.trim() || !input.hypothesis.trim() || !input.datasetVersion.trim()) {
      throw new QuantError("EXPERIMENT_INPUT", "featureName, hypothesis and datasetVersion are required");
    }
    if (input.leakageChecks.length === 0 || input.leakageChecks.some((c) => !c.trim())) {
      throw new QuantError("EXPERIMENT_INPUT", "leakageChecks must state at least one explicit check");
    }
    assertFiniteResults(input.metrics);
    this.sequence += 1;
    const record: FeatureResearchRecord = {
      ...RESEARCH_ONLY_LABEL,
      id: `feat_${this.sequence}`,
      featureName: input.featureName,
      hypothesis: input.hypothesis,
      datasetVersion: input.datasetVersion,
      metrics: clone(input.metrics),
      leakageChecks: [...input.leakageChecks],
      createdBy: actor,
      createdAt: input.createdAt,
      status: "research_only",
    };
    this.featureResearch.push(record);
    return clone(record);
  }

  public listFeatureResearch(): FeatureResearchRecord[] {
    return this.featureResearch.map((r) => clone(r));
  }

  /**
   * Publish an approved experiment into the immutable registry and certify
   * it (owner only). Unapproved experiments cannot be certified — approval
   * workflow first, tamper-evident record second.
   */
  public publishToRegistry(
    experimentId: string,
    registry: ImmutableExperimentRegistry,
    actor: Actor,
    at: string,
  ): RegistryRecord {
    const exp = this.mustGet(experimentId);
    if (exp.status !== "approved") {
      throw new QuantError("EXPERIMENT_NOT_APPROVED", `${experimentId} is ${exp.status}; only approved experiments can be certified`);
    }
    if (!exp.results) throw new QuantError("EXPERIMENT_INPUT", `${experimentId} has no results to certify`);
    const record = registry.register({
      ...clone(exp.provenance),
      results: clone(exp.results),
      createdAt: exp.createdAt,
      createdBy: exp.createdBy,
      labExperimentId: exp.id,
    });
    return registry.certify(record.id, actor, at);
  }

  private mustGet(id: string): LabExperiment {
    const exp = this.experiments.get(id);
    if (!exp) throw new QuantError("EXPERIMENT_NOT_FOUND", id);
    return exp;
  }

  private assertApprover(exp: LabExperiment, actor: Actor): void {
    if (actor.kind !== "owner") {
      throw new QuantError(
        "APPROVAL_FORBIDDEN",
        `${actor.kind} actors cannot approve/reject experiments; an owner approver is required`,
      );
    }
    if (actor.id === exp.createdBy.id) {
      throw new QuantError("APPROVAL_FORBIDDEN", "creator cannot approve their own experiment");
    }
  }

  private transition(
    exp: LabExperiment,
    from: LabExperimentStatus,
    to: LabExperimentStatus,
    actor: Actor,
    at: string,
    note?: string,
  ): void {
    if (exp.status !== from) {
      throw new QuantError("EXPERIMENT_STATE", `${exp.id} is ${exp.status}; ${from} -> ${to} not allowed`);
    }
    if (Number.isNaN(Date.parse(at))) throw new QuantError("EXPERIMENT_INPUT", "transition timestamp must be ISO");
    exp.status = to;
    exp.history.push({ from, to, actor, at, ...(note ? { note } : {}) });
  }
}
