import { correlation } from "./methodology.js";
import { QuantError, clamp, mean, returnsOf, stdev } from "./types.js";

/**
 * TRINITY QUANT §7 — research gaps: factor investing, statistical
 * arbitrage (pairs) and market-regime detection.
 *
 * Research-only by construction: every result is labelled
 * `researchOnly: true, canCreateOrders: false`, no function here emits
 * Signals or order intents, and nothing touches the network or fabricates
 * data — all inputs are supplied by the caller. Missing data is reported
 * as missing (null scores + explicit coverage), never imputed silently.
 * Statistical approximations are documented as approximations with explicit
 * uncertainty; a regime classification is a probabilistic estimate and is
 * never presented as certain. Nothing here claims profitability.
 */

export const RESEARCH_ONLY_LABEL = {
  researchOnly: true,
  canCreateOrders: false,
  disclaimer:
    "Research output only. Not a signal, not an order, and not evidence of profitability. " +
    "Requires Strategy Lab validation and owner approval before any paper use.",
} as const;

export type ResearchLabel = typeof RESEARCH_ONLY_LABEL;

function assertPositiveCloses(symbol: string, closes: readonly number[]): void {
  for (const c of closes) {
    if (!Number.isFinite(c) || c <= 0) {
      throw new QuantError("RESEARCH_INPUT", `${symbol}: closes must be finite and > 0, got ${c}`);
    }
  }
}

/** Cross-sectional z-scores (population sd), winsorized to [-3, 3]. Null when undefined. */
function zScores(values: ReadonlyArray<number | undefined>): Array<number | null> {
  const present = values.filter((v): v is number => v !== undefined && Number.isFinite(v));
  if (present.length < 3) return values.map(() => null);
  const m = mean(present);
  const sd = stdev(present, false);
  if (sd <= 0) return values.map((v) => (v === undefined ? null : 0));
  return values.map((v) =>
    v === undefined || !Number.isFinite(v) ? null : clamp((v - m) / sd, -3, 3),
  );
}

function averagePresent(xs: ReadonlyArray<number | null>): number | null {
  const present = xs.filter((x): x is number => x !== null);
  return present.length === 0 ? null : mean(present);
}

// --- Factor investing research ------------------------------------------------

export type FactorName = "value" | "momentum" | "quality" | "low_volatility";

export interface FactorInput {
  symbol: string;
  /** Point-in-time date of the fundamentals, ISO date/timestamp. */
  asOf: string;
  /** Fundamentals — any may be missing; missing is reported, not imputed. */
  earningsYield?: number;
  bookToPrice?: number;
  returnOnEquity?: number;
  grossMargin?: number;
  debtToEquity?: number;
  /** Price history (oldest → newest) for momentum / volatility. */
  closes?: readonly number[];
}

export interface FactorScore {
  symbol: string;
  asOf: string;
  /** Cross-sectional z-scores per factor; null = insufficient/missing data. */
  factors: Record<FactorName, number | null>;
  /** Weighted composite over available factors; null if < 2 factors present. */
  composite: number | null;
  /** 1 = highest composite; null when composite is null. */
  rank: number | null;
  missingFactors: FactorName[];
  /** Fraction of the four factors that could be scored, 0..1. */
  coverage: number;
  /** True when the composite rests on a subset of factors. */
  partial: boolean;
  warnings: string[];
}

export interface FactorResearchResult extends ResearchLabel {
  scores: FactorScore[];
  universeSize: number;
  momentumLookback: number;
  methodology: string;
}

export interface FactorResearchOptions {
  momentumLookback?: number;
  /** Skip the most recent bars for momentum (short-term reversal guard). */
  momentumSkip?: number;
  volWindow?: number;
  weights?: Partial<Record<FactorName, number>>;
}

/**
 * Cross-sectional factor scores from supplied fundamentals/prices:
 * - value: earnings yield + book-to-price (each z-scored, then averaged)
 * - momentum: lookback return skipping recent bars
 * - quality: ROE + gross margin − debt/equity (z-scored components)
 * - low_volatility: negative realized volatility (low vol scores high)
 * A factor with missing inputs, or a universe too small (<3) to z-score a
 * component, yields null for that factor — honestly, with coverage and
 * warnings — rather than a fabricated zero.
 */
export function factorResearch(
  universe: readonly FactorInput[],
  options: FactorResearchOptions = {},
): FactorResearchResult {
  const lookback = options.momentumLookback ?? 126;
  const skip = options.momentumSkip ?? 5;
  const volWindow = options.volWindow ?? 60;
  if (!Number.isInteger(lookback) || lookback < 2 || !Number.isInteger(skip) || skip < 0) {
    throw new QuantError("RESEARCH_INPUT", "momentumLookback integer >= 2 and momentumSkip integer >= 0 required");
  }
  const symbols = new Set<string>();
  for (const row of universe) {
    if (!row.symbol.trim() || Number.isNaN(Date.parse(row.asOf))) {
      throw new QuantError("RESEARCH_INPUT", "each factor input needs a symbol and parseable asOf");
    }
    if (symbols.has(row.symbol)) throw new QuantError("RESEARCH_INPUT", `duplicate symbol ${row.symbol}`);
    symbols.add(row.symbol);
    if (row.closes) assertPositiveCloses(row.symbol, row.closes);
  }

  const momentumRaw = universe.map((row) => {
    const closes = row.closes;
    if (!closes || closes.length <= lookback + skip) return undefined;
    const end = closes[closes.length - 1 - skip]!;
    const start = closes[closes.length - 1 - skip - lookback]!;
    return end / start - 1;
  });
  const volRaw = universe.map((row) => {
    const closes = row.closes;
    if (!closes || closes.length < 10) return undefined;
    const rets = returnsOf(closes.slice(-volWindow - 1));
    return rets.length >= 5 ? stdev(rets) * Math.sqrt(252) : undefined;
  });

  const zEarningsYield = zScores(universe.map((r) => r.earningsYield));
  const zBookToPrice = zScores(universe.map((r) => r.bookToPrice));
  const zMomentum = zScores(momentumRaw);
  const zRoe = zScores(universe.map((r) => r.returnOnEquity));
  const zGrossMargin = zScores(universe.map((r) => r.grossMargin));
  const zDebt = zScores(universe.map((r) => r.debtToEquity));
  const zVol = zScores(volRaw);

  const weights: Record<FactorName, number> = {
    value: options.weights?.value ?? 1,
    momentum: options.weights?.momentum ?? 1,
    quality: options.weights?.quality ?? 1,
    low_volatility: options.weights?.low_volatility ?? 1,
  };
  for (const [name, w] of Object.entries(weights)) {
    if (!Number.isFinite(w) || w < 0) throw new QuantError("RESEARCH_INPUT", `weight ${name} must be finite and >= 0`);
  }

  const scores: FactorScore[] = universe.map((row, i) => {
    const debtZ = zDebt[i] ?? null;
    const volZ = zVol[i] ?? null;
    const factors: Record<FactorName, number | null> = {
      value: averagePresent([zEarningsYield[i] ?? null, zBookToPrice[i] ?? null]),
      momentum: zMomentum[i] ?? null,
      quality: averagePresent([
        zRoe[i] ?? null,
        zGrossMargin[i] ?? null,
        debtZ === null ? null : -debtZ,
      ]),
      low_volatility: volZ === null ? null : -volZ,
    };
    const names = Object.keys(factors) as FactorName[];
    const missingFactors = names.filter((n) => factors[n] === null);
    const present = names.filter((n) => factors[n] !== null);
    const warnings: string[] = [];
    let composite: number | null = null;
    if (present.length >= 2) {
      const totalWeight = present.reduce((a, n) => a + weights[n], 0);
      composite = totalWeight > 0
        ? present.reduce((a, n) => a + weights[n] * factors[n]!, 0) / totalWeight
        : null;
      if (composite === null) warnings.push("all present factor weights are zero");
    } else {
      warnings.push(`only ${present.length}/4 factors scorable — composite withheld (needs >= 2)`);
    }
    if (missingFactors.length > 0) warnings.push(`missing data for: ${missingFactors.join(", ")}`);
    if (universe.length < 3) warnings.push("universe < 3: cross-sectional z-scores are not meaningful");
    return {
      symbol: row.symbol,
      asOf: row.asOf,
      factors,
      composite,
      rank: null,
      missingFactors,
      coverage: present.length / names.length,
      partial: missingFactors.length > 0,
      warnings,
    };
  });

  const ranked = scores
    .filter((s) => s.composite !== null)
    .sort((a, b) => (b.composite! - a.composite!) || (a.symbol < b.symbol ? -1 : 1));
  ranked.forEach((s, idx) => { s.rank = idx + 1; });
  scores.sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER)
    || (a.symbol < b.symbol ? -1 : 1));

  return {
    ...RESEARCH_ONLY_LABEL,
    scores,
    universeSize: universe.length,
    momentumLookback: lookback,
    methodology:
      "Cross-sectional z-scores (winsorized ±3) of supplied point-in-time inputs; " +
      "value=avg(z earningsYield, z bookToPrice), quality=avg(z ROE, z grossMargin, −z debt/equity), " +
      `momentum=${lookback}-bar return skipping ${skip}, low_volatility=−z realized vol. ` +
      "Missing inputs yield null factors, never imputed values.",
  };
}

// --- Statistical arbitrage research -------------------------------------------

export interface PairSeriesInput {
  symbol: string;
  closes: readonly number[];
}

export interface OlsResult {
  intercept: number;
  slope: number;
  residuals: number[];
  rSquared: number;
}

export function ols(y: readonly number[], x: readonly number[]): OlsResult {
  const len = Math.min(y.length, x.length);
  if (len < 3) throw new QuantError("RESEARCH_INPUT", "OLS needs >= 3 observations");
  const ys = y.slice(-len);
  const xs = x.slice(-len);
  const mx = mean(xs);
  const my = mean(ys);
  let cov = 0;
  let varX = 0;
  for (let i = 0; i < len; i++) {
    cov += (xs[i]! - mx) * (ys[i]! - my);
    varX += (xs[i]! - mx) ** 2;
  }
  if (varX <= 0) throw new QuantError("RESEARCH_INPUT", "OLS regressor has zero variance");
  const slope = cov / varX;
  const intercept = my - slope * mx;
  const residuals = ys.map((v, i) => v - (intercept + slope * xs[i]!));
  const ssTot = ys.reduce((a, v) => a + (v - my) ** 2, 0);
  const ssRes = residuals.reduce((a, r) => a + r ** 2, 0);
  return { intercept, slope, residuals, rSquared: ssTot > 0 ? 1 - ssRes / ssTot : 0 };
}

export interface AdfLiteResult {
  /** t-statistic of the lagged-residual coefficient. Approximation — see note. */
  statistic: number | null;
  /** Rough Engle–Granger 5% critical value for 2 variables (constant, no trend). */
  approxCriticalValue5Pct: number;
  evidence: "supports_cointegration" | "does_not_support" | "inconclusive";
  approximationNote: string;
}

/**
 * Engle–Granger step 2, ADF-lite: regress Δe_t on e_{t−1} (no lag
 * augmentation, no trend) and report the t-statistic against the standard
 * approximate EG critical value. This is a documented approximation for
 * research screening — not a substitute for a full ADF/EG test with lag
 * selection, and no p-value is fabricated.
 */
export function adfLite(residuals: readonly number[]): AdfLiteResult {
  const note =
    "ADF-lite approximation: Δe on e(t-1), no lag augmentation/trend; " +
    "compared to approximate Engle-Granger 5% critical value. Screening only.";
  const critical = -3.34;
  if (residuals.length < 20) {
    return { statistic: null, approxCriticalValue5Pct: critical, evidence: "inconclusive", approximationNote: note };
  }
  const lagged = residuals.slice(0, -1);
  const diffs = residuals.slice(1).map((v, i) => v - residuals[i]!);
  let fit: OlsResult;
  try {
    fit = ols(diffs, lagged);
  } catch {
    return { statistic: null, approxCriticalValue5Pct: critical, evidence: "inconclusive", approximationNote: note };
  }
  const n = diffs.length;
  const ssRes = fit.residuals.reduce((a, r) => a + r ** 2, 0);
  const mx = mean(lagged);
  const sxx = lagged.reduce((a, v) => a + (v - mx) ** 2, 0);
  if (n <= 2 || sxx <= 0) {
    return { statistic: null, approxCriticalValue5Pct: critical, evidence: "inconclusive", approximationNote: note };
  }
  const seSlope = Math.sqrt(ssRes / (n - 2) / sxx);
  const statistic = seSlope > 0 ? fit.slope / seSlope : null;
  const evidence = statistic === null
    ? "inconclusive"
    : statistic < critical
      ? "supports_cointegration"
      : statistic > -2.5
        ? "does_not_support"
        : "inconclusive";
  return { statistic, approxCriticalValue5Pct: critical, evidence, approximationNote: note };
}

/** OU/AR(1) half-life of mean reversion from Δe on e(t−1); null when not mean-reverting. */
export function halfLife(residuals: readonly number[]): { halfLifeBars: number | null; phi: number | null; note: string } {
  if (residuals.length < 10) return { halfLifeBars: null, phi: null, note: "insufficient observations" };
  const lagged = residuals.slice(0, -1);
  const diffs = residuals.slice(1).map((v, i) => v - residuals[i]!);
  let fit: OlsResult;
  try {
    fit = ols(diffs, lagged);
  } catch {
    return { halfLifeBars: null, phi: null, note: "degenerate residual series" };
  }
  const phi = 1 + fit.slope;
  if (!(phi > 0 && phi < 1)) {
    return { halfLifeBars: null, phi, note: `AR(1) phi=${phi.toFixed(4)} outside (0,1): no finite half-life` };
  }
  return { halfLifeBars: -Math.LN2 / Math.log(phi), phi, note: "OU/AR(1) estimate; sensitive to sample window" };
}

export interface PairResearch {
  a: string;
  b: string;
  observations: number;
  /** Full-sample return correlation. */
  correlation: number;
  /** 1 − sd of rolling-window correlations, clamped [0,1]. Higher = more stable. */
  correlationStability: number;
  minWindowCorrelation: number | null;
  /** Hedge ratio from OLS log(a) on log(b). */
  hedgeRatio: number;
  spreadMean: number;
  spreadStdev: number;
  /** Current spread z-score. Research statistic, not a trade signal. */
  spreadZScore: number | null;
  adfLite: AdfLiteResult;
  halfLifeBars: number | null;
  uncertainty: {
    /** Screening confidence in [0, 0.9] — never certainty. */
    confidence: number;
    reasons: string[];
    limitations: string[];
  };
}

export interface PairsResearchResult extends ResearchLabel {
  pairs: PairResearch[];
  methodology: string;
}

function analyzePair(a: PairSeriesInput, b: PairSeriesInput, windowCount: number): PairResearch {
  assertPositiveCloses(a.symbol, a.closes);
  assertPositiveCloses(b.symbol, b.closes);
  const len = Math.min(a.closes.length, b.closes.length);
  const ca = a.closes.slice(-len);
  const cb = b.closes.slice(-len);
  const ra = returnsOf(ca);
  const rb = returnsOf(cb);
  const corr = correlation(ra, rb);

  const windowCorrs: number[] = [];
  const windowSize = Math.floor(ra.length / windowCount);
  if (windowSize >= 5) {
    for (let w = 0; w < windowCount; w++) {
      const start = w * windowSize;
      const end = w === windowCount - 1 ? ra.length : start + windowSize;
      windowCorrs.push(correlation(ra.slice(start, end), rb.slice(start, end)));
    }
  }
  const stability = windowCorrs.length >= 2
    ? clamp(1 - stdev(windowCorrs, false), 0, 1)
    : 0;
  const minWindowCorrelation = windowCorrs.length > 0 ? Math.min(...windowCorrs) : null;

  const fit = ols(ca.map((c) => Math.log(c)), cb.map((c) => Math.log(c)));
  const spreadMean = mean(fit.residuals);
  const spreadStdev = stdev(fit.residuals, false);
  const lastResidual = fit.residuals[fit.residuals.length - 1]!;
  const adf = adfLite(fit.residuals);
  const hl = halfLife(fit.residuals);

  const reasons: string[] = [];
  let confidence = 0;
  confidence += 0.3 * clamp(Math.abs(corr), 0, 1);
  confidence += 0.3 * stability;
  if (adf.evidence === "supports_cointegration") { confidence += 0.3; reasons.push("ADF-lite supports cointegration"); }
  else if (adf.evidence === "inconclusive") { confidence += 0.1; reasons.push("cointegration evidence inconclusive"); }
  else reasons.push("ADF-lite does not support cointegration");
  if (hl.halfLifeBars !== null && hl.halfLifeBars >= 1 && hl.halfLifeBars <= len / 2) {
    confidence += 0.1;
    reasons.push(`finite half-life ≈ ${hl.halfLifeBars.toFixed(1)} bars`);
  } else {
    reasons.push("no usable half-life estimate");
  }
  if (len < 60) reasons.push(`short sample (${len} observations) — estimates are fragile`);
  if (minWindowCorrelation !== null && minWindowCorrelation < 0.3) {
    reasons.push("correlation collapses in at least one sub-window");
  }

  return {
    a: a.symbol,
    b: b.symbol,
    observations: len,
    correlation: corr,
    correlationStability: stability,
    minWindowCorrelation,
    hedgeRatio: fit.slope,
    spreadMean,
    spreadStdev,
    spreadZScore: spreadStdev > 0 ? (lastResidual - spreadMean) / spreadStdev : null,
    adfLite: adf,
    halfLifeBars: hl.halfLifeBars,
    uncertainty: {
      confidence: clamp(confidence, 0, 0.9),
      reasons,
      limitations: [
        "ADF-lite is an approximation (no lag augmentation); confirm with a full Engle-Granger/ADF test",
        "in-sample pair selection overfits: selected pairs need out-of-sample validation",
        "spread z-score is a research statistic, not an entry signal",
      ],
    },
  };
}

/**
 * Pairs/stat-arb screening: rank candidate pairs by correlation stability,
 * ADF-lite cointegration evidence and half-life sanity. Deterministic
 * ordering (confidence desc, then symbols). Research only.
 */
export function pairsResearch(
  universe: readonly PairSeriesInput[],
  options: { topK?: number; minObservations?: number; stabilityWindows?: number } = {},
): PairsResearchResult {
  const topK = options.topK ?? 5;
  const minObservations = options.minObservations ?? 30;
  const windowCount = options.stabilityWindows ?? 4;
  if (!Number.isInteger(topK) || topK < 1 || !Number.isInteger(windowCount) || windowCount < 2) {
    throw new QuantError("RESEARCH_INPUT", "topK integer >= 1 and stabilityWindows integer >= 2 required");
  }
  const pairs: PairResearch[] = [];
  for (let i = 0; i < universe.length; i++) {
    for (let j = i + 1; j < universe.length; j++) {
      const a = universe[i]!;
      const b = universe[j]!;
      if (Math.min(a.closes.length, b.closes.length) < minObservations) continue;
      pairs.push(analyzePair(a, b, windowCount));
    }
  }
  pairs.sort((x, y) =>
    (y.uncertainty.confidence - x.uncertainty.confidence)
    || (x.a < y.a ? -1 : x.a > y.a ? 1 : x.b < y.b ? -1 : x.b > y.b ? 1 : 0),
  );
  return {
    ...RESEARCH_ONLY_LABEL,
    pairs: pairs.slice(0, topK),
    methodology:
      "Engle-Granger-style OLS of log prices; ADF-lite residual test (approximation, documented); " +
      "correlation stability across sub-windows; OU/AR(1) half-life. Screening only — " +
      "in-sample selection bias applies and out-of-sample validation is required.",
  };
}

// --- Market regime detection ----------------------------------------------------

export type MarketRegime = "trending" | "ranging" | "high_volatility" | "low_volatility" | "uncertain";

export interface RegimeResult extends ResearchLabel {
  primary: MarketRegime;
  /** Evidence shares per regime, summing to ~1. Estimates, not probabilities of truth. */
  evidence: Record<Exclude<MarketRegime, "uncertain">, number>;
  /** Confidence in the primary label, capped at 0.85 — never certain. */
  confidence: number;
  uncertainty: number;
  isCertain: false;
  observations: number;
  metrics: {
    trendReturn: number | null;
    trendStrength: number | null;
    realizedVolAnnualized: number | null;
    volPercentile: number | null;
  };
  explanation: string[];
}

export interface RegimeOptions {
  trendWindow?: number;
  volWindow?: number;
  /** Annualized vol above this counts as high-vol evidence. */
  highVolThreshold?: number;
  lowVolThreshold?: number;
}

/**
 * Regime classification from trend strength (window return scaled by
 * volatility) and realized volatility level/percentile. Returns evidence
 * shares for all four regimes plus capped confidence and explicit
 * uncertainty; short samples return `uncertain` rather than a guess
 * dressed up as a label. This complements strategies.detectRegime
 * (risk_on/risk_off gating) with a research-grade, uncertainty-aware view.
 */
export function classifyRegime(closes: readonly number[], options: RegimeOptions = {}): RegimeResult {
  assertPositiveCloses("regime", closes);
  const trendWindow = options.trendWindow ?? 63;
  const volWindow = options.volWindow ?? 21;
  const highVol = options.highVolThreshold ?? 0.3;
  const lowVol = options.lowVolThreshold ?? 0.12;
  const emptyEvidence = { trending: 0.25, ranging: 0.25, high_volatility: 0.25, low_volatility: 0.25 };

  if (closes.length < Math.max(trendWindow, volWindow) + 1) {
    return {
      ...RESEARCH_ONLY_LABEL,
      primary: "uncertain",
      evidence: emptyEvidence,
      confidence: 0.25,
      uncertainty: 0.75,
      isCertain: false,
      observations: closes.length,
      metrics: { trendReturn: null, trendStrength: null, realizedVolAnnualized: null, volPercentile: null },
      explanation: [
        `insufficient history: ${closes.length} bars, need > ${Math.max(trendWindow, volWindow)}`,
        "regime is reported as uncertain instead of guessing",
      ],
    };
  }

  const rets = returnsOf(closes);
  const realizedVol = stdev(rets.slice(-volWindow)) * Math.sqrt(252);
  const past = closes[closes.length - 1 - trendWindow]!;
  const trendReturn = closes[closes.length - 1]! / past - 1;
  const windowVol = stdev(rets.slice(-trendWindow)) * Math.sqrt(trendWindow);
  const trendStrength = windowVol > 0 ? Math.abs(trendReturn) / windowVol : 0;

  // Percentile of current vol within rolling vol history, when available.
  let volPercentile: number | null = null;
  const rollingVols: number[] = [];
  for (let end = volWindow; end <= rets.length; end += Math.max(1, Math.floor(volWindow / 2))) {
    rollingVols.push(stdev(rets.slice(end - volWindow, end)) * Math.sqrt(252));
  }
  if (rollingVols.length >= 5) {
    volPercentile = rollingVols.filter((v) => v <= realizedVol).length / rollingVols.length;
  }

  // Raw evidence scores (non-negative), then normalized to shares.
  const trendScore = clamp(trendStrength / 1.5, 0, 1);
  const rangeScore = clamp(1 - trendStrength / 1.0, 0, 1);
  const highVolScore = clamp(
    Math.max((realizedVol - highVol) / highVol, volPercentile !== null ? (volPercentile - 0.8) / 0.2 : -1) + 0.5,
    0, 1,
  );
  const lowVolScore = clamp(
    Math.max((lowVol - realizedVol) / lowVol, volPercentile !== null ? (0.2 - volPercentile) / 0.2 : -1) + 0.5,
    0, 1,
  );
  const raw = {
    trending: 0.1 + trendScore,
    ranging: 0.1 + rangeScore * (1 - trendScore),
    high_volatility: 0.1 + highVolScore,
    low_volatility: 0.1 + lowVolScore,
  };
  const total = raw.trending + raw.ranging + raw.high_volatility + raw.low_volatility;
  const evidence = {
    trending: raw.trending / total,
    ranging: raw.ranging / total,
    high_volatility: raw.high_volatility / total,
    low_volatility: raw.low_volatility / total,
  };
  const primary = (Object.entries(evidence) as Array<[Exclude<MarketRegime, "uncertain">, number]>)
    .sort((a, b) => b[1] - a[1])[0]![0];
  const confidence = Math.min(evidence[primary], 0.85);

  return {
    ...RESEARCH_ONLY_LABEL,
    primary,
    evidence,
    confidence,
    uncertainty: 1 - confidence,
    isCertain: false,
    observations: closes.length,
    metrics: { trendReturn, trendStrength, realizedVolAnnualized: realizedVol, volPercentile },
    explanation: [
      `trend return ${(trendReturn * 100).toFixed(2)}% over ${trendWindow} bars, strength ${trendStrength.toFixed(2)}σ`,
      `realized vol ${(realizedVol * 100).toFixed(1)}% annualized${volPercentile !== null ? `, percentile ${(volPercentile * 100).toFixed(0)}` : ""}`,
      "classification is a probabilistic estimate from these two features only — it is not certain and regimes shift without notice",
    ],
  };
}
