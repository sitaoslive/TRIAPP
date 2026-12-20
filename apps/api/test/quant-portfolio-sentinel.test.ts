import { describe, expect, it } from "vitest";
import { QuantEmergencyControls } from "../src/modules/quant/emergency.js";
import {
  allocateCapital,
  cashManagement,
  concentrationCheck,
  correlationMatrix,
  diversificationAnalysis,
  drawdownMonitoring,
  executeRecommendation,
  exposureMonitoring,
  portfolioSummary,
  rebalancingPlan,
  riskBudgeting,
  validateRecommendation,
  DEFAULT_CONCENTRATION_LIMITS,
  type AllocationPolicy,
  type PortfolioSnapshot,
} from "../src/modules/quant/portfolio.js";
import {
  DEFAULT_RISK_LIMITS,
  type OrderIntentDraft,
  type RiskLimits,
} from "../src/modules/quant/risk.js";
import {
  DEFAULT_AUTO_LIQUIDATION_POLICY,
  SentinelEmergencyManager,
  SlidingWindowRateLimiter,
  autoLiquidationAllowed,
  detectDuplicateOrders,
  detectUnexpectedPositions,
  enabledProhibitedCapabilities,
  evaluateExtendedPreTrade,
  evaluatePostTrade,
  orderFingerprint,
  prohibitedDefaultsIntact,
  sentinelBlocksLive,
  validateSentinelConfig,
  type ExtendedRiskContext,
} from "../src/modules/quant/sentinel-controls.js";
import type { AccountSnapshot } from "../src/modules/quant/types.js";

const NOW = new Date("2026-12-20T15:00:00Z");
const owner = { kind: "owner" as const, id: "owner-1" };
const ai = { kind: "ai" as const, id: "apex-omni" };
const system = { kind: "system" as const, id: "sentinel" };

function snapshot(patch: Partial<PortfolioSnapshot> = {}): PortfolioSnapshot {
  return {
    asOf: NOW.toISOString(),
    accounts: [{ accountId: "paper-1", cash: 5_000, peakEquity: 10_000 }],
    holdings: [
      { symbol: "AAA", strategyId: "s1", accountId: "paper-1", quantity: 30, price: 100, sector: "tech", assetClass: "equity" },
      { symbol: "BBB", strategyId: "s2", accountId: "paper-1", quantity: 20, price: 100, sector: "energy", assetClass: "etf" },
    ],
    ...patch,
  };
} // equity 10_000, AAA 30%, BBB 20%, cash 50%

describe("§12 portfolio intelligence", () => {
  it("summary: weights by symbol/strategy/sector/account, exposure, cash", () => {
    const s = portfolioSummary(snapshot());
    expect(s.totalEquity).toBe(10_000);
    expect(s.cashWeight).toBeCloseTo(0.5);
    expect(s.bySymbol[0]).toMatchObject({ key: "AAA", weight: 0.3 });
    expect(s.byStrategy.map((e) => e.key)).toEqual(["s1", "s2"]);
    expect(s.bySector.map((e) => e.key)).toEqual(["tech", "energy"]);
    expect(s.leverageRatio).toBeCloseTo(0.5);
    expect(s.shortExposure).toBe(0);
  });

  it("summary fails closed on unknown price / non-positive equity", () => {
    expect(() => portfolioSummary(snapshot({
      holdings: [{ symbol: "AAA", strategyId: "s1", accountId: "paper-1", quantity: 1, price: 0, assetClass: "equity" }],
    }))).toThrow(/price > 0/);
    expect(() => portfolioSummary(snapshot({
      accounts: [{ accountId: "paper-1", cash: -10_000, peakEquity: 1 }],
    }))).toThrow(/total equity/);
  });

  it("cash management: reserve, deployable, shortfall", () => {
    const ok = cashManagement(portfolioSummary(snapshot()), { minCashReservePct: 0.1 });
    expect(ok).toMatchObject({ requiredReserve: 1_000, deployableCash: 4_000, reserveSatisfied: true });
    const short = cashManagement(portfolioSummary(snapshot()), { minCashReservePct: 0.6 });
    expect(short.reserveSatisfied).toBe(false);
    expect(short.reserveShortfall).toBe(1_000);
    expect(short.deployableCash).toBe(0);
  });

  it("capital allocation respects cash reserve; rejects over-allocation/short", () => {
    const a = allocateCapital(10_000, { s1: 0.5, s2: 0.3 }, { minCashReservePct: 0.1 });
    expect(a.allocations).toEqual([
      { strategyId: "s1", weight: 0.5, amount: 5_000 },
      { strategyId: "s2", weight: 0.3, amount: 3_000 },
    ]);
    expect(a.unallocated).toBe(1_000);
    expect(() => allocateCapital(10_000, { s1: 0.95 }, { minCashReservePct: 0.1 })).toThrow(/exceeds/);
    expect(() => allocateCapital(10_000, { s1: -0.1 }, { minCashReservePct: 0 })).toThrow(/short/);
  });

  it("correlation matrix: values, symmetry, instability warnings", () => {
    const up = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 0.01 : -0.005) + i * 0.0001);
    const same = [...up];
    const flat = Array.from({ length: 40 }, () => 0.001);
    const c = correlationMatrix({ AAA: up, BBB: same, CCC: flat });
    expect(c.matrix[0]![1]).toBeCloseTo(1);
    expect(c.matrix[0]![2]).toBeNull(); // zero variance undefined, not fabricated
    expect(c.warnings.some((w) => w.startsWith("ZERO_VARIANCE"))).toBe(true);
    expect(c.stable).toBe(false);
    const small = correlationMatrix({ AAA: [0.01, -0.02, 0.03], BBB: [0.02, -0.01, 0.01] });
    expect(small.warnings).toContain("SMALL_SAMPLE_CORRELATION_UNSTABLE");
    expect(small.observations).toBe(3);
  });

  it("diversification + concentration + exposure breaches", () => {
    const s = portfolioSummary(snapshot());
    const d = diversificationAnalysis(s);
    expect(d.positionCount).toBe(2);
    expect(d.effectivePositions).toBeCloseTo(1 / (0.6 ** 2 + 0.4 ** 2));
    expect(d.maxWeightSymbol).toBe("AAA");
    expect(d.warnings).toContain("NO_CORRELATION_SUPPLIED");
    const breaches = concentrationCheck(s); // AAA 30% > 25% default
    expect(breaches.map((b) => b.code)).toContain("SYMBOL_CONCENTRATION");
    expect(exposureMonitoring(s).grossPct).toBeCloseTo(0.5);
    const levered = portfolioSummary(snapshot({
      accounts: [{ accountId: "paper-1", cash: 0, peakEquity: 10_000 }],
      holdings: [
        { symbol: "AAA", strategyId: "s1", accountId: "paper-1", quantity: 80, price: 100, sector: "tech", assetClass: "equity" },
        { symbol: "BBB", strategyId: "s1", accountId: "paper-1", quantity: -30, price: 100, sector: "tech", assetClass: "equity" },
      ],
    }));
    const codes = concentrationCheck(levered).map((b) => b.code);
    expect(codes).toContain("GROSS_EXPOSURE_LEVERAGE");
    expect(codes).toContain("SHORT_EXPOSURE_PRESENT");
  });

  it("risk budgeting: contributions sum to portfolio vol; missing corr fails closed", () => {
    const series = Array.from({ length: 40 }, (_, i) => (i % 3 - 1) * 0.01);
    const corr = correlationMatrix({ AAA: series, BBB: series.map((x) => -x) });
    const budget = riskBudgeting({ AAA: 0.6, BBB: 0.4 }, { AAA: 0.2, BBB: 0.1 }, corr);
    const sum = budget.contributions.reduce((a, c) => a + c.componentVolatility, 0);
    expect(sum).toBeCloseTo(budget.portfolioVolatility, 10);
    expect(budget.contributions.reduce((a, c) => a + c.pctOfRisk, 0)).toBeCloseTo(1, 10);
    expect(() => riskBudgeting({ AAA: 0.5, ZZZ: 0.5 }, { AAA: 0.2, ZZZ: 0.2 }, corr))
      .toThrow(/refusing to assume/);
  });

  it("drawdown monitoring: current, max over series, breach flag", () => {
    const dd = drawdownMonitoring(8_500, 10_000, 0.1, [10_000, 9_000, 9_500, 8_500]);
    expect(dd.currentDrawdownPct).toBeCloseTo(-0.15);
    expect(dd.maxDrawdownPct).toBeCloseTo(-0.15);
    expect(dd.breached).toBe(true);
    expect(drawdownMonitoring(9_800, 10_000, 0.1).breached).toBe(false);
  });

  it("rebalancing respects no-trade band, min size, costs, cash reserve, no shorting", () => {
    // AAA 30% -> target 31% inside 2% band: skipped. BBB 20% -> 10%: sell 1_000.
    const plan = rebalancingPlan(snapshot(), { AAA: 0.31, BBB: 0.1 });
    expect(plan.skipped).toContainEqual(expect.objectContaining({ symbol: "AAA", reason: "INSIDE_NO_TRADE_BAND" }));
    expect(plan.trades).toEqual([expect.objectContaining({ symbol: "BBB", side: "sell", notional: 1_000 })]);
    expect(plan.totalEstimatedCost).toBeCloseTo(1); // 10bps of 1_000
    expect(plan.cashReserveSatisfied).toBe(true);
    // Below min trade size
    const tiny = rebalancingPlan(snapshot(), { AAA: 0.24, BBB: 0.2 },
      { noTradeBandPct: 0, minTradeNotional: 1_000, transactionCostBps: 10, minCashReservePct: 0.05 });
    expect(tiny.trades).toHaveLength(0);
    expect(tiny.skipped[0]!.reason).toBe("BELOW_MIN_TRADE_SIZE");
    // Full exit sells only what is held; target breaching reserve rejected
    const exit = rebalancingPlan(snapshot(), { AAA: 0, BBB: 0 });
    expect(exit.trades.every((t) => t.side === "sell")).toBe(true);
    expect(exit.projectedCash).toBeLessThan(10_000); // costs deducted
    expect(() => rebalancingPlan(snapshot(), { AAA: 0.99 })).toThrow(/cash reserve/);
    expect(() => rebalancingPlan(snapshot(), { AAA: -0.1 })).toThrow(/shorting/);
    // Buys scaled to available cash after reserve
    const poor = snapshot({ accounts: [{ accountId: "paper-1", cash: 600, peakEquity: 10_000 }] });
    const buyPlan = rebalancingPlan(poor, { AAA: 0.3, BBB: 0.2, CCC: 0.05 },
      { noTradeBandPct: 0.01, minTradeNotional: 10, transactionCostBps: 0, minCashReservePct: 0.05 });
    const buys = buyPlan.trades.filter((t) => t.side === "buy");
    expect(buys.reduce((a, t) => a + t.notional, 0)).toBeLessThanOrEqual(600 - 0.05 * buyPlan.projectedCash + 500);
    expect(buyPlan.cashReserveSatisfied).toBe(true);
  });

  it("AI recommendation requires policy approval; AI cannot execute; tampering invalidates", () => {
    const policy: AllocationPolicy = {
      limits: DEFAULT_CONCENTRATION_LIMITS, minCashReservePct: 0.05,
      approvedSymbols: ["AAA", "BBB"], maxTurnoverPct: 0.5,
    };
    const rec = {
      id: "rec-1", proposedBy: ai, targetWeights: { AAA: 0.25, BBB: 0.2 },
      rationale: "trim concentration", createdAt: NOW.toISOString(),
    };
    // No decision -> cannot execute
    expect(() => executeRecommendation(rec, undefined, snapshot(), system))
      .toThrow(/POLICY_APPROVAL_REQUIRED|no policy-gate/);
    const decision = validateRecommendation(rec, snapshot(), policy, NOW);
    expect(decision.approved).toBe(true);
    // AI executor rejected even with approval
    expect(() => executeRecommendation(rec, decision, snapshot(), ai)).toThrow(/cannot execute/);
    // System executes approved plan
    const plan = executeRecommendation(rec, decision, snapshot(), system);
    expect(plan.trades.length).toBeGreaterThan(0);
    // Tampered weights invalidate the decision binding
    const tampered = { ...rec, targetWeights: { AAA: 0.25, BBB: 0.24 } };
    expect(() => executeRecommendation(tampered, decision, snapshot(), system)).toThrow(/does not bind/);
    // Policy gate rejects unapproved symbol / concentration / cash breach
    const bad = { ...rec, id: "rec-2", targetWeights: { AAA: 0.9, ZZZ: 0.05 } };
    const badDecision = validateRecommendation(bad, snapshot(), policy, NOW);
    expect(badDecision.approved).toBe(false);
    expect(badDecision.violations.join()).toMatch(/SYMBOL_NOT_APPROVED:ZZZ/);
    expect(badDecision.violations.join()).toMatch(/SYMBOL_CONCENTRATION:AAA/);
    expect(() => executeRecommendation(bad, badDecision, snapshot(), owner)).toThrow(/policy gate rejected/);
  });
});

/* ------------------------------------------------------------- §13 SENTINEL */

function limits(patch: Partial<RiskLimits> = {}): RiskLimits {
  return {
    ...DEFAULT_RISK_LIMITS,
    maxOrderNotional: 5_000, maxPositionNotional: 10_000,
    universe: ["AAA", "BBB"], sessionUtcHours: [[0, 24]],
    authorizedStrategies: ["s1"], authorizedAccounts: ["paper-1"],
    correlatedGroups: { tech: ["AAA", "BBB"] },
    ...patch,
  };
}
function account(patch: Partial<AccountSnapshot> = {}): AccountSnapshot {
  return {
    accountId: "paper-1", mode: "paper", cash: 50_000, equity: 50_000, positions: [],
    dailyRealizedPnl: 0, peakEquity: 50_000, openOrderCount: 0, ordersLastHour: 0, ...patch,
  };
}
function draft(patch: Partial<OrderIntentDraft> = {}): OrderIntentDraft {
  return {
    symbol: "AAA", side: "buy", quantity: 10, assetClass: "equity", sector: "tech",
    strategyId: "s1", accountId: "paper-1", mode: "paper", referencePrice: 100, ...patch,
  };
}
function ctx(patch: Partial<ExtendedRiskContext> = {}): ExtendedRiskContext {
  return {
    account: account(),
    quote: { symbol: "AAA", timestamp: NOW.toISOString(), bid: 99.9, ask: 100.1, last: 100 },
    latestVolume: 1_000_000, dataTimestamp: NOW.toISOString(),
    prices: { AAA: 100, BBB: 100 }, now: NOW,
    brokerStatus: "configured",
    brokerHeartbeatAt: NOW.toISOString(), dataHeartbeatAt: NOW.toISOString(),
    haltedSymbols: [], recentOrderTimestampsMs: [], recentOrderFingerprints: [],
    ...patch,
  };
}
function without<T extends object>(obj: T, key: keyof T): T {
  const copy = { ...obj };
  delete copy[key];
  return copy;
}
const ext = (d: OrderIntentDraft, l: Partial<RiskLimits> | undefined, c: ExtendedRiskContext) =>
  evaluateExtendedPreTrade(d, l, c);

describe("§13 SENTINEL config + prohibited defaults", () => {
  it("prohibited capabilities are off by default and verified", () => {
    expect(prohibitedDefaultsIntact()).toBe(true);
    expect(enabledProhibitedCapabilities(DEFAULT_RISK_LIMITS.capabilities)).toEqual([]);
    const on = { ...DEFAULT_RISK_LIMITS.capabilities, allowShort: true, allowOptions: true };
    expect(enabledProhibitedCapabilities(on)).toEqual(expect.arrayContaining(["short", "options"]));
    expect(prohibitedDefaultsIntact(on)).toBe(false);
  });

  it("missing/invalid config blocks live explicitly and blocks routing", () => {
    expect(sentinelBlocksLive(undefined)).toBe(true);
    expect(validateSentinelConfig(undefined)).toMatchObject({ valid: false, blocksLive: true, blocksRouting: true });
    expect(sentinelBlocksLive({})).toBe(true);
    expect(sentinelBlocksLive(DEFAULT_RISK_LIMITS)).toBe(true); // empty universe/session/auth
    expect(sentinelBlocksLive(limits())).toBe(false);
    expect(validateSentinelConfig(limits({ maxOrderNotional: Number.NaN })).problems)
      .toContain("INVALID_OR_MISSING:maxOrderNotional");
    expect(validateSentinelConfig(limits({ maxGrossExposurePct: 1.5 })).valid).toBe(false);
    // Prohibited capability without recorded owner authorization = invalid config
    const lev = limits({ capabilities: { ...DEFAULT_RISK_LIMITS.capabilities, allowLeverage: true } });
    expect(validateSentinelConfig(lev).problems.join()).toMatch(/PROHIBITED_CAPABILITY/);
    expect(validateSentinelConfig(lev, { mode: "paper", ownerCapabilityAuthorization: "owner-1" }).valid).toBe(true);
    const crypto = limits({ capabilities: { ...DEFAULT_RISK_LIMITS.capabilities, approvedCryptoSymbols: ["BTC"] } });
    expect(validateSentinelConfig(crypto).problems.join()).toMatch(/CRYPTO_APPROVAL/);
  });

  it("extended pre-trade: clean order passes; missing config blocks live by name", () => {
    expect(ext(draft(), limits(), ctx()).approved).toBe(true);
    const live = ext(draft({ mode: "restricted_live" }), undefined,
      ctx({ account: account({ mode: "restricted_live" }) }));
    expect(live.approved).toBe(false);
    expect(live.rejections).toContain("MISSING_CONFIG_BLOCKS_LIVE");
    expect(ext(draft(), undefined, ctx()).rejections).toContain("SENTINEL_CONFIG_INVALID");
  });

  it.each([
    ["broker disconnected", draft(), limits(), ctx({ brokerStatus: "disconnected" }), "BROKER_NOT_CONNECTED"],
    ["broker status missing", draft(), limits(), without(ctx(), "brokerStatus"), "BROKER_NOT_CONNECTED"],
    ["broker heartbeat stale", draft(), limits(), ctx({ brokerHeartbeatAt: "2026-12-20T14:00:00Z" }), "BROKER_HEARTBEAT_STALE"],
    ["data heartbeat missing", draft(), limits(), without(ctx(), "dataHeartbeatAt"), "DATA_HEARTBEAT_STALE"],
    ["market halted", draft(), limits(), ctx({ haltedSymbols: ["AAA"] }), "MARKET_HALTED"],
    ["halt status unknown", draft(), limits(), without(ctx(), "haltedSymbols"), "HALT_STATUS_UNKNOWN"],
    ["crossed quote", draft(), limits(), ctx({ quote: { symbol: "AAA", timestamp: NOW.toISOString(), bid: 101, ask: 100, last: 100 } }), "QUOTE_CROSSED_OR_INVALID"],
    ["stale quote", draft(), limits(), ctx({ quote: { symbol: "AAA", timestamp: "2026-12-20T14:00:00Z", bid: 99.9, ask: 100.1, last: 100 } }), "QUOTE_STALE"],
    ["sector unknown", without(draft(), "sector"), limits(), ctx(), "SECTOR_UNKNOWN"],
    ["mode/account mismatch", draft(), limits(), ctx({ account: account({ mode: "shadow" }) }), "MODE_ACCOUNT_MISMATCH"],
    ["order history unknown", draft(), limits(), without(ctx(), "recentOrderTimestampsMs"), "ORDER_HISTORY_UNKNOWN"],
    ["duplicate suspect", draft(), limits(), ctx({ recentOrderFingerprints: [orderFingerprint(draft())] }), "DUPLICATE_ORDER_SUSPECT"],
  ])("extended pre-trade blocks: %s", (_name, d, l, c, code) => {
    const r = ext(d as OrderIntentDraft, l as RiskLimits, c as ExtendedRiskContext);
    expect(r.approved).toBe(false);
    expect(r.rejections).toContain(code);
  });

  it("sliding-window rate limit blocks bursts beyond hourly counter", () => {
    const recent = Array.from({ length: 5 }, (_, i) => NOW.getTime() - i * 1_000);
    expect(ext(draft(), limits(), ctx({ recentOrderTimestampsMs: recent })).rejections)
      .toContain("ORDER_RATE_LIMIT_WINDOW");
    const limiter = new SlidingWindowRateLimiter(2, 60_000);
    expect(limiter.tryAcquire("paper-1", NOW.getTime())).toBe(true);
    expect(limiter.tryAcquire("paper-1", NOW.getTime())).toBe(true);
    expect(limiter.tryAcquire("paper-1", NOW.getTime())).toBe(false);
    expect(limiter.tryAcquire("paper-1", NOW.getTime() + 61_000)).toBe(true);
  });

  it("inherited risk.ts gates still apply through extended evaluation", () => {
    expect(ext(draft({ assetClass: "option" }), limits(), ctx()).rejections).toContain("OPTIONS_DISABLED");
    expect(ext(draft({ assetClass: "crypto_spot", symbol: "BTC" }),
      limits({ universe: ["AAA", "BTC"] }), ctx()).rejections).toContain("CRYPTO_NOT_APPROVED");
    expect(ext(draft({ side: "sell", quantity: 5 }), limits(), ctx()).rejections).toContain("SHORT_DISABLED");
    expect(ext(draft({ usesMargin: true }), limits(), ctx()).rejections).toContain("MARGIN_DISABLED");
    expect(ext(draft({ leverageMultiple: 2 }), limits(), ctx()).rejections).toContain("LEVERAGE_DISABLED");
    expect(ext(draft({ assetClass: "future" }), limits(), ctx()).rejections).toContain("FUTURES_DISABLED");
    expect(ext(draft({ assetClass: "leveraged_etf" }), limits(), ctx()).rejections).toContain("LEVERAGE_DISABLED");
  });
});

describe("§13 post-trade checks + automatic suspension", () => {
  it("clean account: no breach, no suspension", () => {
    const emergency = new QuantEmergencyControls();
    const r = evaluatePostTrade(account(), { AAA: 100 }, limits(), emergency, NOW);
    expect(r).toMatchObject({ breaches: [], suspended: false });
    expect(emergency.isHalted("paper-1", "s1")).toBe(false);
  });

  it.each([
    ["drawdown", account({ equity: 40_000 }), "DRAWDOWN_BREACH"],
    ["daily loss", account({ dailyRealizedPnl: -500 }), "DAILY_LOSS_BREACH"],
    ["negative cash", account({ cash: -100 }), "NEGATIVE_CASH_MARGIN"],
    ["short position", account({ positions: [{ symbol: "AAA", quantity: -10, averageCost: 100, sector: "tech", assetClass: "equity" }] }), "SHORT_POSITION:AAA"],
    ["prohibited option", account({ positions: [{ symbol: "AAA", quantity: 10, averageCost: 100, sector: "tech", assetClass: "option" }] }), "PROHIBITED_POSITION:AAA"],
    ["unapproved crypto", account({ positions: [{ symbol: "BTC", quantity: 1, averageCost: 100, sector: "crypto", assetClass: "crypto_spot" }] }), "UNAPPROVED_CRYPTO_POSITION:BTC"],
    ["unknown price", account({ positions: [{ symbol: "ZZZ", quantity: 10, averageCost: 100, sector: "tech", assetClass: "equity" }] }), "UNKNOWN_PRICE:ZZZ"],
    ["asset concentration", account({ equity: 10_000, peakEquity: 10_000, positions: [{ symbol: "AAA", quantity: 40, averageCost: 100, sector: "tech", assetClass: "equity" }] }), "ASSET_EXPOSURE_BREACH:AAA"],
    ["correlated exposure", account({ equity: 10_000, peakEquity: 10_000, positions: [
      { symbol: "AAA", quantity: 20, averageCost: 100, sector: "tech", assetClass: "equity" },
      { symbol: "BBB", quantity: 25, averageCost: 100, sector: "energy", assetClass: "etf" },
    ] }), "CORRELATED_EXPOSURE_BREACH:tech"],
  ])("post-trade breach suspends account: %s", (_name, acct, code) => {
    const emergency = new QuantEmergencyControls();
    const r = evaluatePostTrade(acct as AccountSnapshot, { AAA: 100, BBB: 100, BTC: 100 }, limits(), emergency, NOW);
    expect(r.breaches).toContain(code);
    expect(r.suspended).toBe(true);
    expect(emergency.isHalted("paper-1", "s1")).toBe(true);
    expect(r.notification).toMatchObject({ kind: "post_trade_suspension", severity: "critical", delivered: false });
    // Suspension is pause-only: no cancel/liquidation intent.
    expect(emergency.shouldCancelOpenOrders("paper-1", "s1")).toBe(false);
  });
});

describe("§14 emergency controls expansion", () => {
  it("stop/cancel/liquidate are distinct operations", () => {
    const mgr = new SentinelEmergencyManager();
    const stop = mgr.requestOperation("stop_new_orders", "account", "paper-1", "review", owner, NOW);
    expect(stop.doesNot).toEqual(expect.arrayContaining(["cancel_open_orders", "liquidate"]));
    expect(mgr.controls.isHalted("paper-1", "s1")).toBe(true);
    expect(mgr.controls.shouldCancelOpenOrders("paper-1", "s1")).toBe(false);

    const mgr2 = new SentinelEmergencyManager();
    const cancel = mgr2.requestOperation("cancel_open_orders", "account", "paper-1", "stale orders", owner, NOW);
    expect(cancel.doesNot).toContain("liquidate");
    expect(mgr2.controls.isHalted("paper-1", "s1")).toBe(false); // cancel alone does not halt

    const mgr3 = new SentinelEmergencyManager();
    mgr3.kill("global", "*", "incident", owner, NOW);
    expect(mgr3.controls.isHalted("paper-1", "s1")).toBe(true);
    expect(mgr3.controls.shouldCancelOpenOrders("paper-1", "s1")).toBe(true);
    expect(mgr3.listOperations().map((o) => o.operation)).toEqual(["stop_new_orders", "cancel_open_orders"]);
    expect(mgr3.listOperations().every((o) => o.doesNot.includes("liquidate"))).toBe(true);
    expect(mgr3.listNotifications()[0]).toMatchObject({ kind: "emergency_kill", requiresOwnerAction: true });
  });

  it("liquidation: owner-only + exact confirmation; AI rejected", () => {
    const mgr = new SentinelEmergencyManager();
    expect(() => mgr.requestOperation("liquidate", "account", "paper-1", "exit", ai, NOW, "LIQUIDATE paper-1"))
      .toThrow(/only the owner/);
    expect(() => mgr.requestOperation("liquidate", "account", "paper-1", "exit", owner, NOW, "yes"))
      .toThrow(/confirmation/);
    const ok = mgr.requestOperation("liquidate", "account", "paper-1", "exit", owner, NOW, "LIQUIDATE paper-1");
    expect(ok.operation).toBe("liquidate");
  });

  it("auto-liquidation off by default; needs separate authorization + tested evidence", () => {
    expect(autoLiquidationAllowed(DEFAULT_AUTO_LIQUIDATION_POLICY)).toBe(false);
    const mgr = new SentinelEmergencyManager();
    expect(() => mgr.attemptAutoLiquidation("paper-1", "breach", NOW)).toThrow(/AUTO_LIQUIDATION_DISABLED|separately/);
    const untested = new SentinelEmergencyManager(new QuantEmergencyControls(),
      { enabled: true, separatelyAuthorizedBy: "owner-1" });
    expect(() => untested.attemptAutoLiquidation("paper-1", "breach", NOW)).toThrow(/separately/);
    const tested = new SentinelEmergencyManager(new QuantEmergencyControls(), {
      enabled: true, separatelyAuthorizedBy: "owner-1",
      testedAt: NOW.toISOString(), testEvidenceRef: "drill-2026-12-20",
    });
    expect(tested.attemptAutoLiquidation("paper-1", "breach", NOW).operation).toBe("liquidate");
  });

  it("outage detection: stale/never-seen heartbeat halts + notifies, fresh does not", () => {
    const mgr = new SentinelEmergencyManager();
    mgr.heartbeat("broker", NOW);
    expect(mgr.checkOutages(["broker"], 60_000, "account", "paper-1", NOW)).toEqual({ stale: [], halted: false });
    const r = mgr.checkOutages(["broker", "data-feed"], 60_000, "account", "paper-1",
      new Date(NOW.getTime() + 120_000));
    expect(r.stale).toEqual(expect.arrayContaining(["broker", "data-feed"]));
    expect(r.halted).toBe(true);
    expect(mgr.controls.isHalted("paper-1", "s1")).toBe(true);
    expect(mgr.listNotifications().some((n) => n.kind === "outage_detected")).toBe(true);
  });

  it("unexpected/missing/mismatched position detection", () => {
    const diffs = detectUnexpectedPositions(
      [{ symbol: "AAA", quantity: 10 }, { symbol: "BBB", quantity: 5 }, { symbol: "CCC", quantity: 3 }],
      [{ symbol: "AAA", quantity: 10 }, { symbol: "BBB", quantity: 7 }, { symbol: "DDD", quantity: 1 }],
    );
    expect(diffs).toEqual([
      { symbol: "BBB", expected: 5, actual: 7, kind: "quantity_mismatch" },
      { symbol: "CCC", expected: 3, actual: 0, kind: "missing" },
      { symbol: "DDD", expected: 0, actual: 1, kind: "unexpected" },
    ]);
    expect(detectUnexpectedPositions([{ symbol: "AAA", quantity: 10 }], [{ symbol: "AAA", quantity: 10 }])).toEqual([]);
  });

  it("duplicate order detection by idempotency key and content fingerprint", () => {
    const orders = [
      { id: "o1", idempotencyKey: "k1", draft: draft(), createdAtMs: NOW.getTime() },
      { id: "o2", idempotencyKey: "k1", draft: draft({ quantity: 99 }), createdAtMs: NOW.getTime() + 1_000 },
      { id: "o3", idempotencyKey: "k2", draft: draft(), createdAtMs: NOW.getTime() + 2_000 },
      { id: "o4", idempotencyKey: "k3", draft: draft({ symbol: "BBB" }), createdAtMs: NOW.getTime() + 3_000 },
    ];
    const groups = detectDuplicateOrders(orders);
    expect(groups).toContainEqual(expect.objectContaining({ kind: "idempotency_key", orderIds: ["o1", "o2"] }));
    expect(groups).toContainEqual(expect.objectContaining({ kind: "content_fingerprint", orderIds: ["o1", "o3"] }));
    expect(detectDuplicateOrders([orders[0]!, orders[3]!])).toEqual([]);
  });

  it("reconciliation failure escalates to suspension; clean result does not", () => {
    const mgr = new SentinelEmergencyManager();
    expect(mgr.escalateReconciliation({ mismatched: [], unknownBrokerOrders: [] }, "paper-1", NOW).escalated).toBe(false);
    const r = mgr.escalateReconciliation({ mismatched: [{ intentId: "x" }], unknownBrokerOrders: ["b1"] }, "paper-1", NOW);
    expect(r.escalated).toBe(true);
    expect(mgr.controls.isHalted("paper-1", "s1")).toBe(true);
    expect(r.notification).toMatchObject({ kind: "reconciliation_failure", severity: "critical" });
  });

  it("manual recovery: checks required, AI cannot certify or resume, owner resumes", () => {
    const mgr = new SentinelEmergencyManager();
    mgr.kill("account", "paper-1", "incident", owner, NOW);
    const c = mgr.openRecovery("account", "paper-1", "incident review", NOW);
    expect(() => mgr.resumeRecovery(c.id, owner, NOW)).toThrow(/all checks/);
    expect(() => mgr.completeRecoveryCheck(c.id, "positions_reconciled", ai)).toThrow(/AI cannot certify/);
    for (const check of c.requiredChecks) mgr.completeRecoveryCheck(c.id, check, system);
    expect(c.state).toBe("owner_review");
    expect(() => mgr.resumeRecovery(c.id, ai, NOW)).toThrow(/cannot resume/);
    expect(() => mgr.resumeRecovery(c.id, system, NOW)).toThrow(/cannot resume/);
    expect(mgr.controls.isHalted("paper-1", "s1")).toBe(true); // still halted
    const resumed = mgr.resumeRecovery(c.id, owner, NOW);
    expect(resumed.state).toBe("resumed");
    expect(mgr.controls.isHalted("paper-1", "s1")).toBe(false);
    expect(mgr.listNotifications().some((n) => n.kind === "recovery_resumed")).toBe(true);
  });
});
