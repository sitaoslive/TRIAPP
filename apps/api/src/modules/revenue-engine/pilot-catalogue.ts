import type { BrandId, BusinessTypeId } from "./business-registry.js";
import { resolveBookSpecs, type BookCategory, type BookSpecs } from "./kdp.js";
import { sha256Hex } from "./types.js";

/**
 * Pilot catalogue specifications.
 *
 * Structured manifests for the ten pilot products. Every fixture asset is
 * deterministic, clearly labeled SAMPLE, and carries the sha256 of its
 * sample descriptor text — these are specifications/fixtures for building
 * the real products, NOT finished artwork, and nothing here is published
 * or publish-ready. Sample assets are blocked from commercial use by the
 * IP asset engine (isSample) and sample products cannot be marked
 * publish-ready by the digital product factory.
 */

export interface PilotFixtureAsset {
  filename: string;
  role: "illustration_spec" | "template_spec" | "content_spec" | "cover_spec";
  /** Always true: deterministic sample fixture, not finished artwork. */
  isSample: true;
  sampleDescriptor: string;
  sha256: string;
}

export interface PilotManifest {
  id: string;
  kind:
    | "coloring_book"
    | "printable_collection"
    | "asset_bundle"
    | "template_bundle"
    | "social_template_collection"
    | "automation_package";
  businessTypeId: BusinessTypeId;
  brandId: BrandId;
  title: string;
  status: "spec_only_not_for_publication";
  isSample: true;
  targetMarketplaces: string[];
  /** Suggested list price for planning only; not a market claim. */
  planningPriceMinor: number;
  currency: "USD";
  contents: string[];
  fixtureAssets: PilotFixtureAsset[];
  bookCategory?: BookCategory;
  bookSpecs?: BookSpecs;
  productionChecklist: string[];
}

function fixture(filename: string, role: PilotFixtureAsset["role"], descriptor: string): PilotFixtureAsset {
  const sampleDescriptor = `SAMPLE FIXTURE — NOT FINISHED ARTWORK. ${descriptor}`;
  return {
    filename,
    role,
    isSample: true,
    sampleDescriptor,
    sha256: sha256Hex(sampleDescriptor),
  };
}

const BOOK_CHECKLIST = [
  "Score opportunity with evidence (demand, competition gap, margin)",
  "Register every illustration in IP asset engine with provenance + rights evidence",
  "Rights blocklist screen over title/subtitle/keywords/description",
  "Editorial QA: line weight, closed shapes, single-sided layout, page order",
  "Print preflight pass (trim/bleed/gutter/spine math)",
  "Royalty quote at chosen list price with schedule version recorded",
  "Owner approval, then guided manual KDP publishing package",
  "Order and inspect physical proof before approving for sale",
];

export function buildPilotCatalogue(): PilotManifest[] {
  const adultSpecs = resolveBookSpecs({ illustrationCount: 40 });
  const boldEasySpecs = resolveBookSpecs({ illustrationCount: 50 });
  const educationalSpecs = resolveBookSpecs({ illustrationCount: 30 });

  return [
    {
      id: "pilot-coloring-adult",
      kind: "coloring_book",
      businessTypeId: "kdp_publishing",
      brandId: "TRINITY_PRESS",
      title: "SAMPLE SPEC — Botanical Calm: Adult Coloring Book",
      status: "spec_only_not_for_publication",
      isSample: true,
      targetMarketplaces: ["kdp"],
      planningPriceMinor: 999,
      currency: "USD",
      contents: ["40 botanical illustrations (single-sided)", "Color test page", "How-to-use page"],
      fixtureAssets: [
        fixture("sample-botanical-illustration-spec.txt", "illustration_spec", "Spec for 40 botanical line-art illustrations, bold clean lines, 8.5x11."),
        fixture("sample-botanical-cover-spec.txt", "cover_spec", "Cover spec: partially colored botanical wreath, large readable title."),
      ],
      bookCategory: "adult_coloring",
      bookSpecs: adultSpecs,
      productionChecklist: BOOK_CHECKLIST,
    },
    {
      id: "pilot-coloring-bold-easy",
      kind: "coloring_book",
      businessTypeId: "kdp_publishing",
      brandId: "TRINITY_PRESS",
      title: "SAMPLE SPEC — Cozy Corners: Bold & Easy Coloring Book",
      status: "spec_only_not_for_publication",
      isSample: true,
      targetMarketplaces: ["kdp"],
      planningPriceMinor: 999,
      currency: "USD",
      contents: ["50 bold-and-easy cozy scene illustrations (single-sided)", "Color test page"],
      fixtureAssets: [
        fixture("sample-bold-easy-illustration-spec.txt", "illustration_spec", "Spec for 50 bold-easy illustrations: thick outlines, large shapes, minimal detail."),
        fixture("sample-bold-easy-cover-spec.txt", "cover_spec", "Cover spec: cozy interior scene, chunky typography."),
      ],
      bookCategory: "bold_easy_coloring",
      bookSpecs: boldEasySpecs,
      productionChecklist: BOOK_CHECKLIST,
    },
    {
      id: "pilot-coloring-educational",
      kind: "coloring_book",
      businessTypeId: "kdp_publishing",
      brandId: "TRINITY_PRESS",
      title: "SAMPLE SPEC — Animals of the World: Educational Coloring Book",
      status: "spec_only_not_for_publication",
      isSample: true,
      targetMarketplaces: ["kdp"],
      planningPriceMinor: 999,
      currency: "USD",
      contents: ["30 animal illustrations with fact captions (single-sided)", "Habitat map page", "Answer/fact index"],
      fixtureAssets: [
        fixture("sample-educational-illustration-spec.txt", "illustration_spec", "Spec for 30 educational animal illustrations with verified fact captions."),
        fixture("sample-educational-cover-spec.txt", "cover_spec", "Cover spec: friendly animal group, educational badge."),
      ],
      bookCategory: "educational_coloring",
      bookSpecs: educationalSpecs,
      productionChecklist: [
        ...BOOK_CHECKLIST,
        "Fact-check every caption against a cited source before layout",
      ],
    },
    {
      id: "pilot-printables-planner",
      kind: "printable_collection",
      businessTypeId: "digital_printables",
      brandId: "TRINITY_DIGITAL",
      title: "SAMPLE SPEC — Focus Planner Printable Collection",
      status: "spec_only_not_for_publication",
      isSample: true,
      targetMarketplaces: ["etsy", "gumroad", "payhip"],
      planningPriceMinor: 1200,
      currency: "USD",
      contents: ["Daily/weekly/monthly planner pages", "Habit tracker", "Goal worksheets", "US Letter + A4 PDFs"],
      fixtureAssets: [
        fixture("sample-planner-pages-spec.txt", "template_spec", "Spec for planner printable set, print-ready PDF, Letter + A4."),
      ],
      productionChecklist: [
        "Design pages, export print-ready PDFs (Letter + A4)",
        "Verify claimed page count equals actual PDF page count",
        "Watermarked preview images",
        "License tiers defined (personal default)",
      ],
    },
    {
      id: "pilot-printables-home",
      kind: "printable_collection",
      businessTypeId: "digital_printables",
      brandId: "TRINITY_DIGITAL",
      title: "SAMPLE SPEC — Calm Home Organization Printables",
      status: "spec_only_not_for_publication",
      isSample: true,
      targetMarketplaces: ["etsy", "gumroad", "payhip"],
      planningPriceMinor: 1000,
      currency: "USD",
      contents: ["Cleaning schedules", "Meal planner + grocery lists", "Home maintenance log", "US Letter + A4 PDFs"],
      fixtureAssets: [
        fixture("sample-home-printables-spec.txt", "template_spec", "Spec for home organization printable set."),
      ],
      productionChecklist: [
        "Design pages, export print-ready PDFs (Letter + A4)",
        "Verify claimed page count equals actual PDF page count",
        "Watermarked preview images",
      ],
    },
    {
      id: "pilot-printables-finance",
      kind: "printable_collection",
      businessTypeId: "digital_printables",
      brandId: "TRINITY_DIGITAL",
      title: "SAMPLE SPEC — Money Tracker Printable Collection",
      status: "spec_only_not_for_publication",
      isSample: true,
      targetMarketplaces: ["etsy", "gumroad", "payhip"],
      planningPriceMinor: 1200,
      currency: "USD",
      contents: ["Budget worksheets", "Expense/debt trackers", "Savings challenge pages", "US Letter + A4 PDFs"],
      fixtureAssets: [
        fixture("sample-finance-printables-spec.txt", "template_spec", "Spec for money tracker printable set; no financial-advice claims."),
      ],
      productionChecklist: [
        "Design pages, export print-ready PDFs (Letter + A4)",
        "No earnings/financial-outcome claims in listing copy",
        "Verify claimed page count equals actual PDF page count",
      ],
    },
    {
      id: "pilot-asset-bundle",
      kind: "asset_bundle",
      businessTypeId: "design_bundles",
      brandId: "TRINITY_ASSETS",
      title: "SAMPLE SPEC — Botanical Line Art Asset Bundle",
      status: "spec_only_not_for_publication",
      isSample: true,
      targetMarketplaces: ["gumroad", "payhip", "etsy"],
      planningPriceMinor: 2900,
      currency: "USD",
      contents: ["100 botanical line-art elements (PNG + SVG)", "License document (personal/commercial/extended tiers)"],
      fixtureAssets: [
        fixture("sample-asset-bundle-spec.txt", "content_spec", "Spec for 100-element botanical bundle reusing coloring-book IP with derivative tracking."),
      ],
      productionChecklist: [
        "Every element registered in IP engine with provenance",
        "Derivative relationships recorded for reused illustrations",
        "License tiers + terms document included",
        "ZIP integrity sha256 recorded",
      ],
    },
    {
      id: "pilot-template-productivity",
      kind: "template_bundle",
      businessTypeId: "business_templates",
      brandId: "TRINITY_DIGITAL",
      title: "SAMPLE SPEC — Solo Operator Productivity Template Bundle",
      status: "spec_only_not_for_publication",
      isSample: true,
      targetMarketplaces: ["gumroad", "payhip", "etsy"],
      planningPriceMinor: 3900,
      currency: "USD",
      contents: ["Project tracker spreadsheet", "Client onboarding docs", "Invoice + proposal templates", "Weekly review system"],
      fixtureAssets: [
        fixture("sample-productivity-bundle-spec.txt", "template_spec", "Spec for productivity template bundle (xlsx/docx/pdf)."),
      ],
      productionChecklist: [
        "Templates tested with sample data removed before packaging",
        "Format honesty: each file sold as its real format",
        "Setup instructions included",
      ],
    },
    {
      id: "pilot-social-templates",
      kind: "social_template_collection",
      businessTypeId: "business_templates",
      brandId: "TRINITY_DIGITAL",
      title: "SAMPLE SPEC — Calm Brand Social Template Collection",
      status: "spec_only_not_for_publication",
      isSample: true,
      targetMarketplaces: ["etsy", "gumroad"],
      planningPriceMinor: 2400,
      currency: "USD",
      contents: ["60 social post templates", "20 story templates", "Brand color/font guide"],
      fixtureAssets: [
        fixture("sample-social-templates-spec.txt", "template_spec", "Spec for 80-piece social template collection; editable source links delivered post-purchase."),
      ],
      productionChecklist: [
        "All template fonts/images commercially licensed or original",
        "Claimed template count equals actual count",
        "Watermarked previews",
      ],
    },
    {
      id: "pilot-automation-package",
      kind: "automation_package",
      businessTypeId: "ai_automation_packages",
      brandId: "TRINITY_AUTOMATE",
      title: "SAMPLE SPEC — Lead Follow-Up Automation Package",
      status: "spec_only_not_for_publication",
      isSample: true,
      targetMarketplaces: ["gumroad", "own_store"],
      planningPriceMinor: 14900,
      currency: "USD",
      contents: ["Workflow blueprints", "Setup guide", "Prompt library", "Support tier definition"],
      fixtureAssets: [
        fixture("sample-automation-package-spec.txt", "content_spec", "Spec for lead follow-up automation package; no revenue guarantees."),
      ],
      productionChecklist: [
        "Workflows tested in sandbox with evidence",
        "No income/outcome guarantees in sales copy",
        "Spend guardrails documented (prepaid caps, approvals)",
        "Support boundaries defined",
      ],
    },
  ];
}
