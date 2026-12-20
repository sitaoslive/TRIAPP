import { sharpeRatio, sortinoRatio, type TradeRecord } from "./analytics.js";
import { QuantError, mean, returnsOf, stdev } from "./types.js";

/**
 * TRINITY QUANT §11 — full performance analytics.
 *
 * Extends analytics.ts (which provides the compact PerformanceReport) with a
 * complete, assumption-documented metric set computed from a supplied equity
 * curve + trades. Every metric is a `Metric`: either a finite value or
 * `null` with an explicit reason — NaN/Infinity never leak to callers.
 *
 * Separation discipline (by API design, not convention):
 *  - Every report is tagged backtested | paper | shadow | live.
 *  - Aggregating reports with different tags throws; combining any simulated
 *    tag (backtested/paper/shadow) with live — or with anything labelled
 *    revenue — is rejected. Simulated results are never live results and
 *    never revenue; deposits/withdrawals are not P&L (see reporting.ts).
 *  - Nothing here promises or fabricates returns: metrics describe only the
 *    supplied series, under the stated assumptions.
 */

export type ResultTag = "backtested" | "paper" | "shadow" | "live";
export const RESULT_TAGS: readonly ResultTag[] = ["backtested", "paper", "shadow", "live"];

export function isSimulatedTag(tag: ResultTag): boolean {
  return tag !== "live";
}

/** A metric value, or null + reason when it is not meaningfully defined. */
export interface Metric {
  value: number | null;
  /** Why value is null; null when value is present. */
  reason: string | null;
  /** Documented assumptions behind this metric. */
  assumptions: string;
}

function metric(value: number, assumptions: string): Metric {
  if (!Number.isFinite(value)) {
    return { value: null, reason: "computed value was not finite; reported as unavailable rather than leaking NaN/Infinity", assumptions };
  }
  return { value, reason: null, assumptions };
}

function unavailable(reason: string, assumptions: string): Metric {
  return { value: null, reason, assumptions };
}

export interface PerfPosition {
  symbol: string;
  /** Signed market value (currency units). */
  marketValue: number;
}

export interface PerformanceInput {
  tag: ResultTag;
  /** Equity per period, chronological. Must already be flow-adjusted:
   *  deposits/withdrawals must not appear as equity jumps (they are not P&L). */
  equityCurve: readonly number[];
  /** Optional ISO timestamps aligned with equityCurve (for span/recovery dates). */
  timestamps?: readonly string[];
  trades?: readonly TradeRecord[];
  /** Defaults to equityCurve[0]. */
  startingCapital?: number;
  /** Supplied realized P&L; otherwise derived from trades when present. */
  realizedPnl?: number;
  /** Supplied unrealized P&L; otherwise total P&L minus realized. */
  unrealizedPnl?: number;
  /** Gross exposure (gross market value / equity) per period. */
  exposures?: readonly number[];
  /** Open positions for risk concentration (HHI). Falls back to trade notional by symbol. */
  positions?: readonly PerfPosition[];
  /** Benchmark equity curve aligned period-for-period with equityCurve. */
  benchmarkEquityCurve?: readonly number[];
  periodsPerYear?: number;
  /** Annual risk-free rate as a fraction (default 0). */
  riskFreeAnnualRate?: number;
  /** Minimum return observations before annualizing (default 60). */
  minPeriodsForAnnualization?: number;
  /** VaR/CVaR confidence in (0,1), default 0.95. */
  varConfidence?: number;
}

export interface DrawdownProfile {
  maxDrawdown: Metric;
  peakIndex: number | null;
  troughIndex: number | null;
  /** Periods from trough until equity first reaches the prior peak again. */
  recoveryPeriods: Metric;
  /** Periods from peak to recovery (or to end of series if unrecovered). */
  underwaterPeriods: Metric;
  recovered: boolean;
}

export interface BenchmarkRelative {
  benchmarkReturn: Metric;
  excessReturn: Metric;
  alphaAnnualized: Metric;
  beta: Metric;
  trackingError: Metric;
  informationRatio: Metric;
  correlation: Metric;
}

export interface TailRisk {
  confidence: number;
  /** Historical VaR as a positive loss fraction per period. */
  valueAtRisk: Metric;
  /** Historical CVaR (expected shortfall) as a positive loss fraction per period. */
  conditionalValueAtRisk: Metric;
  observations: number;
}

export interface FullPerformanceReport {
  tag: ResultTag;
  simulated: boolean;
  periods: number;
  startingCapital: Metric;
  endingEquity: Metric;
  realizedPnl: Metric;
  unrealizedPnl: Metric;
  netReturn: Metric;
  annualizedReturn: Metric;
  volatility: Metric;
  drawdown: DrawdownProfile;
  sharpe: Metric;
  sortino: Metric;
  calmar: Metric;
  profitFactor: Metric;
  winRate: Metric;
  avgGain: Metric;
  avgLoss: Metric;
  payoffRatio: Metric;
  avgExposure: Metric;
  maxExposure: Metric;
  turnover: Metric;
  tradingCosts: Metric;
  tradingCostsPctOfAvgEquity: Metric;
  tradeCount: number;
  benchmark: BenchmarkRelative;
  /** Herfindahl-Hirschman concentration in [0,1]; 1 = single-name. */
  riskConcentrationHhi: Metric;
  effectivePositions: Metric;
  tailRisk: TailRisk;
  assumptions: string[];
  disclaimer: string;
}

const DISCLAIMER =
  "Descriptive statistics over the supplied series only. Backtested/paper/shadow results are simulated, " +
  "are not live results and are not revenue, and do not promise future returns.";

function assertFiniteSeries(name: string, xs: readonly number[]): void {
  for (const x of xs) {
    if (!Number.isFinite(x)) throw new QuantError("PERF_INPUT", `${name} must contain only finite numbers`);
  }
}

/** Drawdown depth, peak/trough location and recovery time for an equity curve. */
export function drawdownProfile(equity: readonly number[]): DrawdownProfile {
  const assumptions =
    "Peak-to-trough decline of the supplied equity curve; recovery = first later period reaching the prior peak. " +
    "Intra-period drawdowns are invisible at this sampling frequency.";
  if (equity.length < 2) {
    const reason = "need at least 2 equity points";
    return {
      maxDrawdown: unavailable(reason, assumptions),
      peakIndex: null,
      troughIndex: null,
      recoveryPeriods: unavailable(reason, assumptions),
      underwaterPeriods: unavailable(reason, assumptions),
      recovered: false,
    };
  }
  let peak = equity[0]!;
  let peakIdx = 0;
  let worst = 0;
  let worstPeakIdx = 0;
  let worstTroughIdx = 0;
  for (let i = 0; i < equity.length; i++) {
    const e = equity[i]!;
    if (e > peak) {
      peak = e;
      peakIdx = i;
    }
    if (peak > 0) {
      const dd = e / peak - 1;
      if (dd < worst) {
        worst = dd;
        worstPeakIdx = peakIdx;
        worstTroughIdx = i;
      }
    }
  }
  if (worst === 0) {
    return {
      maxDrawdown: metric(0, assumptions),
      peakIndex: null,
      troughIndex: null,
      recoveryPeriods: unavailable("no drawdown occurred, so recovery time is undefined", assumptions),
      underwaterPeriods: metric(0, assumptions),
      recovered: true,
    };
  }
  const peakValue = equity[worstPeakIdx]!;
  let recoveryIdx: number | null = null;
  for (let i = worstTroughIdx + 1; i < equity.length; i++) {
    if (equity[i]! >= peakValue) {
      recoveryIdx = i;
      break;
    }
  }
  return {
    maxDrawdown: metric(worst, assumptions),
    peakIndex: worstPeakIdx,
    troughIndex: worstTroughIdx,
    recoveryPeriods:
      recoveryIdx === null
        ? unavailable("equity had not recovered to the prior peak by the end of the supplied series", assumptions)
        : metric(recoveryIdx - worstTroughIdx, assumptions),
    underwaterPeriods: metric((recoveryIdx ?? equity.length - 1) - worstPeakIdx, assumptions),
    recovered: recoveryIdx !== null,
  };
}

/** HHI over absolute weights; weights are normalized internally. Null if no weight. */
export function herfindahlIndex(weights: readonly number[]): number | null {
  const abs = weights.map((w) => Math.abs(w)).filter((w) => Number.isFinite(w));
  const total = abs.reduce((a, w) => a + w, 0);
  if (total <= 0) return null;
  return abs.reduce((a, w) => a + (w / total) ** 2, 0);
}

/**
 * Historical (empirical) VaR/CVaR per period, reported as positive loss
 * fractions. Quantile uses linear interpolation between closest ranks;
 * CVaR is the mean loss among returns at or below the VaR return threshold.
 * Assumes the supplied return distribution is representative — it is a
 * backward-looking estimate, not a bound on future loss.
 */
export function historicalVarCvar(
  returns: readonly number[],
  confidence = 0.95,
): { varLoss: number | null; cvarLoss: number | null; reason: string | null } {
  if (!(confidence > 0 && confidence < 1)) {
    throw new QuantError("PERF_INPUT", "varConfidence must be in (0, 1)");
  }
  const minObs = 20;
  if (returns.length < minObs) {
    return {
      varLoss: null,
      cvarLoss: null,
      reason: `historical VaR/CVaR needs at least ${minObs} return observations (got ${returns.length}); a tail estimate from fewer points would be fabricated precision`,
    };
  }
  const sorted = [...returns].sort((a, b) => a - b);
  const tailProb = 1 - confidence;
  const pos = tailProb * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  const threshold = sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
  const tail = sorted.filter((r) => r <= threshold);
  const cvarReturn = tail.length > 0 ? mean(tail) : threshold;
  return { varLoss: -threshold, cvarLoss: -cvarReturn, reason: null };
}

/** Alpha/beta/tracking-error/information-ratio vs a benchmark return series. */
export function benchmarkRelative(
  strategyReturns: readonly number[],
  benchmarkReturns: readonly number[],
  periodsPerYear = 252,
  riskFreePerPeriod = 0,
): BenchmarkRelative {
  const a =
    "OLS of strategy excess returns on benchmark excess returns over aligned periods; " +
    "alpha annualized arithmetically (per-period alpha x periodsPerYear); tracking error = stdev(active returns) x sqrt(periodsPerYear).";
  const n = Math.min(strategyReturns.length, benchmarkReturns.length);
  const benchTotal =
    benchmarkReturns.length > 0
      ? benchmarkReturns.reduce((acc, r) => acc * (1 + r), 1) - 1
      : null;
  const stratTotal =
    strategyReturns.length > 0 ? strategyReturns.reduce((acc, r) => acc * (1 + r), 1) - 1 : null;
  if (n < 3 || strategyReturns.length !== benchmarkReturns.length) {
    const reason =
      strategyReturns.length !== benchmarkReturns.length
        ? `benchmark series length (${benchmarkReturns.length}) does not align with strategy series (${strategyReturns.length}); refusing to misalign periods`
        : "need at least 3 aligned return observations";
    return {
      benchmarkReturn: benchTotal === null ? unavailable(reason, a) : metric(benchTotal, a),
      excessReturn: unavailable(reason, a),
      alphaAnnualized: unavailable(reason, a),
      beta: unavailable(reason, a),
      trackingError: unavailable(reason, a),
      informationRatio: unavailable(reason, a),
      correlation: unavailable(reason, a),
    };
  }
  const s = strategyReturns.map((r) => r - riskFreePerPeriod);
  const b = benchmarkReturns.map((r) => r - riskFreePerPeriod);
  const ms = mean(s);
  const mb = mean(b);
  let cov = 0;
  let varB = 0;
  let varS = 0;
  for (let i = 0; i < n; i++) {
    cov += (s[i]! - ms) * (b[i]! - mb);
    varB += (b[i]! - mb) ** 2;
    varS += (s[i]! - ms) ** 2;
  }
  const active = strategyReturns.map((r, i) => r - benchmarkReturns[i]!);
  const activeSd = stdev(active);
  const beta = varB > 1e-24 ? cov / varB : null;
  const alphaPerPeriod = beta === null ? null : ms - beta * mb;
  return {
    benchmarkReturn: benchTotal === null ? unavailable("no benchmark returns", a) : metric(benchTotal, a),
    excessReturn:
      stratTotal === null || benchTotal === null
        ? unavailable("missing return series", a)
        : metric(stratTotal - benchTotal, a),
    alphaAnnualized:
      alphaPerPeriod === null
        ? unavailable("benchmark variance is zero, so beta/alpha are undefined", a)
        : metric(alphaPerPeriod * periodsPerYear, a),
    beta: beta === null ? unavailable("benchmark variance is zero, so beta is undefined", a) : metric(beta, a),
    trackingError: metric(activeSd * Math.sqrt(periodsPerYear), a),
    informationRatio:
      activeSd > 1e-12
        ? metric((mean(active) / activeSd) * Math.sqrt(periodsPerYear), a)
        : unavailable("active returns have zero dispersion, so the information ratio is undefined", a),
    correlation:
      varB > 1e-24 && varS > 1e-24
        ? metric(cov / Math.sqrt(varB * varS), a)
        : unavailable("zero variance in strategy or benchmark returns", a),
  };
}

export function analyzeFullPerformance(input: PerformanceInput): FullPerformanceReport {
  if (!RESULT_TAGS.includes(input.tag)) {
    throw new QuantError(
      "PERF_TAG",
      `unknown result tag ${String(input.tag)}; results must be tagged backtested|paper|shadow|live (revenue is a ledger concept, not a performance tag)`,
    );
  }
  const equity = input.equityCurve;
  if (equity.length === 0) throw new QuantError("PERF_INPUT", "equityCurve must not be empty");
  assertFiniteSeries("equityCurve", equity);
  const ppy = input.periodsPerYear ?? 252;
  if (!(ppy > 0)) throw new QuantError("PERF_INPUT", "periodsPerYear must be > 0");
  const rfAnnual = input.riskFreeAnnualRate ?? 0;
  const rfPerPeriod = rfAnnual / ppy;
  const trades = input.trades ?? [];
  for (const t of trades) {
    if (!Number.isFinite(t.pnl) || !Number.isFinite(t.costs) || !Number.isFinite(t.notional)) {
      throw new QuantError("PERF_INPUT", "trade pnl/costs/notional must be finite");
    }
  }
  if (input.timestamps && input.timestamps.length !== equity.length) {
    throw new QuantError("PERF_INPUT", "timestamps must align with equityCurve");
  }

  const start = input.startingCapital ?? equity[0]!;
  const end = equity[equity.length - 1]!;
  const nonPositiveEquity = equity.some((e) => e <= 0);
  const rets = nonPositiveEquity ? [] : returnsOf(equity);
  const returnReason = nonPositiveEquity
    ? "equity curve contains a non-positive value; period returns are undefined from that point"
    : equity.length < 2
      ? "need at least 2 equity points to compute returns"
      : null;

  const capitalAssumptions = "Currency units of the supplied curve; curve assumed flow-adjusted (deposits/withdrawals excluded, they are not P&L).";
  const totalPnl = end - start;

  let realized: Metric;
  let unrealized: Metric;
  const pnlAssumptions =
    "Realized = supplied value, else sum of supplied trade P&L; unrealized = supplied value, else total P&L (ending-starting, flow-adjusted) minus realized.";
  if (input.realizedPnl !== undefined || trades.length > 0) {
    const realizedValue = input.realizedPnl ?? trades.reduce((a, t) => a + t.pnl, 0);
    realized = metric(realizedValue, pnlAssumptions);
    unrealized = metric(input.unrealizedPnl ?? totalPnl - realizedValue, pnlAssumptions);
  } else if (input.unrealizedPnl !== undefined) {
    unrealized = metric(input.unrealizedPnl, pnlAssumptions);
    realized = metric(totalPnl - input.unrealizedPnl, pnlAssumptions);
  } else {
    const reason = "no trades and no supplied realized/unrealized split; total P&L is known but its split is not";
    realized = unavailable(reason, pnlAssumptions);
    unrealized = unavailable(reason, pnlAssumptions);
  }

  const netReturn: Metric =
    start > 0
      ? metric(end / start - 1, "Ending equity / starting capital - 1 over the whole supplied period; not annualized.")
      : unavailable("starting capital is not positive", "Ending/starting - 1.");

  const minAnnualize = input.minPeriodsForAnnualization ?? 60;
  let years: number | null = null;
  if (input.timestamps && input.timestamps.length >= 2) {
    const spanMs = Date.parse(input.timestamps[input.timestamps.length - 1]!) - Date.parse(input.timestamps[0]!);
    if (Number.isFinite(spanMs) && spanMs > 0) years = spanMs / (365.25 * 24 * 3600 * 1000);
  }
  if (years === null && rets.length > 0) years = rets.length / ppy;
  const annualizedAssumptions =
    `Geometric annualization (1+netReturn)^(1/years)-1; only reported with >= ${minAnnualize} return observations ` +
    "because annualizing a short window manufactures a misleading rate.";
  const annualizedReturn: Metric =
    returnReason !== null
      ? unavailable(returnReason, annualizedAssumptions)
      : rets.length < minAnnualize
        ? unavailable(
            `only ${rets.length} return observations (< ${minAnnualize}); annualized return would not be meaningful`,
            annualizedAssumptions,
          )
        : netReturn.value === null || years === null || years <= 0 || netReturn.value <= -1
          ? unavailable("net return or elapsed years not usable for annualization", annualizedAssumptions)
          : metric((1 + netReturn.value) ** (1 / years) - 1, annualizedAssumptions);

  const volAssumptions = `Sample stdev of period returns x sqrt(${ppy}); assumes roughly iid period returns.`;
  const volatility: Metric =
    returnReason !== null
      ? unavailable(returnReason, volAssumptions)
      : rets.length < 2
        ? unavailable("need at least 2 return observations", volAssumptions)
        : metric(stdev(rets) * Math.sqrt(ppy), volAssumptions);

  const drawdown = drawdownProfile(equity);
  // Epsilon guard: floating-point dust on a constant-growth curve must not
  // manufacture an astronomical Sharpe from ~1e-17 dispersion.
  const EPS = 1e-12;
  const sd = rets.length >= 2 ? stdev(rets) : 0;
  const sharpeAssumptions = `Mean excess return / sample stdev x sqrt(${ppy}); risk-free ${rfAnnual}/yr; assumes iid returns and penalizes upside volatility too.`;
  const sharpe: Metric =
    returnReason !== null
      ? unavailable(returnReason, sharpeAssumptions)
      : sd <= EPS
        ? unavailable("return dispersion is zero, so Sharpe is undefined (not zero, not infinite)", sharpeAssumptions)
        : metric(sharpeRatio(rets, ppy, rfPerPeriod), sharpeAssumptions);

  const downside = Math.sqrt(mean(rets.map((r) => Math.min(0, r - rfPerPeriod) ** 2)));
  const sortinoAssumptions = `Mean excess return / downside deviation (target = risk-free per period) x sqrt(${ppy}).`;
  const sortino: Metric =
    returnReason !== null
      ? unavailable(returnReason, sortinoAssumptions)
      : downside <= EPS
        ? unavailable("no downside deviation in the supplied series, so Sortino is undefined", sortinoAssumptions)
        : metric(sortinoRatio(rets, ppy, rfPerPeriod), sortinoAssumptions);

  const calmarAssumptions = "Annualized return / |max drawdown|; inherits the annualization guard.";
  const calmar: Metric =
    annualizedReturn.value === null
      ? unavailable(`annualized return unavailable: ${annualizedReturn.reason ?? "unknown"}`, calmarAssumptions)
      : drawdown.maxDrawdown.value === null || drawdown.maxDrawdown.value === 0
        ? unavailable("max drawdown is zero or unavailable, so Calmar is undefined", calmarAssumptions)
        : metric(annualizedReturn.value / Math.abs(drawdown.maxDrawdown.value), calmarAssumptions);

  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl < 0);
  const grossProfit = wins.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((a, t) => a + t.pnl, 0));
  const tradeAssumptions = "Over supplied closed-trade records as given; open positions are not trades.";
  const profitFactor: Metric =
    trades.length === 0
      ? unavailable("no trades supplied", tradeAssumptions)
      : grossLoss <= 0
        ? unavailable("no losing trades supplied, so profit factor is undefined (not infinite)", tradeAssumptions)
        : metric(grossProfit / grossLoss, tradeAssumptions);
  const winRate: Metric =
    trades.length === 0 ? unavailable("no trades supplied", tradeAssumptions) : metric(wins.length / trades.length, tradeAssumptions);
  const avgGain: Metric =
    wins.length === 0 ? unavailable("no winning trades supplied", tradeAssumptions) : metric(grossProfit / wins.length, tradeAssumptions);
  const avgLoss: Metric =
    losses.length === 0
      ? unavailable("no losing trades supplied", tradeAssumptions)
      : metric(losses.reduce((a, t) => a + t.pnl, 0) / losses.length, tradeAssumptions);
  const payoffRatio: Metric =
    avgGain.value === null || avgLoss.value === null || avgLoss.value === 0
      ? unavailable("average gain/loss not both defined", tradeAssumptions)
      : metric(avgGain.value / Math.abs(avgLoss.value), tradeAssumptions);

  const exposures = input.exposures ?? [];
  assertFiniteSeries("exposures", exposures);
  const exposureAssumptions = "Gross exposure per period as supplied (gross market value / equity).";
  const avgExposure: Metric =
    exposures.length === 0 ? unavailable("no exposure series supplied", exposureAssumptions) : metric(mean(exposures), exposureAssumptions);
  const maxExposure: Metric =
    exposures.length === 0
      ? unavailable("no exposure series supplied", exposureAssumptions)
      : metric(Math.max(...exposures), exposureAssumptions);

  const avgEquity = mean(equity);
  const totalNotional = trades.reduce((a, t) => a + Math.abs(t.notional), 0);
  const totalCosts = trades.reduce((a, t) => a + t.costs, 0);
  const turnover: Metric =
    trades.length === 0
      ? unavailable("no trades supplied", "Sum of |trade notional| / average equity over the period (not annualized).")
      : avgEquity > 0
        ? metric(totalNotional / avgEquity, "Sum of |trade notional| / average equity over the period (not annualized).")
        : unavailable("average equity is not positive", "Sum of |trade notional| / average equity.");
  const tradingCosts: Metric =
    trades.length === 0
      ? unavailable("no trades supplied, so trading costs are unknown (not assumed zero)", "Sum of supplied trade costs.")
      : metric(totalCosts, "Sum of supplied trade costs (commissions/fees as recorded; spread/slippage only if included by caller).");
  const tradingCostsPct: Metric =
    tradingCosts.value === null
      ? unavailable(tradingCosts.reason ?? "costs unavailable", "Total trading costs / average equity.")
      : avgEquity > 0
        ? metric(tradingCosts.value / avgEquity, "Total trading costs / average equity over the period.")
        : unavailable("average equity is not positive", "Total trading costs / average equity.");

  const benchmark: BenchmarkRelative =
    input.benchmarkEquityCurve === undefined
      ? (() => {
          const a = "Benchmark-relative metrics need an aligned benchmark equity curve.";
          const reason = "no benchmark supplied";
          return {
            benchmarkReturn: unavailable(reason, a),
            excessReturn: unavailable(reason, a),
            alphaAnnualized: unavailable(reason, a),
            beta: unavailable(reason, a),
            trackingError: unavailable(reason, a),
            informationRatio: unavailable(reason, a),
            correlation: unavailable(reason, a),
          };
        })()
      : benchmarkRelative(
          rets,
          input.benchmarkEquityCurve.some((e) => e <= 0) ? [] : returnsOf(input.benchmarkEquityCurve),
          ppy,
          rfPerPeriod,
        );

  const hhiAssumptions =
    "HHI = sum of squared absolute weights (normalized), in [0,1]; from supplied positions, else trade notional by symbol (a flow proxy, not holdings).";
  let hhi: number | null = null;
  if (input.positions && input.positions.length > 0) {
    hhi = herfindahlIndex(input.positions.map((p) => p.marketValue));
  } else if (trades.length > 0) {
    const bySymbol = new Map<string, number>();
    for (const t of trades) bySymbol.set(t.symbol, (bySymbol.get(t.symbol) ?? 0) + Math.abs(t.notional));
    hhi = herfindahlIndex([...bySymbol.values()]);
  }
  const riskConcentrationHhi: Metric =
    hhi === null ? unavailable("no positions or trades supplied to measure concentration", hhiAssumptions) : metric(hhi, hhiAssumptions);
  const effectivePositions: Metric =
    hhi === null || hhi <= 0
      ? unavailable("concentration unavailable", "1 / HHI: equal-weight-equivalent number of positions.")
      : metric(1 / hhi, "1 / HHI: equal-weight-equivalent number of positions.");

  const confidence = input.varConfidence ?? 0.95;
  const tail = historicalVarCvar(returnReason === null ? rets : [], confidence);
  const tailAssumptions =
    `Historical VaR/CVaR per period at ${(confidence * 100).toFixed(0)}% confidence from the empirical return distribution; ` +
    "backward-looking estimate, not a bound on future loss.";
  const tailRisk: TailRisk = {
    confidence,
    valueAtRisk: tail.varLoss === null ? unavailable(tail.reason ?? "unavailable", tailAssumptions) : metric(tail.varLoss, tailAssumptions),
    conditionalValueAtRisk:
      tail.cvarLoss === null ? unavailable(tail.reason ?? "unavailable", tailAssumptions) : metric(tail.cvarLoss, tailAssumptions),
    observations: rets.length,
  };

  return {
    tag: input.tag,
    simulated: isSimulatedTag(input.tag),
    periods: equity.length,
    startingCapital: metric(start, capitalAssumptions),
    endingEquity: metric(end, capitalAssumptions),
    realizedPnl: realized,
    unrealizedPnl: unrealized,
    netReturn,
    annualizedReturn,
    volatility,
    drawdown,
    sharpe,
    sortino,
    calmar,
    profitFactor,
    winRate,
    avgGain,
    avgLoss,
    payoffRatio,
    avgExposure,
    maxExposure,
    turnover,
    tradingCosts,
    tradingCostsPctOfAvgEquity: tradingCostsPct,
    tradeCount: trades.length,
    benchmark,
    riskConcentrationHhi,
    effectivePositions,
    tailRisk,
    assumptions: [
      `periodsPerYear=${ppy}; riskFreeAnnualRate=${rfAnnual}; annualization requires >= ${minAnnualize} return observations`,
      "equity curve assumed flow-adjusted: deposits/withdrawals are capital movements, never P&L or revenue",
      `result tag=${input.tag} (${isSimulatedTag(input.tag) ? "simulated" : "live"}); simulated and live results must never be combined`,
    ],
    disclaimer: DISCLAIMER,
  };
}

/**
 * Guard: reports may only be combined when every tag is identical.
 * Simulated (backtested/paper/shadow) + live, backtested + paper, or anything
 * labelled revenue is rejected — by design, not by caller discipline.
 */
export function assertCombinable(reports: readonly Pick<FullPerformanceReport, "tag">[]): ResultTag {
  if (reports.length === 0) throw new QuantError("PERF_COMBINE", "no reports to combine");
  for (const r of reports) {
    if (!RESULT_TAGS.includes(r.tag)) {
      throw new QuantError(
        "PERF_COMBINE",
        `tag ${String(r.tag)} is not a performance tag; simulated results must never be combined with live results or revenue`,
      );
    }
  }
  const tags = new Set(reports.map((r) => r.tag));
  if (tags.size > 1) {
    throw new QuantError(
      "PERF_COMBINE",
      `refusing to combine performance across tags (${[...tags].join(", ")}): simulated != live != revenue`,
    );
  }
  return reports[0]!.tag;
}

/** Equal-weight aggregate of same-tag reports; mixed tags throw (see assertCombinable). */
export function aggregatePerformance(
  reports: readonly FullPerformanceReport[],
): { tag: ResultTag; count: number; meanNetReturn: Metric; meanSharpe: Metric; worstMaxDrawdown: Metric } {
  const tag = assertCombinable(reports);
  const a = `Equal-weight mean across ${reports.length} ${tag} reports; only same-tag reports may be aggregated.`;
  const collect = (pick: (r: FullPerformanceReport) => Metric): number[] =>
    reports.map(pick).map((m) => m.value).filter((v): v is number => v !== null);
  const netReturns = collect((r) => r.netReturn);
  const sharpes = collect((r) => r.sharpe);
  const drawdowns = collect((r) => r.drawdown.maxDrawdown);
  return {
    tag,
    count: reports.length,
    meanNetReturn: netReturns.length === 0 ? unavailable("no report had a defined net return", a) : metric(mean(netReturns), a),
    meanSharpe: sharpes.length === 0 ? unavailable("no report had a defined Sharpe", a) : metric(mean(sharpes), a),
    worstMaxDrawdown:
      drawdowns.length === 0 ? unavailable("no report had a defined max drawdown", a) : metric(Math.min(...drawdowns), a),
  };
}
