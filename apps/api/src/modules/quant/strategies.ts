import type { BarSeries } from "./market-data.js";
import { QuantError, clamp, mean, returnsOf, stdev, type Signal } from "./types.js";

/**
 * Deterministic strategy framework. A strategy is a pure function of bars
 * up to and including the signal bar — it receives no future data, so
 * lookahead is structurally impossible in the backtester (signal at t,
 * execution at t+1). Parameters are bounded and validated; every signal
 * carries strategy id/version and the data timestamp used.
 */

export interface ParamSpec {
  name: string;
  min: number;
  max: number;
  default: number;
}

export interface StrategyContext {
  /** Universe series, already validated; bars sorted ascending. */
  series: BarSeries[];
  generatedAt: string;
  params: Record<string, number>;
}

export interface Strategy {
  id: string;
  version: string;
  description: string;
  /** Published methodology attribution. */
  attribution: string;
  params: ParamSpec[];
  generate(ctx: StrategyContext): Signal[];
}

export function resolveParams(strategy: Strategy, overrides: Record<string, number> = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (const spec of strategy.params) {
    const v = overrides[spec.name] ?? spec.default;
    if (!Number.isFinite(v) || v < spec.min || v > spec.max) {
      throw new QuantError(
        "PARAM_OUT_OF_BOUNDS",
        `${strategy.id}.${spec.name}=${v} outside [${spec.min}, ${spec.max}]`,
      );
    }
    out[spec.name] = v;
  }
  for (const key of Object.keys(overrides)) {
    if (!strategy.params.some((p) => p.name === key)) {
      throw new QuantError("PARAM_UNKNOWN", `${strategy.id} has no parameter ${key}`);
    }
  }
  return out;
}

export function runStrategy(
  strategy: Strategy,
  series: BarSeries[],
  generatedAt: string,
  overrides: Record<string, number> = {},
): Signal[] {
  const params = resolveParams(strategy, overrides);
  const signals = strategy.generate({ series, generatedAt, params });
  for (const s of signals) {
    if (s.strategyId !== strategy.id || s.strategyVersion !== strategy.version) {
      throw new QuantError("SIGNAL_PROVENANCE", "signal provenance does not match strategy");
    }
    if (!Number.isFinite(s.targetWeight) || Math.abs(s.targetWeight) > 1) {
      throw new QuantError("SIGNAL_WEIGHT", `targetWeight ${s.targetWeight} outside [-1,1]`);
    }
  }
  return signals;
}

export function closesOf(s: BarSeries): number[] {
  return s.bars.map((b) => b.close);
}

export function lastTimestamp(s: BarSeries): string {
  const last = s.bars[s.bars.length - 1];
  if (!last) throw new QuantError("EMPTY_SERIES", `${s.symbol} has no bars`);
  return last.timestamp;
}

export function makeSignal(
  strategy: Strategy,
  s: BarSeries,
  generatedAt: string,
  targetWeight: number,
  rationale: string,
  score?: number,
): Signal {
  const w = clamp(targetWeight, -1, 1);
  const signal: Signal = {
    symbol: s.symbol,
    targetWeight: w,
    direction: w > 1e-9 ? "long" : w < -1e-9 ? "short" : "flat",
    strategyId: strategy.id,
    strategyVersion: strategy.version,
    dataTimestamp: lastTimestamp(s),
    generatedAt,
    rationale,
  };
  if (score !== undefined) signal.score = score;
  return signal;
}

export function sma(xs: readonly number[], window: number): number {
  if (xs.length < window || window <= 0) return Number.NaN;
  return mean(xs.slice(xs.length - window));
}

/** Trend following: fast/slow moving-average crossover, long/flat. */
export const trendFollowingStrategy: Strategy = {
  id: "trend-ma-cross",
  version: "1.0.0",
  description: "Long when fast MA above slow MA, else flat. Equal weight across universe.",
  attribution: "Classic moving-average trend following (published TA / trend literature).",
  params: [
    { name: "fastWindow", min: 2, max: 100, default: 20 },
    { name: "slowWindow", min: 5, max: 400, default: 100 },
  ],
  generate(ctx) {
    const fast = Math.round(ctx.params["fastWindow"]!);
    const slow = Math.round(ctx.params["slowWindow"]!);
    if (fast >= slow) throw new QuantError("PARAM_OUT_OF_BOUNDS", "fastWindow must be < slowWindow");
    const n = ctx.series.length || 1;
    return ctx.series.map((s) => {
      const closes = closesOf(s);
      const f = sma(closes, fast);
      const sl = sma(closes, slow);
      const long = Number.isFinite(f) && Number.isFinite(sl) && f > sl;
      return makeSignal(this, s, ctx.generatedAt, long ? 1 / n : 0, `fastMA(${fast})=${f} slowMA(${slow})=${sl}`);
    });
  },
};

/** Donchian breakout trend: long on N-bar high breakout, flat on M-bar low. */
export const breakoutStrategy: Strategy = {
  id: "trend-breakout",
  version: "1.0.0",
  description: "Long when close breaks prior N-bar high; flat when below prior M-bar low.",
  attribution: "Donchian channel breakout, as in published Turtle rules (see methodology turtle).",
  params: [
    { name: "entryWindow", min: 5, max: 250, default: 55 },
    { name: "exitWindow", min: 3, max: 125, default: 20 },
  ],
  generate(ctx) {
    const entry = Math.round(ctx.params["entryWindow"]!);
    const exit = Math.round(ctx.params["exitWindow"]!);
    const n = ctx.series.length || 1;
    return ctx.series.map((s) => {
      const closes = closesOf(s);
      const last = closes[closes.length - 1]!;
      const priorHigh = closes.length > entry ? Math.max(...closes.slice(-entry - 1, -1)) : Number.NaN;
      const priorLow = closes.length > exit ? Math.min(...closes.slice(-exit - 1, -1)) : Number.NaN;
      const long = Number.isFinite(priorHigh) && last > priorHigh;
      const flat = Number.isFinite(priorLow) && last < priorLow;
      return makeSignal(this, s, ctx.generatedAt, long ? 1 / n : 0, `close=${last} priorHigh=${priorHigh} priorLow=${priorLow}${flat ? " exit" : ""}`);
    });
  },
};

/** Absolute + relative momentum: rank by lookback return, hold top-k with positive absolute momentum. */
export const momentumStrategy: Strategy = {
  id: "momentum-abs-rel",
  version: "1.0.0",
  description: "Top-k by lookback return, only if absolute momentum positive (dual momentum).",
  attribution: "Jegadeesh & Titman (1993) cross-sectional momentum; Antonacci dual momentum.",
  params: [
    { name: "lookback", min: 10, max: 500, default: 126 },
    { name: "topK", min: 1, max: 50, default: 3 },
  ],
  generate(ctx) {
    const lookback = Math.round(ctx.params["lookback"]!);
    const topK = Math.round(ctx.params["topK"]!);
    const scored = ctx.series.map((s) => {
      const closes = closesOf(s);
      const past = closes[closes.length - 1 - lookback];
      const last = closes[closes.length - 1]!;
      const mom = past !== undefined && past > 0 ? last / past - 1 : Number.NaN;
      return { s, mom };
    });
    const ranked = [...scored].filter((x) => Number.isFinite(x.mom)).sort((a, b) => b.mom - a.mom);
    const winners = new Set(ranked.slice(0, topK).filter((x) => x.mom > 0).map((x) => x.s.symbol));
    const w = winners.size > 0 ? 1 / winners.size : 0;
    return scored.map(({ s, mom }) =>
      makeSignal(this, s, ctx.generatedAt, winners.has(s.symbol) ? w : 0, `momentum(${lookback})=${mom}`, Number.isFinite(mom) ? mom : undefined),
    );
  },
};

/** Mean reversion: z-score of close vs rolling mean; long oversold, flat otherwise (long-only default). */
export const meanReversionStrategy: Strategy = {
  id: "mean-reversion-zscore",
  version: "1.0.0",
  description: "Long when z-score below -entryZ, scaled by |z|; flat above exitZ. Long-only.",
  attribution: "Statistical mean reversion (OU / z-score literature); cf. Avellaneda & Lee (2010).",
  params: [
    { name: "window", min: 5, max: 250, default: 20 },
    { name: "entryZ", min: 0.5, max: 4, default: 1.5 },
    { name: "exitZ", min: -2, max: 2, default: 0 },
  ],
  generate(ctx) {
    const window = Math.round(ctx.params["window"]!);
    const entryZ = ctx.params["entryZ"]!;
    const n = ctx.series.length || 1;
    return ctx.series.map((s) => {
      const closes = closesOf(s).slice(-window);
      const m = mean(closes);
      const sd = stdev(closes, false);
      const z = sd > 0 ? (closes[closes.length - 1]! - m) / sd : 0;
      const weight = z < -entryZ ? Math.min(1 / n, (Math.abs(z) / (entryZ * 2)) / n + 0.5 / n) : 0;
      return makeSignal(this, s, ctx.generatedAt, weight, `z=${z.toFixed(3)} window=${window}`, z);
    });
  },
};

/** Fixed-target portfolio rebalancing with drift bands. */
export const rebalancingStrategy: Strategy = {
  id: "portfolio-rebalance",
  version: "1.0.0",
  description: "Signals target weights; caller supplies targets via params target0..n is not supported — equal weight default with band metadata in rationale.",
  attribution: "Standard strategic asset allocation rebalancing (drift-band).",
  params: [{ name: "bandPct", min: 0, max: 0.5, default: 0.05 }],
  generate(ctx) {
    const n = ctx.series.length || 1;
    return ctx.series.map((s) =>
      makeSignal(this, s, ctx.generatedAt, 1 / n, `equal-weight target, rebalance band ${ctx.params["bandPct"]}`),
    );
  },
};

/** Pairs / stat-arb (signal-level): spread z-score of log price ratio. Long-only leg emitted; short leg flagged in rationale and weight negative — SENTINEL rejects shorts by default. */
export const pairsStrategy: Strategy = {
  id: "pairs-spread-zscore",
  version: "1.0.0",
  description: "Two-symbol spread z-score; long cheap leg / short rich leg when |z|>entryZ.",
  attribution: "Gatev, Goetzmann & Rouwenhorst (2006) pairs trading, distance method (see methodology).",
  params: [
    { name: "window", min: 10, max: 500, default: 60 },
    { name: "entryZ", min: 0.5, max: 4, default: 2 },
  ],
  generate(ctx) {
    if (ctx.series.length !== 2) throw new QuantError("UNIVERSE_SIZE", "pairs strategy needs exactly 2 series");
    const window = Math.round(ctx.params["window"]!);
    const entryZ = ctx.params["entryZ"]!;
    const [a, b] = ctx.series as [BarSeries, BarSeries];
    const ca = closesOf(a);
    const cb = closesOf(b);
    const len = Math.min(ca.length, cb.length, window);
    const spreads: number[] = [];
    for (let i = 0; i < len; i++) {
      spreads.push(Math.log(ca[ca.length - len + i]! / cb[cb.length - len + i]!));
    }
    const m = mean(spreads);
    const sd = stdev(spreads, false);
    const z = sd > 0 ? (spreads[spreads.length - 1]! - m) / sd : 0;
    // z>0: A rich vs B -> short A, long B. z<-entry: long A, short B.
    const wa = z > entryZ ? -0.5 : z < -entryZ ? 0.5 : 0;
    return [
      makeSignal(this, a, ctx.generatedAt, wa, `spread z=${z.toFixed(3)}`, z),
      makeSignal(this, b, ctx.generatedAt, -wa, `spread z=${z.toFixed(3)}`, z),
    ];
  },
};

export type Regime = "risk_on" | "risk_off" | "neutral";

/** Regime detection from trend + realized volatility of a benchmark series. */
export function detectRegime(benchmark: BarSeries, volWindow = 20, trendWindow = 100): { regime: Regime; realizedVol: number; trendReturn: number } {
  const closes = closesOf(benchmark);
  const rets = returnsOf(closes.slice(-volWindow - 1));
  const realizedVol = stdev(rets) * Math.sqrt(252);
  const past = closes[closes.length - 1 - trendWindow];
  const trendReturn = past !== undefined && past > 0 ? closes[closes.length - 1]! / past - 1 : 0;
  const regime: Regime = trendReturn > 0 && realizedVol < 0.25 ? "risk_on" : trendReturn < 0 || realizedVol > 0.4 ? "risk_off" : "neutral";
  return { regime, realizedVol, trendReturn };
}

export const regimeStrategy: Strategy = {
  id: "regime-gated-trend",
  version: "1.0.0",
  description: "Equal-weight long only in risk_on regime (first series is benchmark); flat in risk_off.",
  attribution: "Regime-conditional allocation (trend + volatility regime literature).",
  params: [
    { name: "volWindow", min: 5, max: 120, default: 20 },
    { name: "trendWindow", min: 20, max: 400, default: 100 },
  ],
  generate(ctx) {
    const bench = ctx.series[0];
    if (!bench) return [];
    const { regime, realizedVol, trendReturn } = detectRegime(
      bench,
      Math.round(ctx.params["volWindow"]!),
      Math.round(ctx.params["trendWindow"]!),
    );
    const n = ctx.series.length;
    const w = regime === "risk_on" ? 1 / n : regime === "neutral" ? 0.5 / n : 0;
    return ctx.series.map((s) =>
      makeSignal(this, s, ctx.generatedAt, w, `regime=${regime} vol=${realizedVol.toFixed(3)} trend=${trendReturn.toFixed(3)}`),
    );
  },
};

export const CORE_STRATEGIES: Strategy[] = [
  trendFollowingStrategy,
  breakoutStrategy,
  momentumStrategy,
  meanReversionStrategy,
  rebalancingStrategy,
  pairsStrategy,
  regimeStrategy,
];
