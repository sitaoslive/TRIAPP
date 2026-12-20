import { describe, expect, it } from "vitest";
import { BudgetPolicyError, NotFoundError, PolicyBlockedError } from "../src/errors/app-error.js";
import {
  assessOpportunity,
  BRANDS,
  BUSINESS_TYPES,
  BusinessRegistry,
  fixedClock,
  MarketplaceRegistry,
  sequentialIdGenerator,
  type OpportunityInput,
} from "../src/modules/revenue-engine/index.js";

const WS = "ws-1";
const clock = fixedClock("2026-12-20T12:00:00Z");

function registry(): BusinessRegistry {
  return new BusinessRegistry({ clock, ids: sequentialIdGenerator() });
}

describe("business registry catalogue", () => {
  it("has exactly 20 business types: 4 P0, 6 P1, 10 P2", () => {
    expect(BUSINESS_TYPES).toHaveLength(20);
    expect(BUSINESS_TYPES.filter((t) => t.priority === "P0").map((t) => t.id)).toEqual([
      "kdp_publishing",
      "digital_printables",
      "business_templates",
      "ai_automation_packages",
    ]);
    expect(BUSINESS_TYPES.filter((t) => t.priority === "P1")).toHaveLength(6);
    expect(BUSINESS_TYPES.filter((t) => t.priority === "P2")).toHaveLength(10);
    expect(new Set(BUSINESS_TYPES.map((t) => t.id)).size).toBe(20);
  });

  it("has the 8 TRINITY brands", () => {
    expect(BRANDS.map((b) => b.id)).toEqual([
      "TRINITY_PRESS",
      "TRINITY_DIGITAL",
      "TRINITY_ASSETS",
      "TRINITY_ACADEMY",
      "TRINITY_AUTOMATE",
      "TRINITY_LABS",
      "TRINITY_GOODS",
      "TRINITY_MEDIA",
    ]);
  });
});

describe("business entities: isolation, defaults, modes, pause", () => {
  it("defaults to supervised mode and zero spend budget (prepaid only)", () => {
    const reg = registry();
    const biz = reg.createBusiness({ workspaceId: WS, typeId: "kdp_publishing", name: "Press One" });
    expect(biz.automationMode).toBe("supervised");
    expect(biz.brandId).toBe("TRINITY_PRESS");
    expect(biz.budget).toEqual({
      dailySpendCapMinor: 0,
      monthlySpendCapMinor: 0,
      currency: "USD",
      prepaidOnly: true,
    });
    expect(biz.status).toBe("active");
  });

  it("isolates businesses by workspace", () => {
    const reg = registry();
    const biz = reg.createBusiness({ workspaceId: WS, typeId: "digital_printables", name: "Printables" });
    expect(() => reg.getBusiness("other-ws", biz.id)).toThrow(NotFoundError);
    expect(reg.listBusinesses("other-ws")).toHaveLength(0);
    expect(reg.listBusinesses(WS)).toHaveLength(1);
  });

  it("rejects duplicate slug in same workspace but allows it elsewhere", () => {
    const reg = registry();
    reg.createBusiness({ workspaceId: WS, typeId: "kdp_publishing", name: "Press One" });
    expect(() =>
      reg.createBusiness({ workspaceId: WS, typeId: "ebooks_guides", name: "Press One" }),
    ).toThrow(/already exists/);
    expect(
      reg.createBusiness({ workspaceId: "ws-2", typeId: "kdp_publishing", name: "Press One" }).slug,
    ).toBe("press-one");
  });

  it("blocks any positive spend at default zero budget", () => {
    const reg = registry();
    const biz = reg.createBusiness({ workspaceId: WS, typeId: "kdp_publishing", name: "Press" });
    expect(() =>
      reg.authorizeSpend({
        workspaceId: WS,
        businessId: biz.id,
        amountMinor: 1,
        currency: "USD",
        purpose: "image generation",
        approvalRef: "owner-ok",
      }),
    ).toThrow(BudgetPolicyError);
    const zero = reg.authorizeSpend({
      workspaceId: WS,
      businessId: biz.id,
      amountMinor: 0,
      currency: "USD",
      purpose: "free operation",
    });
    expect(zero.amountMinor).toBe(0);
  });

  it("enforces USD 5/day ceiling on caps and aggregate spend", () => {
    const reg = registry();
    expect(() =>
      reg.createBusiness({
        workspaceId: WS,
        typeId: "kdp_publishing",
        name: "Too Big",
        dailySpendCapMinor: 501,
        monthlySpendCapMinor: 501,
      }),
    ).toThrow(BudgetPolicyError);

    const a = reg.createBusiness({
      workspaceId: WS, typeId: "kdp_publishing", name: "A",
      dailySpendCapMinor: 400, monthlySpendCapMinor: 4000, automationMode: "controlled",
    });
    const b = reg.createBusiness({
      workspaceId: WS, typeId: "digital_printables", name: "B",
      dailySpendCapMinor: 400, monthlySpendCapMinor: 4000, automationMode: "controlled",
    });
    reg.authorizeSpend({ workspaceId: WS, businessId: a.id, amountMinor: 400, currency: "USD", purpose: "x" });
    // Aggregate across businesses would exceed 500 even though B is under its own cap.
    expect(() =>
      reg.authorizeSpend({ workspaceId: WS, businessId: b.id, amountMinor: 101, currency: "USD", purpose: "y" }),
    ).toThrow(/global USD 5\/day/);
    const ok = reg.authorizeSpend({ workspaceId: WS, businessId: b.id, amountMinor: 100, currency: "USD", purpose: "y" });
    expect(ok.remainingGlobalDailyCapMinor).toBe(0);
  });

  it("supervised mode requires approvalRef; controlled does not", () => {
    const reg = registry();
    const biz = reg.createBusiness({
      workspaceId: WS, typeId: "ai_automation_packages", name: "Auto",
      dailySpendCapMinor: 500, monthlySpendCapMinor: 5000,
    });
    expect(() =>
      reg.authorizeSpend({ workspaceId: WS, businessId: biz.id, amountMinor: 100, currency: "USD", purpose: "api" }),
    ).toThrow(PolicyBlockedError);
    const approved = reg.authorizeSpend({
      workspaceId: WS, businessId: biz.id, amountMinor: 100, currency: "USD",
      purpose: "api", approvalRef: "owner-2026-12-20",
    });
    expect(approved.approvalRef).toBe("owner-2026-12-20");
    reg.setAutomationMode(WS, biz.id, "controlled");
    expect(
      reg.authorizeSpend({ workspaceId: WS, businessId: biz.id, amountMinor: 50, currency: "USD", purpose: "api" }).mode,
    ).toBe("controlled");
  });

  it("pause and emergency stop block spend and operability until resumed", () => {
    const reg = registry();
    const biz = reg.createBusiness({
      workspaceId: WS, typeId: "kdp_publishing", name: "Press",
      dailySpendCapMinor: 500, monthlySpendCapMinor: 5000, automationMode: "advanced",
    });
    reg.pauseBusiness(WS, biz.id, "owner pause");
    expect(() => reg.assertBusinessOperable(WS, biz.id)).toThrow(PolicyBlockedError);
    reg.resumeBusiness(WS, biz.id);
    expect(reg.assertBusinessOperable(WS, biz.id).status).toBe("active");
    reg.emergencyStopBusiness(WS, biz.id, "rights concern");
    expect(() =>
      reg.authorizeSpend({ workspaceId: WS, businessId: biz.id, amountMinor: 0, currency: "USD", purpose: "x" }),
    ).toThrow(/emergency-stopped/);
    reg.resumeBusiness(WS, biz.id);
    expect(reg.getBusiness(WS, biz.id).statusReason).toBeNull();
  });

  it("snapshot/restore preserves businesses and spend", () => {
    const reg = registry();
    const biz = reg.createBusiness({
      workspaceId: WS, typeId: "kdp_publishing", name: "Press",
      dailySpendCapMinor: 500, monthlySpendCapMinor: 5000, automationMode: "controlled",
    });
    reg.authorizeSpend({ workspaceId: WS, businessId: biz.id, amountMinor: 200, currency: "USD", purpose: "x" });
    const restored = BusinessRegistry.restore(reg.snapshot(), { clock });
    expect(restored.getBusiness(WS, biz.id).name).toBe("Press");
    expect(restored.globalSpentOnDay("2026-12-20")).toBe(200);
  });
});

const evidence = [{ source: "manual_research_note", ref: "note-1", observedAt: "2026-12-19T00:00:00Z" }];

function opportunity(overrides?: Partial<OpportunityInput>): OpportunityInput {
  return {
    businessId: "biz_0001",
    title: "Bold-easy coloring book",
    criteria: [
      { key: "demand", score: 80, confidence: 0.9, evidence },
      { key: "competition_gap", score: 70, confidence: 0.8, evidence },
      { key: "margin_potential", score: 75, confidence: 0.9, evidence },
      { key: "production_feasibility", score: 90, confidence: 1, evidence },
      { key: "ip_reusability", score: 85, confidence: 0.9, evidence },
      { key: "channel_fit", score: 80, confidence: 0.9, evidence },
    ],
    compliance: { status: "pass", checks: ["blocklist screen"], evidence },
    budget: { estimatedSetupCostMinor: 2000, availableBudgetMinor: 5000, currency: "USD" },
    scenarios: {
      unitsPerMonth: { conservative: 10, base: 40, optimistic: 120 },
      priceMinor: 315,
      unitCostMinor: 0,
      monthlyFixedCostMinor: 0,
      currency: "USD",
      evidence,
    },
    ...overrides,
  };
}

describe("opportunity scoring", () => {
  it("pursues a well-evidenced profitable opportunity with 3 scenarios", () => {
    const result = assessOpportunity(opportunity());
    expect(result.verdict).toBe("pursue");
    expect(result.evidenceComplete).toBe(true);
    expect(result.scenarios.map((s) => s.name)).toEqual(["conservative", "base", "optimistic"]);
    expect(result.scenarios[1]?.monthlyProfitMinor).toBe(40 * 315);
    expect(result.scenarios[1]?.paybackMonths).toBe(1); // ceil(2000/12600)
    expect(result.confidenceAdjustedScore).toBeLessThan(result.weightedScore as number);
  });

  it("hard-rejects on compliance fail/unknown regardless of score", () => {
    for (const status of ["fail", "unknown"] as const) {
      const result = assessOpportunity(
        opportunity({ compliance: { status, checks: [], evidence } }),
      );
      expect(result.verdict).toBe("hard_reject_compliance");
      expect(result.weightedScore).toBeNull();
    }
  });

  it("hard-rejects when setup cost exceeds authorized budget", () => {
    const result = assessOpportunity(
      opportunity({ budget: { estimatedSetupCostMinor: 6000, availableBudgetMinor: 5000, currency: "USD" } }),
    );
    expect(result.verdict).toBe("hard_reject_budget");
  });

  it("returns insufficient_evidence without evidence or with low confidence — never invents data", () => {
    const noEvidence = opportunity();
    noEvidence.criteria = noEvidence.criteria.map((c) => ({ ...c, evidence: [] }));
    expect(assessOpportunity(noEvidence).verdict).toBe("insufficient_evidence");

    const lowConfidence = opportunity();
    lowConfidence.criteria = lowConfidence.criteria.map((c) => ({ ...c, confidence: 0.2 }));
    const result = assessOpportunity(lowConfidence);
    expect(result.verdict).toBe("insufficient_evidence");
    expect(result.reasons.join(" ")).toMatch(/confidence/);
  });

  it("rejects unordered scenarios instead of reordering forecasts", () => {
    const bad = opportunity();
    bad.scenarios = { ...bad.scenarios, unitsPerMonth: { conservative: 50, base: 40, optimistic: 120 } };
    expect(() => assessOpportunity(bad)).toThrow(/conservative <= base <= optimistic/);
  });

  it("supports configurable weights", () => {
    const result = assessOpportunity(
      opportunity({
        criteria: [{ key: "demand", score: 100, confidence: 1, evidence }],
        weights: { demand: 1 },
      }),
    );
    expect(result.weightedScore).toBe(100);
    expect(result.verdict).toBe("pursue");
  });
});

describe("marketplace registry honesty", () => {
  it("missing credentials => not_configured with instructions", () => {
    const reg = new MarketplaceRegistry({ clock });
    const etsy = reg.evaluate({ workspaceId: WS, marketplaceId: "etsy", presentCredentialKeys: [] });
    expect(etsy.state).toBe("not_configured");
    expect(etsy.missingCredentialKeys).toContain("ETSY_API_KEY");
    expect(etsy.setupInstructions).toMatch(/OAuth/);
    expect(reg.isApiConnected(WS, "etsy")).toBe(false);
  });

  it("manual channels (kdp/payhip/framer/affiliates) are manual_required and cannot claim connected", () => {
    const reg = new MarketplaceRegistry({ clock });
    for (const id of ["kdp", "payhip", "framer", "affiliates"] as const) {
      expect(reg.evaluate({ workspaceId: WS, marketplaceId: id }).state).toBe("manual_required");
      expect(() =>
        reg.recordVerification({
          workspaceId: WS, marketplaceId: id, outcome: "connected", evidenceRef: "fake",
        }),
      ).toThrow(/manual channel/);
    }
  });

  it("credentials present => authorization_required until verified with evidence", () => {
    const reg = new MarketplaceRegistry({ clock });
    const gumroad = reg.evaluate({
      workspaceId: WS, marketplaceId: "gumroad", presentCredentialKeys: ["GUMROAD_ACCESS_TOKEN"],
    });
    expect(gumroad.state).toBe("authorization_required");
    const verified = reg.recordVerification({
      workspaceId: WS, marketplaceId: "gumroad", outcome: "sandbox_verified",
      evidenceRef: "adapter-check-2026-12-20",
    });
    expect(verified.state).toBe("sandbox_verified");
    expect(verified.lastVerifiedAt).not.toBeNull();
    expect(reg.isApiConnected(WS, "gumroad")).toBe(true);
    const failed = reg.recordVerification({
      workspaceId: WS, marketplaceId: "gumroad", outcome: "error",
      evidenceRef: "adapter-check-2", error: "401 from provider",
    });
    expect(failed.state).toBe("error");
    expect(failed.lastError).toBe("401 from provider");
  });

  it("defines all 10 marketplaces with capability honesty", () => {
    const reg = new MarketplaceRegistry({ clock });
    const definitions = reg.listDefinitions();
    expect(definitions).toHaveLength(10);
    const kdp = definitions.find((d) => d.id === "kdp");
    expect(kdp?.capabilities.apiListing).toBe(false);
    expect(kdp?.capabilities.manualPublishing).toBe(true);
    expect(kdp?.capabilities.reportImport).toBe(true);
  });
});
