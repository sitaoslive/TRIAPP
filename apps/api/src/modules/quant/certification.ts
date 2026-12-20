import { sharpeRatio } from "./analytics.js";
import { monteCarloStress, walkForwardSplits } from "./backtest.js";
import { benchmarkRelative, type ResultTag } from "./performance.js";
import { QuantError, clamp, mean, returnsOf, seededRng, stdev } from "./types.js";

/**
 * TRINITY QUANT §9–10 — backtest realism + certification gates.
 *
 * A gate engine over SUPPLIED backtest results/evidence. It extends the
 * existing event-driven backtester (backtest.ts: anti-lookahead execution,
 * walkForwardSplits, monteCarloStress, costSensitivity reruns) and analytics
 * rather than duplicating them: planners produce leakage-safe splits,
 * evaluators judge supplied evidence, and `certifyStrategy` requires EVERY
 * mandatory gate to pass. Missing evidence fails its gate — it is never
 * skipped — so a high historical return alone can never qualify a strategy.
 *
 * A passing verdict is "certified_for_owner_review" only. It NEVER authorizes
 * live trading by itself (`authorizesLive: false` is a literal type); owner
 * authorization, a certification record, risk config and a live account
 * remain separate requirements (see modes.ts). Nothing here promises or
 * fabricates returns; simulated evidence stays simulated.
 */

// ---------------------------------------------------------------------------
// Chronological split planning + holdout discipline
// ---------------------------------------------------------------------------

export interface IndexRange {
  /** Inclusive start index. */
  start: number;
  /** Exclusive end index. */
  end: number;
}

export interface ChronologicalSplit {
  train: IndexRange;
  validation: IndexRange;
  holdout: IndexRange;
  totalBars: number;
}

/**
 * Chronological train/validation/holdout split. Ranges are contiguous and
 * strictly ordered in time (never shuffled — shuffling time series leaks the
 * future into training). Holdout is always the final, untouched segment.
 */
export function planChronologicalSplit(
  totalBars: number,
  fractions: { train?: number; validation?: number; holdout?: number } = {},
): ChronologicalSplit {
  const trainF = fractions.train ?? 0.6;
  const validationF = fractions.validation ?? 0.2;
  const holdoutF = fractions.holdout ?? 0.2;
  if (!Number.isInteger(totalBars) || totalBars < 3) {
    throw new QuantError("CERT_SPLIT", "totalBars must be an integer >= 3");
  }
  for (const [name, f] of [["train", trainF], ["validation", validationF], ["holdout", holdoutF]] as const) {
    if (!(f > 0 && f < 1)) throw new QuantError("CERT_SPLIT", `${name} fraction must be in (0, 1)`);
  }
  if (Math.abs(trainF + validationF + holdoutF - 1) > 1e-9) {
    throw new QuantError("CERT_SPLIT", "train+validation+holdout fractions must sum to 1");
  }
  const trainEnd = Math.floor(totalBars * trainF);
  const validationEnd = trainEnd + Math.floor(totalBars * validationF);
  if (trainEnd < 1 || validationEnd <= trainEnd || validationEnd >= totalBars) {
    throw new QuantError("CERT_SPLIT", "totalBars too small for the requested fractions (a segment would be empty)");
  }
  return {
    train: { start: 0, end: trainEnd },
    validation: { start: trainEnd, end: validationEnd },
    holdout: { start: validationEnd, end: totalBars },
    totalBars,
  };
}

export type HoldoutAccessPurpose = "tuning" | "model_selection" | "evaluation" | "final_certification";

export interface HoldoutAccessEntry {
  actorId: string;
  purpose: HoldoutAccessPurpose;
  at: string;
  allowed: boolean;
  flagged: boolean;
  note: string;
}

/**
 * Holdout access log enforcing untouched-holdout discipline:
 *  - tuning / model-selection access is BLOCKED and permanently contaminates
 *    the holdout (flagged in the log; certification gate then fails);
 *  - evaluation is allowed at most once for final certification; repeated
 *    peeking is flagged and also contaminates.
 * The log is evidence, not a suggestion: certifyStrategy reads it.
 */
export class HoldoutAccessLog {
  private readonly entries: HoldoutAccessEntry[] = [];
  private finalEvaluations = 0;
  public readonly splitId: string;

  public constructor(splitId: string) {
    if (!splitId) throw new QuantError("CERT_HOLDOUT", "splitId required");
    this.splitId = splitId;
  }

  public recordAccess(input: { actorId: string; purpose: HoldoutAccessPurpose; at?: string }): HoldoutAccessEntry {
    const at = input.at ?? new Date().toISOString();
    let entry: HoldoutAccessEntry;
    if (input.purpose === "tuning" || input.purpose === "model_selection") {
      entry = {
        actorId: input.actorId,
        purpose: input.purpose,
        at,
        allowed: false,
        flagged: true,
        note: "BLOCKED: holdout must never be used for tuning/model selection; holdout is now contaminated",
      };
    } else if (this.finalEvaluations >= 1) {
      entry = {
        actorId: input.actorId,
        purpose: input.purpose,
        at,
        allowed: false,
        flagged: true,
        note: "BLOCKED: holdout already evaluated once; repeated peeking contaminates it",
      };
    } else {
      this.finalEvaluations += 1;
      entry = {
        actorId: input.actorId,
        purpose: input.purpose,
        at,
        allowed: true,
        flagged: false,
        note: "single final holdout evaluation",
      };
    }
    this.entries.push(entry);
    return entry;
  }

  public get contaminated(): boolean {
    return this.entries.some((e) => e.flagged);
  }

  public get evaluationCount(): number {
    return this.finalEvaluations;
  }

  public list(): HoldoutAccessEntry[] {
    return [...this.entries];
  }
}

// ---------------------------------------------------------------------------
// Walk-forward windows + purged cross-validation
// ---------------------------------------------------------------------------

export interface WalkForwardWindow {
  train: IndexRange;
  test: IndexRange;
}

/**
 * Rolling or anchored (expanding-train) walk-forward windows. Test always
 * starts at or after train end — never overlapping, never before.
 * For simple contiguous folds, backtest.ts walkForwardSplits remains the
 * existing helper and is re-used by `walkForwardFoldWindows` below.
 */
export function planWalkForwardWindows(
  totalBars: number,
  options: { trainSize: number; testSize: number; step?: number; anchored?: boolean },
): WalkForwardWindow[] {
  const { trainSize, testSize } = options;
  const step = options.step ?? testSize;
  if (trainSize < 1 || testSize < 1 || step < 1 || totalBars < trainSize + testSize) {
    throw new QuantError("CERT_WF", "need totalBars >= trainSize + testSize, all sizes >= 1");
  }
  const windows: WalkForwardWindow[] = [];
  for (let testStart = trainSize; testStart + testSize <= totalBars; testStart += step) {
    windows.push({
      train: { start: options.anchored ? 0 : testStart - trainSize, end: testStart },
      test: { start: testStart, end: testStart + testSize },
    });
  }
  if (windows.length === 0) throw new QuantError("CERT_WF", "no complete walk-forward window fits");
  return windows;
}

/** Adapter over the existing backtest.ts walkForwardSplits (contiguous folds). */
export function walkForwardFoldWindows(totalBars: number, folds: number, trainFraction = 0.7): WalkForwardWindow[] {
  return walkForwardSplits(totalBars, folds, trainFraction).map((f) => ({
    train: { start: f.trainStart, end: f.trainEnd },
    test: { start: f.testStart, end: f.testEnd },
  }));
}

export interface PurgedFold {
  fold: number;
  test: IndexRange;
  /** Train segments after purging/embargo; guaranteed disjoint from the
   *  exclusion zone [test.start - purge - labelHorizon, test.end + embargo). */
  trainSegments: IndexRange[];
  exclusion: IndexRange;
  purgeBars: number;
  embargoBars: number;
  labelHorizonBars: number;
}

/**
 * Purged cross-validation folds (López de Prado style): contiguous test
 * folds; training indices within `purgeBars + labelHorizonBars` before the
 * test fold (labels overlapping the test period) and `embargoBars` after it
 * (serial-correlation leakage) are removed. No train index can overlap or
 * touch the exclusion zone.
 */
export function purgedCrossValidationFolds(
  totalBars: number,
  options: { folds: number; purgeBars?: number; embargoBars?: number; labelHorizonBars?: number },
): PurgedFold[] {
  const folds = options.folds;
  const purgeBars = options.purgeBars ?? 0;
  const embargoBars = options.embargoBars ?? 0;
  const labelHorizonBars = options.labelHorizonBars ?? 0;
  if (!Number.isInteger(folds) || folds < 2 || totalBars < folds) {
    throw new QuantError("CERT_CV", "need folds >= 2 and totalBars >= folds");
  }
  if (purgeBars < 0 || embargoBars < 0 || labelHorizonBars < 0) {
    throw new QuantError("CERT_CV", "purge/embargo/labelHorizon must be >= 0");
  }
  const foldSize = Math.floor(totalBars / folds);
  const out: PurgedFold[] = [];
  for (let f = 0; f < folds; f++) {
    const testStart = f * foldSize;
    const testEnd = f === folds - 1 ? totalBars : testStart + foldSize;
    const exclusion: IndexRange = {
      start: Math.max(0, testStart - purgeBars - labelHorizonBars),
      end: Math.min(totalBars, testEnd + embargoBars),
    };
    const trainSegments: IndexRange[] = [];
    if (exclusion.start > 0) trainSegments.push({ start: 0, end: exclusion.start });
    if (exclusion.end < totalBars) trainSegments.push({ start: exclusion.end, end: totalBars });
    if (trainSegments.length === 0) {
      throw new QuantError("CERT_CV", `fold ${f}: purge/embargo leaves no training data`);
    }
    out.push({
      fold: f,
      test: { start: testStart, end: testEnd },
      trainSegments,
      exclusion,
      purgeBars,
      embargoBars,
      labelHorizonBars,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Statistical helpers: normal CDF / inverse, multiple testing, deflated Sharpe
// ---------------------------------------------------------------------------

/** Standard normal CDF (Abramowitz–Stegun erf approximation, |err| < 1e-7). */
export function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * y);
}

/** Inverse standard normal CDF (Acklam's rational approximation). */
export function inverseNormalCdf(p: number): number {
  if (!(p > 0 && p < 1)) throw new QuantError("CERT_STATS", "p must be in (0, 1)");
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285984469534e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239e0];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838e0, -2.549732539343734e0, 4.374664141464968e0, 2.938163982698783e0];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996e0, 3.754408661907416e0];
  const pLow = 0.02425;
  let q: number;
  let r: number;
  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p > 1 - pLow) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  q = p - 0.5;
  r = q * q;
  return (((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

function assertPValues(pValues: readonly number[]): void {
  if (pValues.length === 0) throw new QuantError("CERT_STATS", "at least one p-value required");
  for (const p of pValues) {
    if (!(p >= 0 && p <= 1)) throw new QuantError("CERT_STATS", "p-values must be in [0, 1]");
  }
}

export interface MultipleTestingResult {
  method: "bonferroni" | "benjamini-hochberg";
  alpha: number;
  tests: number;
  /** Adjusted p-values in the original input order. */
  adjustedPValues: number[];
  /** Rejection flags at alpha, original order. */
  significant: boolean[];
  significantCount: number;
}

/** Bonferroni: adjusted p = min(1, m * p). Controls family-wise error rate. */
export function bonferroni(pValues: readonly number[], alpha = 0.05): MultipleTestingResult {
  assertPValues(pValues);
  const m = pValues.length;
  const adjusted = pValues.map((p) => Math.min(1, m * p));
  const significant = adjusted.map((p) => p <= alpha);
  return { method: "bonferroni", alpha, tests: m, adjustedPValues: adjusted, significant, significantCount: significant.filter(Boolean).length };
}

/**
 * Benjamini–Hochberg: controls false discovery rate. Adjusted p for the
 * i-th smallest (1-based) is min over k>=i of (m/k * p_(k)), capped at 1.
 */
export function benjaminiHochberg(pValues: readonly number[], alpha = 0.05): MultipleTestingResult {
  assertPValues(pValues);
  const m = pValues.length;
  const order = pValues.map((p, i) => ({ p, i })).sort((x, y) => x.p - y.p);
  const adjustedSorted = new Array<number>(m);
  let runningMin = 1;
  for (let rank = m; rank >= 1; rank--) {
    const raw = (m / rank) * order[rank - 1]!.p;
    runningMin = Math.min(runningMin, raw);
    adjustedSorted[rank - 1] = Math.min(1, runningMin);
  }
  const adjusted = new Array<number>(m);
  order.forEach((entry, rankIdx) => {
    adjusted[entry.i] = adjustedSorted[rankIdx]!;
  });
  const significant = adjusted.map((p) => p <= alpha);
  return { method: "benjamini-hochberg", alpha, tests: m, adjustedPValues: adjusted, significant, significantCount: significant.filter(Boolean).length };
}

/**
 * Deflated Sharpe Ratio approximation (Bailey & López de Prado).
 * Inputs are PER-PERIOD Sharpe (not annualized). SR0 is the expected maximum
 * Sharpe across `trials` independent null strategies; DSR is the probability
 * the true Sharpe exceeds SR0 given skew/kurtosis of returns. Approximation:
 * trial Sharpes assumed independent with variance 1/observations (null,
 * normal returns) unless `trialSharpeVariance` is supplied; correlated
 * trials make this optimistic — documented, not hidden.
 */
export function deflatedSharpeApproximation(input: {
  observedSharpePerPeriod: number;
  trials: number;
  observations: number;
  skewness?: number;
  kurtosis?: number;
  trialSharpeVariance?: number;
}): { deflatedSharpeProbability: number; expectedMaxSharpeUnderNull: number; assumptions: string } {
  const { observedSharpePerPeriod: sr, trials, observations } = input;
  if (!Number.isFinite(sr) || trials < 1 || observations < 2) {
    throw new QuantError("CERT_STATS", "need finite Sharpe, trials >= 1, observations >= 2");
  }
  const skew = input.skewness ?? 0;
  const kurt = input.kurtosis ?? 3;
  const variance = input.trialSharpeVariance ?? 1 / observations;
  const eulerGamma = 0.5772156649;
  const sr0 =
    trials === 1
      ? 0
      : Math.sqrt(variance) *
        ((1 - eulerGamma) * inverseNormalCdf(1 - 1 / trials) +
          eulerGamma * inverseNormalCdf(1 - 1 / (trials * Math.E)));
  const denom = Math.sqrt(Math.max(1e-12, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  const dsr = normalCdf(((sr - sr0) * Math.sqrt(observations - 1)) / denom);
  return {
    deflatedSharpeProbability: clamp(dsr, 0, 1),
    expectedMaxSharpeUnderNull: sr0,
    assumptions:
      "Bailey–López de Prado DSR approximation; per-period Sharpe; independent trials; " +
      "trial Sharpe variance defaults to 1/observations (null, normal). Correlated trials => optimistic.",
  };
}

// ---------------------------------------------------------------------------
// Evidence evaluators
// ---------------------------------------------------------------------------

function totalReturnOf(returns: readonly number[]): number {
  return returns.reduce((acc, r) => acc * (1 + r), 1) - 1;
}

export interface OutOfSampleEvaluation {
  inSampleSharpe: number;
  outOfSampleSharpe: number;
  inSampleReturn: number;
  outOfSampleReturn: number;
  /** OOS Sharpe / IS Sharpe; null when IS Sharpe <= 0 (ratio meaningless). */
  sharpeRetention: number | null;
}

export function evaluateOutOfSample(input: {
  inSampleReturns: readonly number[];
  outOfSampleReturns: readonly number[];
  periodsPerYear?: number;
}): OutOfSampleEvaluation {
  if (input.inSampleReturns.length < 2 || input.outOfSampleReturns.length < 2) {
    throw new QuantError("CERT_OOS", "need >= 2 returns in each sample");
  }
  const ppy = input.periodsPerYear ?? 252;
  const isSharpe = sharpeRatio(input.inSampleReturns, ppy);
  const oosSharpe = sharpeRatio(input.outOfSampleReturns, ppy);
  return {
    inSampleSharpe: isSharpe,
    outOfSampleSharpe: oosSharpe,
    inSampleReturn: totalReturnOf(input.inSampleReturns),
    outOfSampleReturn: totalReturnOf(input.outOfSampleReturns),
    sharpeRetention: isSharpe > 0 ? oosSharpe / isSharpe : null,
  };
}

export interface ParameterStability {
  centerMetric: number;
  neighborhoodCount: number;
  meanMetric: number;
  stdevMetric: number;
  /** stdev/|mean|; null when mean is ~0. */
  coefficientOfVariation: number | null;
  minMetric: number;
  maxMetric: number;
  fractionPositive: number;
  /** Worst neighbor / center; null when center <= 0. A cliff (<<1) means the
   *  chosen parameters sit on a spike, not a plateau. */
  worstToCenterRatio: number | null;
}

export function parameterStability(input: {
  centerMetric: number;
  neighborhoodMetrics: readonly number[];
}): ParameterStability {
  const xs = input.neighborhoodMetrics;
  if (xs.length === 0) throw new QuantError("CERT_PARAM", "neighborhood metrics required");
  for (const x of xs) if (!Number.isFinite(x)) throw new QuantError("CERT_PARAM", "metrics must be finite");
  const m = mean(xs);
  const sd = stdev(xs);
  const min = Math.min(...xs);
  return {
    centerMetric: input.centerMetric,
    neighborhoodCount: xs.length,
    meanMetric: m,
    stdevMetric: sd,
    coefficientOfVariation: Math.abs(m) > 1e-12 ? sd / Math.abs(m) : null,
    minMetric: min,
    maxMetric: Math.max(...xs),
    fractionPositive: xs.filter((x) => x > 0).length / xs.length,
    worstToCenterRatio: input.centerMetric > 0 ? min / input.centerMetric : null,
  };
}

export interface CostSensitivityPoint {
  multiplier: number;
  totalReturn: number;
  sharpe?: number;
}

/**
 * Re-evaluate a supplied evaluator at cost multipliers (e.g. wrapping
 * backtest.ts costSensitivity / runBacktest reruns) and judge degradation.
 * Higher costs must never improve results; improvement indicates a bug or
 * lookahead, and is flagged via `monotonicDegradation: false`.
 */
export function evaluateCostSensitivity(
  pointsOrEvaluator: readonly CostSensitivityPoint[] | ((multiplier: number) => CostSensitivityPoint),
  multipliers: readonly number[] = [1, 2, 5],
): {
  points: CostSensitivityPoint[];
  monotonicDegradation: boolean;
  returnAtMultiplier: (multiplier: number) => number | null;
  /** Return at 2x costs / return at 1x; null when 1x return <= 0 or points missing. */
  retentionAtDoubleCosts: number | null;
} {
  const points = (typeof pointsOrEvaluator === "function"
    ? multipliers.map((m) => pointsOrEvaluator(m))
    : [...pointsOrEvaluator]
  ).sort((a, b) => a.multiplier - b.multiplier);
  if (points.length < 2) throw new QuantError("CERT_COST", "need at least 2 cost points");
  let monotonic = true;
  for (let i = 1; i < points.length; i++) {
    if (points[i]!.totalReturn > points[i - 1]!.totalReturn + 1e-9) monotonic = false;
  }
  const at = (multiplier: number): number | null =>
    points.find((p) => Math.abs(p.multiplier - multiplier) < 1e-9)?.totalReturn ?? null;
  const base = at(1);
  const double = at(2);
  return {
    points,
    monotonicDegradation: monotonic,
    returnAtMultiplier: at,
    retentionAtDoubleCosts: base !== null && double !== null && base > 0 ? double / base : null,
  };
}

export interface MonteCarloCertification {
  paths: number;
  horizon: number;
  seed: number;
  medianFinal: number;
  p5Final: number;
  p95Final: number;
  probLoss: number;
  /** 95th-percentile max drawdown across resampled paths (positive fraction). */
  p95MaxDrawdown: number;
  assumptions: string;
}

/**
 * Seeded Monte Carlo stress: reuses backtest.ts monteCarloStress for final
 * value distribution and adds a seeded bootstrap drawdown distribution.
 * IID resampling destroys autocorrelation/regimes — a stress lens, not a
 * forecast. Deterministic for a given seed.
 */
export function monteCarloCertification(
  periodReturns: readonly number[],
  options: { paths?: number; horizon?: number; seed?: number } = {},
): MonteCarloCertification {
  if (periodReturns.length === 0) throw new QuantError("CERT_MC", "returns required");
  const paths = options.paths ?? 500;
  const horizon = options.horizon ?? periodReturns.length;
  const seed = options.seed ?? 42;
  const base = monteCarloStress(periodReturns, { paths, horizon, seed });
  const rng = seededRng(seed);
  const drawdowns: number[] = [];
  for (let p = 0; p < paths; p++) {
    let value = 1;
    let peak = 1;
    let worst = 0;
    for (let t = 0; t < horizon; t++) {
      value *= 1 + periodReturns[Math.floor(rng() * periodReturns.length)]!;
      peak = Math.max(peak, value);
      worst = Math.min(worst, value / peak - 1);
    }
    drawdowns.push(Math.abs(worst));
  }
  drawdowns.sort((a, b) => a - b);
  return {
    paths,
    horizon,
    seed,
    medianFinal: base.medianFinal,
    p5Final: base.p5Final,
    p95Final: base.p95Final,
    probLoss: base.probLoss,
    p95MaxDrawdown: drawdowns[Math.min(drawdowns.length - 1, Math.floor(0.95 * drawdowns.length))]!,
    assumptions: "IID bootstrap resampling of supplied period returns with a fixed seed; ignores autocorrelation and regime change.",
  };
}

export interface AdverseScenarioResult {
  name: string;
  stressedReturn: number;
  stressedMaxDrawdown: number;
}

/** Apply supplied shocks to an equity curve: instantaneous % shock at the
 *  worst point is the caller's modelling choice; here each shock is a
 *  multiplicative equity hit and/or an added per-period return drag. */
export function applyAdverseScenarios(
  equityCurve: readonly number[],
  shocks: readonly { name: string; equityShockPct?: number; perPeriodDrag?: number }[],
): AdverseScenarioResult[] {
  if (equityCurve.length < 2) throw new QuantError("CERT_SCENARIO", "equity curve needs >= 2 points");
  const baseReturns = returnsOf(equityCurve);
  return shocks.map((shock) => {
    const drag = shock.perPeriodDrag ?? 0;
    let value = 1 + (shock.equityShockPct ?? 0);
    let peak = value;
    let worst = Math.min(0, value - 1);
    for (const r of baseReturns) {
      value *= 1 + r - drag;
      peak = Math.max(peak, value);
      if (peak > 0) worst = Math.min(worst, value / peak - 1);
    }
    return { name: shock.name, stressedReturn: value - 1, stressedMaxDrawdown: worst };
  });
}

export interface LiquidityOrder {
  symbol: string;
  quantity: number;
  /** Available volume per period for the symbol (same units as quantity). */
  periodVolume: number;
}

export interface LiquidityStress {
  maxParticipation: number;
  /** Fraction of total quantity unfillable within one period at the cap. */
  unfilledFraction: number;
  /** Same, with volumes stressed by `volumeStressFactor` (e.g. 0.5 = halved). */
  stressedUnfilledFraction: number;
  perOrder: Array<{ symbol: string; participation: number; fillableQuantity: number; stressedFillableQuantity: number }>;
}

/** Volume-participation liquidity stress under a participation cap. */
export function liquidityStress(
  orders: readonly LiquidityOrder[],
  options: { maxParticipation?: number; volumeStressFactor?: number } = {},
): LiquidityStress {
  if (orders.length === 0) throw new QuantError("CERT_LIQUIDITY", "orders required");
  const cap = options.maxParticipation ?? 0.1;
  const stressFactor = options.volumeStressFactor ?? 0.5;
  if (!(cap > 0 && cap <= 1) || !(stressFactor > 0 && stressFactor <= 1)) {
    throw new QuantError("CERT_LIQUIDITY", "cap and volumeStressFactor must be in (0, 1]");
  }
  let totalQty = 0;
  let unfilled = 0;
  let stressedUnfilled = 0;
  let maxParticipation = 0;
  const perOrder = orders.map((o) => {
    if (!(o.quantity >= 0) || !(o.periodVolume > 0)) {
      throw new QuantError("CERT_LIQUIDITY", `order ${o.symbol}: quantity >= 0 and periodVolume > 0 required`);
    }
    const participation = o.quantity / o.periodVolume;
    maxParticipation = Math.max(maxParticipation, participation);
    const fillable = Math.min(o.quantity, cap * o.periodVolume);
    const stressedFillable = Math.min(o.quantity, cap * o.periodVolume * stressFactor);
    totalQty += o.quantity;
    unfilled += o.quantity - fillable;
    stressedUnfilled += o.quantity - stressedFillable;
    return { symbol: o.symbol, participation, fillableQuantity: fillable, stressedFillableQuantity: stressedFillable };
  });
  return {
    maxParticipation,
    unfilledFraction: totalQty > 0 ? unfilled / totalQty : 0,
    stressedUnfilledFraction: totalQty > 0 ? stressedUnfilled / totalQty : 0,
    perOrder,
  };
}

export type OperationalFailureScenario = "data_outage" | "broker_reject" | "stale_data" | "partial_fill_storm";

export interface OperationalFailureResult {
  scenario: OperationalFailureScenario;
  ordersAttempted: number;
  ordersBlockedOrRejected: number;
  duplicateOrders: number;
  /** Absolute position drift vs intended, as a fraction of equity. */
  positionDriftFraction: number;
  haltedSafely: boolean;
  recoveredCleanly: boolean;
}

/**
 * Deterministic operational-failure injection over a supplied order stream:
 * data-outage windows block orders (never queue-and-duplicate), broker
 * rejects are seeded. Produces evidence for the operational gate; the real
 * system's behaviour must still be tested against its own adapters.
 */
export function simulateOperationalFailures(input: {
  orderCount: number;
  outageWindows?: readonly IndexRange[];
  brokerRejectRate?: number;
  seed?: number;
}): OperationalFailureResult[] {
  if (!Number.isInteger(input.orderCount) || input.orderCount < 1) {
    throw new QuantError("CERT_OPS", "orderCount must be a positive integer");
  }
  const rejectRate = input.brokerRejectRate ?? 0;
  if (!(rejectRate >= 0 && rejectRate <= 1)) throw new QuantError("CERT_OPS", "brokerRejectRate in [0, 1]");
  const inOutage = (i: number) => (input.outageWindows ?? []).some((w) => i >= w.start && i < w.end);
  const outageBlocked = Array.from({ length: input.orderCount }, (_, i) => i).filter(inOutage).length;
  const rng = seededRng(input.seed ?? 7);
  let rejected = 0;
  for (let i = 0; i < input.orderCount; i++) {
    if (!inOutage(i) && rng() < rejectRate) rejected += 1;
  }
  return [
    {
      scenario: "data_outage",
      ordersAttempted: input.orderCount,
      ordersBlockedOrRejected: outageBlocked,
      duplicateOrders: 0,
      positionDriftFraction: 0,
      haltedSafely: true,
      recoveredCleanly: true,
    },
    {
      scenario: "broker_reject",
      ordersAttempted: input.orderCount,
      ordersBlockedOrRejected: rejected,
      duplicateOrders: 0,
      positionDriftFraction: 0,
      haltedSafely: true,
      recoveredCleanly: true,
    },
  ];
}

export interface ConfidenceIntervals {
  observations: number;
  meanReturn: number;
  meanReturnCi: { low: number; high: number; confidence: number };
  sharpeAnnualized: number;
  sharpeCi: { low: number; high: number; confidence: number };
  assumptions: string;
}

/**
 * Statistical uncertainty: normal-approximation CI for mean period return
 * and for annualized Sharpe (SE ≈ sqrt((1 + SR_period²/2)/n), Lo 2002).
 * Wide intervals are reported honestly — they are the point.
 */
export function confidenceIntervals(
  returns: readonly number[],
  options: { confidence?: number; periodsPerYear?: number } = {},
): ConfidenceIntervals {
  if (returns.length < 2) throw new QuantError("CERT_CI", "need >= 2 returns");
  const confidence = options.confidence ?? 0.95;
  const ppy = options.periodsPerYear ?? 252;
  const z = inverseNormalCdf(1 - (1 - confidence) / 2);
  const n = returns.length;
  const m = mean(returns);
  const sd = stdev(returns);
  const meanHalf = (z * sd) / Math.sqrt(n);
  const srPeriod = sd > 0 ? m / sd : 0;
  const srAnnual = srPeriod * Math.sqrt(ppy);
  const srSeAnnual = Math.sqrt((1 + (srPeriod * srPeriod) / 2) / n) * Math.sqrt(ppy);
  return {
    observations: n,
    meanReturn: m,
    meanReturnCi: { low: m - meanHalf, high: m + meanHalf, confidence },
    sharpeAnnualized: srAnnual,
    sharpeCi: { low: srAnnual - z * srSeAnnual, high: srAnnual + z * srSeAnnual, confidence },
    assumptions: "Normal approximation; Sharpe SE per Lo (2002) under iid returns. Fat tails/autocorrelation widen true uncertainty.",
  };
}

export interface SampleSizeAdequacy {
  observations: number;
  trades: number;
  minObservations: number;
  minTrades: number;
  adequate: boolean;
  reasons: string[];
}

export function sampleSizeAdequacy(input: {
  observations: number;
  trades: number;
  minObservations?: number;
  minTrades?: number;
}): SampleSizeAdequacy {
  const minObservations = input.minObservations ?? 252;
  const minTrades = input.minTrades ?? 30;
  const reasons: string[] = [];
  if (input.observations < minObservations) {
    reasons.push(`only ${input.observations} observations (< ${minObservations}); estimates are dominated by noise`);
  }
  if (input.trades < minTrades) {
    reasons.push(`only ${input.trades} trades (< ${minTrades}); trade-level statistics are not meaningful`);
  }
  return {
    observations: input.observations,
    trades: input.trades,
    minObservations,
    minTrades,
    adequate: reasons.length === 0,
    reasons,
  };
}

// ---------------------------------------------------------------------------
// Certification gate engine
// ---------------------------------------------------------------------------

export type CertificationGateId =
  | "holdout_integrity"
  | "out_of_sample"
  | "walk_forward"
  | "purged_cross_validation"
  | "parameter_stability"
  | "transaction_cost_sensitivity"
  | "monte_carlo_stress"
  | "adverse_scenarios"
  | "benchmark_comparison"
  | "multiple_testing"
  | "liquidity_stress"
  | "operational_failures"
  | "sample_size_adequacy";

export const MANDATORY_GATES: readonly CertificationGateId[] = [
  "holdout_integrity",
  "out_of_sample",
  "walk_forward",
  "purged_cross_validation",
  "parameter_stability",
  "transaction_cost_sensitivity",
  "monte_carlo_stress",
  "adverse_scenarios",
  "benchmark_comparison",
  "multiple_testing",
  "liquidity_stress",
  "operational_failures",
  "sample_size_adequacy",
];

export interface GateResult {
  id: CertificationGateId;
  mandatory: true;
  status: "pass" | "fail";
  reasons: string[];
  evidence: Record<string, unknown>;
}

export interface CertificationThresholds {
  minOosSharpe: number;
  minSharpeRetention: number;
  minWalkForwardWindows: number;
  minPositiveWindowFraction: number;
  minPurgedFolds: number;
  minPurgeBars: number;
  minEmbargoBars: number;
  minNeighborhoodPoints: number;
  maxParameterCv: number;
  minNeighborhoodPositiveFraction: number;
  minCostRetentionAtDouble: number;
  maxMonteCarloProbLoss: number;
  minMonteCarloP5Final: number;
  maxAdverseLoss: number;
  maxAdverseDrawdown: number;
  multipleTestingAlpha: number;
  minDeflatedSharpeProbability: number;
  maxParticipation: number;
  maxStressedUnfilledFraction: number;
  maxPositionDriftFraction: number;
  minObservations: number;
  minTrades: number;
}

export const DEFAULT_CERTIFICATION_THRESHOLDS: CertificationThresholds = {
  minOosSharpe: 0,
  minSharpeRetention: 0.5,
  minWalkForwardWindows: 3,
  minPositiveWindowFraction: 0.6,
  minPurgedFolds: 3,
  minPurgeBars: 1,
  minEmbargoBars: 1,
  minNeighborhoodPoints: 5,
  maxParameterCv: 0.5,
  minNeighborhoodPositiveFraction: 0.8,
  minCostRetentionAtDouble: 0.5,
  maxMonteCarloProbLoss: 0.35,
  minMonteCarloP5Final: 0.7,
  maxAdverseLoss: 0.25,
  maxAdverseDrawdown: 0.35,
  multipleTestingAlpha: 0.05,
  minDeflatedSharpeProbability: 0.95,
  maxParticipation: 0.1,
  maxStressedUnfilledFraction: 0.5,
  maxPositionDriftFraction: 0.01,
  minObservations: 252,
  minTrades: 30,
};

export interface CertificationEvidence {
  strategyId: string;
  /** Evidence tag; live evidence cannot certify a strategy for live. */
  tag: ResultTag;
  /** Headline historical return. Reported, but NEVER a qualification input. */
  headlineReturn?: number;
  periodsPerYear?: number;
  holdout?: {
    accessLog: HoldoutAccessLog;
    holdoutReturn?: number;
    holdoutSharpe?: number;
  };
  outOfSample?: { inSampleReturns: readonly number[]; outOfSampleReturns: readonly number[] };
  walkForward?: { windows: readonly { testReturn: number; testSharpe: number }[] };
  purgedCv?: {
    folds: readonly { testReturn: number; testSharpe: number }[];
    purgeBars: number;
    embargoBars: number;
  };
  parameterStability?: { centerMetric: number; neighborhoodMetrics: readonly number[] };
  costSensitivity?: { points: readonly CostSensitivityPoint[] };
  monteCarlo?: { returns: readonly number[]; paths?: number; horizon?: number; seed?: number };
  adverseScenarios?: { scenarios: readonly AdverseScenarioResult[] };
  benchmark?: { strategyReturns: readonly number[]; benchmarkReturns: readonly number[] };
  multipleTesting?: {
    pValues?: readonly number[];
    deflatedSharpe?: { observedSharpePerPeriod: number; trials: number; observations: number; skewness?: number; kurtosis?: number };
  };
  liquidity?: { orders: readonly LiquidityOrder[]; volumeStressFactor?: number };
  operationalFailures?: { results: readonly OperationalFailureResult[] };
  sampleSize?: { observations: number; trades: number; returns?: readonly number[] };
}

export interface CertificationVerdict {
  strategyId: string;
  tag: ResultTag;
  verdict: "certified_for_owner_review" | "not_certified";
  gates: GateResult[];
  mandatoryPassed: number;
  mandatoryTotal: number;
  failedGates: CertificationGateId[];
  headlineReturn: number | null;
  /** Explicit: historical return alone never qualifies a strategy. */
  highReturnAloneQualifies: false;
  /** Explicit: this verdict never authorizes live trading by itself. */
  authorizesLive: false;
  ownerAuthorizationRequired: true;
  disclaimer: string;
}

function gate(
  id: CertificationGateId,
  pass: boolean,
  reasons: string[],
  evidence: Record<string, unknown>,
): GateResult {
  return { id, mandatory: true, status: pass ? "pass" : "fail", reasons, evidence };
}

function missing(id: CertificationGateId, what: string): GateResult {
  return gate(id, false, [`missing evidence: ${what}; mandatory gates are never skipped`], {});
}

/**
 * Run every mandatory certification gate over supplied evidence.
 * ALL must pass. Missing evidence fails. Headline return is not consulted.
 */
export function certifyStrategy(
  evidence: CertificationEvidence,
  thresholds: Partial<CertificationThresholds> = {},
): CertificationVerdict {
  const t: CertificationThresholds = { ...DEFAULT_CERTIFICATION_THRESHOLDS, ...thresholds };
  const ppy = evidence.periodsPerYear ?? 252;
  const gates: GateResult[] = [];

  // Holdout integrity
  if (!evidence.holdout) {
    gates.push(missing("holdout_integrity", "holdout access log + final holdout metrics"));
  } else {
    const log = evidence.holdout.accessLog;
    const reasons: string[] = [];
    if (log.contaminated) reasons.push("holdout contaminated: tuning/model-selection access or repeated peeking was flagged in the access log");
    if (log.evaluationCount === 0) reasons.push("holdout was never evaluated for final certification");
    if (evidence.holdout.holdoutSharpe === undefined && evidence.holdout.holdoutReturn === undefined) {
      reasons.push("no final holdout metrics supplied");
    }
    if (evidence.holdout.holdoutSharpe !== undefined && !(evidence.holdout.holdoutSharpe > 0)) {
      reasons.push(`holdout Sharpe ${evidence.holdout.holdoutSharpe} is not positive`);
    }
    if (evidence.holdout.holdoutReturn !== undefined && !(evidence.holdout.holdoutReturn > 0)) {
      reasons.push(`holdout return ${evidence.holdout.holdoutReturn} is not positive`);
    }
    gates.push(gate("holdout_integrity", reasons.length === 0, reasons, {
      contaminated: log.contaminated,
      evaluationCount: log.evaluationCount,
      accessEntries: log.list().length,
      holdoutReturn: evidence.holdout.holdoutReturn ?? null,
      holdoutSharpe: evidence.holdout.holdoutSharpe ?? null,
    }));
  }

  // Out of sample
  if (!evidence.outOfSample) {
    gates.push(missing("out_of_sample", "in-sample and out-of-sample return series"));
  } else {
    const ev = evaluateOutOfSample({ ...evidence.outOfSample, periodsPerYear: ppy });
    const reasons: string[] = [];
    if (!(ev.outOfSampleSharpe > t.minOosSharpe)) reasons.push(`OOS Sharpe ${ev.outOfSampleSharpe.toFixed(3)} <= ${t.minOosSharpe}`);
    if (ev.sharpeRetention !== null && ev.sharpeRetention < t.minSharpeRetention) {
      reasons.push(`OOS/IS Sharpe retention ${ev.sharpeRetention.toFixed(3)} < ${t.minSharpeRetention} (likely overfit)`);
    }
    if (!(ev.outOfSampleReturn > 0)) reasons.push("OOS total return is not positive");
    gates.push(gate("out_of_sample", reasons.length === 0, reasons, { ...ev }));
  }

  // Walk-forward
  if (!evidence.walkForward) {
    gates.push(missing("walk_forward", "walk-forward window results"));
  } else {
    const windows = evidence.walkForward.windows;
    const positiveFraction = windows.length > 0 ? windows.filter((w) => w.testReturn > 0).length / windows.length : 0;
    const meanTestSharpe = windows.length > 0 ? mean(windows.map((w) => w.testSharpe)) : 0;
    const reasons: string[] = [];
    if (windows.length < t.minWalkForwardWindows) reasons.push(`only ${windows.length} walk-forward windows (< ${t.minWalkForwardWindows})`);
    if (positiveFraction < t.minPositiveWindowFraction) reasons.push(`positive test-window fraction ${positiveFraction.toFixed(2)} < ${t.minPositiveWindowFraction}`);
    if (!(meanTestSharpe > 0)) reasons.push("mean walk-forward test Sharpe is not positive");
    gates.push(gate("walk_forward", reasons.length === 0, reasons, { windows: windows.length, positiveFraction, meanTestSharpe }));
  }

  // Purged CV
  if (!evidence.purgedCv) {
    gates.push(missing("purged_cross_validation", "purged CV fold results with purge/embargo"));
  } else {
    const { folds, purgeBars, embargoBars } = evidence.purgedCv;
    const positiveFraction = folds.length > 0 ? folds.filter((f) => f.testReturn > 0).length / folds.length : 0;
    const meanFoldSharpe = folds.length > 0 ? mean(folds.map((f) => f.testSharpe)) : 0;
    const reasons: string[] = [];
    if (folds.length < t.minPurgedFolds) reasons.push(`only ${folds.length} purged folds (< ${t.minPurgedFolds})`);
    if (purgeBars < t.minPurgeBars) reasons.push(`purge ${purgeBars} bars < required ${t.minPurgeBars} (label leakage risk)`);
    if (embargoBars < t.minEmbargoBars) reasons.push(`embargo ${embargoBars} bars < required ${t.minEmbargoBars} (serial-correlation leakage risk)`);
    if (positiveFraction < t.minPositiveWindowFraction) reasons.push(`positive fold fraction ${positiveFraction.toFixed(2)} < ${t.minPositiveWindowFraction}`);
    if (!(meanFoldSharpe > 0)) reasons.push("mean purged-fold test Sharpe is not positive");
    gates.push(gate("purged_cross_validation", reasons.length === 0, reasons, {
      folds: folds.length, purgeBars, embargoBars, positiveFraction, meanFoldSharpe,
    }));
  }

  // Parameter stability
  if (!evidence.parameterStability) {
    gates.push(missing("parameter_stability", "parameter neighborhood metrics"));
  } else {
    const ps = parameterStability(evidence.parameterStability);
    const reasons: string[] = [];
    if (ps.neighborhoodCount < t.minNeighborhoodPoints) reasons.push(`only ${ps.neighborhoodCount} neighborhood points (< ${t.minNeighborhoodPoints})`);
    if (ps.coefficientOfVariation === null || ps.coefficientOfVariation > t.maxParameterCv) {
      reasons.push(`parameter dispersion CV ${ps.coefficientOfVariation?.toFixed(3) ?? "undefined"} exceeds ${t.maxParameterCv} (spike, not plateau)`);
    }
    if (ps.fractionPositive < t.minNeighborhoodPositiveFraction) {
      reasons.push(`only ${(ps.fractionPositive * 100).toFixed(0)}% of parameter neighbors are positive (< ${t.minNeighborhoodPositiveFraction * 100}%)`);
    }
    gates.push(gate("parameter_stability", reasons.length === 0, reasons, { ...ps }));
  }

  // Transaction-cost sensitivity
  if (!evidence.costSensitivity) {
    gates.push(missing("transaction_cost_sensitivity", "results re-evaluated at cost multipliers incl. 2x"));
  } else {
    const cs = evaluateCostSensitivity(evidence.costSensitivity.points);
    const reasons: string[] = [];
    if (!cs.monotonicDegradation) reasons.push("results IMPROVE at higher costs — indicates a modelling bug or lookahead, not an edge");
    if (cs.retentionAtDoubleCosts === null) {
      reasons.push("need 1x and 2x cost points with positive 1x return to judge cost robustness");
    } else if (cs.retentionAtDoubleCosts < t.minCostRetentionAtDouble) {
      reasons.push(`return retention at 2x costs ${cs.retentionAtDoubleCosts.toFixed(3)} < ${t.minCostRetentionAtDouble} (edge is eaten by costs)`);
    }
    const doubleReturn = cs.returnAtMultiplier(2);
    if (doubleReturn !== null && !(doubleReturn > 0)) reasons.push("return at 2x costs is not positive");
    gates.push(gate("transaction_cost_sensitivity", reasons.length === 0, reasons, {
      points: cs.points, monotonicDegradation: cs.monotonicDegradation, retentionAtDoubleCosts: cs.retentionAtDoubleCosts,
    }));
  }

  // Monte Carlo stress
  if (!evidence.monteCarlo) {
    gates.push(missing("monte_carlo_stress", "return series for seeded Monte Carlo stress"));
  } else {
    const mc = monteCarloCertification(evidence.monteCarlo.returns, {
      ...(evidence.monteCarlo.paths !== undefined ? { paths: evidence.monteCarlo.paths } : {}),
      ...(evidence.monteCarlo.horizon !== undefined ? { horizon: evidence.monteCarlo.horizon } : {}),
      ...(evidence.monteCarlo.seed !== undefined ? { seed: evidence.monteCarlo.seed } : {}),
    });
    const reasons: string[] = [];
    if (mc.probLoss > t.maxMonteCarloProbLoss) reasons.push(`Monte Carlo prob. of loss ${mc.probLoss.toFixed(3)} > ${t.maxMonteCarloProbLoss}`);
    if (mc.p5Final < t.minMonteCarloP5Final) reasons.push(`Monte Carlo 5th-percentile final value ${mc.p5Final.toFixed(3)} < ${t.minMonteCarloP5Final}`);
    gates.push(gate("monte_carlo_stress", reasons.length === 0, reasons, { ...mc }));
  }

  // Adverse scenarios
  if (!evidence.adverseScenarios || evidence.adverseScenarios.scenarios.length === 0) {
    gates.push(missing("adverse_scenarios", "adverse scenario results"));
  } else {
    const scenarios = evidence.adverseScenarios.scenarios;
    const reasons: string[] = [];
    for (const s of scenarios) {
      if (s.stressedReturn < -t.maxAdverseLoss) reasons.push(`scenario "${s.name}": stressed return ${s.stressedReturn.toFixed(3)} beyond max tolerable loss ${t.maxAdverseLoss}`);
      if (s.stressedMaxDrawdown < -t.maxAdverseDrawdown) reasons.push(`scenario "${s.name}": stressed drawdown ${s.stressedMaxDrawdown.toFixed(3)} beyond ${t.maxAdverseDrawdown}`);
    }
    gates.push(gate("adverse_scenarios", reasons.length === 0, reasons, { scenarios }));
  }

  // Benchmark comparison
  if (!evidence.benchmark) {
    gates.push(missing("benchmark_comparison", "aligned strategy/benchmark return series"));
  } else {
    const rel = benchmarkRelative(evidence.benchmark.strategyReturns, evidence.benchmark.benchmarkReturns, ppy);
    const reasons: string[] = [];
    if (rel.excessReturn.value === null) reasons.push(rel.excessReturn.reason ?? "excess return undefined");
    else if (!(rel.excessReturn.value > 0)) reasons.push("strategy does not beat the benchmark over the supplied period");
    if (rel.informationRatio.value === null) reasons.push(rel.informationRatio.reason ?? "information ratio undefined");
    else if (!(rel.informationRatio.value > 0)) reasons.push("information ratio is not positive");
    gates.push(gate("benchmark_comparison", reasons.length === 0, reasons, {
      excessReturn: rel.excessReturn.value,
      informationRatio: rel.informationRatio.value,
      alphaAnnualized: rel.alphaAnnualized.value,
      beta: rel.beta.value,
      trackingError: rel.trackingError.value,
    }));
  }

  // Multiple testing
  if (!evidence.multipleTesting || (!evidence.multipleTesting.pValues && !evidence.multipleTesting.deflatedSharpe)) {
    gates.push(missing("multiple_testing", "trial p-values and/or deflated-Sharpe inputs (how many strategies/params were tried?)"));
  } else {
    const reasons: string[] = [];
    const ev: Record<string, unknown> = {};
    if (evidence.multipleTesting.pValues) {
      const bh = benjaminiHochberg(evidence.multipleTesting.pValues, t.multipleTestingAlpha);
      const bonf = bonferroni(evidence.multipleTesting.pValues, t.multipleTestingAlpha);
      ev["benjaminiHochberg"] = bh;
      ev["bonferroni"] = bonf;
      if (bh.significantCount === 0) {
        reasons.push(`no result survives Benjamini-Hochberg correction at alpha=${t.multipleTestingAlpha} across ${bh.tests} trials`);
      }
    }
    if (evidence.multipleTesting.deflatedSharpe) {
      const dsr = deflatedSharpeApproximation(evidence.multipleTesting.deflatedSharpe);
      ev["deflatedSharpe"] = dsr;
      if (dsr.deflatedSharpeProbability < t.minDeflatedSharpeProbability) {
        reasons.push(
          `deflated Sharpe probability ${dsr.deflatedSharpeProbability.toFixed(3)} < ${t.minDeflatedSharpeProbability} after accounting for ${evidence.multipleTesting.deflatedSharpe.trials} trials`,
        );
      }
    }
    gates.push(gate("multiple_testing", reasons.length === 0, reasons, ev));
  }

  // Liquidity stress
  if (!evidence.liquidity) {
    gates.push(missing("liquidity_stress", "orders with period volumes for participation-cap stress"));
  } else {
    const liq = liquidityStress(evidence.liquidity.orders, {
      maxParticipation: t.maxParticipation,
      ...(evidence.liquidity.volumeStressFactor !== undefined
        ? { volumeStressFactor: evidence.liquidity.volumeStressFactor }
        : {}),
    });
    const reasons: string[] = [];
    if (liq.maxParticipation > t.maxParticipation) {
      reasons.push(`max volume participation ${liq.maxParticipation.toFixed(3)} exceeds cap ${t.maxParticipation} (fills assumed in backtest may not exist)`);
    }
    if (liq.stressedUnfilledFraction > t.maxStressedUnfilledFraction) {
      reasons.push(`stressed-volume unfilled fraction ${liq.stressedUnfilledFraction.toFixed(3)} > ${t.maxStressedUnfilledFraction}`);
    }
    gates.push(gate("liquidity_stress", reasons.length === 0, reasons, { ...liq }));
  }

  // Operational failures
  if (!evidence.operationalFailures || evidence.operationalFailures.results.length === 0) {
    gates.push(missing("operational_failures", "data-outage / broker-reject injection results"));
  } else {
    const results = evidence.operationalFailures.results;
    const reasons: string[] = [];
    const scenariosSeen = new Set(results.map((r) => r.scenario));
    for (const required of ["data_outage", "broker_reject"] as const) {
      if (!scenariosSeen.has(required)) reasons.push(`no ${required} injection result supplied`);
    }
    for (const r of results) {
      if (r.duplicateOrders > 0) reasons.push(`${r.scenario}: ${r.duplicateOrders} duplicate orders under failure injection`);
      if (r.positionDriftFraction > t.maxPositionDriftFraction) reasons.push(`${r.scenario}: position drift ${r.positionDriftFraction} > ${t.maxPositionDriftFraction}`);
      if (!r.haltedSafely) reasons.push(`${r.scenario}: system did not halt safely`);
      if (!r.recoveredCleanly) reasons.push(`${r.scenario}: system did not recover cleanly`);
    }
    gates.push(gate("operational_failures", reasons.length === 0, reasons, { results }));
  }

  // Sample-size adequacy + uncertainty reporting
  if (!evidence.sampleSize) {
    gates.push(missing("sample_size_adequacy", "observation/trade counts"));
  } else {
    const adequacy = sampleSizeAdequacy({
      observations: evidence.sampleSize.observations,
      trades: evidence.sampleSize.trades,
      minObservations: t.minObservations,
      minTrades: t.minTrades,
    });
    const ev: Record<string, unknown> = { ...adequacy };
    if (evidence.sampleSize.returns && evidence.sampleSize.returns.length >= 2) {
      ev["confidenceIntervals"] = confidenceIntervals(evidence.sampleSize.returns, { periodsPerYear: ppy });
    }
    gates.push(gate("sample_size_adequacy", adequacy.adequate, adequacy.reasons, ev));
  }

  if (evidence.tag === "live") {
    // Live evidence cannot certify itself for live; fail closed on every gate
    // result by marking the verdict not certified via holdout gate reason.
    const holdoutGate = gates[0]!;
    holdoutGate.status = "fail";
    holdoutGate.reasons.push("evidence is tagged live; certification must rest on backtested/paper/shadow evidence, never on live results certifying themselves");
  }

  const failedGates = gates.filter((g) => g.status === "fail").map((g) => g.id);
  const passed = gates.length - failedGates.length;
  return {
    strategyId: evidence.strategyId,
    tag: evidence.tag,
    verdict: failedGates.length === 0 ? "certified_for_owner_review" : "not_certified",
    gates,
    mandatoryPassed: passed,
    mandatoryTotal: gates.length,
    failedGates,
    headlineReturn: evidence.headlineReturn ?? null,
    highReturnAloneQualifies: false,
    authorizesLive: false,
    ownerAuthorizationRequired: true,
    disclaimer:
      "Certification is an evidence review over supplied simulated results. It does not promise returns, " +
      "does not turn simulated results into live results or revenue, and never authorizes live trading by itself: " +
      "explicit owner authorization (plus certification record, risk config and a separate live account) is still required.",
  };
}

/**
 * Live-trading authorization check. A certification verdict alone NEVER
 * authorizes live: explicit owner authorization is mandatory, and even then
 * this only reports that the certification precondition is met — mode change
 * enforcement lives in modes.ts.
 */
export function assertCertificationPreconditionForLive(input: {
  verdict: CertificationVerdict;
  explicitOwnerAuthorization: boolean;
  authorizedByKind: "owner" | "ai" | "system";
}): { certificationPreconditionMet: true; ownerAuthorizationRequired: true } {
  if (input.verdict.verdict !== "certified_for_owner_review") {
    throw new QuantError("CERT_LIVE", `strategy is not certified (failed gates: ${input.verdict.failedGates.join(", ")})`);
  }
  if (!input.explicitOwnerAuthorization || input.authorizedByKind !== "owner") {
    throw new QuantError(
      "CERT_LIVE",
      "certification never authorizes live by itself; explicit owner authorization is required",
    );
  }
  return { certificationPreconditionMet: true, ownerAuthorizationRequired: true };
}
