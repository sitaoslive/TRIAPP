import {
  QuantError,
  fingerprint,
  mean,
  stdev,
  type Actor,
  type AssetClass,
} from "./types.js";

/**
 * TRINITY QUANT §12 — portfolio intelligence.
 *
 * Deterministic, pure functions over a supplied snapshot: capital/cash
 * allocation, exposure, correlation (with instability metadata),
 * diversification, concentration, risk budgeting, drawdown and a
 * cost-aware rules-based rebalancing plan.
 *
 * AI may RECOMMEND allocation changes; a recommendation can only be
 * executed after the deterministic policy-validation gate approves that
 * exact recommendation (fingerprint-bound), and never by an AI actor.
 * Nothing here routes orders, touches a broker, or enables live trading.
 * Paper is the default mode elsewhere; this module is mode-agnostic math
 * plus the recommendation gate.
 */

export interface Holding {
  symbol: string;
  strategyId: string;
  accountId: string;
  quantity: number;
  /** Current mark price; must be > 0 (unknown price = fail closed). */
  price: number;
  sector?: string;
  assetClass: AssetClass;
}

export interface AccountCash {
  accountId: string;
  cash: number;
  peakEquity: number;
}

export interface PortfolioSnapshot {
  holdings: Holding[];
  accounts: AccountCash[];
  asOf: string;
}

export interface WeightEntry {
  key: string;
  value: number;
  weight: number; // fraction of total equity (cash + holdings)
}

export interface PortfolioSummary {
  asOf: string;
  totalEquity: number;
  cash: number;
  cashWeight: number;
  holdingsValue: number;
  grossExposure: number;
  netExposure: number;
  longExposure: number;
  shortExposure: number;
  /** gross / equity; > 1 implies leverage. */
  leverageRatio: number;
  bySymbol: WeightEntry[];
  byStrategy: WeightEntry[];
  byAccount: WeightEntry[];
  bySector: WeightEntry[];
  byAssetClass: WeightEntry[];
}

function sortedWeights(map: Map<string, number>, total: number): WeightEntry[] {
  return [...map.entries()]
    .map(([key, value]) => ({ key, value, weight: total > 0 ? value / total : 0 }))
    .sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
}

export function portfolioSummary(snapshot: PortfolioSnapshot): PortfolioSummary {
  if (Number.isNaN(Date.parse(snapshot.asOf))) {
    throw new QuantError("PORTFOLIO_INPUT", "snapshot.asOf must be a valid timestamp");
  }
  let cash = 0;
  for (const a of snapshot.accounts) {
    if (!Number.isFinite(a.cash)) throw new QuantError("PORTFOLIO_INPUT", `cash for ${a.accountId} must be finite`);
    cash += a.cash;
  }
  const bySymbol = new Map<string, number>();
  const byStrategy = new Map<string, number>();
  const byAccount = new Map<string, number>();
  const bySector = new Map<string, number>();
  const byAssetClass = new Map<string, number>();
  let holdingsValue = 0;
  let gross = 0;
  let long = 0;
  let short = 0;
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  for (const h of snapshot.holdings) {
    if (!Number.isFinite(h.quantity) || !(h.price > 0) || !Number.isFinite(h.price)) {
      // Unknown/invalid mark: fail closed rather than valuing at zero.
      throw new QuantError("PORTFOLIO_INPUT", `holding ${h.symbol} needs finite quantity and price > 0`);
    }
    const value = h.quantity * h.price;
    holdingsValue += value;
    gross += Math.abs(value);
    if (value >= 0) long += value;
    else short += Math.abs(value);
    add(bySymbol, h.symbol, value);
    add(byStrategy, h.strategyId, value);
    add(byAccount, h.accountId, value);
    add(bySector, h.sector ?? "UNKNOWN", value);
    add(byAssetClass, h.assetClass, value);
  }
  const totalEquity = cash + holdingsValue;
  if (!(totalEquity > 0)) throw new QuantError("PORTFOLIO_INPUT", "total equity must be > 0");
  return {
    asOf: snapshot.asOf,
    totalEquity,
    cash,
    cashWeight: cash / totalEquity,
    holdingsValue,
    grossExposure: gross,
    netExposure: long - short,
    longExposure: long,
    shortExposure: short,
    leverageRatio: gross / totalEquity,
    bySymbol: sortedWeights(bySymbol, totalEquity),
    byStrategy: sortedWeights(byStrategy, totalEquity),
    byAccount: sortedWeights(byAccount, totalEquity),
    bySector: sortedWeights(bySector, totalEquity),
    byAssetClass: sortedWeights(byAssetClass, totalEquity),
  };
}

/* ------------------------------------------------------------------ cash */

export interface CashPolicy {
  /** Minimum cash reserve as fraction of equity, in [0, 1). */
  minCashReservePct: number;
}

export interface CashManagement {
  cash: number;
  cashWeight: number;
  requiredReserve: number;
  /** Cash above the reserve that may be deployed. Never negative. */
  deployableCash: number;
  /** Amount by which cash is below the reserve (0 when satisfied). */
  reserveShortfall: number;
  reserveSatisfied: boolean;
}

export function cashManagement(summary: PortfolioSummary, policy: CashPolicy): CashManagement {
  if (!(policy.minCashReservePct >= 0 && policy.minCashReservePct < 1)) {
    throw new QuantError("PORTFOLIO_INPUT", "minCashReservePct must be in [0, 1)");
  }
  const requiredReserve = policy.minCashReservePct * summary.totalEquity;
  return {
    cash: summary.cash,
    cashWeight: summary.cashWeight,
    requiredReserve,
    deployableCash: Math.max(0, summary.cash - requiredReserve),
    reserveShortfall: Math.max(0, requiredReserve - summary.cash),
    reserveSatisfied: summary.cash >= requiredReserve,
  };
}

/* ------------------------------------------------------- capital allocation */

export interface CapitalAllocation {
  totalCapital: number;
  cashReserve: number;
  allocations: Array<{ strategyId: string; weight: number; amount: number }>;
  unallocated: number;
}

/**
 * Allocate capital across strategies by target weight. Fail-closed:
 * negative weights, weights summing above (1 - cash reserve), or a
 * non-positive capital base are rejected, never silently renormalized.
 */
export function allocateCapital(
  totalCapital: number,
  targetWeights: Record<string, number>,
  policy: CashPolicy,
): CapitalAllocation {
  if (!(totalCapital > 0) || !Number.isFinite(totalCapital)) {
    throw new QuantError("PORTFOLIO_INPUT", "totalCapital must be > 0");
  }
  if (!(policy.minCashReservePct >= 0 && policy.minCashReservePct < 1)) {
    throw new QuantError("PORTFOLIO_INPUT", "minCashReservePct must be in [0, 1)");
  }
  const entries = Object.entries(targetWeights).sort(([a], [b]) => a.localeCompare(b));
  let sum = 0;
  for (const [id, w] of entries) {
    if (!Number.isFinite(w) || w < 0) {
      throw new QuantError("PORTFOLIO_INPUT", `weight for ${id} must be finite and >= 0 (short allocation disabled)`);
    }
    sum += w;
  }
  if (sum > 1 - policy.minCashReservePct + 1e-12) {
    throw new QuantError(
      "ALLOCATION_EXCEEDS_CAPITAL",
      `strategy weights sum ${sum} exceeds deployable fraction ${1 - policy.minCashReservePct}`,
    );
  }
  const allocations = entries.map(([strategyId, weight]) => ({
    strategyId,
    weight,
    amount: weight * totalCapital,
  }));
  const allocated = allocations.reduce((a, x) => a + x.amount, 0);
  const cashReserve = policy.minCashReservePct * totalCapital;
  return { totalCapital, cashReserve, allocations, unallocated: totalCapital - cashReserve - allocated };
}

/* ------------------------------------------------------------- correlation */

export interface CorrelationResult {
  symbols: string[];
  /** matrix[i][j]; null when undefined (zero variance / too few points). */
  matrix: Array<Array<number | null>>;
  observations: number;
  /** Instability / data-quality warnings; estimates must not be trusted blindly. */
  warnings: string[];
  stable: boolean;
}

export function correlationMatrix(returnsBySymbol: Record<string, readonly number[]>): CorrelationResult {
  const symbols = Object.keys(returnsBySymbol).sort();
  const warnings: string[] = [];
  if (symbols.length === 0) throw new QuantError("PORTFOLIO_INPUT", "no return series supplied");
  const lengths = symbols.map((s) => returnsBySymbol[s]!.length);
  const observations = Math.min(...lengths);
  if (new Set(lengths).size > 1) warnings.push("UNEQUAL_SERIES_LENGTHS_TRUNCATED_TO_SHORTEST");
  if (observations < 2) warnings.push("INSUFFICIENT_OBSERVATIONS");
  if (observations < 30) warnings.push("SMALL_SAMPLE_CORRELATION_UNSTABLE");
  if (observations < 2 * symbols.length) warnings.push("OBSERVATIONS_LT_2X_ASSETS_MATRIX_ILL_CONDITIONED");

  const series = symbols.map((s) => returnsBySymbol[s]!.slice(-observations));
  for (const [i, s] of symbols.entries()) {
    if (series[i]!.some((x) => !Number.isFinite(x))) {
      throw new QuantError("PORTFOLIO_INPUT", `return series for ${s} contains non-finite values`);
    }
    if (observations >= 2 && stdev(series[i]!) < 1e-12) warnings.push(`ZERO_VARIANCE_SERIES:${s}`);
  }
  const matrix: Array<Array<number | null>> = symbols.map((_, i) =>
    symbols.map((__, j) => {
      if (i === j) return 1;
      const a = series[i]!;
      const b = series[j]!;
      const sa = stdev(a);
      const sb = stdev(b);
      if (observations < 2 || sa < 1e-12 || sb < 1e-12) return null;
      const ma = mean(a);
      const mb = mean(b);
      let cov = 0;
      for (let t = 0; t < observations; t++) cov += (a[t]! - ma) * (b[t]! - mb);
      cov /= observations - 1;
      return Math.max(-1, Math.min(1, cov / (sa * sb)));
    }),
  );
  return { symbols, matrix, observations, warnings, stable: warnings.length === 0 };
}

/* ---------------------------------------------------------- diversification */

export interface DiversificationAnalysis {
  positionCount: number;
  /** Herfindahl index of symbol weights (invested portion renormalized). */
  hhi: number;
  effectivePositions: number;
  maxWeight: number;
  maxWeightSymbol: string | null;
  averagePairwiseCorrelation: number | null;
  /** weighted-avg vol / portfolio vol; null without vols + full correlation. */
  diversificationRatio: number | null;
  warnings: string[];
}

export function diversificationAnalysis(
  summary: PortfolioSummary,
  correlation?: CorrelationResult,
  volatilities?: Record<string, number>,
): DiversificationAnalysis {
  const invested = summary.bySymbol.filter((e) => e.value !== 0);
  const investedTotal = invested.reduce((a, e) => a + Math.abs(e.value), 0);
  const warnings: string[] = [];
  if (invested.length === 0 || investedTotal === 0) {
    return {
      positionCount: 0, hhi: 0, effectivePositions: 0, maxWeight: 0,
      maxWeightSymbol: null, averagePairwiseCorrelation: null,
      diversificationRatio: null, warnings: ["NO_POSITIONS"],
    };
  }
  const w = invested.map((e) => Math.abs(e.value) / investedTotal);
  const hhi = w.reduce((a, x) => a + x * x, 0);
  const maxIdx = w.indexOf(Math.max(...w));

  let avgCorr: number | null = null;
  let ratio: number | null = null;
  if (correlation) {
    if (!correlation.stable) warnings.push("CORRELATION_UNSTABLE", ...correlation.warnings);
    const vals: number[] = [];
    correlation.matrix.forEach((row, i) =>
      row.forEach((v, j) => {
        if (j > i && v !== null) vals.push(v);
      }),
    );
    avgCorr = vals.length > 0 ? mean(vals) : null;
    if (volatilities) {
      const budget = riskBudgeting(
        Object.fromEntries(invested.map((e, i) => [e.key, w[i]!])),
        volatilities,
        correlation,
      );
      if (budget.portfolioVolatility > 0) {
        const weightedAvgVol = invested.reduce(
          (a, e, i) => a + w[i]! * (volatilities[e.key] ?? 0), 0,
        );
        ratio = weightedAvgVol / budget.portfolioVolatility;
      }
    }
  } else {
    warnings.push("NO_CORRELATION_SUPPLIED");
  }
  return {
    positionCount: invested.length,
    hhi,
    effectivePositions: hhi > 0 ? 1 / hhi : 0,
    maxWeight: w[maxIdx]!,
    maxWeightSymbol: invested[maxIdx]!.key,
    averagePairwiseCorrelation: avgCorr,
    diversificationRatio: ratio,
    warnings,
  };
}

/* ------------------------------------------------------------ concentration */

export interface ConcentrationLimits {
  maxSymbolWeight: number;
  maxStrategyWeight: number;
  maxSectorWeight: number;
  maxAccountWeight: number;
  /** Gross exposure cap as fraction of equity; default policy is 1 (no leverage). */
  maxGrossExposurePct: number;
}

export const DEFAULT_CONCENTRATION_LIMITS: ConcentrationLimits = {
  maxSymbolWeight: 0.25,
  maxStrategyWeight: 0.5,
  maxSectorWeight: 0.4,
  maxAccountWeight: 1,
  maxGrossExposurePct: 1,
};

export interface ConcentrationBreach {
  code: string;
  key: string;
  value: number;
  limit: number;
}

export function concentrationCheck(
  summary: PortfolioSummary,
  limits: ConcentrationLimits = DEFAULT_CONCENTRATION_LIMITS,
): ConcentrationBreach[] {
  const breaches: ConcentrationBreach[] = [];
  const check = (entries: WeightEntry[], limit: number, code: string) => {
    for (const e of entries) {
      if (Math.abs(e.weight) > limit) breaches.push({ code, key: e.key, value: Math.abs(e.weight), limit });
    }
  };
  check(summary.bySymbol, limits.maxSymbolWeight, "SYMBOL_CONCENTRATION");
  check(summary.byStrategy, limits.maxStrategyWeight, "STRATEGY_CONCENTRATION");
  check(summary.bySector, limits.maxSectorWeight, "SECTOR_CONCENTRATION");
  check(summary.byAccount, limits.maxAccountWeight, "ACCOUNT_CONCENTRATION");
  if (summary.leverageRatio > limits.maxGrossExposurePct) {
    breaches.push({
      code: "GROSS_EXPOSURE_LEVERAGE",
      key: "portfolio",
      value: summary.leverageRatio,
      limit: limits.maxGrossExposurePct,
    });
  }
  if (summary.shortExposure > 0) {
    breaches.push({ code: "SHORT_EXPOSURE_PRESENT", key: "portfolio", value: summary.shortExposure, limit: 0 });
  }
  return breaches;
}

/** Exposure monitoring snapshot with breach flags against policy. */
export function exposureMonitoring(
  summary: PortfolioSummary,
  limits: ConcentrationLimits = DEFAULT_CONCENTRATION_LIMITS,
): {
  grossPct: number; netPct: number; longPct: number; shortPct: number;
  cashPct: number; leverageRatio: number; breaches: ConcentrationBreach[];
} {
  const eq = summary.totalEquity;
  return {
    grossPct: summary.grossExposure / eq,
    netPct: summary.netExposure / eq,
    longPct: summary.longExposure / eq,
    shortPct: summary.shortExposure / eq,
    cashPct: summary.cashWeight,
    leverageRatio: summary.leverageRatio,
    breaches: concentrationCheck(summary, limits),
  };
}

/* ------------------------------------------------------------ risk budgeting */

export interface RiskBudget {
  portfolioVolatility: number;
  contributions: Array<{
    symbol: string;
    weight: number;
    volatility: number;
    /** Component contribution to portfolio volatility (sums to portfolio vol). */
    componentVolatility: number;
    pctOfRisk: number;
  }>;
  warnings: string[];
}

/**
 * Volatility risk budgeting. Requires a correlation matrix covering every
 * weighted symbol — missing correlation is fail-closed, never assumed zero.
 */
export function riskBudgeting(
  weights: Record<string, number>,
  volatilities: Record<string, number>,
  correlation: CorrelationResult,
): RiskBudget {
  const symbols = Object.keys(weights).filter((s) => weights[s] !== 0).sort();
  if (symbols.length === 0) throw new QuantError("PORTFOLIO_INPUT", "no non-zero weights");
  const idx = new Map(correlation.symbols.map((s, i) => [s, i]));
  for (const s of symbols) {
    if (!idx.has(s)) throw new QuantError("MISSING_CORRELATION", `no correlation row for ${s}; refusing to assume`);
    const v = volatilities[s];
    if (v === undefined || !Number.isFinite(v) || v < 0) {
      throw new QuantError("PORTFOLIO_INPUT", `volatility for ${s} must be finite and >= 0`);
    }
    if (!Number.isFinite(weights[s]!)) throw new QuantError("PORTFOLIO_INPUT", `weight for ${s} must be finite`);
  }
  const w = symbols.map((s) => weights[s]!);
  const vol = symbols.map((s) => volatilities[s]!);
  const cov = (i: number, j: number): number => {
    const c = correlation.matrix[idx.get(symbols[i]!)!]![idx.get(symbols[j]!)!];
    if (c === null || c === undefined) {
      throw new QuantError("MISSING_CORRELATION", `correlation ${symbols[i]}/${symbols[j]} undefined; refusing to assume`);
    }
    return c * vol[i]! * vol[j]!;
  };
  let variance = 0;
  const marginal = symbols.map((_, i) => {
    let m = 0;
    for (let j = 0; j < symbols.length; j++) m += cov(i, j) * w[j]!;
    return m;
  });
  for (let i = 0; i < symbols.length; i++) variance += w[i]! * marginal[i]!;
  if (variance < 0) throw new QuantError("PORTFOLIO_INPUT", "negative portfolio variance (invalid correlation matrix)");
  const portfolioVolatility = Math.sqrt(variance);
  const contributions = symbols.map((symbol, i) => {
    const component = portfolioVolatility > 0 ? (w[i]! * marginal[i]!) / portfolioVolatility : 0;
    return {
      symbol,
      weight: w[i]!,
      volatility: vol[i]!,
      componentVolatility: component,
      pctOfRisk: portfolioVolatility > 0 ? component / portfolioVolatility : 0,
    };
  });
  return {
    portfolioVolatility,
    contributions,
    warnings: correlation.stable ? [] : ["CORRELATION_UNSTABLE", ...correlation.warnings],
  };
}

/* ---------------------------------------------------------------- drawdown */

export interface DrawdownReport {
  currentEquity: number;
  peakEquity: number;
  currentDrawdownPct: number; // <= 0
  maxDrawdownPct: number; // <= 0, over supplied series (or current if none)
  limitPct: number;
  breached: boolean;
}

export function drawdownMonitoring(
  currentEquity: number,
  peakEquity: number,
  limitPct: number,
  equitySeries: readonly number[] = [],
): DrawdownReport {
  if (!Number.isFinite(currentEquity) || !(peakEquity > 0) || !(limitPct > 0 && limitPct <= 1)) {
    throw new QuantError("PORTFOLIO_INPUT", "need finite equity, peak > 0, limit in (0, 1]");
  }
  const current = currentEquity / peakEquity - 1;
  let maxDd = Math.min(0, current);
  let peak = -Infinity;
  for (const e of equitySeries) {
    if (!Number.isFinite(e)) throw new QuantError("PORTFOLIO_INPUT", "equity series must be finite");
    peak = Math.max(peak, e);
    if (peak > 0) maxDd = Math.min(maxDd, e / peak - 1);
  }
  return {
    currentEquity,
    peakEquity,
    currentDrawdownPct: Math.min(0, current),
    maxDrawdownPct: maxDd,
    limitPct,
    breached: current <= -limitPct,
  };
}

/* -------------------------------------------------------------- rebalancing */

export interface RebalancePolicy {
  /** No-trade band: skip when |target - current weight| <= band. */
  noTradeBandPct: number;
  minTradeNotional: number;
  /** Estimated transaction cost in bps of traded notional. */
  transactionCostBps: number;
  minCashReservePct: number;
  /** Optional turnover cap (traded notional / equity); excess trades deferred. */
  maxTurnoverPct?: number;
}

export const DEFAULT_REBALANCE_POLICY: RebalancePolicy = {
  noTradeBandPct: 0.02,
  minTradeNotional: 100,
  transactionCostBps: 10,
  minCashReservePct: 0.05,
};

export interface RebalanceTrade {
  symbol: string;
  side: "buy" | "sell";
  notional: number;
  currentWeight: number;
  targetWeight: number;
  estimatedCost: number;
}

export interface RebalancePlan {
  trades: RebalanceTrade[];
  skipped: Array<{ symbol: string; reason: string; driftPct: number }>;
  totalTradedNotional: number;
  turnoverPct: number;
  totalEstimatedCost: number;
  projectedCash: number;
  cashReserveSatisfied: boolean;
}

/**
 * Rules-based, cost-aware rebalancing. Deterministic order (largest drift
 * first, symbol tie-break). Sells capped at holdings (no shorting); buys
 * capped by cash + sell proceeds - reserve - estimated costs, scaled
 * proportionally when short. Trades inside the no-trade band or below the
 * minimum size are skipped with a recorded reason.
 */
export function rebalancingPlan(
  snapshot: PortfolioSnapshot,
  targetWeights: Record<string, number>,
  policy: RebalancePolicy = DEFAULT_REBALANCE_POLICY,
): RebalancePlan {
  if (!(policy.noTradeBandPct >= 0) || !(policy.minTradeNotional >= 0) ||
      !(policy.transactionCostBps >= 0) || !(policy.minCashReservePct >= 0 && policy.minCashReservePct < 1)) {
    throw new QuantError("PORTFOLIO_INPUT", "invalid rebalance policy");
  }
  const summary = portfolioSummary(snapshot);
  const eq = summary.totalEquity;
  const currentValue = new Map(summary.bySymbol.map((e) => [e.key, e.value]));
  const symbols = [...new Set([...currentValue.keys(), ...Object.keys(targetWeights)])].sort();

  let targetSum = 0;
  for (const [s, w] of Object.entries(targetWeights)) {
    if (!Number.isFinite(w) || w < 0) {
      throw new QuantError("PORTFOLIO_INPUT", `target weight for ${s} must be finite and >= 0 (shorting disabled)`);
    }
    targetSum += w;
  }
  if (targetSum > 1 - policy.minCashReservePct + 1e-12) {
    throw new QuantError("ALLOCATION_EXCEEDS_CAPITAL", "target weights breach the minimum cash reserve");
  }

  const skipped: RebalancePlan["skipped"] = [];
  const candidates: Array<{ symbol: string; delta: number; currentWeight: number; targetWeight: number }> = [];
  for (const symbol of symbols) {
    const cur = currentValue.get(symbol) ?? 0;
    const currentWeight = cur / eq;
    const targetWeight = targetWeights[symbol] ?? 0;
    const drift = targetWeight - currentWeight;
    if (Math.abs(drift) <= policy.noTradeBandPct) {
      if (drift !== 0) skipped.push({ symbol, reason: "INSIDE_NO_TRADE_BAND", driftPct: drift });
      continue;
    }
    let delta = drift * eq;
    if (delta < 0) delta = Math.max(delta, -Math.max(cur, 0)); // never sell more than held
    if (Math.abs(delta) < policy.minTradeNotional) {
      skipped.push({ symbol, reason: "BELOW_MIN_TRADE_SIZE", driftPct: drift });
      continue;
    }
    candidates.push({ symbol, delta, currentWeight, targetWeight });
  }
  candidates.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.symbol.localeCompare(b.symbol));

  const costRate = policy.transactionCostBps / 10_000;
  const sells = candidates.filter((c) => c.delta < 0);
  const buys = candidates.filter((c) => c.delta > 0);
  const sellProceeds = sells.reduce((a, c) => a - c.delta, 0);
  const reserve = policy.minCashReservePct * eq;
  // Cash available for buys incl. their own estimated costs.
  const buyBudget = Math.max(0, (summary.cash + sellProceeds - reserve) / (1 + costRate));
  const desiredBuys = buys.reduce((a, c) => a + c.delta, 0);
  const buyScale = desiredBuys > buyBudget && desiredBuys > 0 ? buyBudget / desiredBuys : 1;

  const trades: RebalanceTrade[] = [];
  let turnover = 0;
  const turnoverCap = policy.maxTurnoverPct !== undefined ? policy.maxTurnoverPct * eq : Infinity;
  for (const c of [...sells, ...buys]) {
    let notional = Math.abs(c.delta) * (c.delta > 0 ? buyScale : 1);
    if (c.delta > 0 && buyScale < 1 && notional < policy.minTradeNotional) {
      skipped.push({ symbol: c.symbol, reason: "CASH_CONSTRAINED_BELOW_MIN_TRADE", driftPct: c.targetWeight - c.currentWeight });
      continue;
    }
    if (turnover + notional > turnoverCap) {
      skipped.push({ symbol: c.symbol, reason: "TURNOVER_CAP", driftPct: c.targetWeight - c.currentWeight });
      continue;
    }
    turnover += notional;
    trades.push({
      symbol: c.symbol,
      side: c.delta > 0 ? "buy" : "sell",
      notional,
      currentWeight: c.currentWeight,
      targetWeight: c.targetWeight,
      estimatedCost: notional * costRate,
    });
  }
  const totalEstimatedCost = trades.reduce((a, t) => a + t.estimatedCost, 0);
  const projectedCash =
    summary.cash +
    trades.filter((t) => t.side === "sell").reduce((a, t) => a + t.notional, 0) -
    trades.filter((t) => t.side === "buy").reduce((a, t) => a + t.notional, 0) -
    totalEstimatedCost;
  return {
    trades,
    skipped,
    totalTradedNotional: turnover,
    turnoverPct: turnover / eq,
    totalEstimatedCost,
    projectedCash,
    cashReserveSatisfied: projectedCash >= reserve - 1e-9,
  };
}

/* ------------------------------------------- recommendation -> policy gate */

export interface AllocationPolicy {
  limits: ConcentrationLimits;
  minCashReservePct: number;
  /** Symbols the allocation may target; empty = nothing approved (fail-closed). */
  approvedSymbols: string[];
  maxTurnoverPct: number;
}

export interface AllocationRecommendation {
  id: string;
  proposedBy: Actor;
  targetWeights: Record<string, number>;
  rationale: string;
  createdAt: string;
}

export interface PolicyDecision {
  recommendationId: string;
  /** Binds the decision to the exact weights approved; tampering invalidates it. */
  recommendationFingerprint: string;
  approved: boolean;
  violations: string[];
  decidedAt: string;
  decidedBy: "policy_gate";
}

export function recommendationFingerprint(rec: AllocationRecommendation): string {
  const weights = Object.entries(rec.targetWeights)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(",");
  return fingerprint(`${rec.id}|${rec.proposedBy.kind}:${rec.proposedBy.id}|${weights}`);
}

/**
 * Deterministic policy-validation gate. This is the ONLY path from a
 * recommendation (AI or otherwise) to an executable plan.
 */
export function validateRecommendation(
  rec: AllocationRecommendation,
  snapshot: PortfolioSnapshot,
  policy: AllocationPolicy,
  now: Date = new Date(),
): PolicyDecision {
  const violations: string[] = [];
  if (!rec.id.trim() || !rec.rationale.trim()) violations.push("MISSING_ID_OR_RATIONALE");
  const entries = Object.entries(rec.targetWeights);
  if (entries.length === 0) violations.push("EMPTY_TARGET_WEIGHTS");
  let sum = 0;
  for (const [symbol, w] of entries) {
    if (!policy.approvedSymbols.includes(symbol)) violations.push(`SYMBOL_NOT_APPROVED:${symbol}`);
    if (!Number.isFinite(w) || w < 0) violations.push(`INVALID_OR_SHORT_WEIGHT:${symbol}`);
    else {
      sum += w;
      if (w > policy.limits.maxSymbolWeight) violations.push(`SYMBOL_CONCENTRATION:${symbol}`);
    }
  }
  if (sum > 1 - policy.minCashReservePct + 1e-12) violations.push("CASH_RESERVE_BREACH");
  if (sum > policy.limits.maxGrossExposurePct + 1e-12) violations.push("GROSS_EXPOSURE_LEVERAGE");
  // Turnover implied vs current weights.
  try {
    const summary = portfolioSummary(snapshot);
    const current = new Map(summary.bySymbol.map((e) => [e.key, e.weight]));
    const symbols = new Set([...current.keys(), ...Object.keys(rec.targetWeights)]);
    let turnover = 0;
    for (const s of symbols) turnover += Math.abs((rec.targetWeights[s] ?? 0) - (current.get(s) ?? 0));
    if (turnover / 2 > policy.maxTurnoverPct) violations.push("TURNOVER_LIMIT");
    if (summary.shortExposure > 0) violations.push("EXISTING_SHORT_EXPOSURE");
  } catch {
    violations.push("INVALID_SNAPSHOT");
  }
  return {
    recommendationId: rec.id,
    recommendationFingerprint: recommendationFingerprint(rec),
    approved: violations.length === 0,
    violations,
    decidedAt: now.toISOString(),
    decidedBy: "policy_gate",
  };
}

/**
 * Turn an approved recommendation into a rebalance plan. Rejected when:
 * no/negative policy decision, decision bound to different weights, or the
 * executing actor is AI (AI recommends; it never executes directly).
 * Returns a plan only — order routing still goes through SENTINEL risk.
 */
export function executeRecommendation(
  rec: AllocationRecommendation,
  decision: PolicyDecision | undefined,
  snapshot: PortfolioSnapshot,
  actor: Actor,
  rebalancePolicy: RebalancePolicy = DEFAULT_REBALANCE_POLICY,
): RebalancePlan {
  if (actor.kind === "ai") {
    throw new QuantError("AI_EXECUTION_FORBIDDEN", "AI may recommend allocations but cannot execute them");
  }
  if (!decision) {
    throw new QuantError("POLICY_APPROVAL_REQUIRED", "recommendation has no policy-gate decision");
  }
  if (decision.recommendationId !== rec.id ||
      decision.recommendationFingerprint !== recommendationFingerprint(rec)) {
    throw new QuantError("POLICY_DECISION_MISMATCH", "policy decision does not bind to this exact recommendation");
  }
  if (!decision.approved) {
    throw new QuantError("POLICY_REJECTED", `policy gate rejected: ${decision.violations.join(", ")}`);
  }
  return rebalancingPlan(snapshot, rec.targetWeights, rebalancePolicy);
}
