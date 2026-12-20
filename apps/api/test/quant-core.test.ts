import { describe, expect, it } from "vitest";
import {
  QuantService,
  analyzePerformance,
  assertSameEnvironment,
  changeMode,
  createBotAdapters,
  defaultQuantConfig,
  isLiveEnabled,
  maxDrawdown,
  sharpeRatio,
  sortinoRatio,
  validateBars,
  validateQuantConfig,
  authorizeWithdrawal,
  QuantLedger,
  type BarSeries,
} from "../src/modules/quant/index.js";

const owner = { kind: "owner" as const, id: "owner-1" };
const ai = { kind: "ai" as const, id: "apex-omni" };
const paperAccount = { accountId: "paper-1", mode: "paper" as const, credentialRef: "vault:paper", queueName: "q-paper" };

function series(closes: number[], symbol = "AAA"): BarSeries {
  return {
    symbol,
    source: "fixture",
    fetchedAt: "2026-12-20T00:00:00Z",
    bars: closes.map((close, i) => ({
      symbol,
      timestamp: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
      open: close, high: close * 1.01, low: close * 0.99, close, volume: 1_000_000,
    })),
  };
}

describe("quant modes", () => {
  it("defaults to paper and live is disabled", () => {
    const svc = new QuantService({ paperAccount });
    expect(svc.mode()).toBe("paper");
    expect(svc.liveEnabled()).toBe(false);
    expect(svc.brokerStatus().live).toBe("not_configured");
  });

  it("AI cannot change mode; owner cannot enter live without all three gates", () => {
    const config = defaultQuantConfig(paperAccount);
    expect(() => changeMode(config, "research", ai)).toThrow(/cannot change quant mode/);
    expect(() => changeMode(config, "restricted_live", owner)).toThrow(/owner live authorization/);
    expect(changeMode(config, "shadow", owner).mode).toBe("shadow");
  });

  it("live requires authorization + certification + risk + separate live account", () => {
    const base = defaultQuantConfig(paperAccount);
    const liveAccount = { accountId: "live-1", mode: "restricted_live" as const, credentialRef: "vault:live", queueName: "q-live" };
    const full = {
      ...base,
      ownerLiveAuthorization: true,
      ownerLiveAuthorizedBy: "owner-1",
      certification: {
        id: "cert-1", strategyId: "trend-ma-cross", accountId: "live-1",
        certifiedBy: "owner-1", certifiedAt: "2026-12-01T00:00:00Z", expiresAt: "2027-12-01T00:00:00Z",
      },
      risk: { maxOrderNotional: 100, maxDailyLoss: 50, maxDrawdownPct: 0.05 },
      accounts: [paperAccount, liveAccount],
    };
    expect(changeMode(full, "restricted_live", owner).mode).toBe("restricted_live");
    expect(isLiveEnabled({ ...full, mode: "restricted_live" })).toBe(true);
    // Each missing gate blocks.
    expect(validateQuantConfig({ ...full, mode: "restricted_live", ownerLiveAuthorization: false }).length).toBeGreaterThan(0);
    expect(validateQuantConfig({ ...full, mode: "restricted_live", certification: undefined }).length).toBeGreaterThan(0);
    expect(validateQuantConfig({ ...full, mode: "restricted_live", risk: undefined }).length).toBeGreaterThan(0);
    // Shared credential between paper and live is rejected.
    const shared = { ...full, accounts: [paperAccount, { ...liveAccount, credentialRef: "vault:paper" }] };
    expect(validateQuantConfig(shared).join(" ")).toMatch(/share a credentialRef/);
    const sharedQueue = { ...full, accounts: [paperAccount, { ...liveAccount, queueName: "q-paper" }] };
    expect(validateQuantConfig(sharedQueue).join(" ")).toMatch(/share a queueName/);
  });
});

describe("market data validation", () => {
  it("accepts a clean series and flags dupes/gaps/outliers/inconsistent OHLC", () => {
    expect(validateBars(series([100, 101, 102])).valid).toBe(true);
    const dup = series([100, 101]);
    dup.bars[1] = { ...dup.bars[1]!, timestamp: dup.bars[0]!.timestamp };
    expect(validateBars(dup).issues.map((i) => i.code)).toContain("DUPLICATE_BAR");
    const outlier = validateBars(series([100, 200]));
    expect(outlier.issues.map((i) => i.code)).toContain("OUTLIER_RETURN");
    const bad = series([100]);
    bad.bars[0] = { ...bad.bars[0]!, high: 90 };
    expect(validateBars(bad).issues.map((i) => i.code)).toContain("OHLC_INCONSISTENT");
    const gap = series([100, 101]);
    gap.bars[1] = { ...gap.bars[1]!, timestamp: "2026-03-01T00:00:00Z" };
    expect(validateBars(gap).issues.map((i) => i.code)).toContain("GAP");
  });
});

describe("analytics known values", () => {
  it("computes return/drawdown/sharpe/sortino on fixtures", () => {
    expect(maxDrawdown([100, 120, 90, 110])).toBeCloseTo(-0.25, 10);
    expect(sharpeRatio([0.01, 0.01, 0.01])).toBe(0); // zero variance -> 0, not Infinity
    expect(sortinoRatio([0.02, -0.01, 0.02, -0.01])).toBeGreaterThan(0);
    const report = analyzePerformance({
      environment: "simulated",
      equityCurve: [100, 110, 99],
      trades: [
        { symbol: "AAA", pnl: 30, costs: 1, notional: 100 },
        { symbol: "AAA", pnl: -10, costs: 1, notional: 100 },
      ],
      exposures: [0.5, 1],
    });
    expect(report.totalReturn).toBeCloseTo(-0.01, 10);
    expect(report.maxDrawdown).toBeCloseTo(-0.1, 10);
    expect(report.profitFactor).toBeCloseTo(3, 10);
    expect(report.winRate).toBeCloseTo(0.5, 10);
    expect(report.totalCosts).toBe(2);
    expect(report.avgExposure).toBeCloseTo(0.75, 10);
  });

  it("refuses to combine simulated and live reports", () => {
    const sim = analyzePerformance({ environment: "simulated", equityCurve: [100, 101] });
    const live = analyzePerformance({ environment: "live", equityCurve: [100, 101] });
    expect(() => assertSameEnvironment([sim, live])).toThrow(/never be combined/);
  });
});

describe("financial reporting separation", () => {
  it("deposits are not revenue; withdrawals need owner authorization", () => {
    const ledger = new QuantLedger("paper");
    ledger.record({ kind: "deposit", amount: 10_000, timestamp: "2026-12-01T00:00:00Z", note: "capital" });
    ledger.record({ kind: "realized_pnl", amount: 250, timestamp: "2026-12-02T00:00:00Z", note: "trade" });
    ledger.record({ kind: "fee", amount: -10, timestamp: "2026-12-02T00:00:00Z", note: "commission" });
    const s = ledger.summary();
    expect(s.netCapitalContributed).toBe(10_000);
    expect(s.netTradingPnl).toBe(240);
    expect(s.impliedEquity).toBe(10_240);
    expect(s.environment).toBe("simulated");
    expect(() => authorizeWithdrawal({ amount: 100, actorKind: "ai", explicitOwnerConfirmation: true })).toThrow(/owner/);
    expect(authorizeWithdrawal({ amount: 100, actorKind: "owner", explicitOwnerConfirmation: true }).authorized).toBe(true);
  });
});

describe("data bots are honest when unconfigured", () => {
  it("all 10 bots report not_configured with delay labels and no fabricated data", async () => {
    const bots = createBotAdapters();
    expect(bots).toHaveLength(10);
    for (const bot of bots) {
      const result = await bot.run();
      expect(result.status).toBe("not_configured");
      expect(result.data).toBeUndefined();
      expect(result.reportingDelay.length).toBeGreaterThan(0);
    }
    const f13 = bots.find((b) => b.descriptor.id === "sec-13f-tracker")!;
    expect(f13.descriptor.reportingDelay).toMatch(/45 days/);
  });
});
