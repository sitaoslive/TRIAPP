import { createHash, randomUUID } from "node:crypto";
import { ValidationError } from "../../errors/app-error.js";

/**
 * Digital Revenue Engine — shared primitives (Partition A core).
 *
 * Constitutional invariants enforced across this module:
 * - Money is always integer minor units (cents). No floats for money.
 * - Spend defaults to 0 and is capped by the USD 5/day prepaid ceiling
 *   owned by FinancialGovernor (DEFAULT_GLOBAL_DAILY_CAP_CENTS).
 * - Nothing here fabricates market data, connections, or success states:
 *   missing evidence/credentials fail closed with explicit reasons.
 * - This module extends existing systems (commerce ledger, private assets,
 *   financial governor, emergency controls) through adapter ports; it does
 *   not create a second ledger or a competing asset store. Persistence is
 *   via snapshot/restore so the routes/migrations partitions can wire the
 *   authoritative Supabase tables without changing domain logic.
 */

export type CurrencyCode = string; // ISO 4217 alpha-3, validated at runtime.

export interface Money {
  amountMinor: number; // integer minor units; may be negative for refunds/costs
  currency: CurrencyCode;
}

export interface EngineClock {
  now(): Date;
}

export interface IdGenerator {
  next(prefix: string): string;
}

export const systemClock: EngineClock = { now: () => new Date() };

export const uuidIdGenerator: IdGenerator = {
  next: (prefix: string) => `${prefix}_${randomUUID()}`,
};

/** Deterministic id generator for tests/fixtures. */
export function sequentialIdGenerator(start = 1): IdGenerator {
  let counter = start;
  return {
    next: (prefix: string) => `${prefix}_${String(counter++).padStart(4, "0")}`,
  };
}

export function fixedClock(iso: string): EngineClock {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError(`Invalid fixed clock timestamp: ${iso}`);
  }
  return { now: () => new Date(date.getTime()) };
}

const CURRENCY_RE = /^[A-Z]{3}$/;

export function assertCurrency(value: string, field = "currency"): CurrencyCode {
  const normalized = value.trim().toUpperCase();
  if (!CURRENCY_RE.test(normalized)) {
    throw new ValidationError(`${field} must be an ISO 4217 alpha-3 code, got: ${value}`);
  }
  return normalized;
}

export function assertNonEmpty(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new ValidationError(`${field} is required and must not be empty`);
  }
  return trimmed;
}

export function assertMinorInteger(value: number, field: string): number {
  if (!Number.isInteger(value)) {
    throw new ValidationError(`${field} must be an integer number of minor units, got: ${value}`);
  }
  return value;
}

export function assertNonNegativeMinor(value: number, field: string): number {
  assertMinorInteger(value, field);
  if (value < 0) {
    throw new ValidationError(`${field} must be >= 0 minor units, got: ${value}`);
  }
  return value;
}

export function assertFiniteNumber(value: number, field: string): number {
  if (!Number.isFinite(value)) {
    throw new ValidationError(`${field} must be a finite number, got: ${value}`);
  }
  return value;
}

export function money(amountMinor: number, currency: string): Money {
  return {
    amountMinor: assertMinorInteger(amountMinor, "amountMinor"),
    currency: assertCurrency(currency),
  };
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) {
    throw new ValidationError(`Cannot add money of different currencies: ${a.currency} + ${b.currency}`);
  }
  return { amountMinor: a.amountMinor + b.amountMinor, currency: a.currency };
}

/** Round half up for non-negative integer division: round(numerator/denominator). */
export function divRoundHalfUp(numerator: number, denominator: number): number {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || denominator <= 0) {
    throw new ValidationError("divRoundHalfUp requires integer numerator and positive integer denominator");
  }
  if (numerator >= 0) {
    return Math.floor((numerator * 2 + denominator) / (denominator * 2));
  }
  return -Math.floor((-numerator * 2 + denominator) / (denominator * 2));
}

/** Apply a basis-points rate to minor units with round-half-up. */
export function applyRateBps(amountMinor: number, rateBps: number): number {
  assertMinorInteger(amountMinor, "amountMinor");
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10_000) {
    throw new ValidationError(`rateBps must be an integer in [0, 10000], got: ${rateBps}`);
  }
  return divRoundHalfUp(amountMinor * rateBps, 10_000);
}

export function sha256Hex(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

const SHA256_RE = /^[0-9a-f]{64}$/;

export function assertSha256(value: string, field = "sha256"): string {
  const normalized = value.trim().toLowerCase();
  if (!SHA256_RE.test(normalized)) {
    throw new ValidationError(`${field} must be a 64-character lowercase hex SHA-256 digest`);
  }
  return normalized;
}

/** Normalize free text for duplicate/fingerprint comparisons. */
export function normalizeFingerprintText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** YYYY-MM bucket for a date (UTC), used for monthly finance reporting. */
export function monthBucket(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function assertMonthBucket(value: string, field = "month"): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw new ValidationError(`${field} must be a YYYY-MM month bucket, got: ${value}`);
  }
  return value;
}

export function parseIsoDate(value: string, field: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError(`${field} must be a valid ISO date/timestamp, got: ${value}`);
  }
  return date;
}

/** Deep-freeze style copy for records handed out of registries. */
export function cloneRecord<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
