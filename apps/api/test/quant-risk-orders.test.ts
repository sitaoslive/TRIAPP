import { describe, expect, it } from "vitest";
import {
  DEFAULT_RISK_LIMITS,
  NotConfiguredBroker,
  OrderIntentService,
  PaperBroker,
  QuantEmergencyControls,
  QuantService,
  evaluateOrder,
  type AccountSnapshot,
  type OrderIntentDraft,
  type RiskContext,
  type RiskLimits,
} from "../src/modules/quant/index.js";

const NOW = new Date("2026-12-20T15:00:00Z");
const owner = { kind: "owner" as const, id: "owner-1" };
const ai = { kind: "ai" as const, id: "apex-omni" };

function limits(patch: Partial<RiskLimits> = {}): RiskLimits {
  return {
    ...DEFAULT_RISK_LIMITS,
    maxOrderNotional: 5_000,
    maxPositionNotional: 10_000,
    universe: ["AAA", "BBB"],
    sessionUtcHours: [[0, 24]],
    authorizedStrategies: ["trend-ma-cross"],
    authorizedAccounts: ["paper-1"],
    correlatedGroups: { tech: ["AAA", "BBB"] },
    ...patch,
  };
}
function account(patch: Partial<AccountSnapshot> = {}): AccountSnapshot {
  return {
    accountId: "paper-1", mode: "paper", cash: 50_000, equity: 50_000,
    positions: [], dailyRealizedPnl: 0, peakEquity: 50_000,
    openOrderCount: 0, ordersLastHour: 0, ...patch,
  };
}
function draft(patch: Partial<OrderIntentDraft> = {}): OrderIntentDraft {
  return {
    symbol: "AAA", side: "buy", quantity: 10, assetClass: "equity", sector: "tech",
    strategyId: "trend-ma-cross", accountId: "paper-1", mode: "paper",
    referencePrice: 100, ...patch,
  };
}
function ctx(patch: Partial<RiskContext> = {}): RiskContext {
  return {
    account: account(),
    quote: { symbol: "AAA", timestamp: NOW.toISOString(), bid: 99.9, ask: 100.1, last: 100 },
    latestVolume: 1_000_000,
    dataTimestamp: NOW.toISOString(),
    prices: { AAA: 100, BBB: 100 },
    now: NOW,
    ...patch,
  };
}
const codes = (d: OrderIntentDraft, l: RiskLimits, c: RiskContext) => evaluateOrder(d, l, c).rejections;

describe("SENTINEL risk gates (fail-closed)", () => {
  it("approves a clean paper order", () => {
    const decision = evaluateOrder(draft(), limits(), ctx());
    expect(decision.approved).toBe(true);
    expect(decision.notional).toBe(1000);
  });

  it("rejects each limit independently", () => {
    expect(codes(draft({ quantity: 100 }), limits(), ctx())).toContain("ORDER_NOTIONAL_LIMIT");
    expect(codes(draft(), limits({ maxPositionNotional: 500 }), ctx())).toContain("POSITION_NOTIONAL_LIMIT");
    expect(codes(draft(), limits({ maxGrossExposurePct: 0.01 }), ctx())).toContain("GROSS_EXPOSURE_LIMIT");
    expect(codes(draft(), limits({ maxAssetExposurePct: 0.01 }), ctx())).toContain("ASSET_EXPOSURE_LIMIT");
    expect(codes(draft(), limits({ maxSectorExposurePct: 0.01 }), ctx())).toContain("SECTOR_EXPOSURE_LIMIT");
    expect(codes(draft(), limits({ maxCorrelatedExposurePct: 0.01 }), ctx())).toContain("CORRELATED_EXPOSURE_LIMIT");
    expect(codes(draft(), limits(), ctx({ account: account({ dailyRealizedPnl: -10_000 }) }))).toContain("DAILY_LOSS_LIMIT");
    expect(codes(draft(), limits(), ctx({ account: account({ equity: 40_000, cash: 40_000 }) }))).toContain("DRAWDOWN_LIMIT");
    expect(codes(draft(), limits(), ctx({ account: account({ ordersLastHour: 99 }) }))).toContain("ORDER_FREQUENCY_LIMIT");
    expect(codes(draft(), limits(), ctx({ account: account({ openOrderCount: 99 }) }))).toContain("OPEN_ORDERS_LIMIT");
    expect(codes(draft(), limits(), ctx({ account: account({ cash: 500 }) }))).toContain("MIN_CASH_RESERVE");
    expect(codes(draft({ symbol: "ZZZ" }), limits(), ctx())).toContain("NOT_IN_UNIVERSE");
    expect(codes(draft({ strategyId: "rogue" }), limits(), ctx())).toContain("STRATEGY_NOT_AUTHORIZED");
    expect(codes(draft({ accountId: "other" }), limits(), ctx())).toContain("ACCOUNT_NOT_AUTHORIZED");
    expect(codes(draft({ mode: "research" }), limits(), ctx())).toContain("MODE_NOT_ROUTABLE");
    expect(codes(draft({ mode: "shadow" }), limits(), ctx())).toContain("MODE_NOT_ROUTABLE");
  });

  it("rejects stale/missing data, wide spread, slippage, illiquidity, closed session", () => {
    expect(codes(draft(), limits(), ctx({ dataTimestamp: "2026-12-20T10:00:00Z" }))).toContain("STALE_DATA");
    expect(codes(draft(), limits(), ctx({ dataTimestamp: undefined }))).toContain("MISSING_DATA_TIMESTAMP");
    expect(codes(draft(), limits(), ctx({ quote: undefined }))).toContain("MISSING_QUOTE");
    expect(codes(draft(), limits(), ctx({
      quote: { symbol: "AAA", timestamp: NOW.toISOString(), bid: 90, ask: 110, last: 100 },
    }))).toContain("SPREAD_TOO_WIDE");
    expect(codes(draft({ referencePrice: 50 }), limits(), ctx())).toContain("SLIPPAGE_TOO_HIGH");
    expect(codes(draft(), limits(), ctx({ latestVolume: 10 }))).toContain("INSUFFICIENT_LIQUIDITY");
    expect(codes(draft(), limits({ sessionUtcHours: [] }), ctx())).toContain("OUTSIDE_SESSION");
  });

  it("disabled capabilities are rejected by default", () => {
    expect(codes(draft({ side: "sell" }), limits(), ctx())).toContain("SHORT_DISABLED");
    expect(codes(draft({ usesMargin: true }), limits(), ctx())).toContain("MARGIN_DISABLED");
    expect(codes(draft({ leverageMultiple: 2 }), limits(), ctx())).toContain("LEVERAGE_DISABLED");
    expect(codes(draft({ assetClass: "option" }), limits(), ctx())).toContain("OPTIONS_DISABLED");
    expect(codes(draft({ assetClass: "future" }), limits(), ctx())).toContain("FUTURES_DISABLED");
    expect(codes(draft({ assetClass: "derivative" }), limits(), ctx())).toContain("DERIVATIVES_DISABLED");
    expect(codes(draft({ assetClass: "leveraged_etf" }), limits(), ctx())).toContain("LEVERAGE_DISABLED");
    expect(codes(draft({ assetClass: "crypto_spot" }), limits(), ctx())).toContain("CRYPTO_NOT_APPROVED");
    // Selling an existing long position is allowed (not a short).
    const held = ctx({ account: account({ positions: [{ symbol: "AAA", quantity: 20, averageCost: 90, sector: "tech", assetClass: "equity" }] }) });
    expect(evaluateOrder(draft({ side: "sell" }), limits(), held).approved).toBe(true);
  });
});

describe("emergency controls", () => {
  it("global/account/strategy pause and kill block orders; AI cannot resume or liquidate", () => {
    const emergency = new QuantEmergencyControls();
    emergency.pause("strategy", "trend-ma-cross", "test halt", ai, NOW);
    expect(codes(draft(), limits(), ctx({ emergency }))).toContain("EMERGENCY_HALT");
    expect(() => emergency.resume("strategy", "trend-ma-cross", ai)).toThrow(/cannot clear/);
    expect(emergency.resume("strategy", "trend-ma-cross", owner)).toBe(true);
    expect(evaluateOrder(draft(), limits(), ctx({ emergency })).approved).toBe(true);

    emergency.kill("global", "*", "kill switch", owner, NOW);
    expect(emergency.isHalted("paper-1", "trend-ma-cross")).toBe(true);
    expect(emergency.shouldCancelOpenOrders("paper-1", "trend-ma-cross")).toBe(true);
    // Kill does not liquidate; liquidation is separate + owner + exact confirmation.
    expect(() => emergency.authorizeLiquidation("paper-1", ai, "LIQUIDATE paper-1")).toThrow(/only the owner/);
    expect(() => emergency.authorizeLiquidation("paper-1", owner, "yes")).toThrow(/confirmation/);
    expect(emergency.authorizeLiquidation("paper-1", owner, "LIQUIDATE paper-1").accountId).toBe("paper-1");
  });
});

describe("order intents: idempotency, state machine, partial fills, reconciliation", () => {
  it("duplicate idempotency key returns same intent, never a second order", () => {
    const svc = new OrderIntentService();
    const first = svc.createIntent({ idempotencyKey: "k-1", draft: draft(), limits: limits(), riskContext: ctx(), now: NOW });
    const second = svc.createIntent({ idempotencyKey: "k-1", draft: draft(), limits: limits(), riskContext: ctx(), now: NOW });
    expect(first.intent.state).toBe("risk_approved");
    expect(second.duplicate).toBe(true);
    expect(second.intent.id).toBe(first.intent.id);
    expect(svc.list()).toHaveLength(1);
  });

  it("risk-rejected intent cannot be submitted; partial fills then fill; overfill rejected", () => {
    const svc = new OrderIntentService();
    const rejected = svc.createIntent({
      idempotencyKey: "k-bad", draft: draft({ symbol: "ZZZ" }), limits: limits(), riskContext: ctx(), now: NOW,
    });
    expect(rejected.intent.state).toBe("risk_rejected");
    expect(() => svc.markSubmitted(rejected.intent.id, "x")).toThrow(/illegal transition/);

    const ok = svc.createIntent({ idempotencyKey: "k-2", draft: draft(), limits: limits(), riskContext: ctx(), now: NOW });
    svc.markSubmitted(ok.intent.id, "paper_1", NOW);
    expect(svc.recordFill(ok.intent.id, 4, 100.1, NOW).state).toBe("partially_filled");
    expect(() => svc.recordFill(ok.intent.id, 7, 100.1, NOW)).toThrow(/exceeds/);
    const filled = svc.recordFill(ok.intent.id, 6, 100.3, NOW);
    expect(filled.state).toBe("filled");
    expect(filled.averageFillPrice).toBeCloseTo((4 * 100.1 + 6 * 100.3) / 10, 10);
    expect(() => svc.cancel(ok.intent.id)).toThrow(/illegal transition/);

    const rec = svc.reconcile([
      { brokerOrderId: "paper_1", state: "filled", filledQuantity: 10 },
      { brokerOrderId: "unknown-9", state: "filled", filledQuantity: 1 },
    ]);
    expect(rec.matched).toContain(ok.intent.id);
    expect(rec.unknownBrokerOrders).toContain("unknown-9");
  });

  it("paper broker simulates from quotes and refuses live; unconfigured broker refuses", async () => {
    const svc = new OrderIntentService();
    const { intent } = svc.createIntent({ idempotencyKey: "k-3", draft: draft(), limits: limits(), riskContext: ctx(), now: NOW });
    const paper = new PaperBroker([{ symbol: "AAA", timestamp: NOW.toISOString(), bid: 99.9, ask: 100.1, last: 100 }], 3);
    const fill = paper.simulateFill(intent);
    expect(fill).toEqual({ quantity: 3, price: 100.1, simulated: true });
    await expect(paper.submit({ ...intent, draft: draft({ mode: "restricted_live" }) })).rejects.toThrow(/refuses/);
    const alpaca = new NotConfiguredBroker("alpaca");
    expect(alpaca.status()).toBe("not_configured");
    await expect(alpaca.submit(intent)).rejects.toThrow(/not configured/);
  });

  it("QuantService paper flow fills simulated; duplicate submission is idempotent", async () => {
    const svc = new QuantService({
      paperAccount: { accountId: "paper-1", mode: "paper", credentialRef: "vault:paper", queueName: "q-paper" },
      riskLimits: limits(),
    });
    const input = {
      idempotencyKey: "svc-1",
      draft: { symbol: "AAA", side: "buy" as const, quantity: 10, assetClass: "equity" as const, sector: "tech", strategyId: "trend-ma-cross", accountId: "paper-1", referencePrice: 100 },
      riskContext: {
        account: account(),
        quote: { symbol: "AAA", timestamp: NOW.toISOString(), bid: 99.9, ask: 100.1, last: 100 },
        latestVolume: 1_000_000, dataTimestamp: NOW.toISOString(),
        prices: { AAA: 100 }, now: NOW,
      },
      paperQuotes: [{ symbol: "AAA", timestamp: NOW.toISOString(), bid: 99.9, ask: 100.1, last: 100 }],
      now: NOW,
    };
    const first = await svc.submitOrder(input);
    expect(first.state).toBe("filled");
    expect(first.simulated).toBe(true);
    const second = await svc.submitOrder(input);
    expect(second.duplicate).toBe(true);
    expect(second.intentId).toBe(first.intentId);
  });
});
