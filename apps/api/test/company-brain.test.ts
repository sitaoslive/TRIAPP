import { describe, expect, it } from 'vitest';
import {
  CREATIVE_DIRECTOR_CONTRACT, CompanyBrainSemanticMemory, CompanyBrainWorkingMemory, CompanyBrainAnswerTrinityColorQuestion,
  CompanyBrainBuildContext, CompanyBrainCanDelegate, CompanyBrainCanPromote, CompanyBrainExtractLesson, CompanyBrainGetTrinityColors, CompanyBrainHybridSearch,
  CompanyBrainNextGapStage, CompanyBrainRouteProvider, CompanyBrainSelectAgent, CompanyBrainShouldEscalateToOwner, CompanyBrainValidateContract,
  CompanyBrainVerifyFact, CompanyBrainPlanRecovery, CompanyBrainPendingWorkQueue, CompanyBrainRollbackTarget,
  CompanyBrainRescheduleAt, CompanyBrainRestoreArtifact, CompanyBrainPaidOperationAllowed, type MemoryRecord,
} from '../src/modules/company-brain/index.js';

const rec = (p: Partial<MemoryRecord>): MemoryRecord => ({
  id: 'r', business: 'trinity', sensitivity: 'internal', text: 'x', createdAt: 1000, ...p,
});

describe('permanent brand rule', () => {
  it('colors are canonical and never asked again', () => {
    expect(CompanyBrainGetTrinityColors().burntOrange.hex).toBe('#E86A17');
    expect(CompanyBrainGetTrinityColors().obsidian.hex).toBe('#0A0A0A');
    expect(CompanyBrainAnswerTrinityColorQuestion()).toContain('do not ask again');
    const ctx = CompanyBrainBuildContext([], { business: 'trinity', purpose: 'design' }, 'colors');
    expect(ctx.text).toContain('#E86A17');
  });
});

describe('isolation: Atomé customer + LEX confidential never enter Trinity', () => {
  const records = [
    rec({ id: 'atome-customer', business: 'atome', sensitivity: 'customer', text: 'atome customer marketing secret' }),
    rec({ id: 'lex-case', business: 'lex', sensitivity: 'confidential', text: 'lex confidential marketing secret' }),
    rec({ id: 'personal', business: 'personal', sensitivity: 'personal', text: 'personal marketing secret' }),
    rec({ id: 'trinity', text: 'trinity marketing plan' }),
  ];
  it('context builder excludes isolated records', () => {
    const ctx = CompanyBrainBuildContext(records, { business: 'trinity', purpose: 'marketing workflow' }, 'marketing');
    expect(ctx.records.map((r) => r.id)).not.toContain('atome-customer');
    expect(ctx.records.map((r) => r.id)).not.toContain('lex-case');
    expect(ctx.records.map((r) => r.id)).not.toContain('personal');
    expect(ctx.text).toContain('trinity marketing plan');
  });
  it('hybrid search permission-first', () => {
    const hits = CompanyBrainHybridSearch(records, { business: 'trinity', purpose: 'marketing' }, 'marketing secret');
    expect(hits.map((h) => h.record.id)).toEqual(['trinity']);
  });
});

describe('memory + knowledge', () => {
  it('semantic authority wins, working TTL expires', () => {
    const s = new CompanyBrainSemanticMemory();
    s.put('k', rec({ id: 'a', text: 'old', authority: 0.5 }));
    s.put('k', rec({ id: 'b', text: 'canonical', authority: 1 }));
    expect(s.get('trinity', 'k')?.text).toBe('canonical');
    const w = new CompanyBrainWorkingMemory(); w.put(rec({ id: 'w' }), 100, 1000);
    expect(w.get('w', 1050)).toBeDefined(); expect(w.get('w', 1200)).toBeUndefined();
  });
  it('fact verifier requires provenance and rejects contradiction', () => {
    expect(CompanyBrainVerifyFact(rec({ tags: ['c'] }), []).ok).toBe(false);
    const fact = rec({ id: 'f', tags: ['c'], text: 'orange', source: 'owner', authority: 0.5 });
    const peer = rec({ id: 'p', tags: ['c'], text: 'blue', source: 'owner', authority: 1 });
    expect(CompanyBrainVerifyFact(fact, [peer]).ok).toBe(false);
  });
});

describe('agent contracts, selection, delegation', () => {
  it('creative-director contract valid', () => {
    expect(CompanyBrainValidateContract(CREATIVE_DIRECTOR_CONTRACT)).toEqual([]);
    expect(CREATIVE_DIRECTOR_CONTRACT.escalation.onQualityFailure).toBe('sentinel');
  });
  it('selects by success/cost/tools and delegates within limits', () => {
    const good = { ...CREATIVE_DIRECTOR_CONTRACT, id: 'good', history: { successes: 9, attempts: 10, avgCostCents: 100 } };
    const weak = { ...CREATIVE_DIRECTOR_CONTRACT, id: 'weak', history: { successes: 1, attempts: 10, avgCostCents: 100 } };
    const task = { capability: 'art_direction', tools: ['image_generation'], business: 'trinity', budgetCents: 500 };
    expect(CompanyBrainSelectAgent([weak, good], task)?.id).toBe('good');
    expect(CompanyBrainCanDelegate({ from: good, to: weak, task, depth: 0, maxDepth: 2 }).ok).toBe(true);
    expect(CompanyBrainCanDelegate({ from: good, to: weak, task, depth: 2, maxDepth: 2 }).ok).toBe(false);
  });
});

describe('provider router prepaid/no-topup/sensitive', () => {
  const base = { kind: 'voice' as const, quality: 0.9, latencyMs: 200, privacy: 'standard' as const,
    creditsRemaining: 100, costPerCallCents: 10, rateLimitRemaining: 10, historicalSuccessRate: 0.9, prepaid: true, autoTopUp: false };
  it('excludes auto-topup without explicit authorization and no-credit providers', () => {
    const topup = { ...base, id: 'topup', quality: 1, autoTopUp: true };
    const broke = { ...base, id: 'broke', quality: 1, creditsRemaining: 0 };
    const ok = { ...base, id: 'ok' };
    expect(CompanyBrainRouteProvider([topup, broke, ok], { kind: 'voice', budgetCents: 100 })?.id).toBe('ok');
    expect(CompanyBrainRouteProvider([topup], { kind: 'voice', budgetCents: 100, explicitAutoTopUpAuthorization: true })?.id).toBe('topup');
  });
  it('rejects insufficient balances, nonprepaid charges and invalid numeric inputs', () => {
    const req = { kind: 'voice' as const, budgetCents: 100 };
    for (const patch of [{ creditsRemaining: 9 }, { prepaid: false }, { costPerCallCents: -1 }, { quality: NaN }, { creditsRemaining: Infinity }]) {
      expect(CompanyBrainRouteProvider([{ ...base, id: 'invalid', ...patch }], req)).toBeUndefined();
    }
    expect(CompanyBrainRouteProvider([{ ...base, id: 'ok' }], { ...req, budgetCents: Infinity })).toBeUndefined();
  });
  it('prefers eligible free providers even with zero prepaid balance', () => {
    const free = { ...base, id: 'free', costPerCallCents: 0, creditsRemaining: 0, quality: 0.7 };
    expect(CompanyBrainRouteProvider([{ ...base, id: 'paid' }, free], { kind: 'voice', budgetCents: 100 })?.id).toBe('free');
  });
  it('sensitive requires approved provider', () => {
    const approved = { ...base, id: 'approved', kind: 'sensitive-operations' as const, privacy: 'approved-sensitive' as const };
    const standard = { ...base, id: 'standard', kind: 'sensitive-operations' as const };
    expect(CompanyBrainRouteProvider([standard, approved], { kind: 'sensitive-operations', budgetCents: 100, sensitive: true })?.id).toBe('approved');
  });
});

describe('capability gap + learning promotion', () => {
  it('escalates only after safe/external/test options fail', () => {
    expect(CompanyBrainNextGapStage({ capability: 'x' })).toBe('evaluate-safety');
    expect(CompanyBrainNextGapStage({ capability: 'x', safeToImplement: true, licenseOk: true })).toBe('isolated-test');
    expect(CompanyBrainNextGapStage({ capability: 'x', safeToImplement: true, licenseOk: true, isolatedTestPassed: true })).toBe('register');
    expect(CompanyBrainNextGapStage({ capability: 'x', registered: true })).toBe('resume-mission');
    expect(CompanyBrainShouldEscalateToOwner({ capability: 'x', safeToImplement: true, isolatedTestPassed: false })).toBe(true);
  });
  it('rejects disguised self-verification and blank learning evidence', () => {
    const valid = { producer: 'agent', verifier: 'sentinel', evidence: ['artifact-1'], measuredImprovement: true };
    for (const patch of [{ verifier: ' AGENT ' }, { verifier: ' ' }, { producer: '' }, { evidence: [' '] }, { evidence: [] }, { measuredImprovement: false }]) {
      expect(CompanyBrainCanPromote({ ...valid, ...patch }).ok).toBe(false);
    }
    expect(CompanyBrainCanPromote(valid).ok).toBe(true);
  });
  it('promotion needs independent verifier + measured improvement', () => {
    expect(CompanyBrainCanPromote({ producer: 'a', verifier: 'a', evidence: ['e'], measuredImprovement: true }).ok).toBe(false);
    expect(CompanyBrainCanPromote({ producer: 'a', verifier: 'sentinel', evidence: ['e'], measuredImprovement: true }).ok).toBe(true);
    expect(CompanyBrainExtractLesson([1, 1, 1].map((i) => ({ missionId: `${i}`, business: 'trinity', success: true, costCents: 1, at: i })))).toContain('repeat');
  });
});

describe('failure recovery rules', () => {
  it('db/webhook/deploy/publication rules', async () => {
    expect(CompanyBrainPlanRecovery('database-connection').actions[0]).toBe('preserve-pending-work');
    expect(CompanyBrainPlanRecovery('webhook', { outcomeUncertain: true }).retryAllowed).toBe(false);
    expect(CompanyBrainPlanRecovery('webhook').retryAllowed).toBe(true);
    expect(CompanyBrainPlanRecovery('failed-publication', { outcomeUncertain: true }).retryAllowed).toBe(false);
    const concurrent = new CompanyBrainPendingWorkQueue();
    concurrent.enqueue('once', 1);
    let applied = 0;
    const results = await Promise.all([concurrent.drain(true, async () => { applied++; }), concurrent.drain(true, async () => { applied++; })]);
    expect(applied).toBe(1);
    expect(results.reduce((a,b) => a+b, 0)).toBe(1);
    expect(CompanyBrainPlanRecovery('broken-deployment', { healthyVersion: 'v1' }).actions[0]).toContain('v1');
    expect(CompanyBrainPlanRecovery('broken-deployment').escalateToOwner).toBe(true);
    expect(CompanyBrainPlanRecovery('failed-publication', { alreadyPublished: true }).retryAllowed).toBe(false);
    expect(CompanyBrainPlanRecovery('failed-publication').actions).toEqual(['diagnose-cause', 'fix-cause', 'reschedule']);
    const q = new CompanyBrainPendingWorkQueue(); q.enqueue('a', 1); q.enqueue('a', 1); q.enqueue('b', 2);
    expect(await q.drain(false, async () => undefined)).toBe(0); expect(q.size).toBe(2);
    expect(await q.drain(true, async (i) => { if (i.idempotencyKey === 'b') throw new Error('db down'); })).toBe(1);
    expect(q.size).toBe(1);
    expect(CompanyBrainRollbackTarget([{ id: 'v2', healthy: false, deployedAt: 2 }, { id: 'v1', healthy: true, deployedAt: 1 }], 'v2')).toBe('v1');
    expect(CompanyBrainRescheduleAt(0, 3)).toBeNull();
  });
  it('credential/artifact/budget/duplicate rules', () => {
    expect(CompanyBrainPlanRecovery('expired-credential', { refreshSupported: true }).retryAllowed).toBe(true);
    expect(CompanyBrainPlanRecovery('expired-credential', { refreshSupported: true, revoked: true }).escalateToOwner).toBe(true);
    expect(CompanyBrainPlanRecovery('corrupted-artifact').escalateToOwner).toBe(true);
    expect(CompanyBrainRestoreArtifact({ hash: 'bad' }, { f: 'good' }, 'f')).toBe('good');
    expect(CompanyBrainPlanRecovery('budget-exhausted').actions[0]).toBe('pause-paid-operations');
    expect(CompanyBrainPaidOperationAllowed(0, 1)).toBe(false);
    expect(CompanyBrainPaidOperationAllowed(0, 0)).toBe(true);
    expect(CompanyBrainPaidOperationAllowed(100, -1)).toBe(false);
    expect(CompanyBrainPaidOperationAllowed(100, 0.5)).toBe(false);
    expect(CompanyBrainPaidOperationAllowed(NaN, 0)).toBe(false);
    expect(CompanyBrainPlanRecovery('duplicate-transaction-risk').retryAllowed).toBe(false);
    expect(CompanyBrainPlanRecovery('duplicate-transaction-risk', { verifiedNotApplied: true }).retryAllowed).toBe(true);
  });
});
