// Perfect-execution readiness gate.
// Authored != connected != tested != deployed != verified != autonomous !=
// commercially proven. Each dimension needs its own dated evidence; a later
// dimension can never be claimed while an earlier required one is missing,
// stale, synthetic, or self-scored by its producer.

export type EvidenceDimension =
  | 'requested' | 'specified' | 'implemented' | 'connected' | 'tested'
  | 'deployed' | 'independently_verified' | 'autonomous' | 'commercially_proven';

export const DIMENSION_ORDER: EvidenceDimension[] = [
  'requested', 'specified', 'implemented', 'connected', 'tested',
  'deployed', 'independently_verified', 'autonomous', 'commercially_proven',
];

export type Severity = 'P0' | 'P1' | 'P2' | 'P3';

export interface Evidence {
  dimension: EvidenceDimension;
  source: string;          // where the proof lives (CI run, readback, ledger…)
  observedAtMs: number;    // when it was observed, not when it was written
  producer: string;        // who/what produced the work
  verifier?: string;       // required for independently_verified and beyond
  synthetic?: boolean;     // test-mode/simulated proof never counts as real
}

export interface CapabilityGap {
  id: string;
  title: string;
  severity: Severity;
  ownerGate?: string;      // named Dani-only gate, if any
  departments: string[];   // smallest effective workflow, not all fourteen
  dependsOn: string[];     // gap ids that must close first
  evidence: Evidence[];
  requiredThrough: EvidenceDimension;
}

const DAY = 86_400_000;
export const MAX_EVIDENCE_AGE_MS: Partial<Record<EvidenceDimension, number>> = {
  connected: 7 * DAY, deployed: 7 * DAY, independently_verified: 30 * DAY,
  autonomous: 7 * DAY, commercially_proven: 30 * DAY,
};

export function evidenceCounts(ev: Evidence, nowMs: number): boolean {
  if (!ev.source.trim() || !ev.producer.trim()) return false;
  if (ev.synthetic && (ev.dimension === 'commercially_proven' || ev.dimension === 'autonomous')) return false;
  const idx = DIMENSION_ORDER.indexOf(ev.dimension);
  if (idx >= DIMENSION_ORDER.indexOf('independently_verified')) {
    if (!ev.verifier || ev.verifier === ev.producer) return false; // producer != scorer
  }
  const maxAge = MAX_EVIDENCE_AGE_MS[ev.dimension];
  if (maxAge !== undefined && nowMs - ev.observedAtMs > maxAge) return false; // stale != current
  if (ev.observedAtMs > nowMs) return false;
  return true;
}

/** Highest dimension actually proven, stopping at the first missing rung. */
export function provenThrough(gap: CapabilityGap, nowMs: number): EvidenceDimension | 'none' {
  let proven: EvidenceDimension | 'none' = 'none';
  for (const dim of DIMENSION_ORDER) {
    if (!gap.evidence.some((e) => e.dimension === dim && evidenceCounts(e, nowMs))) break;
    proven = dim;
  }
  return proven;
}

export function isClosed(gap: CapabilityGap, nowMs: number): boolean {
  const proven = provenThrough(gap, nowMs);
  return proven !== 'none'
    && DIMENSION_ORDER.indexOf(proven) >= DIMENSION_ORDER.indexOf(gap.requiredThrough);
}

export interface ReadinessReport {
  closed: string[];
  openBySeverity: Record<Severity, string[]>;
  /** Open gaps whose dependencies are all closed, P0 first — the work queue. */
  nextQueue: { id: string; severity: Severity; ownerGate?: string; departments: string[] }[];
  ownerBlocked: string[];
  productionGo: boolean; // never true while any P0/P1 is open
}

export function assessReadiness(gaps: CapabilityGap[], nowMs: number): ReadinessReport {
  const ids = new Set(gaps.map((g) => g.id));
  for (const g of gaps) {
    for (const dep of g.dependsOn) {
      if (!ids.has(dep)) throw new Error(`gap ${g.id} depends on unknown gap ${dep}`);
    }
    if (g.departments.length === 0) throw new Error(`gap ${g.id} has no owning department`);
  }
  const closed = gaps.filter((g) => isClosed(g, nowMs)).map((g) => g.id);
  const closedSet = new Set(closed);
  const open = gaps.filter((g) => !closedSet.has(g.id));
  const openBySeverity: Record<Severity, string[]> = { P0: [], P1: [], P2: [], P3: [] };
  for (const g of open) (openBySeverity[g.severity] ?? []).push(g.id);
  const sevRank: Record<Severity, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };
  const nextQueue = open
    .filter((g) => g.dependsOn.every((d) => closedSet.has(d)))
    .sort((a, b) => (sevRank[a.severity] ?? 9) - (sevRank[b.severity] ?? 9) || a.id.localeCompare(b.id))
    .map((g) => ({ id: g.id, severity: g.severity, ...(g.ownerGate ? { ownerGate: g.ownerGate } : {}), departments: g.departments }));
  return {
    closed,
    openBySeverity,
    nextQueue,
    ownerBlocked: open.filter((g) => g.ownerGate).map((g) => g.id),
    productionGo: openBySeverity.P0.length === 0 && openBySeverity.P1.length === 0,
  };
}

/** Canonical 2026-12-24 gap registry seed. Evidence is dated; stale proof decays. */
const T = Date.parse('2026-12-24T17:25:00Z');
const ev = (dimension: EvidenceDimension, source: string, extra: Partial<Evidence> = {}): Evidence =>
  ({ dimension, source, observedAtMs: T, producer: 'trinity', ...extra });

export const PERFECT_EXECUTION_GAPS: CapabilityGap[] = [
  { id: 'product-promise-match', title: 'TO START delivery matches funnel promise (workspace/108 commands/tiers)', severity: 'P0',
    departments: ['product', 'quality', 'risk'], dependsOn: [], requiredThrough: 'independently_verified',
    evidence: [ev('requested', 'owner directive'), ev('specified', 'funnel promise registry'), ev('implemented', 'flagship v3 local')] },
  { id: 'ghl-attachment-readback', title: 'Exact HighLevel delivery attachment names/sizes/download readback', severity: 'P0',
    ownerGate: 'owner read-only GHL sitting', departments: ['engineering', 'quality'], dependsOn: ['product-promise-match'],
    requiredThrough: 'independently_verified',
    evidence: [ev('requested', 'certification'), ev('specified', 'readback spec')] },
  { id: 'funnel-live-uncertified', title: 'TO START funnel payment LIVE while certification NO — traffic held until certified or owner reverses', severity: 'P0',
    ownerGate: 'owner live/traffic decision', departments: ['risk', 'executive'], dependsOn: ['ghl-attachment-readback'],
    requiredThrough: 'independently_verified',
    evidence: [ev('requested', 'daily verification 2026-12-24'), ev('specified', 'no-traffic rule')] },
  { id: 'booking-journey', title: 'trinityai.studio/book shows no available times; homepage media broken', severity: 'P0',
    ownerGate: 'Lovable/GHL calendar fix approval', departments: ['engineering', 'quality', 'risk'], dependsOn: [],
    requiredThrough: 'independently_verified',
    evidence: [ev('requested', 'funnel synthetic'), ev('specified', '15-min calendar fix spec'), ev('implemented', 'fix prepared, not applied')] },
  { id: 'automation-synthetic-proof', title: 'MAP keyword->DM, tiered grant exactly-once, refund revoke, suppression live proof', severity: 'P1',
    departments: ['engineering', 'quality', 'customer'], dependsOn: ['ghl-attachment-readback'],
    requiredThrough: 'independently_verified',
    evidence: [ev('requested', 'first-sale loop'), ev('specified', 'synthetic proof spec'), ev('implemented', 'workflows published'), ev('tested', 'simulation', { synthetic: true })] },
  { id: 'nexus-claude-contract-wire', title: 'claude-contract proposals wired into NEXUS missions + decision receipts', severity: 'P1',
    departments: ['engineering', 'quality'], dependsOn: [], requiredThrough: 'tested',
    evidence: [ev('requested', 'blueprint v5'), ev('specified', 'reconciliation doc'), ev('implemented', 'PR #104 merged 920f00e')] },
  { id: 'jarvis-enterprise-reads', title: 'Jarvis PWA calls enterprise reads; authenticated owner smoke on staging', severity: 'P1',
    ownerGate: 'Samsung acceptance (NC-02)', departments: ['engineering', 'creative', 'quality'], dependsOn: [],
    requiredThrough: 'independently_verified',
    evidence: [ev('requested', 'jarvis front app'), ev('specified', 'v6 design'), ev('implemented', 'PR #100'), ev('connected', 'staging fc07ea5'), ev('tested', 'unauth Unauthorized smoke'), ev('deployed', 'render staging fc07ea5')] },
  { id: 'contabo-hostkey-247', title: 'Contabo host-key out-of-band verify -> tunnel jarvis.trinityai.studio -> true 24/7', severity: 'P1',
    ownerGate: 'out-of-band fingerprint verification', departments: ['engineering', 'risk'], dependsOn: [],
    requiredThrough: 'deployed',
    evidence: [ev('requested', '24/7 jarvis'), ev('specified', 'tunnel plan')] },
  { id: 'rate-limit-root-cause', title: 'Shared rate-limit store root-cause repair (fallback is mitigation only)', severity: 'P1',
    departments: ['engineering', 'quality'], dependsOn: [], requiredThrough: 'tested',
    evidence: [ev('requested', 'staging 503s'), ev('specified', 'PR #96 fallback'), ev('implemented', 'bounded fallback'), ev('connected', 'staging'), ev('tested', 'enterprise unauth smoke'), ev('deployed', 'staging 2c4ffdb+')] },
  { id: 'hero-flagship', title: 'Batch heroes >=92 validation / >=95 flagship, zero critical, independent scorer', severity: 'P1',
    ownerGate: 'exact batch approval', departments: ['creative', 'quality', 'marketing'], dependsOn: [],
    requiredThrough: 'independently_verified',
    evidence: [ev('requested', 'story-first law'), ev('specified', 'hero briefs'), ev('implemented', 'chatgpt heroes 88-90')] },
  { id: 'first-verified-sale', title: 'First legitimate settled sale -> delivery exactly once -> support/refund path', severity: 'P1',
    ownerGate: 'exact batch + traffic decision', departments: ['sales', 'customer', 'finance'], dependsOn: ['funnel-live-uncertified', 'automation-synthetic-proof', 'hero-flagship'],
    requiredThrough: 'commercially_proven',
    evidence: [ev('requested', 'milestone 1'), ev('specified', 'first-sale loop')] },
  { id: 'provider-commissioning', title: 'Claude/OmniRoute/Qwen4/free lanes commissioned with cost readback, prepaid cap', severity: 'P2',
    ownerGate: 'secret drawer entries + provider authorization', departments: ['engineering', 'finance', 'risk'], dependsOn: ['nexus-claude-contract-wire'],
    requiredThrough: 'connected',
    evidence: [ev('requested', 'free-first routing'), ev('specified', 'commissioning plan'), ev('implemented', 'adapters fail-closed')] },
  { id: 'registry-71-import', title: 'Import 71 historical requirement records into native registry, deduped', severity: 'P2',
    departments: ['knowledge', 'engineering'], dependsOn: [], requiredThrough: 'tested',
    evidence: [ev('requested', 'stage 2 registry'), ev('specified', '71 records'), ev('implemented', 'native mechanism PR #93')] },
  { id: 'skills-license-competence', title: '126 skills license/provenance + blind with/without-skill A/B competence', severity: 'P2',
    ownerGate: 'private storage / license path decision', departments: ['knowledge', 'quality', 'risk'], dependsOn: [],
    requiredThrough: 'independently_verified',
    evidence: [ev('requested', 'portability'), ev('specified', 'manifest'), ev('implemented', '147 enhanced PR #98/#99')] },
  { id: 'stale-pr-salvage', title: 'Salvage PR #50 revenue engine, #45 GHL; close superseded; regenerate dependabot', severity: 'P2',
    ownerGate: 'close superseded + workflow dependabot apply', departments: ['engineering', 'quality'], dependsOn: [],
    requiredThrough: 'tested',
    evidence: [ev('requested', 'merge inventory'), ev('specified', 'WHAT_ELSE_MERGING_20261224')] },
  { id: 'autonomy-soak', title: '24h/72h/7d unattended autonomy observation with recovery proof', severity: 'P2',
    departments: ['engineering', 'quality', 'risk'], dependsOn: ['contabo-hostkey-247', 'jarvis-enterprise-reads'],
    requiredThrough: 'autonomous',
    evidence: [ev('requested', 'persistent autonomy'), ev('specified', 'soak plan')] },
  { id: 'blueprint-path-disposition', title: 'Per-path disposition of 4,112 blueprint logical paths; conformance verifier in CI guards', severity: 'P3',
    departments: ['knowledge', 'engineering'], dependsOn: [], requiredThrough: 'tested',
    evidence: [ev('requested', 'blueprint v5'), ev('specified', '21-area conformance PR #105'), ev('implemented', 'verifier script')] },
  { id: 'renewals-decision', title: 'ElevenLabs 2027-01-17 / Contabo 2027-01-20 renewal decisions (prepaid policy)', severity: 'P3',
    ownerGate: 'keep vs cancel/downgrade decision', departments: ['finance', 'risk'], dependsOn: [],
    requiredThrough: 'specified',
    evidence: [ev('requested', 'expiry watch')] },
];
