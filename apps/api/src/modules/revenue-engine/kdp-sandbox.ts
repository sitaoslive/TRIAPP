import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { ValidationError } from "../../errors/app-error.js";
import { crc32, generateDraftSvg } from "../cinema/creative-sandbox.js";
import { DigitalProductFactory, type DigitalProduct } from "./digital-products.js";
import {
  KdpEngine,
  resolveBookSpecs,
  runPrintPreflight,
  verifyKdpPdf,
  type BookSpecs,
  type KdpFileVerification,
  type PreflightResult,
  type PublishingPackageManifest,
} from "./kdp.js";
import { fixedClock, sequentialIdGenerator } from "./types.js";

/**
 * Layer 8 — KDP / digital-product sandbox pipeline (blueprint §12).
 *
 * Generates ACTUAL interior + full-wrap cover PDF bytes locally and
 * deterministically (pure TypeScript, no external APIs, no spend), then
 * runs the existing actual-bytes preflight (kdp-pdf.ts,
 * kdp-byte-preflight-v1) and drives the existing KdpEngine to a
 * manual_required publishing package. Text uses an original deterministic
 * Type3 stroke font whose glyphs are CharProcs content streams inside the
 * file — embedded by construction, uppercase-only, and honestly a draft
 * sandbox font, not a commercial typeface. Nothing is published: no ASIN,
 * no royalty claim (the engine quote is an internal schedule estimate),
 * revenue USD 0. A digital-product ZIP (STORE method, CRC-verified) with
 * manifest/license/preview and entitlement-ready metadata is registered in
 * the existing DigitalProductFactory as a sample, so publish-ready stays
 * blocked until the owner replaces it with a real product.
 */

export const KDP_SANDBOX_VERSION = "kdp-sandbox-v1-20261222";

const sha256Hex = (bytes: Buffer | string): string =>
  createHash("sha256").update(bytes).digest("hex");

/* ------------------------------------------------------------------ */
/* Deterministic Type3 stroke font (original 3x5 grid glyphs)          */
/* ------------------------------------------------------------------ */

const GLYPHS: Record<string, string[]> = {
  A: ["010", "101", "111", "101", "101"],
  B: ["110", "101", "110", "101", "110"],
  C: ["011", "100", "100", "100", "011"],
  D: ["110", "101", "101", "101", "110"],
  E: ["111", "100", "110", "100", "111"],
  F: ["111", "100", "110", "100", "100"],
  G: ["011", "100", "101", "101", "011"],
  H: ["101", "101", "111", "101", "101"],
  I: ["111", "010", "010", "010", "111"],
  J: ["001", "001", "001", "101", "010"],
  K: ["101", "101", "110", "101", "101"],
  L: ["100", "100", "100", "100", "111"],
  M: ["101", "111", "101", "101", "101"],
  N: ["101", "111", "111", "101", "101"],
  O: ["010", "101", "101", "101", "010"],
  P: ["110", "101", "110", "100", "100"],
  Q: ["010", "101", "101", "110", "011"],
  R: ["110", "101", "110", "101", "101"],
  S: ["011", "100", "010", "001", "110"],
  T: ["111", "010", "010", "010", "010"],
  U: ["101", "101", "101", "101", "111"],
  V: ["101", "101", "101", "101", "010"],
  W: ["101", "101", "101", "111", "101"],
  X: ["101", "101", "010", "101", "101"],
  Y: ["101", "101", "010", "010", "010"],
  Z: ["111", "001", "010", "100", "111"],
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["110", "001", "010", "100", "111"],
  "3": ["110", "001", "010", "001", "110"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "110", "001", "110"],
  "6": ["011", "100", "110", "101", "010"],
  "7": ["111", "001", "010", "010", "010"],
  "8": ["010", "101", "010", "101", "010"],
  "9": ["010", "101", "011", "001", "110"],
  " ": ["000", "000", "000", "000", "000"],
  ".": ["000", "000", "000", "000", "010"],
  ",": ["000", "000", "000", "010", "100"],
  ":": ["000", "010", "000", "010", "000"],
  ";": ["000", "010", "000", "010", "100"],
  "'": ["010", "010", "000", "000", "000"],
  "-": ["000", "000", "111", "000", "000"],
  "!": ["010", "010", "010", "000", "010"],
  "?": ["110", "001", "010", "000", "010"],
  "/": ["001", "001", "010", "100", "100"],
  "(": ["001", "010", "010", "010", "001"],
  ")": ["100", "010", "010", "010", "100"],
  "&": ["010", "101", "010", "101", "011"],
};

const FIRST_CHAR = 32;
const LAST_CHAR = 90; // space .. Z (ASCII); unsupported codes render as space
const GLYPH_ADVANCE = 700;

function glyphName(code: number): string {
  return `g${code}`;
}

function glyphStream(code: number): string {
  const char = String.fromCharCode(code);
  const rows = GLYPHS[char] ?? GLYPHS[" "];
  const cellW = 200;
  const cellH = 180;
  const rects: string[] = [];
  (rows as string[]).forEach((row, rowIndex) => {
    [...row].forEach((cell, colIndex) => {
      if (cell === "1") {
        const x = 50 + colIndex * cellW;
        const y = (4 - rowIndex) * cellH;
        rects.push(`${x} ${y} ${cellW - 30} ${cellH - 30} re f`);
      }
    });
  });
  return [`${GLYPH_ADVANCE} 0 d0`, "0 g", ...rects].join("\n");
}

/** Uppercase + strip to the sandbox font's charset (documented limitation). */
export function sandboxFontText(text: string): string {
  return text
    .toUpperCase()
    .split("")
    .map((char) => (GLYPHS[char] ? char : " "))
    .join("");
}

function escapePdfText(text: string): string {
  return sandboxFontText(text).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function textOp(text: string, sizePt: number, xPt: number, yPt: number): string {
  return `BT /F1 ${sizePt} Tf ${round2(xPt)} ${round2(yPt)} Td (${escapePdfText(text)}) Tj ET`;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/* ------------------------------------------------------------------ */
/* Minimal deterministic PDF builder                                   */
/* ------------------------------------------------------------------ */

interface PdfPageSpec {
  widthPt: number;
  heightPt: number;
  trimBoxPt?: [number, number, number, number];
  content: string;
}

function streamObject(dict: string, data: Buffer): Buffer {
  const payload = deflateSync(data, { level: 9 });
  return Buffer.concat([
    Buffer.from(`<< ${dict} /Length ${payload.byteLength} /Filter /FlateDecode >>\nstream\n`, "latin1"),
    payload,
    Buffer.from("\nendstream", "latin1"),
  ]);
}

/**
 * Assemble a PDF with correct xref offsets. Object layout:
 * 1 catalog, 2 pages, 3 Type3 font, 4.. CharProcs glyph streams,
 * then page/content object pairs.
 */
export function buildSandboxPdf(pages: PdfPageSpec[]): Buffer {
  const glyphCodes: number[] = [];
  for (let code = FIRST_CHAR; code <= LAST_CHAR; code += 1) glyphCodes.push(code);
  const charProcRef = (code: number) => 4 + (code - FIRST_CHAR);
  const firstPageRef = 4 + glyphCodes.length;

  const objects: Array<string | Buffer> = [];
  const pageRefs = pages.map((_, index) => `${firstPageRef + index * 2} 0 R`);
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${pageRefs.join(" ")}] /Count ${pages.length} >>`);
  const charProcs = glyphCodes.map((code) => `/${glyphName(code)} ${charProcRef(code)} 0 R`).join(" ");
  const differences = glyphCodes.map((code) => `/${glyphName(code)}`).join(" ");
  const widths = glyphCodes.map(() => String(GLYPH_ADVANCE)).join(" ");
  objects.push(
    `<< /Type /Font /Subtype /Type3 /Name /TrinitySandboxStroke ` +
      `/FontBBox [0 0 700 900] /FontMatrix [0.001 0 0 0.001 0 0] ` +
      `/CharProcs << ${charProcs} >> ` +
      `/Encoding << /Type /Encoding /Differences [${FIRST_CHAR} ${differences}] >> ` +
      `/FirstChar ${FIRST_CHAR} /LastChar ${LAST_CHAR} /Widths [${widths}] ` +
      `/Resources << /ProcSet [/PDF /Text] >> >>`,
  );
  for (const code of glyphCodes) {
    objects.push(streamObject("", Buffer.from(glyphStream(code), "latin1")));
  }
  pages.forEach((page, index) => {
    const contentRef = firstPageRef + index * 2 + 1;
    const trimBox = page.trimBoxPt
      ? ` /TrimBox [${page.trimBoxPt.map(round2).join(" ")}] /BleedBox [0 0 ${round2(page.widthPt)} ${round2(page.heightPt)}]`
      : "";
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${round2(page.widthPt)} ${round2(page.heightPt)}]${trimBox} ` +
        `/Resources << /Font << /F1 3 0 R >> /ProcSet [/PDF /Text] >> /Contents ${contentRef} 0 R >>`,
    );
    objects.push(streamObject("", Buffer.from(page.content, "latin1")));
  });

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets: number[] = [];
  let length = chunks[0]?.byteLength ?? 0;
  objects.forEach((body, index) => {
    offsets.push(length);
    const header = Buffer.from(`${index + 1} 0 obj\n`, "latin1");
    const bodyBuffer = Buffer.isBuffer(body) ? body : Buffer.from(body, "latin1");
    const footer = Buffer.from("\nendobj\n", "latin1");
    chunks.push(header, bodyBuffer, footer);
    length += header.byteLength + bodyBuffer.byteLength + footer.byteLength;
  });
  const xref = [
    "xref",
    `0 ${objects.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n `),
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    "startxref",
    String(length),
    "%%EOF",
    "",
  ].join("\n");
  chunks.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(chunks);
}

/* ------------------------------------------------------------------ */
/* Interior + cover generation                                         */
/* ------------------------------------------------------------------ */

const PLATE_WORDS = [
  "FERN", "ORCHID", "MONSTERA", "LAVENDER", "SUNFLOWER",
  "EUCALYPTUS", "HIBISCUS", "JASMINE", "MAGNOLIA", "PEONY",
  "TULIP", "IRIS", "LOTUS", "DAHLIA", "AZALEA",
];

function plateArt(plateIndex: number, widthPt: number, heightPt: number): string {
  // Deterministic original line art: seeded concentric petal arcs + stem.
  let state = (plateIndex + 1) * 2654435761 % 4294967296;
  const next = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  const cx = widthPt / 2;
  const cy = heightPt * 0.52;
  const ops: string[] = ["0 G", "2 w"];
  const petals = 5 + (plateIndex % 4);
  for (let petal = 0; petal < petals; petal += 1) {
    const angle = (petal / petals) * Math.PI * 2 + next() * 0.4;
    const radius = 90 + next() * 110;
    const tipX = cx + Math.cos(angle) * radius * 1.6;
    const tipY = cy + Math.sin(angle) * radius * 1.6;
    const ctrlX = cx + Math.cos(angle + 0.7) * radius;
    const ctrlY = cy + Math.sin(angle + 0.7) * radius;
    const ctrl2X = cx + Math.cos(angle - 0.7) * radius;
    const ctrl2Y = cy + Math.sin(angle - 0.7) * radius;
    ops.push(
      `${round2(cx)} ${round2(cy)} m ${round2(ctrlX)} ${round2(ctrlY)} ` +
        `${round2(tipX)} ${round2(tipY)} ${round2(tipX)} ${round2(tipY)} c ` +
        `${round2(ctrl2X)} ${round2(ctrl2Y)} ${round2(cx)} ${round2(cy)} ${round2(cx)} ${round2(cy)} c S`,
    );
  }
  ops.push(`${round2(cx)} ${round2(cy - 40)} m ${round2(cx - 30)} 180 ${round2(cx + 30)} 140 ${round2(cx)} 110 c S`);
  ops.push(`110 110 ${round2(widthPt - 220)} ${round2(heightPt - 260)} re S`);
  return ops.join("\n");
}

export interface KdpSandboxBookInput {
  title: string;
  subtitle: string;
  authorName: string;
  specs?: Partial<BookSpecs>;
}

export interface GeneratedBookFiles {
  specs: BookSpecs;
  preflight: PreflightResult;
  interior: { filename: string; bytes: Buffer; sha256: string };
  cover: { filename: string; bytes: Buffer; sha256: string };
}

export function generateSandboxBookFiles(input: KdpSandboxBookInput): GeneratedBookFiles {
  const specs = resolveBookSpecs({
    illustrationCount: 10,
    pageCount: 24,
    singleSided: true,
    bleed: true,
    ...input.specs,
  });
  const preflight = runPrintPreflight(specs);
  if (!preflight.passed) {
    throw new ValidationError(`sandbox book specs fail print preflight math: ${preflight.errors.join("; ")}`);
  }
  const interiorWpt = preflight.interiorPageWidthIn * 72;
  const interiorHpt = preflight.interiorPageHeightIn * 72;
  const bleedPt = preflight.bleedIn * 72;
  const trimBox: [number, number, number, number] = [
    0,
    bleedPt,
    specs.trimWidthIn * 72,
    bleedPt + specs.trimHeightIn * 72,
  ];

  const plateCount = specs.illustrationCount;
  const pages: PdfPageSpec[] = [];
  for (let pageNo = 1; pageNo <= specs.pageCount; pageNo += 1) {
    let content = "";
    if (pageNo === 1) {
      content = [
        textOp(input.title, 40, 72, interiorHpt - 180),
        textOp(input.subtitle, 20, 72, interiorHpt - 240),
        textOp(`BY ${input.authorName}`, 18, 72, interiorHpt - 300),
        textOp("DRAFT SYNTHETIC SANDBOX PROOF", 14, 72, 140),
        textOp("NOT PUBLISHED - OWNER REVIEW REQUIRED", 14, 72, 110),
      ].join("\n");
    } else if (pageNo === 3) {
      content = [
        textOp("COPYRIGHT AND DRAFT NOTICE", 20, 72, interiorHpt - 140),
        textOp("ORIGINAL LOCAL SANDBOX GENERATION.", 14, 72, interiorHpt - 200),
        textOp("NO THIRD PARTY ASSETS. RIGHTS RECORD", 14, 72, interiorHpt - 240),
        textOp("IN PACKAGE MANIFEST. AI DISCLOSURE", 14, 72, interiorHpt - 280),
        textOp("DECLARED IN PUBLISHING CHECKLIST.", 14, 72, interiorHpt - 320),
      ].join("\n");
    } else if (pageNo % 2 === 1 && pageNo >= 5) {
      const plateIndex = (pageNo - 5) / 2;
      if (plateIndex < plateCount) {
        const word = PLATE_WORDS[plateIndex % PLATE_WORDS.length] as string;
        content = [
          textOp(`PLATE ${plateIndex + 1} - ${word}`, 22, 72, interiorHpt - 110),
          textOp("ORIGINAL LINE ART - COLOR AT YOUR PACE", 13, 72, interiorHpt - 150),
          plateArt(plateIndex, interiorWpt, interiorHpt),
          textOp(`PAGE ${pageNo}`, 12, 72, 80),
        ].join("\n");
      }
    }
    // Even pages stay blank: single-sided backs (expected by preflight).
    pages.push({ widthPt: interiorWpt, heightPt: interiorHpt, trimBoxPt: trimBox, content });
  }
  const interiorBytes = buildSandboxPdf(pages);

  const coverWpt = preflight.coverWidthIn * 72;
  const coverHpt = preflight.coverHeightIn * 72;
  const frontX = coverWpt / 2 + 60;
  const coverContent = [
    // Back cover (left), spine intentionally blank (<79 pages), front (right).
    textOp(input.subtitle, 18, 72, coverHpt - 160),
    textOp("ORIGINAL PLATES TO COLOR.", 14, 72, coverHpt - 220),
    textOp("SINGLE SIDED PAGES.", 14, 72, coverHpt - 260),
    textOp("DRAFT SYNTHETIC SANDBOX PROOF", 13, 72, 140),
    textOp("NOT PUBLISHED", 13, 72, 110),
    textOp(input.title, 44, frontX, coverHpt - 200),
    textOp(input.subtitle, 20, frontX, coverHpt - 270),
    textOp(`BY ${input.authorName}`, 18, frontX, 160),
    plateArt(3, coverWpt, coverHpt),
  ].join("\n");
  const coverBytes = buildSandboxPdf([
    { widthPt: coverWpt, heightPt: coverHpt, content: coverContent },
  ]);

  return {
    specs,
    preflight,
    interior: { filename: "interior.pdf", bytes: interiorBytes, sha256: sha256Hex(interiorBytes) },
    cover: { filename: "cover.pdf", bytes: coverBytes, sha256: sha256Hex(coverBytes) },
  };
}

export function verifySandboxBookFiles(files: GeneratedBookFiles): {
  interior: KdpFileVerification;
  cover: KdpFileVerification;
} {
  const { specs, preflight } = files;
  const shared = {
    trimWidthIn: specs.trimWidthIn,
    trimHeightIn: specs.trimHeightIn,
    bleedIn: preflight.bleedIn,
    gutterMarginIn: preflight.gutterMarginIn,
    outsideMarginMinIn: preflight.outsideMarginMinIn,
    topBottomMarginMinIn: preflight.topBottomMarginMinIn,
    singleSided: specs.singleSided,
  };
  return {
    interior: verifyKdpPdf({
      ...shared,
      role: "interior_pdf",
      filename: files.interior.filename,
      bytes: files.interior.bytes,
      claimedSha256: files.interior.sha256,
      expectedPageCount: specs.pageCount,
      expectedWidthIn: preflight.interiorPageWidthIn,
      expectedHeightIn: preflight.interiorPageHeightIn,
    }),
    cover: verifyKdpPdf({
      ...shared,
      role: "cover_pdf",
      filename: files.cover.filename,
      bytes: files.cover.bytes,
      claimedSha256: files.cover.sha256,
      expectedWidthIn: preflight.coverWidthIn,
      expectedHeightIn: preflight.coverHeightIn,
    }),
  };
}

/* ------------------------------------------------------------------ */
/* ZIP writer/reader (STORE method, deterministic timestamps)          */
/* ------------------------------------------------------------------ */

export interface ZipEntryInput {
  filename: string;
  bytes: Buffer;
}

export function buildStoreZip(entries: ZipEntryInput[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    if (entry.filename.includes("..") || entry.filename.startsWith("/")) {
      throw new ValidationError(`unsafe zip entry filename: ${entry.filename}`);
    }
    const name = Buffer.from(entry.filename, "utf8");
    const crc = crc32(entry.bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(0, 8); // STORE
    local.writeUInt16LE(0, 10); // mod time (deterministic)
    local.writeUInt16LE(0x21, 12); // mod date 1980-01-01 (deterministic)
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.bytes.byteLength, 18);
    local.writeUInt32LE(entry.bytes.byteLength, 22);
    local.writeUInt16LE(name.byteLength, 26);
    localChunks.push(local, name, entry.bytes);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.bytes.byteLength, 20);
    central.writeUInt32LE(entry.bytes.byteLength, 24);
    central.writeUInt16LE(name.byteLength, 28);
    central.writeUInt32LE(offset, 42);
    centralChunks.push(central, name);
    offset += local.byteLength + name.byteLength + entry.bytes.byteLength;
  }
  const centralSize = centralChunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localChunks, ...centralChunks, end]);
}

export interface ZipVerification {
  entries: Array<{ filename: string; sizeBytes: number; crcOk: boolean; sha256: string }>;
  errors: string[];
  passed: boolean;
}

/** Parse central directory and CRC-check every stored entry's actual bytes. */
export function verifyStoreZip(bytes: Buffer): ZipVerification {
  const errors: string[] = [];
  const entries: ZipVerification["entries"] = [];
  if (bytes.byteLength < 22 || bytes.readUInt32LE(bytes.byteLength - 22) !== 0x06054b50) {
    return { entries, errors: ["ZIP end-of-central-directory record missing (truncated or not a ZIP)"], passed: false };
  }
  const count = bytes.readUInt16LE(bytes.byteLength - 22 + 10);
  let cursor = bytes.readUInt32LE(bytes.byteLength - 22 + 16);
  for (let i = 0; i < count; i += 1) {
    if (cursor + 46 > bytes.byteLength || bytes.readUInt32LE(cursor) !== 0x02014b50) {
      errors.push(`central directory entry ${i + 1} is corrupted`);
      break;
    }
    const method = bytes.readUInt16LE(cursor + 10);
    const expectedCrc = bytes.readUInt32LE(cursor + 16);
    const size = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const commentLength = bytes.readUInt16LE(cursor + 32);
    const localOffset = bytes.readUInt32LE(cursor + 42);
    const filename = bytes.toString("utf8", cursor + 46, cursor + 46 + nameLength);
    if (method !== 0) {
      errors.push(`entry ${filename}: compression method ${method} not STORE; sandbox verifier cannot inflate-check it`);
    }
    const localNameLength = bytes.readUInt16LE(localOffset + 26);
    const localExtraLength = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = bytes.subarray(dataStart, dataStart + size);
    const crcOk = data.byteLength === size && crc32(Buffer.from(data)) === expectedCrc;
    if (!crcOk) errors.push(`entry ${filename}: CRC/size mismatch (corrupted bytes)`);
    entries.push({ filename, sizeBytes: size, crcOk, sha256: sha256Hex(Buffer.from(data)) });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return { entries, errors, passed: errors.length === 0 && entries.length === count };
}

/* ------------------------------------------------------------------ */
/* End-to-end sandbox proof                                            */
/* ------------------------------------------------------------------ */

export interface KdpSandboxInput extends KdpSandboxBookInput {
  workspaceId: string;
  businessId: string;
  description: string;
  keywords: string[];
  bisacCategories: string[];
  listPriceMinor: number;
  generatedAt: string;
}

export interface KdpSandboxResult {
  status: "SANDBOX_PACKAGE_READY_MANUAL_PUBLISH_ONLY" | "BLOCKED_FAIL_CLOSED";
  labels: ["DRAFT", "SYNTHETIC"];
  published: false;
  asin: null;
  royaltyClaim: "NOT_CLAIMED";
  revenueUsd: 0;
  files: GeneratedBookFiles;
  verification: { interior: KdpFileVerification; cover: KdpFileVerification };
  engineManifest: PublishingPackageManifest | null;
  digitalProduct: {
    product: DigitalProduct;
    zip: { filename: string; bytes: Buffer; sha256: string };
    zipVerification: ZipVerification;
    entitlement: Record<string, unknown>;
    publishReadyBlockedReason: string;
  } | null;
  checklist: string[];
  blockReasons: string[];
}

export function runKdpSandboxPipeline(input: KdpSandboxInput): KdpSandboxResult {
  const files = generateSandboxBookFiles(input);
  const verification = verifySandboxBookFiles(files);
  const blockReasons = [
    ...verification.interior.errors.map((error) => `interior: ${error}`),
    ...verification.cover.errors.map((error) => `cover: ${error}`),
  ];
  const checklist = [
    "Owner reviews rendered interior/cover previews page by page (structural preflight is not visual proof).",
    "Owner confirms trim, bleed, spine (blank under 79 pages) and paper/ink in the KDP dashboard calculator.",
    "Owner answers KDP AI-content disclosure exactly as declared in the package manifest.",
    "Owner uploads interior.pdf and cover.pdf manually in KDP (no publishing API; nothing is auto-published).",
    "Owner orders a physical proof copy if authorized and inspects print quality before approving sale.",
    "Owner records the real ASIN as confirmation evidence only after KDP assigns it; ASIN is null until then.",
    "Royalties stay NOT_CLAIMED until actual KDP reports/payouts exist; list price is not revenue.",
    "Digital ZIP is delivered only via verified entitlement + signed expiring link after a real purchase; no link is issued here.",
  ];
  const base = {
    labels: ["DRAFT", "SYNTHETIC"] as ["DRAFT", "SYNTHETIC"],
    published: false as const,
    asin: null,
    royaltyClaim: "NOT_CLAIMED" as const,
    revenueUsd: 0 as const,
    files,
    verification,
    checklist,
  };
  if (blockReasons.length > 0) {
    return { ...base, status: "BLOCKED_FAIL_CLOSED", engineManifest: null, digitalProduct: null, blockReasons };
  }

  // Drive the existing KdpEngine through its stage gates to a
  // manual_required package verified from the generated actual bytes.
  const now = new Date(input.generatedAt);
  const engine = new KdpEngine({ clock: fixedClock(input.generatedAt), ids: sequentialIdGenerator() });
  const project = engine.createProject({
    workspaceId: input.workspaceId,
    businessId: input.businessId,
    category: "adult_coloring",
    workingTitle: input.title,
    subtitle: input.subtitle,
    authorName: input.authorName,
    specs: input.specs ?? { illustrationCount: 10, pageCount: 24, singleSided: true, bleed: true },
    actor: "kdp-sandbox-pipeline",
    now,
  });
  engine.setMetadata(
    input.workspaceId,
    project.id,
    {
      description: input.description,
      keywords: input.keywords,
      bisacCategories: input.bisacCategories,
      listPriceMinor: input.listPriceMinor,
      aiDeclaration: {
        text: "ai_generated",
        images: "ai_generated",
        translations: "none",
        tools: [`${KDP_SANDBOX_VERSION} deterministic local generation`],
      },
    },
    now,
  );
  engine.runRightsScreen(input.workspaceId, project.id, now);
  engine.runPreflight(input.workspaceId, project.id, now);
  engine.quoteRoyalty(input.workspaceId, project.id, { marketplace: "US" }, now);
  const stagesToPackage = [
    "research", "brief", "rights", "outline", "assets", "editorial",
    "layout", "preflight", "financial", "approval", "package",
  ] as const;
  for (const stage of stagesToPackage) {
    engine.advanceStage({
      workspaceId: input.workspaceId,
      projectId: project.id,
      evidenceRef: `${KDP_SANDBOX_VERSION}:sandbox-evidence:${stage}`,
      actor: "kdp-sandbox-pipeline",
      now,
    });
  }
  const engineManifest = engine.generatePublishingPackage({
    workspaceId: input.workspaceId,
    projectId: project.id,
    files: [
      { role: "interior_pdf", filename: files.interior.filename, bytes: files.interior.bytes, sha256: files.interior.sha256 },
      { role: "cover_pdf", filename: files.cover.filename, bytes: files.cover.bytes, sha256: files.cover.sha256 },
    ],
    now,
  });

  // Digital product ZIP + registration in the existing factory (sample:
  // publish-ready must stay blocked for synthetic sandbox products).
  const preview = generateDraftSvg({
    title: input.title,
    subtitle: "DRAFT PREVIEW - SYNTHETIC",
    widthPx: 800,
    heightPx: 800,
  });
  const licenseText = [
    `${input.title} — personal-use license (DRAFT/SYNTHETIC sandbox proof)`,
    "",
    "Print pages for personal use. Do not redistribute, resell, or upload",
    "the files. Commercial license terms require owner approval and are",
    "not granted by this sandbox package.",
    "",
  ].join("\n");
  const zipManifest = {
    kind: "digital-product-package",
    version: KDP_SANDBOX_VERSION,
    labels: ["DRAFT", "SYNTHETIC"],
    title: input.title,
    pageCount: files.specs.pageCount,
    files: [
      { filename: "interior.pdf", sha256: files.interior.sha256, sizeBytes: files.interior.bytes.byteLength },
      { filename: "preview.svg", sha256: preview.sha256, sizeBytes: preview.sizeBytes, preview: true, watermarked: true },
      { filename: "LICENSE.txt", sha256: sha256Hex(licenseText), sizeBytes: Buffer.byteLength(licenseText) },
    ],
    entitlement: {
      delivery: "signed_expiring_link_after_verified_purchase",
      linkIssued: false,
      sku: `sandbox-${project.id}`,
      version: "0.1.0",
    },
  };
  const zipBytes = buildStoreZip([
    { filename: "interior.pdf", bytes: files.interior.bytes },
    { filename: "preview.svg", bytes: preview.bytes },
    { filename: "LICENSE.txt", bytes: Buffer.from(licenseText, "utf8") },
    { filename: "manifest.json", bytes: Buffer.from(`${JSON.stringify(zipManifest, null, 2)}\n`, "utf8") },
  ]);
  const zipVerification = verifyStoreZip(zipBytes);
  if (!zipVerification.passed) {
    return {
      ...base,
      status: "BLOCKED_FAIL_CLOSED",
      engineManifest,
      digitalProduct: null,
      blockReasons: zipVerification.errors.map((error) => `digital zip: ${error}`),
    };
  }

  const factory = new DigitalProductFactory({
    clock: fixedClock(input.generatedAt),
    ids: sequentialIdGenerator(),
  });
  const product = factory.createProduct({
    workspaceId: input.workspaceId,
    businessId: input.businessId,
    name: `${input.title} (sandbox draft)`,
    description: input.description,
    basePriceMinor: input.listPriceMinor,
    claims: { pageCount: files.specs.pageCount, formats: ["pdf", "zip"] },
    verifiedActuals: { pageCount: verification.interior.pageCount ?? 0 },
    isSample: true,
    now,
  });
  factory.addFile({
    workspaceId: input.workspaceId, productId: product.id, filename: "interior.pdf",
    format: "pdf", content: files.interior.bytes, role: "deliverable", now,
  });
  factory.addFile({
    workspaceId: input.workspaceId, productId: product.id, filename: "product.zip",
    format: "zip", content: zipBytes, role: "deliverable", now,
  });
  factory.addFile({
    workspaceId: input.workspaceId, productId: product.id, filename: "preview.svg",
    format: "svg", content: preview.bytes, role: "preview", watermarked: true, now,
  });
  // DigitalFormat has no plain-text type; the license registers as a
  // markdown document (notion_template allows .md) under format honesty.
  factory.addFile({
    workspaceId: input.workspaceId, productId: product.id, filename: "LICENSE.md",
    format: "notion_template", content: licenseText, role: "license_doc", now,
  });
  return {
    ...base,
    status: "SANDBOX_PACKAGE_READY_MANUAL_PUBLISH_ONLY",
    engineManifest,
    digitalProduct: {
      product: factory.getProduct(input.workspaceId, product.id),
      zip: { filename: "product.zip", bytes: zipBytes, sha256: sha256Hex(zipBytes) },
      zipVerification,
      entitlement: zipManifest.entitlement,
      publishReadyBlockedReason: "sample/synthetic product; owner must create the real product before publish-ready",
    },
    blockReasons: [],
  };
}
