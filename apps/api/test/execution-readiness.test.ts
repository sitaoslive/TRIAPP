import { describe, expect, it } from 'vitest';
import {
  PERFECT_EXECUTION_GAPS, assessReadiness, evidenceCounts, isClosed, provenThrough,
  type CapabilityGap, type Evidence,
} from '../src/modules/execution-readiness/execution-readiness.js';

const NOW = Date.parse('2026-12-24T17:25:00Z');
const ev = (dimension: Evidence['dimension'], extra: Partial<Evidence> = {}): Evidence =>
  ({ dimension, source: 'proof', observedAtMs: NOW, producer: 'trinity', ...extra });
const gap = (p: Partial<CapabilityGap>): CapabilityGap => ({
  id: 'g', title: 'g', severity: 'P1', departments: ['engineering'], dependsOn: [],
  evidence: [], requiredThrough: 'tested', ...p,
});

describe('evidence dimensions never collapse', () => {
  it('stops at first missing rung: deployed claim without connected proves only implemented', () => {
    const g = gap({ evidence: [ev('requested'), ev('specified'), ev('implemented'), ev('deployed')] });
    expect(provenThrough(g, NOW)).toBe('implemented');
    expect(isClosed(g, NOW)).toBe(false);
  });
  it('synthetic proof never counts as commercially proven or autonomous', () => {
    expect(evidenceCounts(ev('commercially_proven', { synthetic: true, verifier: 'qa' }), NOW)).toBe(false);
    expect(evidenceCounts(ev('autonomous', { synthetic: true, verifier: 'qa' }), NOW)).toBe(false);
    expect(evidenceCounts(ev('tested', { synthetic: true }), NOW)).toBe(true);
  });
  it('producer cannot self-verify; independent verifier required', () => {
    expect(evidenceCounts(ev('independently_verified', { verifier: 'trinity' }), NOW)).toBe(false);
    expect(evidenceCounts(ev('independently_verified', {}), NOW)).toBe(false);
    expect(evidenceCounts(ev('independently_verified', { verifier: 'sentinel-qa' }), NOW)).toBe(true);
  });
  it('stale connected/deployed evidence decays', () => {
    const old = NOW - 8 * 86_400_000;
    expect(evidenceCounts(ev('deployed', { observedAtMs: old }), NOW)).toBe(false);
    expect(evidenceCounts(ev('implemented', { observedAtMs: old }), NOW)).toBe(true);
  });
});

describe('readiness queue', () => {
  it('production GO impossible while P0/P1 open; queue is dependency-aware, P0 first', () => {
    const r = assessReadiness(PERFECT_EXECUTION_GAPS, NOW);
    expect(r.productionGo).toBe(false);
    expect(r.openBySeverity.P0).toContain('product-promise-match');
    expect(r.openBySeverity.P0).toContain('booking-journey');
    const ids = r.nextQueue.map((q) => q.id);
    expect(ids).toContain('product-promise-match');
    expect(ids).not.toContain('first-verified-sale'); // dependencies open
    expect(ids).not.toContain('ghl-attachment-readback'); // depends on product match
    expect(r.nextQueue[0]?.severity).toBe('P0');
    expect(r.ownerBlocked).toContain('contabo-hostkey-247');
  });
  it('rejects unknown dependencies and ownerless gaps', () => {
    expect(() => assessReadiness([gap({ dependsOn: ['nope'] })], NOW)).toThrow(/unknown gap/);
    expect(() => assessReadiness([gap({ departments: [] })], NOW)).toThrow(/no owning department/);
  });
  it('closes only when required rung proven with counting evidence', () => {
    const g = gap({ evidence: [ev('requested'), ev('specified'), ev('implemented'), ev('connected'), ev('tested')] });
    expect(isClosed(g, NOW)).toBe(true);
  });
});
