/**
 * Cross-departmental intelligence packages, integrated into the authoritative
 * native implementation (company-brain agent contracts, provider router,
 * capability-gap protocol, learning evidence) — not separate engines.
 */
import {
  CompanyBrainNextGapStage, CompanyBrainRouteProvider, CompanyBrainSelectAgent,
  type AgentContract, type GapAssessment, type ProviderCandidate, type RouteRequest,
} from '../company-brain/index.js';
import { LearningClassifyEvidence, type ExperimentDesign } from './evidence-levels.js';
import { SkillFactoryEvaluate, type TaskPerformance } from './skill-factory.js';

/* ---- enterprise-contracts: events / commands / queries / artifacts / decisions / schemas ---- */
export type ContractKind = 'event' | 'command' | 'query' | 'artifact' | 'decision' | 'schema';
export interface EnterpriseContract { kind: ContractKind; name: string; version: string; business: string; payloadKeys: string[] }
export function PackagesValidateContract(c: EnterpriseContract): string[] {
  const errors: string[] = [];
  if (!/^[a-z][a-z0-9_.-]*$/.test(c.name)) errors.push('contract name must be lowercase dotted');
  if (!/^\d+\.\d+\.\d+$/.test(c.version)) errors.push('contract version must be semver');
  if (c.kind === 'command' && !c.payloadKeys.includes('idempotencyKey')) errors.push('commands require idempotencyKey');
  if (c.kind === 'decision' && !c.payloadKeys.includes('evidence')) errors.push('decisions require evidence');
  if (['atome', 'lex', 'personal'].includes(c.business)) errors.push('isolated business contracts do not enter Trinity');
  return errors;
}

/* ---- business-intelligence ---- */
export interface Opportunity { id: string; demandScore: number; marginScore: number; effortScore: number; riskScore: number; demandValidated: boolean }
export function PackagesRankOpportunities(opps: Opportunity[]): Opportunity[] {
  const score = (o: Opportunity): number =>
    o.demandScore * 0.35 + o.marginScore * 0.3 - o.effortScore * 0.15 - o.riskScore * 0.2 + (o.demandValidated ? 10 : 0);
  return [...opps].sort((a, b) => score(b) - score(a));
}
/** Automation potential never guarantees profitability: demand must validate. */
export function PackagesDemandValidated(signals: { waitlist: number; preorders: number; searchTrend: number }): boolean {
  return signals.preorders >= 3 || (signals.waitlist >= 50 && signals.searchTrend >= 0.6);
}
export function PackagesBusinessHealth(m: { distributableProfitCents: number; churnRate: number; refundRate: number }): 'healthy' | 'watch' | 'stop-loss' {
  if (m.distributableProfitCents < 0 || m.refundRate > 0.05) return 'stop-loss';
  if (m.churnRate > 0.1) return 'watch';
  return 'healthy';
}

/* ---- mission-intelligence ---- */
export interface MissionStep { id: string; dependsOn: string[]; capability: string }
export function PackagesResolveDependencies(steps: MissionStep[]): { ok: boolean; order: string[]; reasons: string[] } {
  const order: string[] = []; const done = new Set<string>(); const reasons: string[] = [];
  let progress = true;
  while (order.length < steps.length && progress) {
    progress = false;
    for (const s of steps) {
      if (done.has(s.id)) continue;
      if (s.dependsOn.every((d) => done.has(d))) { done.add(s.id); order.push(s.id); progress = true; }
    }
  }
  if (order.length < steps.length) reasons.push('dependency cycle or missing step');
  return { ok: reasons.length === 0, order, reasons };
}
/** Dynamic workforce: smallest effective agent per step via native selection. */
export function PackagesDynamicWorkforce(agents: AgentContract[], steps: MissionStep[], business: string, budgetCents: number): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const s of steps) out[s.id] = CompanyBrainSelectAgent(agents, { capability: s.capability, business, budgetCents })?.id;
  return out;
}
export function PackagesOutcomeVerified(expected: string[], actual: string[], verifier: string, producer: string): boolean {
  return verifier !== producer && expected.every((e) => actual.includes(e));
}

/* ---- capability-intelligence (native gap protocol + skill factory) ---- */
export function PackagesMissingCapabilityStage(a: GapAssessment): string {
  return CompanyBrainNextGapStage(a);
}
export function PackagesSkillGeneratorCandidate(t: TaskPerformance): { generate: boolean; score: number; reasons: string[] } {
  const c = SkillFactoryEvaluate(t);
  return { generate: c.reasons.length === 0 && c.score >= 70, score: c.score, reasons: c.reasons };
}
export function PackagesIntegrationEvaluated(i: { licenseOk: boolean; securityReviewed: boolean; isolatedTestPassed: boolean }): boolean {
  return i.licenseOk && i.securityReviewed && i.isolatedTestPassed;
}

/* ---- resource-intelligence (prepaid-first, native provider router) ---- */
export function PackagesAllocateBudget(totalCents: number, weights: Record<string, number>): Record<string, number> {
  const sum = Object.values(weights).reduce((a, b) => a + b, 0);
  const out: Record<string, number> = {};
  if (sum <= 0 || totalCents <= 0) return out;
  for (const [k, w] of Object.entries(weights)) out[k] = Math.floor((totalCents * w) / sum);
  return out;
}
export function PackagesRouteCompute(candidates: ProviderCandidate[], req: RouteRequest): ProviderCandidate | undefined {
  return CompanyBrainRouteProvider(candidates, req);
}
export class PackagesResourceReservations {
  private reserved = new Map<string, number>();
  constructor(private capCents: number) {}
  reserve(id: string, cents: number): boolean {
    const used = [...this.reserved.values()].reduce((a, b) => a + b, 0);
    if (cents <= 0 || used + cents > this.capCents) return false; // fail closed, never auto-top-up
    this.reserved.set(id, cents);
    return true;
  }
  release(id: string): void { this.reserved.delete(id); }
}

/* ---- commercial-intelligence ---- */
export function PackagesAttributionCredit(touchpoints: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  if (!touchpoints.length) return out;
  touchpoints.forEach((t, i) => {
    const w = i === 0 || i === touchpoints.length - 1 ? 0.4 : 0.2 / Math.max(1, touchpoints.length - 2);
    out[t] = (out[t] ?? 0) + (touchpoints.length === 1 ? 1 : w);
  });
  return out;
}
export function PackagesCustomerLifetimeValueCents(avgOrderCents: number, ordersPerYear: number, years: number, marginRate: number): number {
  return Math.round(avgOrderCents * ordersPerYear * years * marginRate);
}
export function PackagesRevenueGapCents(targetCents: number, settledCents: number): number {
  return Math.max(0, targetCents - settledCents); // settled only, never booked/synthetic
}
/** Pricing experiments obey evidence levels: no verified claim without control. */
export function PackagesPricingExperimentLevel(exp?: ExperimentDesign): string {
  return LearningClassifyEvidence({
    repeatedObservations: 0, statedMechanism: true,
    ...(exp ? { experiment: exp } : {}),
  });
}

/* ---- owner-intelligence ---- */
export interface OwnerDecision { id: string; urgency: 'critical' | 'important' | 'informational' | 'routine'; summary: string }
export function PackagesPrioritizeNotifications(items: OwnerDecision[]): OwnerDecision[] {
  const rank = { critical: 0, important: 1, informational: 2, routine: 3 } as const;
  return [...items].sort((a, b) => rank[a.urgency] - rank[b.urgency]);
}
/** Bundle approvals into one tap; critical items never hide inside a bundle. */
export function PackagesBundleApprovals(items: OwnerDecision[]): { bundle: OwnerDecision[]; standalone: OwnerDecision[] } {
  return {
    bundle: items.filter((i) => i.urgency !== 'critical'),
    standalone: items.filter((i) => i.urgency === 'critical'),
  };
}

/* ---- evidence: receipts hash-chain + certification gates ---- */
export function PackagesReceiptHash(prevHash: string, payload: string): string {
  let h = 2166136261;
  const s = `${prevHash}:${payload}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function PackagesVerifyReceiptChain(receipts: Array<{ payload: string; hash: string }>): boolean {
  let prev = 'genesis';
  for (const r of receipts) {
    if (PackagesReceiptHash(prev, r.payload) !== r.hash) return false;
    prev = r.hash;
  }
  return true;
}
export function PackagesCertificationGate(g: { evidenceVerified: boolean; producer: string; verifier: string; criticalDefects: number; score: number; flagship: boolean }): boolean {
  return g.evidenceVerified && g.producer !== g.verifier && g.criticalDefects === 0 && g.score >= (g.flagship ? 95 : 92);
}
