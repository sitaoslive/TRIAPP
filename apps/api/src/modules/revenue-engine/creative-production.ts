import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import {
  generateAiDisclosure,
  resolveBookSpecs,
  runPrintPreflight,
  type AiDisclosure,
  type BookSpecs,
  type PreflightResult,
} from "./kdp.js";
import {
  KDP_IMAGE_DPI_MINIMUM,
  KDP_IMAGE_DPI_TARGET,
  verifyKdpPdf,
  type KdpFileVerification,
} from "./kdp-pdf.js";
import { assertNonEmpty, cloneRecord, sha256Hex } from "./types.js";

/**
 * Layer 12 — creative production (sandbox / fail-closed).
 *
 * Deterministic LOCAL procedural generation only: a seeded PRNG draws
 * coloring-book-style vector line art (SVG path data + primitives). No paid
 * generation, no external provider, no publishing. Spend is USD 0 and the
 * production verdict stays NO-GO: a package produced here is, at best,
 * `ready_for_manual_upload` after explicit owner approval, and KDP upload
 * itself is always manual (KDP has no public publishing API).
 *
 * The pilot book PDF is real bytes: a hand-rolled PDF 1.4 writer (no new
 * dependencies) emits the interior (trim+bleed MediaBox, single-sided blank
 * backs) and the full-wrap cover (back + spine + front), and both files are
 * then verified from their actual bytes with the existing `verifyKdpPdf`.
 * Visual QA (effective DPI, line clarity, perceptual-hash near-duplicates,
 * unintended text/watermark, margin/bleed) gates packaging: failed QA, or a
 * missing AI disclosure, blocks the package outright.
 */

export const CREATIVE_PRODUCTION_VERSION = "layer12-creative-v1";
export const LOCAL_PROCEDURAL_PROVIDER = "local_procedural_sandbox" as const;

export type CreativeTheme = "botanical" | "geometric" | "ocean" | "mandala";
export const CREATIVE_THEMES: readonly CreativeTheme[] = [
  "botanical",
  "geometric",
  "ocean",
  "mandala",
];

const PT_PER_IN = 72;
/** Safe distance (in) line art must keep from every trim edge. */
export const ART_SAFE_MARGIN_IN = 0.5;
/** Hamming distance (of 256) at or below which two pages are near-duplicates. */
export const NEAR_DUPLICATE_MAX_HAMMING = 12;

// ---------------------------------------------------------------------------
// Seeded PRNG (deterministic; same seed => byte-identical output)
// ---------------------------------------------------------------------------

function seedToUint32(seed: string): number {
  const digest = sha256Hex(seed);
  return Number.parseInt(digest.slice(0, 8), 16) >>> 0;
}

/** mulberry32: small, fast, fully deterministic across runs/platforms. */
export function seededPrng(seed: string): () => number {
  let state = seedToUint32(seed) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

// ---------------------------------------------------------------------------
// Procedural page generation
// ---------------------------------------------------------------------------

export interface Point {
  x: number; // inches from trim left edge
  y: number; // inches from trim top edge
}

export type PrimitiveKind = "circle" | "petal" | "polygon" | "arc" | "wave" | "line";

export interface LineArtPrimitive {
  kind: PrimitiveKind;
  /** Polyline approximation of the shape, inches from trim top-left. */
  points: Point[];
  closed: boolean;
  strokeWidthPt: number;
  fill: "none";
}

export interface CreativeAssetProvenance {
  provider: typeof LOCAL_PROCEDURAL_PROVIDER;
  commercialRights: "owner_created";
  seed: string;
  theme: CreativeTheme;
  generatorVersion: string;
  /** Paid generation is never used in this layer. */
  paidGeneration: false;
  spendMinor: 0;
  currency: "USD";
}

export interface AssetAiDisclosure {
  /** Always true: procedurally generated imagery is disclosed to KDP. */
  required: true;
  statement: string;
}

export interface CreativePageAsset {
  assetId: string;
  /** 1-based illustration index within the book. */
  pageIndex: number;
  version: number;
  previousSha256: string | null;
  seed: string;
  theme: CreativeTheme;
  layout: "mandala" | "scatter" | "frame" | "columns";
  trimWidthIn: number;
  trimHeightIn: number;
  /** Raster dimensions the vector art is specified at (300 DPI target). */
  widthPx: number;
  heightPx: number;
  primitives: LineArtPrimitive[];
  /** Combined SVG path data for every primitive. */
  svgPathData: string;
  /** Complete standalone SVG document for the page. */
  svg: string;
  boundsIn: { minX: number; minY: number; maxX: number; maxY: number };
  /** Estimated ink coverage fraction of the trim area, in [0, 1]. */
  inkCoverage: number;
  strokeWidthPt: number;
  /** 0 = white paper, 1 = solid black stroke. */
  strokeContrast: number;
  metadata: {
    textElements: number;
    watermark: boolean;
    label: string;
  };
  provenance: CreativeAssetProvenance;
  aiDisclosure: AssetAiDisclosure;
  /** sha256 of the canonical SVG bytes. */
  sha256: string;
  mode: "sandbox";
  isSample: true;
}

export interface CreativeBook {
  bookId: string;
  seed: string;
  theme: CreativeTheme;
  version: number;
  trimWidthIn: number;
  trimHeightIn: number;
  pages: CreativePageAsset[];
  mode: "sandbox";
  isSample: true;
  spendMinor: 0;
  currency: "USD";
  productionVerdict: "NO-GO";
}

const DISCLOSURE_STATEMENT =
  "AI disclosure: Images generated with AI tools. Tools used: local procedural " +
  "sandbox generator (deterministic, owner-created line art; no paid generation). " +
  "All content was reviewed and curated by the publisher before publication.";

function circlePoints(cx: number, cy: number, r: number, segments = 36): Point[] {
  const points: Point[] = [];
  for (let i = 0; i < segments; i += 1) {
    const a = (i / segments) * Math.PI * 2;
    points.push({ x: round4(cx + Math.cos(a) * r), y: round4(cy + Math.sin(a) * r) });
  }
  return points;
}

function petalPoints(
  cx: number,
  cy: number,
  angle: number,
  length: number,
  width: number,
): Point[] {
  // Quadratic-bezier petal from center out along `angle` and back.
  const tip = { x: cx + Math.cos(angle) * length, y: cy + Math.sin(angle) * length };
  const perp = angle + Math.PI / 2;
  const ctrlA = {
    x: cx + Math.cos(angle) * length * 0.45 + Math.cos(perp) * width,
    y: cy + Math.sin(angle) * length * 0.45 + Math.sin(perp) * width,
  };
  const ctrlB = {
    x: cx + Math.cos(angle) * length * 0.45 - Math.cos(perp) * width,
    y: cy + Math.sin(angle) * length * 0.45 - Math.sin(perp) * width,
  };
  const quad = (p0: Point, p1: Point, p2: Point, t: number): Point => ({
    x: round4((1 - t) ** 2 * p0.x + 2 * (1 - t) * t * p1.x + t ** 2 * p2.x),
    y: round4((1 - t) ** 2 * p0.y + 2 * (1 - t) * t * p1.y + t ** 2 * p2.y),
  });
  const points: Point[] = [];
  const base = { x: cx, y: cy };
  for (let i = 0; i <= 10; i += 1) points.push(quad(base, ctrlA, tip, i / 10));
  for (let i = 1; i <= 10; i += 1) points.push(quad(tip, ctrlB, base, i / 10));
  return points;
}

function polygonPoints(
  cx: number,
  cy: number,
  r: number,
  sides: number,
  rotation: number,
): Point[] {
  const points: Point[] = [];
  for (let i = 0; i < sides; i += 1) {
    const a = rotation + (i / sides) * Math.PI * 2;
    points.push({ x: round4(cx + Math.cos(a) * r), y: round4(cy + Math.sin(a) * r) });
  }
  return points;
}

function wavePoints(
  x0: number,
  y0: number,
  width: number,
  amplitude: number,
  cycles: number,
  phase: number,
): Point[] {
  const points: Point[] = [];
  const segments = 40;
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    points.push({
      x: round4(x0 + t * width),
      y: round4(y0 + Math.sin(phase + t * cycles * Math.PI * 2) * amplitude),
    });
  }
  return points;
}

function clampToSafe(
  points: Point[],
  trimWidthIn: number,
  trimHeightIn: number,
): Point[] {
  const lo = ART_SAFE_MARGIN_IN;
  return points.map((p) => ({
    x: round4(Math.min(Math.max(p.x, lo), trimWidthIn - lo)),
    y: round4(Math.min(Math.max(p.y, lo), trimHeightIn - lo)),
  }));
}

function primitivePathData(primitive: LineArtPrimitive): string {
  const [first, ...rest] = primitive.points;
  if (!first) return "";
  const moves = rest.map((p) => `L${p.x.toFixed(4)} ${p.y.toFixed(4)}`).join(" ");
  return `M${first.x.toFixed(4)} ${first.y.toFixed(4)} ${moves}${primitive.closed ? " Z" : ""}`;
}

function strokeLengthIn(primitive: LineArtPrimitive): number {
  let length = 0;
  const pts = primitive.points;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1] as Point;
    const b = pts[i] as Point;
    length += Math.hypot(b.x - a.x, b.y - a.y);
  }
  if (primitive.closed && pts.length > 2) {
    const a = pts[pts.length - 1] as Point;
    const b = pts[0] as Point;
    length += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return length;
}

export interface GeneratePageInput {
  seed: string;
  theme: CreativeTheme;
  pageIndex: number;
  trimWidthIn?: number;
  trimHeightIn?: number;
  version?: number;
  previousSha256?: string | null;
}

/**
 * Generate one deterministic coloring-book page. Identical
 * (seed, theme, pageIndex, trim, version) always yields byte-identical SVG
 * and therefore an identical sha256.
 */
export function generateProceduralPage(input: GeneratePageInput): CreativePageAsset {
  const seed = assertNonEmpty(input.seed, "seed");
  if (!CREATIVE_THEMES.includes(input.theme)) {
    throw new ValidationError(
      `theme must be one of ${CREATIVE_THEMES.join(", ")}, got: ${String(input.theme)}`,
    );
  }
  if (!Number.isInteger(input.pageIndex) || input.pageIndex < 1) {
    throw new ValidationError("pageIndex must be a positive integer (1-based)");
  }
  const trimWidthIn = input.trimWidthIn ?? 8.5;
  const trimHeightIn = input.trimHeightIn ?? 11;
  const version = input.version ?? 1;
  const rand = seededPrng(`${seed}|${input.theme}|page:${input.pageIndex}|v${version}`);
  const strokeWidthPt = round4(2 + rand() * 1.2); // bold, coloring-friendly
  const layouts = ["mandala", "scatter", "frame", "columns"] as const;
  const layout = layouts[Math.floor(rand() * layouts.length)] as (typeof layouts)[number];
  const safeW = trimWidthIn - ART_SAFE_MARGIN_IN * 2;
  const safeH = trimHeightIn - ART_SAFE_MARGIN_IN * 2;
  const cx = ART_SAFE_MARGIN_IN + safeW * (0.35 + rand() * 0.3);
  const cy = ART_SAFE_MARGIN_IN + safeH * (0.35 + rand() * 0.3);
  const primitives: LineArtPrimitive[] = [];
  const add = (kind: PrimitiveKind, points: Point[], closed: boolean): void => {
    primitives.push({
      kind,
      points: clampToSafe(points, trimWidthIn, trimHeightIn),
      closed,
      strokeWidthPt,
      fill: "none",
    });
  };

  if (layout === "mandala" || input.theme === "mandala") {
    const rings = 3 + Math.floor(rand() * 3);
    const maxR = Math.min(safeW, safeH) * (0.3 + rand() * 0.16);
    for (let ring = 0; ring < rings; ring += 1) {
      const r = maxR * ((ring + 1) / rings);
      add("circle", circlePoints(cx, cy, r), true);
      const petals = 6 + Math.floor(rand() * 7);
      const offset = rand() * Math.PI;
      for (let i = 0; i < petals; i += 1) {
        add(
          "petal",
          petalPoints(cx, cy, offset + (i / petals) * Math.PI * 2, r, r * (0.18 + rand() * 0.14)),
          true,
        );
      }
    }
  } else if (layout === "scatter") {
    const count = 9 + Math.floor(rand() * 7);
    for (let i = 0; i < count; i += 1) {
      const x = ART_SAFE_MARGIN_IN + rand() * safeW;
      const y = ART_SAFE_MARGIN_IN + rand() * safeH;
      const r = 0.45 + rand() * 1.15;
      const pick = rand();
      if (input.theme === "ocean" && pick < 0.4) {
        add("wave", wavePoints(x - r, y, r * 2, 0.12 + rand() * 0.2, 2 + rand() * 2, rand() * 6), false);
      } else if (input.theme === "botanical" && pick < 0.55) {
        const petals = 5 + Math.floor(rand() * 4);
        for (let p = 0; p < petals; p += 1) {
          add("petal", petalPoints(x, y, (p / petals) * Math.PI * 2 + rand(), r, r * 0.32), true);
        }
        add("circle", circlePoints(x, y, r * 0.28), true);
      } else if (pick < 0.75) {
        add("polygon", polygonPoints(x, y, r, 3 + Math.floor(rand() * 6), rand() * Math.PI), true);
      } else {
        add("circle", circlePoints(x, y, r), true);
        add("circle", circlePoints(x, y, r * 0.55), true);
      }
    }
  } else if (layout === "frame") {
    const inset = ART_SAFE_MARGIN_IN + rand() * 0.3;
    add(
      "polygon",
      [
        { x: inset, y: inset },
        { x: trimWidthIn - inset, y: inset },
        { x: trimWidthIn - inset, y: trimHeightIn - inset },
        { x: inset, y: trimHeightIn - inset },
      ],
      true,
    );
    const along = 7 + Math.floor(rand() * 6);
    for (let i = 0; i < along; i += 1) {
      const t = i / (along - 1);
      const r = 0.28 + rand() * 0.3;
      add("circle", circlePoints(inset + t * (trimWidthIn - inset * 2), inset, r), true);
      add("circle", circlePoints(inset + t * (trimWidthIn - inset * 2), trimHeightIn - inset, r), true);
      add("polygon", polygonPoints(inset, inset + t * (trimHeightIn - inset * 2), r, 4, rand()), true);
      add(
        "polygon",
        polygonPoints(trimWidthIn - inset, inset + t * (trimHeightIn - inset * 2), r, 4, rand()),
        true,
      );
    }
    const innerR = Math.min(safeW, safeH) * (0.2 + rand() * 0.14);
    add("circle", circlePoints(cx, cy, innerR), true);
    const petals = 6 + Math.floor(rand() * 6);
    for (let i = 0; i < petals; i += 1) {
      add("petal", petalPoints(cx, cy, (i / petals) * Math.PI * 2, innerR, innerR * 0.3), true);
    }
  } else {
    // columns: vertical stacks of motifs, count/positions seeded per column
    const columns = 3 + Math.floor(rand() * 2);
    for (let c = 0; c < columns; c += 1) {
      const x = ART_SAFE_MARGIN_IN + ((c + 0.5) / columns) * safeW + (rand() - 0.5) * 0.4;
      const rows = 3 + Math.floor(rand() * 3);
      for (let row = 0; row < rows; row += 1) {
        const y = ART_SAFE_MARGIN_IN + ((row + 0.5) / rows) * safeH + (rand() - 0.5) * 0.5;
        const r = 0.5 + rand() * 0.8;
        if (input.theme === "ocean") {
          add("wave", wavePoints(x - r, y, r * 2, 0.15 + rand() * 0.18, 2 + rand() * 2, rand() * 6), false);
          add("circle", circlePoints(x, y - r * 0.7, r * 0.4), true);
        } else if (rand() < 0.5) {
          add("polygon", polygonPoints(x, y, r, 3 + Math.floor(rand() * 6), rand() * Math.PI), true);
        } else {
          add("circle", circlePoints(x, y, r), true);
          add("petal", petalPoints(x, y, rand() * Math.PI * 2, r, r * 0.35), true);
        }
      }
    }
  }

  // Seeded accent cluster: asymmetric detail so no two pages share a layout
  // silhouette (also keeps perceptual hashes well separated).
  const accents = 4 + Math.floor(rand() * 3);
  for (let i = 0; i < accents; i += 1) {
    const x = ART_SAFE_MARGIN_IN + rand() * safeW;
    const y = ART_SAFE_MARGIN_IN + rand() * safeH;
    const r = 0.22 + rand() * 0.4;
    if (rand() < 0.5) {
      add("polygon", polygonPoints(x, y, r, 3 + Math.floor(rand() * 5), rand() * Math.PI), true);
    } else {
      add("petal", petalPoints(x, y, rand() * Math.PI * 2, r * 1.6, r * 0.5), true);
    }
  }

  const allPoints = primitives.flatMap((p) => p.points);
  const boundsIn = {
    minX: round4(Math.min(...allPoints.map((p) => p.x))),
    minY: round4(Math.min(...allPoints.map((p) => p.y))),
    maxX: round4(Math.max(...allPoints.map((p) => p.x))),
    maxY: round4(Math.max(...allPoints.map((p) => p.y))),
  };
  const inkAreaIn2 = primitives.reduce(
    (sum, p) => sum + strokeLengthIn(p) * (p.strokeWidthPt / PT_PER_IN),
    0,
  );
  const inkCoverage = round4(inkAreaIn2 / (trimWidthIn * trimHeightIn));
  const svgPathData = primitives.map(primitivePathData).join(" ");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${trimWidthIn}in" height="${trimHeightIn}in" ` +
    `viewBox="0 0 ${trimWidthIn} ${trimHeightIn}">` +
    `<rect x="0" y="0" width="${trimWidthIn}" height="${trimHeightIn}" fill="#ffffff"/>` +
    `<path d="${svgPathData}" fill="none" stroke="#000000" ` +
    `stroke-width="${(strokeWidthPt / PT_PER_IN).toFixed(4)}" stroke-linecap="round"/></svg>`;
  const sha256 = sha256Hex(svg);
  return {
    assetId: `asset_${sha256.slice(0, 16)}`,
    pageIndex: input.pageIndex,
    version,
    previousSha256: input.previousSha256 ?? null,
    seed,
    theme: input.theme,
    layout,
    trimWidthIn,
    trimHeightIn,
    widthPx: Math.round(trimWidthIn * KDP_IMAGE_DPI_TARGET),
    heightPx: Math.round(trimHeightIn * KDP_IMAGE_DPI_TARGET),
    primitives,
    svgPathData,
    svg,
    boundsIn,
    inkCoverage,
    strokeWidthPt,
    strokeContrast: 1,
    metadata: {
      textElements: 0,
      watermark: false,
      label: `${input.theme} line art page ${input.pageIndex}`,
    },
    provenance: {
      provider: LOCAL_PROCEDURAL_PROVIDER,
      commercialRights: "owner_created",
      seed,
      theme: input.theme,
      generatorVersion: CREATIVE_PRODUCTION_VERSION,
      paidGeneration: false,
      spendMinor: 0,
      currency: "USD",
    },
    aiDisclosure: { required: true, statement: DISCLOSURE_STATEMENT },
    sha256,
    mode: "sandbox",
    isSample: true,
  };
}

export function generateColoringBook(input: {
  seed: string;
  theme: CreativeTheme;
  illustrationCount: number;
  trimWidthIn?: number;
  trimHeightIn?: number;
}): CreativeBook {
  const seed = assertNonEmpty(input.seed, "seed");
  if (!Number.isInteger(input.illustrationCount) || input.illustrationCount < 1) {
    throw new ValidationError("illustrationCount must be a positive integer");
  }
  const trimWidthIn = input.trimWidthIn ?? 8.5;
  const trimHeightIn = input.trimHeightIn ?? 11;
  const pages: CreativePageAsset[] = [];
  for (let i = 1; i <= input.illustrationCount; i += 1) {
    pages.push(
      generateProceduralPage({
        seed,
        theme: input.theme,
        pageIndex: i,
        trimWidthIn,
        trimHeightIn,
      }),
    );
  }
  return {
    bookId: `book_${sha256Hex(`${seed}|${input.theme}|${input.illustrationCount}`).slice(0, 16)}`,
    seed,
    theme: input.theme,
    version: 1,
    trimWidthIn,
    trimHeightIn,
    pages,
    mode: "sandbox",
    isSample: true,
    spendMinor: 0,
    currency: "USD",
    productionVerdict: "NO-GO",
  };
}

/**
 * Regenerate exactly one page (new seed salt and/or version bump). Every
 * other page is carried over unchanged — same sha256, same version.
 */
export function regenerateBookPage(
  book: CreativeBook,
  pageIndex: number,
  options?: { seed?: string },
): CreativeBook {
  const existing = book.pages.find((p) => p.pageIndex === pageIndex);
  if (!existing) {
    throw new ValidationError(`pageIndex ${pageIndex} not in book (1..${book.pages.length})`);
  }
  const replacement = generateProceduralPage({
    seed: options?.seed ?? `${existing.seed}:regen:v${existing.version + 1}`,
    theme: existing.theme,
    pageIndex,
    trimWidthIn: existing.trimWidthIn,
    trimHeightIn: existing.trimHeightIn,
    version: existing.version + 1,
    previousSha256: existing.sha256,
  });
  return {
    ...cloneRecord(book),
    version: book.version + 1,
    pages: book.pages.map((p) => (p.pageIndex === pageIndex ? replacement : cloneRecord(p))),
  };
}

// ---------------------------------------------------------------------------
// Visual QA
// ---------------------------------------------------------------------------

export interface PageQaResult {
  pageIndex: number;
  assetId: string;
  effectiveDpi: number;
  lineClarityScore: number;
  perceptualHash: string;
  reasons: string[];
  warnings: string[];
  passed: boolean;
}

export interface VisualQaReport {
  verdict: "pass" | "fail";
  passed: boolean;
  reasons: string[];
  warnings: string[];
  pages: PageQaResult[];
  duplicatePairs: Array<{ pages: [number, number]; hammingDistance: number }>;
  rulesVersion: string;
  mode: "sandbox";
  spendMinor: 0;
}

/**
 * 256-bit average hash over a deterministic 16x16 rasterization of the vector
 * primitives: stroke points are binned into grid cells, cell ink density is
 * compared against the mean density.
 */
export function perceptualHash(asset: CreativePageAsset): string {
  const grid = 16;
  const cells = new Array<number>(grid * grid).fill(0);
  for (const primitive of asset.primitives) {
    // Sample along each segment so long strokes register in every cell crossed.
    const pts = primitive.closed && primitive.points.length > 2
      ? [...primitive.points, primitive.points[0] as Point]
      : primitive.points;
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1] as Point;
      const b = pts[i] as Point;
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.05));
      for (let s = 0; s <= steps; s += 1) {
        const x = a.x + ((b.x - a.x) * s) / steps;
        const y = a.y + ((b.y - a.y) * s) / steps;
        const col = Math.min(grid - 1, Math.max(0, Math.floor((x / asset.trimWidthIn) * grid)));
        const row = Math.min(grid - 1, Math.max(0, Math.floor((y / asset.trimHeightIn) * grid)));
        cells[row * grid + col] = (cells[row * grid + col] as number) + 1;
      }
    }
  }
  const mean = cells.reduce((sum, v) => sum + v, 0) / cells.length;
  let bits = 0n;
  cells.forEach((value, index) => {
    if (value > mean) bits |= 1n << BigInt(grid * grid - 1 - index);
  });
  return bits.toString(16).padStart(64, "0");
}

export function hammingDistanceHex(a: string, b: string): number {
  let xor = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let distance = 0;
  while (xor > 0n) {
    distance += Number(xor & 1n);
    xor >>= 1n;
  }
  return distance;
}

const UNINTENDED_TEXT_PATTERN =
  /watermark|sample|draft|placeholder|lorem|do not (?:copy|print)|preview only/i;

export function runVisualQa(
  pages: CreativePageAsset[],
  options?: { safeMarginIn?: number; bleedIn?: number },
): VisualQaReport {
  const safeMarginIn = options?.safeMarginIn ?? ART_SAFE_MARGIN_IN;
  const bleedIn = options?.bleedIn ?? 0.125;
  const reasons: string[] = [];
  const warnings: string[] = [];
  if (pages.length === 0) reasons.push("no pages supplied for visual QA");

  const pageResults: PageQaResult[] = pages.map((asset) => {
    const pageReasons: string[] = [];
    const pageWarnings: string[] = [];
    const label = `page ${asset.pageIndex}`;

    // Effective DPI from pixel dims vs trim size.
    const effectiveDpi = Math.floor(
      Math.min(asset.widthPx / asset.trimWidthIn, asset.heightPx / asset.trimHeightIn),
    );
    if (effectiveDpi < KDP_IMAGE_DPI_MINIMUM) {
      pageReasons.push(
        `${label}: effective DPI ${effectiveDpi} below minimum ${KDP_IMAGE_DPI_MINIMUM} ` +
          `(${asset.widthPx}x${asset.heightPx}px at ${asset.trimWidthIn}x${asset.trimHeightIn}in trim)`,
      );
    } else if (effectiveDpi < KDP_IMAGE_DPI_TARGET) {
      pageWarnings.push(
        `${label}: effective DPI ${effectiveDpi} below print target ${KDP_IMAGE_DPI_TARGET}`,
      );
    }

    // Line clarity: stroke width in the bold-but-clean band, contrast, coverage.
    const widthScore =
      asset.strokeWidthPt >= 1.5 && asset.strokeWidthPt <= 4
        ? 1
        : asset.strokeWidthPt < 1.5
          ? Math.max(0, asset.strokeWidthPt / 1.5)
          : Math.max(0, 1 - (asset.strokeWidthPt - 4) / 4);
    const coverageScore =
      asset.inkCoverage >= 0.01 && asset.inkCoverage <= 0.4
        ? 1
        : asset.inkCoverage < 0.01
          ? asset.inkCoverage / 0.01
          : Math.max(0, 1 - (asset.inkCoverage - 0.4) / 0.4);
    const lineClarityScore = round4(
      widthScore * 0.4 + asset.strokeContrast * 0.3 + coverageScore * 0.3,
    );
    if (asset.strokeWidthPt < 1) {
      pageReasons.push(`${label}: stroke width ${asset.strokeWidthPt}pt too thin to print cleanly`);
    }
    if (asset.strokeContrast < 0.7) {
      pageReasons.push(`${label}: stroke contrast ${asset.strokeContrast} too low (grey/washed lines)`);
    }
    if (asset.inkCoverage < 0.005) {
      pageReasons.push(`${label}: ink coverage ${asset.inkCoverage} near-blank page`);
    }
    if (asset.inkCoverage > 0.45) {
      pageReasons.push(`${label}: ink coverage ${asset.inkCoverage} over-inked, shapes will muddy`);
    }
    if (lineClarityScore < 0.5) {
      pageReasons.push(`${label}: line-clarity score ${lineClarityScore} below 0.5`);
    }

    // Unintended text / watermark: metadata flags + pattern scan of the SVG.
    if (asset.metadata.textElements > 0 || /<text[\s>]/i.test(asset.svg)) {
      pageReasons.push(`${label}: unintended text element present in line art`);
    }
    if (
      asset.metadata.watermark ||
      UNINTENDED_TEXT_PATTERN.test(asset.metadata.label) ||
      UNINTENDED_TEXT_PATTERN.test(asset.svg)
    ) {
      pageReasons.push(`${label}: watermark/sample/draft marker detected`);
    }

    // Margin / bleed: art must stay inside the safe margin and never run
    // past trim+bleed.
    const b = asset.boundsIn;
    if (
      b.minX < safeMarginIn ||
      b.minY < safeMarginIn ||
      b.maxX > asset.trimWidthIn - safeMarginIn ||
      b.maxY > asset.trimHeightIn - safeMarginIn
    ) {
      pageReasons.push(
        `${label}: art bounds [${b.minX},${b.minY}]-[${b.maxX},${b.maxY}]in violate ` +
          `${safeMarginIn}in safe margin on ${asset.trimWidthIn}x${asset.trimHeightIn}in trim`,
      );
    }
    if (
      b.minX < -bleedIn ||
      b.minY < -bleedIn ||
      b.maxX > asset.trimWidthIn + bleedIn ||
      b.maxY > asset.trimHeightIn + bleedIn
    ) {
      pageReasons.push(`${label}: art extends beyond trim+bleed (${bleedIn}in)`);
    }

    // Provenance / disclosure must ride with every asset.
    if (asset.provenance.provider !== LOCAL_PROCEDURAL_PROVIDER) {
      pageReasons.push(`${label}: provenance provider is not ${LOCAL_PROCEDURAL_PROVIDER}`);
    }
    if (!asset.aiDisclosure.required || !asset.aiDisclosure.statement.trim()) {
      pageReasons.push(`${label}: AI disclosure missing on asset`);
    }
    if (asset.sha256 !== sha256Hex(asset.svg)) {
      pageReasons.push(`${label}: asset sha256 does not match its SVG bytes`);
    }

    return {
      pageIndex: asset.pageIndex,
      assetId: asset.assetId,
      effectiveDpi,
      lineClarityScore,
      perceptualHash: perceptualHash(asset),
      reasons: pageReasons,
      warnings: pageWarnings,
      passed: pageReasons.length === 0,
    };
  });

  // Near-duplicate detection across the book.
  const duplicatePairs: VisualQaReport["duplicatePairs"] = [];
  for (let i = 0; i < pageResults.length; i += 1) {
    for (let j = i + 1; j < pageResults.length; j += 1) {
      const a = pageResults[i] as PageQaResult;
      const b = pageResults[j] as PageQaResult;
      const distance = hammingDistanceHex(a.perceptualHash, b.perceptualHash);
      if (distance <= NEAR_DUPLICATE_MAX_HAMMING) {
        duplicatePairs.push({ pages: [a.pageIndex, b.pageIndex], hammingDistance: distance });
        reasons.push(
          `pages ${a.pageIndex} and ${b.pageIndex} are near-duplicates ` +
            `(perceptual-hash hamming distance ${distance} <= ${NEAR_DUPLICATE_MAX_HAMMING})`,
        );
      }
    }
  }

  for (const result of pageResults) {
    reasons.push(...result.reasons);
    warnings.push(...result.warnings);
  }
  const passed = reasons.length === 0;
  return {
    verdict: passed ? "pass" : "fail",
    passed,
    reasons,
    warnings,
    pages: pageResults,
    duplicatePairs,
    rulesVersion: CREATIVE_PRODUCTION_VERSION,
    mode: "sandbox",
    spendMinor: 0,
  };
}

// ---------------------------------------------------------------------------
// Hand-rolled PDF 1.4 writer (no new dependencies, deterministic bytes)
// ---------------------------------------------------------------------------

interface PdfPageSpec {
  widthPt: number;
  heightPt: number;
  trimBoxPt?: [number, number, number, number];
  bleedBoxPt?: [number, number, number, number];
  content: string;
  usesFont: boolean;
}

function escapePdfText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function assemblePdf(pages: PdfPageSpec[]): Buffer {
  // Object layout: 1=Catalog, 2=Pages, 3=Helvetica font, then per page
  // (Page, Contents) pairs.
  const objects: string[] = [];
  const pageObjectNumbers = pages.map((_, i) => 4 + i * 2);
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(
    `<< /Type /Pages /Kids [${pageObjectNumbers.map((n) => `${n} 0 R`).join(" ")}] ` +
      `/Count ${pages.length} >>`,
  );
  objects.push(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  );
  pages.forEach((page, i) => {
    const contentNumber = 5 + i * 2;
    const box = (values: [number, number, number, number]): string =>
      `[${values.map((v) => v.toFixed(2)).join(" ")}]`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox ${box([0, 0, page.widthPt, page.heightPt])}` +
        (page.trimBoxPt ? ` /TrimBox ${box(page.trimBoxPt)}` : "") +
        (page.bleedBoxPt ? ` /BleedBox ${box(page.bleedBoxPt)}` : "") +
        ` /Resources << ${page.usesFont ? "/Font << /F1 3 0 R >> " : ""}>> ` +
        `/Contents ${contentNumber} 0 R >>`,
    );
    const stream = page.content;
    objects.push(
      `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
    );
  });

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets: number[] = [];
  let length = chunks[0]?.byteLength ?? 0;
  objects.forEach((body, index) => {
    offsets.push(length);
    const chunk = Buffer.from(`${index + 1} 0 obj\n${body}\nendobj\n`, "latin1");
    chunks.push(chunk);
    length += chunk.byteLength;
  });
  const xrefStart = length;
  const xref =
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(chunks);
}

function textLine(xPt: number, yPt: number, sizePt: number, text: string): string {
  return (
    `BT /F1 ${sizePt} Tf 1 0 0 1 ${xPt.toFixed(2)} ${yPt.toFixed(2)} Tm ` +
    `(${escapePdfText(text)}) Tj ET`
  );
}

/** Convert one asset's primitives to PDF stroke operators. */
function assetContentStream(
  asset: CreativePageAsset,
  pageHeightPt: number,
  xOffsetPt: number,
  yOffsetPt: number,
  comment: string,
): string {
  const lines: string[] = [`% ${comment}`, "0 G", "1 J", "1 j"];
  for (const primitive of asset.primitives) {
    lines.push(`${primitive.strokeWidthPt.toFixed(2)} w`);
    primitive.points.forEach((point, index) => {
      const x = xOffsetPt + point.x * PT_PER_IN;
      const y = pageHeightPt - yOffsetPt - point.y * PT_PER_IN;
      lines.push(`${x.toFixed(2)} ${y.toFixed(2)} ${index === 0 ? "m" : "l"}`);
    });
    lines.push(primitive.closed ? "h S" : "S");
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Pilot book PDF + package manifest
// ---------------------------------------------------------------------------

export interface PilotBookInput {
  seed: string;
  theme: CreativeTheme;
  title: string;
  authorName: string;
  specs?: Partial<BookSpecs>;
}

export interface PilotPackageManifest {
  packageId: string;
  generatedAt: string | null;
  mode: "sandbox";
  /** KDP upload is always manual; this engine never publishes. */
  manual_required: true;
  status: "blocked_pending_owner_approval" | "ready_for_manual_upload";
  publishingBlocked: boolean;
  blockers: string[];
  note: string;
  title: string;
  authorName: string;
  seed: string;
  theme: CreativeTheme;
  bookVersion: number;
  specs: BookSpecs;
  preflight: PreflightResult;
  qa: { verdict: "pass" | "fail"; reasons: string[]; warnings: string[]; duplicatePairs: VisualQaReport["duplicatePairs"] };
  aiDisclosure: AiDisclosure;
  files: Array<{
    role: "interior_pdf" | "cover_pdf";
    filename: string;
    sha256: string;
    sizeBytes: number;
    verification: KdpFileVerification;
  }>;
  assets: Array<{ pageIndex: number; version: number; sha256: string; assetId: string }>;
  ownerApproval: { approvedBy: string; reference: string } | null;
  spendMinor: 0;
  currency: "USD";
  revenueMinor: 0;
  productionVerdict: "NO-GO";
  manifestSha256: string;
}

export interface PilotPackage {
  manifest: PilotPackageManifest;
  interiorPdf: Buffer;
  coverPdf: Buffer;
  qa: VisualQaReport;
  book: CreativeBook;
}

function buildInteriorPdf(
  book: CreativeBook,
  specs: BookSpecs,
  preflight: PreflightResult,
  title: string,
  authorName: string,
  disclosure: AiDisclosure,
): Buffer {
  const widthPt = preflight.interiorPageWidthIn * PT_PER_IN;
  const heightPt = preflight.interiorPageHeightIn * PT_PER_IN;
  const bleedPt = preflight.bleedIn * PT_PER_IN;
  const pages: PdfPageSpec[] = [];
  const push = (content: string, usesFont: boolean): void => {
    const pageNo = pages.length + 1;
    // Bleed sits on the outside edge: recto (odd) gutter is left, so trim
    // starts at x=0; verso (even) trim starts after the bleed strip.
    const trimX = pageNo % 2 === 1 ? 0 : bleedPt;
    pages.push({
      widthPt,
      heightPt,
      trimBoxPt: [
        trimX,
        bleedPt,
        trimX + specs.trimWidthIn * PT_PER_IN,
        bleedPt + specs.trimHeightIn * PT_PER_IN,
      ],
      bleedBoxPt: [0, 0, widthPt, heightPt],
      content,
      usesFont,
    });
  };

  // Front matter: title (p1, recto) + copyright/disclosure (p2, verso).
  push(
    [
      textLine(1.25 * PT_PER_IN, heightPt - 2.2 * PT_PER_IN, 28, title),
      textLine(1.25 * PT_PER_IN, heightPt - 2.9 * PT_PER_IN, 14, `by ${authorName}`),
      textLine(1.25 * PT_PER_IN, heightPt - 3.6 * PT_PER_IN, 12, "A coloring book"),
    ].join("\n"),
    true,
  );
  push(
    [
      textLine(0.85 * PT_PER_IN, heightPt - 1.6 * PT_PER_IN, 12, `Copyright ${authorName}`),
      textLine(0.85 * PT_PER_IN, heightPt - 2.1 * PT_PER_IN, 10, "All rights reserved."),
      textLine(0.85 * PT_PER_IN, heightPt - 2.8 * PT_PER_IN, 10, disclosure.statement.slice(0, 92)),
      textLine(0.85 * PT_PER_IN, heightPt - 3.15 * PT_PER_IN, 10, disclosure.statement.slice(92, 184)),
      textLine(0.85 * PT_PER_IN, heightPt - 3.5 * PT_PER_IN, 10, disclosure.statement.slice(184, 276)),
    ].join("\n"),
    true,
  );

  for (const asset of book.pages) {
    const pageNo = pages.length + 1;
    const xOffsetPt = pageNo % 2 === 1 ? 0 : bleedPt;
    push(
      assetContentStream(asset, heightPt, xOffsetPt, bleedPt, `art-${asset.sha256.slice(0, 12)}`),
      false,
    );
    if (specs.singleSided) push("", false); // blank back prevents bleed-through
  }

  // Closing filler to reach the spec page count: a notes page (odd) plus its
  // blank back when single-sided. Layouts that cannot land blanks on even
  // pages fail closed instead of emitting an invalid interior.
  while (pages.length < specs.pageCount) {
    const pageNo = pages.length + 1;
    if (pageNo % 2 === 0) {
      throw new ValidationError(
        `Interior layout cannot fill ${specs.pageCount} pages with blanks only on even ` +
          `pages (stuck at page ${pageNo}); adjust illustrationCount/pageCount`,
      );
    }
    push(
      [
        textLine(1.25 * PT_PER_IN, heightPt - 1.8 * PT_PER_IN, 16, "Notes"),
        textLine(1.25 * PT_PER_IN, heightPt - 2.5 * PT_PER_IN, 11, "Sketch your favorite patterns here."),
      ].join("\n"),
      true,
    );
    if (pages.length < specs.pageCount) push("", false);
  }
  if (pages.length !== specs.pageCount) {
    throw new ValidationError(
      `Interior layout produced ${pages.length} pages, spec requires ${specs.pageCount}; ` +
        "adjust illustrationCount/pageCount",
    );
  }
  return assemblePdf(pages);
}

function buildCoverPdf(
  book: CreativeBook,
  specs: BookSpecs,
  preflight: PreflightResult,
  title: string,
  authorName: string,
): Buffer {
  const widthPt = preflight.coverWidthIn * PT_PER_IN;
  const heightPt = preflight.coverHeightIn * PT_PER_IN;
  const bleedPt = preflight.bleedIn * PT_PER_IN;
  const trimWPt = specs.trimWidthIn * PT_PER_IN;
  const spinePt = preflight.spineWidthIn * PT_PER_IN;
  const backX = bleedPt;
  const spineX = backX + trimWPt;
  const frontX = spineX + spinePt;
  const lines: string[] = ["% cover-wrap back-spine-front", "0 G", "2 w"];
  const rect = (x: number, y: number, w: number, h: number): void => {
    lines.push(
      `${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`,
    );
  };
  // Panel guides: back, spine (blank: under 79 pages spine text is barred),
  // front. Plus a blank barcode box on the back cover where KDP prints it.
  rect(backX, bleedPt, trimWPt, specs.trimHeightIn * PT_PER_IN);
  rect(spineX, bleedPt, spinePt, specs.trimHeightIn * PT_PER_IN);
  rect(frontX, bleedPt, trimWPt, specs.trimHeightIn * PT_PER_IN);
  rect(backX + trimWPt - 2.2 * PT_PER_IN, bleedPt + 0.35 * PT_PER_IN, 1.9 * PT_PER_IN, 1.2 * PT_PER_IN);
  // Front-cover motif: reuse the first page's line art, scaled into the panel.
  const motif = book.pages[0];
  if (motif) {
    const scale = 0.62;
    const motifWidthPt = motif.trimWidthIn * PT_PER_IN * scale;
    const xOffset = frontX + (trimWPt - motifWidthPt) / 2;
    const yTop = heightPt - bleedPt - 3.4 * PT_PER_IN;
    for (const primitive of motif.primitives) {
      lines.push(`${primitive.strokeWidthPt.toFixed(2)} w`);
      primitive.points.forEach((point, index) => {
        const x = xOffset + point.x * PT_PER_IN * scale;
        const y = yTop - point.y * PT_PER_IN * scale;
        lines.push(`${x.toFixed(2)} ${y.toFixed(2)} ${index === 0 ? "m" : "l"}`);
      });
      lines.push(primitive.closed ? "h S" : "S");
    }
  }
  lines.push(
    textLine(frontX + 0.8 * PT_PER_IN, heightPt - bleedPt - 1.5 * PT_PER_IN, 30, title),
    textLine(frontX + 0.8 * PT_PER_IN, heightPt - bleedPt - 2.2 * PT_PER_IN, 15, `by ${authorName}`),
    textLine(backX + 0.8 * PT_PER_IN, heightPt - bleedPt - 1.8 * PT_PER_IN, 13, title),
    textLine(
      backX + 0.8 * PT_PER_IN,
      heightPt - bleedPt - 2.5 * PT_PER_IN,
      11,
      "Bold, relaxing line art to color.",
    ),
  );
  return assemblePdf([{ widthPt, heightPt, content: lines.join("\n"), usesFont: true }]);
}

/**
 * Build the complete pilot package: procedural pages -> visual QA -> real
 * interior/cover PDF bytes -> byte-level KDP verification -> manifest.
 *
 * Fail-closed gates, in order: missing AI disclosure, failed visual QA, and
 * failed PDF verification all throw `PolicyBlockedError`. Without explicit
 * owner approval the manifest is still produced for review but publishing
 * stays blocked; with approval it is only `ready_for_manual_upload` —
 * `manual_required` is always true and nothing is published here.
 */
export function buildPilotPackage(input: {
  book: CreativeBook;
  title: string;
  authorName: string;
  specs?: Partial<BookSpecs>;
  /** Required: packaging without an AI disclosure is blocked. */
  aiDisclosure?: AiDisclosure | null;
  ownerApproval?: { approvedBy: string; reference: string } | null;
  now?: Date;
}): PilotPackage {
  const title = assertNonEmpty(input.title, "title");
  const authorName = assertNonEmpty(input.authorName, "authorName");
  if (!input.aiDisclosure || !input.aiDisclosure.statement.trim()) {
    throw new PolicyBlockedError(
      "Pilot package blocked: AI disclosure is required before packaging " +
        "(procedurally generated imagery must be disclosed to KDP)",
      "APPROVAL_REQUIRED",
      403,
    );
  }
  const disclosure = input.aiDisclosure;
  const specs = resolveBookSpecs({
    trimWidthIn: input.book.trimWidthIn,
    trimHeightIn: input.book.trimHeightIn,
    illustrationCount: input.book.pages.length,
    singleSided: true,
    bleed: true,
    ...input.specs,
  });
  const preflight = runPrintPreflight(specs);
  if (!preflight.passed) {
    throw new PolicyBlockedError(
      `Pilot package blocked: print preflight failed: ${preflight.errors.join("; ")}`,
      "APPROVAL_REQUIRED",
      403,
    );
  }

  const qa = runVisualQa(input.book.pages, { bleedIn: preflight.bleedIn });
  if (!qa.passed) {
    throw new PolicyBlockedError(
      `Pilot package blocked: visual QA failed: ${qa.reasons.join("; ")}`,
      "APPROVAL_REQUIRED",
      403,
      { qaReasons: qa.reasons },
    );
  }

  const interiorPdf = buildInteriorPdf(input.book, specs, preflight, title, authorName, disclosure);
  const coverPdf = buildCoverPdf(input.book, specs, preflight, title, authorName);
  const verify = (
    role: "interior_pdf" | "cover_pdf",
    filename: string,
    bytes: Buffer,
    expectedWidthIn: number,
    expectedHeightIn: number,
  ): KdpFileVerification =>
    verifyKdpPdf({
      role,
      filename,
      bytes,
      ...(role === "interior_pdf" ? { expectedPageCount: specs.pageCount } : {}),
      expectedWidthIn,
      expectedHeightIn,
      trimWidthIn: specs.trimWidthIn,
      trimHeightIn: specs.trimHeightIn,
      bleedIn: preflight.bleedIn,
      gutterMarginIn: preflight.gutterMarginIn,
      outsideMarginMinIn: preflight.outsideMarginMinIn,
      topBottomMarginMinIn: preflight.topBottomMarginMinIn,
      singleSided: specs.singleSided,
    });
  const interiorVerification = verify(
    "interior_pdf",
    "interior.pdf",
    interiorPdf,
    preflight.interiorPageWidthIn,
    preflight.interiorPageHeightIn,
  );
  const coverVerification = verify(
    "cover_pdf",
    "cover.pdf",
    coverPdf,
    preflight.coverWidthIn,
    preflight.coverHeightIn,
  );
  const verificationErrors = [
    ...interiorVerification.errors.map((e) => `interior_pdf: ${e}`),
    ...coverVerification.errors.map((e) => `cover_pdf: ${e}`),
  ];
  if (verificationErrors.length > 0) {
    throw new PolicyBlockedError(
      `Pilot package blocked: PDF byte verification failed: ${verificationErrors.join("; ")}`,
      "APPROVAL_REQUIRED",
      403,
      { verificationErrors },
    );
  }

  const ownerApproval = input.ownerApproval
    ? {
        approvedBy: assertNonEmpty(input.ownerApproval.approvedBy, "ownerApproval.approvedBy"),
        reference: assertNonEmpty(input.ownerApproval.reference, "ownerApproval.reference"),
      }
    : null;
  const blockers = ownerApproval
    ? []
    : ["explicit owner approval required before any KDP upload"];
  const manifestWithoutHash: Omit<PilotPackageManifest, "manifestSha256"> = {
    packageId: `pkg_${sha256Hex(`${input.book.bookId}|v${input.book.version}|${interiorVerification.sha256}`).slice(0, 16)}`,
    generatedAt: input.now ? input.now.toISOString() : null,
    mode: "sandbox",
    manual_required: true,
    status: ownerApproval ? "ready_for_manual_upload" : "blocked_pending_owner_approval",
    publishingBlocked: !ownerApproval,
    blockers,
    note:
      "KDP has no public publishing API: the owner uploads interior.pdf and cover.pdf " +
      "manually in the KDP dashboard, answers the AI-content disclosure with the statement " +
      "in this manifest, orders a physical proof, and only then approves for sale. " +
      "Nothing is published by this engine. Sandbox pilot: production NO-GO, USD 0 spent, USD 0 revenue.",
    title,
    authorName,
    seed: input.book.seed,
    theme: input.book.theme,
    bookVersion: input.book.version,
    specs,
    preflight,
    qa: {
      verdict: qa.verdict,
      reasons: qa.reasons,
      warnings: qa.warnings,
      duplicatePairs: qa.duplicatePairs,
    },
    aiDisclosure: disclosure,
    files: [
      {
        role: "interior_pdf",
        filename: "interior.pdf",
        sha256: interiorVerification.sha256,
        sizeBytes: interiorPdf.byteLength,
        verification: interiorVerification,
      },
      {
        role: "cover_pdf",
        filename: "cover.pdf",
        sha256: coverVerification.sha256,
        sizeBytes: coverPdf.byteLength,
        verification: coverVerification,
      },
    ],
    assets: input.book.pages.map((p) => ({
      pageIndex: p.pageIndex,
      version: p.version,
      sha256: p.sha256,
      assetId: p.assetId,
    })),
    ownerApproval,
    spendMinor: 0,
    currency: "USD",
    revenueMinor: 0,
    productionVerdict: "NO-GO",
  };
  const manifest: PilotPackageManifest = {
    ...manifestWithoutHash,
    manifestSha256: sha256Hex(JSON.stringify(manifestWithoutHash)),
  };
  return { manifest, interiorPdf, coverPdf, qa, book: input.book };
}

/** Convenience: generate the book, disclose, and package it in one call. */
export function generatePilotBookPackage(
  input: PilotBookInput & {
    ownerApproval?: { approvedBy: string; reference: string } | null;
    now?: Date;
  },
): PilotPackage {
  const specs = resolveBookSpecs({
    illustrationCount: 10,
    singleSided: true,
    bleed: true,
    ...input.specs,
  });
  const book = generateColoringBook({
    seed: input.seed,
    theme: input.theme,
    illustrationCount: specs.illustrationCount,
    trimWidthIn: specs.trimWidthIn,
    trimHeightIn: specs.trimHeightIn,
  });
  const aiDisclosure = generateAiDisclosure({
    text: "none",
    images: "ai_generated",
    translations: "none",
    tools: ["local procedural sandbox generator (deterministic, owner-created)"],
  });
  return buildPilotPackage({
    book,
    title: input.title,
    authorName: input.authorName,
    specs,
    aiDisclosure,
    ownerApproval: input.ownerApproval ?? null,
    ...(input.now ? { now: input.now } : {}),
  });
}
