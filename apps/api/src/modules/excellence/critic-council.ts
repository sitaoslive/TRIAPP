import { ValidationError } from "../../errors/app-error.js";
import { CRITICAL_DEFECTS, type CriticalDefect } from "../cinema/creative-qa.js";

/**
 * Excellence §14 Expert Critic Council, §15 Quality Gates, §16 Autonomous
 * Correction Engine. Deterministic aggregation over specialist evaluations
 * of actual artifacts; SENTINEL is final authority with veto. Reuses the
 * canonical critical-defect taxonomy from cinema/creative-qa.ts (P0-07) —
 * critical defects override any score. Uncalibrated scores are labelled
 * as such and never presented as certification.
 */

export const CRITIC_ROLES = [
  "executive_creative_director", "art_director", "cinematographer",
  "brand_guardian", "storytelling_director", "sound_director",
  "behavioral_strategist", "conversion_specialist", "product_expert",
  "technical_inspector", "ux_specialist", "intellectual_property_inspector",
] as const;
export type CriticRole = (typeof CRITIC_ROLES)[number];

/** §15 initial premium creative rubric (100 points). */
export const EXCELLENCE_RUBRIC = [
  { id: "originality_concept", weight: 20 },
  { id: "art_direction_composition", weight: 15 },
  { id: "emotional_impact", weight: 15 },
  { id: "technical_execution", weight: 15 },
  { id: "brand_consistency", weight: 10 },
  { id: "commercial_effectiveness", weight: 10 },
  { id: "production_finishing", weight: 10 },
  { id: "platform_suitability", weight: 5 },
] as const;
export type ExcellenceCriterion = (typeof EXCELLENCE_RUBRIC)[number]["id"];
export const EXCELLENCE_RUBRIC_VERSION = "excellence-rubric-v1-directive-15";

export interface CriticEvaluation {
  role: CriticRole;
  evaluatorId: string;
  artifactId: string;
  rubricVersion: string;
  /** Points per criterion, 0..weight. */
  criterionScores: Partial<Record<ExcellenceCriterion, number>>;
  observations: string[];
  defects: Array<{
    defect: string; location: string;
    severity: "minor" | "major" | "critical";
    criticalDefect?: CriticalDefect;
    correctionInstruction: string;
  }>;
  confidence: number;
  recommendation: "accept" | "revise" | "reject";
}

export type QualityClassification = "rejected" | "revise_internal" | "premium_candidate" | "flagship_candidate";

/** §15: <85 reject, 85-91 revise, 92-96 premium, >96 flagship (Dani 2026-12-25). */
export function classifyQuality(score: number, criticalDefects: CriticalDefect[] = []): {
  classification: QualityClassification; publishable: boolean; reasons: string[];
} {
  if (!Number.isFinite(score) || score < 0 || score > 100) throw new ValidationError("score must be 0..100");
  for (const d of criticalDefects) {
    if (!(CRITICAL_DEFECTS as readonly string[]).includes(d)) throw new ValidationError(`unknown critical defect: ${d}`);
  }
  if (criticalDefects.length > 0) {
    return { classification: "rejected", publishable: false, reasons: [`critical defects override score ${score}: ${criticalDefects.join(", ")}`] };
  }
  if (score < 85) return { classification: "rejected", publishable: false, reasons: [`score ${score} below 85`] };
  if (score <= 91) return { classification: "revise_internal", publishable: false, reasons: [`score ${score} in 85-91 internal development band`] };
  if (score <= 96) return { classification: "premium_candidate", publishable: false, reasons: [`score ${score} premium candidate; publication still requires batch approval`] };
  return { classification: "flagship_candidate", publishable: false, reasons: [`score ${score} flagship candidate; publication still requires batch approval`] };
}

export interface CouncilVerdict {
  artifactId: string;
  rubricVersion: string;
  rolesReporting: CriticRole[];
  missingRoles: CriticRole[];
  /** Mean of complete role totals, deterministic. Null when no complete role. */
  aggregateScore: number | null;
  criterionAverages: Partial<Record<ExcellenceCriterion, number>>;
  criticalDefects: CriticalDefect[];
  sentinelVeto: boolean;
  classification: QualityClassification;
  calibrated: boolean;
  reasons: string[];
}

export function aggregateCouncil(input: {
  artifactId: string;
  producerId: string;
  evaluations: CriticEvaluation[];
  sentinel: { verdict: "pass" | "veto"; reason: string } | null;
  /** True only when calibrated against expert-reviewed benchmarks (§15/§25). */
  calibrated: boolean;
}): CouncilVerdict {
  const reasons: string[] = [];
  const seen = new Set<CriticRole>();
  const roleTotals: number[] = [];
  const criterionSums = new Map<ExcellenceCriterion, { sum: number; count: number }>();
  const critical = new Set<CriticalDefect>();
  for (const ev of input.evaluations) {
    if (ev.artifactId !== input.artifactId) throw new ValidationError("evaluation artifactId mismatch");
    if (ev.evaluatorId === input.producerId) throw new ValidationError(`${ev.role} evaluator cannot approve its own generation`);
    if (seen.has(ev.role)) throw new ValidationError(`duplicate critic role ${ev.role}`);
    seen.add(ev.role);
    if (ev.confidence < 0 || ev.confidence > 1) throw new ValidationError("confidence must be 0..1");
    let total = 0; let complete = true;
    for (const criterion of EXCELLENCE_RUBRIC) {
      const awarded = ev.criterionScores[criterion.id];
      if (awarded === undefined || !Number.isFinite(awarded)) { complete = false; continue; }
      if (awarded < 0 || awarded > criterion.weight) {
        throw new ValidationError(`${ev.role} score ${criterion.id} must be 0..${criterion.weight}`);
      }
      total += awarded;
      const agg = criterionSums.get(criterion.id) ?? { sum: 0, count: 0 };
      agg.sum += awarded; agg.count += 1; criterionSums.set(criterion.id, agg);
    }
    if (!complete) reasons.push(`${ev.role} evaluation incomplete; excluded from aggregate`);
    else roleTotals.push(total);
    for (const defect of ev.defects) {
      if (defect.severity === "critical" && defect.criticalDefect) critical.add(defect.criticalDefect);
      else if (defect.severity === "critical") reasons.push(`${ev.role} critical defect without canonical taxonomy mapping: ${defect.defect}`);
    }
  }
  const missingRoles = CRITIC_ROLES.filter((r) => !seen.has(r));
  if (missingRoles.length) reasons.push(`missing critic roles: ${missingRoles.join(", ")}`);
  const aggregateScore = roleTotals.length
    ? Number((roleTotals.reduce((a, b) => a + b, 0) / roleTotals.length).toFixed(2)) : null;
  const sentinelVeto = input.sentinel?.verdict === "veto";
  if (!input.sentinel) reasons.push("SENTINEL verdict missing; council cannot certify");
  if (sentinelVeto) reasons.push(`SENTINEL veto: ${input.sentinel!.reason}`);
  if (!input.calibrated) reasons.push("uncalibrated scoring: not certification until benchmark calibration (§25)");
  const base = aggregateScore === null
    ? { classification: "rejected" as QualityClassification, reasons: ["no complete critic evaluation"] }
    : classifyQuality(aggregateScore, [...critical]);
  const classification: QualityClassification =
    sentinelVeto || !input.sentinel || missingRoles.length > 0 ? "rejected" : base.classification;
  const criterionAverages: CouncilVerdict["criterionAverages"] = {};
  for (const [id, agg] of criterionSums) criterionAverages[id] = Number((agg.sum / agg.count).toFixed(2));
  return {
    artifactId: input.artifactId, rubricVersion: EXCELLENCE_RUBRIC_VERSION,
    rolesReporting: [...seen], missingRoles, aggregateScore, criterionAverages,
    criticalDefects: [...critical], sentinelVeto, classification,
    calibrated: input.calibrated, reasons: [...reasons, ...base.reasons],
  };
}

/* ---------------- §16 Autonomous Correction Engine ---------------- */

export interface CorrectionAttempt {
  attempt: number;
  defect: string;
  rootCause: string;
  responsibleStage: string;
  smallestFix: string;
  preservedComponents: string[];
  estimatedCostCents: number;
  instructionFingerprint: string;
}

export interface CorrectionPlan {
  decision: "correct" | "accept" | "escalate" | "stop_budget";
  attempts: CorrectionAttempt[];
  totalEstimatedCostCents: number;
  reasons: string[];
  publishRejectedArtifact: false;
}

/**
 * Deterministic correction loop planner: defect -> root cause -> smallest
 * fix -> reinspect -> accept/retry/escalate. Budget-capped at the USD 5/day
 * prepaid ceiling, retry-limited, identical retries refused. Execution of
 * the fix itself stays in the canonical cinema/creative pipeline.
 */
export function planCorrection(input: {
  defects: Array<{ defect: string; rootCause: string; responsibleStage: string; smallestFix: string; estimatedCostCents: number }>;
  preservedComponents: string[];
  priorAttempts: Array<{ instructionFingerprint: string; costCents: number; outcome: "improved" | "unchanged" | "worse" }>;
  maxAttempts?: number;
  budgetCents: number;
  currentScore: number;
  targetScore?: number;
}): CorrectionPlan {
  const maxAttempts = input.maxAttempts ?? 3;
  const target = input.targetScore ?? 92;
  if (input.budgetCents < 0 || input.budgetCents > 500) {
    throw new ValidationError("correction budget must be within USD 5/day prepaid ceiling (0..500 cents)");
  }
  if (input.currentScore >= target && input.defects.length === 0) {
    return { decision: "accept", attempts: [], totalEstimatedCostCents: 0, reasons: ["target met, no defects"], publishRejectedArtifact: false };
  }
  const spent = input.priorAttempts.reduce((a, p) => a + p.costCents, 0);
  if (input.priorAttempts.length >= maxAttempts) {
    return { decision: "escalate", attempts: [], totalEstimatedCostCents: spent, reasons: [`retry limit ${maxAttempts} reached; escalate to owner`], publishRejectedArtifact: false };
  }
  if (input.priorAttempts.length >= 2 && input.priorAttempts.every((p) => p.outcome !== "improved")) {
    return { decision: "escalate", attempts: [], totalEstimatedCostCents: spent, reasons: ["repeated attempts without improvement; further spend unlikely to justify cost"], publishRejectedArtifact: false };
  }
  const priorFingerprints = new Set(input.priorAttempts.map((p) => p.instructionFingerprint));
  const attempts: CorrectionAttempt[] = [];
  let total = spent;
  for (const d of input.defects) {
    const fingerprint = `${d.responsibleStage}:${d.defect}:${d.smallestFix}`.toLowerCase().replace(/\s+/g, "-");
    if (priorFingerprints.has(fingerprint)) continue; // never repeat identical generation
    if (total + d.estimatedCostCents > input.budgetCents) {
      return { decision: "stop_budget", attempts, totalEstimatedCostCents: total, reasons: ["next correction would exceed authorized budget"], publishRejectedArtifact: false };
    }
    total += d.estimatedCostCents;
    attempts.push({
      attempt: input.priorAttempts.length + attempts.length + 1,
      defect: d.defect, rootCause: d.rootCause, responsibleStage: d.responsibleStage,
      smallestFix: d.smallestFix, preservedComponents: input.preservedComponents,
      estimatedCostCents: d.estimatedCostCents, instructionFingerprint: fingerprint,
    });
  }
  if (attempts.length === 0) {
    return { decision: "escalate", attempts, totalEstimatedCostCents: total, reasons: ["all candidate fixes are identical retries; new approach or owner decision required"], publishRejectedArtifact: false };
  }
  return { decision: "correct", attempts, totalEstimatedCostCents: total, reasons: ["smallest effective corrections planned; reinspect and compare before/after each attempt"], publishRejectedArtifact: false };
}
