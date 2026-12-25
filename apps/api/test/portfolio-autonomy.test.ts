import { describe, expect, it } from "vitest";
import { LIFECYCLE_GATES, PORTFOLIO_BUSINESSES, PortfolioAutonomyEngine } from "../src/modules/revenue-engine/portfolio-autonomy.js";

describe("portfolio autonomy", () => {
  it("isolated scopes rejected, portfolio businesses independent", () => {
    const e = new PortfolioAutonomyEngine();
    expect(() => e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "lex_supreme", identity: "LEX", budgetCapMinor: 0 })).toThrow(/isolated/);
    const a = e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "petwise", identity: "PETWISE", budgetCapMinor: 0 });
    const b = e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "trinity_ad", identity: "Trinity Ad", budgetCapMinor: 500 });
    expect(a.id).not.toBe(b.id);
    expect(() => e.gateProgress(a.id, "other-ws")).toThrow(/scope/);
  });
  it("one canonical workspace per tenant and brand; no prefix grants or ambiguous aliases", () => {
    const e = new PortfolioAutonomyEngine();
    const input = { workspaceId: "ws", businessKey: "trinity_ad", identity: "Trinity Ad", budgetCapMinor: 500 };
    const original = e.createBusinessWorkspace(input);
    expect(original.businessKey).toBe("trinity-studio");
    e.recordSpend(original.id, "ws", 100, true);
    expect(e.createBusinessWorkspace({ ...input, businessKey: "trinity-studio" })).toMatchObject({ id: original.id, spentMinor: 100 });
    expect(e.createBusinessWorkspace({ ...input, businessKey: "trinity-studio", workspaceId: "other" }).id).not.toBe(original.id);
    expect(() => e.createBusinessWorkspace({ ...input, budgetCapMinor: 0 })).toThrow(/already registered/);
    for (const key of ["authorized_anything", "youtube", "digital_products", "comedy_media", "software_ventures", "ai_agent_factory", "trinity-high-ticket"]) {
      expect(() => e.createBusinessWorkspace({ ...input, businessKey: key })).toThrow(/unknown/);
    }
    expect(() => e.createBusinessWorkspace({ ...input, businessKey: "petwise" })).toThrow(/sandbox cap/);
    expect(() => e.createBusinessWorkspace({ ...input, budgetCapMinor: 501 })).toThrow(/sandbox cap/);
    expect(PORTFOLIO_BUSINESSES).toHaveLength(8);
    expect(new Set(PORTFOLIO_BUSINESSES).size).toBe(8);
    original.permissions.push("live");
    expect(e.createBusinessWorkspace(input).permissions).toEqual(["read", "draft"]);
  });
  it("legacy sandbox cannot claim a real commercial outcome", () => {
    const e = new PortfolioAutonomyEngine();
    const a = e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "trinity-studio", identity: "Trinity Ad", budgetCapMinor: 0 });
    expect(() => e.passGate(a.id, "ws", "discovery", "unverified", "real", true)).toThrow(/sandbox/);
    expect(e.gateProgress(a.id, "ws").passed).toBe(0);
  });
  it("evidence gates sequential, simulated cannot pass payment, approval gates", () => {
    const e = new PortfolioAutonomyEngine();
    const a = e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "trinity-to-start", identity: "DP", budgetCapMinor: 0 });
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
    const a = e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "the-unqualified", identity: "Comedy", budgetCapMinor: 0 });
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
    expect(() => e.acquireToolLease("ghl.sync", "render", "key2")).toThrow(/leased/);
    expect(() => e.acquireToolLease("different.tool", "contabo", "key1")).toThrow(/duplicate/);
    e.completeToolExecution("ghl.sync", "render", "key1");
    expect(() => e.acquireToolLease("ghl.sync", "contabo", "key1")).toThrow(/duplicate/);
  });
  it("expired leases never attest completion", () => {
    let now = 0;
    const e = new PortfolioAutonomyEngine({ clock: { now: () => new Date(now) } });
    const lease = e.acquireToolLease("tool", "worker", "key", 1);
    expect(e.acquireToolLease("tool", "worker", "key", 1)).toEqual(lease);
    now = 1000;
    expect(() => e.completeToolExecution("tool", "worker", "key")).toThrow(/matching lease/);
  });
  it("finance prepaid cap, emergency stop, certification P0-P6", () => {
    const e = new PortfolioAutonomyEngine();
    const a = e.createBusinessWorkspace({ workspaceId: "ws", businessKey: "trinity-studio", identity: "Trinity Ad", budgetCapMinor: 500 });
    expect(() => e.recordSpend(a.id, "ws", 100, false)).toThrow(/prepaid/);
    for (const amount of [-1, 0, NaN, Infinity, 0.5]) expect(() => e.recordSpend(a.id, "ws", amount, true)).toThrow(/positive integer/);
    e.recordSpend(a.id, "ws", 500, true);
    expect(() => e.recordSpend(a.id, "ws", 1, true)).toThrow(/cap/);
    e.emergencyStop(a.id, "ws");
    expect(() => e.recordSpend(a.id, "ws", 1, true)).toThrow(/emergency/);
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
