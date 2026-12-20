import { ConflictError, NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { LicenseTier, LicenseTierId } from "./ip-assets.js";
import {
  assertCurrency,
  assertNonEmpty,
  assertNonNegativeMinor,
  assertSha256,
  cloneRecord,
  sha256Hex,
  systemClock,
  uuidIdGenerator,
  type CurrencyCode,
  type EngineClock,
  type IdGenerator,
} from "./types.js";

/**
 * Digital product factory: products, variants, bundles, license tiers,
 * versions, previews, and file integrity (sha256) with format honesty —
 * a file may only be sold as the format it actually is, and claimed
 * contents (page counts etc.) must match verified actuals before a
 * product can be marked publish-ready.
 */

export type DigitalFormat =
  | "pdf"
  | "epub"
  | "png"
  | "jpeg"
  | "svg"
  | "zip"
  | "xlsx"
  | "docx"
  | "pptx"
  | "notion_template"
  | "canva_template"
  | "figma_file"
  | "framer_template"
  | "json"
  | "mp4"
  | "mp3";

const FORMAT_EXTENSIONS: Record<DigitalFormat, string[]> = {
  pdf: [".pdf"],
  epub: [".epub"],
  png: [".png"],
  jpeg: [".jpg", ".jpeg"],
  svg: [".svg"],
  zip: [".zip"],
  xlsx: [".xlsx"],
  docx: [".docx"],
  pptx: [".pptx"],
  notion_template: [".json", ".md", ".zip"],
  canva_template: [".pdf", ".png", ".zip"],
  figma_file: [".fig", ".zip"],
  framer_template: [".json", ".zip"],
  json: [".json"],
  mp4: [".mp4"],
  mp3: [".mp3"],
};

export interface ProductFile {
  id: string;
  filename: string;
  format: DigitalFormat;
  sha256: string;
  byteSize: number;
  role: "deliverable" | "preview" | "license_doc" | "instructions";
  /** Previews must be labeled as previews and watermarked/reduced. */
  isPreview: boolean;
  watermarked: boolean;
}

export interface ProductVariant {
  id: string;
  name: string;
  priceMinor: number;
  currency: CurrencyCode;
  fileIds: string[];
  licenseTierId: LicenseTierId;
}

export interface ProductVersion {
  version: string; // semver-like x.y.z
  changelog: string;
  releasedAt: string;
  fileIds: string[];
}

export type ProductStatus = "draft" | "publish_ready" | "archived";

export interface DigitalProduct {
  id: string;
  workspaceId: string;
  businessId: string;
  name: string;
  description: string;
  status: ProductStatus;
  basePriceMinor: number;
  currency: CurrencyCode;
  licenseTiers: LicenseTier[];
  variants: ProductVariant[];
  files: ProductFile[];
  versions: ProductVersion[];
  /** IP assets composing this product (provenance/rights live there). */
  ipAssetIds: string[];
  /** Marketing claims that must match verified actuals (format honesty). */
  claims: { pageCount?: number; itemCount?: number; formats?: DigitalFormat[] };
  verifiedActuals: { pageCount?: number; itemCount?: number };
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Bundle {
  id: string;
  workspaceId: string;
  businessId: string;
  name: string;
  componentProductIds: string[];
  priceMinor: number;
  currency: CurrencyCode;
  /** Sum of component base prices at creation time. */
  componentsTotalMinor: number;
  discountMinor: number;
  discountBps: number;
  status: ProductStatus;
  isSample: boolean;
  createdAt: string;
}

export interface DigitalProductFactorySnapshot {
  products: DigitalProduct[];
  bundles: Bundle[];
}

const SEMVER_RE = /^\d+\.\d+\.\d+$/;

export function assertFormatHonesty(filename: string, format: DigitalFormat): void {
  const lower = filename.trim().toLowerCase();
  const extensions = FORMAT_EXTENSIONS[format];
  if (!extensions.some((ext) => lower.endsWith(ext))) {
    throw new ValidationError(
      `Format honesty violation: file "${filename}" is declared as ${format} but its extension is not one of ${extensions.join(", ")}`,
    );
  }
}

export class DigitalProductFactory {
  private readonly products = new Map<string, DigitalProduct>();
  private readonly bundles = new Map<string, Bundle>();
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;

  public constructor(options?: { clock?: EngineClock; ids?: IdGenerator }) {
    this.clock = options?.clock ?? systemClock;
    this.ids = options?.ids ?? uuidIdGenerator;
  }

  public createProduct(input: {
    workspaceId: string;
    businessId: string;
    name: string;
    description?: string;
    basePriceMinor: number;
    currency?: string;
    licenseTiers?: LicenseTier[];
    ipAssetIds?: string[];
    claims?: DigitalProduct["claims"];
    verifiedActuals?: DigitalProduct["verifiedActuals"];
    isSample?: boolean;
    now?: Date;
  }): DigitalProduct {
    const nowIso = (input.now ?? this.clock.now()).toISOString();
    const product: DigitalProduct = {
      id: this.ids.next("prod"),
      workspaceId: assertNonEmpty(input.workspaceId, "workspaceId"),
      businessId: assertNonEmpty(input.businessId, "businessId"),
      name: assertNonEmpty(input.name, "name"),
      description: input.description?.trim() ?? "",
      status: "draft",
      basePriceMinor: assertNonNegativeMinor(input.basePriceMinor, "basePriceMinor"),
      currency: assertCurrency(input.currency ?? "USD"),
      licenseTiers: cloneRecord(input.licenseTiers ?? []),
      variants: [],
      files: [],
      versions: [],
      ipAssetIds: [...(input.ipAssetIds ?? [])],
      claims: cloneRecord(input.claims ?? {}),
      verifiedActuals: cloneRecord(input.verifiedActuals ?? {}),
      isSample: input.isSample ?? false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    for (const tier of product.licenseTiers) {
      assertNonNegativeMinor(tier.priceMinor, `licenseTiers.${tier.id}.priceMinor`);
    }
    this.products.set(product.id, product);
    return cloneRecord(product);
  }

  public getProduct(workspaceId: string, productId: string): DigitalProduct {
    const found = this.products.get(productId);
    if (!found || found.workspaceId !== workspaceId) {
      throw new NotFoundError("Digital product not found in workspace");
    }
    return cloneRecord(found);
  }

  public listProducts(workspaceId: string, businessId?: string): DigitalProduct[] {
    return [...this.products.values()]
      .filter((p) => p.workspaceId === workspaceId)
      .filter((p) => businessId === undefined || p.businessId === businessId)
      .map((p) => cloneRecord(p));
  }

  private mutate(workspaceId: string, productId: string, now: Date | undefined, fn: (p: DigitalProduct) => void): DigitalProduct {
    const found = this.products.get(productId);
    if (!found || found.workspaceId !== workspaceId) {
      throw new NotFoundError("Digital product not found in workspace");
    }
    fn(found);
    found.updatedAt = (now ?? this.clock.now()).toISOString();
    return cloneRecord(found);
  }

  /** Add a deliverable/preview file with integrity hash + format honesty. */
  public addFile(input: {
    workspaceId: string;
    productId: string;
    filename: string;
    format: DigitalFormat;
    content?: string | Buffer;
    sha256?: string;
    byteSize?: number;
    role: ProductFile["role"];
    watermarked?: boolean;
    now?: Date;
  }): ProductFile {
    const filename = assertNonEmpty(input.filename, "filename");
    if (filename.includes("..") || filename.includes("/") || filename.includes("\\")) {
      throw new ValidationError("Invalid filename");
    }
    assertFormatHonesty(filename, input.format);
    let sha256: string;
    let byteSize: number;
    if (input.content !== undefined) {
      const buf = typeof input.content === "string" ? Buffer.from(input.content, "utf8") : input.content;
      sha256 = sha256Hex(buf);
      byteSize = buf.byteLength;
      if (input.sha256 !== undefined && assertSha256(input.sha256) !== sha256) {
        throw new ValidationError("Provided sha256 does not match content; refusing to register file");
      }
      if (input.byteSize !== undefined && input.byteSize !== byteSize) {
        throw new ValidationError("Provided byteSize does not match content; refusing to register file");
      }
    } else {
      if (input.sha256 === undefined || input.byteSize === undefined) {
        throw new ValidationError("Without content, both sha256 and byteSize are required for integrity");
      }
      sha256 = assertSha256(input.sha256);
      if (!Number.isInteger(input.byteSize) || input.byteSize <= 0) {
        throw new ValidationError("byteSize must be a positive integer");
      }
      byteSize = input.byteSize;
    }
    const isPreview = input.role === "preview";
    if (isPreview && input.watermarked !== true) {
      throw new ValidationError("Preview files must be watermarked/reduced and labeled as previews");
    }
    const file: ProductFile = {
      id: this.ids.next("file"),
      filename,
      format: input.format,
      sha256,
      byteSize,
      role: input.role,
      isPreview,
      watermarked: input.watermarked ?? false,
    };
    this.mutate(input.workspaceId, input.productId, input.now, (product) => {
      if (product.files.some((f) => f.sha256 === sha256 && f.role === file.role)) {
        throw new ConflictError("Identical file (same sha256 and role) already attached to product");
      }
      product.files.push(file);
    });
    return cloneRecord(file);
  }

  /** Verify a file's content still matches its recorded integrity hash. */
  public verifyFileIntegrity(
    workspaceId: string,
    productId: string,
    fileId: string,
    content: string | Buffer,
  ): boolean {
    const product = this.getProduct(workspaceId, productId);
    const file = product.files.find((f) => f.id === fileId);
    if (!file) throw new NotFoundError("Product file not found");
    return sha256Hex(content) === file.sha256;
  }

  public addVariant(input: {
    workspaceId: string;
    productId: string;
    name: string;
    priceMinor: number;
    fileIds: string[];
    licenseTierId: LicenseTierId;
    now?: Date;
  }): ProductVariant {
    let variant: ProductVariant | null = null;
    this.mutate(input.workspaceId, input.productId, input.now, (product) => {
      const name = assertNonEmpty(input.name, "variant name");
      if (product.variants.some((v) => v.name.toLowerCase() === name.toLowerCase())) {
        throw new ConflictError(`Variant already exists: ${name}`);
      }
      if (input.fileIds.length === 0) {
        throw new ValidationError("Variant must include at least one file");
      }
      for (const fileId of input.fileIds) {
        const file = product.files.find((f) => f.id === fileId);
        if (!file) throw new NotFoundError(`Variant file not found on product: ${fileId}`);
        if (file.isPreview) {
          throw new ValidationError("Preview files cannot be sold as variant deliverables");
        }
      }
      if (product.licenseTiers.length > 0 && !product.licenseTiers.some((t) => t.id === input.licenseTierId)) {
        throw new ValidationError(`License tier ${input.licenseTierId} is not defined on this product`);
      }
      variant = {
        id: this.ids.next("variant"),
        name,
        priceMinor: assertNonNegativeMinor(input.priceMinor, "variant priceMinor"),
        currency: product.currency,
        fileIds: [...input.fileIds],
        licenseTierId: input.licenseTierId,
      };
      product.variants.push(variant);
    });
    if (!variant) throw new ValidationError("Variant was not created");
    return cloneRecord(variant);
  }

  /** Release a new version; changelog required, versions strictly increase. */
  public releaseVersion(input: {
    workspaceId: string;
    productId: string;
    version: string;
    changelog: string;
    fileIds: string[];
    now?: Date;
  }): ProductVersion {
    if (!SEMVER_RE.test(input.version)) {
      throw new ValidationError(`Version must be semver-like x.y.z, got: ${input.version}`);
    }
    const changelog = assertNonEmpty(input.changelog, "changelog");
    let released: ProductVersion | null = null;
    this.mutate(input.workspaceId, input.productId, input.now, (product) => {
      const latest = product.versions.at(-1);
      if (latest && compareSemver(input.version, latest.version) <= 0) {
        throw new ConflictError(`Version ${input.version} does not increase over ${latest.version}`);
      }
      for (const fileId of input.fileIds) {
        if (!product.files.some((f) => f.id === fileId)) {
          throw new NotFoundError(`Version file not found on product: ${fileId}`);
        }
      }
      released = {
        version: input.version,
        changelog,
        releasedAt: (input.now ?? this.clock.now()).toISOString(),
        fileIds: [...input.fileIds],
      };
      product.versions.push(released);
    });
    if (!released) throw new ValidationError("Version was not released");
    return cloneRecord(released);
  }

  /**
   * Publish-ready gate: deliverable files present, claims match verified
   * actuals, claimed formats actually delivered, license tiers defined,
   * and samples can never become publish-ready.
   */
  public markPublishReady(workspaceId: string, productId: string, now?: Date): DigitalProduct {
    return this.mutate(workspaceId, productId, now, (product) => {
      const problems: string[] = [];
      if (product.isSample) problems.push("sample products cannot be publish-ready");
      const deliverables = product.files.filter((f) => f.role === "deliverable");
      if (deliverables.length === 0) problems.push("no deliverable files");
      if (product.licenseTiers.length === 0) problems.push("no license tiers defined");
      if (product.claims.pageCount !== undefined && product.verifiedActuals.pageCount !== product.claims.pageCount) {
        problems.push(
          `claimed pageCount ${product.claims.pageCount} != verified actual ${product.verifiedActuals.pageCount ?? "unverified"}`,
        );
      }
      if (product.claims.itemCount !== undefined && product.verifiedActuals.itemCount !== product.claims.itemCount) {
        problems.push(
          `claimed itemCount ${product.claims.itemCount} != verified actual ${product.verifiedActuals.itemCount ?? "unverified"}`,
        );
      }
      if (product.claims.formats !== undefined) {
        const delivered = new Set(deliverables.map((f) => f.format));
        for (const format of product.claims.formats) {
          if (!delivered.has(format)) problems.push(`claimed format ${format} has no deliverable file`);
        }
      }
      if (problems.length > 0) {
        throw new PolicyBlockedError(
          `Product is not publish-ready: ${problems.join("; ")}`,
          "APPROVAL_REQUIRED",
          403,
          { problems },
        );
      }
      product.status = "publish_ready";
    });
  }

  public createBundle(input: {
    workspaceId: string;
    businessId: string;
    name: string;
    componentProductIds: string[];
    priceMinor: number;
    isSample?: boolean;
    now?: Date;
  }): Bundle {
    const workspaceId = assertNonEmpty(input.workspaceId, "workspaceId");
    if (input.componentProductIds.length < 2) {
      throw new ValidationError("A bundle needs at least two component products");
    }
    if (new Set(input.componentProductIds).size !== input.componentProductIds.length) {
      throw new ValidationError("Bundle components must be unique");
    }
    const components = input.componentProductIds.map((id) => this.getProduct(workspaceId, id));
    const currency = components[0]?.currency as CurrencyCode;
    for (const component of components) {
      if (component.businessId !== input.businessId) {
        throw new ValidationError("Bundle components must belong to the same business (isolation)");
      }
      if (component.currency !== currency) {
        throw new ValidationError("Bundle components must share one currency");
      }
    }
    const componentsTotalMinor = components.reduce((sum, c) => sum + c.basePriceMinor, 0);
    const priceMinor = assertNonNegativeMinor(input.priceMinor, "bundle priceMinor");
    const discountMinor = componentsTotalMinor - priceMinor;
    const bundle: Bundle = {
      id: this.ids.next("bundle"),
      workspaceId,
      businessId: input.businessId,
      name: assertNonEmpty(input.name, "name"),
      componentProductIds: [...input.componentProductIds],
      priceMinor,
      currency,
      componentsTotalMinor,
      discountMinor,
      discountBps:
        componentsTotalMinor > 0 ? Math.round((discountMinor / componentsTotalMinor) * 10_000) : 0,
      status: "draft",
      isSample: input.isSample ?? components.some((c) => c.isSample),
      createdAt: (input.now ?? this.clock.now()).toISOString(),
    };
    this.bundles.set(bundle.id, bundle);
    return cloneRecord(bundle);
  }

  public getBundle(workspaceId: string, bundleId: string): Bundle {
    const found = this.bundles.get(bundleId);
    if (!found || found.workspaceId !== workspaceId) {
      throw new NotFoundError("Bundle not found in workspace");
    }
    return cloneRecord(found);
  }

  public listBundles(workspaceId: string, businessId?: string): Bundle[] {
    return [...this.bundles.values()]
      .filter((b) => b.workspaceId === workspaceId)
      .filter((b) => businessId === undefined || b.businessId === businessId)
      .map((b) => cloneRecord(b));
  }

  public snapshot(): DigitalProductFactorySnapshot {
    return cloneRecord({ products: [...this.products.values()], bundles: [...this.bundles.values()] });
  }

  public static restore(
    snapshot: DigitalProductFactorySnapshot,
    options?: { clock?: EngineClock; ids?: IdGenerator },
  ): DigitalProductFactory {
    const factory = new DigitalProductFactory(options);
    for (const product of snapshot.products) factory.products.set(product.id, cloneRecord(product));
    for (const bundle of snapshot.bundles) factory.bundles.set(bundle.id, cloneRecord(bundle));
    return factory;
  }
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
