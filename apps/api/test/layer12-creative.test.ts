import { describe, expect, it } from "vitest";
import {
  buildPilotPackage,
  generateColoringBook,
  generatePilotBookPackage,
  generateProceduralPage,
  hammingDistanceHex,
  perceptualHash,
  regenerateBookPage,
  runVisualQa,
  type CreativePageAsset,
} from "../src/modules/revenue-engine/creative-production.js";
import { generateAiDisclosure, runPrintPreflight, resolveBookSpecs } from "../src/modules/revenue-engine/kdp.js";
import { sha256Hex } from "../src/modules/revenue-engine/types.js";

/**
 * Layer 12 creative production: deterministic local procedural generation,
 * visual QA gates, and a real hand-rolled pilot PDF verified from bytes.
 * Sandbox only — USD 0 spend, no publishing, production NO-GO.
 */

const disclosure = () =>
  generateAiDisclosure({
    text: "none",
    images: "ai_generated",
    translations: "none",
    tools: ["local procedural sandbox generator (deterministic, owner-created)"],
  });

describe("deterministic procedural generation", () => {
  it("same seed+theme+page is byte-identical; different seed differs", () => {
    const a = generateProceduralPage({ seed: "pilot-1", theme: "botanical", pageIndex: 3 });
    const b = generateProceduralPage({ seed: "pilot-1", theme: "botanical", pageIndex: 3 });
    const c = generateProceduralPage({ seed: "pilot-2", theme: "botanical", pageIndex: 3 });
    expect(b.svg).toBe(a.svg);
    expect(b.sha256).toBe(a.sha256);
    expect(b.svgPathData).toBe(a.svgPathData);
    expect(c.sha256).not.toBe(a.sha256);
    expect(a.sha256).toBe(sha256Hex(a.svg));
    expect(a.svgPathData.startsWith("M")).toBe(true);
    expect(a.primitives.length).toBeGreaterThan(3);
  });

  it("every asset carries provenance, rights, required AI disclosure, USD 0", () => {
    const book = generateColoringBook({ seed: "pilot-1", theme: "ocean", illustrationCount: 6 });
    for (const page of book.pages) {
      expect(page.provenance.provider).toBe("local_procedural_sandbox");
      expect(page.provenance.commercialRights).toBe("owner_created");
      expect(page.provenance.paidGeneration).toBe(false);
      expect(page.provenance.spendMinor).toBe(0);
      expect(page.aiDisclosure.required).toBe(true);
      expect(page.aiDisclosure.statement).toContain("AI disclosure");
      expect(page.version).toBe(1);
      expect(page.widthPx).toBe(2550); // 8.5in * 300dpi
      expect(page.heightPx).toBe(3300);
    }
    expect(book.spendMinor).toBe(0);
    expect(book.productionVerdict).toBe("NO-GO");
    expect(new Set(book.pages.map((p) => p.sha256)).size).toBe(6);
  });

  it("single-page regeneration changes only that page and bumps versions", () => {
    const book = generateColoringBook({ seed: "regen", theme: "geometric", illustrationCount: 5 });
    const next = regenerateBookPage(book, 3);
    expect(next.version).toBe(book.version + 1);
    for (const page of next.pages) {
      const before = book.pages.find((p) => p.pageIndex === page.pageIndex) as CreativePageAsset;
      if (page.pageIndex === 3) {
        expect(page.sha256).not.toBe(before.sha256);
        expect(page.version).toBe(before.version + 1);
        expect(page.previousSha256).toBe(before.sha256);
      } else {
        expect(page.sha256).toBe(before.sha256);
        expect(page.version).toBe(before.version);
        expect(page.svg).toBe(before.svg);
      }
    }
    // Original book untouched.
    expect(book.pages[2]?.version).toBe(1);
    expect(() => regenerateBookPage(book, 99)).toThrow(/not in book/);
  });
});

describe("visual QA", () => {
  it("passes a freshly generated book (DPI, clarity, margins, no duplicates)", () => {
    const book = generateColoringBook({ seed: "qa-pass", theme: "botanical", illustrationCount: 10 });
    const qa = runVisualQa(book.pages);
    expect(qa.reasons).toEqual([]);
    expect(qa.verdict).toBe("pass");
    expect(qa.passed).toBe(true);
    expect(qa.duplicatePairs).toEqual([]);
    for (const page of qa.pages) {
      expect(page.effectiveDpi).toBe(300);
      expect(page.lineClarityScore).toBeGreaterThan(0.5);
      expect(page.perceptualHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("catches low effective DPI", () => {
    const page = generateProceduralPage({ seed: "dpi", theme: "mandala", pageIndex: 1 });
    const lowRes: CreativePageAsset = { ...page, widthPx: 850, heightPx: 1100 }; // 100 DPI
    const qa = runVisualQa([lowRes]);
    expect(qa.passed).toBe(false);
    expect(qa.pages[0]?.effectiveDpi).toBe(100);
    expect(qa.reasons.join(" ")).toMatch(/effective DPI 100 below minimum 150/);
  });

  it("catches near-duplicates via perceptual hash", () => {
    const book = generateColoringBook({ seed: "dup", theme: "geometric", illustrationCount: 4 });
    const original = book.pages[0] as CreativePageAsset;
    // Same artwork re-issued as another page (new index/label, same primitives).
    const copy: CreativePageAsset = {
      ...original,
      pageIndex: 99,
      metadata: { ...original.metadata, label: "geometric line art page 99" },
    };
    expect(hammingDistanceHex(perceptualHash(original), perceptualHash(copy))).toBe(0);
    const qa = runVisualQa([...book.pages, copy]);
    expect(qa.passed).toBe(false);
    expect(qa.duplicatePairs).toContainEqual({ pages: [1, 99], hammingDistance: 0 });
    expect(qa.reasons.join(" ")).toMatch(/near-duplicates/);
  });

  it("catches margin violations, watermarks, and unintended text", () => {
    const page = generateProceduralPage({ seed: "margin", theme: "ocean", pageIndex: 2 });
    const marginBad: CreativePageAsset = {
      ...page,
      boundsIn: { minX: 0.05, minY: 0.6, maxX: 8.45, maxY: 10.4 },
    };
    expect(runVisualQa([marginBad]).reasons.join(" ")).toMatch(/safe margin/);

    const watermarked: CreativePageAsset = {
      ...page,
      metadata: { textElements: 0, watermark: true, label: "SAMPLE watermark" },
    };
    expect(runVisualQa([watermarked]).reasons.join(" ")).toMatch(/watermark/);

    const withText: CreativePageAsset = {
      ...page,
      metadata: { ...page.metadata, textElements: 2 },
    };
    expect(runVisualQa([withText]).reasons.join(" ")).toMatch(/unintended text/);
  });
});

describe("pilot book PDF package", () => {
  const pilot = (ownerApproval?: { approvedBy: string; reference: string }) =>
    generatePilotBookPackage({
      seed: "pilot-book-1",
      theme: "botanical",
      title: "Calm Botanical Coloring",
      authorName: "Trinity Studio",
      ...(ownerApproval ? { ownerApproval } : {}),
    });

  it("emits real interior + cover PDF bytes that pass byte verification", () => {
    const { manifest, interiorPdf, coverPdf } = pilot();
    const specs = resolveBookSpecs({ illustrationCount: 10, singleSided: true, bleed: true });
    const preflight = runPrintPreflight(specs);
    expect(specs.pageCount).toBe(24);

    for (const bytes of [interiorPdf, coverPdf]) {
      expect(bytes.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
      expect(bytes.toString("latin1")).toContain("%%EOF");
      expect(bytes.toString("latin1")).toContain("startxref");
    }
    const interior = manifest.files.find((f) => f.role === "interior_pdf");
    const cover = manifest.files.find((f) => f.role === "cover_pdf");
    expect(interior?.verification.passed).toBe(true);
    expect(interior?.verification.errors).toEqual([]);
    expect(interior?.verification.pageCount).toBe(24);
    expect(interior?.verification.pageSizesIn[0]).toEqual({
      widthIn: preflight.interiorPageWidthIn, // 8.625 = trim + bleed
      heightIn: preflight.interiorPageHeightIn, // 11.25 = trim + 2*bleed
    });
    // Single-sided blank backs are the even pages after front matter.
    expect(interior?.verification.blankPages).toContain(4);
    expect(cover?.verification.passed).toBe(true);
    expect(cover?.verification.pageCount).toBe(1);
    // Full wrap: bleed + back + spine + front + bleed.
    expect(cover?.verification.pageSizesIn[0]?.widthIn).toBeCloseTo(
      0.125 + 8.5 + preflight.spineWidthIn + 8.5 + 0.125,
      3,
    );
    expect(cover?.verification.pageSizesIn[0]?.heightIn).toBeCloseTo(11.25, 3);
    expect(interior?.sha256).toBe(sha256Hex(interiorPdf));
    expect(cover?.sha256).toBe(sha256Hex(coverPdf));
    expect(interior?.sha256).not.toBe(cover?.sha256);
  });

  it("PDF bytes are deterministic for the same seed", () => {
    const a = pilot();
    const b = pilot();
    expect(b.interiorPdf.equals(a.interiorPdf)).toBe(true);
    expect(b.coverPdf.equals(a.coverPdf)).toBe(true);
    expect(b.manifest.manifestSha256).toBe(a.manifest.manifestSha256);
  });

  it("manifest is manual_required, disclosed, blocked without owner approval", () => {
    const { manifest, qa } = pilot();
    expect(qa.verdict).toBe("pass");
    expect(manifest.manual_required).toBe(true);
    expect(manifest.status).toBe("blocked_pending_owner_approval");
    expect(manifest.publishingBlocked).toBe(true);
    expect(manifest.blockers.join(" ")).toMatch(/owner approval/);
    expect(manifest.note).toMatch(/manually in the KDP dashboard/);
    expect(manifest.aiDisclosure.disclosureRequired).toBe(true);
    expect(manifest.aiDisclosure.statement).toContain("AI disclosure");
    expect(manifest.preflight.passed).toBe(true);
    expect(manifest.spendMinor).toBe(0);
    expect(manifest.revenueMinor).toBe(0);
    expect(manifest.productionVerdict).toBe("NO-GO");
    expect(manifest.assets).toHaveLength(10);
  });

  it("owner approval only unlocks manual upload, never auto-publishing", () => {
    const { manifest } = pilot({ approvedBy: "owner", reference: "approval-2026-12-22" });
    expect(manifest.status).toBe("ready_for_manual_upload");
    expect(manifest.publishingBlocked).toBe(false);
    expect(manifest.manual_required).toBe(true);
    expect(manifest.ownerApproval?.reference).toBe("approval-2026-12-22");
  });

  it("package is blocked without AI disclosure", () => {
    const book = generateColoringBook({ seed: "no-disclosure", theme: "ocean", illustrationCount: 10 });
    expect(() =>
      buildPilotPackage({ book, title: "T", authorName: "A", aiDisclosure: null }),
    ).toThrow(/AI disclosure is required/);
    expect(() => buildPilotPackage({ book, title: "T", authorName: "A" })).toThrow(
      /AI disclosure is required/,
    );
  });

  it("package is blocked when visual QA fails (duplicate pages)", () => {
    const book = generateColoringBook({ seed: "qa-block", theme: "geometric", illustrationCount: 10 });
    const duplicated = {
      ...book,
      pages: book.pages.map((p, i) =>
        i === 1 ? { ...(book.pages[0] as CreativePageAsset), pageIndex: 2 } : p,
      ),
    };
    expect(() =>
      buildPilotPackage({
        book: duplicated,
        title: "T",
        authorName: "A",
        aiDisclosure: disclosure(),
        ownerApproval: { approvedBy: "owner", reference: "ref-1" },
      }),
    ).toThrow(/visual QA failed/);
  });
});
