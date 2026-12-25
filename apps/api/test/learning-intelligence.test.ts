import { describe, expect, it } from 'vitest';
import {
  DepartmentsChainOrderValid, DepartmentsReplicateForBusiness, DepartmentsValidateSharedContext,
  LearningCanDriveProduction, LearningClassifyEvidence, LearningEvaluatePromotion, LearningPromoteClaim,
  PackagesAllocateBudget, PackagesBundleApprovals, PackagesCertificationGate, PackagesDemandValidated,
  PackagesDynamicWorkforce, PackagesMissingCapabilityStage, PackagesPricingExperimentLevel,
  PackagesRankOpportunities, PackagesReceiptHash, PackagesResolveDependencies, PackagesRevenueGapCents,
  PackagesSkillGeneratorCandidate, PackagesValidateContract, PackagesVerifyReceiptChain,
  SkillFactoryEvaluate, SkillFactoryRegistry,
  type ExperimentDesign, type LearningClaim, type MissionContext, type PerformanceSnapshot,
} from '../src/modules/learning-intelligence/index.js';
import { CREATIVE_DIRECTOR_CONTRACT } from '../src/modules/company-brain/index.js';

const claim: LearningClaim = { id: 'c1', business: 'trinity', statement: 'hook X caused video success', level: 'observation', factor: 'hook', producer: 'creative' };
const goodExp: ExperimentDesign = {
  claimId: 'c1', hasControl: true, randomizedAssignment: true, sampleSize: 400, minSampleSize: 200,
  primaryMetric: 'completion_rate', effectVsControl: 0.12, pValue: 0.01,
  confoundersChecked: ['posting_time', 'audience'], verifier: 'sentinel',
};

describe('evidence levels: success is not proof of cause', () => {
  it('single successful video stays observation/hypothesis', () => {
    expect(LearningClassifyEvidence({ repeatedObservations: 1, statedMechanism: false })).toBe('observation');
    expect(LearningClassifyEvidence({ repeatedObservations: 1, statedMechanism: true })).toBe('hypothesis');
    expect(LearningCanDriveProduction(claim)).toBe(false);
  });
  it('promotion is one level at a time with gates', () => {
    const h = LearningPromoteClaim(claim, { repeatedObservations: 3, statedMechanism: true });
    expect(h.ok).toBe(true); expect(h.claim.level).toBe('hypothesis');
    const skip = LearningPromoteClaim(h.claim, { repeatedObservations: 3, statedMechanism: true });
    expect(skip.ok).toBe(false); // needs experiment design
    const exp = LearningPromoteClaim(h.claim, { repeatedObservations: 3, statedMechanism: true, experiment: goodExp });
    expect(exp.claim.level).toBe('controlled_experiment');
    const verified = LearningPromoteClaim(exp.claim, { repeatedObservations: 3, statedMechanism: true, experiment: goodExp });
    expect(verified.claim.level).toBe('verified_conclusion');
    expect(LearningCanDriveProduction(verified.claim)).toBe(true);
  });
  it('uncontrolled or insignificant experiment never verifies', () => {
    const bad = { ...goodExp, hasControl: false };
    expect(LearningClassifyEvidence({ repeatedObservations: 9, statedMechanism: true, experiment: bad })).toBe('controlled_experiment');
    expect(LearningClassifyEvidence({ repeatedObservations: 9, statedMechanism: true, experiment: { ...goodExp, pValue: 0.4 } })).toBe('controlled_experiment');
    expect(PackagesPricingExperimentLevel(bad)).toBe('controlled_experiment');
  });
});

const snap = (p: Partial<PerformanceSnapshot>): PerformanceSnapshot => ({
  target: 'prompt', version: '1', sampleSize: 100, primaryMetric: 0.1, qualityScore: 90,
  avgCostCents: 50, avgLatencyMs: 1000, errorRate: 0.01, synthetic: false, ...p,
});

describe('improvement promotion vs previous performance', () => {
  it('promotes measured improvement across targets', () => {
    for (const target of ['prompt', 'workflow', 'agent_selection', 'model_routing', 'creative_strategy', 'commercial_decision'] as const) {
      const r = LearningEvaluatePromotion(snap({ target }), snap({ target, version: '2', primaryMetric: 0.12 }), undefined, 'a', 'b');
      expect(r.decision).toBe('promote');
    }
  });
  it('holds small samples, synthetic, self-verified, weak improvement', () => {
    expect(LearningEvaluatePromotion(snap({}), snap({ sampleSize: 5, primaryMetric: 0.2 })).decision).toBe('hold');
    expect(LearningEvaluatePromotion(snap({}), snap({ synthetic: true, primaryMetric: 0.2 })).decision).toBe('hold');
    expect(LearningEvaluatePromotion(snap({}), snap({ primaryMetric: 0.2 }), undefined, 'a', 'a').decision).toBe('hold');
    expect(LearningEvaluatePromotion(snap({}), snap({ primaryMetric: 0.101 })).decision).toBe('hold');
  });
  it('rolls back guardrail regressions', () => {
    expect(LearningEvaluatePromotion(snap({}), snap({ primaryMetric: 0.2, qualityScore: 80 })).decision).toBe('rollback');
    expect(LearningEvaluatePromotion(snap({}), snap({ primaryMetric: 0.2, avgCostCents: 90 })).decision).toBe('rollback');
    expect(LearningEvaluatePromotion(snap({}), snap({ primaryMetric: 0.2, errorRate: 0.05 })).decision).toBe('rollback');
  });
});

describe('skill factory', () => {
  const task = {
    taskSignature: 'cinematic-reel', agentId: 'creative-director', attempts: 12, successes: 11,
    complexitySteps: 8, avgCostCents: 200, qualityVariance: 0.1,
    category: 'creative' as const, subcategory: 'cinematic-video',
  };
  it('repeated complex success becomes candidate; weak repetition does not', () => {
    expect(SkillFactoryEvaluate(task).reasons).toEqual([]);
    expect(PackagesSkillGeneratorCandidate(task).generate).toBe(true);
    expect(SkillFactoryEvaluate({ ...task, attempts: 2 }).reasons.length).toBeGreaterThan(0);
    expect(SkillFactoryEvaluate({ ...task, successes: 5 }).reasons.length).toBeGreaterThan(0);
    expect(SkillFactoryEvaluate({ ...task, subcategory: 'nope' }).reasons.length).toBeGreaterThan(0);
  });
  it('registry discovery, evaluation gate, versioning', () => {
    const reg = new SkillFactoryRegistry();
    expect(reg.register({ id: 's1', category: 'creative', subcategory: 'cinematic-video', version: '1.0.0', status: 'active', evaluationScore: 88, producer: 'a', verifier: 'b' }).ok).toBe(true);
    expect(reg.register({ id: 's2', category: 'creative', subcategory: 'cinematic-video', version: '1.0.0', status: 'active', evaluationScore: 40, producer: 'a', verifier: 'b' }).ok).toBe(false);
    expect(reg.discover('creative').map((s) => s.id)).toEqual(['s1']);
    expect(reg.nextVersion('s1', 'capability')).toBe('1.1.0');
    expect(reg.nextVersion('s1', 'breaking')).toBe('2.0.0');
    reg.deprecate('s1');
    expect(reg.discover('creative')).toEqual([]);
  });
});

describe('departments: same mission, identity, permissions, ledger', () => {
  const ctx: MissionContext = {
    missionId: 'm1', businessId: 'trinity-to-start', businessIdentity: 'TRINITY TO START',
    dataPermissions: ['read_customers', 'write_orders'], ledgerId: 'ledger-1', budgetCents: 500,
  };
  it('replicates across businesses without duplicating infrastructure', () => {
    const r = DepartmentsReplicateForBusiness(ctx, { businessId: 'petwise', businessIdentity: 'PETWISE', missionId: 'm2', ledgerId: 'ledger-2' });
    expect(r.ok).toBe(true);
    expect(r.assignments.length).toBeGreaterThan(10);
    expect(DepartmentsValidateSharedContext({ ...ctx, missionId: 'm2', businessId: 'petwise', ledgerId: 'ledger-2' }, r.assignments).ok).toBe(true);
  });
  it('isolated businesses and permission escalation fail closed', () => {
    expect(DepartmentsReplicateForBusiness(ctx, { businessId: 'lex', businessIdentity: 'LEX', missionId: 'm3', ledgerId: 'l3' }).ok).toBe(false);
    expect(DepartmentsReplicateForBusiness(ctx, { businessId: 'atome', businessIdentity: 'Atomé', missionId: 'm3', ledgerId: 'l3' }).ok).toBe(false);
    const bad = [{ department: 'sales' as const, missionId: 'm1', businessId: 'trinity-to-start', dataPermissions: ['read_customers', 'export_all'], ledgerId: 'other' }];
    expect(DepartmentsValidateSharedContext(ctx, bad).ok).toBe(false);
  });
  it('chain order: reconcile, learn, then APEX scales', () => {
    expect(DepartmentsChainOrderValid(['finance_reconciliation', 'customer_success', 'learning', 'apex_scale'])).toBe(true);
    expect(DepartmentsChainOrderValid(['learning', 'finance_reconciliation'])).toBe(false);
  });
});

describe('intelligence packages integrated natively', () => {
  it('contracts, demand validation, opportunity ranking', () => {
    expect(PackagesValidateContract({ kind: 'command', name: 'order.create', version: '1.0.0', business: 'trinity', payloadKeys: [] }).length).toBeGreaterThan(0);
    expect(PackagesValidateContract({ kind: 'command', name: 'order.create', version: '1.0.0', business: 'trinity', payloadKeys: ['idempotencyKey'] })).toEqual([]);
    expect(PackagesDemandValidated({ waitlist: 10, preorders: 0, searchTrend: 0.9 })).toBe(false);
    expect(PackagesDemandValidated({ waitlist: 0, preorders: 5, searchTrend: 0 })).toBe(true);
    const ranked = PackagesRankOpportunities([
      { id: 'a', demandScore: 50, marginScore: 50, effortScore: 50, riskScore: 50, demandValidated: false },
      { id: 'b', demandScore: 90, marginScore: 80, effortScore: 20, riskScore: 10, demandValidated: true },
    ]);
    expect(ranked[0]!.id).toBe('b');
  });
  it('mission dependencies, dynamic workforce via native agent selection, gap protocol', () => {
    const steps = [
      { id: 'b', dependsOn: ['a'], capability: 'creative_strategy' },
      { id: 'a', dependsOn: [], capability: 'creative_strategy' },
    ];
    expect(PackagesResolveDependencies(steps).order).toEqual(['a', 'b']);
    expect(PackagesResolveDependencies([{ id: 'x', dependsOn: ['x'], capability: 'c' }]).ok).toBe(false);
    const workforce = PackagesDynamicWorkforce([CREATIVE_DIRECTOR_CONTRACT], steps, 'trinity', 500);
    expect(workforce['a']).toBe('creative-director');
    expect(PackagesMissingCapabilityStage({ capability: 'x' })).toBe('evaluate-safety');
  });
  it('resources fail closed, revenue gap settled-only, approvals bundle, evidence chain, certification', () => {
    expect(PackagesAllocateBudget(1000, { a: 3, b: 1 })).toEqual({ a: 750, b: 250 });
    expect(PackagesRevenueGapCents(10000, 2500)).toBe(7500);
    const { bundle, standalone } = PackagesBundleApprovals([
      { id: '1', urgency: 'critical', summary: 'x' }, { id: '2', urgency: 'routine', summary: 'y' },
    ]);
    expect(standalone.map((i) => i.id)).toEqual(['1']);
    expect(bundle.map((i) => i.id)).toEqual(['2']);
    const r1 = { payload: 'a', hash: PackagesReceiptHash('genesis', 'a') };
    const r2 = { payload: 'b', hash: PackagesReceiptHash(r1.hash, 'b') };
    expect(PackagesVerifyReceiptChain([r1, r2])).toBe(true);
    expect(PackagesVerifyReceiptChain([r1, { payload: 'tampered', hash: r2.hash }])).toBe(false);
    expect(PackagesCertificationGate({ evidenceVerified: true, producer: 'a', verifier: 'b', criticalDefects: 0, score: 96, flagship: true })).toBe(true);
    expect(PackagesCertificationGate({ evidenceVerified: true, producer: 'a', verifier: 'a', criticalDefects: 0, score: 99, flagship: true })).toBe(false);
  });
});
