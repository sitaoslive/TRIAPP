import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  DNA_FILES, dnaReadAuthoredPortfolio, dnaReadBusinessRegistry, dnaResolvePortfolioBusiness, dnaAllocateResources, dnaCheckChannelAdaptations, dnaCreativeGate,
  dnaFinanceDistinctions, dnaNextCreativeStage, dnaSocialIntelligence,
  validateBusinessDna, type CreativeJob, type DnaDocument, type DnaFile,
} from '../src/modules/business-dna/business-dna.js';

function businessesDir(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, 'businesses', 'trinity-studio', 'business.yaml'))) {
      return join(dir, 'businesses');
    }
    dir = dirname(dir);
  }
  throw new Error('businesses/ not found from cwd');
}
const IDS = dnaReadBusinessRegistry().map(b => b.businessId);

describe('Business DNA configs', () => {
  it('all 16 businesses carry the full 17-file DNA, isolation and budget valid', () => {
    const base = businessesDir();
    for (const id of IDS) {
      const docs: Partial<Record<DnaFile, DnaDocument>> = {};
      for (const file of DNA_FILES) {
        docs[file] = JSON.parse(readFileSync(join(base, id, file), 'utf8')) as DnaDocument;
      }
      expect(validateBusinessDna(id, docs)).toEqual([]);
      const channels = (docs['channels.yaml'] as unknown as { channels: unknown[] }).channels;
      expect(channels.length).toBeGreaterThan(0);
    }
  });
});

describe('OMNI authored portfolio', () => {
  it('canonical registry: identities and workforce resolved without duplicates', () => {
    expect(IDS).toHaveLength(16);
    expect(new Set(IDS).size).toBe(16);
    expect(dnaResolvePortfolioBusiness('trinity_ad')?.businessId).toBe('trinity-studio');
    expect(dnaResolvePortfolioBusiness('ai_agent_factory')?.businessId).toBe('trinity-ai');
    expect(dnaResolvePortfolioBusiness('telegram-course')).toBeUndefined();
    expect(dnaResolvePortfolioBusiness('authorized_test')).toBeUndefined();
    expect(dnaReadBusinessRegistry().filter(b => b.status === 'paused').every(b => b.sandboxBudgetCapMinor === 0)).toBe(true);
  });
  it('preserves canonical IDs, keeps new lanes paused, and separates proposed targets from actual data', () => {
    const brands = dnaReadAuthoredPortfolio();
    expect(brands).toHaveLength(12);
    expect(brands.find(b => b.brandId === 'trinity-high-ticket')?.businessId).toBe('trinity-studio');
    expect(brands.filter(b => b.configuredStatus === 'active')).toHaveLength(3);
    expect(brands.every(b => b.liveVerification === 'not_performed')).toBe(true);
    expect(brands.reduce((sum, b) => sum + b.illustrativeMonthlyProfitTargetUsd, 0)).toBe(500000);
    expect(brands.reduce((sum, b) => sum + b.draftSkuCount, 0)).toBe(354);
  });
});

describe('finance distinctions' , () => {
  it('booked profit cannot mask cash consumption; synthetic is never real', () => {
    const f = dnaFinanceDistinctions({ bookedCents: 100_000, collectedCents: 20_000,
      settledCents: 15_000, operatingCostsCents: 18_000, reservesCents: 2_000 });
    expect(f.operatingProfitCents).toBe(-3_000);
    expect(f.distributableProfitCents).toBe(-5_000);
    expect(f.cashConsumingDespiteBookings).toBe(true);
    const s = dnaFinanceDistinctions({ bookedCents: 6100, collectedCents: 6100,
      settledCents: 6100, operatingCostsCents: 0, reservesCents: 0, synthetic: true });
    expect(s.distributableProfitCents).toBe(0);
    expect(() => dnaFinanceDistinctions({ bookedCents: 1, collectedCents: 1,
      settledCents: 2, operatingCostsCents: 0, reservesCents: 0 })).toThrow(/settled/);
  });
});

describe('resource allocation', () => {
  const base = { phase: 'active' as const, validationBudgetCents: 5000,
    validationSpentCents: 1000, stopLossCents: 4000, approvedLimitCents: 10_000 };
  it('profitable scales within limit; stop-loss pauses; unvalidated gets validation budget only', () => {
    const profit = { bookedCents: 50_000, collectedCents: 50_000, settledCents: 48_000,
      operatingCostsCents: 20_000, reservesCents: 3_000 };
    expect(dnaAllocateResources({ ...base, phase: 'paused', finance: profit, demandValidated: true }).additionalResourceCents).toBe(0);
    expect(dnaAllocateResources({ ...base, finance: { ...profit, synthetic: true }, demandValidated: true }).additionalResourceCents).toBe(0);
    expect(dnaAllocateResources({ ...base, finance: profit, demandValidated: false, approvedLimitCents: 0 }).additionalResourceCents).toBe(0);
    expect(dnaAllocateResources({ ...base, finance: profit, demandValidated: true }))
      .toMatchObject({ action: 'scale_within_limit', additionalResourceCents: 10_000 });
    const loss = { ...profit, settledCents: 10_000 };
    expect(dnaAllocateResources({ ...base, finance: loss, demandValidated: true }).action)
      .toBe('pause_stop_loss');
    expect(dnaAllocateResources({ ...base, finance: profit, demandValidated: false }))
      .toMatchObject({ action: 'continue_validation', additionalResourceCents: 4000 });
    expect(dnaAllocateResources({ ...base, finance: profit, demandValidated: false,
      validationSpentCents: 5000 }).action).toBe('hold_no_demand');
  });
});

describe('Creative Studio pipeline', () => {
  const job = (p: Partial<CreativeJob>): CreativeJob => ({ id: 'j1', businessId: 'trinity-studio',
    stage: 'production', producer: 'creative', flagship: true, criticalDefects: 0,
    exactBatchApproved: false, storyBriefComplete: true, ...p });
  it('story-first, flagship QA >=95 independent, exact batch before publish', () => {
    expect(dnaCreativeGate(job({ storyBriefComplete: false })).allowed).toBe(false);
    expect(dnaCreativeGate(job({ stage: 'publish', qaScore: 94, qaScorer: 'qa',
      exactBatchApproved: true })).allowed).toBe(false);
    expect(dnaCreativeGate(job({ stage: 'publish', qaScore: 96, qaScorer: 'creative',
      exactBatchApproved: true })).allowed).toBe(false);
    expect(dnaCreativeGate(job({ stage: 'publish', qaScore: 96, qaScorer: 'qa' })).allowed).toBe(false);
    const ok = job({ stage: 'publish', qaScore: 96, qaScorer: 'qa', exactBatchApproved: true });
    expect(dnaCreativeGate(ok).allowed).toBe(true);
    expect(dnaNextCreativeStage(ok)).toBe('measure');
  });
});

describe('channels and Social Intelligence', () => {
  it('identical content everywhere is rejected; adaptations pass', () => {
    const same = { hook: 'H', body: 'B', cta: 'MAP' };
    expect(dnaCheckChannelAdaptations([
      { channel: 'instagram', ...same }, { channel: 'tiktok', ...same }]).length).toBe(1);
    expect(dnaCheckChannelAdaptations([
      { channel: 'instagram', hook: 'H1', body: 'B1', cta: 'MAP' },
      { channel: 'pinterest', hook: 'H2', body: 'B2', cta: 'Save' }])).toEqual([]);
  });
  it('monitors retention, hooks, comments, search, attribution, restrictions', () => {
    const [good, bad] = dnaSocialIntelligence([
      { channel: 'tiktok', businessId: 'trinity-to-start', views: 5000, retentionPct: 20,
        hookHold3sPct: 30, comments: 100, negativeComments: 50, shares: 1, saves: 1,
        searchDemandIndex: 40, attributedConversions: 0, platformRestriction: 'reach limit' },
      { channel: 'pinterest', businessId: 'trinity-to-start', views: 2000, retentionPct: 80,
        hookHold3sPct: 85, comments: 10, negativeComments: 0, shares: 50, saves: 200,
        searchDemandIndex: 90, attributedConversions: 12 },
    ]);
    expect(good?.recommendation).toBe('scale');
    expect(bad?.recommendation).toBe('fix_restriction');
    expect(bad?.alerts.join(' ')).toMatch(/weak hook/);
    expect(bad?.alerts.join(' ')).toMatch(/attributed conversion/);
  });
});
