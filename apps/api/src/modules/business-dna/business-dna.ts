// Business DNA + resource allocation + finance distinctions + Creative Studio
// pipeline + channel contracts + Social Intelligence monitoring.
// Automation potential never guarantees profitability: every opportunity needs
// actual demand validation, and money is only real when settled.

export const DNA_FILES = [
  'business.yaml', 'strategy.yaml', 'economics.yaml', 'brand.yaml',
  'audience.yaml', 'offers.yaml', 'channels.yaml', 'customer-journey.yaml',
  'workforce.yaml', 'integrations.yaml', 'permissions.yaml', 'budget.yaml',
  'objectives.yaml', 'experiments.yaml', 'quality-standards.yaml',
  'operating-procedures.yaml', 'lifecycle.yaml',
] as const;
export type DnaFile = (typeof DNA_FILES)[number];

export interface DnaDocument { business_id: string; dna_file: string; [k: string]: unknown }

const SECRET_RE = /(api[_-]?key|secret|password|passwd|bearer\s|private[_-]?key|access[_-]?token)\s*[:=]\s*\S+/i;
const EXCLUDED_WORLDS = ['personal', 'atome', 'lex'];

/** Validate one business's full DNA set. Fail closed on any gap. */
export function validateBusinessDna(businessId: string, docs: Partial<Record<DnaFile, DnaDocument>>): string[] {
  const errors: string[] = [];
  for (const file of DNA_FILES) {
    const doc = docs[file];
    if (!doc) { errors.push(`${businessId}: missing ${file}`); continue; }
    // business.yaml keeps its strict original schema (id, no extra fields);
    // the other 16 DNA files carry business_id/dna_file identity.
    if (file === 'business.yaml') {
      if ((doc as unknown as { id?: string }).id !== businessId) errors.push(`${businessId}: business.yaml id mismatch`);
    } else {
      if (doc.business_id !== businessId) errors.push(`${businessId}: ${file} business_id mismatch`);
      if (doc.dna_file !== file) errors.push(`${businessId}: ${file} dna_file mismatch`);
    }
    if (SECRET_RE.test(JSON.stringify(doc))) errors.push(`${businessId}: ${file} contains secret-like value`);
  }
  const perms = docs['permissions.yaml'] as unknown as { excluded_worlds?: string[] } | undefined;
  for (const world of EXCLUDED_WORLDS) {
    if (!perms?.excluded_worlds?.includes(world)) {
      errors.push(`${businessId}: permissions.yaml must exclude ${world}`);
    }
  }
  const budget = docs['budget.yaml'] as unknown as
    { spend_cap_usd_per_day?: number; prepaid_only?: boolean; auto_top_up?: boolean } | undefined;
  if (budget) {
    if (!(typeof budget.spend_cap_usd_per_day === 'number' && budget.spend_cap_usd_per_day > 0 && budget.spend_cap_usd_per_day <= 5)) {
      errors.push(`${businessId}: budget cap must be within USD 5/day`);
    }
    if (budget.prepaid_only !== true) errors.push(`${businessId}: budget must be prepaid_only`);
    if (budget.auto_top_up !== false) errors.push(`${businessId}: auto_top_up must be false without explicit authorization`);
  }
  const channels = (docs['channels.yaml'] as unknown as { channels?: ChannelContract[] } | undefined)?.channels ?? [];
  for (const c of channels) errors.push(...dnaValidateChannelContract(businessId, c));
  return errors;
}

// --- Finance: booked != collected != settled != operating != distributable ---
export interface FinanceSnapshot {
  bookedCents: number;      // invoiced/ordered, may never arrive
  collectedCents: number;   // cash received, may be refunded/held
  settledCents: number;     // cleared, refund window accounted
  operatingCostsCents: number;
  reservesCents: number;    // taxes, refunds, obligations held back
  synthetic?: boolean;      // test-mode money is never real
}
export interface FinanceDistinctions {
  bookedCents: number; collectedCents: number; settledCents: number;
  operatingProfitCents: number; distributableProfitCents: number;
  cashConsumingDespiteBookings: boolean;
}
export function dnaFinanceDistinctions(f: FinanceSnapshot): FinanceDistinctions {
  if (f.synthetic) {
    return { bookedCents: 0, collectedCents: 0, settledCents: 0,
      operatingProfitCents: 0, distributableProfitCents: 0, cashConsumingDespiteBookings: false };
  }
  if (f.collectedCents > f.bookedCents && f.bookedCents >= 0 && f.collectedCents > 0 && f.bookedCents === 0) {
    throw new Error('collected cash without bookings is unreconciled');
  }
  if (f.settledCents > f.collectedCents) throw new Error('settled cannot exceed collected');
  const operatingProfitCents = f.settledCents - f.operatingCostsCents;
  const distributableProfitCents = operatingProfitCents - f.reservesCents;
  return {
    bookedCents: f.bookedCents, collectedCents: f.collectedCents, settledCents: f.settledCents,
    operatingProfitCents, distributableProfitCents,
    // The trap this prevents: scaling a business that looks profitable on
    // bookings while consuming cash.
    cashConsumingDespiteBookings: f.bookedCents > 0 && distributableProfitCents < 0,
  };
}

// --- Resource allocation: profitable scale, stop-loss pause, validation cap ---
export type BusinessPhase = 'validation' | 'active' | 'paused';
export interface AllocationInput {
  phase: BusinessPhase;
  finance: FinanceSnapshot;
  validationBudgetCents: number;  // limited budget for new opportunities
  validationSpentCents: number;
  stopLossCents: number;          // pause when distributable loss reaches this
  demandValidated: boolean;       // actual demand, not automation potential
  approvedLimitCents: number;     // owner-approved ceiling for extra resources
}
export interface AllocationDecision {
  action: 'scale_within_limit' | 'continue_validation' | 'pause_stop_loss' | 'hold_no_demand';
  additionalResourceCents: number;
  reason: string;
}
export function dnaAllocateResources(input: AllocationInput): AllocationDecision {
  const fin = dnaFinanceDistinctions(input.finance);
  if (fin.distributableProfitCents <= -Math.abs(input.stopLossCents) && input.stopLossCents > 0) {
    return { action: 'pause_stop_loss', additionalResourceCents: 0,
      reason: `distributable ${fin.distributableProfitCents}c hit stop-loss ${input.stopLossCents}c` };
  }
  if (!input.demandValidated) {
    const remaining = Math.max(0, input.validationBudgetCents - input.validationSpentCents);
    if (remaining === 0) {
      return { action: 'hold_no_demand', additionalResourceCents: 0,
        reason: 'validation budget exhausted without demand validation' };
    }
    return { action: 'continue_validation', additionalResourceCents: remaining,
      reason: 'limited validation budget only until actual demand is proven' };
  }
  if (fin.distributableProfitCents > 0 && !fin.cashConsumingDespiteBookings) {
    return { action: 'scale_within_limit',
      additionalResourceCents: Math.min(input.approvedLimitCents, fin.distributableProfitCents),
      reason: 'profitable on settled/distributable basis; extra resources within approved limit' };
  }
  return { action: 'hold_no_demand', additionalResourceCents: 0,
    reason: 'demand validated but not distributable-profitable; no scaling on bookings' };
}

// --- Creative Studio: autonomous premium production department ---
export const CREATIVE_STAGES = [
  'story_brief', 'concept', 'script_or_copy', 'storyboard_frames',
  'production', 'independent_qa', 'exact_batch_approval', 'publish', 'measure',
] as const;
export type CreativeStage = (typeof CREATIVE_STAGES)[number];
export interface CreativeJob {
  id: string; businessId: string; stage: CreativeStage;
  producer: string; qaScore?: number; qaScorer?: string;
  flagship: boolean; criticalDefects: number;
  exactBatchApproved: boolean; storyBriefComplete: boolean;
}
export function dnaCreativeGate(job: CreativeJob): { allowed: boolean; reason: string } {
  if (!job.storyBriefComplete && job.stage !== 'story_brief') {
    return { allowed: false, reason: 'story-first: no production before a complete story brief' };
  }
  if (job.stage === 'publish' || job.stage === 'exact_batch_approval') {
    const bar = job.flagship ? 95 : 92;
    if (job.criticalDefects > 0) return { allowed: false, reason: 'critical defects override score' };
    if (job.qaScore === undefined || job.qaScore < bar) {
      return { allowed: false, reason: `independent QA must be >= ${bar}` };
    }
    if (!job.qaScorer || job.qaScorer === job.producer) {
      return { allowed: false, reason: 'producer cannot score own work' };
    }
    if (job.stage === 'publish' && !job.exactBatchApproved) {
      return { allowed: false, reason: 'publish requires exact-batch approval' };
    }
  }
  return { allowed: true, reason: 'gate passed' };
}
export function dnaNextCreativeStage(job: CreativeJob): CreativeStage | 'done' {
  const gate = dnaCreativeGate(job);
  if (!gate.allowed) return job.stage;
  const idx = CREATIVE_STAGES.indexOf(job.stage);
  return idx === CREATIVE_STAGES.length - 1 ? 'done' : (CREATIVE_STAGES[idx + 1] as CreativeStage);
}

// --- Channels: purpose, audience, objective, conversion destination ---
export interface ChannelContract {
  channel: string; purpose: string; audience: string;
  objective: string; conversionDestination: string; consentRequired?: boolean;
}
export function dnaValidateChannelContract(businessId: string, c: ChannelContract): string[] {
  const errors: string[] = [];
  for (const field of ['channel', 'purpose', 'audience', 'objective', 'conversionDestination'] as const) {
    if (!c[field]?.trim()) errors.push(`${businessId}: channel ${c.channel || '?'} missing ${field}`);
  }
  if (['whatsapp', 'email', 'telegram'].includes(c.channel) && c.consentRequired !== true) {
    errors.push(`${businessId}: ${c.channel} requires consented conversations only`);
  }
  return errors;
}
/** Identical content everywhere is a defect; each channel gets an adaptation. */
export function dnaCheckChannelAdaptations(
  adaptations: { channel: string; hook: string; body: string; cta: string }[],
): string[] {
  const errors: string[] = [];
  const seen = new Map<string, string>();
  for (const a of adaptations) {
    const key = `${a.hook}|${a.body}|${a.cta}`.toLowerCase().replace(/\s+/g, ' ').trim();
    const prior = seen.get(key);
    if (prior && prior !== a.channel) {
      errors.push(`identical content on ${prior} and ${a.channel}: adapt per channel purpose`);
    }
    seen.set(key, a.channel);
    if (!a.cta.trim()) errors.push(`${a.channel}: missing conversion CTA`);
  }
  return errors;
}

// --- Social Intelligence Engine ---
export interface SocialSignal {
  channel: string; businessId: string;
  views: number; retentionPct: number; hookHold3sPct: number;
  comments: number; negativeComments: number; shares: number; saves: number;
  searchDemandIndex: number;      // 0-100 relative demand
  attributedConversions: number;  // UTM/keyword attributed, consented only
  platformRestriction?: string;   // e.g. reach limit, policy warning
}
export interface SocialInsight {
  channel: string; score: number; alerts: string[];
  recommendation: 'scale' | 'iterate_hook' | 'fix_restriction' | 'hold';
}
export function dnaSocialIntelligence(signals: SocialSignal[]): SocialInsight[] {
  return signals.map((s) => {
    const alerts: string[] = [];
    if (s.platformRestriction) alerts.push(`platform restriction: ${s.platformRestriction}`);
    if (s.hookHold3sPct < 40) alerts.push('weak hook: under 40% hold at 3s');
    if (s.retentionPct < 30) alerts.push('retention under 30%');
    if (s.comments > 0 && s.negativeComments / s.comments > 0.3) alerts.push('negative comment ratio over 30%');
    if (s.views > 1000 && s.attributedConversions === 0) alerts.push('reach without attributed conversion');
    const score = Math.round(Math.max(0, Math.min(100,
      s.retentionPct * 0.3 + s.hookHold3sPct * 0.3 + s.searchDemandIndex * 0.2
      + Math.min(20, s.attributedConversions * 2)
      - (s.platformRestriction ? 25 : 0))));
    const recommendation: SocialInsight['recommendation'] = s.platformRestriction
      ? 'fix_restriction'
      : score >= 70 && s.attributedConversions > 0 ? 'scale'
      : s.hookHold3sPct < 40 ? 'iterate_hook' : 'hold';
    return { channel: s.channel, score, alerts, recommendation };
  }).sort((a, b) => b.score - a.score);
}
