import { ValidationError } from "../../errors/app-error.js";
import type { VerifiedProfitLossSummary } from "../commerce/commerce-ledger.js";
import type { BrandId } from "./business-registry.js";
import type { KdpReportImport } from "./kdp-reports.js";
import {
  assertCurrency,
  assertMonthBucket,
  assertNonEmpty,
  cloneRecord,
  monthBucket,
  parseIsoDate,
  systemClock,
  uuidIdGenerator,
  type CurrencyCode,
  type EngineClock,
  type IdGenerator,
} from "./types.js";

/**
 * Portfolio finance reporting over the EXISTING commerce ledger concepts.
 *
 * This is a reporting/attribution layer, not a second ledger: settled
 * money truth stays in CommerceAndFinancialLedger / payment processor.
 * Entries here carry business/brand/product/marketplace attribution for
 * portfolio reporting, are integer minor units, keep forecast strictly
 * separated from actual, keep royalty distinct from payout, and are
 * idempotent by key so re-imports never double-count.
 */

export type FinanceEntryKind =
  | "gross_sale"
  | "royalty_earned"
  | "payout_received"
  | "refund"
  | "chargeback"
  | "marketplace_fee"
  | "payment_fee"
  | "provider_cost"
  | "operating_expense";

export type FinanceBasis = "actual" | "forecast";

export interface FinanceEntry {
  id: string;
  workspaceId: string;
  businessId: string;
  brandId: BrandId;
  productId: string | null;
  marketplace: string;
  kind: FinanceEntryKind;
  basis: FinanceBasis;
  /** Signed minor units: inflows positive, outflows negative. */
  amountMinor: number;
  currency: CurrencyCode;
  occurredAt: string;
  month: string; // YYYY-MM
  idempotencyKey: string;
  sourceRef: string;
}

export interface FinanceGroupTotals {
  groupKey: string;
  currency: CurrencyCode;
  grossSalesMinor: number;
  royaltiesEarnedMinor: number;
  payoutsReceivedMinor: number;
  refundsMinor: number;
  chargebacksMinor: number;
  feesMinor: number;
  costsMinor: number;
  /** royalties + gross - refunds - chargebacks - fees - costs (actual basis). */
  netMinor: number;
  entryCount: number;
}

export interface PortfolioReport {
  basis: FinanceBasis;
  fromMonth: string;
  toMonth: string;
  totals: FinanceGroupTotals[];
  byBusiness: FinanceGroupTotals[];
  byBrand: FinanceGroupTotals[];
  byProduct: FinanceGroupTotals[];
  byMarketplace: FinanceGroupTotals[];
  byMonth: FinanceGroupTotals[];
}

export interface ForecastVsActualLine {
  groupKey: string;
  currency: CurrencyCode;
  forecastNetMinor: number;
  actualNetMinor: number;
  varianceMinor: number;
}

/** Port to the canonical ledger; wiring supplies CommerceAndFinancialLedger. */
export interface CommerceLedgerPort {
  computeVerifiedProfitLoss(workspaceId: string): Promise<VerifiedProfitLossSummary>;
}

export interface PortfolioFinanceSnapshot {
  entries: FinanceEntry[];
}

const INFLOW_KINDS: ReadonlySet<FinanceEntryKind> = new Set([
  "gross_sale",
  "royalty_earned",
  "payout_received",
]);

export class PortfolioFinance {
  private entries: FinanceEntry[] = [];
  private readonly byIdempotencyKey = new Map<string, FinanceEntry>();
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;

  public constructor(options?: { clock?: EngineClock; ids?: IdGenerator }) {
    this.clock = options?.clock ?? systemClock;
    this.ids = options?.ids ?? uuidIdGenerator;
  }

  /**
   * Record an entry. Sign convention is enforced: inflows must be >= 0,
   * outflows <= 0 (pass negative or positive magnitude; stored negative).
   * Duplicate idempotency keys return the original entry, never double-count.
   */
  public recordEntry(input: {
    workspaceId: string;
    businessId: string;
    brandId: BrandId;
    productId?: string;
    marketplace: string;
    kind: FinanceEntryKind;
    basis: FinanceBasis;
    amountMinor: number;
    currency: string;
    occurredAt: string;
    idempotencyKey: string;
    sourceRef: string;
  }): { entry: FinanceEntry; duplicate: boolean } {
    const idempotencyKey = assertNonEmpty(input.idempotencyKey, "idempotencyKey");
    const existing = this.byIdempotencyKey.get(idempotencyKey);
    if (existing) {
      return { entry: cloneRecord(existing), duplicate: true };
    }
    if (!Number.isInteger(input.amountMinor)) {
      throw new ValidationError("amountMinor must be integer minor units");
    }
    const magnitude = Math.abs(input.amountMinor);
    const signed = INFLOW_KINDS.has(input.kind) ? magnitude : -magnitude;
    const occurred = parseIsoDate(input.occurredAt, "occurredAt");
    const entry: FinanceEntry = {
      id: this.ids.next("fin"),
      workspaceId: assertNonEmpty(input.workspaceId, "workspaceId"),
      businessId: assertNonEmpty(input.businessId, "businessId"),
      brandId: input.brandId,
      productId: input.productId?.trim() || null,
      marketplace: assertNonEmpty(input.marketplace, "marketplace").toLowerCase(),
      kind: input.kind,
      basis: input.basis,
      amountMinor: signed,
      currency: assertCurrency(input.currency),
      occurredAt: occurred.toISOString(),
      month: monthBucket(occurred),
      idempotencyKey,
      sourceRef: assertNonEmpty(input.sourceRef, "sourceRef"),
    };
    this.entries.push(entry);
    this.byIdempotencyKey.set(idempotencyKey, entry);
    return { entry: cloneRecord(entry), duplicate: false };
  }

  /**
   * Ingest a KDP royalty report as royalty_earned ACTUAL entries.
   * Royalties are not payouts and not gross sales; each row keeps its
   * report idempotency key so re-importing the same file is a no-op.
   */
  public ingestKdpReport(input: {
    workspaceId: string;
    businessId: string;
    brandId: BrandId;
    report: KdpReportImport;
    productIdByAsin?: Record<string, string>;
  }): { recorded: number; duplicates: number } {
    let recorded = 0;
    let duplicates = 0;
    for (const row of input.report.rows) {
      const result = this.recordEntry({
        workspaceId: input.workspaceId,
        businessId: input.businessId,
        brandId: input.brandId,
        ...(input.productIdByAsin?.[row.asin] !== undefined
          ? { productId: input.productIdByAsin[row.asin] }
          : {}),
        marketplace: "kdp",
        kind: "royalty_earned",
        basis: "actual",
        amountMinor: row.royaltyMinor,
        currency: row.currency,
        occurredAt: `${row.date}T00:00:00Z`,
        idempotencyKey: row.idempotencyKey,
        sourceRef: `kdp-report:${input.report.fileSha256}:${row.asin}`,
      });
      if (result.duplicate) duplicates++;
      else recorded++;
    }
    return { recorded, duplicates };
  }

  /**
   * Adapter from the canonical ledger's verified P&L summary into
   * attributed reporting entries (deterministic idempotency keys).
   * The ledger remains the money truth; this only attributes its totals.
   */
  public ingestVerifiedProfitLoss(input: {
    workspaceId: string;
    businessId: string;
    brandId: BrandId;
    summary: VerifiedProfitLossSummary;
    month: string;
    currency?: string;
  }): { recorded: number; duplicates: number } {
    const month = assertMonthBucket(input.month);
    const currency = assertCurrency(input.currency ?? "USD");
    const occurredAt = `${month}-01T00:00:00Z`;
    const parts: Array<{ kind: FinanceEntryKind; amountMinor: number }> = [
      { kind: "gross_sale", amountMinor: input.summary.collectedRevenueCents },
      { kind: "refund", amountMinor: input.summary.refundsCents },
      { kind: "chargeback", amountMinor: input.summary.chargebacksCents },
      { kind: "payment_fee", amountMinor: input.summary.paymentFeesCents },
      { kind: "provider_cost", amountMinor: input.summary.providerCostsCents },
      { kind: "operating_expense", amountMinor: input.summary.operatingExpensesCents },
    ];
    let recorded = 0;
    let duplicates = 0;
    for (const part of parts) {
      if (part.amountMinor === 0) continue;
      const result = this.recordEntry({
        workspaceId: input.workspaceId,
        businessId: input.businessId,
        brandId: input.brandId,
        marketplace: "own_store",
        kind: part.kind,
        basis: "actual",
        amountMinor: part.amountMinor,
        currency,
        occurredAt,
        idempotencyKey: `ledger-pl:${input.workspaceId}:${month}:${part.kind}`,
        sourceRef: "commerce-ledger:computeVerifiedProfitLoss",
      });
      if (result.duplicate) duplicates++;
      else recorded++;
    }
    return { recorded, duplicates };
  }

  public listEntries(workspaceId: string, basis?: FinanceBasis): FinanceEntry[] {
    return this.entries
      .filter((e) => e.workspaceId === workspaceId)
      .filter((e) => basis === undefined || e.basis === basis)
      .map((e) => cloneRecord(e));
  }

  private aggregate(entries: FinanceEntry[], groupKey: string, currency: CurrencyCode): FinanceGroupTotals {
    const totals: FinanceGroupTotals = {
      groupKey,
      currency,
      grossSalesMinor: 0,
      royaltiesEarnedMinor: 0,
      payoutsReceivedMinor: 0,
      refundsMinor: 0,
      chargebacksMinor: 0,
      feesMinor: 0,
      costsMinor: 0,
      netMinor: 0,
      entryCount: entries.length,
    };
    for (const entry of entries) {
      switch (entry.kind) {
        case "gross_sale":
          totals.grossSalesMinor += entry.amountMinor;
          break;
        case "royalty_earned":
          totals.royaltiesEarnedMinor += entry.amountMinor;
          break;
        case "payout_received":
          // Payouts settle previously-earned royalties/sales; counting them
          // in net would double-count, so they are reported separately.
          totals.payoutsReceivedMinor += entry.amountMinor;
          break;
        case "refund":
          totals.refundsMinor += entry.amountMinor;
          break;
        case "chargeback":
          totals.chargebacksMinor += entry.amountMinor;
          break;
        case "marketplace_fee":
        case "payment_fee":
          totals.feesMinor += entry.amountMinor;
          break;
        case "provider_cost":
        case "operating_expense":
          totals.costsMinor += entry.amountMinor;
          break;
      }
    }
    totals.netMinor =
      totals.grossSalesMinor +
      totals.royaltiesEarnedMinor +
      totals.refundsMinor +
      totals.chargebacksMinor +
      totals.feesMinor +
      totals.costsMinor;
    return totals;
  }

  private groupBy(
    entries: FinanceEntry[],
    keyOf: (entry: FinanceEntry) => string,
  ): FinanceGroupTotals[] {
    const groups = new Map<string, FinanceEntry[]>();
    for (const entry of entries) {
      const key = `${keyOf(entry)}|${entry.currency}`;
      const list = groups.get(key) ?? [];
      list.push(entry);
      groups.set(key, list);
    }
    return [...groups.entries()]
      .map(([key, list]) => {
        const [groupKey, currency] = key.split("|") as [string, CurrencyCode];
        return this.aggregate(list, groupKey, currency);
      })
      .sort((a, b) => a.groupKey.localeCompare(b.groupKey) || a.currency.localeCompare(b.currency));
  }

  /** Portfolio report for one basis only — forecast never mixes with actual. */
  public report(input: {
    workspaceId: string;
    basis: FinanceBasis;
    fromMonth: string;
    toMonth: string;
    businessId?: string;
  }): PortfolioReport {
    const fromMonth = assertMonthBucket(input.fromMonth, "fromMonth");
    const toMonth = assertMonthBucket(input.toMonth, "toMonth");
    if (fromMonth > toMonth) {
      throw new ValidationError("fromMonth must be <= toMonth");
    }
    const entries = this.entries.filter(
      (e) =>
        e.workspaceId === input.workspaceId &&
        e.basis === input.basis &&
        e.month >= fromMonth &&
        e.month <= toMonth &&
        (input.businessId === undefined || e.businessId === input.businessId),
    );
    return {
      basis: input.basis,
      fromMonth,
      toMonth,
      totals: this.groupBy(entries, () => "all"),
      byBusiness: this.groupBy(entries, (e) => e.businessId),
      byBrand: this.groupBy(entries, (e) => e.brandId),
      byProduct: this.groupBy(entries, (e) => e.productId ?? "(unattributed)"),
      byMarketplace: this.groupBy(entries, (e) => e.marketplace),
      byMonth: this.groupBy(entries, (e) => e.month),
    };
  }

  public forecastVsActual(input: {
    workspaceId: string;
    fromMonth: string;
    toMonth: string;
    groupBy: "business" | "brand" | "marketplace" | "month";
  }): ForecastVsActualLine[] {
    const keyOf = (entry: FinanceEntry): string => {
      switch (input.groupBy) {
        case "business":
          return entry.businessId;
        case "brand":
          return entry.brandId;
        case "marketplace":
          return entry.marketplace;
        case "month":
          return entry.month;
      }
    };
    const forecast = this.report({ ...input, basis: "forecast" });
    const actual = this.report({ ...input, basis: "actual" });
    const pick = (report: PortfolioReport): FinanceGroupTotals[] => {
      switch (input.groupBy) {
        case "business":
          return report.byBusiness;
        case "brand":
          return report.byBrand;
        case "marketplace":
          return report.byMarketplace;
        case "month":
          return report.byMonth;
      }
    };
    void keyOf;
    const lines = new Map<string, ForecastVsActualLine>();
    for (const total of pick(forecast)) {
      lines.set(`${total.groupKey}|${total.currency}`, {
        groupKey: total.groupKey,
        currency: total.currency,
        forecastNetMinor: total.netMinor,
        actualNetMinor: 0,
        varianceMinor: -total.netMinor,
      });
    }
    for (const total of pick(actual)) {
      const key = `${total.groupKey}|${total.currency}`;
      const line = lines.get(key) ?? {
        groupKey: total.groupKey,
        currency: total.currency,
        forecastNetMinor: 0,
        actualNetMinor: 0,
        varianceMinor: 0,
      };
      line.actualNetMinor = total.netMinor;
      line.varianceMinor = line.actualNetMinor - line.forecastNetMinor;
      lines.set(key, line);
    }
    return [...lines.values()].sort((a, b) => a.groupKey.localeCompare(b.groupKey));
  }

  /**
   * Break-even units for a product: fixed costs / per-unit contribution.
   * Returns null when contribution is non-positive (never breaks even).
   */
  public static breakEvenUnits(input: {
    fixedCostsMinor: number;
    priceMinor: number;
    unitCostMinor: number;
  }): { units: number; contributionPerUnitMinor: number } | null {
    for (const [field, value] of Object.entries(input)) {
      if (!Number.isInteger(value) || value < 0) {
        throw new ValidationError(`${field} must be a non-negative integer of minor units`);
      }
    }
    const contribution = input.priceMinor - input.unitCostMinor;
    if (contribution <= 0) return null;
    if (input.fixedCostsMinor === 0) return { units: 0, contributionPerUnitMinor: contribution };
    return {
      units: Math.ceil(input.fixedCostsMinor / contribution),
      contributionPerUnitMinor: contribution,
    };
  }

  /** Royalties earned but not yet paid out (earned - payouts), per currency. */
  public outstandingRoyalties(workspaceId: string): Array<{ currency: CurrencyCode; outstandingMinor: number }> {
    const byCurrency = new Map<CurrencyCode, number>();
    for (const entry of this.entries) {
      if (entry.workspaceId !== workspaceId || entry.basis !== "actual") continue;
      if (entry.kind === "royalty_earned") {
        byCurrency.set(entry.currency, (byCurrency.get(entry.currency) ?? 0) + entry.amountMinor);
      } else if (entry.kind === "payout_received") {
        byCurrency.set(entry.currency, (byCurrency.get(entry.currency) ?? 0) - entry.amountMinor);
      }
    }
    return [...byCurrency.entries()].map(([currency, outstandingMinor]) => ({ currency, outstandingMinor }));
  }

  public snapshot(): PortfolioFinanceSnapshot {
    return cloneRecord({ entries: this.entries });
  }

  public static restore(
    snapshot: PortfolioFinanceSnapshot,
    options?: { clock?: EngineClock; ids?: IdGenerator },
  ): PortfolioFinance {
    const finance = new PortfolioFinance(options);
    for (const entry of snapshot.entries) {
      const copy = cloneRecord(entry);
      finance.entries.push(copy);
      finance.byIdempotencyKey.set(copy.idempotencyKey, copy);
    }
    return finance;
  }
}
