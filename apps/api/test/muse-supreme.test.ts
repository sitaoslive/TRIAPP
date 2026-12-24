import { describe, expect, it } from "vitest";
import {
  DecisionMemory, benchmarkGate, contingencyPlan, executiveReview, executiveScorecard,
  feedbackEvidence, greatestBottleneck, ipRecord, laneScenario, ltvMinor, partnershipGate,
  portfolioMix, preMortem, predictiveAlert, pricingExperiment, rankInitiatives,
  releaseGate, researchPromotion, resourceWaste, scenarioBand, scoreDemand, selfImprovementGate,
} from "../src/modules/commerce/muse-supreme.js";

const basket = { id: "to-start-basket", priceMinor: 6100, marginBps: 8000, conversionBps: 200,
  capacityUnitsPerMonth: 20000, demandEvidence: 40, fulfillmentReady: true, recurring: false };
const studio = { id: "wow-reel", priceMinor: 49700, marginBps: 6000, conversionBps: 500,
  capacityUnitsPerMonth: 40, demandEvidence: 35, fulfillmentReady: true, recurring: false };

describe("MUSE SUPREME portfolio math", () => {
  it("$500k profit math is honest: basket needs ~10k orders, studio exceeds capacity", () => {
    expect(laneScenario(basket).unitsForTarget).toBe(10246);
    expect(laneScenario(basket).trafficForTarget).toBe(512300);
    expect(laneScenario(studio).credibleAlone).toBe(false);
    expect(laneScenario(studio).invalidators.join()).toMatch(/capacity/);
    expect(portfolioMix([basket, studio]).verdict).toBe("capacity_credible_evidence_pending");
    expect(portfolioMix([studio]).reachesTargetAtCapacity).toBe(false);
  });
  it("scenario band + premortem + executive dissent", () => {
    const b = scenarioBand(basket);
    expect(b.conservative.unitsForTarget).toBeGreaterThan(b.base.unitsForTarget);
    expect(preMortem(basket).risks.join()).toMatch(/one-time/);
    expect(executiveReview({ finance: 80, risk: 40 }).decision).toBe("resolve_dissent_first");
  });
});

describe("initiative engine / demand / gates", () => {
  it("ranks executable first-class, owner gates and TITAN pause blocked", () => {
    const r = rankInitiatives([
      { id: "a", title: "MAP proof", bottleneckRelief: 90, evidence: 80, costMinor: 0, ownerGate: "none", dependencyReady: true, pausedByTitan: false },
      { id: "b", title: "Stripe live", bottleneckRelief: 95, evidence: 80, costMinor: 0, ownerGate: "stripe_live", dependencyReady: true, pausedByTitan: false },
      { id: "c", title: "PETWISE", bottleneckRelief: 50, evidence: 20, costMinor: 0, ownerGate: "none", dependencyReady: true, pausedByTitan: true },
    ]);
    expect(r.find((x) => x.id === "a")!.executableNow).toBe(true);
    expect(r.find((x) => x.id === "b")!.blockedReason).toMatch(/owner gate/);
    expect(r.find((x) => x.id === "c")!.blockedReason).toMatch(/TITAN/);
    expect(greatestBottleneck({ traffic: 90, product: 20 })).toBe("traffic");
  });
  it("demand radar, partnership, IP, feedback proof rules", () => {
    expect(scoreDemand({ id: "d", segment: "creators", pain: 90, existingSpend: 80, purchaseIntent: 80, reachableConsented: true, source: "public" }).hypothesis).toBe("validate_now");
    expect(partnershipGate({ audienceFit: 90, reputation: 90, consentToContact: false, bindingTerms: false }).pursue).toBe(false);
    expect(ipRecord({ id: "x", owner: "trinity", rightsClear: true, customerOwned: true }).licensable).toBe(false);
    expect(feedbackEvidence("ai_simulated").countsAsDemandProof).toBe(false);
    expect(feedbackEvidence("purchase").countsAsDemandProof).toBe(true);
  });
});

describe("pricing/LTV/research/predictive/benchmark/self-improvement", () => {
  it("all gates enforce evidence + rollback + no permission weakening", () => {
    expect(ltvMinor(6100, 8000, 1, 5000, 100)).toBeGreaterThan(4880);
    expect(pricingExperiment(1300, 1900, 0).allowed).toBe(false);
    expect(researchPromotion({ experimentRun: true, measuredImprovementBps: 100, rollbackReady: true })).toBe("promote");
    expect(predictiveAlert({ errorRateBps: 900, spendTodayMinor: 600, capMinor: 500, churnBps: 0 }).alerts).toHaveLength(2);
    expect(benchmarkGate(92, 0)).toBe("pass"); expect(benchmarkGate(95, 1)).toBe("redo");
    expect(selfImprovementGate({ tested: true, betterBps: 50, rollbackReady: true, weakensPermissions: true })).toBe("reject");
  });
});

describe("memory/contingency/waste/release/scorecard", () => {
  it("verified separated from projected; waste savings; release missing named", () => {
    const m = new DecisionMemory(); m.record({ id: "1", decision: "store live", evidence: "delivery proven", outcome: "pending" });
    expect(() => m.record({ id: "1", decision: "x", evidence: "y", outcome: "z" })).toThrow(/duplicate/);
    expect(contingencyPlan("payment_failure")).toMatch(/never deliver unpaid/);
    expect(resourceWaste({ name: "ElevenLabs", monthlyCostMinor: 2200, usedLast30d: false, revenueLinked: false }).annualSavingMinor).toBe(26400);
    expect(releaseGate({ functional: true, payment: false }).missing).toEqual(["payment"]);
    const s = executiveScorecard({ verifiedRevenueMinor: 0, verifiedProfitMinor: 0, recurringMinor: 0,
      affiliateVerifiedMinor: 0, projectedMinor: 999999, experimentsActive: 3, ownerInterventions: 1, independentlyDiscoveredMinor: 0 });
    expect(s.verifiedTotalMinor).toBe(0); expect(s.targetProgressBps).toBe(0);
  });
});
