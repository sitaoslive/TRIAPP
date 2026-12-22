import { describe, expect, it } from "vitest";
import { LIFECYCLE_GATES, PortfolioAutonomyEngine } from "../src/modules/revenue-engine/portfolio-autonomy.js";

describe("portfolio autonomy", () => {
  it("isolated scopes rejected, portfolio businesses independent", () => {
    const e = new PortfolioAutonomyEngine();
    expect(() => e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "lex_supreme", identity: "LEX", budgetCapMinor: 0 })).toThrow(/isolated/);
    const a = e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "petwise", identity: "PETWISE", budgetCapMinor: 500 });
    const b = e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "trinity_ad", identity: "Trinity Ad", budgetCapMinor: 500 });
    expect(a.id).not.toBe(b.id);
    expect(() => e.gateProgress(a.id, "other-ws")).toThrow(/scope/);
  });
  it("evidence gates sequential, simulated cannot pass payment, approval gates", () => {
    const e = new PortfolioAutonomyEngine();
    const a = e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "digital_products", identity: "DP", budgetCapMinor: 0 });
    expect(() => e.passGate(a.id, "ws", "validation", "ev", "sandbox")).toThrow(/out of order/);
    expect(() => e.passGate(a.id, "ws", "discovery", "", "sandbox")).toThrow(/evidence/);
    for (const gate of LIFECYCLE_GATES.slice(0, 11)) {
      e.passGate(a.id, "ws", gate, `ev:${gate}`, "sandbox", true);
    }
    expect(() => e.passGate(a.id, "ws", "verified_payment", "sim", "simulated", true)).toThrow(/simulated/);
    e.passGate(a.id, "ws", "verified_payment", "stripe-test:pi_1", "sandbox", true);
    expect(e.gateProgress(a.id, "ws")).toMatchObject({ passed: 12, total: 17, nextGate: "fulfillment" });
  });
  it("creative acceptance >=92 zero critical, never publish failed", () => {
    const e = new PortfolioAutonomyEngine();
    const a = e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "comedy_media", identity: "Comedy", budgetCapMinor: 0 });
    const bad = e.inspectCreative({ businessWorkspaceId: a.id, workspaceId: "ws", campaignId: "c1", contentId: "v1", sourceId: "s1", score: 95, criticalDefects: 1 });
    expect(bad.status).toBe("rejected");
    expect(() => e.publishCreative(bad.id, true)).toThrow(/never publish/);
    const good = e.inspectCreative({ businessWorkspaceId: a.id, workspaceId: "ws", campaignId: "c1", contentId: "v2", sourceId: "s1", score: 92, criticalDefects: 0 });
    expect(good.status).toBe("accepted");
    expect(() => e.publishCreative(good.id, false)).toThrow(/approval/);
    expect(e.publishCreative(good.id, true).status).toBe("published_approved");
  });
  it("tool lease + idempotency prevents duplicate execution", () => {
    const e = new PortfolioAutonomyEngine();
    e.acquireToolLease("ghl.sync", "render", "key1");
    expect(() => e.acquireToolLease("ghl.sync", "contabo", "key2")).toThrow(/leased/);
    e.completeToolExecution("ghl.sync", "render", "key1");
    expect(() => e.acquireToolLease("ghl.sync", "contabo", "key1")).toThrow(/duplicate/);
  });
  it("finance prepaid cap, emergency stop, certification P0-P6", () => {
    const e = new PortfolioAutonomyEngine();
    const a = e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "youtube", identity: "YT", budgetCapMinor: 500 });
    expect(() => e.recordSpend(a.id, "ws", 100, false)).toThrow(/prepaid/);
    e.recordSpend(a.id, "ws", 500, true);
    expect(() => e.recordSpend(a.id, "ws", 1, true)).toThrow(/cap/);
    e.emergencyStop(a.id, "ws");
    expect(() => e.passGate(a.id, "ws", "discovery", "ev", "sandbox")).toThrow(/emergency/);
    expect(e.certification()).toHaveLength(7);
    expect(e.certification()[6]?.status).toMatch(/USD 0/);
  });
});

import { creativeRubric, milestoneStatus, scoreVenture, validateMetric } from "../src/modules/revenue-engine/portfolio-autonomy.js";
describe("master plan deltas", () => {
  it("venture scoring overrides block regardless of score", () => {
    const base = { demand: 100, margin: 100, speedToRevenue: 100, defensibility: 100, automationFit: 100, riskInverse: 100 };
    expect(scoreVenture({ ...base, overrides: { legal: false, security: false, budget: false, licensing: false } }).verdict).toBe("pursue_supervised");
    expect(scoreVenture({ ...base, overrides: { legal: true, security: false, budget: false, licensing: false } }).overrideBlocked).toBe(true);
  });
  it("creative rubric auto-rejects defects even at high score", () => {
    expect(creativeRubric({ scores: { a: 98, b: 96 }, defects: ["watermark"] }).accepted).toBe(false);
    expect(creativeRubric({ scores: { a: 95, b: 93 }, defects: [] }).accepted).toBe(true);
  });
  it("metrics provenance + profit milestones verified-only", () => {
    expect(() => validateMetric({ name: "sales", value: 1, source: "", timestamp: "t", businessKey: "petwise", confidence: 1, kind: "real" })).toThrow(/source/);
    expect(milestoneStatus(0)).toMatchObject({ reachedMinor: 0, nextMinor: 10000 });
  });
});
