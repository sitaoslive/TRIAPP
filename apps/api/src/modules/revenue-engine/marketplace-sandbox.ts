import { ValidationError } from "../../errors/app-error.js";
import {
  getMarketplaceDefinition,
  type MarketplaceId,
} from "./marketplaces.js";
import {
  assertCurrency,
  assertMinorInteger,
  assertNonEmpty,
  cloneRecord,
  sequentialIdGenerator,
  systemClock,
  type EngineClock,
  type IdGenerator,
  type Money,
} from "./types.js";

/**
 * Layer 12 — marketplace sandbox adapters (Etsy/Gumroad/Shopify-shaped).
 *
 * Sandbox/fail-closed only. This module reuses marketplaces.ts definitions
 * and honest states; it never invents a connection. There is NO live
 * transport wired here: a live attempt is blocked before the transport is
 * touched, whether or not credential names / owner approval are claimed,
 * because credentials + approval are necessary but not sufficient — a real
 * verified adapter is a separate, owner-gated step. KDP/Payhip/Framer stay
 * guided_manual (`manual_required`) per their definitions. All amounts are
 * integer minor units and every figure is labeled sandbox; the real revenue
 * baseline remains USD 0 (NO-GO for production).
 */

export const MARKETPLACE_SANDBOX_REVENUE_KIND = "sandbox_simulated_never_real" as const;
const REAL_REVENUE_BASELINE_MINOR = 0;

export type SandboxMarketplaceId = "etsy" | "gumroad" | "shopify";
export type GuidedManualMarketplaceId = "kdp" | "payhip" | "framer";

export const SANDBOX_MARKETPLACE_IDS: readonly SandboxMarketplaceId[] = [
  "etsy",
  "gumroad",
  "shopify",
];
export const GUIDED_MANUAL_MARKETPLACE_IDS: readonly GuidedManualMarketplaceId[] = [
  "kdp",
  "payhip",
  "framer",
];

export interface ListingFile {
  name: string;
  sizeBytes: number;
  sha256?: string;
}

export interface ListingDraft {
  marketplaceId: MarketplaceId;
  title: string;
  description?: string;
  tags: string[];
  price: Money;
  files: ListingFile[];
  /** True when any listing asset/content is AI-generated or AI-assisted. */
  aiGenerated: boolean;
  /** Required (non-empty) whenever aiGenerated is true. */
  aiDisclosure?: string;
}

export interface ListingValidation {
  ok: boolean;
  marketplaceId: MarketplaceId;
  issues: string[];
  revenueKind: typeof MARKETPLACE_SANDBOX_REVENUE_KIND;
}

/**
 * Sandbox-shaped preparation rules per channel. These mirror the shape of
 * each marketplace's listing constraints for preparation purposes; they are
 * not a claim about the live APIs' current exact limits, which must be
 * re-verified against provider docs before any live adapter is wired.
 */
const LISTING_SHAPE: Record<
  SandboxMarketplaceId,
  { titleMax: number; tagsMax: number; tagMaxChars: number; filesMax: number }
> = {
  etsy: { titleMax: 140, tagsMax: 13, tagMaxChars: 55, filesMax: 5 },
  gumroad: { titleMax: 200, tagsMax: 10, tagMaxChars: 40, filesMax: 20 },
  shopify: { titleMax: 255, tagsMax: 250, tagMaxChars: 255, filesMax: 20 },
};

const ALLOWED_FILE_EXTENSIONS = new Set([
  "pdf", "zip", "epub", "png", "jpg", "jpeg", "mp3", "mp4", "txt", "md", "csv", "xlsx", "docx",
]);

export function validateListingPrep(draft: ListingDraft): ListingValidation {
  const definition = getMarketplaceDefinition(draft.marketplaceId);
  const issues: string[] = [];

  const title = draft.title?.trim() ?? "";
  if (title.length < 3) issues.push("title must be at least 3 characters");
  const shape = (LISTING_SHAPE as Partial<Record<MarketplaceId, (typeof LISTING_SHAPE)[SandboxMarketplaceId]>>)[
    draft.marketplaceId
  ];
  if (shape && title.length > shape.titleMax) {
    issues.push(`title exceeds ${definition.displayName}-shaped limit of ${shape.titleMax} characters`);
  }

  const tags = (draft.tags ?? []).map((t) => t.trim());
  if (tags.length === 0) issues.push("at least one tag is required");
  if (tags.some((t) => t.length === 0)) issues.push("tags must not be empty");
  const seenTags = new Set<string>();
  for (const tag of tags) {
    const key = tag.toLowerCase();
    if (seenTags.has(key)) issues.push(`duplicate tag: ${tag}`);
    seenTags.add(key);
    if (shape && tag.length > shape.tagMaxChars) {
      issues.push(`tag "${tag}" exceeds ${shape.tagMaxChars} characters`);
    }
  }
  if (shape && tags.length > shape.tagsMax) {
    issues.push(`too many tags: ${tags.length} > ${shape.tagsMax} (${definition.displayName}-shaped limit)`);
  }

  try {
    assertMinorInteger(draft.price.amountMinor, "price.amountMinor");
    if (draft.price.amountMinor <= 0) issues.push("price.amountMinor must be > 0 minor units");
    assertCurrency(draft.price.currency, "price.currency");
  } catch (error) {
    issues.push(error instanceof Error ? error.message : "invalid price");
  }

  const files = draft.files ?? [];
  if (files.length === 0) issues.push("at least one deliverable file is required for a digital listing");
  if (shape && files.length > shape.filesMax) {
    issues.push(`too many files: ${files.length} > ${shape.filesMax} (${definition.displayName}-shaped limit)`);
  }
  for (const file of files) {
    const name = file.name?.trim() ?? "";
    if (!name) {
      issues.push("file name must not be empty");
      continue;
    }
    const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
    if (!ALLOWED_FILE_EXTENSIONS.has(ext)) issues.push(`file "${name}" has unsupported extension ".${ext}"`);
    if (!Number.isInteger(file.sizeBytes) || file.sizeBytes <= 0) {
      issues.push(`file "${name}" sizeBytes must be a positive integer`);
    }
    if (file.sha256 !== undefined && !/^[0-9a-f]{64}$/.test(file.sha256.trim().toLowerCase())) {
      issues.push(`file "${name}" sha256 must be a 64-character hex digest when present`);
    }
  }

  if (draft.aiGenerated) {
    const disclosure = draft.aiDisclosure?.trim() ?? "";
    if (disclosure.length < 10) {
      issues.push("AI-generated content requires an explicit aiDisclosure (min 10 characters); undisclosed AI listing blocked");
    }
  }

  return {
    ok: issues.length === 0,
    marketplaceId: draft.marketplaceId,
    issues,
    revenueKind: MARKETPLACE_SANDBOX_REVENUE_KIND,
  };
}

// ---------------------------------------------------------------------------
// Mock transport + sandbox store
// ---------------------------------------------------------------------------

export interface SandboxPublishRequest {
  marketplaceId: SandboxMarketplaceId;
  title: string;
  tags: string[];
  price: Money;
  fileNames: string[];
  aiDisclosure: string | null;
}

export interface MarketplaceSandboxTransport {
  publish(request: SandboxPublishRequest): Promise<{ externalId: string; status: string }>;
}

/** In-memory mock transport. Counts calls so tests can prove it was untouched. */
export class MockMarketplaceTransport implements MarketplaceSandboxTransport {
  public calls = 0;
  public readonly published: SandboxPublishRequest[] = [];
  private readonly ids: IdGenerator;

  public constructor(options?: { ids?: IdGenerator }) {
    this.ids = options?.ids ?? sequentialIdGenerator();
  }

  public async publish(
    request: SandboxPublishRequest,
  ): Promise<{ externalId: string; status: string }> {
    this.calls += 1;
    this.published.push(cloneRecord(request));
    return {
      externalId: this.ids.next(`sandbox_${request.marketplaceId}_listing`),
      status: "sandbox_published_not_live",
    };
  }
}

// ---------------------------------------------------------------------------
// Orders / refunds / payout reconciliation (minor units)
// ---------------------------------------------------------------------------

export interface SandboxOrderRecord {
  externalId: string;
  gross: Money;
  occurredAt: string;
  revenueKind: typeof MARKETPLACE_SANDBOX_REVENUE_KIND;
}

export interface SandboxRefundRecord {
  externalId: string;
  orderExternalId: string;
  amount: Money;
  occurredAt: string;
  revenueKind: typeof MARKETPLACE_SANDBOX_REVENUE_KIND;
}

export interface ImportResult<T> {
  imported: T[];
  duplicateExternalIds: string[];
  rejected: Array<{ externalId: string; reason: string }>;
  totalMinor: number;
  currency: string | null;
  revenueKind: typeof MARKETPLACE_SANDBOX_REVENUE_KIND;
  realRevenueBaselineMinor: number;
}

export interface PayoutReconciliation {
  status: "matched" | "mismatch_flagged";
  currency: string;
  grossMinor: number;
  feesMinor: number;
  refundsMinor: number;
  expectedPayoutMinor: number;
  actualPayoutMinor: number;
  /** actual - expected; 0 only when matched. */
  mismatchMinor: number;
  revenueKind: typeof MARKETPLACE_SANDBOX_REVENUE_KIND;
  realRevenueBaselineMinor: number;
}

/** gross - fees - refunds = payout, integer minor units, mismatch flagged. */
export function reconcilePayout(input: {
  gross: Money;
  fees: Money;
  refunds: Money;
  payout: Money;
}): PayoutReconciliation {
  const currency = assertCurrency(input.gross.currency, "gross.currency");
  for (const [field, value] of Object.entries(input) as Array<[string, Money]>) {
    assertMinorInteger(value.amountMinor, `${field}.amountMinor`);
    if (assertCurrency(value.currency, `${field}.currency`) !== currency) {
      throw new ValidationError(`payout reconciliation currency mismatch: ${field} is ${value.currency}, expected ${currency}`);
    }
    if (value.amountMinor < 0) {
      throw new ValidationError(`${field}.amountMinor must be >= 0 in payout reconciliation`);
    }
  }
  const expectedPayoutMinor =
    input.gross.amountMinor - input.fees.amountMinor - input.refunds.amountMinor;
  const mismatchMinor = input.payout.amountMinor - expectedPayoutMinor;
  return {
    status: mismatchMinor === 0 ? "matched" : "mismatch_flagged",
    currency,
    grossMinor: input.gross.amountMinor,
    feesMinor: input.fees.amountMinor,
    refundsMinor: input.refunds.amountMinor,
    expectedPayoutMinor,
    actualPayoutMinor: input.payout.amountMinor,
    mismatchMinor,
    revenueKind: MARKETPLACE_SANDBOX_REVENUE_KIND,
    realRevenueBaselineMinor: REAL_REVENUE_BASELINE_MINOR,
  };
}

// ---------------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------------

export type PublishResult =
  | {
      state: "published_sandbox";
      marketplaceId: SandboxMarketplaceId;
      externalId: string;
      status: string;
      transportTouched: true;
      revenueKind: typeof MARKETPLACE_SANDBOX_REVENUE_KIND;
      realRevenueBaselineMinor: number;
    }
  | {
      state: "manual_required";
      marketplaceId: MarketplaceId;
      guidance: string;
      transportTouched: false;
      revenueKind: typeof MARKETPLACE_SANDBOX_REVENUE_KIND;
      realRevenueBaselineMinor: number;
    }
  | {
      state: "blocked_live" | "blocked_unsupported" | "invalid";
      marketplaceId: MarketplaceId;
      reason: string;
      issues: string[];
      transportTouched: false;
      revenueKind: typeof MARKETPLACE_SANDBOX_REVENUE_KIND;
      realRevenueBaselineMinor: number;
    };

export interface MarketplaceSandboxOptions {
  marketplaceId: MarketplaceId;
  mode?: "sandbox" | "live";
  transport?: MarketplaceSandboxTransport;
  /** Credential key NAMES claimed present (never values). */
  presentCredentialKeys?: string[];
  ownerApprovedLive?: boolean;
  clock?: EngineClock;
}

export class MarketplaceSandboxAdapter {
  public readonly marketplaceId: MarketplaceId;
  private readonly mode: "sandbox" | "live";
  private readonly transport: MarketplaceSandboxTransport;
  private readonly presentCredentialKeys: string[];
  private readonly ownerApprovedLive: boolean;
  private readonly clock: EngineClock;
  private readonly orders = new Map<string, SandboxOrderRecord>();
  private readonly refunds = new Map<string, SandboxRefundRecord>();

  public constructor(options: MarketplaceSandboxOptions) {
    getMarketplaceDefinition(options.marketplaceId); // validates id
    this.marketplaceId = options.marketplaceId;
    this.mode = options.mode ?? "sandbox";
    this.transport = options.transport ?? new MockMarketplaceTransport();
    this.presentCredentialKeys = [...(options.presentCredentialKeys ?? [])];
    this.ownerApprovedLive = options.ownerApprovedLive ?? false;
    this.clock = options.clock ?? systemClock;
  }

  /** Honest channel state, derived from the registry definition — never promoted. */
  public channelState(): "sandbox_only" | "manual_required" | "blocked_live" | "unsupported_in_sandbox" {
    const definition = getMarketplaceDefinition(this.marketplaceId);
    if (definition.manualOnly) return "manual_required";
    if (!(SANDBOX_MARKETPLACE_IDS as readonly string[]).includes(this.marketplaceId)) {
      return "unsupported_in_sandbox";
    }
    if (this.mode === "live") return "blocked_live";
    return "sandbox_only";
  }

  public async publish(draft: ListingDraft): Promise<PublishResult> {
    if (draft.marketplaceId !== this.marketplaceId) {
      throw new ValidationError(
        `draft marketplace ${draft.marketplaceId} does not match adapter ${this.marketplaceId}`,
      );
    }
    const definition = getMarketplaceDefinition(this.marketplaceId);
    const base = {
      marketplaceId: this.marketplaceId,
      transportTouched: false as const,
      revenueKind: MARKETPLACE_SANDBOX_REVENUE_KIND,
      realRevenueBaselineMinor: REAL_REVENUE_BASELINE_MINOR,
    };

    // Guided-manual channels first: never an API publish, even in sandbox.
    if (definition.manualOnly) {
      return { ...base, state: "manual_required", guidance: definition.setupInstructions };
    }
    if (!(SANDBOX_MARKETPLACE_IDS as readonly string[]).includes(this.marketplaceId)) {
      return {
        ...base,
        state: "blocked_unsupported",
        reason: `${definition.displayName} has no sandbox adapter in Layer 12; no publish attempted`,
        issues: [],
      };
    }
    if (this.mode === "live") {
      const missing = definition.requiredCredentialKeys.filter(
        (k) => !this.presentCredentialKeys.includes(k),
      );
      const gates: string[] = [];
      if (missing.length > 0) gates.push(`missing credentials: ${missing.join(", ")}`);
      if (!this.ownerApprovedLive) gates.push("owner approval for live publishing not granted");
      gates.push("no live transport is wired in the sandbox module (credentials + approval are necessary, not sufficient)");
      return {
        ...base,
        state: "blocked_live",
        reason: `live publish blocked fail-closed: ${gates.join("; ")}`,
        issues: gates,
      };
    }

    const validation = validateListingPrep(draft);
    if (!validation.ok) {
      return {
        ...base,
        state: "invalid",
        reason: "listing preparation validation failed; nothing published",
        issues: validation.issues,
      };
    }

    const result = await this.transport.publish({
      marketplaceId: this.marketplaceId as SandboxMarketplaceId,
      title: draft.title.trim(),
      tags: draft.tags.map((t) => t.trim()),
      price: { amountMinor: draft.price.amountMinor, currency: assertCurrency(draft.price.currency) },
      fileNames: draft.files.map((f) => f.name.trim()),
      aiDisclosure: draft.aiGenerated ? draft.aiDisclosure!.trim() : null,
    });
    return {
      state: "published_sandbox",
      marketplaceId: this.marketplaceId as SandboxMarketplaceId,
      externalId: result.externalId,
      status: result.status,
      transportTouched: true,
      revenueKind: MARKETPLACE_SANDBOX_REVENUE_KIND,
      realRevenueBaselineMinor: REAL_REVENUE_BASELINE_MINOR,
    };
  }

  /** Import sandbox orders; duplicates and invalid rows never double-count. */
  public importOrders(
    rows: Array<{ externalId: string; gross: Money; occurredAt?: string }>,
  ): ImportResult<SandboxOrderRecord> {
    return this.importRows(rows, this.orders, (row) => ({
      externalId: assertNonEmpty(row.externalId, "externalId"),
      gross: this.checkedMoney(row.gross, "gross"),
      occurredAt: row.occurredAt ?? this.clock.now().toISOString(),
      revenueKind: MARKETPLACE_SANDBOX_REVENUE_KIND,
    }), (r) => r.gross);
  }

  /** Import sandbox refunds; duplicates and invalid rows never double-count. */
  public importRefunds(
    rows: Array<{ externalId: string; orderExternalId: string; amount: Money; occurredAt?: string }>,
  ): ImportResult<SandboxRefundRecord> {
    return this.importRows(rows, this.refunds, (row) => ({
      externalId: assertNonEmpty(row.externalId, "externalId"),
      orderExternalId: assertNonEmpty(row.orderExternalId, "orderExternalId"),
      amount: this.checkedMoney(row.amount, "amount"),
      occurredAt: row.occurredAt ?? this.clock.now().toISOString(),
      revenueKind: MARKETPLACE_SANDBOX_REVENUE_KIND,
    }), (r) => r.amount);
  }

  /** Reconcile imported gross/refunds against stated fees + payout. */
  public reconcileImportedPayout(input: { fees: Money; payout: Money }): PayoutReconciliation {
    const currency = assertCurrency(input.payout.currency, "payout.currency");
    const sum = (records: Array<{ money: Money }>): number =>
      records.reduce((total, r) => {
        if (r.money.currency !== currency) {
          throw new ValidationError(
            `imported record currency ${r.money.currency} != payout currency ${currency}`,
          );
        }
        return total + r.money.amountMinor;
      }, 0);
    return reconcilePayout({
      gross: { amountMinor: sum([...this.orders.values()].map((o) => ({ money: o.gross }))), currency },
      fees: input.fees,
      refunds: { amountMinor: sum([...this.refunds.values()].map((r) => ({ money: r.amount }))), currency },
      payout: input.payout,
    });
  }

  public importedTotals(): { ordersMinor: number; refundsMinor: number; orderCount: number; refundCount: number } {
    return {
      ordersMinor: [...this.orders.values()].reduce((t, o) => t + o.gross.amountMinor, 0),
      refundsMinor: [...this.refunds.values()].reduce((t, r) => t + r.amount.amountMinor, 0),
      orderCount: this.orders.size,
      refundCount: this.refunds.size,
    };
  }

  private checkedMoney(value: Money, field: string): Money {
    assertMinorInteger(value.amountMinor, `${field}.amountMinor`);
    if (value.amountMinor <= 0) {
      throw new ValidationError(`${field}.amountMinor must be > 0 minor units`);
    }
    return { amountMinor: value.amountMinor, currency: assertCurrency(value.currency, `${field}.currency`) };
  }

  private importRows<Row extends { externalId: string }, Record_ extends { externalId: string }>(
    rows: Row[],
    store: Map<string, Record_>,
    build: (row: Row) => Record_,
    moneyOf: (record: Record_) => Money,
  ): ImportResult<Record_> {
    const imported: Record_[] = [];
    const duplicateExternalIds: string[] = [];
    const rejected: Array<{ externalId: string; reason: string }> = [];
    let currency: string | null = null;
    for (const row of rows) {
      const externalId = typeof row.externalId === "string" ? row.externalId.trim() : "";
      try {
        const record = build(row);
        if (store.has(record.externalId)) {
          duplicateExternalIds.push(record.externalId);
          continue;
        }
        const money = moneyOf(record);
        if (currency !== null && money.currency !== currency) {
          rejected.push({
            externalId: record.externalId,
            reason: `currency ${money.currency} != batch currency ${currency}; mixed-currency import refused`,
          });
          continue;
        }
        currency = money.currency;
        store.set(record.externalId, record);
        imported.push(cloneRecord(record));
      } catch (error) {
        rejected.push({
          externalId: externalId || "(missing)",
          reason: error instanceof Error ? error.message : "invalid row",
        });
      }
    }
    return {
      imported,
      duplicateExternalIds,
      rejected,
      totalMinor: imported.reduce((t, r) => t + moneyOf(r).amountMinor, 0),
      currency,
      revenueKind: MARKETPLACE_SANDBOX_REVENUE_KIND,
      realRevenueBaselineMinor: REAL_REVENUE_BASELINE_MINOR,
    };
  }
}
