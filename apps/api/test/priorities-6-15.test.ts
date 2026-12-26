import { describe, expect, it } from "vitest";
import {
  PRIORITIES_6_15, PrioritiesEvaluateBodySchema, apexHermesDispatchGate, businessIntegrationGate,
  certificationGate, creativeSocialGate, nexusRecoveryGate,
  prioritiesSummary, providerChargeGate, sentinelSettlementGate,
} from "../src/modules/execution-readiness/priorities-6-15.js";

describe("priorities 6-15 registry honesty", () => {
  it("covers 6..15 exactly, none verified-complete, production NO-GO, revenue 0", () => {
    expect(PRIORITIES_6_15.map((p) => p.id)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    const s = prioritiesSummary();
    expect(s.productionGo).toBe(false);
    expect(s.revenueUsd).toBe(0);
    expect(s.verified).toBe(0);
    expect(s.partial + s.blocked).toBe(10);
    for (const p of PRIORITIES_6_15) {
      expect(p.evidence.length).toBeGreaterThan(10);
      expect(p.nextAction.length).toBeGreaterThan(10);
    }
  });
});

describe("financial controls", () => {
  const base = { estimatedCostUsd: 1, spentTodayUsd: 1, reservedUsd: 1, prepaidBalanceUsd: 10, autoTopUp: false };
  it("allows within $5 prepaid cap", () => expect(providerChargeGate(base).allowed).toBe(true));
  it("unknown cost, auto top-up, cap breach, low balance all fail closed", () => {
    expect(providerChargeGate({ ...base, estimatedCostUsd: null }).allowed).toBe(false);
    expect(providerChargeGate({ ...base, autoTopUp: true }).allowed).toBe(false);
    expect(providerChargeGate({ ...base, spentTodayUsd: 4.5 }).allowed).toBe(false);
    expect(providerChargeGate({ ...base, prepaidBalanceUsd: 0.5 }).allowed).toBe(false);
  });
  it("SENTINEL: self-verify, synthetic, over-claim, dup/mismatch rejected", () => {
    const ok = { producerId: "a", verifierId: "sentinel", claimedUsd: 13, settledUsd: 13,
      synthetic: false, duplicateIds: [], mismatchedIds: [] };
    expect(sentinelSettlementGate(ok).allowed).toBe(true);
    expect(sentinelSettlementGate({ ...ok, verifierId: "a" }).allowed).toBe(false);
    expect(sentinelSettlementGate({ ...ok, synthetic: true }).allowed).toBe(false);
    expect(sentinelSettlementGate({ ...ok, claimedUsd: 29 }).allowed).toBe(false);
    expect(sentinelSettlementGate({ ...ok, duplicateIds: ["x"] }).allowed).toBe(false);
    expect(sentinelSettlementGate({ ...ok, mismatchedIds: ["y"] }).allowed).toBe(false);
  });
});

describe("NEXUS recovery + APEX/Hermes dispatch", () => {
  it("recovery only expired lease, bounded attempts, advancing fence", () => {
    const ok = { leaseExpiresAtMs: 100, nowMs: 200, attempts: 1, maxAttempts: 3,
      currentFencingToken: 4, proposedFencingToken: 5, heartbeatAgeMs: 1000 };
    expect(nexusRecoveryGate(ok).allowed).toBe(true);
    expect(nexusRecoveryGate({ ...ok, leaseExpiresAtMs: 300 }).allowed).toBe(false);
    expect(nexusRecoveryGate({ ...ok, attempts: 3 }).allowed).toBe(false);
    expect(nexusRecoveryGate({ ...ok, proposedFencingToken: 4 }).allowed).toBe(false);
  });
  it("free-first, exact Qwen4, registered agent/skills, isolation", () => {
    const ok = { businessId: "trinity-studio", modelId: "Qwen/Qwen4-35B-A3B",
      routeCost: "free" as const, paidFallbackAuthorized: false, agentId: "hermes",
      skillIds: ["copywriting"], registeredAgentIds: ["hermes"], registeredSkillIds: ["copywriting"] };
    expect(apexHermesDispatchGate(ok).allowed).toBe(true);
    expect(apexHermesDispatchGate({ ...ok, modelId: "Qwen/Qwen3-32B" }).allowed).toBe(false);
    expect(apexHermesDispatchGate({ ...ok, routeCost: "paid" }).allowed).toBe(false);
    expect(apexHermesDispatchGate({ ...ok, businessId: "lex" }).allowed).toBe(false);
    expect(apexHermesDispatchGate({ ...ok, businessId: "atome" }).allowed).toBe(false);
    expect(apexHermesDispatchGate({ ...ok, businessId: "lex.supreme" }).allowed).toBe(false);
    expect(apexHermesDispatchGate({ ...ok, businessId: "lex-foo" }).allowed).toBe(false);
    expect(apexHermesDispatchGate({ ...ok, businessId: "personal-foo" }).allowed).toBe(false);
    expect(apexHermesDispatchGate({ ...ok, skillIds: ["copywriting", "copywriting"] }).allowed).toBe(false);
    expect(apexHermesDispatchGate({ ...ok, agentId: "ghost" }).allowed).toBe(false);
  });
});

describe("creative/social + businesses + certification", () => {
  const ok = { businessId: "trinity-studio", qaScore: 93, flagship: false, criticalDefects: 0,
    producerId: "creative", scorerId: "qa", exactBatchApproved: true,
    caption: "Comment MAP", productCertified: false };
  it("92/95 floors, scorer independence, exact batch", () => {
    expect(creativeSocialGate(ok).allowed).toBe(true);
    expect(creativeSocialGate({ ...ok, qaScore: 91.9 }).allowed).toBe(false);
    expect(creativeSocialGate({ ...ok, flagship: true, qaScore: 94 }).allowed).toBe(false);
    expect(creativeSocialGate({ ...ok, scorerId: "creative" }).allowed).toBe(false);
    expect(creativeSocialGate({ ...ok, exactBatchApproved: false }).allowed).toBe(false);
    expect(creativeSocialGate({ ...ok, criticalDefects: 1 }).allowed).toBe(false);
  });
  it("uncertified TO START is MAP-only", () => {
    expect(creativeSocialGate({ ...ok, businessId: "trinity-to-start", caption: "Buy now $19" }).allowed).toBe(false);
    expect(creativeSocialGate({ ...ok, businessId: "trinity-to-start", caption: "Comment MAP for the free map" }).allowed).toBe(true);
    expect(creativeSocialGate({ ...ok, businessId: "TRINITY_TO_START", caption: "Buy now $13 checkout" }).allowed).toBe(false);
    expect(creativeSocialGate({ ...ok, businessId: "trinity_to_start", caption: "Buy now $13 checkout" }).allowed).toBe(false);
    expect(creativeSocialGate({ ...ok, businessId: "invented-brand", caption: "Buy now" }).allowed).toBe(false);
    expect(creativeSocialGate({ ...ok, businessId: "trinity--to--start", caption: "Buy now" }).allowed).toBe(false);
  });
  it("business integration: validated only, paused/isolated blocked", () => {
    const ctx = { validatedBusinessIds: ["trinity-studio"], pausedBusinessIds: ["petwise"] };
    expect(businessIntegrationGate({ businessId: "trinity-studio", ...ctx }).allowed).toBe(true);
    expect(businessIntegrationGate({ businessId: "petwise", ...ctx }).allowed).toBe(false);
    expect(businessIntegrationGate({ businessId: "draft-brand", ...ctx }).allowed).toBe(false);
    expect(businessIntegrationGate({ businessId: "personal", ...ctx }).allowed).toBe(false);
  });
  it("certification requires host-key, CI, smoke, protection, tag, GO, zero P0", () => {
    const okCert = { contaboHostKeyVerifiedOutOfBand: true, ciGreenExactHead: true,
      stagingSmokePassed: true, branchProtectionVerified: true, releaseTag: "v0.1.0",
      ownerProductionGo: true, openP0: 0 };
    expect(certificationGate(okCert).allowed).toBe(true);
    expect(certificationGate({ ...okCert, contaboHostKeyVerifiedOutOfBand: false }).allowed).toBe(false);
    expect(certificationGate({ ...okCert, ownerProductionGo: false }).allowed).toBe(false);
    expect(certificationGate({ ...okCert, openP0: 2 }).allowed).toBe(false);
  });
});


describe("strict HTTP gate boundary (QA scout P1)", () => {
  it("string-typed certification/creative evidence is rejected, never coerced", () => {
    expect(PrioritiesEvaluateBodySchema.safeParse({ gate: "certification", input: {
      contaboHostKeyVerifiedOutOfBand: "false", ciGreenExactHead: "false",
      stagingSmokePassed: "false", branchProtectionVerified: "false",
      releaseTag: "x", ownerProductionGo: "false", openP0: 0,
    } }).success).toBe(false);
    expect(PrioritiesEvaluateBodySchema.safeParse({ gate: "creative_social", input: {
      businessId: "trinity-studio", qaScore: "999", flagship: false,
      criticalDefects: "0", producerId: "", scorerId: "qa",
      exactBatchApproved: true, caption: "Comment MAP", productCertified: false,
    } }).success).toBe(false);
    expect(PrioritiesEvaluateBodySchema.safeParse({ gate: "apex_hermes_dispatch", input: {
      businessId: "lex-supreme", modelId: "Qwen/Qwen4-35B-A3B", routeCost: "free",
      paidFallbackAuthorized: false, agentId: "hermes",
    } }).success).toBe(false);
  });
  it("direct gates fail closed on empty producer, lex-supreme, out-of-range score", () => {
    expect(certificationGate({
      contaboHostKeyVerifiedOutOfBand: "false", ciGreenExactHead: true,
      stagingSmokePassed: true, branchProtectionVerified: true,
      releaseTag: "v1", ownerProductionGo: true, openP0: 0,
    } as never).allowed).toBe(false);
    expect(creativeSocialGate({
      businessId: "trinity-studio", qaScore: 999, flagship: false, criticalDefects: 0,
      producerId: "", scorerId: "qa", exactBatchApproved: true,
      caption: "Comment MAP", productCertified: false,
    }).allowed).toBe(false);
    expect(apexHermesDispatchGate({
      businessId: "lex-supreme", modelId: "Qwen/Qwen4-35B-A3B", routeCost: "free",
      paidFallbackAuthorized: false, agentId: "hermes", skillIds: [],
      registeredAgentIds: ["hermes"], registeredSkillIds: [],
    }).allowed).toBe(false);
    expect(sentinelSettlementGate({
      producerId: "", verifierId: "sentinel", claimedUsd: 1, settledUsd: 1,
      synthetic: false, duplicateIds: [], mismatchedIds: [],
    }).allowed).toBe(false);
  });
});
