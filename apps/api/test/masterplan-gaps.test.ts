import { describe, expect, it } from "vitest";
import {
  allocatePortfolio, evaluateMasterplanStopLoss, fairSchedule, validateFunnelSpec,
  TenantSemanticCache, ModelProviderCircuitBreaker, deduplicateRequests,
  costPerAcceptedResult, brainEvidenceStatus, APEX_DESIGN_TOKENS,
  dailySchedule, validateProvenancedMetric, failureScenarioStatus, validateCheckpoint,
  executiveReport, FAILURE_SCENARIOS,
} from "../src/modules/revenue-engine/masterplan-gaps.js";

const cand = (id: string, kind: "real" | "simulated") => ({
  businessId: id, verifiedDemand: 100, conversionRate: 0.1, acquisitionCostMinor: 100,
  contributionMarginMinor: 500, refundRate: 0.02, retention: 0.9, deliveryReliability: 0.99,
  capacity: 1, providerCostMinor: 50, risk: 0.1, evidenceConfidence: 0.9,
  timeToRevenueDays: 7, evidenceKind: kind,
});

describe("masterplan gaps", () => {
  it("§8 allocates only on real evidence, capped by cash", () => {
    const r = allocatePortfolio([cand("a", "real"), cand("b", "simulated")], 10000, 4000);
    expect(r.capMinor).toBe(4000);
    expect(r.allocations.find((x) => x.businessId === "b")!.allocationMinor).toBe(0);
    expect(r.allocations.find((x) => x.businessId === "a")!.allocationMinor).toBeGreaterThan(0);
  });
  it("§8 stop-loss triggers halt", () => {
    const r = evaluateMasterplanStopLoss({ contributionMarginMinor: -1, productionCostMinor: 10,
      productionBudgetMinor: 5, qualityFailures: 3, refundRate: 0.2, providerFailures: 0,
      satisfaction: 0.9, attributionVerified: false, securityIncident: false });
    expect(r.halt).toBe(true); expect(r.triggers.length).toBeGreaterThanOrEqual(5);
  });
  it("§10 customer commitments beat speculative work", () => {
    const r = fairSchedule([
      { id: "spec", businessId: "media", priorityClass: 8, weight: 1, served: 0, deadlineAt: 1, customerCommitment: false },
      { id: "pay", businessId: "shop", priorityClass: 2, weight: 1, served: 9, deadlineAt: 99, customerCommitment: true },
    ], 1);
    expect(r.picked).toEqual(["pay"]);
  });
  it("§14 funnel validator rejects fake metrics/simulated checkout", () => {
    const full = Object.fromEntries(["auth","authorization","tenant_isolation","validation",
      "error_handling","loading_states","empty_states","logging","analytics","tests",
      "deployment_config","documentation","recovery","mobile_first","accessible",
      "reduced_motion","backend_connected"].map((k) => [k, true]));
    expect(validateFunnelSpec(full).publishable).toBe(true);
    expect(validateFunnelSpec({ ...full, fakeMetrics: true }).publishable).toBe(false);
    expect(validateFunnelSpec({}).missing.length).toBe(17);
  });
  it("§16 cache is tenant-isolated, breaker opens, dedup works", () => {
    const c = new TenantSemanticCache(); c.set("t1", "Hello", "world");
    expect(c.get("t1", " hello ")).toBe("world");
    expect(c.get("t2", "hello")).toBeNull();
    const b = new ModelProviderCircuitBreaker(2, 1000);
    b.record(false, 0); b.record(false, 0);
    expect(b.state(10)).toBe("open"); expect(b.state(2000)).toBe("half_open");
    b.record(true, 2000); expect(b.state(2000)).toBe("closed");
    const d = deduplicateRequests([{ tenantId: "t", prompt: "a" }, { tenantId: "t", prompt: " A " },
      { tenantId: "u", prompt: "a" }]);
    expect(d.unique.length).toBe(2); expect(d.duplicatesRemoved).toBe(1);
    expect(costPerAcceptedResult(100, 4)).toBe(25);
    expect(costPerAcceptedResult(100, 0)).toBeNull();
  });
  it("§19/21/22/23/25/29/31 registries honest", () => {
    const brains = brainEvidenceStatus([{ brain: "commercial", realOutcomes: 0, simulated: 5 }]);
    expect(brains.length).toBe(9);
    expect(brains.every((b) => b.status === "no_real_evidence_yet")).toBe(true);
    expect(APEX_DESIGN_TOKENS.trinityOrange).toBe("#FF6A00");
    expect(dailySchedule().timezone).toBe("America/Bogota");
    expect(validateProvenancedMetric({ name: "revenue", value: 0 }).valid).toBe(false);
    expect(failureScenarioStatus([...FAILURE_SCENARIOS]).every((s) => s.status === "sandbox_covered")).toBe(true);
    expect(validateCheckpoint({ sha: "abc" }).valid).toBe(false);
    const rep = executiveReport({ sha: "abc", routes: 373, tables: 124, migrations: 31,
      testsPassed: 1, testsSkipped: 2 });
    expect(rep.verifiedRevenueUsd).toBe(0); expect(rep.production).toBe("NO-GO");
  });
});
