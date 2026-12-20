import { QuantError, type Bar, type Quote } from "./types.js";

/**
 * Market-data validation. Fail-closed: invalid or stale data must never
 * produce an order. Provenance (source + fetchedAt) travels with the series.
 */

export interface BarSeries {
  symbol: string;
  source: string;
  fetchedAt: string;
  bars: Bar[];
}

export interface ValidationIssue {
  code: string;
  message: string;
  timestamp?: string;
}

export interface ValidationReport {
  valid: boolean;
  issues: ValidationIssue[];
  barCount: number;
  firstTimestamp?: string;
  lastTimestamp?: string;
}

export interface ValidationOptions {
  /** Max allowed gap between consecutive bars, ms. Default 4 days (weekend). */
  maxGapMs?: number;
  /** Single-bar absolute return above this is flagged an outlier. Default 0.5. */
  maxAbsReturn?: number;
}

export function validateBars(series: BarSeries, opts: ValidationOptions = {}): ValidationReport {
  const maxGapMs = opts.maxGapMs ?? 4 * 24 * 3600 * 1000;
  const maxAbsReturn = opts.maxAbsReturn ?? 0.5;
  const issues: ValidationIssue[] = [];
  const bars = series.bars;
  if (!series.source.trim()) issues.push({ code: "MISSING_PROVENANCE", message: "source is required" });
  if (Number.isNaN(Date.parse(series.fetchedAt))) {
    issues.push({ code: "MISSING_PROVENANCE", message: "fetchedAt must be an ISO timestamp" });
  }
  if (bars.length === 0) issues.push({ code: "EMPTY_SERIES", message: "no bars" });

  const seen = new Set<string>();
  let prev: Bar | undefined;
  for (const bar of bars) {
    const ts = Date.parse(bar.timestamp);
    if (Number.isNaN(ts)) {
      issues.push({ code: "BAD_TIMESTAMP", message: `unparseable timestamp ${bar.timestamp}` });
      continue;
    }
    if (bar.symbol !== series.symbol) {
      issues.push({ code: "SYMBOL_MISMATCH", message: `bar symbol ${bar.symbol} != ${series.symbol}`, timestamp: bar.timestamp });
    }
    if (seen.has(bar.timestamp)) {
      issues.push({ code: "DUPLICATE_BAR", message: "duplicate timestamp", timestamp: bar.timestamp });
    }
    seen.add(bar.timestamp);
    for (const [field, v] of Object.entries({ open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume })) {
      if (!Number.isFinite(v)) issues.push({ code: "NON_FINITE", message: `${field} not finite`, timestamp: bar.timestamp });
    }
    if (bar.open <= 0 || bar.high <= 0 || bar.low <= 0 || bar.close <= 0) {
      issues.push({ code: "NON_POSITIVE_PRICE", message: "prices must be > 0", timestamp: bar.timestamp });
    }
    if (bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close) || bar.high < bar.low) {
      issues.push({ code: "OHLC_INCONSISTENT", message: "high/low inconsistent with open/close", timestamp: bar.timestamp });
    }
    if (bar.volume < 0) issues.push({ code: "NEGATIVE_VOLUME", message: "volume < 0", timestamp: bar.timestamp });
    if (prev) {
      const gap = ts - Date.parse(prev.timestamp);
      if (gap <= 0) {
        issues.push({ code: "OUT_OF_ORDER", message: "bars must be strictly increasing", timestamp: bar.timestamp });
      } else if (gap > maxGapMs) {
        issues.push({ code: "GAP", message: `gap ${gap}ms exceeds ${maxGapMs}ms`, timestamp: bar.timestamp });
      }
      if (prev.close > 0 && Math.abs(bar.close / prev.close - 1) > maxAbsReturn) {
        issues.push({ code: "OUTLIER_RETURN", message: `|return| exceeds ${maxAbsReturn}`, timestamp: bar.timestamp });
      }
    }
    prev = bar;
  }
  const report: ValidationReport = { valid: issues.length === 0, issues, barCount: bars.length };
  if (bars.length > 0) {
    report.firstTimestamp = bars[0]!.timestamp;
    report.lastTimestamp = bars[bars.length - 1]!.timestamp;
  }
  return report;
}

export function assertValidBars(series: BarSeries, opts?: ValidationOptions): void {
  const report = validateBars(series, opts);
  if (!report.valid) {
    throw new QuantError("MARKET_DATA_INVALID", report.issues.map((i) => i.code).join(", "));
  }
}

/** Age of newest bar in ms relative to `now`; Infinity when empty/unparseable. */
export function dataAgeMs(series: BarSeries, now: Date): number {
  const last = series.bars[series.bars.length - 1];
  if (!last) return Number.POSITIVE_INFINITY;
  const ts = Date.parse(last.timestamp);
  return Number.isNaN(ts) ? Number.POSITIVE_INFINITY : now.getTime() - ts;
}

export function isFresh(series: BarSeries, now: Date, maxAgeMs: number): boolean {
  const age = dataAgeMs(series, now);
  return age >= 0 && age <= maxAgeMs;
}

/** Fail-closed freshness gate for order generation. */
export function assertFreshForOrders(series: BarSeries, now: Date, maxAgeMs: number): void {
  if (!isFresh(series, now, maxAgeMs)) {
    throw new QuantError(
      "STALE_MARKET_DATA",
      `${series.symbol} data age ${dataAgeMs(series, now)}ms exceeds ${maxAgeMs}ms; orders blocked`,
    );
  }
}

export function validateQuote(quote: Quote, now: Date, maxAgeMs: number): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!(quote.bid > 0) || !(quote.ask > 0) || quote.ask < quote.bid) {
    issues.push({ code: "BAD_QUOTE", message: "bid/ask invalid or crossed" });
  }
  const age = now.getTime() - Date.parse(quote.timestamp);
  if (Number.isNaN(age) || age < 0 || age > maxAgeMs) {
    issues.push({ code: "STALE_QUOTE", message: `quote age ${age}ms exceeds ${maxAgeMs}ms` });
  }
  return issues;
}

export function spreadBps(quote: Quote): number {
  const mid = (quote.bid + quote.ask) / 2;
  return mid > 0 ? ((quote.ask - quote.bid) / mid) * 10_000 : Number.POSITIVE_INFINITY;
}
