import { ValidationError } from "../../errors/app-error.js";
import { assertCurrency, assertNonEmpty, cloneRecord, monthBucket, sha256Hex, type CurrencyCode } from "./types.js";

/**
 * KDP report CSV import + reconciliation.
 *
 * KDP royalty reports are downloaded manually from the KDP dashboard (no
 * public reporting API is assumed). Import is strict: unknown/missing
 * required columns fail closed, every row gets a deterministic
 * idempotency key (file hash + row content) so re-importing the same
 * report never double-counts royalties, and reconciliation compares
 * reported royalties against expected per-unit quotes with explicit
 * variance flags instead of silently absorbing differences.
 */

export interface KdpReportRow {
  rowIndex: number;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  title: string;
  asin: string;
  marketplace: string;
  format: string;
  units: number;
  /** Royalty earned for the row, integer minor units. NOT gross sales. */
  royaltyMinor: number;
  currency: CurrencyCode;
  idempotencyKey: string;
}

export interface KdpReportImport {
  fileSha256: string;
  importedAt: string;
  rows: KdpReportRow[];
  totalUnits: number;
  totalsByCurrency: Array<{ currency: CurrencyCode; royaltyMinor: number; units: number }>;
  rejectedRows: Array<{ rowIndex: number; reason: string }>;
}

/** Minimal RFC-4180-style CSV parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const normalized = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < normalized.length; i++) {
    const char = normalized[i] as string;
    if (inQuotes) {
      if (char === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && normalized[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || (row[0] ?? "").trim() !== "") rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }
  if (inQuotes) {
    throw new ValidationError("Malformed CSV: unterminated quoted field");
  }
  row.push(field);
  if (row.length > 1 || (row[0] ?? "").trim() !== "") rows.push(row);
  return rows;
}

/** Parse a decimal money string ("12.34", "-1,234.56", "$9.99") to minor units. */
export function parseMoneyToMinor(raw: string, field: string): number {
  const cleaned = raw.trim().replace(/[$€£\s]/g, "").replace(/,/g, "");
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) {
    throw new ValidationError(`${field}: cannot parse money value "${raw}"`);
  }
  const sign = match[1] === "-" ? -1 : 1;
  const whole = Number(match[2]);
  const fraction = Number((match[3] ?? "0").padEnd(2, "0"));
  return sign * (whole * 100 + fraction);
}

const HEADER_ALIASES: Record<string, string[]> = {
  date: ["royalty date", "date", "transaction date", "order date"],
  title: ["title", "book title"],
  asin: ["asin", "asin/isbn", "isbn"],
  marketplace: ["marketplace", "store", "channel"],
  format: ["format", "book format", "type"],
  units: ["units sold", "units", "quantity", "net units sold"],
  royalty: ["royalty", "royalties earned", "royalty earned", "net royalty"],
  currency: ["currency", "royalty currency"],
};

function mapHeaders(headerRow: string[]): Map<string, number> {
  const normalized = headerRow.map((h) => h.trim().toLowerCase());
  const mapping = new Map<string, number>();
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const index = normalized.findIndex((h) => aliases.includes(h));
    if (index >= 0) mapping.set(field, index);
  }
  const required = ["date", "title", "asin", "units", "royalty"];
  const missing = required.filter((field) => !mapping.has(field));
  if (missing.length > 0) {
    throw new ValidationError(
      `KDP report CSV is missing required columns: ${missing.join(", ")} (headers found: ${headerRow.join(" | ")})`,
    );
  }
  return mapping;
}

function parseReportDate(raw: string): string {
  const trimmed = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (us) {
    return `${us[3]}-${(us[1] as string).padStart(2, "0")}-${(us[2] as string).padStart(2, "0")}`;
  }
  throw new ValidationError(`Cannot parse report date "${raw}" (expected YYYY-MM-DD or MM/DD/YYYY)`);
}

export function importKdpReportCsv(csvText: string, options?: { now?: Date }): KdpReportImport {
  assertNonEmpty(csvText, "csvText");
  const fileSha256 = sha256Hex(csvText);
  const table = parseCsv(csvText);
  if (table.length < 2) {
    throw new ValidationError("KDP report CSV has a header but no data rows");
  }
  const headerRow = table[0] as string[];
  const mapping = mapHeaders(headerRow);
  const get = (row: string[], field: string): string => {
    const index = mapping.get(field);
    return index === undefined ? "" : (row[index] ?? "").trim();
  };

  const rows: KdpReportRow[] = [];
  const rejectedRows: Array<{ rowIndex: number; reason: string }> = [];
  for (let i = 1; i < table.length; i++) {
    const raw = table[i] as string[];
    try {
      const date = parseReportDate(get(raw, "date"));
      const title = assertNonEmpty(get(raw, "title"), "title");
      const asin = assertNonEmpty(get(raw, "asin"), "asin").toUpperCase();
      const unitsRaw = get(raw, "units").replace(/,/g, "");
      if (!/^-?\d+$/.test(unitsRaw)) {
        throw new ValidationError(`units is not an integer: "${get(raw, "units")}"`);
      }
      const units = Number(unitsRaw);
      const royaltyMinor = parseMoneyToMinor(get(raw, "royalty"), "royalty");
      const currency = assertCurrency(get(raw, "currency") || "USD");
      const marketplace = (get(raw, "marketplace") || "US").toUpperCase();
      const format = (get(raw, "format") || "paperback").toLowerCase();
      const idempotencyKey = `kdp-report:${sha256Hex(
        [fileSha256, date, asin, marketplace, format, String(units), String(royaltyMinor), currency].join("|"),
      )}`;
      rows.push({
        rowIndex: i,
        date,
        month: monthBucket(new Date(`${date}T00:00:00Z`)),
        title,
        asin,
        marketplace,
        format,
        units,
        royaltyMinor,
        currency,
        idempotencyKey,
      });
    } catch (error) {
      rejectedRows.push({
        rowIndex: i,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (rows.length === 0) {
    throw new ValidationError(
      `KDP report CSV contained no importable rows (${rejectedRows.length} rejected)`,
    );
  }
  const totals = new Map<CurrencyCode, { royaltyMinor: number; units: number }>();
  for (const row of rows) {
    const entry = totals.get(row.currency) ?? { royaltyMinor: 0, units: 0 };
    entry.royaltyMinor += row.royaltyMinor;
    entry.units += row.units;
    totals.set(row.currency, entry);
  }
  return {
    fileSha256,
    importedAt: (options?.now ?? new Date()).toISOString(),
    rows,
    totalUnits: rows.reduce((sum, r) => sum + r.units, 0),
    totalsByCurrency: [...totals.entries()].map(([currency, t]) => ({ currency, ...t })),
    rejectedRows,
  };
}

export interface ReconciliationLine {
  asin: string;
  title: string;
  month: string;
  currency: CurrencyCode;
  units: number;
  reportedRoyaltyMinor: number;
  /** units * expected per-unit royalty; null when no expectation supplied. */
  expectedRoyaltyMinor: number | null;
  varianceMinor: number | null;
  status: "matched" | "variance" | "no_expectation" | "unexpected_asin";
}

export interface ReconciliationReport {
  lines: ReconciliationLine[];
  matchedCount: number;
  varianceCount: number;
  /** ASINs in the report that the engine does not know (never auto-created). */
  unknownAsins: string[];
}

/**
 * Reconcile an imported report against expected per-unit royalties
 * (from RoyaltyCalculator quotes) keyed by ASIN. Tolerance is explicit;
 * anything beyond it is flagged, never absorbed.
 */
export function reconcileKdpReport(
  report: KdpReportImport,
  expectations: Array<{
    asin: string;
    expectedRoyaltyPerUnitMinor: number;
    currency: string;
  }>,
  options?: { toleranceMinor?: number },
): ReconciliationReport {
  const tolerance = options?.toleranceMinor ?? 1;
  if (!Number.isInteger(tolerance) || tolerance < 0) {
    throw new ValidationError("toleranceMinor must be a non-negative integer");
  }
  const expectationByAsin = new Map(
    expectations.map((e) => [e.asin.trim().toUpperCase(), e]),
  );
  const grouped = new Map<string, ReconciliationLine>();
  const unknownAsins = new Set<string>();
  for (const row of report.rows) {
    const key = `${row.asin}|${row.month}|${row.currency}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.units += row.units;
      existing.reportedRoyaltyMinor += row.royaltyMinor;
    } else {
      grouped.set(key, {
        asin: row.asin,
        title: row.title,
        month: row.month,
        currency: row.currency,
        units: row.units,
        reportedRoyaltyMinor: row.royaltyMinor,
        expectedRoyaltyMinor: null,
        varianceMinor: null,
        status: "no_expectation",
      });
    }
  }
  const lines = [...grouped.values()].map((line) => {
    const expectation = expectationByAsin.get(line.asin);
    if (!expectation) {
      unknownAsins.add(line.asin);
      return { ...line, status: "unexpected_asin" as const };
    }
    if (assertCurrency(expectation.currency) !== line.currency) {
      return { ...line, status: "no_expectation" as const };
    }
    const expected = line.units * expectation.expectedRoyaltyPerUnitMinor;
    const variance = line.reportedRoyaltyMinor - expected;
    return {
      ...line,
      expectedRoyaltyMinor: expected,
      varianceMinor: variance,
      status: (Math.abs(variance) <= tolerance ? "matched" : "variance") as ReconciliationLine["status"],
    };
  });
  return {
    lines: cloneRecord(lines),
    matchedCount: lines.filter((l) => l.status === "matched").length,
    varianceCount: lines.filter((l) => l.status === "variance").length,
    unknownAsins: [...unknownAsins],
  };
}
