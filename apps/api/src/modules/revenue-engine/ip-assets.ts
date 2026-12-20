import { ConflictError, NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { PrivateAssetRecord } from "../assets/asset-service.js";
import {
  assertNonEmpty,
  assertNonNegativeMinor,
  assertSha256,
  cloneRecord,
  normalizeFingerprintText,
  parseIsoDate,
  sha256Hex,
  systemClock,
  uuidIdGenerator,
  type EngineClock,
  type IdGenerator,
} from "./types.js";

/**
 * Shared IP / asset engine.
 *
 * This is a rights-and-reuse layer OVER the canonical PrivateAssetService
 * (modules/assets/asset-service.ts), not a competing asset store: binary
 * content stays in private_assets (referenced by privateAssetId); this
 * layer tracks provenance, commercial rights, license tiers, derivatives,
 * duplicate-listing and exclusivity guards, and reuse profitability.
 */

export type CommercialRightsStatus =
  | "owned_original"
  | "licensed_commercial"
  | "public_domain"
  | "ai_generated_commercial_terms"
  | "unknown"
  | "restricted_no_commercial";

export interface AssetProvenance {
  /** Who/what produced it: "owner", "ai_provider", "contractor", "stock_library", ... */
  provider: string;
  /** Model name when AI-generated (required for ai_generated_commercial_terms). */
  model?: string;
  createdAt: string; // ISO date/timestamp
  commercialRights: CommercialRightsStatus;
  /** Evidence for the rights claim (license doc ref, provider terms ref, ...). */
  rightsEvidenceRef: string;
  /** True when AI generation was used anywhere in the asset. */
  aiGenerated: boolean;
  /** True when AI materially edited a human/original work. */
  aiEdited?: boolean;
}

export type LicenseTierId = "personal" | "commercial" | "extended_commercial" | "exclusive";

export interface LicenseTier {
  id: LicenseTierId;
  priceMinor: number;
  currency: string;
  /** Max end products the licensee may create; null = unlimited. */
  maxEndProducts: number | null;
  resaleOfSourceAllowed: boolean;
  attributionRequired: boolean;
}

export type IpAssetKind =
  | "illustration"
  | "coloring_page"
  | "template"
  | "text"
  | "cover_art"
  | "icon_set"
  | "photo"
  | "audio"
  | "software"
  | "dataset"
  | "other";

export interface IpAsset {
  id: string;
  workspaceId: string;
  businessId: string;
  kind: IpAssetKind;
  title: string;
  /** Reference into canonical private_assets; null for metadata-only records. */
  privateAssetId: string | null;
  sha256: string;
  provenance: AssetProvenance;
  licenseTiers: LicenseTier[];
  parentAssetId: string | null;
  /** Production cost attributed to this asset (minor units), for reuse ROI. */
  productionCostMinor: number;
  currency: string;
  /** Deterministic sample/fixture asset: never sellable as finished work. */
  isSample: boolean;
  createdAt: string;
}

export interface ListingRef {
  assetId: string;
  marketplace: string;
  /** Marketplace listing id once published; null while drafting. */
  externalListingId: string | null;
  listingTitle: string;
  /** "ebook" | "paperback" | "digital_download" | "print" | ... */
  format: string;
  status: "draft" | "live" | "delisted";
  registeredAt: string;
}

export interface ExclusivityEnrollment {
  assetId: string;
  program: "kdp_select";
  /** KDP Select term: 90 days, auto-renewing unless opted out. */
  termStart: string;
  termEnd: string;
  autoRenew: boolean;
}

export interface ReuseProfitability {
  assetId: string;
  productionCostMinor: number;
  attributedRevenueMinor: number;
  netMinor: number;
  reuseCount: number;
  productIds: string[];
  /** Revenue / cost; null when cost is 0 (never divide by zero / invent ROI). */
  returnMultiple: number | null;
}

export interface IpAssetEngineSnapshot {
  assets: IpAsset[];
  listings: ListingRef[];
  exclusivity: ExclusivityEnrollment[];
  productUses: Array<{ assetId: string; productId: string }>;
  attributedRevenue: Array<{ assetId: string; amountMinor: number; idempotencyKey: string }>;
}

/** Port to the canonical asset service; wiring supplies the real instance. */
export interface PrivateAssetPort {
  getAsset(params: {
    workspaceId: string;
    actorUserId: string;
    assetId: string;
  }): Promise<PrivateAssetRecord>;
}

const COMMERCIAL_OK: ReadonlySet<CommercialRightsStatus> = new Set([
  "owned_original",
  "licensed_commercial",
  "public_domain",
  "ai_generated_commercial_terms",
]);

export class IpAssetEngine {
  private readonly assets = new Map<string, IpAsset>();
  private listings: ListingRef[] = [];
  private exclusivity: ExclusivityEnrollment[] = [];
  private productUses: Array<{ assetId: string; productId: string }> = [];
  private attributedRevenue: Array<{ assetId: string; amountMinor: number; idempotencyKey: string }> = [];
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;

  public constructor(options?: { clock?: EngineClock; ids?: IdGenerator }) {
    this.clock = options?.clock ?? systemClock;
    this.ids = options?.ids ?? uuidIdGenerator;
  }

  public registerAsset(input: {
    workspaceId: string;
    businessId: string;
    kind: IpAssetKind;
    title: string;
    privateAssetId?: string;
    /** Provide content (hashed here) or a precomputed sha256; one is required. */
    content?: string | Buffer;
    sha256?: string;
    provenance: AssetProvenance;
    licenseTiers?: LicenseTier[];
    parentAssetId?: string;
    productionCostMinor?: number;
    currency?: string;
    isSample?: boolean;
    now?: Date;
  }): IpAsset {
    const workspaceId = assertNonEmpty(input.workspaceId, "workspaceId");
    const businessId = assertNonEmpty(input.businessId, "businessId");
    const title = assertNonEmpty(input.title, "title");
    let sha256: string;
    if (input.content !== undefined) {
      sha256 = sha256Hex(input.content);
      if (input.sha256 !== undefined && assertSha256(input.sha256) !== sha256) {
        throw new ValidationError("Provided sha256 does not match content hash; refusing to register");
      }
    } else if (input.sha256 !== undefined) {
      sha256 = assertSha256(input.sha256);
    } else {
      throw new ValidationError("Either content or sha256 is required to register an IP asset");
    }
    const provenance = this.validateProvenance(input.provenance);
    if (input.parentAssetId !== undefined) {
      const parent = this.assets.get(input.parentAssetId);
      if (!parent || parent.workspaceId !== workspaceId) {
        throw new NotFoundError("Parent asset not found in workspace");
      }
    }
    const licenseTiers = (input.licenseTiers ?? []).map((tier) => this.validateLicenseTier(tier));
    const tierIds = new Set(licenseTiers.map((t) => t.id));
    if (tierIds.size !== licenseTiers.length) {
      throw new ValidationError("Duplicate license tier ids on asset");
    }
    const asset: IpAsset = {
      id: this.ids.next("ipasset"),
      workspaceId,
      businessId,
      kind: input.kind,
      title,
      privateAssetId: input.privateAssetId?.trim() || null,
      sha256,
      provenance,
      licenseTiers,
      parentAssetId: input.parentAssetId ?? null,
      productionCostMinor: assertNonNegativeMinor(input.productionCostMinor ?? 0, "productionCostMinor"),
      currency: (input.currency ?? "USD").trim().toUpperCase(),
      isSample: input.isSample ?? false,
      createdAt: (input.now ?? this.clock.now()).toISOString(),
    };
    this.assets.set(asset.id, asset);
    return cloneRecord(asset);
  }

  private validateProvenance(provenance: AssetProvenance): AssetProvenance {
    assertNonEmpty(provenance.provider, "provenance.provider");
    assertNonEmpty(provenance.rightsEvidenceRef, "provenance.rightsEvidenceRef");
    parseIsoDate(provenance.createdAt, "provenance.createdAt");
    if (provenance.commercialRights === "ai_generated_commercial_terms") {
      if (!provenance.aiGenerated) {
        throw new ValidationError("ai_generated_commercial_terms requires aiGenerated=true");
      }
      if (!provenance.model?.trim()) {
        throw new ValidationError("AI-generated assets must record the generating model in provenance");
      }
    }
    if (provenance.aiGenerated && !provenance.model?.trim()) {
      throw new ValidationError("AI-generated assets must record the generating model in provenance");
    }
    return cloneRecord(provenance);
  }

  private validateLicenseTier(tier: LicenseTier): LicenseTier {
    assertNonNegativeMinor(tier.priceMinor, `licenseTiers.${tier.id}.priceMinor`);
    if (tier.maxEndProducts !== null && (!Number.isInteger(tier.maxEndProducts) || tier.maxEndProducts <= 0)) {
      throw new ValidationError(`licenseTiers.${tier.id}.maxEndProducts must be a positive integer or null`);
    }
    if (tier.id === "personal" && tier.resaleOfSourceAllowed) {
      throw new ValidationError("Personal license tier cannot allow resale of source files");
    }
    return cloneRecord(tier);
  }

  public getAsset(workspaceId: string, assetId: string): IpAsset {
    const found = this.assets.get(assetId);
    if (!found || found.workspaceId !== workspaceId) {
      throw new NotFoundError("IP asset not found in workspace");
    }
    return cloneRecord(found);
  }

  public listAssets(workspaceId: string, businessId?: string): IpAsset[] {
    return [...this.assets.values()]
      .filter((a) => a.workspaceId === workspaceId)
      .filter((a) => businessId === undefined || a.businessId === businessId)
      .map((a) => cloneRecord(a));
  }

  /** Create a derivative (crop, recolor, bundle member edit, ...) of a parent. */
  public createDerivative(input: {
    workspaceId: string;
    parentAssetId: string;
    title: string;
    content?: string | Buffer;
    sha256?: string;
    transformation: string;
    productionCostMinor?: number;
    now?: Date;
  }): IpAsset {
    const parent = this.getAsset(input.workspaceId, input.parentAssetId);
    assertNonEmpty(input.transformation, "transformation");
    // Cycle guard: walk ancestors; a derivative can never become its own ancestor
    // because parents must already exist, but verify chain integrity anyway.
    const seen = new Set<string>([parent.id]);
    let cursor: IpAsset | undefined = parent;
    while (cursor?.parentAssetId) {
      if (seen.has(cursor.parentAssetId)) {
        throw new ConflictError("Derivative chain contains a cycle; refusing to extend it");
      }
      seen.add(cursor.parentAssetId);
      cursor = this.assets.get(cursor.parentAssetId);
    }
    return this.registerAsset({
      workspaceId: input.workspaceId,
      businessId: parent.businessId,
      kind: parent.kind,
      title: input.title,
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.sha256 !== undefined ? { sha256: input.sha256 } : {}),
      provenance: {
        ...parent.provenance,
        rightsEvidenceRef: `${parent.provenance.rightsEvidenceRef} | derivative: ${input.transformation.trim()} of ${parent.id}`,
      },
      licenseTiers: parent.licenseTiers,
      parentAssetId: parent.id,
      productionCostMinor: input.productionCostMinor ?? 0,
      currency: parent.currency,
      isSample: parent.isSample,
      ...(input.now !== undefined ? { now: input.now } : {}),
    });
  }

  public listDerivatives(workspaceId: string, assetId: string): IpAsset[] {
    this.getAsset(workspaceId, assetId);
    return [...this.assets.values()]
      .filter((a) => a.workspaceId === workspaceId && a.parentAssetId === assetId)
      .map((a) => cloneRecord(a));
  }

  /**
   * Fail-closed commercial-use gate: unknown/restricted rights, or sample
   * fixtures, can never be sold or listed as finished work.
   */
  public assertCommercialUseAllowed(workspaceId: string, assetId: string): IpAsset {
    const asset = this.getAsset(workspaceId, assetId);
    if (asset.isSample) {
      throw new PolicyBlockedError(
        `Asset ${asset.id} is a labeled sample fixture and cannot be sold or published as finished work`,
        "APPROVAL_REQUIRED",
        403,
        { assetId: asset.id },
      );
    }
    if (!COMMERCIAL_OK.has(asset.provenance.commercialRights)) {
      throw new PolicyBlockedError(
        `Asset ${asset.id} commercial rights are '${asset.provenance.commercialRights}'; commercial use is blocked until rights are evidenced`,
        "APPROVAL_REQUIRED",
        403,
        { assetId: asset.id, commercialRights: asset.provenance.commercialRights },
      );
    }
    return asset;
  }

  public enrollKdpSelect(input: {
    workspaceId: string;
    assetId: string;
    termStart: string;
    autoRenew?: boolean;
  }): ExclusivityEnrollment {
    this.assertCommercialUseAllowed(input.workspaceId, input.assetId);
    const start = parseIsoDate(input.termStart, "termStart");
    const end = new Date(start.getTime() + 90 * 24 * 60 * 60 * 1000);
    const enrollment: ExclusivityEnrollment = {
      assetId: input.assetId,
      program: "kdp_select",
      termStart: start.toISOString(),
      termEnd: end.toISOString(),
      autoRenew: input.autoRenew ?? true,
    };
    this.exclusivity.push(enrollment);
    return cloneRecord(enrollment);
  }

  public activeExclusivity(assetId: string, at: Date): ExclusivityEnrollment | null {
    const found = this.exclusivity.find(
      (e) =>
        e.assetId === assetId &&
        new Date(e.termStart).getTime() <= at.getTime() &&
        at.getTime() < new Date(e.termEnd).getTime(),
    );
    return found ? cloneRecord(found) : null;
  }

  /**
   * Register a marketplace listing for an asset, enforcing:
   * - commercial rights gate,
   * - duplicate-listing guard (same content hash + marketplace + format,
   *   or same normalized title + marketplace + format, already live/draft),
   * - KDP Select exclusivity (ebook format cannot be listed elsewhere
   *   during an active Select term).
   */
  public registerListing(input: {
    workspaceId: string;
    assetId: string;
    marketplace: string;
    listingTitle: string;
    format: string;
    externalListingId?: string;
    status?: "draft" | "live";
    now?: Date;
  }): ListingRef {
    const asset = this.assertCommercialUseAllowed(input.workspaceId, input.assetId);
    const marketplace = assertNonEmpty(input.marketplace, "marketplace").toLowerCase();
    const format = assertNonEmpty(input.format, "format").toLowerCase();
    const listingTitle = assertNonEmpty(input.listingTitle, "listingTitle");
    const now = input.now ?? this.clock.now();

    const exclusivity = this.activeExclusivity(asset.id, now);
    if (exclusivity && format === "ebook" && marketplace !== "kdp") {
      throw new ConflictError(
        `Asset ${asset.id} is enrolled in KDP Select until ${exclusivity.termEnd}; the ebook format cannot be listed on ${marketplace} during the exclusivity term`,
      );
    }

    const normalizedTitle = normalizeFingerprintText(listingTitle);
    for (const existing of this.listings) {
      if (existing.status === "delisted") continue;
      if (existing.marketplace !== marketplace || existing.format !== format) continue;
      const existingAsset = this.assets.get(existing.assetId);
      const sameContent = existingAsset?.sha256 === asset.sha256;
      const sameTitle = normalizeFingerprintText(existing.listingTitle) === normalizedTitle;
      if (sameContent || sameTitle) {
        throw new ConflictError(
          `Duplicate listing guard: ${marketplace}/${format} already has a ${existing.status} listing (${existing.listingTitle}) with ${sameContent ? "identical content hash" : "identical normalized title"}`,
        );
      }
    }

    const listing: ListingRef = {
      assetId: asset.id,
      marketplace,
      externalListingId: input.externalListingId?.trim() || null,
      listingTitle,
      format,
      status: input.status ?? "draft",
      registeredAt: now.toISOString(),
    };
    this.listings.push(listing);
    return cloneRecord(listing);
  }

  public listListings(assetId?: string): ListingRef[] {
    return this.listings
      .filter((l) => assetId === undefined || l.assetId === assetId)
      .map((l) => cloneRecord(l));
  }

  /** Record that a product reuses this asset (drives reuse profitability). */
  public recordProductUse(workspaceId: string, assetId: string, productId: string): void {
    this.getAsset(workspaceId, assetId);
    assertNonEmpty(productId, "productId");
    if (!this.productUses.some((u) => u.assetId === assetId && u.productId === productId)) {
      this.productUses.push({ assetId, productId });
    }
  }

  /** Attribute verified revenue to an asset; idempotent by key. */
  public attributeRevenue(input: {
    workspaceId: string;
    assetId: string;
    amountMinor: number;
    idempotencyKey: string;
  }): { recorded: boolean; duplicate: boolean } {
    this.getAsset(input.workspaceId, input.assetId);
    assertNonNegativeMinor(input.amountMinor, "amountMinor");
    const key = assertNonEmpty(input.idempotencyKey, "idempotencyKey");
    if (this.attributedRevenue.some((r) => r.idempotencyKey === key)) {
      return { recorded: false, duplicate: true };
    }
    this.attributedRevenue.push({ assetId: input.assetId, amountMinor: input.amountMinor, idempotencyKey: key });
    return { recorded: true, duplicate: false };
  }

  public reuseProfitability(workspaceId: string, assetId: string): ReuseProfitability {
    const asset = this.getAsset(workspaceId, assetId);
    const productIds = this.productUses.filter((u) => u.assetId === assetId).map((u) => u.productId);
    const attributed = this.attributedRevenue
      .filter((r) => r.assetId === assetId)
      .reduce((sum, r) => sum + r.amountMinor, 0);
    return {
      assetId,
      productionCostMinor: asset.productionCostMinor,
      attributedRevenueMinor: attributed,
      netMinor: attributed - asset.productionCostMinor,
      reuseCount: productIds.length,
      productIds,
      returnMultiple:
        asset.productionCostMinor > 0
          ? Math.round((attributed / asset.productionCostMinor) * 100) / 100
          : null,
    };
  }

  public snapshot(): IpAssetEngineSnapshot {
    return cloneRecord({
      assets: [...this.assets.values()],
      listings: this.listings,
      exclusivity: this.exclusivity,
      productUses: this.productUses,
      attributedRevenue: this.attributedRevenue,
    });
  }

  public static restore(
    snapshot: IpAssetEngineSnapshot,
    options?: { clock?: EngineClock; ids?: IdGenerator },
  ): IpAssetEngine {
    const engine = new IpAssetEngine(options);
    for (const asset of snapshot.assets) engine.assets.set(asset.id, cloneRecord(asset));
    engine.listings = cloneRecord(snapshot.listings);
    engine.exclusivity = cloneRecord(snapshot.exclusivity);
    engine.productUses = cloneRecord(snapshot.productUses);
    engine.attributedRevenue = cloneRecord(snapshot.attributedRevenue);
    return engine;
  }
}
