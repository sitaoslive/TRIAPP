import { analyzePerformance, type PerformanceReport, type TradeRecord } from "./analytics.js";
import { assertValidBars, type BarSeries } from "./market-data.js";
import { runStrategy, type Strategy } from "./strategies.js";
import { QuantError, seededRng, type Bar } from "./types.js";

/**
 * Event-driven backtester.
 * Anti-lookahead is structural: at bar t the strategy only receives bars
 * with timestamp <= t, and resulting orders execute no earlier than bar
 * t + delayBars (default 1) at that bar's open. Costs: commission (flat +
 * bps), half-spread, slippage; partial fills via volume participation cap;
 * buys constrained by available cash (no margin). Fully deterministic:
 * same inputs => identical result (replay).
 */

export interface CostModel {
  commissionFlat: number;
  commissionBps: number;
  spreadBps: number;
  slippageBps: number;
  delayBars: number;
  /** Max fraction of execution-bar volume fillable (partial fills). 1 = unlimited. */
  maxVolumeParticipation: number;
}

export const DEFAULT_COSTS: CostModel = {
  commissionFlat: 0,
  commissionBps: 5,
  spreadBps: 10,
  slippageBps: 5,
  delayBars: 1,
  maxVolumeParticipation: 1,
};

export interface Fill {
  symbol: string;
  side: "buy" | "sell";
  quantity: number;
  price: number;
  costs: number;
  signalTimestamp: string;
  executionTimestamp: string;
  partial: boolean;
}

export interface BacktestResult {
  equityCurve: number[];
  timestamps: string[];
  fills: Fill[];
  trades: TradeRecord[];
  finalCash: number;
  finalPositions: Record<string, number>;
  report: PerformanceReport;
  totalCosts: number;
}

interface PendingOrder {
  symbol: string;
  targetWeight: number;
  signalTimestamp: string;
  executeAtIndex: number;
}

export function runBacktest(input: {
  strategy: Strategy;
  series: BarSeries[];
  params?: Record<string, number>;
  initialCash: number;
  costs?: Partial<CostModel>;
  /** Rebalance every N bars (default 1). */
  rebalanceEveryBars?: number;
}): BacktestResult {
  if (!(input.initialCash > 0)) throw new QuantError("BACKTEST_INPUT", "initialCash must be > 0");
  if (input.series.length === 0) throw new QuantError("BACKTEST_INPUT", "series required");
  for (const s of input.series) assertValidBars(s, { maxGapMs: Number.MAX_SAFE_INTEGER, maxAbsReturn: 10 });
  const costs: CostModel = { ...DEFAULT_COSTS, ...input.costs };
  if (costs.delayBars < 1) throw new QuantError("BACKTEST_INPUT", "delayBars must be >= 1 (anti-lookahead)");
  const rebalanceEvery = Math.max(1, Math.round(input.rebalanceEveryBars ?? 1));

  const timestamps = [...new Set(input.series.flatMap((s) => s.bars.map((b) => b.timestamp)))].sort();
  const barAt = new Map<string, Map<string, Bar>>();
  for (const s of input.series) barAt.set(s.symbol, new Map(s.bars.map((b) => [b.timestamp, b])));
  const lastClose = new Map<string, number>();

  let cash = input.initialCash;
  const positions = new Map<string, number>();
  const avgCost = new Map<string, number>();
  const fills: Fill[] = [];
  const trades: TradeRecord[] = [];
  const equityCurve: number[] = [];
  const exposures: number[] = [];
  let pending: PendingOrder[] = [];
  let totalCosts = 0;

  const equityNow = (): number => {
    let eq = cash;
    for (const [symbol, qty] of positions) eq += qty * (lastClose.get(symbol) ?? 0);
    return eq;
  };

  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i]!;
    for (const s of input.series) {
      const bar = barAt.get(s.symbol)?.get(ts);
      if (bar) lastClose.set(s.symbol, bar.close);
    }

    // Execute due orders at this bar's open (never the signal bar).
    const due = pending.filter((o) => o.executeAtIndex <= i);
    pending = pending.filter((o) => o.executeAtIndex > i);
    for (const order of due) {
      const bar = barAt.get(order.symbol)?.get(ts);
      if (!bar) continue; // no bar to execute on: order lapses, never fabricated
      const equity = equityNow();
      const held = positions.get(order.symbol) ?? 0;
      const desiredQty = Math.floor((order.targetWeight * equity) / bar.open);
      let delta = desiredQty - held;
      if (delta === 0) continue;
      const side = delta > 0 ? "buy" : "sell";
      // Long-only backtest book: never sell more than held (no shorting).
      if (side === "sell") delta = -Math.min(held, Math.abs(delta));
      if (delta === 0) continue;
      let qty = Math.abs(delta);
      let partial = false;
      const volumeCap = Math.floor(bar.volume * costs.maxVolumeParticipation);
      if (qty > volumeCap) {
        qty = volumeCap;
        partial = true;
      }
      if (qty <= 0) continue;
      const adverseBps = costs.spreadBps / 2 + costs.slippageBps;
      const execPrice = side === "buy"
        ? bar.open * (1 + adverseBps / 10_000)
        : bar.open * (1 - adverseBps / 10_000);
      if (side === "buy") {
        const affordable = Math.floor(cash / (execPrice * (1 + costs.commissionBps / 10_000)));
        if (qty > affordable) {
          qty = Math.max(0, affordable);
          partial = true;
        }
        if (qty <= 0) continue;
      }
      const notional = qty * execPrice;
      const commission = costs.commissionFlat + (notional * costs.commissionBps) / 10_000;
      totalCosts += commission;
      if (side === "buy") {
        const prevQty = held;
        const prevCost = avgCost.get(order.symbol) ?? 0;
        avgCost.set(order.symbol, prevQty + qty > 0 ? (prevQty * prevCost + notional) / (prevQty + qty) : execPrice);
        cash -= notional + commission;
        positions.set(order.symbol, held + qty);
      } else {
        const costBasis = (avgCost.get(order.symbol) ?? execPrice) * qty;
        cash += notional - commission;
        positions.set(order.symbol, held - qty);
        trades.push({ symbol: order.symbol, pnl: notional - commission - costBasis, costs: commission, notional });
      }
      if (side === "buy") {
        trades.push({ symbol: order.symbol, pnl: -commission, costs: commission, notional });
      }
      fills.push({
        symbol: order.symbol, side, quantity: qty, price: execPrice, costs: commission,
        signalTimestamp: order.signalTimestamp, executionTimestamp: ts, partial,
      });
    }

    equityCurve.push(equityNow());
    const gross = [...positions.entries()].reduce((a, [sym, q]) => a + Math.abs(q) * (lastClose.get(sym) ?? 0), 0);
    exposures.push(equityNow() > 0 ? gross / equityNow() : 0);

    // Generate signals from data up to and including bar t only.
    if (i % rebalanceEvery === 0 && i + costs.delayBars < timestamps.length) {
      const truncated: BarSeries[] = input.series.map((s) => ({
        ...s,
        bars: s.bars.filter((b) => b.timestamp <= ts),
      }));
      if (truncated.every((s) => s.bars.length > 0)) {
        const signals = runStrategy(input.strategy, truncated, ts, input.params ?? {});
        for (const signal of signals) {
          if (signal.dataTimestamp > ts) {
            throw new QuantError("LOOKAHEAD", `signal data ${signal.dataTimestamp} after bar ${ts}`);
          }
          pending.push({
            symbol: signal.symbol,
            targetWeight: Math.max(0, signal.targetWeight), // long-only book
            signalTimestamp: signal.dataTimestamp,
            executeAtIndex: i + costs.delayBars,
          });
        }
      }
    }
  }

  const report = analyzePerformance({
    environment: "simulated",
    equityCurve,
    trades,
    exposures,
  });
  return {
    equityCurve,
    timestamps,
    fills,
    trades,
    finalCash: cash,
    finalPositions: Object.fromEntries(positions),
    report,
    totalCosts,
  };
}

/** Walk-forward / out-of-sample splits: contiguous folds, test strictly after train. */
export function walkForwardSplits(
  totalBars: number,
  folds: number,
  trainFraction = 0.7,
): Array<{ trainStart: number; trainEnd: number; testStart: number; testEnd: number }> {
  if (folds < 1 || totalBars < folds * 2) throw new QuantError("WF_INPUT", "not enough bars for folds");
  const foldSize = Math.floor(totalBars / folds);
  const out = [];
  for (let f = 0; f < folds; f++) {
    const start = f * foldSize;
    const end = f === folds - 1 ? totalBars : start + foldSize;
    const trainEnd = start + Math.floor((end - start) * trainFraction);
    out.push({ trainStart: start, trainEnd, testStart: trainEnd, testEnd: end });
  }
  return out;
}

/** Monte Carlo stress: bootstrap-resample period returns with a fixed seed. */
export function monteCarloStress(
  periodReturns: readonly number[],
  options: { paths?: number; horizon?: number; seed?: number } = {},
): { medianFinal: number; p5Final: number; p95Final: number; probLoss: number } {
  if (periodReturns.length === 0) throw new QuantError("MC_INPUT", "returns required");
  const paths = options.paths ?? 500;
  const horizon = options.horizon ?? periodReturns.length;
  const rng = seededRng(options.seed ?? 42);
  const finals: number[] = [];
  for (let p = 0; p < paths; p++) {
    let value = 1;
    for (let t = 0; t < horizon; t++) {
      value *= 1 + periodReturns[Math.floor(rng() * periodReturns.length)]!;
    }
    finals.push(value);
  }
  finals.sort((a, b) => a - b);
  const at = (q: number) => finals[Math.min(finals.length - 1, Math.floor(q * finals.length))]!;
  return {
    medianFinal: at(0.5),
    p5Final: at(0.05),
    p95Final: at(0.95),
    probLoss: finals.filter((f) => f < 1).length / finals.length,
  };
}

/** Cost sensitivity: rerun with cost multipliers; returns must not improve with higher costs. */
export function costSensitivity(
  base: Parameters<typeof runBacktest>[0],
  multipliers: readonly number[] = [0, 1, 2, 5],
): Array<{ multiplier: number; totalReturn: number; totalCosts: number }> {
  const baseCosts: CostModel = { ...DEFAULT_COSTS, ...base.costs };
  return multipliers.map((multiplier) => {
    const result = runBacktest({
      ...base,
      costs: {
        ...baseCosts,
        commissionFlat: baseCosts.commissionFlat * multiplier,
        commissionBps: baseCosts.commissionBps * multiplier,
        spreadBps: baseCosts.spreadBps * multiplier,
        slippageBps: baseCosts.slippageBps * multiplier,
      },
    });
    return { multiplier, totalReturn: result.report.totalReturn, totalCosts: result.totalCosts };
  });
}
