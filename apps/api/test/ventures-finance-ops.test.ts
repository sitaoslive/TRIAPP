import { describe, expect, it } from "vitest";
import {
  assertActualLedgerEntry,
  attributeRevenue,
  calculateBreakEven,
  calculateCac,
  calculateIllustrativeMix,
  calculateLtvMinor,
  calculateMargins,
  calculatePayback,
  calculateRetention,
  classifyLedgerCandidate,
  configureServicePrice,
  evaluateAgentAccess,
  evaluateOmniRouteBudget,
  evaluateSentinelChecklist,
  evaluateServiceLicenseGate,
  getVentureService,
  listScheduledIntelligence,
  listVentureServices,
  NON_ACTUAL_LEDGER_KINDS,
  parseVenturesEnv,
  recommendProfitabilityAction,
  runScenarioEngine,
  SENTINEL_CHECKLIST,
  summarizeAttribution,
  VENTURE_ROLE_DESCRIPTORS,
  VENTURE_SERVICES,
  VenturePortfolioRegistry,
  VenturesEmergencyControls,
  venturesFinanceOpsCounts,
  type LedgerCandidateKind,
} from "../src/modules/ventures/finance-ops.js";

describe("service catalogue", () => {
  it("covers BI/SEO/acquisition/product/recurring under Growth/Automate/Labs", () => {
    const categories = new Set(VENTURE_SERVICES.map((s) => s.category));
    expect(categories).toEqual(
      new Set(["business_intelligence", "seo", "acquisition", "product", "recurring"]),
    );
    const brands = new Set(VENTURE_SERVICES.map((s) => s.brand));
    expect(brands).toEqual(new Set(["TRINITY_GROWTH", "TRINITY_AUTOMATE", "TRINITY_LABS"]));
  });

  it("labels every price proposed_not_verified and configurable", () => {
    for (const s of VENTURE_SERVICES) {
      expect(s.priceStatus).toBe("proposed_not_verified");
      expect(s.priceConfigurable).toBe(true);
      expect(s.priceRangeMinor.max).toBeGreaterThanOrEqual(s.priceRangeMinor.min);
      expect(s.priceRangeMinor.min).toBeGreaterThan(0);
    }
  });

  it("filters by brand/category and rejects unknown ids", () => {
    expect(listVentureServices({ category: "seo" }).every((s) => s.category === "seo")).toBe(true);
    expect(listVentureServices({ brand: "TRINITY_LABS" }).length).toBeGreaterThan(0);
    expect(() => getVentureService("nope")).toThrow(/Unknown venture service/);
  });

  it("configures a price range while keeping proposed status", () => {
    const configured = configureServicePrice("growth-seo-audit", { minMinor: 100, maxMinor: 200 });
    expect(configured.priceRangeMinor).toEqual({ min: 100, max: 200, currency: "USD" });
    expect(configured.priceStatus).toBe("proposed_not_verified");
    expect(() => configureServicePrice("growth-seo-audit", { minMinor: 300, maxMinor: 200 })).toThrow();
  });

  it("license-gates upstream-powered services until verified", () => {
    const upstream = VENTURE_SERVICES.find((s) => s.upstreamPowered)!;
    expect(evaluateServiceLicenseGate(upstream.id, "unverified").allowed).toBe(false);
    expect(evaluateServiceLicenseGate(upstream.id, "prohibited").allowed).toBe(false);
    expect(evaluateServiceLicenseGate(upstream.id, "not_applicable").allowed).toBe(false);
    expect(evaluateServiceLicenseGate(upstream.id, "verified_permissive").allowed).toBe(true);
    expect(evaluateServiceLicenseGate(upstream.id, "verified_copyleft_reviewed").allowed).toBe(true);
  });

  it("does not gate non-upstream services", () => {
    const plain = VENTURE_SERVICES.find((s) => !s.upstreamPowered)!;
    const result = evaluateServiceLicenseGate(plain.id, "unverified");
    expect(result.allowed).toBe(true);
    expect(result.gateRequired).toBe(false);
  });
});

describe("pricing/profitability calculators", () => {
  it("calculates gross/contribution/net margins", () => {
    const m = calculateMargins({ revenueMinor: 100_000, cogsMinor: 30_000, variableCostsMinor: 10_000, fixedCostsMinor: 20_000 });
    expect(m.grossProfitMinor).toBe(70_000);
    expect(m.grossMarginRatio).toBe(0.7);
    expect(m.contributionMinor).toBe(60_000);
    expect(m.contributionMarginRatio).toBe(0.6);
    expect(m.netMinor).toBe(40_000);
    expect(m.netMarginRatio).toBe(0.4);
  });

  it("returns null margin ratios at zero revenue", () => {
    const m = calculateMargins({ revenueMinor: 0, cogsMinor: 0, fixedCostsMinor: 500 });
    expect(m.grossMarginRatio).toBeNull();
    expect(m.netMinor).toBe(-500);
  });

  it("rejects non-integer money", () => {
    expect(() => calculateMargins({ revenueMinor: 10.5, cogsMinor: 0 })).toThrow(/integer minor/);
  });

  it("calculates break-even units and revenue", () => {
    const be = calculateBreakEven({ pricePerUnitMinor: 10_000, variableCostPerUnitMinor: 4_000, fixedCostsMinor: 60_000 });
    expect(be.breakEvenUnits).toBe(10);
    expect(be.breakEvenRevenueMinor).toBe(100_000);
    expect(be.reachable).toBe(true);
  });

  it("reports unreachable break-even when contribution <= 0", () => {
    const be = calculateBreakEven({ pricePerUnitMinor: 4_000, variableCostPerUnitMinor: 4_000, fixedCostsMinor: 60_000 });
    expect(be.breakEvenUnits).toBeNull();
    expect(be.reachable).toBe(false);
  });

  it("calculates CAC and null CAC with no customers", () => {
    expect(calculateCac({ acquisitionSpendMinor: 50_000, customersAcquired: 25 }).cacMinor).toBe(2_000);
    expect(calculateCac({ acquisitionSpendMinor: 50_000, customersAcquired: 0 }).cacMinor).toBeNull();
  });

  it("calculates payback months and never-payback", () => {
    expect(calculatePayback({ cacMinor: 12_000, monthlyContributionPerCustomerMinor: 3_000 }).paybackMonths).toBe(4);
    expect(calculatePayback({ cacMinor: 12_000, monthlyContributionPerCustomerMinor: 0 }).paybackMonths).toBeNull();
  });

  it("calculates churn/retention", () => {
    const r = calculateRetention({ startingCustomers: 200, retainedCustomers: 170 });
    expect(r.retentionRatio).toBe(0.85);
    expect(r.churnRatio).toBe(0.15);
    expect(calculateRetention({ startingCustomers: 0, retainedCustomers: 0 }).churnRatio).toBeNull();
    expect(() => calculateRetention({ startingCustomers: 10, retainedCustomers: 11 })).toThrow();
  });

  it("calculates LTV and null LTV at zero churn", () => {
    expect(calculateLtvMinor({ monthlyContributionPerCustomerMinor: 1_000, monthlyChurnRatio: 0.05 })).toBe(20_000);
    expect(calculateLtvMinor({ monthlyContributionPerCustomerMinor: 1_000, monthlyChurnRatio: 0 })).toBeNull();
  });
});

describe("scenario engine and illustrative mix", () => {
  const base = {
    clients: 10,
    pricePerClientMonthlyMinor: 50_000,
    monthlyChurnRatio: 0.05,
    variableCostPerClientMonthlyMinor: 10_000,
    fixedCostsMonthlyMinor: 100_000,
    months: 6,
  };

  it("produces conservative < base < optimistic, all hypothetical", () => {
    const [conservative, baseResult, optimistic] = runScenarioEngine(base);
    expect(conservative!.projectedRevenueMinor).toBeLessThan(baseResult!.projectedRevenueMinor);
    expect(baseResult!.projectedRevenueMinor).toBeLessThan(optimistic!.projectedRevenueMinor);
    for (const s of [conservative!, baseResult!, optimistic!]) {
      expect(s.hypothetical).toBe(true);
      expect(s.basis).toBe("hypothetical");
      expect(s.label).toBe("hypothetical_scenario_not_revenue");
      expect(s.assumptions.months).toBe(6);
    }
  });

  it("is deterministic and validates assumptions", () => {
    expect(runScenarioEngine(base)).toEqual(runScenarioEngine(base));
    expect(() => runScenarioEngine({ ...base, monthlyChurnRatio: 2 })).toThrow();
    expect(() => runScenarioEngine({ ...base, months: 0 })).toThrow();
  });

  it("scenario output is rejected by the ledger guard", () => {
    const [scenario] = runScenarioEngine(base);
    expect(
      classifyLedgerCandidate({ kind: "hypothetical", basis: scenario!.basis, amountMinor: scenario!.projectedRevenueMinor })
        .mayEnterActualLedger,
    ).toBe(false);
  });

  it("calculates an illustrative mix labeled hypothetical", () => {
    const mix = calculateIllustrativeMix({
      totalClients: 100,
      lines: [
        { serviceId: "growth-seo-audit", shareRatio: 0.6, priceMinor: 100_000, variableCostMinor: 40_000 },
        { serviceId: "automate-automation-care-plan", shareRatio: 0.4, priceMinor: 50_000, variableCostMinor: 10_000 },
      ],
    });
    expect(mix.hypothetical).toBe(true);
    expect(mix.weightedPriceMinor).toBe(80_000);
    expect(mix.projectedRevenueMinor).toBe(8_000_000);
    expect(mix.projectedContributionMinor).toBe(5_200_000);
  });

  it("rejects mix shares that do not sum to 1", () => {
    expect(() =>
      calculateIllustrativeMix({
        totalClients: 10,
        lines: [{ serviceId: "growth-seo-audit", shareRatio: 0.5, priceMinor: 1, variableCostMinor: 0 }],
      }),
    ).toThrow(/sum to 1/);
  });
});

describe("revenue attribution", () => {
  const touches = [
    { channel: "organic_search", occurredAt: "2026-12-01T00:00:00Z" },
    { channel: "email_consented", occurredAt: "2026-12-10T00:00:00Z" },
  ];

  it("attributes first touch and last touch differently", () => {
    expect(attributeRevenue({ revenueMinor: 10_000, touchpoints: touches, model: "first_touch" }).channel).toBe("organic_search");
    expect(attributeRevenue({ revenueMinor: 10_000, touchpoints: touches, model: "last_touch" }).channel).toBe("email_consented");
  });

  it("never claims causation", () => {
    const r = attributeRevenue({ revenueMinor: 10_000, touchpoints: touches, model: "last_touch" });
    expect(r.causationClaim).toBe(false);
    expect(r.note).toMatch(/does not prove/);
  });

  it("makes unattributed explicit for no/unknown touches", () => {
    expect(attributeRevenue({ revenueMinor: 5_000, touchpoints: [], model: "first_touch" }).channel).toBe("unattributed");
    expect(
      attributeRevenue({ revenueMinor: 5_000, touchpoints: [{ channel: "mystery", occurredAt: "2026-12-01T00:00:00Z" }], model: "last_touch" }).channel,
    ).toBe("unattributed");
  });

  it("summarizes by channel including unattributed", () => {
    const summary = summarizeAttribution([
      attributeRevenue({ revenueMinor: 10_000, touchpoints: touches, model: "last_touch" }),
      attributeRevenue({ revenueMinor: 3_000, touchpoints: [], model: "last_touch" }),
    ]);
    expect(summary).toEqual([
      { channel: "email_consented", revenueMinor: 10_000, causationClaim: false },
      { channel: "unattributed", revenueMinor: 3_000, causationClaim: false },
    ]);
  });
});

describe("profitability recommendation", () => {
  const profitable = { basis: "actual" as const, revenueMinor: 100_000, cogsMinor: 30_000, fixedCostsMinor: 20_000, periodsObserved: 3 };

  it("continues profitable actuals and never auto-increases spend", () => {
    const r = recommendProfitabilityAction(profitable);
    expect(r.recommendation).toBe("continue");
    expect(r.autoSpendIncrease).toBe(false);
    expect(r.requiresOwnerApprovalForSpend).toBe(true);
  });

  it("expands only on strong margin + growth + controlled churn", () => {
    const r = recommendProfitabilityAction({ ...profitable, revenueTrendRatio: 0.2, churnRatio: 0.05 });
    expect(r.recommendation).toBe("expand");
    expect(r.autoSpendIncrease).toBe(false);
  });

  it("reprices when contribution is negative", () => {
    expect(recommendProfitabilityAction({ ...profitable, cogsMinor: 120_000 }).recommendation).toBe("reprice");
  });

  it("reduces when net negative and declining, improves when net negative flat", () => {
    const losing = { ...profitable, fixedCostsMinor: 90_000 };
    expect(recommendProfitabilityAction({ ...losing, revenueTrendRatio: -0.3 }).recommendation).toBe("reduce");
    expect(recommendProfitabilityAction(losing).recommendation).toBe("improve");
  });

  it("pauses then retires zero-revenue cost burn", () => {
    const zero = { basis: "actual" as const, revenueMinor: 0, cogsMinor: 0, fixedCostsMinor: 10_000 };
    expect(recommendProfitabilityAction({ ...zero, periodsObserved: 1 }).recommendation).toBe("pause");
    expect(recommendProfitabilityAction({ ...zero, periodsObserved: 3 }).recommendation).toBe("retire");
  });

  it("refuses forecast/hypothetical inputs", () => {
    expect(recommendProfitabilityAction({ ...profitable, basis: "forecast" }).recommendation).toBe("insufficient_actuals");
    expect(recommendProfitabilityAction({ ...profitable, basis: "hypothetical" }).recommendation).toBe("insufficient_actuals");
    expect(recommendProfitabilityAction({ ...profitable, periodsObserved: 0 }).recommendation).toBe("insufficient_actuals");
  });
});

describe("ledger-entry guard (one ledger, actuals only)", () => {
  it.each(NON_ACTUAL_LEDGER_KINDS as LedgerCandidateKind[])(
    "rejects %s from the actual ledger",
    (kind) => {
      const result = classifyLedgerCandidate({ kind, amountMinor: 100_000 });
      expect(result.mayEnterActualLedger).toBe(false);
      expect(result.classification).toBe("non_actual");
      expect(result.financeEntryKind).toBeNull();
      expect(() => assertActualLedgerEntry({ kind, amountMinor: 100_000 })).toThrow(/Rejected from actual ledger/);
    },
  );

  it("rejects non-actual basis even for settled kinds", () => {
    expect(classifyLedgerCandidate({ kind: "settled_payment", basis: "forecast", amountMinor: 1 }).mayEnterActualLedger).toBe(false);
    expect(classifyLedgerCandidate({ kind: "settled_payment", basis: "simulated", amountMinor: 1 }).mayEnterActualLedger).toBe(false);
  });

  it("maps settled actuals onto existing FinanceEntryKind vocabulary", () => {
    expect(assertActualLedgerEntry({ kind: "settled_payment", basis: "actual", amountMinor: 5_000 }).financeEntryKind).toBe("gross_sale");
    expect(assertActualLedgerEntry({ kind: "payout_received", amountMinor: 5_000 }).financeEntryKind).toBe("payout_received");
    expect(assertActualLedgerEntry({ kind: "refund_settled", amountMinor: -5_000 }).financeEntryKind).toBe("refund");
    expect(assertActualLedgerEntry({ kind: "expense_paid", amountMinor: -5_000 }).financeEntryKind).toBe("operating_expense");
  });
});

describe("venture registry, business isolation, QUANT isolation", () => {
  function registry(): VenturePortfolioRegistry {
    const r = new VenturePortfolioRegistry();
    r.registerVenture({ id: "v1", workspaceId: "ws1", businessId: "biz-a", name: "Growth A", brand: "TRINITY_GROWTH" });
    r.registerVenture({ id: "v2", workspaceId: "ws1", businessId: "biz-b", name: "Labs B", brand: "TRINITY_LABS" });
    return r;
  }

  it("registers isolated ventures and filters per business", () => {
    const r = registry();
    expect(r.listVentures({ businessId: "biz-a" }).map((v) => v.id)).toEqual(["v1"]);
    expect(r.getVenture("v1").isolated).toBe(true);
    expect(() => r.registerVenture({ id: "v1", workspaceId: "ws1", businessId: "biz-a", name: "dup", brand: "TRINITY_GROWTH" })).toThrow();
  });

  it("keeps per-business records separate and rejects cross-business writes", () => {
    const r = registry();
    r.addBusinessRecord({ id: "r1", ventureId: "v1", businessId: "biz-a", kind: "note", summary: "A record" });
    expect(r.listBusinessRecords("biz-a")).toHaveLength(1);
    expect(r.listBusinessRecords("biz-b")).toHaveLength(0);
    expect(() =>
      r.addBusinessRecord({ id: "r2", ventureId: "v1", businessId: "biz-b", kind: "note", summary: "leak" }),
    ).toThrow(/isolation/);
  });

  it("snapshot/restore round-trips", () => {
    const r = registry();
    r.addBusinessRecord({ id: "r1", ventureId: "v2", businessId: "biz-b", kind: "note", summary: "B" });
    const restored = VenturePortfolioRegistry.restore(r.snapshot());
    expect(restored.listVentures()).toHaveLength(2);
    expect(restored.listBusinessRecords("biz-b")).toHaveLength(1);
  });

  it("denies marketing/growth agents any trading access", () => {
    for (const role of ["marketing", "growth", "hermes", "nexus", "sentinel", "apex_venture_director", "finance"] as const) {
      expect(evaluateAgentAccess({ role, resource: "trading_credentials" }).allowed).toBe(false);
      expect(evaluateAgentAccess({ role, resource: "trading_execution" }).allowed).toBe(false);
      expect(evaluateAgentAccess({ role, resource: "broker_accounts" }).allowed).toBe(false);
    }
    expect(evaluateAgentAccess({ role: "quant", resource: "trading_credentials" }).allowed).toBe(true);
    expect(evaluateAgentAccess({ role: "marketing", resource: "campaign_drafts" }).allowed).toBe(true);
  });
});

describe("role descriptors and SENTINEL checklist", () => {
  it("describes APEX Venture Director, HERMES, NEXUS and SENTINEL", () => {
    expect(VENTURE_ROLE_DESCRIPTORS.map((d) => d.id)).toEqual([
      "APEX_VENTURE_DIRECTOR",
      "HERMES",
      "NEXUS",
      "SENTINEL",
    ]);
    for (const d of VENTURE_ROLE_DESCRIPTORS) {
      expect(d.responsibilities.length).toBeGreaterThan(0);
      expect(d.mayNot.length).toBeGreaterThan(0);
    }
  });

  it("passes when all mandatory items pass", () => {
    const results: Record<string, "pass" | "fail" | "not_applicable"> = Object.fromEntries(
      SENTINEL_CHECKLIST.map((i) => [i.id, "pass" as const]),
    );
    expect(evaluateSentinelChecklist(results).verdict).toBe("pass");
  });

  it("blocks on any mandatory failure", () => {
    const results: Record<string, "pass" | "fail" | "not_applicable"> = Object.fromEntries(
      SENTINEL_CHECKLIST.map((i) => [i.id, "pass" as const]),
    );
    results.actuals_only_ledger = "fail";
    const evaluation = evaluateSentinelChecklist(results);
    expect(evaluation.blocked).toBe(true);
    expect(evaluation.mandatoryFailures).toContain("actuals_only_ledger");
  });

  it("blocks on missing mandatory items; non-mandatory failure only warns", () => {
    expect(evaluateSentinelChecklist({}).blocked).toBe(true);
    const results: Record<string, "pass" | "fail" | "not_applicable"> = Object.fromEntries(
      SENTINEL_CHECKLIST.map((i) => [i.id, "pass" as const]),
    );
    results.evidence_attached = "fail";
    const evaluation = evaluateSentinelChecklist(results);
    expect(evaluation.blocked).toBe(false);
    expect(evaluation.warnings).toContain("evidence_attached");
  });
});

describe("OmniRoute budget guard", () => {
  const base = { businessId: "biz-a", projectId: "proj-1" };

  it("allows verified-free routes at zero budget", () => {
    const d = evaluateOmniRouteBudget({ ...base, costClass: "verified_free", estimatedCostCents: 0 });
    expect(d.allowed).toBe(true);
    expect(d.action).toBe("proceed");
  });

  it("treats unknown cost as not free", () => {
    expect(evaluateOmniRouteBudget({ ...base, costClass: "unknown", estimatedCostCents: null }).allowed).toBe(false);
    expect(evaluateOmniRouteBudget({ ...base, costClass: "verified_free", estimatedCostCents: null }).allowed).toBe(false);
  });

  it("keeps paid fallback off by default", () => {
    const d = evaluateOmniRouteBudget({ ...base, costClass: "paid", estimatedCostCents: 100, businessBudgetMinor: 10_000, projectBudgetMinor: 10_000 });
    expect(d.allowed).toBe(false);
    expect(d.action).toBe("queue_and_notify");
  });

  it("requires explicit NeoKens authorization", () => {
    const input = { ...base, costClass: "neokens" as const, estimatedCostCents: 100, businessBudgetMinor: 10_000, projectBudgetMinor: 10_000 };
    expect(evaluateOmniRouteBudget(input).allowed).toBe(false);
    expect(
      evaluateOmniRouteBudget({
        ...input,
        neokensExplicitlyAuthorized: true,
        policy: { freeFirst: true, paidFallbackEnabled: false, dailyBudgetUsd: 0, spentTodayUsd: 0, neokensExplicitlyAuthorized: true, onExhaustion: "queue_and_notify" },
      }).allowed,
    ).toBe(true);
  });

  it("enforces per-business and per-project budgets (default 0)", () => {
    const policy = { freeFirst: true, paidFallbackEnabled: true, dailyBudgetUsd: 10, spentTodayUsd: 0, neokensExplicitlyAuthorized: false, onExhaustion: "queue_and_notify" as const };
    const input = { ...base, costClass: "paid" as const, estimatedCostCents: 500, policy };
    expect(evaluateOmniRouteBudget(input).allowed).toBe(false); // budgets default 0
    expect(evaluateOmniRouteBudget({ ...input, businessBudgetMinor: 1_000, projectBudgetMinor: 400 }).allowed).toBe(false);
    expect(
      evaluateOmniRouteBudget({ ...input, businessBudgetMinor: 1_000, projectBudgetMinor: 1_000, spentBusinessMinor: 600 }).allowed,
    ).toBe(false);
    expect(evaluateOmniRouteBudget({ ...input, businessBudgetMinor: 1_000, projectBudgetMinor: 1_000 }).allowed).toBe(true);
  });

  it("allows Qwen4 only with the verified flag", () => {
    const input = { ...base, costClass: "verified_free" as const, estimatedCostCents: 0, isQwen4: true };
    expect(evaluateOmniRouteBudget(input).allowed).toBe(false);
    expect(evaluateOmniRouteBudget({ ...input, qwen4Verified: true }).allowed).toBe(true);
  });
});

describe("scheduled intelligence definitions", () => {
  it("defines daily/weekly/monthly jobs with no auto external action", () => {
    for (const cadence of ["daily", "weekly", "monthly"] as const) {
      expect(listScheduledIntelligence(cadence).length).toBeGreaterThan(0);
    }
    for (const s of listScheduledIntelligence()) {
      expect(s.autoExternalCampaign).toBe(false);
      expect(s.autoBusinessCreation).toBe(false);
      expect(s.requiresOwnerApprovalForExternalAction).toBe(true);
    }
  });
});

describe("env config parser (§48)", () => {
  it("defaults everything disabled, budgets 0, outbound/publication false", () => {
    const config = parseVenturesEnv({});
    expect(config.venturesEnabled).toBe(false);
    expect(config.omniRouteEnabled).toBe(false);
    expect(config.paidFallbackEnabled).toBe(false);
    expect(config.neokensEnabled).toBe(false);
    expect(config.qwen4Verified).toBe(false);
    expect(config.dailyBudgetMinor).toBe(0);
    expect(config.businessBudgetMinor).toBe(0);
    expect(config.outboundEnabled).toBe(false);
    expect(config.publicationEnabled).toBe(false);
    expect(Object.values(config.integrations).every((v) => v === false)).toBe(true);
    expect(config.warnings).toEqual([]);
  });

  it("missing credentials break nothing and values are never echoed", () => {
    const config = parseVenturesEnv({ VENTURES_GHL_ENABLED: "true", VENTURES_META_ACCESS_TOKEN: "secret-value" });
    expect(config.integrations.ghl).toBe(true);
    expect(config.credentialsPresent.ghl).toBe(false);
    expect(config.credentialsPresent.meta).toBe(true);
    expect(JSON.stringify(config)).not.toContain("secret-value");
    expect(config.warnings.some((w) => w.includes("ghl"))).toBe(true);
  });

  it("forces outbound/publication/paid/NeoKens off without owner authorization", () => {
    const config = parseVenturesEnv({
      VENTURES_OUTBOUND_ENABLED: "true",
      VENTURES_PUBLICATION_ENABLED: "true",
      OMNIROUTE_PAID_FALLBACK_ENABLED: "true",
      OMNIROUTE_NEOKENS_ENABLED: "true",
    });
    expect(config.outboundEnabled).toBe(false);
    expect(config.publicationEnabled).toBe(false);
    expect(config.paidFallbackEnabled).toBe(false);
    expect(config.neokensEnabled).toBe(false);
    expect(config.warnings.length).toBe(4);
    const authorized = parseVenturesEnv({
      TRINITY_VENTURES_OWNER_AUTHORIZED: "true",
      VENTURES_OUTBOUND_ENABLED: "true",
    });
    expect(authorized.outboundEnabled).toBe(true);
  });

  it("parses budgets and defaults invalid budgets to 0 with a warning", () => {
    const config = parseVenturesEnv({ VENTURES_DAILY_BUDGET_MINOR: "500", VENTURES_MONTHLY_BUDGET_MINOR: "-3" });
    expect(config.dailyBudgetMinor).toBe(500);
    expect(config.monthlyBudgetMinor).toBe(0);
    expect(config.warnings.some((w) => w.includes("VENTURES_MONTHLY_BUDGET_MINOR"))).toBe(true);
  });
});

describe("persistent emergency controls", () => {
  it("halts per scope and global halt blocks everything", () => {
    const controls = new VenturesEmergencyControls();
    controls.setHalt({ scope: "spending", scopeId: "biz-a", halted: true, reason: "budget incident", updatedBy: "owner", actorRole: "owner" });
    expect(controls.isHalted("spending", "biz-a")).toBe(true);
    expect(controls.isHalted("spending", "biz-b")).toBe(false);
    expect(() => controls.assertNotHalted("spending", "biz-a")).toThrow(/emergency halt/);
    controls.setHalt({ scope: "global", scopeId: "*", halted: true, reason: "full stop", updatedBy: "owner", actorRole: "owner" });
    expect(controls.isHalted("publication", "anything")).toBe(true);
    expect(controls.isHalted("worker", "w1")).toBe(true);
  });

  it("agents can halt but can never override/clear a halt", () => {
    const controls = new VenturesEmergencyControls();
    controls.setHalt({ scope: "campaign", scopeId: "c1", halted: true, reason: "sentinel block", updatedBy: "sentinel", actorRole: "sentinel" });
    expect(() =>
      controls.setHalt({ scope: "campaign", scopeId: "c1", halted: false, reason: "resume", updatedBy: "hermes", actorRole: "hermes" }),
    ).toThrow(/cannot override/);
    expect(controls.isHalted("campaign", "c1")).toBe(true);
    controls.setHalt({ scope: "campaign", scopeId: "c1", halted: false, reason: "owner cleared", updatedBy: "owner", actorRole: "owner" });
    expect(controls.isHalted("campaign", "c1")).toBe(false);
  });

  it("covers all nine scopes", () => {
    const controls = new VenturesEmergencyControls();
    for (const scope of ["global", "venture", "campaign", "publication", "communication", "spending", "integration", "worker", "credential"] as const) {
      controls.setHalt({ scope, scopeId: "x", halted: true, reason: "test", updatedBy: "owner", actorRole: "owner" });
      expect(controls.isHalted(scope, "x")).toBe(true);
    }
  });

  it("serialize/restore round-trips and rejects bad snapshots", () => {
    const controls = new VenturesEmergencyControls();
    controls.setHalt({ scope: "credential", scopeId: "key-1", halted: true, reason: "rotation", updatedBy: "owner", actorRole: "owner" });
    const restored = VenturesEmergencyControls.restore(controls.serialize());
    expect(restored.isHalted("credential", "key-1")).toBe(true);
    expect(restored.listRecords()).toHaveLength(1);
    expect(() => VenturesEmergencyControls.restore("not json")).toThrow();
    expect(() => VenturesEmergencyControls.restore(JSON.stringify({ version: 2, records: [] }))).toThrow();
  });
});

describe("counts", () => {
  it("reports catalogue/control counts", () => {
    const counts = venturesFinanceOpsCounts();
    expect(counts.services).toBe(VENTURE_SERVICES.length);
    expect(counts.brands).toBe(3);
    expect(counts.categories).toBe(5);
    expect(counts.nonActualLedgerKinds).toBe(8);
    expect(counts.roleDescriptors).toBe(4);
    expect(counts.emergencyScopes).toBe(9);
    expect(counts.sentinelMandatoryItems).toBeGreaterThan(0);
    expect(counts.scheduledIntelligence).toBeGreaterThanOrEqual(6);
    expect(counts.envVars).toBeGreaterThan(10);
  });
});
