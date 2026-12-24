/**
 * Learning evidence levels (owner directive 2026-12-24).
 * A successful video is not proof its hook caused the success: observations,
 * hypotheses, controlled experiments and verified conclusions are distinct,
 * and only controlled evidence can promote a claim to verified.
 */
export type EvidenceLevel = 'observation' | 'hypothesis' | 'controlled_experiment' | 'verified_conclusion';

export interface LearningClaim {
  id: string;
  business: string;
  statement: string;
  level: EvidenceLevel;
  /** e.g. 'hook', 'prompt', 'pricing', 'creative_strategy' */
  factor: string;
  producer: string;
}

export interface ExperimentDesign {
  claimId: string;
  hasControl: boolean;
  randomizedAssignment: boolean;
  sampleSize: number;
  minSampleSize: number;
  primaryMetric: string;
  /** Relative effect vs control, e.g. 0.12 = +12%. */
  effectVsControl?: number;
  /** Two-sided p-value or equivalent; must be < 0.05 to verify. */
  pValue?: number;
  confoundersChecked: string[];
  verifier: string;
}

const ORDER: EvidenceLevel[] = ['observation', 'hypothesis', 'controlled_experiment', 'verified_conclusion'];

/** Classify raw evidence honestly; never inflate a level. */
export function LearningClassifyEvidence(input: {
  repeatedObservations: number;
  statedMechanism: boolean;
  experiment?: ExperimentDesign;
}): EvidenceLevel {
  if (input.experiment && LearningExperimentVerifies(input.experiment).ok) return 'verified_conclusion';
  if (input.experiment) return 'controlled_experiment';
  if (input.statedMechanism && input.repeatedObservations >= 1) return 'hypothesis';
  return 'observation';
}

export function LearningExperimentVerifies(exp: ExperimentDesign): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!exp.hasControl) reasons.push('no control group: causation cannot be claimed');
  if (!exp.randomizedAssignment) reasons.push('assignment not randomized');
  if (exp.sampleSize < exp.minSampleSize) reasons.push(`sample ${exp.sampleSize} below minimum ${exp.minSampleSize}`);
  if (exp.effectVsControl === undefined) reasons.push('effect vs control not measured');
  if (exp.pValue === undefined || exp.pValue >= 0.05) reasons.push('effect not statistically significant (p<0.05 required)');
  if (!exp.confoundersChecked.length) reasons.push('confounders not checked');
  return { ok: reasons.length === 0, reasons };
}

/** Promote a claim exactly one level at a time, with gates per level. */
export function LearningPromoteClaim(
  claim: LearningClaim,
  evidence: { repeatedObservations: number; statedMechanism: boolean; experiment?: ExperimentDesign },
): { claim: LearningClaim; ok: boolean; reasons: string[] } {
  const target = ORDER[Math.min(ORDER.indexOf(claim.level) + 1, ORDER.length - 1)]!;
  if (target === claim.level) return { claim, ok: false, reasons: ['already at highest evidence level'] };
  const reasons: string[] = [];
  if (target === 'hypothesis' && !evidence.statedMechanism) reasons.push('hypothesis needs a stated mechanism');
  if (target === 'controlled_experiment' && !evidence.experiment) reasons.push('controlled experiment design required');
  if (target === 'verified_conclusion') {
    if (!evidence.experiment) reasons.push('verified conclusion requires a controlled experiment');
    else {
      reasons.push(...LearningExperimentVerifies(evidence.experiment).reasons);
      if (evidence.experiment.verifier === claim.producer) reasons.push('producer cannot verify own conclusion');
    }
  }
  if (reasons.length) return { claim, ok: false, reasons };
  return { claim: { ...claim, level: target }, ok: true, reasons: [] };
}

/** Only verified conclusions may drive production behavior changes directly. */
export function LearningCanDriveProduction(claim: LearningClaim): boolean {
  return claim.level === 'verified_conclusion';
}
