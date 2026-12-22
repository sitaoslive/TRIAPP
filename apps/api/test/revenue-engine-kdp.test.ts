import { describe, expect, it } from "vitest";
import {
  fixedClock,
  generateAiDisclosure,
  gutterMarginIn,
  importKdpReportCsv,
  KDP_PIPELINE_STAGES,
  KdpEngine,
  parseMoneyToMinor,
  reconcileKdpReport,
  resolveBookSpecs,
  RoyaltyCalculator,
  runPrintPreflight,
  screenRightsBlocklist,
  sequentialIdGenerator,
  sha256Hex,
  spineWidthPerPageIn,
  trimClass,
} from "../src/modules/revenue-engine/index.js";
import { buildKdpCoverPdf, buildKdpInteriorPdf } from "./kdp-pdf-fixtures.js";

const WS = "ws-1";
const clock = fixedClock("2026-12-20T12:00:00Z");

function engine(): KdpEngine {
  return new KdpEngine({ clock, ids: sequentialIdGenerator() });
}

describe("book specs + print preflight math", () => {
  it("defaults to 8.5x11 B/W single-sided with derived page count", () => {
    const specs = resolveBookSpecs();
    expect(specs.trimWidthIn).toBe(8.5);
    expect(specs.trimHeightIn).toBe(11);
    expect(specs.ink).toBe("black_white");
    expect(specs.singleSided).toBe(true);
    expect(specs.illustrationCount).toBe(40);
    expect(specs.pageCount).toBe(84); // 40*2 + 4 front matter
  });

  it("preflight: bleed 0.125, interior size, gutter, spine, cover wrap", () => {
    const specs = resolveBookSpecs({ illustrationCount: 40 }); // 84 pages
    const result = runPrintPreflight(specs);
    expect(result.passed).toBe(true);
    expect(result.bleedIn).toBe(0.125);
    expect(result.interiorPageWidthIn).toBe(8.625); // trim + outside bleed
    expect(result.interiorPageHeightIn).toBe(11.25); // trim + top/bottom bleed
    expect(result.gutterMarginIn).toBe(0.375); // <=150 pages
    expect(result.spineWidthIn).toBeCloseTo(84 * 0.002252, 4);
    expect(result.coverWidthIn).toBeCloseTo(0.125 + 8.5 + result.spineWidthIn + 8.5 + 0.125, 4);
    expect(result.coverHeightIn).toBe(11.25);
    expect(result.spineTextAllowed).toBe(true); // 84 >= 79
  });

  it("spine text prohibited below 79 pages", () => {
    const specs = resolveBookSpecs({ illustrationCount: 30 }); // 64 pages
    const result = runPrintPreflight(specs);
    expect(result.pageCount).toBe(64);
    expect(result.spineTextAllowed).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/Spine text prohibited/);
  });

  it("gutter margin grows with page count; spine multipliers by paper", () => {
    expect(gutterMarginIn(24)).toBe(0.375);
    expect(gutterMarginIn(200)).toBe(0.5);
    expect(gutterMarginIn(400)).toBe(0.625);
    expect(gutterMarginIn(600)).toBe(0.75);
    expect(gutterMarginIn(828)).toBe(0.875);
    expect(spineWidthPerPageIn("white")).toBe(0.002252);
    expect(spineWidthPerPageIn("cream")).toBe(0.0025);
    expect(spineWidthPerPageIn("color")).toBe(0.002347);
  });

  it("fails preflight when single-sided page count is impossible", () => {
    const specs = resolveBookSpecs({ illustrationCount: 50, pageCount: 60 });
    const result = runPrintPreflight(specs);
    expect(result.passed).toBe(false);
    expect(result.errors.join(" ")).toMatch(/Single-sided/);
  });
});

describe("versioned royalty calculator", () => {
  const calc = new RoyaltyCalculator();

  it("verifies the reference example: $9.99 large-trim B/W => $3.15 royalty", () => {
    const quote = calc.quotePaperback({
      marketplace: "US",
      currency: "USD",
      listPriceMinor: 999,
      ink: "black_white",
      trimWidthIn: 8.5,
      trimHeightIn: 11,
      pageCount: 84,
    });
    expect(quote.royaltyRateBps).toBe(6000);
    expect(quote.grossRoyaltyMinor).toBe(599); // round(999 * 0.60)
    expect(quote.printingCostMinor).toBe(284);
    expect(quote.royaltyPerUnitMinor).toBe(315); // $3.15
    expect(quote.trimClass).toBe("large");
    expect(quote.scheduleVersion).toBe("kdp-schedule-v1");
    // Royalty is not gross sales and not gross royalty.
    expect(quote.royaltyPerUnitMinor).not.toBe(quote.listPriceMinor);
    expect(quote.royaltyPerUnitMinor).not.toBe(quote.grossRoyaltyMinor);
  });

  it("applies 50% rate below the $9.99 threshold", () => {
    const quote = calc.quotePaperback({
      marketplace: "US", currency: "USD", listPriceMinor: 998,
      ink: "black_white", trimWidthIn: 8.5, trimHeightIn: 11, pageCount: 84,
    });
    expect(quote.royaltyRateBps).toBe(5000);
    expect(quote.royaltyPerUnitMinor).toBe(499 - 284);
    expect(quote.warnings.join(" ")).toMatch(/lower 50% rate/);
  });

  it("fails closed for unverified printing-cost combinations", () => {
    expect(() =>
      calc.quotePaperback({
        marketplace: "US", currency: "USD", listPriceMinor: 1299,
        ink: "premium_color", trimWidthIn: 8.5, trimHeightIn: 11, pageCount: 84,
      }),
    ).toThrow(/No verified printing-cost rule/);
    expect(() =>
      calc.quotePaperback({
        marketplace: "DE", currency: "EUR", listPriceMinor: 1299,
        ink: "black_white", trimWidthIn: 8.5, trimHeightIn: 11, pageCount: 84,
      }),
    ).toThrow(/No verified printing-cost rule/);
  });

  it("operator-registered schedule versions extend coverage without code changes", () => {
    const custom = new RoyaltyCalculator();
    custom.registerSchedule({
      version: "operator-verified-v2",
      source: "Operator verified against KDP pricing page 2026-12-20",
      effectiveFrom: "2026-12-20",
      paperbackRateBelowThresholdBps: 5000,
      paperbackRateAtOrAboveThresholdBps: 6000,
      paperbackThresholdMinor: 999,
      ebookRateBps: 7000,
      ebookBandMinMinor: 299,
      ebookBandMaxMinor: 999,
      printingCosts: [
        {
          marketplace: "US", format: "paperback", ink: "black_white",
          trimClass: "regular", minPages: 24, maxPages: 110,
          fixedCostMinor: 230, perPageAboveBandMinor: 0,
        },
      ],
    });
    const quote = custom.quotePaperback({
      marketplace: "US", currency: "USD", listPriceMinor: 999,
      ink: "black_white", trimWidthIn: 6, trimHeightIn: 9, pageCount: 100,
      scheduleVersion: "operator-verified-v2",
    });
    expect(quote.trimClass).toBe("regular");
    expect(quote.royaltyPerUnitMinor).toBe(599 - 230);
    expect(trimClass(6.12, 9.21)).toBe("regular");
    expect(trimClass(6.13, 9)).toBe("large");
  });
});

describe("rights gate + AI disclosure", () => {
  it("blocks trademarked terms in metadata", () => {
    const result = screenRightsBlocklist({
      title: "Cute Disney Princess Coloring Book",
      keywords: "princess coloring",
    });
    expect(result.passed).toBe(false);
    expect(result.hits[0]?.term).toBe("disney");
    expect(screenRightsBlocklist({ title: "Botanical Calm Coloring Book" }).passed).toBe(true);
  });

  it("generates disclosure statement and requires tool names", () => {
    const disclosure = generateAiDisclosure({
      text: "none", images: "ai_generated", translations: "none", tools: ["image-model-x"],
    });
    expect(disclosure.disclosureRequired).toBe(true);
    expect(disclosure.statement).toMatch(/Images generated with AI/);
    expect(() =>
      generateAiDisclosure({ text: "ai_generated", images: "none", translations: "none", tools: [] }),
    ).toThrow(/name the tools/);
    const none = generateAiDisclosure({ text: "none", images: "none", translations: "none", tools: [] });
    expect(none.disclosureRequired).toBe(false);
  });
});

describe("book pipeline state machine", () => {
  function project(kdp: KdpEngine) {
    return kdp.createProject({
      workspaceId: WS,
      businessId: "biz_0001",
      category: "bold_easy_coloring",
      workingTitle: "Cozy Corners Coloring Book",
      subtitle: "Bold and easy designs for relaxation",
      authorName: "TRINITY PRESS",
      actor: "owner",
    });
  }

  it("walks opportunity -> monitoring with evidence gates at each stage", () => {
    const kdp = engine();
    const book = project(kdp);
    expect(book.stage).toBe("opportunity");
    expect(KDP_PIPELINE_STAGES).toHaveLength(14);

    const advance = (evidenceRef: string, asin?: string) =>
      kdp.advanceStage({
        workspaceId: WS, projectId: book.id, evidenceRef, actor: "owner",
        ...(asin !== undefined ? { asin } : {}),
      });

    advance("opportunity-assessment-1"); // -> research
    advance("research-notes-1"); // -> brief
    advance("brief-1"); // -> rights
    // Rights gate: screen + AI declaration required.
    expect(() => advance("rights-1")).toThrow(/rights screen/);
    kdp.setMetadata(WS, book.id, {
      description: "50 bold and easy cozy illustrations.",
      keywords: ["bold and easy coloring", "cozy coloring book"],
      bisacCategories: ["Games & Activities / Coloring Books"],
      listPriceMinor: 999,
      aiDeclaration: { text: "none", images: "ai_generated", translations: "none", tools: ["image-model-x"] },
    });
    expect(kdp.runRightsScreen(WS, book.id).passed).toBe(true);
    advance("rights-clearance-1"); // -> outline
    advance("outline-1"); // -> assets
    advance("asset-manifest-1"); // -> editorial
    advance("editorial-qa-1"); // -> layout
    advance("layout-files-1"); // -> preflight
    expect(() => advance("preflight-1")).toThrow(/preflight must pass/);
    expect(kdp.runPreflight(WS, book.id).passed).toBe(true);
    advance("preflight-pass-1"); // -> financial
    expect(() => advance("financial-1")).toThrow(/royalty quote/);
    const quote = kdp.quoteRoyalty(WS, book.id, {});
    expect(quote.royaltyPerUnitMinor).toBe(315);
    advance("financial-1"); // -> approval
    advance("owner-approval-1"); // -> package
    expect(() => advance("package-1")).toThrow(/publishing package/);
    // P0-08: package requires actual verified bytes matching the book spec
    // (default 8.5x11 trim, 40 illustrations single-sided => 84 pages).
    const specs = resolveBookSpecs();
    const preflight = runPrintPreflight(specs);
    const interiorBytes = buildKdpInteriorPdf(specs, preflight);
    const coverBytes = buildKdpCoverPdf(preflight);
    const manifest = kdp.generatePublishingPackage({
      workspaceId: WS,
      projectId: book.id,
      files: [
        {
          role: "interior_pdf", filename: "interior.pdf",
          bytes: interiorBytes, sha256: sha256Hex(interiorBytes),
        },
        {
          role: "cover_pdf", filename: "cover.pdf",
          bytes: coverBytes, sha256: sha256Hex(coverBytes),
        },
      ],
    });
    expect(manifest.mode).toBe("manual_required");
    expect(manifest.checklist.length).toBeGreaterThanOrEqual(8);
    expect(manifest.aiDisclosure.disclosureRequired).toBe(true);
    advance("package-1"); // -> confirmation
    // Confirmation requires real ASIN evidence; engine never assumes publication.
    expect(() => advance("published-trust-me")).toThrow(/ASIN/);
    const done = advance("kdp-dashboard-confirmation", "B0EXAMPLE1");
    expect(done.stage).toBe("monitoring");
    expect(done.asin).toBe("B0EXAMPLE1");
    expect(done.publishedAt).not.toBeNull();
    expect(done.stageHistory).toHaveLength(14);
    expect(() => advance("more")).toThrow(/terminal/);
  });

  it("blocks package generation when metadata/rights are incomplete", () => {
    const kdp = engine();
    const book = project(kdp);
    expect(() =>
      kdp.generatePublishingPackage({
        workspaceId: WS, projectId: book.id,
        files: [{ role: "interior_pdf", sha256: sha256Hex("x"), filename: "interior.pdf" }],
      }),
    ).toThrow(/Publishing package blocked/);
  });

  it("snapshot/restore preserves pipeline state (persistent-state machine)", () => {
    const kdp = engine();
    const book = project(kdp);
    kdp.advanceStage({ workspaceId: WS, projectId: book.id, evidenceRef: "opp-1", actor: "owner" });
    const restored = KdpEngine.restore(kdp.snapshot(), { clock });
    expect(restored.getProject(WS, book.id).stage).toBe("research");
    expect(restored.getProject(WS, book.id).stageHistory).toHaveLength(2);
  });
});

describe("KDP report CSV import + reconciliation", () => {
  const csv = [
    "Royalty Date,Title,ASIN,Marketplace,Format,Units Sold,Royalty,Currency",
    '2026-12-01,"Cozy Corners, Vol. 1",B0EXAMPLE1,US,Paperback,10,31.50,USD',
    "2026-12-15,Cozy Corners Vol. 1,B0EXAMPLE1,US,Paperback,5,15.75,USD",
    "12/20/2026,Unknown Book,B0UNKNOWN9,US,Paperback,2,4.00,USD",
    "not-a-date,Broken,B0BROKEN00,US,Paperback,1,1.00,USD",
  ].join("\n");

  it("imports rows, totals royalties (not gross), rejects bad rows explicitly", () => {
    const report = importKdpReportCsv(csv, { now: new Date("2026-12-20T00:00:00Z") });
    expect(report.rows).toHaveLength(3);
    expect(report.rejectedRows).toHaveLength(1);
    expect(report.totalUnits).toBe(17);
    expect(report.totalsByCurrency).toEqual([{ currency: "USD", royaltyMinor: 3150 + 1575 + 400, units: 17 }]);
    expect(report.rows[0]?.title).toBe("Cozy Corners, Vol. 1");
    expect(report.rows[0]?.month).toBe("2026-12");
    // Deterministic idempotency keys: re-import produces identical keys.
    const again = importKdpReportCsv(csv);
    expect(again.rows.map((r) => r.idempotencyKey)).toEqual(report.rows.map((r) => r.idempotencyKey));
  });

  it("fails closed on missing required columns", () => {
    expect(() => importKdpReportCsv("Foo,Bar\n1,2")).toThrow(/missing required columns/);
  });

  it("reconciles against expected per-unit royalty and flags variance/unknown ASINs", () => {
    const report = importKdpReportCsv(csv);
    const reconciliation = reconcileKdpReport(report, [
      { asin: "B0EXAMPLE1", expectedRoyaltyPerUnitMinor: 315, currency: "USD" },
    ]);
    expect(reconciliation.matchedCount).toBe(1);
    expect(reconciliation.varianceCount).toBe(0);
    expect(reconciliation.unknownAsins).toEqual(["B0UNKNOWN9"]);
    const line = reconciliation.lines.find((l) => l.asin === "B0EXAMPLE1");
    expect(line?.units).toBe(15);
    expect(line?.reportedRoyaltyMinor).toBe(4725);
    expect(line?.expectedRoyaltyMinor).toBe(4725);

    const off = reconcileKdpReport(report, [
      { asin: "B0EXAMPLE1", expectedRoyaltyPerUnitMinor: 300, currency: "USD" },
    ]);
    expect(off.varianceCount).toBe(1);
  });

  it("parses money strings to minor units", () => {
    expect(parseMoneyToMinor("9.99", "x")).toBe(999);
    expect(parseMoneyToMinor("$1,234.56", "x")).toBe(123456);
    expect(parseMoneyToMinor("-2.84", "x")).toBe(-284);
    expect(() => parseMoneyToMinor("abc", "x")).toThrow(/cannot parse/);
  });
});
