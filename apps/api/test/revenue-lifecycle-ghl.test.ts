import { describe, expect, it } from "vitest";
import {
  AUTHORITATIVE_DEPLOYMENT_DESIGN, RevenueLifecycleEngine, SandboxGhlPort,
  validateDeploymentDesign,
} from "../src/modules/revenue-engine/lifecycle.js";

const WS = "ws1", BIZ = "biz1";
function engine() { return new RevenueLifecycleEngine(); }

describe("§5 autonomous revenue lifecycle", () => {
  it("discovery fails closed without commissioned provider, completes with provenance evidence", () => {
    const e = engine();
    const s = e.scheduleDiscovery({ workspaceId: WS, businessId: BIZ, cadenceHours: 24, provider: "dataforseo" });
    expect(e.runDiscovery(s.id, []).status).toBe("blocked_uncommissioned");
    const run = e.runDiscovery(s.id, ["dataforseo"], [{ source: "gsc", observedAt: "2026-12-22T00:00:00Z", provenance: "owner account export", confidence: 0.8 }]);
    expect(run.status).toBe("completed"); expect(run.evidence).toHaveLength(1);
  });
  it("profitability includes provider+acquisition costs, fees, reserve, actual feedback", () => {
    const e = engine();
    const v = e.evaluateProfitability({ priceMinor: 10000, providerCostMinor: 1000, acquisitionCostMinor: 2000, platformFeeBps: 1000, refundReserveBps: 500, actualMarginMinor: 4000 });
    expect(v.platformFeeMinor).toBe(1000); expect(v.marginMinor).toBe(5500);
    expect(v.verdict).toBe("viable"); expect(v.feedback.varianceMinor).toBe(-1500);
  });
  it("experiment stop-loss kills deterministically; scale is candidate only", () => {
    const e = engine();
    const x = e.createExperiment({ workspaceId: WS, businessId: BIZ, hypothesis: "h", budgetCapMinor: 5000, stopLossMinor: 2000, minSample: 100, evidenceKind: "sandbox" });
    const killed = e.recordExperimentOutcome(x.id, WS, BIZ, { spendMinor: 2500, visitors: 50, conversions: 1, revenueMinor: 0 });
    expect(killed.status).toBe("killed_stop_loss");
    const y = e.createExperiment({ workspaceId: WS, businessId: BIZ, hypothesis: "h2", budgetCapMinor: 5000, stopLossMinor: 4000, minSample: 10, evidenceKind: "sandbox" });
    expect(e.recordExperimentOutcome(y.id, WS, BIZ, { spendMinor: 100, visitors: 20, conversions: 5, revenueMinor: 500 }).status).toBe("scale_candidate");
  });
  it("production advances one stage, publish approval-gated", () => {
    const e = engine();
    const p = e.createProductionItem({ workspaceId: WS, businessId: BIZ, title: "Book" });
    expect(() => e.advanceProduction(p.id, WS, BIZ, "qa", "skip")).toThrow();
    e.advanceProduction(p.id, WS, BIZ, "draft", "d"); e.advanceProduction(p.id, WS, BIZ, "qa", "q");
    e.advanceProduction(p.id, WS, BIZ, "rights_check", "r"); e.advanceProduction(p.id, WS, BIZ, "publish_ready", "ready");
    expect(() => e.advanceProduction(p.id, WS, BIZ, "published_guided", "pub")).toThrow(/approval/i);
    expect(e.advanceProduction(p.id, WS, BIZ, "published_guided", "pub", true).stage).toBe("published_guided");
  });
  it("prospect qualification, suppression, outreach OFF by default", () => {
    const e = engine(); e.addSuppression("bad@example.com");
    const bad = e.discoverProspect({ workspaceId: WS, businessId: BIZ, source: "optin-form", contactKey: "bad@example.com", consentBasis: "opt_in", signals: { intent: 100, fit: 100, recency: 100 } });
    expect(bad.status).toBe("disqualified");
    const good = e.discoverProspect({ workspaceId: WS, businessId: BIZ, source: "optin-form", contactKey: "ok@example.com", consentBasis: "opt_in", signals: { intent: 90, fit: 90, recency: 90 } });
    expect(good.status).toBe("qualified");
    expect(() => e.authorizeOutreach(good.id, WS, BIZ, false)).toThrow(/OFF by default/);
    const good2 = e.discoverProspect({ workspaceId: WS, businessId: BIZ, source: "optin-form", contactKey: "ok2@example.com", consentBasis: "opt_in", signals: { intent: 90, fit: 90, recency: 90 } });
    expect(e.authorizeOutreach(good2.id, WS, BIZ, true).status).toBe("outreach_authorized");
  });
  it("journey entitlement/delivery/reconcile: simulated excluded, real USD 0", () => {
    const e = engine();
    expect(() => e.recordJourney({ workspaceId: WS, businessId: BIZ, orderRef: "o1", checkout: "verified_test", grossMinor: 1000, feesMinor: 0, refundsMinor: 0, costsMinor: 0, evidenceKind: "simulated" })).toThrow(/simulated/);
    const j = e.recordJourney({ workspaceId: WS, businessId: BIZ, orderRef: "o2", checkout: "verified_test", grossMinor: 10000, feesMinor: 300, refundsMinor: 0, costsMinor: 1000, evidenceKind: "sandbox" });
    expect(j.entitlement).toBe("granted"); expect(j.netMinor).toBe(8700);
    expect(e.advanceJourney(j.id, WS, BIZ, "delivered").delivery).toBe("delivered");
    const r = e.reconcileProfit(WS, BIZ);
    expect(r.realNetMinor).toBe(0); expect(r.sandboxNetMinor).toBe(8700);
  });
  it("cross-business scope denied", () => {
    const e = engine();
    const x = e.createExperiment({ workspaceId: WS, businessId: BIZ, hypothesis: "h", budgetCapMinor: 100, stopLossMinor: 50, minSample: 1, evidenceKind: "sandbox" });
    expect(() => e.recordExperimentOutcome(x.id, WS, "other-biz", { spendMinor: 1, visitors: 1, conversions: 0, revenueMinor: 0 })).toThrow(/scope/);
  });
});

describe("§6 GHL completion (sandbox port)", () => {
  it("contact+opportunity creation idempotent, read-after-write, transition version lock", async () => {
    const e = engine(); const port = new SandboxGhlPort();
    const c = await e.ghlCreateContact(port, { workspaceId: WS, businessId: BIZ, name: "Ana", contactKey: "ana@example.com", consentBasis: "opt_in" });
    expect(c.readAfterWriteVerified).toBe(true);
    const c2 = await e.ghlCreateContact(port, { workspaceId: WS, businessId: BIZ, name: "Ana", contactKey: "ana@example.com", consentBasis: "opt_in" });
    expect(c2.externalId).toBe(c.externalId);
    const o = await e.ghlCreateOpportunity(port, { workspaceId: WS, businessId: BIZ, contactRecordId: c.id, name: "Deal", pipelineId: "p1", pipelineStageId: "new" });
    await expect(e.ghlTransitionOpportunity(port, { recordId: o.id, workspaceId: WS, businessId: BIZ, toStage: "qualified", expectedVersion: 99, ruleEvidence: "score>=60" })).rejects.toThrow(/conflict/);
    const t = await e.ghlTransitionOpportunity(port, { recordId: o.id, workspaceId: WS, businessId: BIZ, toStage: "qualified", expectedVersion: 1, ruleEvidence: "score>=60" });
    expect(t.readAfterWriteVerified).toBe(true); expect(t.version).toBe(2);
    await expect(e.ghlTransitionOpportunity(port, { recordId: o.id, workspaceId: WS, businessId: BIZ, toStage: "won", expectedVersion: 2, ruleEvidence: "paid" })).rejects.toThrow(/approval/i);
  });
  it("consent/suppression blocks contact; funnel lock; social approval-gated", async () => {
    const e = engine(); const port = new SandboxGhlPort(); e.addSuppression("no@example.com");
    await expect(e.ghlCreateContact(port, { workspaceId: WS, businessId: BIZ, name: "No", contactKey: "no@example.com", consentBasis: "opt_in" })).rejects.toThrow(/consent\/suppression/);
    const f = e.ghlSyncFunnel({ workspaceId: WS, businessId: BIZ, funnelKey: "f1", holder: "apex", expectedVersion: 0, publish: false });
    expect(f.version).toBe(1);
    expect(() => e.ghlSyncFunnel({ workspaceId: WS, businessId: BIZ, funnelKey: "f1", holder: "other", expectedVersion: 0, publish: false })).toThrow(/conflict/);
    expect(() => e.ghlSyncFunnel({ workspaceId: WS, businessId: BIZ, funnelKey: "f1", holder: "apex", expectedVersion: 1, publish: true })).toThrow(/approval/i);
    await expect(e.ghlScheduleSocial(port, { workspaceId: WS, businessId: BIZ, accountIds: ["a1"], summary: "hi", scheduleDateIso: "2026-12-23T00:00:00Z", approvalGranted: false })).rejects.toThrow(/OFF by default/);
    const post = await e.ghlScheduleSocial(port, { workspaceId: WS, businessId: BIZ, accountIds: ["a1"], summary: "hi", scheduleDateIso: "2026-12-23T00:00:00Z", approvalGranted: true });
    expect(post.status).toBe("scheduled");
  });
});

describe("§8 learning loop + scorecard", () => {
  it("8-step loop, simulated never promotes, scorecard excludes simulated", () => {
    const e = engine();
    const d = e.recordDecision({ workspaceId: WS, businessId: BIZ, decision: "price test", objective: "margin", expected: { metric: "netMinor", value: 1000 }, evidenceKind: "real", attribution: { agent: "apex", strategy: "bundle", channel: "ghl", provider: "stripe" } });
    e.advanceLearning(d.id, WS, BIZ, "executed");
    expect(() => e.advanceLearning(d.id, WS, BIZ, "evidence_collected")).toThrow(/independent/);
    e.advanceLearning(d.id, WS, BIZ, "evidence_collected", { independentEvidenceRef: "sentinel:ev1" });
    e.advanceLearning(d.id, WS, BIZ, "results_recorded", { actual: { metric: "netMinor", value: 1500 } });
    e.advanceLearning(d.id, WS, BIZ, "compared"); e.advanceLearning(d.id, WS, BIZ, "attributed");
    e.advanceLearning(d.id, WS, BIZ, "experiment_designed");
    expect(() => e.advanceLearning(d.id, WS, BIZ, "promoted")).toThrow(/authorization/);
    expect(e.advanceLearning(d.id, WS, BIZ, "promoted", { promotionAuthorized: true }).step).toBe("promoted");
    e.recordDecision({ workspaceId: WS, businessId: BIZ, decision: "sim", objective: "x", expected: { metric: "netMinor", value: 9999 }, evidenceKind: "simulated", attribution: { agent: "apex" } });
    const card = e.scorecard(WS, "agent");
    expect(card[0]).toMatchObject({ key: "apex", realOutcomes: 1, simulatedExcluded: 1, wins: 1, meanVariance: 500 });
  });
});

describe("§9 self-healing + §10 providers/deployment", () => {
  it("quarantine on failed tests, sentinel + owner gates, protected policy boundary", () => {
    const e = engine();
    const inc = e.openIncident({ workspaceId: WS, title: "api 500", touchesProtectedPolicy: true });
    e.advanceIncident(inc.id, "evidence_collected"); e.advanceIncident(inc.id, "diagnosed", { rootCause: "null guard" });
    e.advanceIncident(inc.id, "mission_isolated"); e.advanceIncident(inc.id, "patch_created", { patchSummary: "guard" });
    expect(e.advanceIncident(inc.id, "tests_passed", { regressionPassed: true, securityPassed: false }).stage).toBe("quarantined");
    e.advanceIncident(inc.id, "patch_created", { patchSummary: "guard v2" });
    e.advanceIncident(inc.id, "tests_passed", { regressionPassed: true, securityPassed: true });
    expect(() => e.advanceIncident(inc.id, "sentinel_verified")).toThrow(/SENTINEL/);
    e.advanceIncident(inc.id, "sentinel_verified", { sentinelVerified: true });
    expect(() => e.advanceIncident(inc.id, "draft_pr_contract")).toThrow(/owner authorization/);
    expect(e.advanceIncident(inc.id, "draft_pr_contract", { ownerAuthorized: true }).stage).toBe("draft_pr_contract");
  });
  it("provider registry fail-closed, names only; deployment validator flags legacy render", () => {
    const e = engine();
    const statuses = e.providerStatus((n) => n === "OMNIROUTE_BASE_URL");
    expect(statuses.find((p) => p.id === "omniroute")?.status).toBe("credentials_present_live_unverified");
    expect(statuses.find((p) => p.id === "ghl")?.status).toBe("blocked_uncommissioned");
    expect(statuses).toHaveLength(15);
    const v = validateDeploymentDesign(AUTHORITATIVE_DEPLOYMENT_DESIGN, "services:\n  - type: web\n    autoDeploy: false\n  - type: worker\n");
    expect(v.findings.join(" ")).toMatch(/owner account action/);
    expect(validateDeploymentDesign({ ...AUTHORITATIVE_DEPLOYMENT_DESIGN, primaryRuntime: "render" }, "").ok).toBe(false);
  });
  it("status table covers all rows", () => {
    expect(engine().statusTable()).toHaveLength(20);
  });
});
