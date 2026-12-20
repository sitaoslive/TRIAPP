import { describe, expect, it } from "vitest";
import {
  buildPilotCatalogue,
  DigitalProductFactory,
  DigitalRevenueEngine,
  fixedClock,
  importKdpReportCsv,
  IpAssetEngine,
  PortfolioFinance,
  sequentialIdGenerator,
  sha256Hex,
  type AssetProvenance,
  type LicenseTier,
} from "../src/modules/revenue-engine/index.js";

const WS = "ws-1";
const clock = fixedClock("2026-12-20T12:00:00Z");

const aiProvenance: AssetProvenance = {
  provider: "ai_provider",
  model: "image-model-x",
  createdAt: "2026-12-19T00:00:00Z",
  commercialRights: "ai_generated_commercial_terms",
  rightsEvidenceRef: "provider-terms-2026-12",
  aiGenerated: true,
};

const tiers: LicenseTier[] = [
  { id: "personal", priceMinor: 1200, currency: "USD", maxEndProducts: 1, resaleOfSourceAllowed: false, attributionRequired: false },
  { id: "commercial", priceMinor: 4900, currency: "USD", maxEndProducts: 500, resaleOfSourceAllowed: false, attributionRequired: false },
  { id: "extended_commercial", priceMinor: 14900, currency: "USD", maxEndProducts: null, resaleOfSourceAllowed: false, attributionRequired: false },
];

describe("shared IP / asset engine", () => {
  function ip(): IpAssetEngine {
    return new IpAssetEngine({ clock, ids: sequentialIdGenerator() });
  }

  it("requires provenance with model + rights evidence for AI assets", () => {
    const engine = ip();
    expect(() =>
      engine.registerAsset({
        workspaceId: WS, businessId: "biz1", kind: "illustration", title: "No model",
        content: "art", provenance: { ...aiProvenance, model: undefined },
      }),
    ).toThrow(/generating model/);
    const asset = engine.registerAsset({
      workspaceId: WS, businessId: "biz1", kind: "coloring_page", title: "Botanical 01",
      content: "line-art-bytes", provenance: aiProvenance, licenseTiers: tiers,
      productionCostMinor: 500,
    });
    expect(asset.sha256).toBe(sha256Hex("line-art-bytes"));
    expect(asset.licenseTiers).toHaveLength(3);
  });

  it("blocks commercial use when rights are unknown/restricted or asset is a sample", () => {
    const engine = ip();
    const unknown = engine.registerAsset({
      workspaceId: WS, businessId: "biz1", kind: "illustration", title: "Mystery",
      content: "x",
      provenance: { ...aiProvenance, commercialRights: "unknown" },
    });
    expect(() => engine.assertCommercialUseAllowed(WS, unknown.id)).toThrow(/commercial rights/);
    const sample = engine.registerAsset({
      workspaceId: WS, businessId: "biz1", kind: "illustration", title: "Sample",
      content: "y", provenance: aiProvenance, isSample: true,
    });
    expect(() => engine.assertCommercialUseAllowed(WS, sample.id)).toThrow(/sample fixture/);
  });

  it("derivatives inherit rights and record parent-child lineage", () => {
    const engine = ip();
    const parent = engine.registerAsset({
      workspaceId: WS, businessId: "biz1", kind: "illustration", title: "Parent",
      content: "parent", provenance: aiProvenance, licenseTiers: tiers,
    });
    const child = engine.createDerivative({
      workspaceId: WS, parentAssetId: parent.id, title: "Parent recolored",
      content: "child", transformation: "recolor + crop",
    });
    expect(child.parentAssetId).toBe(parent.id);
    expect(child.provenance.commercialRights).toBe(parent.provenance.commercialRights);
    expect(engine.listDerivatives(WS, parent.id)).toHaveLength(1);
  });

  it("duplicate-listing guard blocks same content/title on same marketplace+format", () => {
    const engine = ip();
    const asset = engine.registerAsset({
      workspaceId: WS, businessId: "biz1", kind: "coloring_page", title: "Cozy 01",
      content: "cozy", provenance: aiProvenance,
    });
    engine.registerListing({
      workspaceId: WS, assetId: asset.id, marketplace: "etsy",
      listingTitle: "Cozy Coloring Pages", format: "digital_download", status: "live",
    });
    expect(() =>
      engine.registerListing({
        workspaceId: WS, assetId: asset.id, marketplace: "etsy",
        listingTitle: "Different Title", format: "digital_download",
      }),
    ).toThrow(/Duplicate listing guard/);
    // Different marketplace is fine.
    expect(
      engine.registerListing({
        workspaceId: WS, assetId: asset.id, marketplace: "gumroad",
        listingTitle: "Cozy Coloring Pages", format: "digital_download",
      }).marketplace,
    ).toBe("gumroad");
  });

  it("KDP Select exclusivity blocks ebook listings elsewhere during the term", () => {
    const engine = ip();
    const asset = engine.registerAsset({
      workspaceId: WS, businessId: "biz1", kind: "text", title: "Ebook manuscript",
      content: "manuscript", provenance: { ...aiProvenance, aiGenerated: false, model: undefined, commercialRights: "owned_original", provider: "owner" },
    });
    const enrollment = engine.enrollKdpSelect({
      workspaceId: WS, assetId: asset.id, termStart: "2026-12-01T00:00:00Z",
    });
    expect(enrollment.termEnd).toBe("2027-03-01T00:00:00.000Z"); // +90 days
    expect(() =>
      engine.registerListing({
        workspaceId: WS, assetId: asset.id, marketplace: "gumroad",
        listingTitle: "My Ebook", format: "ebook",
        now: new Date("2027-01-15T00:00:00Z"),
      }),
    ).toThrow(/KDP Select/);
    // Paperback format is not exclusive; KDP itself is fine.
    expect(
      engine.registerListing({
        workspaceId: WS, assetId: asset.id, marketplace: "gumroad",
        listingTitle: "My Paperback", format: "paperback",
        now: new Date("2027-01-15T00:00:00Z"),
      }).format,
    ).toBe("paperback");
    // After term end, ebook elsewhere is allowed again.
    expect(
      engine.registerListing({
        workspaceId: WS, assetId: asset.id, marketplace: "gumroad",
        listingTitle: "My Ebook", format: "ebook",
        now: new Date("2027-03-02T00:00:00Z"),
      }).format,
    ).toBe("ebook");
  });

  it("reuse profitability tracks cost, attributed revenue (idempotent), reuse count", () => {
    const engine = ip();
    const asset = engine.registerAsset({
      workspaceId: WS, businessId: "biz1", kind: "illustration", title: "Reusable",
      content: "reuse", provenance: aiProvenance, productionCostMinor: 1000,
    });
    engine.recordProductUse(WS, asset.id, "prod-book");
    engine.recordProductUse(WS, asset.id, "prod-bundle");
    engine.recordProductUse(WS, asset.id, "prod-book"); // deduped
    expect(engine.attributeRevenue({ workspaceId: WS, assetId: asset.id, amountMinor: 2500, idempotencyKey: "rev-1" }).recorded).toBe(true);
    expect(engine.attributeRevenue({ workspaceId: WS, assetId: asset.id, amountMinor: 2500, idempotencyKey: "rev-1" }).duplicate).toBe(true);
    const roi = engine.reuseProfitability(WS, asset.id);
    expect(roi.reuseCount).toBe(2);
    expect(roi.attributedRevenueMinor).toBe(2500);
    expect(roi.netMinor).toBe(1500);
    expect(roi.returnMultiple).toBe(2.5);
  });
});

describe("digital product factory", () => {
  function factory(): DigitalProductFactory {
    return new DigitalProductFactory({ clock, ids: sequentialIdGenerator() });
  }

  it("enforces format honesty, preview watermarking, and integrity hashes", () => {
    const f = factory();
    const product = f.createProduct({
      workspaceId: WS, businessId: "biz1", name: "Planner Pack",
      basePriceMinor: 1200, licenseTiers: tiers,
      claims: { pageCount: 30, formats: ["pdf"] },
      verifiedActuals: { pageCount: 30 },
    });
    expect(() =>
      f.addFile({
        workspaceId: WS, productId: product.id, filename: "planner.png",
        format: "pdf", content: "not-a-pdf", role: "deliverable",
      }),
    ).toThrow(/Format honesty/);
    const file = f.addFile({
      workspaceId: WS, productId: product.id, filename: "planner.pdf",
      format: "pdf", content: "%PDF-sample-content", role: "deliverable",
    });
    expect(file.sha256).toBe(sha256Hex("%PDF-sample-content"));
    expect(f.verifyFileIntegrity(WS, product.id, file.id, "%PDF-sample-content")).toBe(true);
    expect(f.verifyFileIntegrity(WS, product.id, file.id, "tampered")).toBe(false);
    expect(() =>
      f.addFile({
        workspaceId: WS, productId: product.id, filename: "preview.png",
        format: "png", content: "preview", role: "preview",
      }),
    ).toThrow(/watermarked/);
    const ready = f.markPublishReady(WS, product.id);
    expect(ready.status).toBe("publish_ready");
  });

  it("blocks publish-ready when claims do not match verified actuals", () => {
    const f = factory();
    const product = f.createProduct({
      workspaceId: WS, businessId: "biz1", name: "Inflated Pack",
      basePriceMinor: 1200, licenseTiers: tiers,
      claims: { pageCount: 100 },
      verifiedActuals: { pageCount: 30 },
    });
    f.addFile({
      workspaceId: WS, productId: product.id, filename: "pack.pdf",
      format: "pdf", content: "pdf", role: "deliverable",
    });
    expect(() => f.markPublishReady(WS, product.id)).toThrow(/claimed pageCount 100/);
  });

  it("variants, versions (strictly increasing, changelog), and bundles with discount math", () => {
    const f = factory();
    const a = f.createProduct({ workspaceId: WS, businessId: "biz1", name: "A", basePriceMinor: 1000, licenseTiers: tiers });
    const b = f.createProduct({ workspaceId: WS, businessId: "biz1", name: "B", basePriceMinor: 2000, licenseTiers: tiers });
    const fileA = f.addFile({ workspaceId: WS, productId: a.id, filename: "a.pdf", format: "pdf", content: "a", role: "deliverable" });
    const variant = f.addVariant({
      workspaceId: WS, productId: a.id, name: "Commercial", priceMinor: 4900,
      fileIds: [fileA.id], licenseTierId: "commercial",
    });
    expect(variant.priceMinor).toBe(4900);
    f.releaseVersion({ workspaceId: WS, productId: a.id, version: "1.0.0", changelog: "Initial", fileIds: [fileA.id] });
    expect(() =>
      f.releaseVersion({ workspaceId: WS, productId: a.id, version: "1.0.0", changelog: "Again", fileIds: [fileA.id] }),
    ).toThrow(/does not increase/);
    const bundle = f.createBundle({
      workspaceId: WS, businessId: "biz1", name: "A+B Bundle",
      componentProductIds: [a.id, b.id], priceMinor: 2400,
    });
    expect(bundle.componentsTotalMinor).toBe(3000);
    expect(bundle.discountMinor).toBe(600);
    expect(bundle.discountBps).toBe(2000);
  });
});

describe("portfolio finance reporting", () => {
  function finance(): PortfolioFinance {
    return new PortfolioFinance({ clock, ids: sequentialIdGenerator() });
  }

  it("separates forecast from actual and royalty from payout; idempotent entries", () => {
    const fin = finance();
    const base = {
      workspaceId: WS, businessId: "biz1", brandId: "TRINITY_PRESS" as const,
      marketplace: "kdp", currency: "USD", occurredAt: "2026-12-10T00:00:00Z",
      sourceRef: "test",
    };
    fin.recordEntry({ ...base, kind: "royalty_earned", basis: "actual", amountMinor: 4725, idempotencyKey: "r1" });
    const dup = fin.recordEntry({ ...base, kind: "royalty_earned", basis: "actual", amountMinor: 4725, idempotencyKey: "r1" });
    expect(dup.duplicate).toBe(true);
    fin.recordEntry({ ...base, kind: "payout_received", basis: "actual", amountMinor: 4000, idempotencyKey: "p1" });
    fin.recordEntry({ ...base, kind: "royalty_earned", basis: "forecast", amountMinor: 10000, idempotencyKey: "f1" });
    fin.recordEntry({ ...base, kind: "provider_cost", basis: "actual", amountMinor: 500, idempotencyKey: "c1" });

    const actual = fin.report({ workspaceId: WS, basis: "actual", fromMonth: "2026-12", toMonth: "2026-12" });
    expect(actual.totals[0]?.royaltiesEarnedMinor).toBe(4725);
    expect(actual.totals[0]?.payoutsReceivedMinor).toBe(4000);
    // Net excludes payout (would double-count settled royalties) and forecast.
    expect(actual.totals[0]?.netMinor).toBe(4725 - 500);
    expect(actual.byBrand[0]?.groupKey).toBe("TRINITY_PRESS");
    expect(actual.byMarketplace[0]?.groupKey).toBe("kdp");
    expect(actual.byMonth[0]?.groupKey).toBe("2026-12");

    const forecast = fin.report({ workspaceId: WS, basis: "forecast", fromMonth: "2026-12", toMonth: "2026-12" });
    expect(forecast.totals[0]?.netMinor).toBe(10000);

    const variance = fin.forecastVsActual({ workspaceId: WS, fromMonth: "2026-12", toMonth: "2026-12", groupBy: "business" });
    expect(variance[0]?.varianceMinor).toBe(4225 - 10000);

    expect(fin.outstandingRoyalties(WS)).toEqual([{ currency: "USD", outstandingMinor: 725 }]);
  });

  it("ingests KDP reports idempotently as royalty_earned", () => {
    const fin = finance();
    const csv = [
      "Royalty Date,Title,ASIN,Units Sold,Royalty,Currency",
      "2026-12-01,Cozy Corners,B0EXAMPLE1,10,31.50,USD",
    ].join("\n");
    const report = importKdpReportCsv(csv);
    const first = fin.ingestKdpReport({ workspaceId: WS, businessId: "biz1", brandId: "TRINITY_PRESS", report });
    const second = fin.ingestKdpReport({ workspaceId: WS, businessId: "biz1", brandId: "TRINITY_PRESS", report });
    expect(first).toEqual({ recorded: 1, duplicates: 0 });
    expect(second).toEqual({ recorded: 0, duplicates: 1 });
  });

  it("adapts existing ledger P&L summary without double-counting", () => {
    const fin = finance();
    const summary = {
      workspaceId: WS,
      grossSalesCents: 10000,
      collectedRevenueCents: 10000,
      settledCashCents: 9500,
      refundsCents: 500,
      chargebacksCents: 0,
      paymentFeesCents: 320,
      providerCostsCents: 200,
      operatingExpensesCents: 100,
      netProfitCents: 8880,
    };
    const first = fin.ingestVerifiedProfitLoss({
      workspaceId: WS, businessId: "biz1", brandId: "TRINITY_DIGITAL", summary, month: "2026-12",
    });
    const second = fin.ingestVerifiedProfitLoss({
      workspaceId: WS, businessId: "biz1", brandId: "TRINITY_DIGITAL", summary, month: "2026-12",
    });
    expect(first.recorded).toBe(5);
    expect(second.duplicates).toBe(5);
    const report = fin.report({ workspaceId: WS, basis: "actual", fromMonth: "2026-12", toMonth: "2026-12" });
    expect(report.totals[0]?.netMinor).toBe(10000 - 500 - 320 - 200 - 100);
  });

  it("break-even units math, null when contribution is non-positive", () => {
    expect(PortfolioFinance.breakEvenUnits({ fixedCostsMinor: 10000, priceMinor: 315, unitCostMinor: 0 }))
      .toEqual({ units: 32, contributionPerUnitMinor: 315 });
    expect(PortfolioFinance.breakEvenUnits({ fixedCostsMinor: 10000, priceMinor: 100, unitCostMinor: 100 }))
      .toBeNull();
    expect(PortfolioFinance.breakEvenUnits({ fixedCostsMinor: 0, priceMinor: 100, unitCostMinor: 10 })?.units)
      .toBe(0);
  });
});

describe("pilot catalogue + facade", () => {
  it("builds 10 sample-labeled pilot manifests, none publishable", () => {
    const catalogue = buildPilotCatalogue();
    expect(catalogue).toHaveLength(10);
    const books = catalogue.filter((m) => m.kind === "coloring_book");
    expect(books.map((b) => b.bookCategory)).toEqual([
      "adult_coloring", "bold_easy_coloring", "educational_coloring",
    ]);
    expect(catalogue.filter((m) => m.kind === "printable_collection")).toHaveLength(3);
    for (const manifest of catalogue) {
      expect(manifest.isSample).toBe(true);
      expect(manifest.status).toBe("spec_only_not_for_publication");
      for (const asset of manifest.fixtureAssets) {
        expect(asset.isSample).toBe(true);
        expect(asset.sampleDescriptor).toMatch(/NOT FINISHED ARTWORK/);
        expect(asset.sha256).toBe(sha256Hex(asset.sampleDescriptor));
      }
    }
    // Deterministic: rebuilding yields identical hashes.
    expect(buildPilotCatalogue()[0]?.fixtureAssets[0]?.sha256)
      .toBe(catalogue[0]?.fixtureAssets[0]?.sha256);
    // Coloring specs follow house defaults.
    expect(books[0]?.bookSpecs?.trimWidthIn).toBe(8.5);
    expect(books[0]?.bookSpecs?.singleSided).toBe(true);
  });

  it("facade composes all engines and snapshot/restore round-trips", () => {
    const engine = new DigitalRevenueEngine({ clock, ids: sequentialIdGenerator() });
    const biz = engine.businesses.createBusiness({
      workspaceId: WS, typeId: "kdp_publishing", name: "Press",
    });
    engine.marketplaces.evaluate({ workspaceId: WS, businessId: biz.id, marketplaceId: "kdp" });
    const restored = DigitalRevenueEngine.restore(engine.snapshot(), { clock });
    expect(restored.businesses.getBusiness(WS, biz.id).name).toBe("Press");
    expect(
      restored.marketplaces.getConnection(WS, "kdp", biz.id)?.state,
    ).toBe("manual_required");
  });
});
