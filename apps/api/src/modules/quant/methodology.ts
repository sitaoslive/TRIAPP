import type { BarSeries } from "./market-data.js";
import {
  closesOf,
  makeSignal,
  type Strategy,
} from "./strategies.js";
import { QuantError, clamp, mean, returnsOf, stdev } from "./types.js";

/**
 * Reimplementations from published methodology, with attribution.
 * Original code written for TRIAPP; no upstream quant-strategies code copied.
 * Long/short or leveraged constructions are returned as research weights —
 * SENTINEL rejects short/leverage execution by default (see risk.ts).
 */

// --- AQR time-series momentum (Moskowitz, Ooi & Pedersen, 2012) -------------
export function tsmomWeight(closes: readonly number[], lookback = 252, volTarget = 0.1): number {
  if (closes.length <= lookback) return 0;
  const past = closes[closes.length - 1 - lookback]!;
  const sign = Math.sign(closes[closes.length - 1]! / past - 1);
  const vol = stdev(returnsOf(closes.slice(-61))) * Math.sqrt(252);
  if (vol <= 0) return 0;
  return clamp(sign * (volTarget / vol), -1, 1);
}

export const aqrTsmomStrategy: Strategy = {
  id: "aqr-tsmom",
  version: "1.0.0",
  description: "Sign of 12m return, inverse-volatility sized to vol target.",
  attribution: "Moskowitz, Ooi & Pedersen (2012), 'Time Series Momentum', JFE (AQR).",
  params: [
    { name: "lookback", min: 20, max: 500, default: 252 },
    { name: "volTarget", min: 0.01, max: 0.4, default: 0.1 },
  ],
  generate(ctx) {
    const n = ctx.series.length || 1;
    return ctx.series.map((s) => {
      const w = tsmomWeight(closesOf(s), Math.round(ctx.params["lookback"]!), ctx.params["volTarget"]!) / n;
      return makeSignal(this, s, ctx.generatedAt, w, `tsmom weight=${w.toFixed(4)}`);
    });
  },
};

// --- AQR century trend (Hurst, Ooi & Pedersen, 2017) ------------------------
export function centuryTrendWeight(closes: readonly number[], volTarget = 0.1): number {
  const horizons = [21, 63, 252];
  const signs = horizons
    .filter((h) => closes.length > h)
    .map((h) => Math.sign(closes[closes.length - 1]! / closes[closes.length - 1 - h]! - 1));
  if (signs.length === 0) return 0;
  const vol = stdev(returnsOf(closes.slice(-61))) * Math.sqrt(252);
  if (vol <= 0) return 0;
  return clamp(mean(signs) * (volTarget / vol), -1, 1);
}

export const aqrCenturyTrendStrategy: Strategy = {
  id: "aqr-century-trend",
  version: "1.0.0",
  description: "Equal blend of 1/3/12-month trend signs, vol-targeted.",
  attribution: "Hurst, Ooi & Pedersen (2017), 'A Century of Evidence on Trend-Following Investing' (AQR).",
  params: [{ name: "volTarget", min: 0.01, max: 0.4, default: 0.1 }],
  generate(ctx) {
    const n = ctx.series.length || 1;
    return ctx.series.map((s) => {
      const w = centuryTrendWeight(closesOf(s), ctx.params["volTarget"]!) / n;
      return makeSignal(this, s, ctx.generatedAt, w, `century-trend weight=${w.toFixed(4)}`);
    });
  },
};

// --- Cross-sectional momentum rank (Asness, Moskowitz & Pedersen, 2013) -----
export function momentumRankWeights(momenta: readonly number[]): number[] {
  const n = momenta.length;
  if (n === 0) return [];
  const order = momenta.map((m, i) => ({ m, i })).sort((a, b) => a.m - b.m);
  const weights = new Array<number>(n).fill(0);
  order.forEach(({ i }, rank) => {
    weights[i] = (rank + 1 - (n + 1) / 2) / n; // rank-weighted, sums ~0
  });
  const gross = weights.reduce((a, w) => a + Math.abs(w), 0);
  return gross > 0 ? weights.map((w) => w / gross) : weights;
}

// --- Betting against beta (Frazzini & Pedersen, 2014) -----------------------
export function bettingAgainstBetaWeights(betas: readonly number[], cap = 0.5): number[] {
  const n = betas.length;
  if (n < 2) return betas.map(() => 0);
  const sorted = betas.map((b, i) => ({ b, i })).sort((a, b) => a.b - b.b);
  const half = Math.floor(n / 2);
  const weights = new Array<number>(n).fill(0);
  // Long low-beta scaled by 1/beta, short high-beta scaled by 1/beta (research weights).
  for (const { b, i } of sorted.slice(0, half)) weights[i] = clamp(0.5 / half / Math.max(b, 0.1), 0, cap);
  for (const { b, i } of sorted.slice(n - half)) weights[i] = -clamp(0.5 / half / Math.max(b, 0.1), 0, cap);
  return weights;
}

export function estimateBeta(assetReturns: readonly number[], marketReturns: readonly number[]): number {
  const len = Math.min(assetReturns.length, marketReturns.length);
  if (len < 3) return 1;
  const a = assetReturns.slice(-len);
  const m = marketReturns.slice(-len);
  const ma = mean(a);
  const mm = mean(m);
  let cov = 0;
  let varM = 0;
  for (let i = 0; i < len; i++) {
    cov += (a[i]! - ma) * (m[i]! - mm);
    varM += (m[i]! - mm) ** 2;
  }
  return varM > 0 ? cov / varM : 1;
}

// --- Currency carry (Koijen, Moskowitz, Pedersen & Vrugt, 2018) -------------
export function carryWeights(carries: readonly number[]): number[] {
  const n = carries.length;
  if (n < 2) return carries.map(() => 0);
  const order = carries.map((c, i) => ({ c, i })).sort((a, b) => a.c - b.c);
  const half = Math.floor(n / 2);
  const weights = new Array<number>(n).fill(0);
  for (const { i } of order.slice(n - half)) weights[i] = 0.5 / half; // long high carry
  for (const { i } of order.slice(0, half)) weights[i] = -0.5 / half; // short low carry
  return weights;
}

// --- Bridgewater All Weather (risk parity across four environments) ---------
export const ALL_WEATHER_BUCKETS = ["growth_up", "growth_down", "inflation_up", "inflation_down"] as const;
/** Inverse-volatility weights so each bucket contributes ~equal risk. */
export function allWeatherWeights(bucketVols: readonly number[]): number[] {
  const inv = bucketVols.map((v) => (v > 0 ? 1 / v : 0));
  const total = inv.reduce((a, b) => a + b, 0);
  return total > 0 ? inv.map((x) => x / total) : bucketVols.map(() => 0);
}

export const allWeatherStrategy: Strategy = {
  id: "bridgewater-all-weather",
  version: "1.0.0",
  description: "Inverse-volatility (risk-parity) weights across supplied asset buckets.",
  attribution: "Bridgewater All Weather: equal risk across growth/inflation environments (published description).",
  params: [{ name: "volWindow", min: 10, max: 500, default: 63 }],
  generate(ctx) {
    const w = Math.round(ctx.params["volWindow"]!);
    const vols = ctx.series.map((s) => stdev(returnsOf(closesOf(s).slice(-w - 1))) * Math.sqrt(252));
    const weights = allWeatherWeights(vols);
    return ctx.series.map((s, i) =>
      makeSignal(this, s, ctx.generatedAt, weights[i]!, `risk-parity vol=${vols[i]!.toFixed(3)}`),
    );
  },
};

// --- Turtle trading (Dennis & Eckhardt rules, published) --------------------
export function trueRange(high: number, low: number, prevClose: number): number {
  return Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
}
export function turtleN(series: BarSeries, window = 20): number {
  const bars = series.bars;
  if (bars.length < 2) return 0;
  const trs: number[] = [];
  for (let i = Math.max(1, bars.length - window); i < bars.length; i++) {
    trs.push(trueRange(bars[i]!.high, bars[i]!.low, bars[i - 1]!.close));
  }
  return mean(trs);
}
/** Unit size: 1% of account per 1N move. */
export function turtleUnitSize(accountEquity: number, n: number, price: number, riskPct = 0.01): number {
  if (n <= 0 || price <= 0 || accountEquity <= 0) return 0;
  return Math.floor((riskPct * accountEquity) / n);
}
export function turtleStop(entryPrice: number, n: number, direction: "long" | "short" = "long"): number {
  return direction === "long" ? entryPrice - 2 * n : entryPrice + 2 * n;
}

export const turtleStrategy: Strategy = {
  id: "turtle-trading",
  version: "1.0.0",
  description: "System-2 style 55-bar breakout long, 20-bar exit; N reported in rationale.",
  attribution: "Original Turtle rules (Dennis & Eckhardt), published rules document.",
  params: [
    { name: "entryWindow", min: 10, max: 250, default: 55 },
    { name: "exitWindow", min: 5, max: 125, default: 20 },
  ],
  generate(ctx) {
    const entry = Math.round(ctx.params["entryWindow"]!);
    const exit = Math.round(ctx.params["exitWindow"]!);
    const count = ctx.series.length || 1;
    return ctx.series.map((s) => {
      const closes = closesOf(s);
      const last = closes[closes.length - 1]!;
      const priorHigh = closes.length > entry ? Math.max(...closes.slice(-entry - 1, -1)) : Number.NaN;
      const priorLow = closes.length > exit ? Math.min(...closes.slice(-exit - 1, -1)) : Number.NaN;
      const long = Number.isFinite(priorHigh) && last > priorHigh;
      const n = turtleN(s);
      return makeSignal(
        this, s, ctx.generatedAt, long ? 1 / count : 0,
        `close=${last} priorHigh=${priorHigh} priorLow=${priorLow} N=${n.toFixed(4)} stop2N=${turtleStop(last, n).toFixed(4)}`,
      );
    });
  },
};

// --- Thorp / Kelly sizing, capped -------------------------------------------
/** Kelly fraction f* = p - (1-p)/b, fractional and hard-capped. Never negative. */
export function kellyFraction(winProb: number, payoffRatio: number, fraction = 0.5, cap = 0.1): number {
  if (!(winProb > 0 && winProb < 1) || !(payoffRatio > 0)) {
    throw new QuantError("KELLY_INPUT", "winProb in (0,1) and payoffRatio > 0 required");
  }
  const full = winProb - (1 - winProb) / payoffRatio;
  return clamp(full * clamp(fraction, 0, 1), 0, clamp(cap, 0, 1));
}

// --- Gatev pairs: distance method -------------------------------------------
export function normalizedPricePath(closes: readonly number[]): number[] {
  const first = closes[0];
  if (first === undefined || first <= 0) return [];
  return closes.map((c) => c / first);
}
export function pairDistance(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return Number.POSITIVE_INFINITY;
  const na = normalizedPricePath(a.slice(-len));
  const nb = normalizedPricePath(b.slice(-len));
  let ss = 0;
  for (let i = 0; i < len; i++) ss += (na[i]! - nb[i]!) ** 2;
  return Math.sqrt(ss);
}
export function selectClosestPairs(
  universe: ReadonlyArray<{ symbol: string; closes: readonly number[] }>,
  topK = 5,
): Array<{ a: string; b: string; distance: number }> {
  const pairs: Array<{ a: string; b: string; distance: number }> = [];
  for (let i = 0; i < universe.length; i++) {
    for (let j = i + 1; j < universe.length; j++) {
      pairs.push({
        a: universe[i]!.symbol,
        b: universe[j]!.symbol,
        distance: pairDistance(universe[i]!.closes, universe[j]!.closes),
      });
    }
  }
  return pairs.sort((x, y) => x.distance - y.distance).slice(0, topK);
}

// --- Avellaneda & Lee stat-arb s-score --------------------------------------
/** OU-style s-score of cumulative residuals: (X - mean)/sd. Entry |s|>1.25 in paper. */
export function statArbSScore(residualReturns: readonly number[]): number {
  if (residualReturns.length < 5) return 0;
  const cumulative: number[] = [];
  let acc = 0;
  for (const r of residualReturns) {
    acc += r;
    cumulative.push(acc);
  }
  const m = mean(cumulative);
  const sd = stdev(cumulative, false);
  return sd > 0 ? (cumulative[cumulative.length - 1]! - m) / sd : 0;
}
export function statArbSignal(sScore: number, entry = 1.25, exit = 0.5): "long" | "short" | "flat" {
  if (sScore < -entry) return "long";
  if (sScore > entry) return "short";
  if (Math.abs(sScore) < exit) return "flat";
  return "flat";
}

// --- Fama-French factors -----------------------------------------------------
export interface FactorRow { market: number; smb: number; hml: number }
/** OLS exposure of asset excess returns to MKT/SMB/HML via normal equations. */
export function famaFrenchExposures(
  assetExcess: readonly number[],
  factors: readonly FactorRow[],
): { alpha: number; betaMarket: number; betaSmb: number; betaHml: number; rSquared: number } {
  const len = Math.min(assetExcess.length, factors.length);
  if (len < 10) throw new QuantError("FF_INPUT", "need >=10 observations");
  const y = assetExcess.slice(-len);
  const X: number[][] = factors.slice(-len).map((f) => [1, f.market, f.smb, f.hml]);
  const k = 4;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty = new Array<number>(k).fill(0);
  for (let i = 0; i < len; i++) {
    for (let a = 0; a < k; a++) {
      xty[a]! += X[i]![a]! * y[i]!;
      for (let b = 0; b < k; b++) xtx[a]![b]! += X[i]![a]! * X[i]![b]!;
    }
  }
  const beta = solveLinear(xtx, xty);
  const yMean = mean(y);
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < len; i++) {
    const fit = X[i]!.reduce((acc, x, j) => acc + x * beta[j]!, 0);
    ssRes += (y[i]! - fit) ** 2;
    ssTot += (y[i]! - yMean) ** 2;
  }
  return {
    alpha: beta[0]!, betaMarket: beta[1]!, betaSmb: beta[2]!, betaHml: beta[3]!,
    rSquared: ssTot > 0 ? 1 - ssRes / ssTot : 0,
  };
}

export function solveLinear(Ain: number[][], bin: number[]): number[] {
  const n = bin.length;
  const A = Ain.map((row) => [...row]);
  const b = [...bin];
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r]![col]!) > Math.abs(A[pivot]![col]!)) pivot = r;
    if (Math.abs(A[pivot]![col]!) < 1e-12) throw new QuantError("SINGULAR", "singular matrix");
    [A[col], A[pivot]] = [A[pivot]!, A[col]!];
    [b[col], b[pivot]] = [b[pivot]!, b[col]!];
    for (let r = col + 1; r < n; r++) {
      const factor = A[r]![col]! / A[col]![col]!;
      for (let c = col; c < n; c++) A[r]![c]! -= factor * A[col]![c]!;
      b[r]! -= factor * b[col]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let acc = b[r]!;
    for (let c = r + 1; c < n; c++) acc -= A[r]![c]! * x[c]!;
    x[r] = acc / A[r]![r]!;
  }
  return x;
}

// --- Variance risk premium (Bollerslev, Tauchen & Zhou, 2009) ---------------
export function varianceRiskPremium(impliedVol: number, realizedVol: number): number {
  return impliedVol ** 2 - realizedVol ** 2;
}
export function vrpSignal(impliedVol: number, realizedVol: number): "risk_on" | "risk_off" | "neutral" {
  const vrp = varianceRiskPremium(impliedVol, realizedVol);
  if (vrp > 0.02) return "risk_on";
  if (vrp < 0) return "risk_off";
  return "neutral";
}

// --- Almgren-Chriss optimal execution ---------------------------------------
export interface ExecutionSlice { step: number; shares: number; cumulative: number }
/**
 * Almgren-Chriss trajectory: x(t) = X * sinh(kappa*(T-t))/sinh(kappa*T).
 * kappa rises with risk aversion; kappa->0 gives TWAP (linear).
 */
export function almgrenChrissSchedule(
  totalShares: number,
  steps: number,
  kappa = 0,
): ExecutionSlice[] {
  if (!(totalShares > 0) || !Number.isInteger(steps) || steps < 1) {
    throw new QuantError("AC_INPUT", "totalShares > 0 and integer steps >= 1 required");
  }
  const remaining = (t: number): number => {
    if (kappa <= 1e-9) return totalShares * (1 - t / steps);
    return (totalShares * Math.sinh(kappa * (steps - t))) / Math.sinh(kappa * steps);
  };
  const slices: ExecutionSlice[] = [];
  let cumulative = 0;
  for (let step = 1; step <= steps; step++) {
    const shares = remaining(step - 1) - remaining(step);
    cumulative += shares;
    slices.push({ step, shares, cumulative });
  }
  return slices;
}

// --- WorldQuant 101 alphas: documented subset (Kakushadze, 2016) ------------
export function crossSectionalRank(values: readonly number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length).fill(0);
  order.forEach(({ i }, r) => {
    ranks[i] = values.length > 1 ? r / (values.length - 1) : 0.5;
  });
  return ranks;
}
export function correlation(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len < 3) return 0;
  const x = a.slice(-len);
  const y = b.slice(-len);
  const mx = mean(x);
  const my = mean(y);
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < len; i++) {
    cov += (x[i]! - mx) * (y[i]! - my);
    vx += (x[i]! - mx) ** 2;
    vy += (y[i]! - my) ** 2;
  }
  return vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : 0;
}
/** Alpha#6: -correlation(open, volume, 10). */
export function alpha6(series: BarSeries, window = 10): number {
  const bars = series.bars.slice(-window);
  return -correlation(bars.map((b) => b.open), bars.map((b) => b.volume));
}
/** Alpha#12: sign(delta(volume,1)) * (-delta(close,1)). */
export function alpha12(series: BarSeries): number {
  const bars = series.bars;
  if (bars.length < 2) return 0;
  const last = bars[bars.length - 1]!;
  const prev = bars[bars.length - 2]!;
  return Math.sign(last.volume - prev.volume) * -(last.close - prev.close);
}
/** Alpha#41: sqrt(high*low) - vwap (vwap approximated by typical price here, labelled). */
export function alpha41(series: BarSeries): number {
  const last = series.bars[series.bars.length - 1];
  if (!last) return 0;
  const typical = (last.high + last.low + last.close) / 3;
  return Math.sqrt(last.high * last.low) - typical;
}
/** Alpha#101: (close-open)/((high-low)+0.001). */
export function alpha101(series: BarSeries): number {
  const last = series.bars[series.bars.length - 1];
  if (!last) return 0;
  return (last.close - last.open) / (last.high - last.low + 0.001);
}

export const worldQuantSubsetStrategy: Strategy = {
  id: "worldquant-alpha-subset",
  version: "1.0.0",
  description: "Composite of documented alphas #6/#12/#41/#101, cross-sectionally ranked, long top half.",
  attribution: "Kakushadze (2016), '101 Formulaic Alphas' (WorldQuant), arXiv:1601.00991 — subset only.",
  params: [{ name: "topFraction", min: 0.1, max: 0.9, default: 0.5 }],
  generate(ctx) {
    const raw = ctx.series.map((s) => alpha6(s) + Math.sign(alpha12(s)) * 0.1 + alpha101(s));
    const ranks = crossSectionalRank(raw);
    const threshold = 1 - ctx.params["topFraction"]!;
    const winners = ranks.filter((r) => r >= threshold).length || 1;
    return ctx.series.map((s, i) =>
      makeSignal(this, s, ctx.generatedAt, ranks[i]! >= threshold ? 1 / winners : 0,
        `wq-subset rank=${ranks[i]!.toFixed(3)} a6=${alpha6(s).toFixed(3)} a101=${alpha101(s).toFixed(3)}`, raw[i]),
    );
  },
};

export const METHODOLOGY_STRATEGIES: Strategy[] = [
  aqrTsmomStrategy,
  aqrCenturyTrendStrategy,
  allWeatherStrategy,
  turtleStrategy,
  worldQuantSubsetStrategy,
];
