import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  KdpEngine,
  resolveBookSpecs,
  runPrintPreflight,
  verifyKdpPdf,
  type KdpPdfExpectations,
} from "../src/modules/revenue-engine/kdp.js";
import { sha256Hex } from "../src/modules/revenue-engine/types.js";

/**
 * P0-08 blueprint closure: KDP package verification from actual bytes.
 * Fixtures are real rendered-structure PDFs built byte-by-byte below
 * (correct xref offsets, FlateDecode streams, embedded-font descriptors,
 * image XObjects) — not metadata claims.
 */
const WS = "ws_kdp_bytes";
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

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

// Spec: 8.5x11 trim, bleed, single-sided, 24 pages.
const specs = resolveBookSpecs({ illustrationCount: 10, pageCount: 24, singleSided: true, bleed: true });
const preflight = runPrintPreflight(specs);
const interiorWpt = preflight.interiorPageWidthIn * 72; // 621
const interiorHpt = preflight.interiorPageHeightIn * 72; // 810
const coverWpt = preflight.coverWidthIn * 72;
const coverHpt = preflight.coverHeightIn * 72;

const PLATE_WORDS = [
  "botanical", "fern", "orchid", "monstera", "lavender", "sunflower",
  "eucalyptus", "hibiscus", "jasmine", "magnolia", "peony", "tulip",
];

/**
 * Interior PDF: odd pages carry distinct plate content, even pages are
 * single-sided blank backs. Embedded subset font; one FlateDecode page.
 */
function interiorPdf(overrides: { pageWidthPt?: number; blankOddPage?: number; duplicate?: boolean } = {}): Buffer {
  const pageCount = specs.pageCount;
  // Object layout: 1 catalog, 2 pages, 3 font, 4 descriptor, 5 fontfile,
  // then per page: page object + content object.
  const fontRef = 3;
  const objects: Array<string | Buffer> = [];
  const pageRefs: string[] = [];
  for (let i = 0; i < pageCount; i += 1) pageRefs.push(`${6 + i * 2} 0 R`);
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${pageRefs.join(" ")}] /Count ${pageCount} >>`);
  objects.push(
    `<< /Type /Font /Subtype /Type1 /BaseFont /ABCDEF+Archivo /FontDescriptor 4 0 R >>`,
  );
  objects.push("<< /Type /FontDescriptor /FontName /ABCDEF+Archivo /FontFile2 5 0 R >>");
  objects.push(streamObject("", Buffer.from("fake-but-present-font-program-bytes")));
  for (let i = 0; i < pageCount; i += 1) {
    const pageNo = i + 1;
    const contentRef = 7 + i * 2;
    const widthPt = overrides.pageWidthPt ?? interiorWpt;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${interiorHpt}] ` +
        `/TrimBox [0 9 ${specs.trimWidthIn * 72} ${9 + specs.trimHeightIn * 72}] ` +
        `/Resources << /Font << /F1 ${fontRef} 0 R >> >> /Contents ${contentRef} 0 R >>`,
    );
    let content = "";
    if (pageNo % 2 === 1 && overrides.blankOddPage !== pageNo) {
      const plate = overrides.duplicate ? 1 : (pageNo + 1) / 2;
      const word = PLATE_WORDS[(plate - 1) % PLATE_WORDS.length];
      content =
        `BT /F1 24 Tf 72 700 Td (Botanical plate ${word} number ${plate} original line art) Tj ET ` +
        `100 100 400 500 re S`;
    }
    objects.push(streamObject("", content, pageNo === 1)); // page 1 FlateDecode
  }
  return buildPdf(objects);
}

function coverPdf(): Buffer {
  return buildPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [6 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /ABCDEF+Archivo /FontDescriptor 4 0 R >>",
    "<< /Type /FontDescriptor /FontName /ABCDEF+Archivo /FontFile2 5 0 R >>",
    streamObject("", Buffer.from("fake-but-present-font-program-bytes")),
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${coverWpt} ${coverHpt}] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents 7 0 R >>`,
    streamObject("", "BT /F1 36 Tf 900 700 Td (Cozy Corners Coloring Book) Tj ET 850 80 340 620 re S"),
  ]);
}

function interiorExpectations(bytes: Buffer, extra: Partial<KdpPdfExpectations> = {}): KdpPdfExpectations {
  return {
    role: "interior_pdf",
    filename: "interior.pdf",
    bytes,
    expectedPageCount: specs.pageCount,
    expectedWidthIn: preflight.interiorPageWidthIn,
    expectedHeightIn: preflight.interiorPageHeightIn,
    trimWidthIn: specs.trimWidthIn,
    trimHeightIn: specs.trimHeightIn,
    bleedIn: preflight.bleedIn,
    gutterMarginIn: preflight.gutterMarginIn,
    outsideMarginMinIn: preflight.outsideMarginMinIn,
    topBottomMarginMinIn: preflight.topBottomMarginMinIn,
    singleSided: true,
    ...extra,
  };
}

describe("P0-08 PDF byte verification", () => {
  it("valid interior passes: hash from bytes, sizes, embedded font, blank backs allowed", () => {
    const bytes = interiorPdf();
    const result = verifyKdpPdf(interiorExpectations(bytes, { claimedSha256: sha256(bytes) }));
    expect(result.errors).toEqual([]);
    expect(result.passed).toBe(true);
    expect(result.sha256).toBe(sha256(bytes));
    expect(result.pageCount).toBe(24);
    expect(result.pageSizesIn[0]).toEqual({
      widthIn: preflight.interiorPageWidthIn,
      heightIn: preflight.interiorPageHeightIn,
    });
    expect(result.fonts).toEqual([{ baseFont: "ABCDEF+Archivo", embedded: true, standard14: false }]);
    expect(result.blankPages).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24]);
  });

  it("valid full-wrap cover passes as cover role", () => {
    const bytes = coverPdf();
    const result = verifyKdpPdf({
      ...interiorExpectations(bytes),
      role: "cover_pdf",
      filename: "cover.pdf",
      expectedPageCount: undefined,
      expectedWidthIn: preflight.coverWidthIn,
      expectedHeightIn: preflight.coverHeightIn,
    });
    expect(result.errors).toEqual([]);
    expect(result.passed).toBe(true);
    expect(result.pageCount).toBe(1);
  });

  it("claimed hash mismatch and non-PDF bytes are rejected", () => {
    const bytes = interiorPdf();
    const mismatch = verifyKdpPdf(interiorExpectations(bytes, { claimedSha256: "c".repeat(64) }));
    expect(mismatch.passed).toBe(false);
    expect(mismatch.errors.join(" ")).toMatch(/does not match sha256 computed from actual bytes/);
    const notPdf = verifyKdpPdf(interiorExpectations(Buffer.from("interior")));
    expect(notPdf.passed).toBe(false);
    expect(notPdf.errors.join(" ")).toMatch(/not a PDF/);
  });

  it("wrong page size (trim without bleed) fails", () => {
    const bytes = interiorPdf({ pageWidthPt: specs.trimWidthIn * 72 });
    const result = verifyKdpPdf(interiorExpectations(bytes));
    expect(result.passed).toBe(false);
    expect(result.errors.join(" ")).toMatch(/page 1: size .* != expected/);
  });

  it("unexpected blank page and duplicate pages fail", () => {
    const blank = verifyKdpPdf(interiorExpectations(interiorPdf({ blankOddPage: 3 })));
    expect(blank.passed).toBe(false);
    expect(blank.errors.join(" ")).toMatch(/page 3 is blank/);
    const duplicate = verifyKdpPdf(interiorExpectations(interiorPdf({ duplicate: true })));
    expect(duplicate.passed).toBe(false);
    expect(duplicate.duplicatePageGroups.length).toBeGreaterThan(0);
    expect(duplicate.errors.join(" ")).toMatch(/identical content/);
  });

  it("interior submitted as cover is a role mismatch", () => {
    const result = verifyKdpPdf({
      ...interiorExpectations(interiorPdf()),
      role: "cover_pdf",
      filename: "cover.pdf",
      expectedPageCount: undefined,
      expectedWidthIn: preflight.coverWidthIn,
      expectedHeightIn: preflight.coverHeightIn,
    });
    expect(result.passed).toBe(false);
    expect(result.errors.join(" ")).toMatch(/exactly 1 full-wrap page/);
  });

  it("non-embedded custom font fails; standard-14 unembedded only warns", () => {
    const make = (baseFont: string) => buildPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>",
      `<< /Type /Font /Subtype /Type1 /BaseFont /${baseFont} >>`,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${interiorWpt} ${interiorHpt}] ` +
        "/Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
      streamObject("", "BT /F1 12 Tf 72 700 Td (Hello distinct page one) Tj ET"),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${interiorWpt} ${interiorHpt}] ` +
        "/Resources << /Font << /F1 3 0 R >> >> /Contents 7 0 R >>",
      streamObject("", "BT /F1 12 Tf 72 700 Td (Different page two content here) Tj ET"),
    ]);
    const custom = verifyKdpPdf(interiorExpectations(make("CustomDisplay"), { expectedPageCount: 2, singleSided: false }));
    expect(custom.passed).toBe(false);
    expect(custom.errors.join(" ")).toMatch(/not embedded/);
    const standard = verifyKdpPdf(interiorExpectations(make("Helvetica"), { expectedPageCount: 2, singleSided: false }));
    expect(standard.errors).toEqual([]);
    expect(standard.warnings.join(" ")).toMatch(/standard-14/);
  });

  it("image DPI from placed size: 300 passes, 72 fails", () => {
    const make = (px: number) => buildPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>",
      `<< /Type /XObject /Subtype /Image /Width ${px} /Height ${px} /ColorSpace /DeviceGray /BitsPerComponent 8 >>`,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${interiorWpt} ${interiorHpt}] ` +
        "/Resources << /XObject << /Im1 3 0 R >> >> /Contents 5 0 R >>",
      streamObject("", "q 72 0 0 72 100 100 cm /Im1 Do Q"),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${interiorWpt} ${interiorHpt}] /Contents 7 0 R >>`,
      streamObject("", "100 100 300 400 re S"),
    ]);
    const ok = verifyKdpPdf(interiorExpectations(make(300), { expectedPageCount: 2, singleSided: false }));
    expect(ok.images[0]?.effectiveDpi).toBe(300);
    expect(ok.errors).toEqual([]);
    const low = verifyKdpPdf(interiorExpectations(make(72), { expectedPageCount: 2, singleSided: false }));
    expect(low.images[0]?.effectiveDpi).toBe(72);
    expect(low.passed).toBe(false);
    expect(low.errors.join(" ")).toMatch(/effective DPI 72 below minimum/);
  });

  it("text inside the gutter margin fails", () => {
    const bytes = buildPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${interiorWpt} ${interiorHpt}] ` +
        "/Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
      // Recto page: gutter is the left edge; 10pt = 0.139in < 0.375in minimum.
      streamObject("", "BT /F1 12 Tf 10 700 Td (Too close to the gutter) Tj ET"),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${interiorWpt} ${interiorHpt}] /Contents 7 0 R >>`,
      streamObject("", "100 100 300 400 re S"),
    ]);
    const result = verifyKdpPdf(interiorExpectations(bytes, { expectedPageCount: 2, singleSided: false }));
    expect(result.passed).toBe(false);
    expect(result.errors.join(" ")).toMatch(/gutter/);
  });
});

describe("P0-08 publishing package requires verified bytes", () => {
  function packageReadyEngine() {
    const kdp = new KdpEngine();
    const book = kdp.createProject({
      workspaceId: WS,
      businessId: "biz_0001",
      category: "bold_easy_coloring",
      workingTitle: "Cozy Corners Coloring Book",
      authorName: "TRINITY PRESS",
      actor: "owner",
      specs: { illustrationCount: 10, pageCount: 24, singleSided: true, bleed: true },
    });
    kdp.setMetadata(WS, book.id, {
      description: "Original cozy illustrations.",
      keywords: ["bold and easy coloring"],
      bisacCategories: ["Games & Activities / Coloring Books"],
      listPriceMinor: 999,
      aiDeclaration: { text: "none", images: "ai_generated", translations: "none", tools: ["image-model-x"] },
    });
    kdp.runRightsScreen(WS, book.id);
    kdp.runPreflight(WS, book.id);
    kdp.quoteRoyalty(WS, book.id, {});
    return { kdp, book };
  }

  it("metadata-only package claims are rejected (legacy hash-only shape)", () => {
    const { kdp, book } = packageReadyEngine();
    expect(() => kdp.generatePublishingPackage({
      workspaceId: WS,
      projectId: book.id,
      files: [
        { role: "interior_pdf", sha256: sha256Hex("interior"), filename: "interior.pdf" },
        { role: "cover_pdf", sha256: sha256Hex("cover"), filename: "cover.pdf" },
      ],
    })).toThrow(/metadata-only package claim rejected/);
    expect(kdp.listPackages(book.id)).toHaveLength(0);
  });

  it("byte-verified interior + cover produce a manifest with computed hashes", () => {
    const { kdp, book } = packageReadyEngine();
    const interior = interiorPdf();
    const cover = coverPdf();
    const manifest = kdp.generatePublishingPackage({
      workspaceId: WS,
      projectId: book.id,
      files: [
        { role: "interior_pdf", filename: "interior.pdf", bytes: interior, sha256: sha256(interior) },
        { role: "cover_pdf", filename: "cover.pdf", bytes: cover },
      ],
    });
    expect(manifest.mode).toBe("manual_required");
    expect(manifest.preflightRulesVersion).toBe("kdp-byte-preflight-v1");
    const interiorFile = manifest.files.find((f) => f.role === "interior_pdf");
    expect(interiorFile?.sha256).toBe(sha256(interior));
    expect(interiorFile?.sizeBytes).toBe(interior.byteLength);
    expect(interiorFile?.verification.passed).toBe(true);
    expect(interiorFile?.verification.pageCount).toBe(24);
    expect(manifest.files.find((f) => f.role === "cover_pdf")?.verification.pageCount).toBe(1);
  });

  it("identical interior/cover bytes and hash mismatch are rejected", () => {
    const { kdp, book } = packageReadyEngine();
    const interior = interiorPdf();
    expect(() => kdp.generatePublishingPackage({
      workspaceId: WS,
      projectId: book.id,
      files: [
        { role: "interior_pdf", filename: "interior.pdf", bytes: interior },
        { role: "cover_pdf", filename: "cover.pdf", bytes: interior },
      ],
    })).toThrow(/Publishing package blocked/);
    expect(() => kdp.generatePublishingPackage({
      workspaceId: WS,
      projectId: book.id,
      files: [
        { role: "interior_pdf", filename: "interior.pdf", bytes: interior, sha256: "d".repeat(64) },
        { role: "cover_pdf", filename: "cover.pdf", bytes: coverPdf() },
      ],
    })).toThrow(/does not match sha256 computed from actual bytes/);
  });
});
