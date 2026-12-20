import {
  dataAgeMs,
  isFresh,
  spreadBps,
  validateBars,
  validateQuote,
  type BarSeries,
  type ValidationIssue,
} from "./market-data.js";
import { QuantError, type AssetClass, type Bar, type Quote } from "./types.js";

/**
 * TRINITY QUANT §5 — normalized market-data layer.
 *
 * Pure, supplied-data only: no network calls and no fabricated values.
 * Every record a caller feeds in keeps its provenance; quality problems
 * are detected (never silently repaired) and the order gate is
 * fail-closed: stale, invalid, halted or unprovenanced data blocks
 * order generation with explicit reasons.
 *
 * Base bar validation / freshness / spread math is reused from
 * market-data.ts; this module adds normalization, calendar, corporate
 * actions, point-in-time snapshots, robust quality detection and the gate.
 */

// ---------------------------------------------------------------------------
// Normalized record types
// ---------------------------------------------------------------------------

export type Timeframe = "1m" | "5m" | "15m" | "1h" | "1d";
export const TIMEFRAME_MS: Record<Timeframe, number> = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "1d": 24 * 60 * 60_000,
};

/** OHLCV bar normalized across providers. `timestamp` is the bar close (ISO). */
export interface NormalizedBar extends Bar {
  timeframe: Timeframe;
  exchange: string;
  currency: string;
  /** Split/dividend-adjusted close when the provider supplies it. */
  adjustedClose?: number;
  /** Cumulative adjustment factor the provider applied, if any. */
  adjustmentFactor?: number;
}

export interface NormalizedQuote extends Quote {
  bidSize?: number;
  askSize?: number;
  exchange?: string;
}

export interface Trade {
  symbol: string;
  timestamp: string;
  price: number;
  size: number;
  exchange?: string;
  /** Provider condition codes, passed through verbatim. */
  conditions?: string[];
}

export interface BidAskSpread {
  symbol: string;
  timestamp: string;
  bid: number;
  ask: number;
  mid: number;
  spread: number;
  spreadBps: number;
}

/** Spread snapshot for a quote; reuses the market-data bps math. */
export function computeSpread(quote: Quote): BidAskSpread {
  const mid = (quote.bid + quote.ask) / 2;
  return {
    symbol: quote.symbol,
    timestamp: quote.timestamp,
    bid: quote.bid,
    ask: quote.ask,
    mid,
    spread: quote.ask - quote.bid,
    spreadBps: spreadBps(quote),
  };
}

// ---------------------------------------------------------------------------
// Market calendar (sessions/holidays are supplied data, never assumed)
// ---------------------------------------------------------------------------

export interface MarketSession {
  /** Trading date, YYYY-MM-DD. */
  date: string;
  exchange: string;
  /** Session open / close as ISO timestamps (UTC). */
  open: string;
  close: string;
  kind: "regular" | "early_close" | "extended";
}

export interface MarketHoliday {
  date: string;
  name: string;
  exchange?: string;
}

export interface MarketCalendar {
  exchange: string;
  /** IANA timezone the supplied sessions were authored in (informational;
   *  session open/close instants are authoritative). */
  timezone: string;
  sessions: MarketSession[];
  holidays: MarketHoliday[];
}

export interface MarketOpenResult {
  open: boolean;
  reason: "open" | "holiday" | "outside_session" | "no_session_data";
  session?: MarketSession;
}

/**
 * Fail-closed: without a supplied session covering `at`, the market is
 * reported closed. A supplied holiday overrides any session that day.
 */
export function isMarketOpen(calendar: MarketCalendar, at: Date): MarketOpenResult {
  const t = at.getTime();
  if (Number.isNaN(t) || calendar.sessions.length === 0) {
    return { open: false, reason: "no_session_data" };
  }
  const dayUtc = at.toISOString().slice(0, 10);
  const holiday = calendar.holidays.find(
    (h) => h.date === dayUtc && (h.exchange === undefined || h.exchange === calendar.exchange),
  );
  if (holiday) return { open: false, reason: "holiday" };
  const session = calendar.sessions.find((s) => {
    const open = Date.parse(s.open);
    const close = Date.parse(s.close);
    return s.exchange === calendar.exchange && t >= open && t < close;
  });
  if (session) return { open: true, reason: "open", session };
  const anyThatDay = calendar.sessions.some((s) => s.date === dayUtc);
  return { open: false, reason: anyThatDay ? "outside_session" : "no_session_data" };
}

/**
 * Expected bar-close timestamps implied by the supplied calendar between
 * `from` and `to` (inclusive). Holiday sessions produce nothing; daily
 * bars close at the session close.
 */
export function expectedBarTimestamps(
  calendar: MarketCalendar,
  timeframe: Timeframe,
  from: Date,
  to: Date,
): string[] {
  const holidayDates = new Set(
    calendar.holidays
      .filter((h) => h.exchange === undefined || h.exchange === calendar.exchange)
      .map((h) => h.date),
  );
  const out: string[] = [];
  const sessions = [...calendar.sessions]
    .filter((s) => s.exchange === calendar.exchange && !holidayDates.has(s.date))
    .sort((a, b) => Date.parse(a.open) - Date.parse(b.open));
  for (const s of sessions) {
    const open = Date.parse(s.open);
    const close = Date.parse(s.close);
    if (Number.isNaN(open) || Number.isNaN(close) || close <= open) continue;
    if (timeframe === "1d") {
      if (close >= from.getTime() && close <= to.getTime()) out.push(new Date(close).toISOString());
      continue;
    }
    const step = TIMEFRAME_MS[timeframe];
    for (let t = open + step; t <= close; t += step) {
      if (t >= from.getTime() && t <= to.getTime()) out.push(new Date(t).toISOString());
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Corporate actions
// ---------------------------------------------------------------------------

export interface DividendAction {
  kind: "dividend";
  symbol: string;
  /** Ex-dividend date, YYYY-MM-DD. */
  exDate: string;
  payDate?: string;
  announcedAt?: string;
  amount: number;
  currency: string;
  /** Close on the day before ex-date; required for adjustment math. */
  referenceClose?: number;
}

export interface SplitAction {
  kind: "split";
  symbol: string;
  exDate: string;
  announcedAt?: string;
  /** e.g. a 2-for-1 split: splitFrom=1, splitTo=2. Reverse 1-for-10: 10, 1. */
  splitFrom: number;
  splitTo: number;
}

export type CorporateAction = DividendAction | SplitAction;

/** Price multiplier applied to pre-split prices (2-for-1 -> 0.5). */
export function splitAdjustmentFactor(action: SplitAction): number {
  if (!(action.splitFrom > 0) || !(action.splitTo > 0)) {
    throw new QuantError("CORPORATE_ACTION_INVALID", "split ratio must be positive");
  }
  return action.splitFrom / action.splitTo;
}

/** Standard dividend factor: (priorClose - amount) / priorClose. */
export function dividendAdjustmentFactor(amount: number, referenceClose: number): number {
  if (!(amount > 0) || !(referenceClose > 0) || amount >= referenceClose) {
    throw new QuantError(
      "CORPORATE_ACTION_INVALID",
      "dividend amount must be > 0 and below the reference close",
    );
  }
  return (referenceClose - amount) / referenceClose;
}

function actionFactor(action: CorporateAction): number {
  if (action.kind === "split") return splitAdjustmentFactor(action);
  if (action.referenceClose === undefined) {
    throw new QuantError(
      "CORPORATE_ACTION_INVALID",
      `dividend for ${action.symbol} on ${action.exDate} lacks referenceClose; factor not fabricated`,
    );
  }
  return dividendAdjustmentFactor(action.amount, action.referenceClose);
}

/**
 * Cumulative factor for a bar: product of the factors of every action
 * whose ex-date is AFTER the bar date (only earlier prices are adjusted).
 */
export function cumulativeAdjustmentFactor(
  actions: readonly CorporateAction[],
  symbol: string,
  barTimestamp: string,
): number {
  const barDate = barTimestamp.slice(0, 10);
  let factor = 1;
  for (const a of actions) {
    if (a.symbol === symbol && a.exDate > barDate) factor *= actionFactor(a);
  }
  return factor;
}

export interface AdjustedBar extends Bar {
  adjustmentFactor: number;
  adjustedClose: number;
}

/**
 * Apply supplied corporate actions: OHLC scaled by the cumulative price
 * factor, volume scaled inversely for splits only. Invalid actions throw
 * instead of producing silently wrong prices.
 */
export function applyCorporateActionAdjustments(
  bars: readonly Bar[],
  actions: readonly CorporateAction[],
): AdjustedBar[] {
  const problems = detectCorporateActionInconsistencies(actions);
  if (problems.length > 0) {
    throw new QuantError(
      "CORPORATE_ACTION_INVALID",
      problems.map((p) => p.code).join(", "),
    );
  }
  return bars.map((bar) => {
    const factor = cumulativeAdjustmentFactor(actions, bar.symbol, bar.timestamp);
    let splitFactor = 1;
    for (const a of actions) {
      if (a.kind === "split" && a.symbol === bar.symbol && a.exDate > bar.timestamp.slice(0, 10)) {
        splitFactor *= splitAdjustmentFactor(a);
      }
    }
    return {
      ...bar,
      open: bar.open * factor,
      high: bar.high * factor,
      low: bar.low * factor,
      close: bar.close * factor,
      volume: splitFactor === 0 ? bar.volume : bar.volume / splitFactor,
      adjustmentFactor: factor,
      adjustedClose: bar.close * factor,
    };
  });
}

export interface QualityIssue extends ValidationIssue {
  severity: "error" | "warning";
}

/**
 * Detect inconsistent corporate actions: duplicates, impossible ratios /
 * amounts, bad dates, and — when bars are supplied — split ex-date price
 * moves that do not roughly match the announced ratio.
 */
export function detectCorporateActionInconsistencies(
  actions: readonly CorporateAction[],
  bars: readonly Bar[] = [],
  opts: { splitPriceTolerance?: number } = {},
): QualityIssue[] {
  const tolerance = opts.splitPriceTolerance ?? 0.35;
  const issues: QualityIssue[] = [];
  const seen = new Set<string>();
  for (const a of actions) {
    const key = `${a.symbol}|${a.kind}|${a.exDate}`;
    if (seen.has(key)) {
      issues.push({
        code: "CORPORATE_ACTION_DUPLICATE",
        severity: "error",
        message: `duplicate ${a.kind} for ${a.symbol} on ${a.exDate}`,
      });
    }
    seen.add(key);
    if (Number.isNaN(Date.parse(a.exDate))) {
      issues.push({
        code: "CORPORATE_ACTION_BAD_DATE",
        severity: "error",
        message: `unparseable exDate ${a.exDate} for ${a.symbol}`,
      });
      continue;
    }
    if (a.kind === "split") {
      if (!(a.splitFrom > 0) || !(a.splitTo > 0) || a.splitFrom === a.splitTo) {
        issues.push({
          code: "CORPORATE_ACTION_INVALID_SPLIT",
          severity: "error",
          message: `split ratio ${a.splitFrom}:${a.splitTo} for ${a.symbol} is not a real split`,
        });
        continue;
      }
      const sorted = bars
        .filter((b) => b.symbol === a.symbol)
        .sort((x, y) => Date.parse(x.timestamp) - Date.parse(y.timestamp));
      const before = [...sorted].reverse().find((b) => b.timestamp.slice(0, 10) < a.exDate);
      const after = sorted.find((b) => b.timestamp.slice(0, 10) >= a.exDate);
      if (before && after && before.close > 0) {
        const observed = after.close / before.close;
        const expected = splitAdjustmentFactor(a);
        if (Math.abs(observed / expected - 1) > tolerance) {
          issues.push({
            code: "CORPORATE_ACTION_PRICE_MISMATCH",
            severity: "error",
            message:
              `${a.symbol} ${a.splitTo}-for-${a.splitFrom} split on ${a.exDate}: ` +
              `observed price ratio ${observed.toFixed(4)} vs expected ${expected.toFixed(4)}`,
            timestamp: after.timestamp,
          });
        }
      }
    } else {
      if (!(a.amount > 0)) {
        issues.push({
          code: "CORPORATE_ACTION_INVALID_DIVIDEND",
          severity: "error",
          message: `dividend amount ${a.amount} for ${a.symbol} must be > 0`,
        });
      } else if (a.referenceClose !== undefined && a.amount >= a.referenceClose) {
        issues.push({
          code: "CORPORATE_ACTION_INVALID_DIVIDEND",
          severity: "error",
          message: `dividend ${a.amount} >= reference close ${a.referenceClose} for ${a.symbol}`,
        });
      }
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Halts, economic events, exchange status, asset metadata, liquidity
// ---------------------------------------------------------------------------

export interface TradingHalt {
  symbol: string;
  exchange?: string;
  startedAt: string;
  /** Absent = halt still in effect as far as supplied data knows. */
  endedAt?: string;
  reason: string;
  source: string;
}

export function activeHalt(
  halts: readonly TradingHalt[],
  symbol: string,
  at: Date,
): TradingHalt | undefined {
  const t = at.getTime();
  return halts.find((h) => {
    if (h.symbol !== symbol) return false;
    const start = Date.parse(h.startedAt);
    const end = h.endedAt === undefined ? Number.POSITIVE_INFINITY : Date.parse(h.endedAt);
    return !Number.isNaN(start) && t >= start && t < end;
  });
}

export interface EconomicEvent {
  id: string;
  name: string;
  scheduledAt: string;
  importance: "low" | "medium" | "high";
  currency?: string;
  forecast?: number;
  previous?: number;
  /** Only knowable at/after releasedAt — point-in-time snapshots enforce it. */
  actual?: number;
  releasedAt?: string;
}

export function economicEventsInWindow(
  events: readonly EconomicEvent[],
  from: Date,
  to: Date,
  minImportance: EconomicEvent["importance"] = "low",
): EconomicEvent[] {
  const rank = { low: 0, medium: 1, high: 2 } as const;
  return events
    .filter((e) => {
      const t = Date.parse(e.scheduledAt);
      return t >= from.getTime() && t <= to.getTime() && rank[e.importance] >= rank[minImportance];
    })
    .sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt));
}

export type ExchangeStatusKind = "open" | "closed" | "halted" | "degraded" | "unknown";
export interface ExchangeStatus {
  exchange: string;
  status: ExchangeStatusKind;
  asOf: string;
  note?: string;
}

export interface AssetMetadata {
  symbol: string;
  name?: string;
  assetClass: AssetClass;
  exchange: string;
  currency: string;
  tickSize: number;
  lotSize: number;
  minQuantity?: number;
  tradable: boolean;
  shortable?: boolean;
  marginable?: boolean;
}

export function validateAssetMetadata(meta: AssetMetadata): QualityIssue[] {
  const issues: QualityIssue[] = [];
  if (!meta.symbol.trim() || !meta.exchange.trim() || !meta.currency.trim()) {
    issues.push({ code: "ASSET_METADATA_INCOMPLETE", severity: "error", message: "symbol/exchange/currency required" });
  }
  if (!(meta.tickSize > 0)) {
    issues.push({ code: "ASSET_METADATA_BAD_TICK", severity: "error", message: "tickSize must be > 0" });
  }
  if (!(meta.lotSize > 0)) {
    issues.push({ code: "ASSET_METADATA_BAD_LOT", severity: "error", message: "lotSize must be > 0" });
  }
  if (meta.minQuantity !== undefined && !(meta.minQuantity > 0)) {
    issues.push({ code: "ASSET_METADATA_BAD_MIN_QTY", severity: "error", message: "minQuantity must be > 0" });
  }
  if (!meta.tradable) {
    issues.push({ code: "ASSET_NOT_TRADABLE", severity: "error", message: `${meta.symbol} is not tradable` });
  }
  return issues;
}

export interface LiquidityInfo {
  symbol: string;
  asOf: string;
  avgDailyVolume?: number;
  avgDailyDollarVolume?: number;
  spreadBps?: number;
  depthBid?: number;
  depthAsk?: number;
}

export interface LiquidityAssessment {
  liquid: boolean;
  reasons: string[];
}

/** Fail-closed: missing liquidity data is not assumed liquid. */
export function assessLiquidity(
  info: LiquidityInfo | undefined,
  opts: { minAvgDailyVolume?: number; maxSpreadBps?: number } = {},
): LiquidityAssessment {
  const reasons: string[] = [];
  if (!info) return { liquid: false, reasons: ["LIQUIDITY_UNKNOWN"] };
  if (opts.minAvgDailyVolume !== undefined) {
    if (info.avgDailyVolume === undefined) reasons.push("LIQUIDITY_VOLUME_UNKNOWN");
    else if (info.avgDailyVolume < opts.minAvgDailyVolume) reasons.push("LIQUIDITY_VOLUME_TOO_LOW");
  }
  if (opts.maxSpreadBps !== undefined) {
    if (info.spreadBps === undefined) reasons.push("LIQUIDITY_SPREAD_UNKNOWN");
    else if (info.spreadBps > opts.maxSpreadBps) reasons.push("LIQUIDITY_SPREAD_TOO_WIDE");
  }
  return { liquid: reasons.length === 0, reasons };
}

// ---------------------------------------------------------------------------
// Provenance + provider adapter architecture (legitimate providers only)
// ---------------------------------------------------------------------------

export type DataDelay = "real_time" | "delayed" | "end_of_day" | "paper_simulated";

export interface ProvenanceRecord {
  provider: string;
  dataset: string;
  /** License / redistribution restrictions as stated by the provider. */
  licenseRestrictions: string;
  retrievedAt: string;
  /** Newest data instant contained in the dataset. */
  dataAsOf: string;
  delay: DataDelay;
  delayMinutes?: number;
}

export interface ProvenanceFreshness {
  status: "fresh" | "stale" | "future" | "invalid";
  ageMs: number;
}

export function provenanceFreshness(
  provenance: ProvenanceRecord,
  now: Date,
  maxAgeMs: number,
): ProvenanceFreshness {
  const asOf = Date.parse(provenance.dataAsOf);
  if (Number.isNaN(asOf) || Number.isNaN(Date.parse(provenance.retrievedAt))) {
    return { status: "invalid", ageMs: Number.POSITIVE_INFINITY };
  }
  const ageMs = now.getTime() - asOf;
  if (ageMs < 0) return { status: "future", ageMs };
  return { status: ageMs <= maxAgeMs ? "fresh" : "stale", ageMs };
}

export interface MarketDataProviderDescriptor {
  id: string;
  name: string;
  /** Only legitimate, licensed providers may be registered. */
  legitimate: true;
  supportedAssetClasses: AssetClass[];
  timeframes: Timeframe[];
  delay: DataDelay;
  licenseRestrictions: string;
  requiresApiKey: boolean;
  /** Paper / delayed feeds are integrated and proven before real-time. */
  paperOrDelayedFirst: true;
}

export function validateProviderDescriptor(
  descriptor: MarketDataProviderDescriptor,
): string[] {
  const problems: string[] = [];
  if (!descriptor.id.trim() || !descriptor.name.trim()) problems.push("provider id/name required");
  if (!descriptor.licenseRestrictions.trim()) {
    problems.push("license restrictions must be documented before use");
  }
  if (descriptor.supportedAssetClasses.length === 0) problems.push("no supported asset classes");
  if (descriptor.timeframes.length === 0) problems.push("no supported timeframes");
  if (descriptor.delay === "real_time" && !descriptor.requiresApiKey) {
    problems.push("real-time data without an API key/license is not credible; verify licensing");
  }
  return problems;
}

export interface ProviderRequest {
  symbol: string;
  timeframe: Timeframe;
  from: string;
  to: string;
  /** Point-in-time cutoff: nothing after this instant may be returned. */
  asOf: string;
}

export interface ProviderDataset<T> {
  records: T[];
  provenance: ProvenanceRecord;
  asOf: string;
}

/**
 * Provider adapter contract. Implementations must return only data the
 * provider is licensed to supply, with provenance, honoring `asOf`.
 * This module ships no network implementation.
 */
export interface MarketDataProviderAdapter {
  readonly descriptor: MarketDataProviderDescriptor;
  status(): "configured" | "not_configured";
  fetchBars(request: ProviderRequest): Promise<ProviderDataset<NormalizedBar>>;
  fetchQuote(symbol: string, asOf: string): Promise<ProviderDataset<NormalizedQuote>>;
}

/** Honest unconfigured provider: refuses instead of fabricating data. */
export class NotConfiguredMarketDataProvider implements MarketDataProviderAdapter {
  public readonly descriptor: MarketDataProviderDescriptor;
  public constructor(descriptor: MarketDataProviderDescriptor) {
    this.descriptor = descriptor;
  }
  public status(): "not_configured" {
    return "not_configured";
  }
  public async fetchBars(): Promise<ProviderDataset<NormalizedBar>> {
    throw new QuantError(
      "PROVIDER_NOT_CONFIGURED",
      `${this.descriptor.id} market-data provider is not configured; no data fabricated`,
    );
  }
  public async fetchQuote(): Promise<ProviderDataset<NormalizedQuote>> {
    throw new QuantError(
      "PROVIDER_NOT_CONFIGURED",
      `${this.descriptor.id} market-data provider is not configured; no data fabricated`,
    );
  }
}

/**
 * Adapter over caller-supplied records (paper replay / tests / licensed
 * files already in hand). Enforces point-in-time `asOf` on every fetch.
 */
export class SuppliedDataProvider implements MarketDataProviderAdapter {
  public readonly descriptor: MarketDataProviderDescriptor;
  private readonly bars: NormalizedBar[];
  private readonly quotes: NormalizedQuote[];
  private readonly provenance: ProvenanceRecord;

  public constructor(
    descriptor: MarketDataProviderDescriptor,
    data: { bars?: NormalizedBar[]; quotes?: NormalizedQuote[] },
    provenance: ProvenanceRecord,
  ) {
    const problems = validateProviderDescriptor(descriptor);
    if (problems.length > 0) {
      throw new QuantError("PROVIDER_DESCRIPTOR_INVALID", problems.join("; "));
    }
    this.descriptor = descriptor;
    this.bars = data.bars ?? [];
    this.quotes = data.quotes ?? [];
    this.provenance = provenance;
  }

  public status(): "configured" {
    return "configured";
  }

  public async fetchBars(request: ProviderRequest): Promise<ProviderDataset<NormalizedBar>> {
    const records = this.bars.filter(
      (b) =>
        b.symbol === request.symbol &&
        b.timeframe === request.timeframe &&
        b.timestamp >= request.from &&
        b.timestamp <= request.to,
    );
    return {
      records: filterPointInTime(records, request.asOf, (b) => b.timestamp),
      provenance: this.provenance,
      asOf: request.asOf,
    };
  }

  public async fetchQuote(
    symbol: string,
    asOf: string,
  ): Promise<ProviderDataset<NormalizedQuote>> {
    const eligible = filterPointInTime(
      this.quotes.filter((q) => q.symbol === symbol),
      asOf,
      (q) => q.timestamp,
    );
    const latest = eligible[eligible.length - 1];
    return {
      records: latest ? [latest] : [],
      provenance: this.provenance,
      asOf,
    };
  }
}

// ---------------------------------------------------------------------------
// Point-in-time snapshots (anti-lookahead: no future data, ever)
// ---------------------------------------------------------------------------

/** Records knowable at `asOf` (timestamp <= asOf), sorted ascending. */
export function filterPointInTime<T>(
  records: readonly T[],
  asOf: string,
  timestampOf: (record: T) => string,
): T[] {
  const cutoff = Date.parse(asOf);
  if (Number.isNaN(cutoff)) throw new QuantError("BAD_AS_OF", `unparseable asOf ${asOf}`);
  return records
    .filter((r) => {
      const t = Date.parse(timestampOf(r));
      return !Number.isNaN(t) && t <= cutoff;
    })
    .sort((a, b) => Date.parse(timestampOf(a)) - Date.parse(timestampOf(b)));
}

export interface PointInTimeInput {
  bars?: NormalizedBar[];
  quotes?: NormalizedQuote[];
  trades?: Trade[];
  corporateActions?: CorporateAction[];
  halts?: TradingHalt[];
  economicEvents?: EconomicEvent[];
  exchangeStatuses?: ExchangeStatus[];
}

export interface PointInTimeSnapshot {
  asOf: string;
  bars: NormalizedBar[];
  quotes: NormalizedQuote[];
  trades: Trade[];
  corporateActions: CorporateAction[];
  halts: TradingHalt[];
  economicEvents: EconomicEvent[];
  exchangeStatuses: ExchangeStatus[];
}

/**
 * Dataset exactly as knowable at `asOf`: future bars/quotes/trades are
 * excluded, unannounced corporate actions are excluded, a halt that had
 * not yet ended appears open-ended, and an economic event's `actual` is
 * stripped until its release instant. Scheduled future events remain
 * visible as calendar entries (they are knowable in advance) but carry
 * no outcome.
 */
export function pointInTimeSnapshot(
  input: PointInTimeInput,
  asOf: string,
): PointInTimeSnapshot {
  const cutoff = Date.parse(asOf);
  if (Number.isNaN(cutoff)) throw new QuantError("BAD_AS_OF", `unparseable asOf ${asOf}`);
  const halts = filterPointInTime(input.halts ?? [], asOf, (h) => h.startedAt).map((h) => {
    if (h.endedAt !== undefined && Date.parse(h.endedAt) > cutoff) {
      const { endedAt: _futureEnd, ...openEnded } = h;
      return openEnded;
    }
    return h;
  });
  const economicEvents = (input.economicEvents ?? []).map((e) => {
    const released = e.releasedAt !== undefined && Date.parse(e.releasedAt) <= cutoff;
    if (e.actual !== undefined && !released) {
      const { actual: _unreleased, ...withoutActual } = e;
      return withoutActual;
    }
    return e;
  });
  return {
    asOf,
    bars: filterPointInTime(input.bars ?? [], asOf, (b) => b.timestamp),
    quotes: filterPointInTime(input.quotes ?? [], asOf, (q) => q.timestamp),
    trades: filterPointInTime(input.trades ?? [], asOf, (t) => t.timestamp),
    corporateActions: filterPointInTime(
      input.corporateActions ?? [],
      asOf,
      (a) => a.announcedAt ?? a.exDate,
    ),
    halts,
    economicEvents,
    exchangeStatuses: filterPointInTime(input.exchangeStatuses ?? [], asOf, (s) => s.asOf),
  };
}

// ---------------------------------------------------------------------------
// Quality detection
// ---------------------------------------------------------------------------

export function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface RobustOutlier {
  index: number;
  value: number;
  modifiedZScore: number;
}

/**
 * Robust outlier detection via median / MAD modified z-score
 * (0.6745 * (x - median) / MAD). When MAD is 0 (flat series), any move
 * deviating from the median by more than `flatDeviation` is flagged.
 */
export function robustOutliers(
  values: readonly number[],
  opts: { zThreshold?: number; flatDeviation?: number } = {},
): RobustOutlier[] {
  const zThreshold = opts.zThreshold ?? 10;
  const flatDeviation = opts.flatDeviation ?? 0.1;
  if (values.length < 8) return [];
  const med = median(values);
  const mad = median(values.map((v) => Math.abs(v - med)));
  const out: RobustOutlier[] = [];
  values.forEach((v, index) => {
    if (mad === 0) {
      if (Math.abs(v - med) > flatDeviation) {
        out.push({ index, value: v, modifiedZScore: Number.POSITIVE_INFINITY });
      }
      return;
    }
    const z = (0.6745 * (v - med)) / mad;
    if (Math.abs(z) > zThreshold) out.push({ index, value: v, modifiedZScore: z });
  });
  return out;
}

export interface DataQualityInput {
  series: BarSeries;
  timeframe?: Timeframe;
  calendar?: MarketCalendar;
  corporateActions?: CorporateAction[];
  quote?: Quote;
  now?: Date;
  /** Newest bar / quote older than this is stale. */
  maxAgeMs?: number;
  outlierZThreshold?: number;
  /** Consecutive zero-volume identical closes that count as a stale price. */
  flatlineBars?: number;
}

export interface DataQualityReport {
  ok: boolean;
  symbol: string;
  issues: QualityIssue[];
  barCount: number;
  missingCandleCount: number;
}

/**
 * Full §5 quality detector. Reuses validateBars for OHLC/duplicates/
 * ordering/provenance, then adds: missing candles vs the supplied
 * calendar, unexpected gaps, robust (median/MAD) return outliers —
 * excluding split ex-dates, whose jump is expected — stale/future data,
 * zero-volume and flatline stale prices, invalid volumes, quote checks
 * and corporate-action inconsistencies.
 */
export function detectDataQuality(input: DataQualityInput): DataQualityReport {
  const { series } = input;
  const bars = series.bars;
  const actions = input.corporateActions ?? [];
  const splitExDates = new Set(
    actions.filter((a) => a.kind === "split" && a.symbol === series.symbol).map((a) => a.exDate),
  );

  const base = validateBars(series, {
    // With a calendar, missing-candle detection is exact; a raw time gap
    // over a weekend/holiday is not an error.
    ...(input.calendar ? { maxGapMs: Number.POSITIVE_INFINITY } : {}),
  });
  const issues: QualityIssue[] = base.issues
    .filter(
      (i) =>
        !(
          i.code === "OUTLIER_RETURN" &&
          i.timestamp !== undefined &&
          splitExDates.has(i.timestamp.slice(0, 10))
        ),
    )
    .map((i) => ({ ...i, severity: "error" as const }));

  // Duplicates that differ only in timestamp string format.
  const seenEpoch = new Map<number, string>();
  for (const bar of bars) {
    const t = Date.parse(bar.timestamp);
    if (Number.isNaN(t)) continue;
    const prior = seenEpoch.get(t);
    if (prior !== undefined && prior !== bar.timestamp) {
      issues.push({
        code: "DUPLICATE_BAR",
        severity: "error",
        message: `duplicate instant ${bar.timestamp} (also ${prior})`,
        timestamp: bar.timestamp,
      });
    }
    seenEpoch.set(t, bar.timestamp);
  }

  // Missing candles + unexpected gaps against the expected calendar.
  let missingCandleCount = 0;
  if (input.calendar && input.timeframe && bars.length > 0) {
    const first = Date.parse(bars[0]!.timestamp);
    const last = Date.parse(bars[bars.length - 1]!.timestamp);
    if (!Number.isNaN(first) && !Number.isNaN(last)) {
      const expected = expectedBarTimestamps(
        input.calendar,
        input.timeframe,
        new Date(first),
        new Date(last),
      );
      const present = new Set(bars.map((b) => Date.parse(b.timestamp)));
      const missing = expected.filter((ts) => !present.has(Date.parse(ts)));
      missingCandleCount = missing.length;
      for (const ts of missing.slice(0, 50)) {
        issues.push({
          code: "MISSING_CANDLE",
          severity: "error",
          message: `expected ${input.timeframe} candle at ${ts} is missing`,
          timestamp: ts,
        });
      }
      if (missing.length > 0) {
        issues.push({
          code: "UNEXPECTED_GAP",
          severity: "error",
          message: `${missing.length} expected candle(s) missing inside the series range`,
        });
      }
    }
  } else if (input.timeframe && bars.length > 1) {
    // No calendar: a gap beyond 1.5 bar intervals (daily bars exempt —
    // weekends/holidays are unknowable without a calendar).
    if (input.timeframe !== "1d") {
      const maxGap = TIMEFRAME_MS[input.timeframe] * 1.5;
      for (let i = 1; i < bars.length; i++) {
        const gap = Date.parse(bars[i]!.timestamp) - Date.parse(bars[i - 1]!.timestamp);
        if (gap > maxGap) {
          issues.push({
            code: "UNEXPECTED_GAP",
            severity: "error",
            message: `gap ${gap}ms exceeds 1.5x ${input.timeframe} interval`,
            timestamp: bars[i]!.timestamp,
          });
        }
      }
    }
  }

  // Robust return outliers (split ex-date returns excluded as expected).
  const returns: number[] = [];
  const returnTimestamps: string[] = [];
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1]!;
    const bar = bars[i]!;
    if (prev.close > 0 && !splitExDates.has(bar.timestamp.slice(0, 10))) {
      returns.push(bar.close / prev.close - 1);
      returnTimestamps.push(bar.timestamp);
    }
  }
  for (const o of robustOutliers(returns, { zThreshold: input.outlierZThreshold ?? 10 })) {
    issues.push({
      code: "OUTLIER_ROBUST",
      severity: "error",
      message: `return ${(o.value * 100).toFixed(2)}% is a robust outlier (modified z ${o.modifiedZScore.toFixed(1)})`,
      ...(returnTimestamps[o.index] !== undefined
        ? { timestamp: returnTimestamps[o.index] }
        : {}),
    });
  }

  // Invalid / suspicious volumes and flatline stale prices.
  const flatlineBars = input.flatlineBars ?? 5;
  let flatRun = 0;
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i]!;
    if (!Number.isFinite(bar.volume) || bar.volume < 0) {
      const code = bar.volume < 0 ? "NEGATIVE_VOLUME" : "INVALID_VOLUME";
      if (!issues.some((x) => x.code === code && x.timestamp === bar.timestamp)) {
        issues.push({
          code,
          severity: "error",
          message: `invalid volume ${bar.volume}`,
          timestamp: bar.timestamp,
        });
      }
    }
    if (bar.volume === 0) {
      issues.push({
        code: "ZERO_VOLUME",
        severity: "warning",
        message: "bar has zero volume",
        timestamp: bar.timestamp,
      });
    }
    if (i > 0 && bar.close === bars[i - 1]!.close && bar.volume === 0) {
      flatRun += 1;
      if (flatRun >= flatlineBars - 1) {
        issues.push({
          code: "STALE_PRICE_FLATLINE",
          severity: "error",
          message: `${flatRun + 1} consecutive identical closes with zero volume`,
          timestamp: bar.timestamp,
        });
        flatRun = 0;
      }
    } else {
      flatRun = 0;
    }
  }

  // Stale / future data relative to `now`.
  if (input.now) {
    const age = dataAgeMs(series, input.now);
    if (age < 0) {
      issues.push({
        code: "FUTURE_BAR",
        severity: "error",
        message: "newest bar is future-dated",
        ...(bars[bars.length - 1] ? { timestamp: bars[bars.length - 1]!.timestamp } : {}),
      });
    } else if (input.maxAgeMs !== undefined && age > input.maxAgeMs) {
      issues.push({
        code: "STALE_DATA",
        severity: "error",
        message: `newest bar age ${age}ms exceeds ${input.maxAgeMs}ms`,
        ...(bars[bars.length - 1] ? { timestamp: bars[bars.length - 1]!.timestamp } : {}),
      });
    }
    if (input.quote && input.maxAgeMs !== undefined) {
      for (const qi of validateQuote(input.quote, input.now, input.maxAgeMs)) {
        issues.push({ ...qi, severity: "error" });
      }
    }
  }

  issues.push(...detectCorporateActionInconsistencies(actions, bars));

  return {
    ok: !issues.some((i) => i.severity === "error"),
    symbol: series.symbol,
    issues,
    barCount: bars.length,
    missingCandleCount,
  };
}

// ---------------------------------------------------------------------------
// Fail-closed order-generation gate
// ---------------------------------------------------------------------------

export interface DataGateInput extends DataQualityInput {
  now: Date;
  maxAgeMs: number;
  halts?: TradingHalt[];
  exchangeStatus?: ExchangeStatus;
  asset?: AssetMetadata;
  liquidity?: LiquidityInfo;
  minAvgDailyVolume?: number;
  maxSpreadBps?: number;
}

export interface DataGateDecision {
  allowed: boolean;
  /** Machine-readable block reasons; empty only when allowed. */
  reasons: string[];
  quality: DataQualityReport;
}

/**
 * Gate for order generation. Blocks (fail-closed) on: each quality error
 * (invalid/stale/future/duplicate/gap/outlier/corporate-action), an
 * active trading halt, a halted/degraded/unknown exchange status, a
 * supplied calendar saying the market is closed, a non-tradable asset,
 * unknown/insufficient liquidity when thresholds are set, and an
 * over-wide spread when a limit is set.
 */
export function evaluateDataGate(input: DataGateInput): DataGateDecision {
  const quality = detectDataQuality(input);
  const reasons: string[] = [];
  for (const issue of quality.issues) {
    if (issue.severity === "error" && !reasons.includes(issue.code)) reasons.push(issue.code);
  }
  if (!isFresh(input.series, input.now, input.maxAgeMs) && !reasons.includes("STALE_DATA")) {
    reasons.push("STALE_DATA");
  }
  const halt = activeHalt(input.halts ?? [], input.series.symbol, input.now);
  if (halt) reasons.push("TRADING_HALTED");
  if (input.exchangeStatus) {
    const s = input.exchangeStatus.status;
    if (s === "halted" || s === "degraded" || s === "unknown") {
      reasons.push(`EXCHANGE_${s.toUpperCase()}`);
    }
    if (Date.parse(input.exchangeStatus.asOf) > input.now.getTime()) {
      reasons.push("EXCHANGE_STATUS_FUTURE");
    }
  }
  if (input.calendar && !isMarketOpen(input.calendar, input.now).open) {
    reasons.push("MARKET_CLOSED");
  }
  if (input.asset) {
    for (const issue of validateAssetMetadata(input.asset)) {
      if (!reasons.includes(issue.code)) reasons.push(issue.code);
    }
    if (input.asset.symbol !== input.series.symbol) reasons.push("ASSET_SYMBOL_MISMATCH");
  }
  if (input.minAvgDailyVolume !== undefined || input.maxSpreadBps !== undefined) {
    const liquidityInfo: LiquidityInfo | undefined =
      input.liquidity ??
      (input.quote
        ? {
            symbol: input.series.symbol,
            asOf: input.quote.timestamp,
            spreadBps: computeSpread(input.quote).spreadBps,
          }
        : undefined);
    const assessment = assessLiquidity(liquidityInfo, {
      ...(input.minAvgDailyVolume !== undefined
        ? { minAvgDailyVolume: input.minAvgDailyVolume }
        : {}),
      ...(input.maxSpreadBps !== undefined ? { maxSpreadBps: input.maxSpreadBps } : {}),
    });
    reasons.push(...assessment.reasons);
  }
  return { allowed: reasons.length === 0, reasons, quality };
}

/** Throwing form of the gate for order-generation call sites. */
export function assertDataGate(input: DataGateInput): DataGateDecision {
  const decision = evaluateDataGate(input);
  if (!decision.allowed) {
    throw new QuantError(
      "DATA_GATE_BLOCKED",
      `${input.series.symbol} order generation blocked: ${decision.reasons.join(", ")}`,
    );
  }
  return decision;
}
