/**
 * TRINITY QUANT core types.
 *
 * Original implementation. Strategy methodology is reimplemented from the
 * published research cited per-strategy (see methodology.ts / strategies.ts);
 * no upstream Carm1ne6/quant-strategies code is copied or imported.
 * See docs/operations/QUANT_CARM1NE6_AUDIT.md.
 */

export type QuantMode = "research" | "backtest" | "paper" | "shadow" | "restricted_live";
export const QUANT_MODES: readonly QuantMode[] = [
  "research",
  "backtest",
  "paper",
  "shadow",
  "restricted_live",
];
/** Default mode is always paper. Live is never a default. */
export const DEFAULT_QUANT_MODE: QuantMode = "paper";

export type ActorKind = "owner" | "ai" | "system";
export interface Actor {
  kind: ActorKind;
  id: string;
}

export type AssetClass =
  | "equity"
  | "etf"
  | "bond_etf"
  | "commodity_etf"
  | "fx_spot"
  | "crypto_spot"
  | "option"
  | "future"
  | "derivative"
  | "leveraged_etf";

export type Side = "buy" | "sell";

export interface Bar {
  symbol: string;
  /** ISO timestamp of bar close. */
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Quote {
  symbol: string;
  timestamp: string;
  bid: number;
  ask: number;
  last: number;
}

export interface Signal {
  symbol: string;
  /** Target weight in [-1, 1]; negative implies short intent (risk may reject). */
  targetWeight: number;
  direction: "long" | "flat" | "short";
  strategyId: string;
  strategyVersion: string;
  /** Timestamp of the newest data bar used — provenance, anti-lookahead anchor. */
  dataTimestamp: string;
  generatedAt: string;
  rationale: string;
  score?: number;
}

export interface Position {
  symbol: string;
  quantity: number;
  averageCost: number;
  sector?: string;
  assetClass: AssetClass;
}

export interface AccountSnapshot {
  accountId: string;
  mode: QuantMode;
  cash: number;
  equity: number;
  positions: Position[];
  /** Realized P&L today (currency units), negative = loss. */
  dailyRealizedPnl: number;
  peakEquity: number;
  openOrderCount: number;
  /** Orders submitted in the trailing hour. */
  ordersLastHour: number;
}

export class QuantError extends Error {
  public readonly code: string;
  public constructor(code: string, message: string) {
    super(message);
    this.name = "QuantError";
    this.code = code;
  }
}

export function assertFinite(name: string, value: number): void {
  if (!Number.isFinite(value)) throw new QuantError("INVALID_NUMBER", `${name} must be finite`);
}

export function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

export function mean(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function stdev(xs: readonly number[], sample = true): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  const ss = xs.reduce((a, x) => a + (x - m) ** 2, 0);
  return Math.sqrt(ss / (sample ? xs.length - 1 : xs.length));
}

export function returnsOf(closes: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1]!;
    out.push(prev === 0 ? 0 : closes[i]! / prev - 1);
  }
  return out;
}

/** Deterministic PRNG (mulberry32) — seeded replay / Monte Carlo. */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable string hash (FNV-1a hex) for dataset / record fingerprints. */
export function fingerprint(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
