import { deflateSync } from "node:zlib";
import type { BookSpecs, PreflightResult } from "../src/modules/revenue-engine/kdp.js";

/**
 * Shared KDP PDF byte fixtures for legacy tests that must now supply real
 * interior/cover bytes to generatePublishingPackage (P0-08). Same
 * byte-by-byte construction as blueprint-kdp-bytes.test.ts (correct xref
 * offsets, FlateDecode stream, embedded-font descriptor), parameterized by
 * the book spec under test so page count / trim / bleed always match.
 */

/** Assemble a PDF from object bodies (1-indexed) with a correct xref table. */
function buildPdf(objects: Array<string | Buffer>): Buffer {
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
  const xrefStart = length;
  const xrefLines = [
    "xref",
    `0 ${objects.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n `),
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    "startxref",
    String(xrefStart),
    "%%EOF",
    "",
  ];
  chunks.push(Buffer.from(xrefLines.join("\n"), "latin1"));
  return Buffer.concat(chunks);
}

function streamObject(dict: string, data: Buffer | string, compress = false): Buffer {
  const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, "latin1");
  const payload = compress ? deflateSync(raw) : raw;
  return Buffer.concat([
    Buffer.from(
      `<< ${dict} /Length ${payload.byteLength}${compress ? " /Filter /FlateDecode" : ""} >>\nstream\n`,
      "latin1",
    ),
    payload,
    Buffer.from("\nendstream", "latin1"),
  ]);
}

const PLATE_WORDS = [
  "botanical", "fern", "orchid", "monstera", "lavender", "sunflower",
  "eucalyptus", "hibiscus", "jasmine", "magnolia", "peony", "tulip",
];

/**
 * Interior PDF matching `specs`/`preflight`: distinct plate content on
 * content pages, blank backs when single-sided, embedded subset font.
 */
export function buildKdpInteriorPdf(specs: BookSpecs, preflight: PreflightResult): Buffer {
  const pageCount = specs.pageCount;
  const widthPt = preflight.interiorPageWidthIn * 72;
  const heightPt = preflight.interiorPageHeightIn * 72;
  const objects: Array<string | Buffer> = [];
  const pageRefs: string[] = [];
  for (let i = 0; i < pageCount; i += 1) pageRefs.push(`${6 + i * 2} 0 R`);
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${pageRefs.join(" ")}] /Count ${pageCount} >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /ABCDEF+Archivo /FontDescriptor 4 0 R >>");
  objects.push("<< /Type /FontDescriptor /FontName /ABCDEF+Archivo /FontFile2 5 0 R >>");
  objects.push(streamObject("", Buffer.from("fake-but-present-font-program-bytes")));
  for (let i = 0; i < pageCount; i += 1) {
    const pageNo = i + 1;
    const contentRef = 7 + i * 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${heightPt}] ` +
        `/TrimBox [0 9 ${specs.trimWidthIn * 72} ${9 + specs.trimHeightIn * 72}] ` +
        `/Resources << /Font << /F1 3 0 R >> >> /Contents ${contentRef} 0 R >>`,
    );
    let content = "";
    const isBlankBack = specs.singleSided && pageNo % 2 === 0;
    if (!isBlankBack) {
      const plate = specs.singleSided ? (pageNo + 1) / 2 : pageNo;
      const word = PLATE_WORDS[(plate - 1) % PLATE_WORDS.length];
      content =
        `BT /F1 24 Tf 72 700 Td (Botanical plate ${word} number ${plate} original line art) Tj ET ` +
        `100 100 400 500 re S`;
    }
    objects.push(streamObject("", content, pageNo === 1)); // page 1 FlateDecode
  }
  return buildPdf(objects);
}

/** Full-wrap cover PDF (back + spine + front) matching `preflight`. */
export function buildKdpCoverPdf(preflight: PreflightResult): Buffer {
  const widthPt = preflight.coverWidthIn * 72;
  const heightPt = preflight.coverHeightIn * 72;
  const textX = Math.round(widthPt * 0.72);
  const rectX = Math.round(widthPt * 0.68);
  return buildPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [6 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /ABCDEF+Archivo /FontDescriptor 4 0 R >>",
    "<< /Type /FontDescriptor /FontName /ABCDEF+Archivo /FontFile2 5 0 R >>",
    streamObject("", Buffer.from("fake-but-present-font-program-bytes")),
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${heightPt}] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents 7 0 R >>`,
    streamObject(
      "",
      `BT /F1 36 Tf ${textX} 700 Td (Cozy Corners Coloring Book) Tj ET ${rectX} 80 340 620 re S`,
    ),
  ]);
}
