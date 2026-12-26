import { describe, expect, it } from "vitest";
import {
  BUSINESS_REGISTRY, CanonicalIdentityRegistry, FEATURE_REGISTRY, MONEY_LOOP,
  autonomousOsStatus, evaluateCertification, evaluateMoneyLoop,
  evaluateProductCompleteness, featureSummary, moneyLoopGateCoverage,
  scoreCreative, scoreOpportunity, validateCadenceJob, validateExecutionContext,
  validateMissionContract,
} from "../src/modules/autonomous-os/index.js";

/** Autonomous OS spec delta: sandbox classification/evaluators only.
 * Live/revenue/autonomy certification is never claimed from sandbox evidence. */

describe("49-feature + 18-business registries", () => {
  it("classifies all 49 features with honest states", () => {
    expect(FEATURE_REGISTRY).toHaveLength(49);
    const s = featureSummary();
    expect(s.byState.sandbox_verified + s.byState.code_observed +
      s.byState.blocked + s.byState.specified).toBe(49);
    expect(FEATURE_REGISTRY.find((f) => f.id === 49)?.state).toBe("blocked");
    expect(FEATURE_REGISTRY.find((f) => f.id === 17)?.blocker).toContain("test-mode");
  });
  it("registers 18 businesses, Atomé/PETWISE independent, none revenue-claimed", () => {
    expect(BUSINESS_REGISTRY).toHaveLength(18);
    expect(BUSINESS_REGISTRY.find((b) => b.key === "atome_design")?.isolation).toBe("independent");
    expect(BUSINESS_REGISTRY.find((b) => b.key === "petwise")?.isolation).toBe("independent");
    expect(BUSINESS_REGISTRY.some((b) => b.launchState === "pilot_test_mode")).toBe(true);
  });
});

describe("11-step money loop", () => {
  const base = MONEY_LOOP.map(({ step }) => ({
    step, evidenceRef: `ev-${step}`, evidenceKind: "sandbox" as const,
    qualityScore: 95, criticalDefects: 0, approvalGranted: true,
  }));
  it("maps onto all 17 canonical lifecycle gates", () => {
    expect(moneyLoopGateCoverage()).toEqual({ mapped: 17, total: 17, unmapped: [] });
  });
  it("test-mode collect never verifies revenue (the $61 test order rule)", () => {
    const ev = base.map((e) => e.step === "collect" ? { ...e, evidenceKind: "test_mode" as const } : e);
    const r = evaluateMoneyLoop(ev);
    expect(r.revenueVerified).toBe(false);
    expect(r.results.find((x) => x.step === "collect")?.passed).toBe(false);
  });
  it("certify enforces >=92 zero critical defects; distribute needs approval", () => {
    const low = base.map((e) => e.step === "certify" ? { ...e, qualityScore: 27 } : e);
    expect(evaluateMoneyLoop(low).nextStep).toBe("certify");
    const noApproval = base.map((e) => e.step === "distribute" ? { ...e, approvalGranted: false } : e);
    expect(evaluateMoneyLoop(noApproval).nextStep).toBe("distribute");
  });
});

describe("workforce, factories, intelligence", () => {
  it("mission contract refuses self-verification and over-ceiling budgets", () => {
    const m = { objective: "o", department: "creative", role: "art_director", deliverable: "d",
      businessKey: "trinity_ad", authorizedDataScopes: ["ws"], tools: [], models: [],
      maxMinutes: 60, maxCostCents: 100, brandGuidelineRef: "brand-bible",
      acceptanceCriteria: [">=92"], mandatoryTests: ["qa"], recoveryProcedure: "retry",
      escalationRule: "owner", evidenceRequired: ["artifact"], producerId: "a", verifierId: "a" };
    expect(validateMissionContract(m).valid).toBe(false);
    expect(validateMissionContract({ ...m, verifierId: "sentinel" }).valid).toBe(true);
    expect(validateMissionContract({ ...m, verifierId: "s", maxCostCents: 501 }).valid).toBe(false);
  });
  it("opportunity score never authorizes launch; product completeness needs artifacts", () => {
    const scores = { demandEvidence: 80, willingnessToPay: 75, profitPotential: 90,
      differentiation: 65, automationFeasibility: 85, distributionFeasibility: 70,
      speedToLaunch: 80, lowRisk: 90 };
    const r = scoreOpportunity(scores);
    expect(r.score).toBeCloseTo(79.5, 1); expect(r.launchAuthorized).toBe(false);
    expect(evaluateProductCompleteness("ebook", ["edited_manuscript"], {}).complete).toBe(false);
    expect(evaluateProductCompleteness("ebook",
      ["edited_manuscript","original_cover","epub_or_pdf","tested_downloads"],
      { identity: "p1", version: "1", costRecorded: true, qualityScore: 95,
        customerProfile: "c", license: "l" }).complete).toBe(true);
  });
  it("creative rubric auto-rejects critical defects regardless of score", () => {
    const all = Object.fromEntries(["artDirection","emotionalImpact","originality",
      "technicalExecution","brandConsistency","commercialEffectiveness",
      "compositionTypography","productAccuracy"].map((k) => [k, 100]));
    expect(scoreCreative(all as never, []).accepted).toBe(true);
    expect(scoreCreative(all as never, ["incorrect_typography"]).accepted).toBe(false);
    expect(scoreCreative(all as never, []).publishable).toBe(false);
  });
  it("execution context + cadence job validation", () => {
    expect(validateExecutionContext({ taskId: "t", categories: ["creative_direction/branding"],
      promptVersion: "v1", model: "free", referenceAssetIds: [], rubricVersion: "r1",
      budgetCents: 0 }).valid).toBe(true);
    expect(validateCadenceJob({ operation: "queue_recovery_critical_incidents",
      schedulerAuthority: "nexus", executionId: "e1", leaseHolder: "w1",
      heartbeatSeconds: 30, retryPolicy: "exp-backoff+reconcile" }).valid).toBe(true);
    expect(validateCadenceJob({ operation: "queue_recovery_critical_incidents",
      schedulerAuthority: "" }).valid).toBe(false);
  });
});

describe("canonical identity + certification + status", () => {
  it("dedup conflicts blocked; GHL/test evidence never grants entitlement", () => {
    const reg = new CanonicalIdentityRegistry();
    reg.register("ws-1", "customer", "cust-1", { ghl: "g1", stripe: "s1" });
    expect(reg.resolve("ws-1", "customer", "ghl", "g1")).toBe("cust-1");
    expect(reg.resolve("ws-2", "customer", "ghl", "g1")).toBeNull();
    reg.register("ws-2", "customer", "cust-9", { ghl: "g1" });
    expect(() => reg.register("ws-1", "customer", "cust-2", { ghl: "g1" })).toThrow(/conflict/);
    expect(() => reg.grantEntitlement({ canonicalCustomerId: "cust-1",
      canonicalProductId: "p1", paymentEvidenceKind: "ghl_report" })).toThrow(/verified payment/);
    expect(() => reg.grantEntitlement({ canonicalCustomerId: "cust-1",
      canonicalProductId: "p1", paymentEvidenceKind: "test_mode" })).toThrow(/verified payment/);
    expect(reg.grantEntitlement({ canonicalCustomerId: "cust-1",
      canonicalProductId: "p1", paymentEvidenceKind: "verified_payment" }).granted).toBe(true);
    const atomic = new CanonicalIdentityRegistry();
    atomic.register("ws-1", "customer", "cust-a", { ghl: "ga" });
    expect(() => atomic.register("ws-1", "customer", "cust-b",
      { stripe: "sb", ghl: "ga" })).toThrow(/conflict/);
    expect(atomic.resolve("ws-1", "customer", "stripe", "sb")).toBeNull();
    atomic.register("ws-1", "customer", "cust-c", { "a:b": "c" });
    atomic.register("ws-1", "customer", "cust-d", { a: "b:c" });
    expect(atomic.resolve("ws-1", "customer", "a:b", "c")).toBe("cust-c");
    expect(atomic.resolve("ws-1", "customer", "a", "b:c")).toBe("cust-d");
  });
  it("7-level certification is sequential and kind-gated", () => {
    const sandbox = evaluateCertification("core-api", [
      { level: 1, evidenceRef: "spec", kind: "document" },
      { level: 2, evidenceRef: "src", kind: "source" },
      { level: 3, evidenceRef: "wiring", kind: "sandbox_test" },
      { level: 4, evidenceRef: "tests", kind: "sandbox_test" },
      { level: 5, evidenceRef: "fake-provider", kind: "sandbox_test" },
    ]);
    expect(sandbox.certifiedLevel).toBe(4);
    expect(sandbox.nextLevel).toBe("live_verified");
    const skip = evaluateCertification("x", [{ level: 6, evidenceRef: "pay", kind: "real_payment" }]);
    expect(skip.certifiedLevel).toBe(0);
  });
  it("status keeps hard stops and honest zeros", () => {
    const s = autonomousOsStatus();
    expect(s.production).toBe("NO-GO"); expect(s.verifiedRevenueUsd).toBe(0);
    expect(s.hardStops).toContain("stripe_live");
    expect(s.implementationOrder).toHaveLength(7);
    expect(s.blockers.find((b) => b.id === "P0-01")?.status).toContain("rotated");
  });
});
