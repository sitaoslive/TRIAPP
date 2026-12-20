import { describe, expect, it } from "vitest";
import {
  BROKER_CAPABILITIES,
  createBrokerAdapter,
  evaluateBrokerEligibility,
  listBrokerCapabilities,
  validateBrokerEnvironmentSeparation,
  type BrokerEligibilityContext,
  type BrokerEnvironmentConfig,
} from "../src/modules/quant/brokers.js";
import {
  NotConfiguredMarketDataProvider,
  SuppliedDataProvider,
  applyCorporateActionAdjustments,
  assessLiquidity,
  assertDataGate,
  computeSpread,
  cumulativeAdjustmentFactor,
  detectCorporateActionInconsistencies,
  detectDataQuality,
  dividendAdjustmentFactor,
  economicEventsInWindow,
  evaluateDataGate,
  expectedBarTimestamps,
  isMarketOpen,
  pointInTimeSnapshot,
  provenanceFreshness,
  splitAdjustmentFactor,
  validateAssetMetadata,
  validateProviderDescriptor,
  type CorporateAction,
  type DataGateInput,
  type MarketCalendar,
  type NormalizedBar,
} from "../src/modules/quant/data-layer.js";
import type { BarSeries } from "../src/modules/quant/market-data.js";
import type { OrderIntent } from "../src/modules/quant/orders.js";
import type { Bar } from "../src/modules/quant/types.js";

// Session 14:00-20:00 UTC on 2026-12-21; hourly closes 15:00..20:00.
const CALENDAR: MarketCalendar = {
  exchange: "XNYS",
  timezone: "America/New_York",
  sessions: [
    {
      date: "2026-12-21",
      exchange: "XNYS",
      open: "2026-12-21T14:00:00Z",
      close: "2026-12-21T20:00:00Z",
      kind: "regular",
    },
    {
      date: "2026-12-22",
      exchange: "XNYS",
      open: "2026-12-22T14:00:00Z",
      close: "2026-12-22T20:00:00Z",
      kind: "regular",
    },
  ],
  holidays: [{ date: "2026-12-25", name: "Christmas Day" }],
};
const NOW = new Date("2026-12-21T19:59:00Z");

function bar(timestamp: string, close: number, patch: Partial<Bar> = {}): Bar {
  return {
    symbol: "AAA",
    timestamp,
    open: close,
    high: close * 1.01,
    low: close * 0.99,
    close,
    volume: 10_000,
    ...patch,
  };
}
function hourlyBars(): Bar[] {
  return [15, 16, 17, 18, 19].map((h) =>
    bar(`2026-12-21T${h}:00:00Z`, 100 + (h - 15) * 0.1),
  );
}
function series(bars: Bar[], patch: Partial<BarSeries> = {}): BarSeries {
  return { symbol: "AAA", source: "supplied-test-feed", fetchedAt: NOW.toISOString(), bars, ...patch };
}
function dailyBars(closes: number[]): Bar[] {
  return closes.map((c, i) =>
    bar(`2026-12-${String(i + 1).padStart(2, "0")}T20:00:00Z`, c),
  );
}
const codes = (issues: Array<{ code: string }>) => issues.map((i) => i.code);

describe("§5 calendar, spread, liquidity, metadata, events", () => {
  it("isMarketOpen: open inside session, closed outside / holiday / no data", () => {
    expect(isMarketOpen(CALENDAR, NOW)).toMatchObject({ open: true, reason: "open" });
    expect(isMarketOpen(CALENDAR, new Date("2026-12-21T21:00:00Z")).open).toBe(false);
    const holidayCal: MarketCalendar = {
      ...CALENDAR,
      sessions: [
        ...CALENDAR.sessions,
        { date: "2026-12-25", exchange: "XNYS", open: "2026-12-25T14:00:00Z", close: "2026-12-25T20:00:00Z", kind: "regular" },
      ],
    };
    expect(isMarketOpen(holidayCal, new Date("2026-12-25T15:00:00Z"))).toMatchObject({
      open: false,
      reason: "holiday",
    });
    expect(isMarketOpen({ ...CALENDAR, sessions: [] }, NOW).reason).toBe("no_session_data");
  });

  it("expectedBarTimestamps derives closes from supplied sessions only", () => {
    const expected = expectedBarTimestamps(
      CALENDAR,
      "1h",
      new Date("2026-12-21T00:00:00Z"),
      new Date("2026-12-21T23:59:00Z"),
    );
    expect(expected).toEqual([
      "2026-12-21T15:00:00.000Z",
      "2026-12-21T16:00:00.000Z",
      "2026-12-21T17:00:00.000Z",
      "2026-12-21T18:00:00.000Z",
      "2026-12-21T19:00:00.000Z",
      "2026-12-21T20:00:00.000Z",
    ]);
  });

  it("computeSpread and fail-closed liquidity / metadata validation", () => {
    const spread = computeSpread({ symbol: "AAA", timestamp: NOW.toISOString(), bid: 99.9, ask: 100.1, last: 100 });
    expect(spread.mid).toBeCloseTo(100);
    expect(spread.spreadBps).toBeCloseTo(20);
    expect(assessLiquidity(undefined, { minAvgDailyVolume: 1 }).liquid).toBe(false);
    expect(
      assessLiquidity(
        { symbol: "AAA", asOf: NOW.toISOString(), avgDailyVolume: 5, spreadBps: 50 },
        { minAvgDailyVolume: 100, maxSpreadBps: 10 },
      ).reasons,
    ).toEqual(["LIQUIDITY_VOLUME_TOO_LOW", "LIQUIDITY_SPREAD_TOO_WIDE"]);
    expect(
      codes(
        validateAssetMetadata({
          symbol: "AAA", assetClass: "equity", exchange: "XNYS", currency: "USD",
          tickSize: 0, lotSize: 1, tradable: false,
        }),
      ),
    ).toContain("ASSET_NOT_TRADABLE");
  });

  it("economicEventsInWindow filters by window and importance", () => {
    const events = [
      { id: "1", name: "CPI", scheduledAt: "2026-12-21T13:30:00Z", importance: "high" as const },
      { id: "2", name: "Minor", scheduledAt: "2026-12-21T15:00:00Z", importance: "low" as const },
      { id: "3", name: "Later", scheduledAt: "2026-12-28T13:30:00Z", importance: "high" as const },
    ];
    const out = economicEventsInWindow(
      events,
      new Date("2026-12-21T00:00:00Z"),
      new Date("2026-12-22T00:00:00Z"),
      "medium",
    );
    expect(out.map((e) => e.id)).toEqual(["1"]);
  });
});

describe("§5 corporate actions", () => {
  const split: CorporateAction = {
    kind: "split", symbol: "AAA", exDate: "2026-12-10", splitFrom: 1, splitTo: 2,
  };
  const dividend: CorporateAction = {
    kind: "dividend", symbol: "AAA", exDate: "2026-12-05", amount: 2,
    currency: "USD", referenceClose: 100,
  };

  it("split and dividend adjustment factor math", () => {
    expect(splitAdjustmentFactor(split as Extract<CorporateAction, { kind: "split" }>)).toBe(0.5);
    expect(dividendAdjustmentFactor(2, 100)).toBeCloseTo(0.98);
    // Bar before both ex-dates: 0.5 * 0.98; bar after both: 1.
    expect(cumulativeAdjustmentFactor([split, dividend], "AAA", "2026-12-01T20:00:00Z")).toBeCloseTo(0.49);
    expect(cumulativeAdjustmentFactor([split, dividend], "AAA", "2026-12-15T20:00:00Z")).toBe(1);
    expect(() => dividendAdjustmentFactor(150, 100)).toThrow();
  });

  it("applyCorporateActionAdjustments scales pre-split price and volume", () => {
    const bars = [bar("2026-12-09T20:00:00Z", 100, { volume: 1_000 }), bar("2026-12-10T20:00:00Z", 50.5)];
    const adjusted = applyCorporateActionAdjustments(bars, [split]);
    expect(adjusted[0]!.close).toBe(50);
    expect(adjusted[0]!.adjustedClose).toBe(50);
    expect(adjusted[0]!.volume).toBe(2_000);
    expect(adjusted[1]!.close).toBe(50.5);
    expect(adjusted[1]!.adjustmentFactor).toBe(1);
  });

  it("detects duplicate, invalid and price-inconsistent actions", () => {
    const bars = [bar("2026-12-09T20:00:00Z", 100), bar("2026-12-10T20:00:00Z", 99)];
    expect(codes(detectCorporateActionInconsistencies([split], bars))).toContain(
      "CORPORATE_ACTION_PRICE_MISMATCH",
    );
    expect(codes(detectCorporateActionInconsistencies([split, split]))).toContain(
      "CORPORATE_ACTION_DUPLICATE",
    );
    expect(
      codes(
        detectCorporateActionInconsistencies([
          { kind: "dividend", symbol: "AAA", exDate: "2026-12-05", amount: 200, currency: "USD", referenceClose: 100 },
        ]),
      ),
    ).toContain("CORPORATE_ACTION_INVALID_DIVIDEND");
    expect(() => applyCorporateActionAdjustments(bars, [split, split])).toThrow();
  });
});

describe("§5 quality detector", () => {
  it("clean series passes", () => {
    const report = detectDataQuality({
      series: series(hourlyBars()), timeframe: "1h", calendar: CALENDAR,
      now: NOW, maxAgeMs: 3_600_000,
    });
    expect(report.ok).toBe(true);
    expect(report.missingCandleCount).toBe(0);
  });

  it("detects duplicates, bad timestamps and invalid volumes", () => {
    const bars = hourlyBars();
    bars.push(bar("2026-12-21T19:00:00Z", 100.4));
    bars.push(bar("not-a-date", 100, { volume: -5 }));
    const report = detectDataQuality({ series: series(bars) });
    expect(report.ok).toBe(false);
    expect(codes(report.issues)).toContain("DUPLICATE_BAR");
    expect(codes(report.issues)).toContain("BAD_TIMESTAMP");
    expect(codes(report.issues)).toContain("NEGATIVE_VOLUME");
  });

  it("detects missing candles and unexpected gaps vs calendar", () => {
    const bars = hourlyBars().filter((b) => !b.timestamp.includes("T17:"));
    const report = detectDataQuality({
      series: series(bars), timeframe: "1h", calendar: CALENDAR,
    });
    expect(report.missingCandleCount).toBe(1);
    expect(codes(report.issues)).toContain("MISSING_CANDLE");
    expect(codes(report.issues)).toContain("UNEXPECTED_GAP");
  });

  it("detects robust outliers (median/MAD) and flat-series jumps", () => {
    const closes = [100, 100.2, 99.9, 100.1, 100.3, 100, 100.2, 99.8, 100.1, 100, 100.2, 115];
    const report = detectDataQuality({ series: series(dailyBars(closes)) });
    expect(codes(report.issues)).toContain("OUTLIER_ROBUST");
    const flat = detectDataQuality({
      series: series(dailyBars([100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 130])),
    });
    expect(codes(flat.issues)).toContain("OUTLIER_ROBUST");
  });

  it("detects stale data, future bars and flatline stale prices", () => {
    const stale = detectDataQuality({
      series: series(hourlyBars()), now: new Date("2026-12-23T19:59:00Z"), maxAgeMs: 3_600_000,
    });
    expect(codes(stale.issues)).toContain("STALE_DATA");
    const future = detectDataQuality({
      series: series(hourlyBars()), now: new Date("2026-12-21T16:00:00Z"), maxAgeMs: 3_600_000,
    });
    expect(codes(future.issues)).toContain("FUTURE_BAR");
    const flatline = dailyBars([100, 100, 100, 100, 100, 100]).map((b) => ({ ...b, volume: 0 }));
    expect(codes(detectDataQuality({ series: series(flatline) }).issues)).toContain(
      "STALE_PRICE_FLATLINE",
    );
  });

  it("split ex-date jump is not flagged as an outlier when action supplied", () => {
    const closes = [100, 100.2, 99.9, 100.1, 100.3, 100, 100.2, 99.8, 100.1, 50.2, 50.3, 50.1];
    const bars = dailyBars(closes); // split ex-date = 2026-12-10 (index 9)
    const report = detectDataQuality({
      series: series(bars),
      corporateActions: [{ kind: "split", symbol: "AAA", exDate: "2026-12-10", splitFrom: 1, splitTo: 2 }],
    });
    expect(codes(report.issues)).not.toContain("OUTLIER_ROBUST");
    expect(codes(report.issues)).not.toContain("CORPORATE_ACTION_PRICE_MISMATCH");
  });
});

describe("§5 point-in-time + provider adapters", () => {
  const nb = (timestamp: string, close: number): NormalizedBar => ({
    ...bar(timestamp, close), timeframe: "1h", exchange: "XNYS", currency: "USD",
  });

  it("pointInTimeSnapshot excludes future data and unreleased outcomes", () => {
    const snap = pointInTimeSnapshot(
      {
        bars: [nb("2026-12-21T15:00:00Z", 100), nb("2026-12-21T18:00:00Z", 101)],
        corporateActions: [
          { kind: "split", symbol: "AAA", exDate: "2026-12-28", announcedAt: "2026-12-22T00:00:00Z", splitFrom: 1, splitTo: 2 },
        ],
        halts: [
          { symbol: "AAA", startedAt: "2026-12-21T16:00:00Z", endedAt: "2026-12-21T19:00:00Z", reason: "news", source: "exchange" },
        ],
        economicEvents: [
          { id: "cpi", name: "CPI", scheduledAt: "2026-12-21T17:00:00Z", importance: "high", actual: 3.1, releasedAt: "2026-12-21T17:00:00Z" },
        ],
        exchangeStatuses: [
          { exchange: "XNYS", status: "open", asOf: "2026-12-21T15:00:00Z" },
          { exchange: "XNYS", status: "halted", asOf: "2026-12-21T18:00:00Z" },
        ],
      },
      "2026-12-21T16:30:00Z",
    );
    expect(snap.bars).toHaveLength(1);
    expect(snap.corporateActions).toHaveLength(0);
    expect(snap.halts[0]!.endedAt).toBeUndefined();
    expect(snap.economicEvents[0]!.actual).toBeUndefined();
    expect(snap.exchangeStatuses).toHaveLength(1);
  });

  it("supplied provider enforces asOf; unconfigured provider refuses", async () => {
    const descriptor = {
      id: "supplied", name: "Supplied", legitimate: true as const,
      supportedAssetClasses: ["equity" as const], timeframes: ["1h" as const],
      delay: "delayed" as const, licenseRestrictions: "internal use only",
      requiresApiKey: false, paperOrDelayedFirst: true as const,
    };
    const provider = new SuppliedDataProvider(
      descriptor,
      { bars: [nb("2026-12-21T15:00:00Z", 100), nb("2026-12-21T18:00:00Z", 101)] },
      {
        provider: "supplied", dataset: "bars", licenseRestrictions: "internal use only",
        retrievedAt: NOW.toISOString(), dataAsOf: "2026-12-21T18:00:00Z", delay: "delayed",
      },
    );
    const out = await provider.fetchBars({
      symbol: "AAA", timeframe: "1h",
      from: "2026-12-21T00:00:00Z", to: "2026-12-21T23:00:00Z",
      asOf: "2026-12-21T16:00:00Z",
    });
    expect(out.records).toHaveLength(1);
    expect(out.provenance.provider).toBe("supplied");
    const unconfigured = new NotConfiguredMarketDataProvider(descriptor);
    expect(unconfigured.status()).toBe("not_configured");
    await expect(
      unconfigured.fetchBars({ symbol: "AAA", timeframe: "1h", from: "", to: "", asOf: NOW.toISOString() }),
    ).rejects.toMatchObject({ code: "PROVIDER_NOT_CONFIGURED" });
  });

  it("provider descriptor + provenance freshness validation", () => {
    expect(
      validateProviderDescriptor({
        id: "x", name: "X", legitimate: true, supportedAssetClasses: ["equity"],
        timeframes: ["1d"], delay: "real_time", licenseRestrictions: "",
        requiresApiKey: false, paperOrDelayedFirst: true,
      }).length,
    ).toBeGreaterThan(0);
    const prov = {
      provider: "p", dataset: "d", licenseRestrictions: "none stated",
      retrievedAt: NOW.toISOString(), dataAsOf: "2026-12-21T19:00:00Z", delay: "delayed" as const,
    };
    expect(provenanceFreshness(prov, NOW, 3_600_000).status).toBe("fresh");
    expect(provenanceFreshness(prov, NOW, 60_000).status).toBe("stale");
  });
});

describe("§5 fail-closed data gate", () => {
  const gateInput = (patch: Partial<DataGateInput> = {}): DataGateInput => ({
    series: series(hourlyBars()),
    timeframe: "1h" as const,
    calendar: CALENDAR,
    now: NOW,
    maxAgeMs: 3_600_000,
    quote: { symbol: "AAA", timestamp: NOW.toISOString(), bid: 100.3, ask: 100.5, last: 100.4 },
    halts: [],
    exchangeStatus: { exchange: "XNYS", status: "open" as const, asOf: NOW.toISOString() },
    ...patch,
  });

  it("allows clean, fresh, open-market data", () => {
    const decision = evaluateDataGate(gateInput());
    expect(decision.allowed).toBe(true);
    expect(decision.reasons).toEqual([]);
  });

  it("stale data blocks order generation", () => {
    const decision = evaluateDataGate(gateInput({ now: new Date("2026-12-23T19:59:00Z") }));
    expect(decision.allowed).toBe(false);
    expect(decision.reasons).toContain("STALE_DATA");
    expect(() => assertDataGate(gateInput({ now: new Date("2026-12-23T19:59:00Z") }))).toThrow(
      /DATA_GATE|blocked/,
    );
  });

  it("active halt, halted exchange and closed market each block", () => {
    const halted = evaluateDataGate(
      gateInput({
        halts: [{ symbol: "AAA", startedAt: "2026-12-21T19:30:00Z", reason: "pending news", source: "exchange" }],
      }),
    );
    expect(halted.reasons).toContain("TRADING_HALTED");
    const exchange = evaluateDataGate(
      gateInput({ exchangeStatus: { exchange: "XNYS", status: "halted", asOf: NOW.toISOString() } }),
    );
    expect(exchange.reasons).toContain("EXCHANGE_HALTED");
    const closed = evaluateDataGate(gateInput({ now: new Date("2026-12-21T13:00:00Z") }));
    expect(closed.allowed).toBe(false);
    expect(closed.reasons).toContain("MARKET_CLOSED");
  });

  it("invalid data and unknown liquidity block", () => {
    const bars = hourlyBars();
    bars.push(bar("2026-12-21T19:00:00Z", 100.4));
    expect(evaluateDataGate(gateInput({ series: series(bars) })).reasons).toContain("DUPLICATE_BAR");
    expect(evaluateDataGate(gateInput({ minAvgDailyVolume: 1_000_000 })).reasons).toContain(
      "LIQUIDITY_VOLUME_UNKNOWN",
    );
  });
});

// ---------------------------------------------------------------------------
// §15 brokers
// ---------------------------------------------------------------------------

function intent(mode: "paper" | "restricted_live" = "paper"): OrderIntent {
  return {
    id: "qi_test", idempotencyKey: "k1",
    draft: {
      symbol: "AAA", side: "buy", quantity: 1, assetClass: "equity",
      strategyId: "s1", accountId: "paper-1", mode, referencePrice: 100,
    },
    state: "risk_approved", filledQuantity: 0, averageFillPrice: 0,
    riskRejections: [], createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
    simulated: mode === "paper",
  };
}
const eligibleCtx = (patch: Partial<BrokerEligibilityContext> = {}): BrokerEligibilityContext => ({
  jurisdiction: "US", jurisdictionVerified: true, kycVerified: true,
  assetClass: "equity", mode: "paper", ...patch,
});

describe("§15 broker capability descriptors", () => {
  it("all four brokers documented; paper-first, honest sandbox availability", () => {
    const all = listBrokerCapabilities();
    expect(all.map((d) => d.id).sort()).toEqual(
      ["alpaca", "coinbase_advanced", "interactive_brokers", "kraken"],
    );
    for (const d of all) {
      expect(d.paperFirst).toBe(true);
      expect(d.geographicRestrictions.length).toBeGreaterThan(20);
      expect(d.accountRequirements.length).toBeGreaterThan(20);
      expect(d.authMethod.length).toBeGreaterThan(10);
      expect(d.marketDataRequirements.length).toBeGreaterThan(10);
      expect(d.orderTypes.length).toBeGreaterThan(0);
      expect(d.feesNote.length).toBeGreaterThan(10);
      expect(d.rateLimits.note.length).toBeGreaterThan(10);
      expect(d.tradingHours.length).toBeGreaterThan(10);
      expect(d.reconciliation.supported).toBe(true);
      expect(d.credentialRefExamples.live).toMatch(/^vault:quant\//);
    }
    expect(BROKER_CAPABILITIES.alpaca.defaultEnvironment).toBe("paper");
    expect(BROKER_CAPABILITIES.alpaca.sandboxAvailability).toBe("available");
    expect(BROKER_CAPABILITIES.coinbase_advanced.sandboxAvailability).toBe("none");
    expect(BROKER_CAPABILITIES.kraken.sandboxAvailability).toBe("none");
  });
});

describe("§15 eligibility (never bypass KYC / geography)", () => {
  it("unverified or unknown jurisdiction blocks", () => {
    const alpaca = BROKER_CAPABILITIES.alpaca;
    expect(evaluateBrokerEligibility(alpaca, eligibleCtx({ jurisdictionVerified: false })).reasons)
      .toContain("JURISDICTION_UNVERIFIED");
    const noJurisdiction = eligibleCtx();
    delete noJurisdiction.jurisdiction;
    expect(evaluateBrokerEligibility(alpaca, noJurisdiction).reasons).toContain("JURISDICTION_UNKNOWN");
  });

  it("incomplete KYC, unsupported asset, live mode and no-sandbox paper block", () => {
    expect(evaluateBrokerEligibility(BROKER_CAPABILITIES.alpaca, eligibleCtx({ kycVerified: false })).reasons)
      .toContain("KYC_NOT_VERIFIED");
    expect(
      evaluateBrokerEligibility(BROKER_CAPABILITIES.coinbase_advanced, eligibleCtx({ assetClass: "equity" })).reasons,
    ).toContain("ASSET_CLASS_UNSUPPORTED");
    expect(evaluateBrokerEligibility(BROKER_CAPABILITIES.alpaca, eligibleCtx({ mode: "restricted_live" })).reasons)
      .toContain("LIVE_DISABLED");
    expect(
      evaluateBrokerEligibility(
        BROKER_CAPABILITIES.coinbase_advanced,
        eligibleCtx({ assetClass: "crypto_spot", mode: "paper" }),
      ).reasons,
    ).toContain("NO_PAPER_SANDBOX");
  });

  it("verified paper context is eligible for Alpaca", () => {
    expect(evaluateBrokerEligibility(BROKER_CAPABILITIES.alpaca, eligibleCtx())).toEqual({
      eligible: true, reasons: [],
    });
  });
});

describe("§15 paper/live environment separation", () => {
  const valid: BrokerEnvironmentConfig = {
    brokerId: "alpaca",
    paper: {
      environment: "paper", accountId: "alpaca-paper-1",
      credentialRef: "vault:quant/alpaca/paper", queueName: "quant-alpaca-paper",
      endpointRef: "config:alpaca-paper-endpoint",
    },
    live: {
      environment: "live", accountId: "alpaca-live-1",
      credentialRef: "vault:quant/alpaca/live", queueName: "quant-alpaca-live",
      endpointRef: "config:alpaca-live-endpoint",
    },
  };

  it("fully separated paper/live config passes", () => {
    expect(validateBrokerEnvironmentSeparation(valid)).toEqual([]);
  });

  it("shared credential / account / queue / endpoint each rejected", () => {
    const sharedCred = structuredClone(valid);
    sharedCred.live!.credentialRef = sharedCred.paper!.credentialRef;
    expect(validateBrokerEnvironmentSeparation(sharedCred).join(" ")).toMatch(/share a credentialRef/);
    const sharedAccount = structuredClone(valid);
    sharedAccount.live!.accountId = sharedAccount.paper!.accountId;
    expect(validateBrokerEnvironmentSeparation(sharedAccount).join(" ")).toMatch(/share an accountId/);
    const sharedQueue = structuredClone(valid);
    sharedQueue.live!.queueName = sharedQueue.paper!.queueName;
    expect(validateBrokerEnvironmentSeparation(sharedQueue).join(" ")).toMatch(/share a queueName/);
    const sharedEndpoint = structuredClone(valid);
    sharedEndpoint.live!.endpointRef = sharedEndpoint.paper!.endpointRef;
    expect(validateBrokerEnvironmentSeparation(sharedEndpoint).join(" ")).toMatch(/share an endpointRef/);
  });

  it("raw credential values and fake paper sandboxes rejected", () => {
    const raw = structuredClone(valid);
    raw.paper!.credentialRef = "AKIA-EXAMPLE-RAW-VALUE";
    expect(validateBrokerEnvironmentSeparation(raw).join(" ")).toMatch(/vault reference/);
    const fakePaper: BrokerEnvironmentConfig = {
      brokerId: "coinbase_advanced",
      paper: {
        environment: "paper", accountId: "cb-paper",
        credentialRef: "vault:quant/coinbase/paper", queueName: "quant-coinbase-paper",
      },
    };
    expect(validateBrokerEnvironmentSeparation(fakePaper).join(" ")).toMatch(/no paper sandbox/);
  });
});

describe("§15 not_configured adapters fail closed", () => {
  it("submit/cancel reject for every broker, status is not_configured", async () => {
    for (const id of ["alpaca", "interactive_brokers", "coinbase_advanced", "kraken"] as const) {
      const adapter = createBrokerAdapter(id);
      expect(adapter.status()).toBe("not_configured");
      await expect(adapter.submit(intent())).rejects.toMatchObject({ code: "BROKER_NOT_CONFIGURED" });
      await expect(adapter.cancel("x")).rejects.toMatchObject({ code: "BROKER_NOT_CONFIGURED" });
    }
  });

  it("eligible context still refuses (not configured); ineligible refuses with reasons", async () => {
    const ok = createBrokerAdapter("alpaca", { eligibility: eligibleCtx() });
    await expect(ok.submit(intent())).rejects.toMatchObject({ code: "BROKER_NOT_CONFIGURED" });
    const blocked = createBrokerAdapter("alpaca", {
      eligibility: eligibleCtx({ jurisdictionVerified: false }),
    });
    await expect(blocked.submit(intent())).rejects.toMatchObject({ code: "BROKER_INELIGIBLE" });
  });

  it("live intents are refused unconditionally", async () => {
    const adapter = createBrokerAdapter("alpaca", { eligibility: eligibleCtx() });
    await expect(adapter.submit(intent("restricted_live"))).rejects.toMatchObject({
      code: "LIVE_DISABLED",
    });
  });

  it("adapter constructor rejects shared paper/live environment", () => {
    expect(() =>
      createBrokerAdapter("alpaca", {
        environment: {
          brokerId: "alpaca",
          paper: {
            environment: "paper", accountId: "same",
            credentialRef: "vault:quant/alpaca/paper", queueName: "quant-paper",
          },
          live: {
            environment: "live", accountId: "same",
            credentialRef: "vault:quant/alpaca/live", queueName: "quant-live",
          },
        },
      }),
    ).toThrow(/share an accountId/);
  });
});
