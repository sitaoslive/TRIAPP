import { mean, returnsOf, stdev, type QuantMode } from "./types.js";

/**
 * Performance analytics. Simulated (research/backtest/paper/shadow) and live
 * results are strictly separated by `environment`; mixing them throws.
 * Deposits are never revenue: return series must be flow-adjusted by caller,
 * and reporting.ts keeps deposits out of P&L.
 */

export type Environment = "simulated" | "live";
export function environmentOf(mode: QuantMode): Environment {
  return mode === "restricted_live" ? "live" : "simulated";
}

export interface TradeRecord {
  symbol: string;
  pnl: number;
  costs: number;
  notional: number;
}

export interface PerformanceReport {
  environment: Environment;
  totalReturn: number;
  annualizedReturn: number;
  annualizedVol: number;
  sharpe: number;
  sortino: number;
  calmar: number;
  maxDrawdown: number;
  profitFactor: number;
  winRate: number;
  tradeCount: number;
  totalCosts: number;
  turnover: number;
  avgExposure: number;
}

export function maxDrawdown(equity: readonly number[]): number {
  let peak = Number.NEGATIVE_INFINITY;
  let worst = 0;
  for (const e of equity) {
    peak = Math.max(peak, e);
    if (peak > 0) worst = Math.min(worst, e / peak - 1);
  }
  return worst; // <= 0
}

export function sharpeRatio(returns: readonly number[], periodsPerYear = 252, riskFreePerPeriod = 0): number {
  const excess = returns.map((r) => r - riskFreePerPeriod);
  const sd = stdev(excess);
  return sd > 0 ? (mean(excess) / sd) * Math.sqrt(periodsPerYear) : 0;
}

export function sortinoRatio(returns: readonly number[], periodsPerYear = 252, target = 0): number {
  const downside = returns.map((r) => Math.min(0, r - target));
  const dd = Math.sqrt(mean(downside.map((d) => d * d)));
  return dd > 0 ? ((mean(returns) - target) / dd) * Math.sqrt(periodsPerYear) : 0;
}

export function analyzePerformance(input: {
  environment: Environment;
  equityCurve: readonly number[];
  trades?: readonly TradeRecord[];
  exposures?: readonly number[];
  periodsPerYear?: number;
}): PerformanceReport {
  const ppy = input.periodsPerYear ?? 252;
  const equity = input.equityCurve;
  const rets = returnsOf(equity);
  const totalReturn = equity.length >= 2 && equity[0]! > 0 ? equity[equity.length - 1]! / equity[0]! - 1 : 0;
  const years = rets.length / ppy;
  const annualizedReturn = years > 0 && totalReturn > -1 ? (1 + totalReturn) ** (1 / years) - 1 : 0;
  const annualizedVol = stdev(rets) * Math.sqrt(ppy);
  const mdd = maxDrawdown(equity);
  const trades = input.trades ?? [];
  const grossProfit = trades.filter((t) => t.pnl > 0).reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl < 0).reduce((a, t) => a + t.pnl, 0));
  const avgEquity = equity.length > 0 ? mean(equity) : 0;
  return {
    environment: input.environment,
    totalReturn,
    annualizedReturn,
    annualizedVol,
    sharpe: sharpeRatio(rets, ppy),
    sortino: sortinoRatio(rets, ppy),
    calmar: mdd < 0 ? annualizedReturn / Math.abs(mdd) : 0,
    maxDrawdown: mdd,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Number.POSITIVE_INFINITY : 0,
    winRate: trades.length > 0 ? trades.filter((t) => t.pnl > 0).length / trades.length : 0,
    tradeCount: trades.length,
    totalCosts: trades.reduce((a, t) => a + t.costs, 0),
    turnover: avgEquity > 0 ? trades.reduce((a, t) => a + t.notional, 0) / avgEquity : 0,
    avgExposure: input.exposures && input.exposures.length > 0 ? mean(input.exposures) : 0,
  };
}

/** Guard: never aggregate simulated and live reports together. */
export function assertSameEnvironment(reports: readonly PerformanceReport[]): Environment {
  const envs = new Set(reports.map((r) => r.environment));
  if (envs.size > 1) {
    throw new Error("simulated and live performance must never be combined");
  }
  return reports[0]?.environment ?? "simulated";
}
