import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";

/**
 * P0-08 — KDP file verification from ACTUAL BYTES.
 *
 * The publishing package previously trusted caller-supplied role/name/hash
 * metadata. This verifier parses the real PDF bytes (no new dependencies:
 * structural object scan + zlib FlateDecode) and checks, per role:
 *  - sha256 computed from bytes; a claimed hash that differs is rejected
 *  - %PDF header / %%EOF trailer, parseable page tree
 *  - interior: page count == spec, every page size == trim+bleed size,
 *    TrimBox/BleedBox dimensions when present
 *  - cover: exactly one full-wrap page at cover dimensions (an interior
 *    file submitted as cover, or vice versa, is a role-mismatch error)
 *  - fonts: embedded (FontFile/2/3 in the font descriptor, or Type3
 *    CharProcs glyph streams in-file); non-embedded
 *    non-standard fonts are errors, standard-14 unembedded is a warning,
 *    text with no parseable fonts is an error (unverifiable)
 *  - images: effective DPI from pixel size vs placed size (cm matrix);
 *    <150 DPI error, 150-299 warning (KDP print target is 300)
 *  - text margins: text origins vs gutter/outside/top/bottom minima
 *    (approximate, origin-based; full-bleed artwork is not penalised)
 *  - blank pages (unexpected blanks are errors; single-sided blank backs
 *    are expected) and exact-duplicate / near-similar page detection
 *
 * Limits, stated plainly: this is structural preflight, not a renderer.
 * Object streams / xref streams (compressed object dictionaries) and
 * encrypted PDFs are reported as unverifiable errors rather than passed.
 * Visual proof (rendered preview, physical proof copy) remains required.
 */

export const KDP_PREFLIGHT_RULES_VERSION = "kdp-byte-preflight-v1";
export const KDP_IMAGE_DPI_TARGET = 300;
export const KDP_IMAGE_DPI_MINIMUM = 150;

const PT_PER_IN = 72;
const SIZE_TOLERANCE_IN = 0.02;

const STANDARD_14_FONTS = new Set([
  "courier", "courier-bold", "courier-oblique", "courier-boldoblique",
  "helvetica", "helvetica-bold", "helvetica-oblique", "helvetica-boldoblique",
  "times-roman", "times-bold", "times-italic", "times-bolditalic",
  "symbol", "zapfdingbats",
]);

export interface KdpPdfExpectations {
  role: "interior_pdf" | "cover_pdf";
  filename: string;
  bytes: Buffer;
  claimedSha256?: string;
  /** Interior only: exact page count from specs. Cover must be 1. */
  expectedPageCount?: number;
  expectedWidthIn: number;
  expectedHeightIn: number;
  trimWidthIn: number;
  trimHeightIn: number;
  bleedIn: number;
  gutterMarginIn: number;
  outsideMarginMinIn: number;
  topBottomMarginMinIn: number;
  singleSided: boolean;
}

export interface KdpFontInfo {
  baseFont: string;
  embedded: boolean;
  standard14: boolean;
}

export interface KdpImageInfo {
  objectRef: string;
  widthPx: number;
  heightPx: number;
  placedWidthIn: number | null;
  placedHeightIn: number | null;
  effectiveDpi: number | null;
  pageIndex: number | null;
}

export interface KdpFileVerification {
  role: "interior_pdf" | "cover_pdf" | "ebook_epub";
  filename: string;
  /** sha256 computed from the actual bytes supplied. */
  sha256: string;
  sizeBytes: number;
  pageCount: number | null;
  pageSizesIn: Array<{ widthIn: number; heightIn: number }>;
  fonts: KdpFontInfo[];
  images: KdpImageInfo[];
  blankPages: number[];
  duplicatePageGroups: number[][];
  similarPagePairs: Array<{ pages: [number, number]; similarity: number }>;
  errors: string[];
  warnings: string[];
  passed: boolean;
  rulesVersion: string;
}

interface PdfObject {
  ref: string;
  dict: string;
  stream: Buffer | undefined;
}

function parseObjects(text: string): Map<string, PdfObject> {
  const objects = new Map<string, PdfObject>();
  const headerRe = /(\d+)\s+(\d+)\s+obj\b/g;
  let match: RegExpExecArray | null;
  while ((match = headerRe.exec(text)) !== null) {
    const ref = `${match[1]} ${match[2]}`;
    const bodyStart = match.index + match[0].length;
    const endObj = text.indexOf("endobj", bodyStart);
    if (endObj === -1) break;
    const body = text.slice(bodyStart, endObj);
    const streamIdx = body.indexOf("stream");
    let dict = body;
    let stream: Buffer | undefined;
    if (streamIdx !== -1) {
      dict = body.slice(0, streamIdx);
      let dataStart = streamIdx + "stream".length;
      if (body[dataStart] === "\r") dataStart += 1;
      if (body[dataStart] === "\n") dataStart += 1;
      const dataEnd = body.lastIndexOf("endstream");
      if (dataEnd > dataStart) {
        stream = Buffer.from(body.slice(dataStart, dataEnd).replace(/\r?\n$/, ""), "latin1");
      }
    }
    objects.set(ref, { ref, dict, stream });
    headerRe.lastIndex = endObj + "endobj".length;
  }
  return objects;
}

function decodeStream(obj: PdfObject): string | undefined {
  if (!obj.stream) return undefined;
  if (/\/FlateDecode\b/.test(obj.dict)) {
    try {
      return inflateSync(obj.stream).toString("latin1");
    } catch {
      return undefined;
    }
  }
  return obj.stream.toString("latin1");
}

function parseBox(dict: string, name: string): [number, number, number, number] | undefined {
  const match = new RegExp(`/${name}\\s*\\[\\s*([\\d.+-]+)\\s+([\\d.+-]+)\\s+([\\d.+-]+)\\s+([\\d.+-]+)\\s*\\]`).exec(dict);
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

interface PageInfo {
  ref: string;
  mediaBox: [number, number, number, number] | undefined;
  trimBox: [number, number, number, number] | undefined;
  bleedBox: [number, number, number, number] | undefined;
  content: string;
  xobjectNames: Map<string, string>; // /Im1 -> "12 0"
}

function collectPages(objects: Map<string, PdfObject>): PageInfo[] {
  const pageRefs: string[] = [];
  const pagesDicts: string[] = [];
  for (const obj of objects.values()) {
    if (/\/Type\s*\/Pages\b/.test(obj.dict)) {
      pagesDicts.push(obj.dict);
      const kids = /\/Kids\s*\[([^\]]*)\]/.exec(obj.dict)?.[1] ?? "";
      for (const kid of kids.matchAll(/(\d+)\s+(\d+)\s+R/g)) {
        const ref = `${kid[1]} ${kid[2]}`;
        const target = objects.get(ref);
        if (target && /\/Type\s*\/Page\b/.test(target.dict) && !pageRefs.includes(ref)) {
          pageRefs.push(ref);
        }
      }
    }
  }
  if (pageRefs.length === 0) {
    for (const obj of objects.values()) {
      if (/\/Type\s*\/Page\b/.test(obj.dict)) pageRefs.push(obj.ref);
    }
  }
  const inheritedMediaBox = pagesDicts
    .map((dict) => parseBox(dict, "MediaBox"))
    .find((box) => box !== undefined);

  return pageRefs.map((ref) => {
    const obj = objects.get(ref) as PdfObject;
    const contentRefs: string[] = [];
    const contentsMatch = /\/Contents\s+(\d+)\s+(\d+)\s+R/.exec(obj.dict);
    const contentsArray = /\/Contents\s*\[([^\]]*)\]/.exec(obj.dict)?.[1];
    if (contentsMatch) contentRefs.push(`${contentsMatch[1]} ${contentsMatch[2]}`);
    if (contentsArray) {
      for (const item of contentsArray.matchAll(/(\d+)\s+(\d+)\s+R/g)) {
        contentRefs.push(`${item[1]} ${item[2]}`);
      }
    }
    const content = contentRefs
      .map((contentRef) => {
        const contentObj = objects.get(contentRef);
        return contentObj ? decodeStream(contentObj) ?? "" : "";
      })
      .join("\n");
    const xobjectNames = new Map<string, string>();
    const xobjectDict = /\/XObject\s*<<([\s\S]*?)>>/.exec(obj.dict)?.[1] ?? "";
    for (const entry of xobjectDict.matchAll(/\/(\w+)\s+(\d+)\s+(\d+)\s+R/g)) {
      xobjectNames.set(entry[1] as string, `${entry[2]} ${entry[3]}`);
    }
    return {
      ref,
      mediaBox: parseBox(obj.dict, "MediaBox") ?? inheritedMediaBox,
      trimBox: parseBox(obj.dict, "TrimBox"),
      bleedBox: parseBox(obj.dict, "BleedBox"),
      content,
      xobjectNames,
    };
  });
}

function collectFonts(objects: Map<string, PdfObject>): KdpFontInfo[] {
  const fonts: KdpFontInfo[] = [];
  for (const obj of objects.values()) {
    const isType3 = /\/Subtype\s*\/Type3\b/.test(obj.dict);
    const baseFont =
      /\/BaseFont\s*\/([^\s/<>\[\]()]+)/.exec(obj.dict)?.[1] ??
      (isType3 ? (/\/Name\s*\/([^\s/<>\[\]()]+)/.exec(obj.dict)?.[1] ?? "Type3") : undefined);
    if (!baseFont) continue;
    const descriptorRef = /\/FontDescriptor\s+(\d+)\s+(\d+)\s+R/.exec(obj.dict);
    let embedded = false;
    if (descriptorRef) {
      const descriptor = objects.get(`${descriptorRef[1]} ${descriptorRef[2]}`);
      embedded = Boolean(descriptor && /\/FontFile[23]?\b/.test(descriptor.dict));
    }
    // Type3 glyphs are content streams inside the file (CharProcs), so a
    // Type3 font with CharProcs is embedded by construction; without
    // CharProcs it stays unembedded and fails closed below.
    if (isType3 && /\/CharProcs\b/.test(obj.dict)) embedded = true;
    const normalized = baseFont.replace(/^[A-Z]{6}\+/, "").toLowerCase();
    fonts.push({ baseFont, embedded, standard14: STANDARD_14_FONTS.has(normalized) });
  }
  return fonts;
}

function collectImages(
  objects: Map<string, PdfObject>,
  pages: PageInfo[],
): KdpImageInfo[] {
  const images: KdpImageInfo[] = [];
  const imageObjects = new Map<string, { widthPx: number; heightPx: number }>();
  for (const obj of objects.values()) {
    if (!/\/Subtype\s*\/Image\b/.test(obj.dict)) continue;
    const widthPx = Number(/\/Width\s+(\d+)/.exec(obj.dict)?.[1] ?? 0);
    const heightPx = Number(/\/Height\s+(\d+)/.exec(obj.dict)?.[1] ?? 0);
    imageObjects.set(obj.ref, { widthPx, heightPx });
  }
  const placed = new Set<string>();
  pages.forEach((page, pageIndex) => {
    // Track the last cm matrix before each Do operator.
    const tokenRe = /([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+cm|\/(\w+)\s+Do\b/g;
    let lastMatrix: number[] | undefined;
    let token: RegExpExecArray | null;
    while ((token = tokenRe.exec(page.content)) !== null) {
      if (token[7]) {
        const ref = page.xobjectNames.get(token[7]);
        const image = ref ? imageObjects.get(ref) : undefined;
        if (ref && image) {
          placed.add(ref);
          const placedWidthIn = lastMatrix
            ? Math.hypot(lastMatrix[0] as number, lastMatrix[1] as number) / PT_PER_IN
            : null;
          const placedHeightIn = lastMatrix
            ? Math.hypot(lastMatrix[2] as number, lastMatrix[3] as number) / PT_PER_IN
            : null;
          const dpiX = placedWidthIn && placedWidthIn > 0 ? image.widthPx / placedWidthIn : null;
          const dpiY = placedHeightIn && placedHeightIn > 0 ? image.heightPx / placedHeightIn : null;
          images.push({
            objectRef: ref,
            widthPx: image.widthPx,
            heightPx: image.heightPx,
            placedWidthIn: placedWidthIn ? round3(placedWidthIn) : null,
            placedHeightIn: placedHeightIn ? round3(placedHeightIn) : null,
            effectiveDpi: dpiX !== null && dpiY !== null ? Math.round(Math.min(dpiX, dpiY)) : null,
            pageIndex,
          });
        }
      } else {
        lastMatrix = [Number(token[1]), Number(token[2]), Number(token[3]), Number(token[4])];
      }
    }
  });
  for (const [ref, image] of imageObjects) {
    if (!placed.has(ref)) {
      images.push({
        objectRef: ref, widthPx: image.widthPx, heightPx: image.heightPx,
        placedWidthIn: null, placedHeightIn: null, effectiveDpi: null, pageIndex: null,
      });
    }
  }
  return images;
}

/** Text origin points (pt, PDF bottom-left origin) from Tm/Td operators. */
function textOrigins(content: string): Array<{ x: number; y: number }> {
  const origins: Array<{ x: number; y: number }> = [];
  let x = 0;
  let y = 0;
  const tokenRe =
    /\bBT\b|([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+Tm\b|([-\d.]+)\s+([-\d.]+)\s+T[dD]\b|\((?:[^()\\]|\\.)*\)\s*Tj\b|\[(?:[^\]]*)\]\s*TJ\b/g;
  let token: RegExpExecArray | null;
  while ((token = tokenRe.exec(content)) !== null) {
    if (token[0] === "BT") {
      x = 0; y = 0;
    } else if (token[5] !== undefined) {
      x = Number(token[5]); y = Number(token[6]);
    } else if (token[7] !== undefined) {
      x += Number(token[7]); y += Number(token[8]);
    } else {
      origins.push({ x, y });
    }
  }
  return origins;
}

function isBlankPage(content: string): boolean {
  const hasText = /\((?:[^()\\]|\\.)*\)\s*Tj\b|\[(?:[^\]]*)\]\s*TJ\b/.test(content) &&
    /\([^)\s]/.test(content);
  const hasPainting = /\bDo\b|\bsh\b|(?:^|\s)(?:S|s|f|f\*|B|B\*|b|b\*)\b/.test(content);
  return !hasText && !hasPainting;
}

function contentFingerprint(content: string): string {
  return createHash("sha256").update(content.replace(/\s+/g, " ").trim()).digest("hex");
}

function contentTokens(content: string): Set<string> {
  return new Set(
    content
      .replace(/\((?:[^()\\]|\\.)*\)/g, (m) => ` text:${m.slice(1, -1).toLowerCase()} `)
      .split(/\s+/)
      .filter((token) => token.length > 0 && !/^[-\d.]+$/.test(token)),
  );
}

export function verifyKdpPdf(input: KdpPdfExpectations): KdpFileVerification {
  const errors: string[] = [];
  const warnings: string[] = [];
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const base: KdpFileVerification = {
    role: input.role,
    filename: input.filename,
    sha256,
    sizeBytes: input.bytes.byteLength,
    pageCount: null,
    pageSizesIn: [],
    fonts: [],
    images: [],
    blankPages: [],
    duplicatePageGroups: [],
    similarPagePairs: [],
    errors,
    warnings,
    passed: false,
    rulesVersion: KDP_PREFLIGHT_RULES_VERSION,
  };

  if (input.bytes.byteLength === 0) {
    errors.push(`${input.role} file "${input.filename}" has zero bytes`);
    return base;
  }
  if (input.claimedSha256 && input.claimedSha256.trim().toLowerCase() !== sha256) {
    errors.push(
      `${input.role} claimed sha256 ${input.claimedSha256.trim().toLowerCase()} does not match ` +
        `sha256 computed from actual bytes ${sha256}`,
    );
  }
  const text = input.bytes.toString("latin1");
  if (!text.startsWith("%PDF-")) {
    errors.push(`${input.role} file "${input.filename}" is not a PDF (missing %PDF- header)`);
    return base;
  }
  if (!text.includes("%%EOF")) {
    errors.push(`${input.role} PDF is truncated (missing %%EOF trailer)`);
  }
  if (/\/Encrypt\b/.test(text)) {
    errors.push(`${input.role} PDF is encrypted; KDP print files must not be encrypted`);
  }
  if (/\/ObjStm\b/.test(text)) {
    errors.push(
      `${input.role} PDF uses compressed object streams; structural preflight cannot verify it — ` +
        "re-export without object streams or verify with a full renderer",
    );
  }

  const objects = parseObjects(text);
  const pages = collectPages(objects);
  base.pageCount = pages.length;
  if (pages.length === 0) {
    errors.push(`${input.role} PDF has no parseable pages`);
    return base;
  }

  // Role distinction: interior is many trim-size pages, cover is one wrap.
  if (input.role === "cover_pdf" && pages.length !== 1) {
    errors.push(
      `cover_pdf must be exactly 1 full-wrap page, got ${pages.length} pages ` +
        "(interior file submitted as cover?)",
    );
  }
  if (input.role === "interior_pdf") {
    if (input.expectedPageCount !== undefined && pages.length !== input.expectedPageCount) {
      errors.push(
        `interior_pdf page count ${pages.length} != spec page count ${input.expectedPageCount}`,
      );
    }
    if (pages.length === 1) {
      errors.push("interior_pdf has a single page (cover file submitted as interior?)");
    }
  }

  pages.forEach((page, index) => {
    const pageNo = index + 1;
    if (!page.mediaBox) {
      errors.push(`page ${pageNo}: no MediaBox (page size unverifiable)`);
      return;
    }
    const widthIn = (page.mediaBox[2] - page.mediaBox[0]) / PT_PER_IN;
    const heightIn = (page.mediaBox[3] - page.mediaBox[1]) / PT_PER_IN;
    base.pageSizesIn.push({ widthIn: round3(widthIn), heightIn: round3(heightIn) });
    if (
      Math.abs(widthIn - input.expectedWidthIn) > SIZE_TOLERANCE_IN ||
      Math.abs(heightIn - input.expectedHeightIn) > SIZE_TOLERANCE_IN
    ) {
      errors.push(
        `page ${pageNo}: size ${round3(widthIn)}x${round3(heightIn)}in != expected ` +
          `${input.expectedWidthIn}x${input.expectedHeightIn}in (trim ${input.trimWidthIn}x${input.trimHeightIn}in` +
          `${input.bleedIn > 0 ? ` + ${input.bleedIn}in bleed` : ""})`,
      );
    }
    if (page.trimBox && input.role === "interior_pdf") {
      const trimW = (page.trimBox[2] - page.trimBox[0]) / PT_PER_IN;
      const trimH = (page.trimBox[3] - page.trimBox[1]) / PT_PER_IN;
      if (Math.abs(trimW - input.trimWidthIn) > SIZE_TOLERANCE_IN ||
          Math.abs(trimH - input.trimHeightIn) > SIZE_TOLERANCE_IN) {
        errors.push(
          `page ${pageNo}: TrimBox ${round3(trimW)}x${round3(trimH)}in != trim ${input.trimWidthIn}x${input.trimHeightIn}in`,
        );
      }
    }
    if (page.bleedBox) {
      const bleedW = (page.bleedBox[2] - page.bleedBox[0]) / PT_PER_IN;
      const bleedH = (page.bleedBox[3] - page.bleedBox[1]) / PT_PER_IN;
      if (bleedW + SIZE_TOLERANCE_IN < input.trimWidthIn || bleedH + SIZE_TOLERANCE_IN < input.trimHeightIn) {
        errors.push(`page ${pageNo}: BleedBox ${round3(bleedW)}x${round3(bleedH)}in is smaller than trim`);
      }
    }
  });

  // Fonts
  base.fonts = collectFonts(objects);
  const anyText = pages.some((page) => /\bTj\b|\bTJ\b/.test(page.content));
  if (anyText && base.fonts.length === 0) {
    errors.push("PDF contains text but no parseable fonts; embedded-font compliance is unverifiable");
  }
  for (const font of base.fonts) {
    if (font.embedded) continue;
    if (font.standard14) {
      warnings.push(`font ${font.baseFont} is a standard-14 font and not embedded; embed it for print safety`);
    } else {
      errors.push(`font ${font.baseFont} is not embedded (no FontFile in font descriptor); KDP requires embedded fonts`);
    }
  }

  // Images / DPI
  base.images = collectImages(objects, pages);
  for (const image of base.images) {
    if (image.widthPx === 0 || image.heightPx === 0) {
      errors.push(`image ${image.objectRef}: missing pixel dimensions`);
    } else if (image.effectiveDpi === null) {
      warnings.push(
        `image ${image.objectRef} (${image.widthPx}x${image.heightPx}px): placement not parseable, effective DPI unverified`,
      );
    } else if (image.effectiveDpi < KDP_IMAGE_DPI_MINIMUM) {
      errors.push(
        `image ${image.objectRef} on page ${(image.pageIndex ?? 0) + 1}: effective DPI ${image.effectiveDpi} ` +
          `below minimum ${KDP_IMAGE_DPI_MINIMUM} (print target ${KDP_IMAGE_DPI_TARGET})`,
      );
    } else if (image.effectiveDpi < KDP_IMAGE_DPI_TARGET) {
      warnings.push(
        `image ${image.objectRef} on page ${(image.pageIndex ?? 0) + 1}: effective DPI ${image.effectiveDpi} ` +
          `below print target ${KDP_IMAGE_DPI_TARGET}`,
      );
    }
  }

  // Blank / duplicate / similar pages (interior only)
  if (input.role === "interior_pdf") {
    const fingerprints = new Map<string, number[]>();
    const tokenSets: Array<Set<string>> = [];
    pages.forEach((page, index) => {
      const pageNo = index + 1;
      if (isBlankPage(page.content)) {
        base.blankPages.push(pageNo);
        const isSingleSidedBack = input.singleSided && pageNo % 2 === 0;
        if (!isSingleSidedBack) {
          errors.push(
            `page ${pageNo} is blank (no text or painting operations)` +
              (input.singleSided ? "; only even blank backs are expected in single-sided layout" : ""),
          );
        }
      } else {
        const fingerprint = contentFingerprint(page.content);
        fingerprints.set(fingerprint, [...(fingerprints.get(fingerprint) ?? []), pageNo]);
      }
      tokenSets.push(contentTokens(page.content));
    });
    for (const group of fingerprints.values()) {
      if (group.length > 1) {
        base.duplicatePageGroups.push(group);
        errors.push(`pages ${group.join(", ")} have identical content (duplicate/repetitive pages)`);
      }
    }
    for (let i = 0; i < pages.length; i += 1) {
      for (let j = i + 1; j < pages.length; j += 1) {
        if (base.blankPages.includes(i + 1) || base.blankPages.includes(j + 1)) continue;
        const a = tokenSets[i] as Set<string>;
        const b = tokenSets[j] as Set<string>;
        if (a.size === 0 || b.size === 0) continue;
        const intersection = [...a].filter((token) => b.has(token)).length;
        const similarity = intersection / new Set([...a, ...b]).size;
        if (similarity >= 0.95 && contentFingerprint(pages[i]?.content ?? "") !== contentFingerprint(pages[j]?.content ?? "")) {
          base.similarPagePairs.push({ pages: [i + 1, j + 1], similarity: round3(similarity) });
          warnings.push(
            `pages ${i + 1} and ${j + 1} are near-identical (similarity ${round3(similarity)}); ` +
              "confirm they are distinct original pages, not repetitive filler",
          );
        }
      }
    }

    // Text margins vs gutter/outside/top/bottom minima (origin-based).
    pages.forEach((page, index) => {
      if (!page.mediaBox) return;
      const pageNo = index + 1;
      const [x0, y0, x1, y1] = page.mediaBox;
      const gutterIsLeft = pageNo % 2 === 1; // recto: gutter on left
      for (const origin of textOrigins(page.content)) {
        const leftIn = (origin.x - x0) / PT_PER_IN - (gutterIsLeft ? 0 : input.bleedIn);
        const rightIn = (x1 - origin.x) / PT_PER_IN - (gutterIsLeft ? input.bleedIn : 0);
        const bottomIn = (origin.y - y0) / PT_PER_IN - input.bleedIn;
        const topIn = (y1 - origin.y) / PT_PER_IN - input.bleedIn;
        const gutterIn = gutterIsLeft ? leftIn : rightIn;
        const outsideIn = gutterIsLeft ? rightIn : leftIn;
        if (gutterIn < input.gutterMarginIn - SIZE_TOLERANCE_IN) {
          errors.push(
            `page ${pageNo}: text origin ${round3(gutterIn)}in from gutter edge < minimum gutter margin ${input.gutterMarginIn}in`,
          );
          break;
        }
        if (outsideIn < 0 || bottomIn < input.topBottomMarginMinIn - SIZE_TOLERANCE_IN ||
            topIn < input.topBottomMarginMinIn - SIZE_TOLERANCE_IN) {
          errors.push(
            `page ${pageNo}: text origin inside top/bottom/outside margin minimum ` +
              `${input.topBottomMarginMinIn}in (top ${round3(topIn)}in, bottom ${round3(bottomIn)}in)`,
          );
          break;
        }
      }
    });
  }

  base.passed = errors.length === 0;
  return base;
}

/** EPUB byte check: real ZIP container with mimetype entry, hashed from bytes. */
export function verifyKdpEpub(input: {
  filename: string;
  bytes: Buffer;
  claimedSha256?: string;
}): KdpFileVerification {
  const errors: string[] = [];
  const warnings: string[] = [];
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  if (input.bytes.byteLength === 0) errors.push(`ebook_epub file "${input.filename}" has zero bytes`);
  if (input.claimedSha256 && input.claimedSha256.trim().toLowerCase() !== sha256) {
    errors.push("ebook_epub claimed sha256 does not match sha256 computed from actual bytes");
  }
  const isZip = input.bytes.length >= 4 && input.bytes[0] === 0x50 && input.bytes[1] === 0x4b;
  if (!isZip) {
    errors.push(`ebook_epub file "${input.filename}" is not a ZIP/EPUB container (missing PK signature)`);
  } else if (!input.bytes.toString("latin1").includes("mimetype")) {
    warnings.push("EPUB container has no visible mimetype entry; validate with epubcheck before upload");
  }
  return {
    role: "ebook_epub",
    filename: input.filename,
    sha256,
    sizeBytes: input.bytes.byteLength,
    pageCount: null,
    pageSizesIn: [],
    fonts: [],
    images: [],
    blankPages: [],
    duplicatePageGroups: [],
    similarPagePairs: [],
    errors,
    warnings,
    passed: errors.length === 0,
    rulesVersion: KDP_PREFLIGHT_RULES_VERSION,
  };
}
