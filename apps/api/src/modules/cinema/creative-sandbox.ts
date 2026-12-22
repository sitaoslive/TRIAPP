import { createHash } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";
import { ValidationError } from "../../errors/app-error.js";
import {
  TRINITY_BRAND_PROFILE,
  validateBrandUsage,
  type BrandProfile,
  type BrandUsage,
} from "./brand-tokens.js";
import {
  evaluateCreativeQa,
  type CreativeQaInput,
  type CreativeQaReport,
  type CriticalDefect,
} from "./creative-qa.js";

/**
 * Layer 8 — deterministic local creative sandbox pipeline (blueprint §10).
 *
 * Generates ORIGINAL draft assets locally in pure TypeScript (SVG master +
 * PNG raster encoded byte-by-byte): no external APIs, no paid generation,
 * no publishing. Every output is labeled DRAFT/SYNTHETIC. The §10.2 rubric
 * (creative-qa.ts) and brand tokens (brand-tokens.ts) are reused as the
 * fail-closed gates; a package manifest is produced only when QA passes.
 * A rubric score is an engineering target output, never a quality claim;
 * taste calibration against an owner gold set remains an owner gate.
 */

export const CREATIVE_SANDBOX_VERSION = "creative-sandbox-v1-20261222";

const sha256Hex = (bytes: Buffer | string): string =>
  createHash("sha256").update(bytes).digest("hex");

/** Deterministic PRNG (mulberry32) so identical briefs yield identical bytes. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedFrom(text: string): number {
  const digest = createHash("sha256").update(text).digest();
  return digest.readUInt32BE(0);
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

export function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.byteLength, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([length, typeBytes, data, crc]);
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.replace("#", "");
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

export interface CreativeBrief {
  /** Original working title rendered on the draft. */
  title: string;
  subtitle: string;
  /** Canvas size; defaults to 1080x1080 (1:1 social master). */
  widthPx?: number;
  heightPx?: number;
  /** Brand profile whose tokens constrain the draft (default Trinity). */
  brandProfile?: BrandProfile;
  /**
   * Explicit colour overrides. Off-palette values are NOT silently fixed:
   * they flow into brand validation and fail QA closed (negative proof).
   */
  colorOverrides?: { background?: string; accent?: string; foreground?: string };
}

export interface GeneratedAsset {
  filename: string;
  format: "svg" | "png";
  bytes: Buffer;
  sha256: string;
  sizeBytes: number;
  widthPx: number;
  heightPx: number;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface Palette {
  background: string;
  panel: string;
  accent: string;
  foreground: string;
  muted: string;
  headlineFont: string;
  bodyFont: string;
}

function paletteFor(brief: CreativeBrief): Palette {
  const profile = brief.brandProfile ?? TRINITY_BRAND_PROFILE;
  const [first, second, third, fourth, fifth] = profile.colors;
  return {
    background: brief.colorOverrides?.background ?? first ?? "#000000",
    panel: second ?? first ?? "#161616",
    accent: brief.colorOverrides?.accent ?? third ?? "#FF6A00",
    foreground: brief.colorOverrides?.foreground ?? fourth ?? "#F4F3EF",
    muted: fifth ?? fourth ?? "#B3B3B3",
    headlineFont: profile.fonts[0] ?? "Archivo",
    bodyFont: profile.fonts[1] ?? profile.fonts[0] ?? "Inter",
  };
}

/** Deterministic decorative ring layout shared by SVG and PNG renderers. */
function ringLayout(brief: CreativeBrief, width: number, height: number) {
  const random = mulberry32(seedFrom(`${brief.title}|${brief.subtitle}|${width}x${height}`));
  return Array.from({ length: 7 }, (_, index) => ({
    cx: Math.round(width * (0.55 + random() * 0.4)),
    cy: Math.round(height * (0.08 + random() * 0.5)),
    r: Math.round(Math.min(width, height) * (0.05 + random() * 0.16)),
    opacity: Number((0.18 + index * 0.09).toFixed(2)),
  }));
}

export function generateDraftSvg(brief: CreativeBrief): GeneratedAsset {
  const width = brief.widthPx ?? 1080;
  const height = brief.heightPx ?? 1080;
  if (!brief.title.trim() || !brief.subtitle.trim()) {
    throw new ValidationError("creative sandbox brief requires title and subtitle");
  }
  if (width < 64 || height < 64 || width > 8192 || height > 8192) {
    throw new ValidationError(`creative sandbox canvas ${width}x${height} outside [64, 8192]`);
  }
  const palette = paletteFor(brief);
  const rings = ringLayout(brief, width, height)
    .map(
      (ring) =>
        `  <circle cx="${ring.cx}" cy="${ring.cy}" r="${ring.r}" fill="none" ` +
        `stroke="${palette.accent}" stroke-width="${Math.max(2, Math.round(width / 180))}" opacity="${ring.opacity}"/>`,
    )
    .join("\n");
  const margin = Math.round(width * 0.08);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <!-- ${CREATIVE_SANDBOX_VERSION} DRAFT SYNTHETIC original local generation; not published -->`,
    `  <rect width="${width}" height="${height}" fill="${palette.background}"/>`,
    `  <rect x="${margin}" y="${Math.round(height * 0.62)}" width="${width - margin * 2}" height="${Math.round(height * 0.3)}" fill="${palette.panel}"/>`,
    rings,
    `  <rect x="${margin}" y="${Math.round(height * 0.58)}" width="${Math.round(width * 0.16)}" height="${Math.max(4, Math.round(height / 160))}" fill="${palette.accent}"/>`,
    `  <text x="${margin}" y="${Math.round(height * 0.72)}" font-family="${escapeXml(palette.headlineFont)}" font-size="${Math.round(width / 11)}" font-weight="800" fill="${palette.foreground}">${escapeXml(brief.title.trim())}</text>`,
    `  <text x="${margin}" y="${Math.round(height * 0.8)}" font-family="${escapeXml(palette.bodyFont)}" font-size="${Math.round(width / 28)}" fill="${palette.muted}">${escapeXml(brief.subtitle.trim())}</text>`,
    `  <text x="${margin}" y="${Math.round(height * 0.9)}" font-family="${escapeXml(palette.bodyFont)}" font-size="${Math.round(width / 36)}" fill="${palette.accent}">DRAFT - SYNTHETIC - NOT PUBLISHED</text>`,
    "</svg>",
    "",
  ].join("\n");
  const bytes = Buffer.from(svg, "utf8");
  return {
    filename: "draft-master.svg",
    format: "svg",
    bytes,
    sha256: sha256Hex(bytes),
    sizeBytes: bytes.byteLength,
    widthPx: width,
    heightPx: height,
  };
}

/** Pure-TS PNG encoder: RGBA, filter-0 rows, zlib deflate. Deterministic. */
export function generateDraftPng(brief: CreativeBrief): GeneratedAsset {
  const width = brief.widthPx ?? 1080;
  const height = brief.heightPx ?? 1080;
  if (width < 64 || height < 64 || width > 4096 || height > 4096) {
    throw new ValidationError(`creative sandbox PNG canvas ${width}x${height} outside [64, 4096]`);
  }
  const palette = paletteFor(brief);
  const background = hexToRgb(palette.background);
  const panel = hexToRgb(palette.panel);
  const accent = hexToRgb(palette.accent);
  const rings = ringLayout(brief, width, height);
  const margin = Math.round(width * 0.08);
  const panelTop = Math.round(height * 0.62);
  const panelBottom = Math.round(height * 0.92);
  const barTop = Math.round(height * 0.58);
  const barBottom = barTop + Math.max(4, Math.round(height / 160));
  const barRight = margin + Math.round(width * 0.16);
  const ringStroke = Math.max(2, Math.round(width / 180));

  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < width; x += 1) {
      let [r, g, b] = background;
      if (x >= margin && x < width - margin && y >= panelTop && y < panelBottom) {
        [r, g, b] = panel;
      }
      for (const ring of rings) {
        const distance = Math.hypot(x - ring.cx, y - ring.cy);
        if (Math.abs(distance - ring.r) <= ringStroke / 2) {
          r = Math.round(r + (accent[0] - r) * ring.opacity);
          g = Math.round(g + (accent[1] - g) * ring.opacity);
          b = Math.round(b + (accent[2] - b) * ring.opacity);
        }
      }
      if (x >= margin && x < barRight && y >= barTop && y < barBottom) {
        [r, g, b] = accent;
      }
      const offset = rowStart + 1 + x * 4;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  const bytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return {
    filename: "draft-master.png",
    format: "png",
    bytes,
    sha256: sha256Hex(bytes),
    sizeBytes: bytes.byteLength,
    widthPx: width,
    heightPx: height,
  };
}

export interface AssetInspection {
  format: "svg" | "png";
  decodable: boolean;
  widthPx: number | null;
  heightPx: number | null;
  sha256: string;
  errors: string[];
}

/** Decode-check actual bytes (never trust the claimed format/hash). */
export function inspectAssetBytes(
  format: "svg" | "png",
  bytes: Buffer,
  expectedSha256?: string,
): AssetInspection {
  const errors: string[] = [];
  const sha256 = sha256Hex(bytes);
  if (expectedSha256 && expectedSha256.toLowerCase() !== sha256) {
    errors.push(`sha256 mismatch: claimed ${expectedSha256.toLowerCase()} != computed ${sha256}`);
  }
  if (format === "svg") {
    const text = bytes.toString("utf8");
    const root = /<svg[^>]*\bwidth="(\d+)"[^>]*\bheight="(\d+)"/.exec(text);
    if (!root) errors.push("SVG root with numeric width/height not found");
    if (!text.includes("</svg>")) errors.push("SVG is truncated (missing </svg>)");
    return {
      format,
      decodable: errors.length === 0,
      widthPx: root ? Number(root[1]) : null,
      heightPx: root ? Number(root[2]) : null,
      sha256,
      errors,
    };
  }
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.byteLength < 8 || signature.some((byte, i) => bytes[i] !== byte)) {
    errors.push("PNG signature missing or corrupted");
    return { format, decodable: false, widthPx: null, heightPx: null, sha256, errors };
  }
  let widthPx: number | null = null;
  let heightPx: number | null = null;
  const idat: Buffer[] = [];
  let offset = 8;
  let sawIend = false;
  while (offset + 12 <= bytes.byteLength) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.byteLength) {
      errors.push(`PNG chunk ${type} overruns file (truncated)`);
      break;
    }
    const storedCrc = bytes.readUInt32BE(dataEnd);
    const computedCrc = crc32(bytes.subarray(offset + 4, dataEnd));
    if (storedCrc !== computedCrc) errors.push(`PNG chunk ${type} CRC mismatch (corrupted bytes)`);
    if (type === "IHDR" && length >= 13) {
      widthPx = bytes.readUInt32BE(dataStart);
      heightPx = bytes.readUInt32BE(dataStart + 4);
    }
    if (type === "IDAT") idat.push(bytes.subarray(dataStart, dataEnd));
    if (type === "IEND") sawIend = true;
    offset = dataEnd + 4;
  }
  if (!sawIend) errors.push("PNG missing IEND chunk (truncated)");
  if (widthPx !== null && heightPx !== null && idat.length > 0) {
    try {
      const inflated = inflateSync(Buffer.concat(idat));
      const expected = heightPx * (1 + widthPx * 4);
      if (inflated.byteLength !== expected) {
        errors.push(`PNG pixel data ${inflated.byteLength} bytes != expected ${expected} for ${widthPx}x${heightPx} RGBA`);
      }
    } catch {
      errors.push("PNG IDAT does not inflate (corrupted pixel data)");
    }
  } else if (idat.length === 0) {
    errors.push("PNG has no IDAT pixel data");
  }
  return { format, decodable: errors.length === 0, widthPx, heightPx, sha256, errors };
}

/** Extract actually-used colours/fonts from generated SVG bytes. */
export function extractSvgBrandUsage(svgBytes: Buffer): BrandUsage {
  const text = svgBytes.toString("utf8");
  const colors = new Set<string>();
  for (const match of text.matchAll(/(?:fill|stroke)="(#[0-9a-fA-F]{3,8})"/g)) {
    if (match[1]) colors.add(match[1].toUpperCase());
  }
  const fonts = new Set<string>();
  for (const match of text.matchAll(/font-family="([^"]+)"/g)) {
    if (match[1]) fonts.add(match[1]);
  }
  return { colorsUsed: [...colors], fontsUsed: [...fonts] };
}

export interface CreativeSandboxInput {
  brief: CreativeBrief;
  producerId: string;
  evaluatorId: string;
  evaluatorVersion: string;
  confidence: number;
  targetTier?: "premium" | "flagship";
  scores: CreativeQaInput["scores"];
  evidence: CreativeQaInput["evidence"];
  criticalDefects?: CriticalDefect[];
  /**
   * Rights/provenance record for the original local generation. Omit to
   * prove the missing-rights negative case: QA then fails closed.
   */
  rightsRecord?: { origin: string; license: string; recordedBy: string };
  /** Caller-supplied asset bytes to QA instead of generating (corruption proof). */
  suppliedAssets?: Array<{ filename: string; format: "svg" | "png"; bytes: Buffer; claimedSha256?: string }>;
  generatedAt: string;
}

export interface CreativeSandboxResult {
  status: "DRAFT_PACKAGE_READY" | "BLOCKED_FAIL_CLOSED";
  labels: ["DRAFT", "SYNTHETIC"];
  publication: "NOT_PUBLISHED";
  assets: GeneratedAsset[];
  inspections: AssetInspection[];
  brandUsage: BrandUsage;
  qa: CreativeQaReport;
  manifest: Record<string, unknown> | null;
  manifestSha256: string | null;
}

export function runCreativeSandboxPipeline(input: CreativeSandboxInput): CreativeSandboxResult {
  const profile = input.brief.brandProfile ?? TRINITY_BRAND_PROFILE;
  const assets: GeneratedAsset[] = input.suppliedAssets
    ? input.suppliedAssets.map((asset) => ({
        filename: asset.filename,
        format: asset.format,
        bytes: asset.bytes,
        sha256: sha256Hex(asset.bytes),
        sizeBytes: asset.bytes.byteLength,
        widthPx: input.brief.widthPx ?? 1080,
        heightPx: input.brief.heightPx ?? 1080,
      }))
    : [generateDraftSvg(input.brief), generateDraftPng(input.brief)];

  const inspections = assets.map((asset, index) =>
    inspectAssetBytes(asset.format, asset.bytes, input.suppliedAssets?.[index]?.claimedSha256),
  );
  const svgAsset = assets.find((asset) => asset.format === "svg");
  const brandUsage: BrandUsage = svgAsset
    ? extractSvgBrandUsage(svgAsset.bytes)
    : { colorsUsed: [], fontsUsed: [] };
  const brandViolations = validateBrandUsage(profile, brandUsage);

  const criticalDefects = new Set<CriticalDefect>(input.criticalDefects ?? []);
  if (inspections.some((inspection) => !inspection.decodable)) {
    criticalDefects.add("corrupted_asset_or_decode_failure");
  }

  const rightsEvidenceSha256 = input.rightsRecord
    ? sha256Hex(JSON.stringify(input.rightsRecord))
    : undefined;
  const provenanceRefs = input.rightsRecord
    ? [`${CREATIVE_SANDBOX_VERSION}:local-original:${input.rightsRecord.origin}`]
    : [];

  // evaluatorId === producerId throws inside evaluateCreativeQa (fail-closed).
  const qa = evaluateCreativeQa(
    {
      producerId: input.producerId,
      evaluatorId: input.evaluatorId,
      evaluatorVersion: input.evaluatorVersion,
      confidence: input.confidence,
      ...(input.targetTier ? { targetTier: input.targetTier } : {}),
      scores: input.scores,
      evidence: input.evidence,
      criticalDefects: [...criticalDefects],
      rightsEvidenceSha256,
      provenanceRefs,
      artifactChecksums: assets.map((asset) => asset.sha256),
      brandViolations,
    },
    new Date(input.generatedAt),
  );

  if (!qa.passed) {
    return {
      status: "BLOCKED_FAIL_CLOSED",
      labels: ["DRAFT", "SYNTHETIC"],
      publication: "NOT_PUBLISHED",
      assets,
      inspections,
      brandUsage,
      qa,
      manifest: null,
      manifestSha256: null,
    };
  }

  const manifest: Record<string, unknown> = {
    kind: "creative-draft-package",
    version: CREATIVE_SANDBOX_VERSION,
    labels: ["DRAFT", "SYNTHETIC"],
    publication: "NOT_PUBLISHED",
    generatedAt: input.generatedAt,
    brief: { title: input.brief.title, subtitle: input.brief.subtitle, brandId: profile.brandId },
    files: assets.map((asset) => ({
      filename: asset.filename,
      format: asset.format,
      sha256: asset.sha256,
      sizeBytes: asset.sizeBytes,
      widthPx: asset.widthPx,
      heightPx: asset.heightPx,
    })),
    provenance: {
      origin: input.rightsRecord?.origin,
      license: input.rightsRecord?.license,
      recordedBy: input.rightsRecord?.recordedBy,
      rightsEvidenceSha256,
      generator: `${CREATIVE_SANDBOX_VERSION} deterministic local pure-TS (no external API, no paid generation)`,
    },
    qa: {
      rubricVersion: qa.rubricVersion,
      producerId: qa.producerId,
      evaluatorId: qa.evaluatorId,
      totalScore: qa.totalScore,
      threshold: qa.threshold,
      passed: qa.passed,
      scoreNote:
        "Rubric output only (engineering target, blueprint §10.2); not a claim of artistic quality or premium value. Owner gold-set taste calibration is still required.",
    },
    ownerGates: [
      "taste gold set calibration before any premium/flagship claim",
      "paid generation budget authorization before any external model use",
      "explicit publishing authorization before distribution",
    ],
  };
  return {
    status: "DRAFT_PACKAGE_READY",
    labels: ["DRAFT", "SYNTHETIC"],
    publication: "NOT_PUBLISHED",
    assets,
    inspections,
    brandUsage,
    qa,
    manifest,
    manifestSha256: sha256Hex(JSON.stringify(manifest)),
  };
}
