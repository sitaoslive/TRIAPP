import { ConflictError, NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import {
  applyRateBps,
  assertCurrency,
  assertFiniteNumber,
  assertNonEmpty,
  assertNonNegativeMinor,
  cloneRecord,
  normalizeFingerprintText,
  sha256Hex,
  systemClock,
  uuidIdGenerator,
  type CurrencyCode,
  type EngineClock,
  type IdGenerator,
} from "./types.js";
import {
  KDP_PREFLIGHT_RULES_VERSION,
  verifyKdpEpub,
  verifyKdpPdf,
  type KdpFileVerification,
} from "./kdp-pdf.js";

export {
  KDP_PREFLIGHT_RULES_VERSION,
  verifyKdpEpub,
  verifyKdpPdf,
  type KdpFileVerification,
} from "./kdp-pdf.js";

/**
 * KDP engine: book project pipeline, print preflight math, versioned
 * royalty calculator, AI disclosure, rights/compliance gate, and the
 * guided (manual) publishing package.
 *
 * Amazon KDP has no public publishing API for third parties, so publishing
 * is always `manual_required`: this engine prepares a complete, checked
 * package and records the owner's manual confirmation. It never claims a
 * book was published without that confirmation evidence.
 */

// ---------------------------------------------------------------------------
// Categories & specs
// ---------------------------------------------------------------------------

export type BookCategory =
  | "adult_coloring"
  | "bold_easy_coloring"
  | "educational_coloring"
  | "childrens_activity"
  | "puzzle"
  | "planner_journal"
  | "workbook"
  | "nonfiction_guide"
  | "fiction"
  | "other";

export type InkType = "black_white" | "standard_color" | "premium_color";
export type PaperType = "white" | "cream" | "color";

export interface BookSpecs {
  trimWidthIn: number;
  trimHeightIn: number;
  ink: InkType;
  paper: PaperType;
  /** Illustrations/pages of artwork planned (coloring books). */
  illustrationCount: number;
  /** Single-sided printing (blank back) to prevent marker bleed-through. */
  singleSided: boolean;
  bleed: boolean;
  pageCount: number;
}

/** Default coloring-book spec: 8.5x11, B/W, 30-50 illustrations, single-sided. */
export const DEFAULT_COLORING_SPECS: Omit<BookSpecs, "pageCount"> = {
  trimWidthIn: 8.5,
  trimHeightIn: 11,
  ink: "black_white",
  paper: "white",
  illustrationCount: 40,
  singleSided: true,
  bleed: true,
};

export function resolveBookSpecs(overrides?: Partial<BookSpecs>): BookSpecs {
  const specs: BookSpecs = {
    ...DEFAULT_COLORING_SPECS,
    pageCount: 0,
    ...overrides,
  };
  if (specs.pageCount === 0) {
    // Single-sided: each illustration gets a blank back page; plus front
    // matter allowance (title/copyright/how-to) of 4 pages, even total.
    const body = specs.singleSided ? specs.illustrationCount * 2 : specs.illustrationCount;
    specs.pageCount = body + 4;
    if (specs.pageCount % 2 !== 0) specs.pageCount += 1;
  }
  validateBookSpecs(specs);
  return specs;
}

export function validateBookSpecs(specs: BookSpecs): void {
  assertFiniteNumber(specs.trimWidthIn, "trimWidthIn");
  assertFiniteNumber(specs.trimHeightIn, "trimHeightIn");
  if (specs.trimWidthIn < 4 || specs.trimWidthIn > 8.5) {
    throw new ValidationError(`trimWidthIn ${specs.trimWidthIn} outside KDP paperback range [4, 8.5]`);
  }
  if (specs.trimHeightIn < 6 || specs.trimHeightIn > 11.69) {
    throw new ValidationError(`trimHeightIn ${specs.trimHeightIn} outside KDP paperback range [6, 11.69]`);
  }
  if (!Number.isInteger(specs.illustrationCount) || specs.illustrationCount < 0) {
    throw new ValidationError("illustrationCount must be a non-negative integer");
  }
  if (!Number.isInteger(specs.pageCount) || specs.pageCount < 24 || specs.pageCount > 828) {
    throw new ValidationError(`pageCount ${specs.pageCount} outside KDP paperback range [24, 828]`);
  }
  if (specs.ink !== "black_white" && specs.paper === "cream") {
    throw new ValidationError("Cream paper is only available for black & white interiors on KDP");
  }
}

// ---------------------------------------------------------------------------
// Print preflight math
// ---------------------------------------------------------------------------

export const BLEED_IN = 0.125;
/** Spine text is prohibited below this page count (KDP rule). */
export const SPINE_TEXT_MIN_PAGES = 79;

/** Interior (gutter) minimum margin by page count, inches (KDP table). */
export function gutterMarginIn(pageCount: number): number {
  if (pageCount <= 150) return 0.375;
  if (pageCount <= 300) return 0.5;
  if (pageCount <= 500) return 0.625;
  if (pageCount <= 700) return 0.75;
  return 0.875;
}

/** Spine width per page by paper (KDP multipliers, inches/page). */
export function spineWidthPerPageIn(paper: PaperType): number {
  switch (paper) {
    case "white":
      return 0.002252;
    case "cream":
      return 0.0025;
    case "color":
      return 0.002347;
  }
}

export interface PreflightResult {
  pageCount: number;
  trimWidthIn: number;
  trimHeightIn: number;
  bleedIn: number;
  /** Interior page size to deliver: trim + bleed on outside edge / top+bottom. */
  interiorPageWidthIn: number;
  interiorPageHeightIn: number;
  gutterMarginIn: number;
  outsideMarginMinIn: number;
  topBottomMarginMinIn: number;
  spineWidthIn: number;
  spineTextAllowed: boolean;
  /** Full cover wrap (back + spine + front) including bleed on all outer edges. */
  coverWidthIn: number;
  coverHeightIn: number;
  warnings: string[];
  errors: string[];
  passed: boolean;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function runPrintPreflight(specs: BookSpecs): PreflightResult {
  validateBookSpecs(specs);
  const bleed = specs.bleed ? BLEED_IN : 0;
  const spineWidth = round4(specs.pageCount * spineWidthPerPageIn(specs.paper));
  const spineTextAllowed = specs.pageCount >= SPINE_TEXT_MIN_PAGES;
  const warnings: string[] = [];
  const errors: string[] = [];
  if (!spineTextAllowed) {
    warnings.push(
      `Spine text prohibited: ${specs.pageCount} pages < ${SPINE_TEXT_MIN_PAGES}-page minimum; leave spine blank`,
    );
  }
  if (specs.illustrationCount > 0 && (specs.illustrationCount < 30 || specs.illustrationCount > 50)) {
    warnings.push(
      `Illustration count ${specs.illustrationCount} is outside the house default range 30-50 (allowed, but confirm intent)`,
    );
  }
  if (specs.singleSided && specs.pageCount < specs.illustrationCount * 2) {
    errors.push(
      `Single-sided layout needs at least ${specs.illustrationCount * 2} pages for ${specs.illustrationCount} illustrations, got ${specs.pageCount}`,
    );
  }
  return {
    pageCount: specs.pageCount,
    trimWidthIn: specs.trimWidthIn,
    trimHeightIn: specs.trimHeightIn,
    bleedIn: bleed,
    interiorPageWidthIn: round4(specs.trimWidthIn + bleed),
    interiorPageHeightIn: round4(specs.trimHeightIn + bleed * 2),
    gutterMarginIn: gutterMarginIn(specs.pageCount),
    outsideMarginMinIn: specs.bleed ? 0.375 : 0.25,
    topBottomMarginMinIn: specs.bleed ? 0.375 : 0.25,
    spineWidthIn: spineWidth,
    spineTextAllowed,
    coverWidthIn: round4(bleed + specs.trimWidthIn + spineWidth + specs.trimWidthIn + bleed),
    coverHeightIn: round4(bleed + specs.trimHeightIn + bleed),
    warnings,
    errors,
    passed: errors.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Versioned royalty calculator
// ---------------------------------------------------------------------------

export type TrimClass = "regular" | "large";

/** KDP: large trim when width > 6.12in or height > 9.21in. */
export function trimClass(trimWidthIn: number, trimHeightIn: number): TrimClass {
  return trimWidthIn > 6.12 || trimHeightIn > 9.21 ? "large" : "regular";
}

export interface PrintingCostRule {
  marketplace: string; // e.g. "US"
  format: "paperback" | "hardcover";
  ink: InkType;
  trimClass: TrimClass;
  minPages: number;
  maxPages: number;
  /** Fixed printing cost for the page band, minor units. */
  fixedCostMinor: number;
  /** Additional per-page cost above the band, minor units (0 = band only). */
  perPageAboveBandMinor: number;
}

export interface RoyaltySchedule {
  version: string;
  /** Where these numbers came from; operator must verify against KDP. */
  source: string;
  effectiveFrom: string; // ISO date
  /** Paperback royalty rate below the price threshold (bps). */
  paperbackRateBelowThresholdBps: number;
  /** Paperback royalty rate at/above the price threshold (bps). */
  paperbackRateAtOrAboveThresholdBps: number;
  /** Price threshold in minor units of the marketplace currency. */
  paperbackThresholdMinor: number;
  /** Ebook royalty rate (bps) inside the standard price band. */
  ebookRateBps: number;
  ebookBandMinMinor: number;
  ebookBandMaxMinor: number;
  printingCosts: PrintingCostRule[];
}

/**
 * Shipped schedule contains ONLY the figures specified for this build
 * (US paperback 50% below $9.99 / 60% at-or-above; large-trim B/W
 * 24-110 pages printing cost $2.84). Any other combination fails closed
 * until the operator registers a verified schedule version — the engine
 * does not invent printing costs for other trims/inks/marketplaces.
 */
export const KDP_SCHEDULE_V1: RoyaltySchedule = {
  version: "kdp-schedule-v1",
  source: "Build specification figures (US paperback); verify against current KDP pricing page before publishing",
  effectiveFrom: "2026-12-20",
  paperbackRateBelowThresholdBps: 5000,
  paperbackRateAtOrAboveThresholdBps: 6000,
  paperbackThresholdMinor: 999,
  ebookRateBps: 7000,
  ebookBandMinMinor: 299,
  ebookBandMaxMinor: 999,
  printingCosts: [
    {
      marketplace: "US",
      format: "paperback",
      ink: "black_white",
      trimClass: "large",
      minPages: 24,
      maxPages: 110,
      fixedCostMinor: 284,
      perPageAboveBandMinor: 0,
    },
  ],
};

export interface RoyaltyQuote {
  scheduleVersion: string;
  marketplace: string;
  currency: CurrencyCode;
  format: "paperback" | "hardcover" | "ebook";
  listPriceMinor: number;
  royaltyRateBps: number;
  /** listPrice * rate, before printing cost. This is NOT the royalty. */
  grossRoyaltyMinor: number;
  printingCostMinor: number;
  /** Actual per-unit royalty: gross - printing cost. Distinct from gross sales. */
  royaltyPerUnitMinor: number;
  trimClass: TrimClass | null;
  warnings: string[];
}

export class RoyaltyCalculator {
  private readonly schedules = new Map<string, RoyaltySchedule>();

  public constructor(schedules: RoyaltySchedule[] = [KDP_SCHEDULE_V1]) {
    for (const schedule of schedules) this.registerSchedule(schedule);
  }

  public registerSchedule(schedule: RoyaltySchedule): void {
    assertNonEmpty(schedule.version, "schedule.version");
    assertNonEmpty(schedule.source, "schedule.source");
    if (this.schedules.has(schedule.version)) {
      throw new ConflictError(`Royalty schedule version already registered: ${schedule.version}`);
    }
    this.schedules.set(schedule.version, cloneRecord(schedule));
  }

  public listScheduleVersions(): string[] {
    return [...this.schedules.keys()];
  }

  private schedule(version?: string): RoyaltySchedule {
    const found = version
      ? this.schedules.get(version)
      : [...this.schedules.values()].at(-1);
    if (!found) {
      throw new ValidationError(`Unknown royalty schedule version: ${version ?? "(none registered)"}`);
    }
    return found;
  }

  public printingCostMinor(input: {
    marketplace: string;
    format: "paperback" | "hardcover";
    ink: InkType;
    trimWidthIn: number;
    trimHeightIn: number;
    pageCount: number;
    scheduleVersion?: string;
  }): number {
    const schedule = this.schedule(input.scheduleVersion);
    const cls = trimClass(input.trimWidthIn, input.trimHeightIn);
    const rule = schedule.printingCosts.find(
      (r) =>
        r.marketplace === input.marketplace &&
        r.format === input.format &&
        r.ink === input.ink &&
        r.trimClass === cls &&
        input.pageCount >= r.minPages &&
        input.pageCount <= r.maxPages,
    );
    if (!rule) {
      throw new ValidationError(
        `No verified printing-cost rule in schedule ${schedule.version} for ${input.marketplace}/${input.format}/${input.ink}/${cls} trim/${input.pageCount} pages; register a verified schedule version instead of estimating`,
      );
    }
    const pagesAbove = Math.max(0, input.pageCount - rule.maxPages);
    return rule.fixedCostMinor + pagesAbove * rule.perPageAboveBandMinor;
  }

  public quotePaperback(input: {
    marketplace: string;
    currency: string;
    listPriceMinor: number;
    ink: InkType;
    trimWidthIn: number;
    trimHeightIn: number;
    pageCount: number;
    scheduleVersion?: string;
  }): RoyaltyQuote {
    const schedule = this.schedule(input.scheduleVersion);
    const listPriceMinor = assertNonNegativeMinor(input.listPriceMinor, "listPriceMinor");
    const rateBps =
      listPriceMinor >= schedule.paperbackThresholdMinor
        ? schedule.paperbackRateAtOrAboveThresholdBps
        : schedule.paperbackRateBelowThresholdBps;
    const printingCostMinor = this.printingCostMinor({
      marketplace: input.marketplace,
      format: "paperback",
      ink: input.ink,
      trimWidthIn: input.trimWidthIn,
      trimHeightIn: input.trimHeightIn,
      pageCount: input.pageCount,
      ...(input.scheduleVersion !== undefined ? { scheduleVersion: input.scheduleVersion } : {}),
    });
    const grossRoyaltyMinor = applyRateBps(listPriceMinor, rateBps);
    const royaltyPerUnitMinor = grossRoyaltyMinor - printingCostMinor;
    const warnings: string[] = [];
    if (listPriceMinor < schedule.paperbackThresholdMinor) {
      warnings.push(
        `List price below ${schedule.paperbackThresholdMinor} minor units earns the lower ${rateBps / 100}% rate`,
      );
    }
    if (royaltyPerUnitMinor < 0) {
      warnings.push("Negative per-unit royalty: printing cost exceeds gross royalty at this price");
    }
    return {
      scheduleVersion: schedule.version,
      marketplace: input.marketplace,
      currency: assertCurrency(input.currency),
      format: "paperback",
      listPriceMinor,
      royaltyRateBps: rateBps,
      grossRoyaltyMinor,
      printingCostMinor,
      royaltyPerUnitMinor,
      trimClass: trimClass(input.trimWidthIn, input.trimHeightIn),
      warnings,
    };
  }

  public quoteEbook(input: {
    marketplace: string;
    currency: string;
    listPriceMinor: number;
    scheduleVersion?: string;
  }): RoyaltyQuote {
    const schedule = this.schedule(input.scheduleVersion);
    const listPriceMinor = assertNonNegativeMinor(input.listPriceMinor, "listPriceMinor");
    const inBand = listPriceMinor >= schedule.ebookBandMinMinor && listPriceMinor <= schedule.ebookBandMaxMinor;
    const warnings: string[] = [];
    if (!inBand) {
      warnings.push(
        `Ebook price outside the ${schedule.ebookBandMinMinor}-${schedule.ebookBandMaxMinor} band; the ${schedule.ebookRateBps / 100}% rate does not apply and this quote must not be used for pricing decisions`,
      );
    }
    const grossRoyaltyMinor = applyRateBps(listPriceMinor, schedule.ebookRateBps);
    return {
      scheduleVersion: schedule.version,
      marketplace: input.marketplace,
      currency: assertCurrency(input.currency),
      format: "ebook",
      listPriceMinor,
      royaltyRateBps: schedule.ebookRateBps,
      grossRoyaltyMinor,
      printingCostMinor: 0,
      royaltyPerUnitMinor: grossRoyaltyMinor,
      trimClass: null,
      warnings,
    };
  }
}

// ---------------------------------------------------------------------------
// Rights / compliance gate
// ---------------------------------------------------------------------------

/**
 * Blocklist screening for trademarked characters/brands that must never
 * appear in titles, subtitles, keywords or descriptions. Screening is a
 * safety net, not legal advice; a pass does not prove rights ownership.
 */
export const DEFAULT_RIGHTS_BLOCKLIST: readonly string[] = [
  "disney", "pixar", "marvel", "star wars", "harry potter", "pokemon", "pokémon",
  "mickey mouse", "minnie mouse", "hello kitty", "sanrio", "barbie", "lego",
  "nintendo", "mario", "sonic", "spider-man", "spiderman", "batman", "superman",
  "frozen", "elsa", "peppa pig", "paw patrol", "bluey", "cocomelon", "nike",
  "adidas", "coca-cola", "mcdonald", "starbucks", "apple inc", "iphone",
  "taylor swift", "beyonce", "k-pop demon", "squid game", "stranger things",
];

export interface RightsScreenResult {
  passed: boolean;
  hits: Array<{ term: string; field: string }>;
  screenedFields: string[];
}

export function screenRightsBlocklist(
  fields: Record<string, string>,
  blocklist: readonly string[] = DEFAULT_RIGHTS_BLOCKLIST,
): RightsScreenResult {
  const hits: Array<{ term: string; field: string }> = [];
  for (const [field, value] of Object.entries(fields)) {
    const normalized = ` ${normalizeFingerprintText(value)} `;
    for (const term of blocklist) {
      const normalizedTerm = normalizeFingerprintText(term);
      if (normalizedTerm && normalized.includes(` ${normalizedTerm} `)) {
        hits.push({ term, field });
      }
    }
  }
  return { passed: hits.length === 0, hits, screenedFields: Object.keys(fields) };
}

// ---------------------------------------------------------------------------
// AI disclosure
// ---------------------------------------------------------------------------

export interface AiUsageDeclaration {
  text: "none" | "ai_generated" | "ai_edited";
  images: "none" | "ai_generated" | "ai_edited";
  translations: "none" | "ai_generated" | "ai_edited";
  tools: string[];
}

export interface AiDisclosure {
  /** KDP requires disclosure of AI-generated content at publishing time. */
  disclosureRequired: boolean;
  declaration: AiUsageDeclaration;
  /** Human-readable statement for the publishing checklist / copyright page. */
  statement: string;
  checklistAnswers: Array<{ question: string; answer: string }>;
}

export function generateAiDisclosure(declaration: AiUsageDeclaration): AiDisclosure {
  const parts: string[] = [];
  const describe = (label: string, value: string): void => {
    if (value === "ai_generated") parts.push(`${label} generated with AI tools`);
    if (value === "ai_edited") parts.push(`${label} created by the author and edited with AI assistance`);
  };
  describe("Text", declaration.text);
  describe("Images", declaration.images);
  describe("Translations", declaration.translations);
  const disclosureRequired = parts.length > 0;
  if (disclosureRequired && declaration.tools.length === 0) {
    throw new ValidationError("AI disclosure must name the tools used when AI content is declared");
  }
  const statement = disclosureRequired
    ? `AI disclosure: ${parts.join("; ")}. Tools used: ${declaration.tools.join(", ")}. All content was reviewed and curated by the publisher before publication.`
    : "AI disclosure: No AI-generated or AI-edited text, images, or translations are included in this book.";
  return {
    disclosureRequired,
    declaration: cloneRecord(declaration),
    statement,
    checklistAnswers: [
      { question: "Did you use AI tools in creating text, images, and/or translations in your book?", answer: disclosureRequired ? "Yes" : "No" },
      { question: "Text", answer: declaration.text },
      { question: "Images", answer: declaration.images },
      { question: "Translations", answer: declaration.translations },
      { question: "Tools used", answer: declaration.tools.join(", ") || "none" },
    ],
  };
}

// ---------------------------------------------------------------------------
// Book project pipeline (persistent-state machine)
// ---------------------------------------------------------------------------

export const KDP_PIPELINE_STAGES = [
  "opportunity",
  "research",
  "brief",
  "rights",
  "outline",
  "assets",
  "editorial",
  "layout",
  "preflight",
  "financial",
  "approval",
  "package",
  "confirmation",
  "monitoring",
] as const;

export type KdpStage = (typeof KDP_PIPELINE_STAGES)[number];

export interface StageRecord {
  stage: KdpStage;
  enteredAt: string;
  completedAt: string | null;
  evidenceRef: string | null;
  actor: string;
}

export interface BookProject {
  id: string;
  workspaceId: string;
  businessId: string;
  category: BookCategory;
  workingTitle: string;
  subtitle: string;
  authorName: string;
  language: string;
  specs: BookSpecs;
  stage: KdpStage;
  stageHistory: StageRecord[];
  aiDeclaration: AiUsageDeclaration | null;
  rightsScreen: RightsScreenResult | null;
  preflight: PreflightResult | null;
  royaltyQuote: RoyaltyQuote | null;
  listPriceMinor: number | null;
  currency: CurrencyCode;
  keywords: string[];
  bisacCategories: string[];
  description: string;
  /** ASIN recorded ONLY from owner manual confirmation evidence. */
  asin: string | null;
  publishedAt: string | null;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Evidence required to LEAVE each stage (fail-closed transitions). */
const STAGE_EXIT_REQUIREMENTS: Record<KdpStage, string> = {
  opportunity: "opportunity assessment reference (scored, with evidence)",
  research: "research notes reference (competitors, categories, keywords)",
  brief: "book brief reference (audience, promise, structure)",
  rights: "rights clearance: blocklist screen pass + provenance evidence",
  outline: "outline reference (page/illustration list)",
  assets: "asset manifest reference (all illustrations registered with provenance)",
  editorial: "editorial review reference (proofread/QA sign-off)",
  layout: "interior + cover files reference (sha256 manifest)",
  preflight: "print preflight pass (trim/bleed/margins/spine math)",
  financial: "royalty quote at chosen list price (schedule version recorded)",
  approval: "explicit owner approval reference",
  package: "guided publishing package generated (manual_required)",
  confirmation: "owner manual-publishing confirmation with ASIN evidence",
  monitoring: "terminal stage; monitoring continues outside the pipeline",
};

export interface PublishingPackageManifest {
  projectId: string;
  generatedAt: string;
  mode: "manual_required";
  note: string;
  metadata: {
    title: string;
    subtitle: string;
    authorName: string;
    language: string;
    description: string;
    keywords: string[];
    bisacCategories: string[];
    listPriceMinor: number;
    currency: CurrencyCode;
  };
  specs: BookSpecs;
  preflight: PreflightResult;
  royaltyQuote: RoyaltyQuote;
  aiDisclosure: AiDisclosure;
  /**
   * Files verified from actual bytes (P0-08): sha256/sizeBytes are computed
   * from the supplied bytes, never taken from caller metadata.
   */
  files: Array<{
    role: "interior_pdf" | "cover_pdf" | "ebook_epub";
    sha256: string;
    filename: string;
    sizeBytes: number;
    verification: KdpFileVerification;
  }>;
  /** Versioned byte-preflight rules the files were verified against. */
  preflightRulesVersion: string;
  checklist: Array<{ step: string; detail: string; done: boolean }>;
  manifestSha256: string;
}

/**
 * A package file claim. `bytes` (actual file content) is REQUIRED at
 * runtime: metadata-only claims (role/name/hash with no bytes) are
 * rejected, and a supplied `sha256` must match the hash computed from
 * the bytes. The optional fields keep legacy callers type-checking while
 * failing closed until they supply real bytes.
 */
export interface PublishingPackageFileInput {
  role: "interior_pdf" | "cover_pdf" | "ebook_epub";
  filename: string;
  bytes?: Buffer | Uint8Array;
  sha256?: string;
}

export interface KdpEngineSnapshot {
  projects: BookProject[];
  packages: PublishingPackageManifest[];
}

export class KdpEngine {
  private readonly projects = new Map<string, BookProject>();
  private packages: PublishingPackageManifest[] = [];
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;
  public readonly royalties: RoyaltyCalculator;

  public constructor(options?: {
    clock?: EngineClock;
    ids?: IdGenerator;
    royalties?: RoyaltyCalculator;
  }) {
    this.clock = options?.clock ?? systemClock;
    this.ids = options?.ids ?? uuidIdGenerator;
    this.royalties = options?.royalties ?? new RoyaltyCalculator();
  }

  public createProject(input: {
    workspaceId: string;
    businessId: string;
    category: BookCategory;
    workingTitle: string;
    subtitle?: string;
    authorName: string;
    language?: string;
    specs?: Partial<BookSpecs>;
    currency?: string;
    isSample?: boolean;
    actor: string;
    now?: Date;
  }): BookProject {
    const nowIso = (input.now ?? this.clock.now()).toISOString();
    const project: BookProject = {
      id: this.ids.next("book"),
      workspaceId: assertNonEmpty(input.workspaceId, "workspaceId"),
      businessId: assertNonEmpty(input.businessId, "businessId"),
      category: input.category,
      workingTitle: assertNonEmpty(input.workingTitle, "workingTitle"),
      subtitle: input.subtitle?.trim() ?? "",
      authorName: assertNonEmpty(input.authorName, "authorName"),
      language: (input.language ?? "en").trim().toLowerCase(),
      specs: resolveBookSpecs(input.specs),
      stage: "opportunity",
      stageHistory: [
        { stage: "opportunity", enteredAt: nowIso, completedAt: null, evidenceRef: null, actor: assertNonEmpty(input.actor, "actor") },
      ],
      aiDeclaration: null,
      rightsScreen: null,
      preflight: null,
      royaltyQuote: null,
      listPriceMinor: null,
      currency: assertCurrency(input.currency ?? "USD"),
      keywords: [],
      bisacCategories: [],
      description: "",
      asin: null,
      publishedAt: null,
      isSample: input.isSample ?? false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.projects.set(project.id, project);
    return cloneRecord(project);
  }

  public getProject(workspaceId: string, projectId: string): BookProject {
    const found = this.projects.get(projectId);
    if (!found || found.workspaceId !== workspaceId) {
      throw new NotFoundError("Book project not found in workspace");
    }
    return cloneRecord(found);
  }

  public listProjects(workspaceId: string, businessId?: string): BookProject[] {
    return [...this.projects.values()]
      .filter((p) => p.workspaceId === workspaceId)
      .filter((p) => businessId === undefined || p.businessId === businessId)
      .map((p) => cloneRecord(p));
  }

  private mutate(workspaceId: string, projectId: string, now: Date | undefined, fn: (p: BookProject) => void): BookProject {
    const found = this.projects.get(projectId);
    if (!found || found.workspaceId !== workspaceId) {
      throw new NotFoundError("Book project not found in workspace");
    }
    fn(found);
    found.updatedAt = (now ?? this.clock.now()).toISOString();
    return cloneRecord(found);
  }

  public setMetadata(
    workspaceId: string,
    projectId: string,
    metadata: {
      subtitle?: string;
      description?: string;
      keywords?: string[];
      bisacCategories?: string[];
      listPriceMinor?: number;
      aiDeclaration?: AiUsageDeclaration;
    },
    now?: Date,
  ): BookProject {
    return this.mutate(workspaceId, projectId, now, (project) => {
      if (metadata.subtitle !== undefined) project.subtitle = metadata.subtitle.trim();
      if (metadata.description !== undefined) project.description = metadata.description.trim();
      if (metadata.keywords !== undefined) {
        if (metadata.keywords.length > 7) {
          throw new ValidationError("KDP allows at most 7 backend keywords");
        }
        project.keywords = metadata.keywords.map((k) => assertNonEmpty(k, "keyword"));
      }
      if (metadata.bisacCategories !== undefined) {
        if (metadata.bisacCategories.length > 3) {
          throw new ValidationError("KDP allows at most 3 categories");
        }
        project.bisacCategories = metadata.bisacCategories.map((c) => assertNonEmpty(c, "bisacCategory"));
      }
      if (metadata.listPriceMinor !== undefined) {
        project.listPriceMinor = assertNonNegativeMinor(metadata.listPriceMinor, "listPriceMinor");
      }
      if (metadata.aiDeclaration !== undefined) {
        generateAiDisclosure(metadata.aiDeclaration); // validates tools naming
        project.aiDeclaration = cloneRecord(metadata.aiDeclaration);
      }
    });
  }

  /** Run + record the rights blocklist screen over all public metadata. */
  public runRightsScreen(workspaceId: string, projectId: string, now?: Date): RightsScreenResult {
    let result: RightsScreenResult | null = null;
    this.mutate(workspaceId, projectId, now, (project) => {
      result = screenRightsBlocklist({
        title: project.workingTitle,
        subtitle: project.subtitle,
        description: project.description,
        keywords: project.keywords.join(" "),
      });
      project.rightsScreen = result;
    });
    if (!result) throw new ValidationError("Rights screen did not run");
    return result;
  }

  public runPreflight(workspaceId: string, projectId: string, now?: Date): PreflightResult {
    let result: PreflightResult | null = null;
    this.mutate(workspaceId, projectId, now, (project) => {
      result = runPrintPreflight(project.specs);
      project.preflight = result;
    });
    if (!result) throw new ValidationError("Preflight did not run");
    return result;
  }

  public quoteRoyalty(
    workspaceId: string,
    projectId: string,
    input: { marketplace?: string; scheduleVersion?: string },
    now?: Date,
  ): RoyaltyQuote {
    let quote: RoyaltyQuote | null = null;
    this.mutate(workspaceId, projectId, now, (project) => {
      if (project.listPriceMinor === null) {
        throw new ValidationError("Set listPriceMinor before quoting royalties");
      }
      quote = this.royalties.quotePaperback({
        marketplace: input.marketplace ?? "US",
        currency: project.currency,
        listPriceMinor: project.listPriceMinor,
        ink: project.specs.ink,
        trimWidthIn: project.specs.trimWidthIn,
        trimHeightIn: project.specs.trimHeightIn,
        pageCount: project.specs.pageCount,
        ...(input.scheduleVersion !== undefined ? { scheduleVersion: input.scheduleVersion } : {}),
      });
      project.royaltyQuote = quote;
    });
    if (!quote) throw new ValidationError("Royalty quote did not run");
    return quote;
  }

  /**
   * Advance exactly one stage. Every transition requires evidence, and
   * stage-specific gates are enforced from recorded state (rights screen
   * pass, preflight pass, royalty quote, owner approval, ASIN evidence).
   * Skipping stages is impossible through this API.
   */
  public advanceStage(input: {
    workspaceId: string;
    projectId: string;
    evidenceRef: string;
    actor: string;
    /** Required when leaving `confirmation`: the ASIN from KDP dashboard. */
    asin?: string;
    now?: Date;
  }): BookProject {
    const evidenceRef = assertNonEmpty(input.evidenceRef, "evidenceRef");
    const actor = assertNonEmpty(input.actor, "actor");
    return this.mutate(input.workspaceId, input.projectId, input.now, (project) => {
      const index = KDP_PIPELINE_STAGES.indexOf(project.stage);
      if (project.stage === "monitoring") {
        throw new ConflictError("Project is already in monitoring (terminal pipeline stage)");
      }
      this.assertStageExitGate(project, input.asin);
      const nowIso = (input.now ?? this.clock.now()).toISOString();
      const current = project.stageHistory.at(-1);
      if (current && current.stage === project.stage && current.completedAt === null) {
        current.completedAt = nowIso;
        current.evidenceRef = evidenceRef;
      }
      const next = KDP_PIPELINE_STAGES[index + 1];
      if (!next) throw new ConflictError("No next pipeline stage");
      project.stage = next;
      project.stageHistory.push({
        stage: next,
        enteredAt: nowIso,
        completedAt: null,
        evidenceRef: null,
        actor,
      });
      if (next === "monitoring") {
        project.asin = assertNonEmpty(input.asin ?? "", "asin");
        project.publishedAt = nowIso;
      }
    });
  }

  private assertStageExitGate(project: BookProject, asin?: string): void {
    const requirement = STAGE_EXIT_REQUIREMENTS[project.stage];
    switch (project.stage) {
      case "rights":
        if (!project.rightsScreen) {
          throw new PolicyBlockedError(`Cannot leave rights stage: run the rights screen first (${requirement})`, "APPROVAL_REQUIRED", 403);
        }
        if (!project.rightsScreen.passed) {
          throw new PolicyBlockedError(
            `Rights screen FAILED (${project.rightsScreen.hits.map((h) => `${h.term} in ${h.field}`).join(", ")}); resolve before proceeding`,
            "APPROVAL_REQUIRED",
            403,
          );
        }
        if (!project.aiDeclaration) {
          throw new PolicyBlockedError("Cannot leave rights stage: AI usage declaration is required", "APPROVAL_REQUIRED", 403);
        }
        break;
      case "preflight":
        if (!project.preflight?.passed) {
          throw new PolicyBlockedError(`Cannot leave preflight stage: preflight must pass (${requirement})`, "APPROVAL_REQUIRED", 403);
        }
        break;
      case "financial":
        if (!project.royaltyQuote) {
          throw new PolicyBlockedError(`Cannot leave financial stage: royalty quote required (${requirement})`, "APPROVAL_REQUIRED", 403);
        }
        if (project.royaltyQuote.royaltyPerUnitMinor < 0) {
          throw new PolicyBlockedError("Cannot leave financial stage: per-unit royalty is negative at this price", "APPROVAL_REQUIRED", 403);
        }
        break;
      case "package":
        if (!this.packages.some((pkg) => pkg.projectId === project.id)) {
          throw new PolicyBlockedError(`Cannot leave package stage: generate the publishing package first (${requirement})`, "APPROVAL_REQUIRED", 403);
        }
        break;
      case "confirmation":
        if (!asin?.trim() || !/^[A-Z0-9]{10}$/.test(asin.trim().toUpperCase())) {
          throw new PolicyBlockedError(
            "Cannot confirm publication without a valid 10-character ASIN from the owner's manual KDP publishing; the engine never assumes publication",
            "APPROVAL_REQUIRED",
            403,
          );
        }
        break;
      default:
        break;
    }
  }

  public stageExitRequirement(stage: KdpStage): string {
    return STAGE_EXIT_REQUIREMENTS[stage];
  }

  /**
   * Generate the guided publishing package (manifest + checklist).
   * Requires: rights pass, preflight pass, royalty quote, AI declaration,
   * complete metadata, and interior/cover ACTUAL BYTES that pass byte-level
   * PDF verification (P0-08: hash from bytes, page size/trim/bleed,
   * margins/gutter, embedded fonts, image DPI, blank/duplicate pages,
   * interior-vs-cover role distinction). Metadata-only file claims are
   * rejected. Mode is always manual_required — KDP publishing is done by
   * the owner in the KDP dashboard; this package makes that step
   * mechanical and checked. A package is never claimed production-ready
   * solely from an input hash.
   */
  public generatePublishingPackage(input: {
    workspaceId: string;
    projectId: string;
    files: PublishingPackageFileInput[];
    now?: Date;
  }): PublishingPackageManifest {
    const project = this.getProject(input.workspaceId, input.projectId);
    if (project.isSample) {
      throw new PolicyBlockedError("Sample projects cannot generate a publishing package", "APPROVAL_REQUIRED", 403);
    }
    const problems: string[] = [];
    if (!project.rightsScreen?.passed) problems.push("rights screen has not passed");
    if (!project.preflight?.passed) problems.push("print preflight has not passed");
    if (!project.royaltyQuote) problems.push("royalty quote missing");
    if (!project.aiDeclaration) problems.push("AI usage declaration missing");
    if (project.listPriceMinor === null) problems.push("list price missing");
    if (!project.description) problems.push("description missing");
    if (project.keywords.length === 0) problems.push("backend keywords missing");
    if (project.bisacCategories.length === 0) problems.push("BISAC categories missing");
    const roles = new Set(input.files.map((f) => f.role));
    if (!roles.has("interior_pdf")) problems.push("interior_pdf file missing");
    if (!roles.has("cover_pdf")) problems.push("cover_pdf file missing");
    if (roles.size !== input.files.length) problems.push("duplicate file roles in package");

    // P0-08: verify actual bytes for every claimed file.
    const preflight = project.preflight;
    const verifications: KdpFileVerification[] = [];
    for (const file of input.files) {
      const filename = file.filename?.trim() ?? "";
      if (!filename) {
        problems.push(`${file.role} filename missing`);
        continue;
      }
      if (!file.bytes || file.bytes.byteLength === 0) {
        problems.push(
          `${file.role} "${filename}": metadata-only package claim rejected — actual file bytes are required for verification`,
        );
        continue;
      }
      const bytes = Buffer.isBuffer(file.bytes) ? file.bytes : Buffer.from(file.bytes);
      const claimed = file.sha256 ? { claimedSha256: file.sha256 } : {};
      const verification = file.role === "ebook_epub"
        ? verifyKdpEpub({ filename, bytes, ...claimed })
        : verifyKdpPdf({
            role: file.role,
            filename,
            bytes,
            ...claimed,
            ...(file.role === "interior_pdf" ? { expectedPageCount: project.specs.pageCount } : {}),
            expectedWidthIn: file.role === "interior_pdf"
              ? (preflight?.interiorPageWidthIn ?? project.specs.trimWidthIn)
              : (preflight?.coverWidthIn ?? project.specs.trimWidthIn),
            expectedHeightIn: file.role === "interior_pdf"
              ? (preflight?.interiorPageHeightIn ?? project.specs.trimHeightIn)
              : (preflight?.coverHeightIn ?? project.specs.trimHeightIn),
            trimWidthIn: project.specs.trimWidthIn,
            trimHeightIn: project.specs.trimHeightIn,
            bleedIn: preflight?.bleedIn ?? 0,
            gutterMarginIn: preflight?.gutterMarginIn ?? gutterMarginIn(project.specs.pageCount),
            outsideMarginMinIn: preflight?.outsideMarginMinIn ?? 0.25,
            topBottomMarginMinIn: preflight?.topBottomMarginMinIn ?? 0.25,
            singleSided: project.specs.singleSided,
          });
      verifications.push(verification);
      for (const error of verification.errors) problems.push(`${file.role}: ${error}`);
    }
    const interiorHash = verifications.find((v) => v.role === "interior_pdf")?.sha256;
    const coverHash = verifications.find((v) => v.role === "cover_pdf")?.sha256;
    if (interiorHash && coverHash && interiorHash === coverHash) {
      problems.push("interior_pdf and cover_pdf are byte-identical; interior and cover must be distinct files");
    }
    if (problems.length > 0) {
      throw new PolicyBlockedError(
        `Publishing package blocked: ${problems.join("; ")}`,
        "APPROVAL_REQUIRED",
        403,
        { problems },
      );
    }
    const aiDisclosure = generateAiDisclosure(project.aiDeclaration as AiUsageDeclaration);
    const manifestWithoutHash = {
      projectId: project.id,
      generatedAt: (input.now ?? this.clock.now()).toISOString(),
      mode: "manual_required" as const,
      note: "KDP has no public publishing API. The owner uploads these exact files in the KDP dashboard and records the ASIN as confirmation evidence. Nothing is published by this engine.",
      metadata: {
        title: project.workingTitle,
        subtitle: project.subtitle,
        authorName: project.authorName,
        language: project.language,
        description: project.description,
        keywords: project.keywords,
        bisacCategories: project.bisacCategories,
        listPriceMinor: project.listPriceMinor as number,
        currency: project.currency,
      },
      specs: project.specs,
      preflight: project.preflight as PreflightResult,
      royaltyQuote: project.royaltyQuote as RoyaltyQuote,
      aiDisclosure,
      files: verifications.map((verification) => ({
        role: verification.role,
        sha256: verification.sha256,
        filename: verification.filename,
        sizeBytes: verification.sizeBytes,
        verification,
      })),
      preflightRulesVersion: KDP_PREFLIGHT_RULES_VERSION,
      checklist: [
        { step: "Verify file hashes", detail: "Confirm interior/cover sha256 match the manifest before upload", done: false },
        { step: "Create KDP paperback", detail: `Trim ${project.specs.trimWidthIn}x${project.specs.trimHeightIn}in, ${project.specs.ink}, ${project.specs.paper} paper, bleed ${project.specs.bleed ? "on" : "off"}`, done: false },
        { step: "Enter metadata", detail: "Title, subtitle, author, description, 7 keywords, categories from manifest", done: false },
        { step: "AI disclosure", detail: aiDisclosure.statement, done: false },
        { step: "Upload interior + cover", detail: `Interior page ${project.preflight?.interiorPageWidthIn}x${project.preflight?.interiorPageHeightIn}in; cover wrap ${project.preflight?.coverWidthIn}x${project.preflight?.coverHeightIn}in; spine ${project.preflight?.spineWidthIn}in${project.preflight?.spineTextAllowed ? "" : " (no spine text: under 79 pages)"}`, done: false },
        { step: "Order proof copy", detail: "Inspect physical proof before approving for sale", done: false },
        { step: "Set price", detail: `List ${project.listPriceMinor} ${project.currency} minor units; expected royalty/unit ${project.royaltyQuote?.royaltyPerUnitMinor} (schedule ${project.royaltyQuote?.scheduleVersion})`, done: false },
        { step: "Publish manually + record ASIN", detail: "After KDP approval, record ASIN as confirmation evidence in the pipeline", done: false },
      ],
    };
    const manifest: PublishingPackageManifest = {
      ...manifestWithoutHash,
      manifestSha256: sha256Hex(JSON.stringify(manifestWithoutHash)),
    };
    this.packages.push(manifest);
    return cloneRecord(manifest);
  }

  public listPackages(projectId?: string): PublishingPackageManifest[] {
    return this.packages
      .filter((p) => projectId === undefined || p.projectId === projectId)
      .map((p) => cloneRecord(p));
  }

  public snapshot(): KdpEngineSnapshot {
    return cloneRecord({ projects: [...this.projects.values()], packages: this.packages });
  }

  public static restore(
    snapshot: KdpEngineSnapshot,
    options?: { clock?: EngineClock; ids?: IdGenerator; royalties?: RoyaltyCalculator },
  ): KdpEngine {
    const engine = new KdpEngine(options);
    for (const project of snapshot.projects) engine.projects.set(project.id, cloneRecord(project));
    engine.packages = cloneRecord(snapshot.packages);
    return engine;
  }
}
