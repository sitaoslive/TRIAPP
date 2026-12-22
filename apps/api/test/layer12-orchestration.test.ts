import { describe, expect, it } from "vitest";
import { FabricOutbox, MissionQueue } from "../src/modules/agent-fabric/agent-fabric.js";
import {
  REVENUE_PIPELINE_STAGES,
  RevenueOrchestrator,
} from "../src/modules/revenue-engine/revenue-orchestration.js";
import {
  approveRecommendation,
  executeOptimizationRecommendation,
  reviewPortfolio,
  reviewProduct,
  scoreExperiment,
  wilsonInterval,
} from "../src/modules/revenue-engine/optimization-loop.js";
import {
  PRODUCT_WORKFLOWS,
  ProductWorkflowRunner,
  getProductWorkflow,
  validateProductWorkflowDefinition,
} from "../src/modules/revenue-engine/product-workflows.js";

const bundle = {
  diffRef: "diff:l12",
  testReportRef: "vitest:l12",
  ciRef: "ci:pending-owner",
  traceabilityRef: "rtm:L12",
  testCounts: { passed: 12, skipped: 0, failed: 0 },
};
const t0 = new Date("2026-12-22T12:00:00Z");

function orchestrator() {
  const queue = new MissionQueue();
  const outbox = new FabricOutbox();
  const orch = new RevenueOrchestrator({ queue, outbox });
  orch.startWorkflow({
    workflowId: "wf-1",
    workspaceId: "ws-1",
    businessTypeId: "digital_courses",
    productRef: "course:fixture",
    authorizationRef: "owner verbatim: layer12 sandbox",
    now: t0,
  });
  return { orch, queue, outbox };
}

const run = (orch: RevenueOrchestrator, stage: (typeof REVENUE_PIPELINE_STAGES)[number], over = {}) =>
  orch.runStage("wf-1", stage, { agentId: "worker-d", evidence: bundle, costCents: 0, now: t0, ...over });

describe("revenue orchestration on the shared fabric queue", () => {
  it("enqueues all 7 stages as dependent missions on the injected queue (no second fabric)", () => {
    const { orch, queue } = orchestrator();
    expect(orch.queue).toBe(queue);
    const missions = queue.list();
    expect(missions).toHaveLength(7);
    expect(missions.map((m) => m.id)).toEqual(REVENUE_PIPELINE_STAGES.map((s) => `wf-1:${s}`));
    expect(missions[1]?.dependencies).toEqual(["wf-1:research"]);
    expect(missions.every((m) => m.constraints.budgetCapCents === 0)).toBe(true);
    expect(missions.every((m) => !m.constraints.outboundAllowed)).toBe(true);
  });

  it("runs research→approval with leases/evidence/checkpoints at cost 0", () => {
    const { orch, queue } = orchestrator();
    for (const stage of REVENUE_PIPELINE_STAGES.slice(0, 5)) run(orch, stage);
    const done = run(orch, "approval", { ownerApprovalRef: "owner:approved-1" });
    expect(done.checkpoints.slice(0, 6).every((c) => c.state === "completed")).toBe(true);
    expect(done.ownerApprovalRef).toBe("owner:approved-1");
    expect(queue.evidenceFor("wf-1:qa")?.traceabilityRef).toBe("rtm:L12");
    const ledger = orch.costLedger("wf-1");
    expect(ledger.totalCostCents).toBe(0);
    expect(ledger.verifiedRevenueMinor).toBe(0);
    expect(done.productionGo).toBe(false);
  });

  it("rejects out-of-order stages and double completion", () => {
    const { orch } = orchestrator();
    expect(() => run(orch, "create")).toThrow(/stage order/);
    run(orch, "research");
    expect(() => run(orch, "research")).toThrow(/already completed/);
  });

  it("publish stage blocked without owner approval, and still blocked with it", () => {
    const { orch, queue } = orchestrator();
    for (const stage of REVENUE_PIPELINE_STAGES.slice(0, 5)) run(orch, stage);
    expect(() => run(orch, "approval")).toThrow(/owner approval/);
    expect(queue.get("wf-1:approval").status).toBe("blocked_owner_gate");
    run(orch, "approval", { ownerApprovalRef: "owner:approved-1" });
    expect(() => run(orch, "publish")).toThrow(/publish blocked in sandbox/);
    const wf = orch.getWorkflow("wf-1");
    expect(wf.checkpoints.find((c) => c.stage === "publish")?.state).toBe("blocked_owner_gate");
    expect(queue.get("wf-1:publish").status).toBe("blocked_owner_gate");
  });

  it("spend > 0 always blocked by SENTINEL; unknown price blocks and is not 0", () => {
    const { orch } = orchestrator();
    expect(() => run(orch, "research", { costCents: 1 })).toThrow(/spend of 1c blocked/);
    expect(orch.costLedger("wf-1").blockedSpendAttempts).toBe(1);
    expect(orch.costLedger("wf-1").totalCostCents).toBe(0);
    // Clearing the spend lets the same stage run (gate was the spend, not the stage).
    run(orch, "research");
    expect(() => run(orch, "score", { costCents: null })).toThrow(/unknown price/);
    expect(orch.costLedger("wf-1").blockedSpendAttempts).toBe(2);
    const verdict = orch.sentinelCheck("wf-1", "create", { costCents: 500, ownerApprovalRef: "owner:x" });
    expect(verdict.allowed).toBe(false);
  });

  it("kill switch and unknown consent/license fail closed", () => {
    const { orch } = orchestrator();
    expect(() => run(orch, "research", { killSwitchEngaged: true })).toThrow(/kill switch/);
    const { orch: orch2 } = orchestrator();
    expect(() => run(orch2, "research", { consentGranted: null })).toThrow(/consent/);
    const { orch: orch3 } = orchestrator();
    expect(() => run(orch3, "research", { licenseCleared: null })).toThrow(/license/);
  });

  it("repeated failure dead-letters via fabric outbox and parks the mission", () => {
    const { orch, queue, outbox } = orchestrator();
    orch.failStage("wf-1", "research", { agentId: "worker-d", reason: "fixture fail", now: t0 });
    orch.failStage("wf-1", "research", { agentId: "worker-d", reason: "fixture fail", now: t0 });
    const wf = orch.failStage("wf-1", "research", { agentId: "worker-d", reason: "fixture fail", now: t0 });
    const checkpoint = wf.checkpoints.find((c) => c.stage === "research");
    expect(checkpoint?.state).toBe("dead_lettered");
    expect(checkpoint?.failureCount).toBe(3);
    expect(queue.get("wf-1:research").status).toBe("blocked_owner_gate");
    expect(outbox.ownerDigest().deadLetter).toHaveLength(1);
    expect(() => run(orch, "research")).toThrow(/dead-lettered/);
  });

  it("snapshot/restore recovers checkpoints; in-flight work re-queues, publish never completes", () => {
    const { orch } = orchestrator();
    run(orch, "research");
    run(orch, "score");
    const restored = RevenueOrchestrator.restore(orch.snapshot(), { now: t0 });
    const wf = restored.getWorkflow("wf-1");
    expect(wf.checkpoints.filter((c) => c.state === "completed").map((c) => c.stage)).toEqual([
      "research",
      "score",
    ]);
    expect(restored.queue.get("wf-1:create").status).toBe("queued");
    expect(restored.queue.evidenceFor("wf-1:research")?.ciRef).toBe(bundle.ciRef);
    // Restored workflow continues where it left off.
    restored.runStage("wf-1", "create", { agentId: "worker-d", evidence: bundle, costCents: 0, now: t0 });
    expect(restored.getWorkflow("wf-1").checkpoints[2]?.state).toBe("completed");
  });

  it("restore rejects tampered snapshots claiming publish/spend/revenue", () => {
    const { orch } = orchestrator();
    run(orch, "research");
    const snap = orch.snapshot();
    const tamperedPublish = structuredClone(snap);
    tamperedPublish.workflows[0]!.checkpoints.find((c) => c.stage === "publish")!.state = "completed";
    expect(() => RevenueOrchestrator.restore(tamperedPublish)).toThrow(/completed publish/);
    const tamperedRevenue = structuredClone(snap);
    (tamperedRevenue.workflows[0] as { verifiedRevenueMinor: number }).verifiedRevenueMinor = 100;
    expect(() => RevenueOrchestrator.restore(tamperedRevenue)).toThrow(/verified revenue/);
  });
});

describe("optimization loop (recommendations only)", () => {
  const live = (over = {}) => ({
    productId: "p-1",
    source: "live_verified" as const,
    sampleSize: 1000,
    conversions: 100,
    revenueMinor: 50_000,
    costMinor: 10_000,
    priceMinor: 1000,
    ...over,
  });

  it("sandbox fixtures are labeled, held, and never counted as verified revenue", () => {
    const review = reviewPortfolio([
      { productId: "fx", source: "sandbox_fixture", sampleSize: 5000, conversions: 500, revenueMinor: 999_900, costMinor: 0 },
      { productId: "fc", source: "forecast", sampleSize: 5000, conversions: 500, revenueMinor: 888_800, costMinor: 0 },
    ]);
    expect(review.verifiedRevenueMinor).toBe(0);
    expect(review.sandboxRevenueMinor).toBe(999_900);
    expect(review.forecastRevenueMinor).toBe(888_800);
    expect(review.recommendations.every((r) => r.action === "hold")).toBe(true);
    expect(review.recommendations[0]?.evidenceStatus).toBe("sandbox_fixture_not_live");
    expect(review.recommendations[1]?.evidenceStatus).toBe("forecast_not_actual");
    expect(review.productionGo).toBe(false);
  });

  it("kill rule needs the evidence threshold: thin sample holds, sufficient sample kills", () => {
    const thin = reviewProduct(live({ sampleSize: 40, conversions: 0, revenueMinor: 0, costMinor: 500 }));
    expect(thin.action).toBe("hold");
    expect(thin.evidenceStatus).toBe("insufficient_evidence");
    const sufficient = reviewProduct(live({ sampleSize: 2000, conversions: 0, revenueMinor: 0, costMinor: 500 }));
    expect(sufficient.action).toBe("kill");
    expect(sufficient.conversionUpperBound).toBeLessThan(0.01);
    // Bound not cleared (some conversions) => hold, not kill.
    const borderline = reviewProduct(live({ sampleSize: 200, conversions: 1, revenueMinor: 0, costMinor: 500 }));
    expect(borderline.action).toBe("hold");
  });

  it("scale only when lower bound clears floor with positive net; pricing/bundle are recommendations", () => {
    const rec = reviewProduct(live({ bundleCandidateIds: ["p-2"] }));
    expect(rec.action).toBe("scale");
    expect(rec.pricingRecommendation).toMatchObject({ kind: "price_test_up", proposedPriceMinor: 1100, autoPriceChange: false });
    expect(rec.bundleRecommendation).toMatchObject({ bundleWithProductIds: ["p-2"], autoAction: false });
    expect(rec.approvalRequired).toBe(true);
    expect(rec.executed).toBe(false);
    expect(rec.spendMinor).toBe(0);
  });

  it("declining product detection needs both samples and blocks scale", () => {
    const rec = reviewProduct(
      live({ previousSampleSize: 1000, previousRevenueMinor: 100_000, revenueMinor: 50_000 }),
    );
    expect(rec.declining).toBe(true);
    expect(rec.action).toBe("hold");
    const thinPrev = reviewProduct(
      live({ previousSampleSize: 10, previousRevenueMinor: 100_000, revenueMinor: 50_000 }),
    );
    expect(thinPrev.declining).toBe(false);
  });

  it("auto-action impossible even after owner approval record", () => {
    const rec = reviewProduct(live());
    expect(() => executeOptimizationRecommendation(rec)).toThrow(/auto-scale.*impossible/);
    const approved = approveRecommendation(rec, "owner:approved-1");
    expect(approved).toMatchObject({ approvedForOwnerExecution: true, executed: false, spendMinor: 0 });
    expect(() => approveRecommendation(rec, " ")).toThrow(/ownerApprovalRef/);
    expect(() => executeOptimizationRecommendation(rec)).toThrow(/impossible/);
  });

  it("experiment scoring: winner only past min sample and z bound", () => {
    const thin = scoreExperiment({ a: { sampleSize: 50, conversions: 5 }, b: { sampleSize: 50, conversions: 15 } });
    expect(thin.verdict).toBe("insufficient_evidence");
    const clear = scoreExperiment({ a: { sampleSize: 1000, conversions: 100 }, b: { sampleSize: 1000, conversions: 150 } });
    expect(clear.verdict).toBe("b_wins");
    expect(clear.significant).toBe(true);
    expect(clear.autoAction).toBe(false);
    const noise = scoreExperiment({ a: { sampleSize: 1000, conversions: 100 }, b: { sampleSize: 1000, conversions: 105 } });
    expect(noise.verdict).toBe("insufficient_evidence");
  });

  it("wilson interval validates inputs", () => {
    expect(wilsonInterval(0, 0)).toEqual({ rate: 0, lower: 0, upper: 1 });
    expect(() => wilsonInterval(5, 4)).toThrow(/exceed/);
    expect(() => reviewProduct(live({ conversions: 2000 }))).toThrow(/exceed/);
  });
});

describe("governed P1/P2 product workflows", () => {
  it("defines all six workflows with registry priorities and honest states", () => {
    expect(PRODUCT_WORKFLOWS.map((w) => w.id)).toEqual([
      "courses",
      "asset_licensing",
      "print_on_demand",
      "memberships",
      "affiliate",
      "micro_saas",
    ]);
    expect(getProductWorkflow("courses")).toMatchObject({ priority: "P1", honestState: "sandbox_ready" });
    expect(getProductWorkflow("asset_licensing").priority).toBe("P1");
    expect(getProductWorkflow("print_on_demand").priority).toBe("P2");
    expect(getProductWorkflow("memberships")).toMatchObject({ priority: "P2", honestState: "blocked_owner" });
    expect(getProductWorkflow("micro_saas").honestState).toBe("blocked_owner");
    for (const def of PRODUCT_WORKFLOWS) expect(validateProductWorkflowDefinition(def)).toEqual({ ok: true });
  });

  it("definition validator rejects publish without approval / affiliate without disclosure", () => {
    const base = getProductWorkflow("courses");
    const noApproval = {
      ...base,
      stages: base.stages.filter((s) => s.id !== "owner_approval"),
    };
    expect(() => validateProductWorkflowDefinition(noApproval)).toThrow(/owner approval/);
    const affiliate = getProductWorkflow("affiliate");
    const noDisclosure = {
      ...affiliate,
      stages: affiliate.stages.map((s) => ({ ...s, gates: s.gates.filter((g) => g !== "affiliate_disclosure") })),
    };
    expect(() => validateProductWorkflowDefinition(noDisclosure)).toThrow(/disclosure/);
  });

  it("courses run to package in sandbox; publish blocked; order enforced", () => {
    const runner = new ProductWorkflowRunner("courses");
    expect(() => runner.advance("qa_review")).toThrow(/stage order/);
    runner.advance("curriculum_outline");
    runner.advance("lesson_production");
    runner.advance("qa_review");
    expect(() => runner.advance("owner_approval")).toThrow(/owner approval/);
    runner.advance("owner_approval", { ownerApprovalRef: "owner:approved-1" });
    runner.advance("package");
    expect(() => runner.advance("publish", { ownerApprovalRef: "owner:approved-1" })).toThrow(/publish.*blocked/);
    expect(runner.run).toMatchObject({ currentStage: "publish", chargedMinor: 0, verifiedRevenueMinor: 0, productionGo: false });
  });

  it("affiliate without disclosure blocked at disclosure, outreach, and publish gates", () => {
    const runner = new ProductWorkflowRunner("affiliate");
    runner.advance("topic_research");
    runner.advance("content_draft");
    expect(() => runner.advance("disclosure")).toThrow(/disclosure/);
    expect(runner.run.currentStage).toBe("disclosure");
    runner.advance("disclosure", { disclosureRef: "disclosure:fixture-1" });
    expect(() => runner.advance("audience_outreach", { consentGranted: null, suppressionChecked: true })).toThrow(/consent/);
    expect(() => runner.advance("audience_outreach", { consentGranted: true, suppressionChecked: false })).toThrow(/suppression/);
    runner.advance("audience_outreach", { consentGranted: true, suppressionChecked: true });
    runner.advance("owner_approval", { ownerApprovalRef: "owner:approved-1" });
    expect(() => runner.advance("publish")).toThrow(/publish.*blocked/);
    expect(runner.run.disclosureRef).toBe("disclosure:fixture-1");
  });

  it("membership billing live blocked; sandbox billing charges nothing", () => {
    const runner = new ProductWorkflowRunner("memberships");
    runner.advance("tier_design");
    runner.advance("content_library");
    runner.advance("member_outreach", { consentGranted: true, suppressionChecked: true });
    runner.advance("owner_approval", { ownerApprovalRef: "owner:approved-1" });
    expect(() => runner.advance("billing", { mode: "live" })).toThrow(/billing live blocked/);
    const runState = runner.advance("billing", { mode: "sandbox" });
    expect(runState.chargedMinor).toBe(0);
    expect(runState.honestState).toBe("blocked_owner");
    expect(() => runner.advance("publish")).toThrow(/publish.*blocked/);
  });

  it("micro-SaaS live provisioning blocked; license gates fail closed; auto-advance impossible", () => {
    const runner = new ProductWorkflowRunner("micro_saas");
    runner.advance("spec");
    runner.advance("sandbox_build");
    runner.advance("qa_review");
    runner.advance("owner_approval", { ownerApprovalRef: "owner:approved-1" });
    expect(() => runner.advance("provision", { mode: "live" })).toThrow(/provisioning blocked/);
    runner.advance("provision", { mode: "sandbox" });
    expect(() => runner.attemptAutoAdvance()).toThrow(/auto-advance.*impossible/);

    const licensing = new ProductWorkflowRunner("asset_licensing");
    expect(() => licensing.advance("asset_intake", { licenseCleared: null })).toThrow(/license/);
    licensing.advance("asset_intake", { licenseCleared: true });
    const pod = new ProductWorkflowRunner("print_on_demand");
    expect(() => pod.advance("design_intake", {})).toThrow(/license/);
  });
});
