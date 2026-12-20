import { ValidationError } from "../../errors/app-error.js";
import {
  assertCurrency,
  assertFiniteNumber,
  assertMinorInteger,
  assertNonEmpty,
  assertNonNegativeMinor,
  type CurrencyCode,
} from "./types.js";

/**
 * Opportunity scoring with evidence + confidence requirements.
 *
 * The engine NEVER invents market data: every criterion score, unit
 * forecast and cost must be supplied by the caller together with evidence
 * references. Missing evidence or low confidence produces an explicit
 * `insufficient_evidence` verdict, and compliance/budget failures are hard
 * rejects that no score can override.
 */

export interface EvidenceRef {
  /** e.g. "kdp_report_csv", "etsy_search_snapshot", "owner_brief", "manual_research_note" */
  source: string;
  /** Reference/id/URL/path identifying the evidence artifact. */
  ref: string;
  observedAt: string; // ISO timestamp
  note?: string;
}

export interface CriterionInput {
  key: string;
  /** 0..100, caller-assessed from evidence. */
  score: number;
  /** 0..1 confidence in the score, based on evidence quality. */
  confidence: number;
  evidence: EvidenceRef[];
}

export interface ScoringWeights {
  /** criterion key -> relative weight (positive). Normalized internally. */
  [criterionKey: string]: number;
}

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  demand: 25,
  competition_gap: 20,
  margin_potential: 20,
  production_feasibility: 15,
  ip_reusability: 10,
  channel_fit: 10,
};

export interface ScenarioInputs {
  /** Units sold per month under each scenario; caller-supplied from evidence. */
  unitsPerMonth: { conservative: number; base: number; optimistic: number };
  priceMinor: number;
  unitCostMinor: number;
  monthlyFixedCostMinor: number;
  currency: string;
  evidence: EvidenceRef[];
}

export interface ScenarioResult {
  name: "conservative" | "base" | "optimistic";
  unitsPerMonth: number;
  monthlyRevenueMinor: number;
  monthlyVariableCostMinor: number;
  monthlyFixedCostMinor: number;
  monthlyProfitMinor: number;
  /** Months to recover one-off setup cost; null when profit <= 0. */
  paybackMonths: number | null;
}

export interface OpportunityInput {
  businessId: string;
  title: string;
  criteria: CriterionInput[];
  weights?: ScoringWeights;
  compliance: {
    /** Must be an explicit pass; anything else hard-rejects. */
    status: "pass" | "fail" | "unknown";
    checks: string[];
    evidence: EvidenceRef[];
  };
  budget: {
    estimatedSetupCostMinor: number;
    /** Remaining authorized budget for the business (minor units). */
    availableBudgetMinor: number;
    currency: string;
  };
  scenarios: ScenarioInputs;
  /** Minimum weighted score (0..100) to recommend pursuit. Default 60. */
  pursueThreshold?: number;
  /** Minimum per-criterion confidence. Default 0.5. */
  minConfidence?: number;
}

export type OpportunityVerdict =
  | "pursue"
  | "watch"
  | "reject"
  | "hard_reject_compliance"
  | "hard_reject_budget"
  | "insufficient_evidence";

export interface CriterionBreakdown {
  key: string;
  weight: number;
  normalizedWeight: number;
  score: number;
  confidence: number;
  /** score * confidence: low-confidence scores are discounted, never inflated. */
  confidenceAdjustedScore: number;
  evidenceCount: number;
}

export interface OpportunityAssessment {
  businessId: string;
  title: string;
  verdict: OpportunityVerdict;
  reasons: string[];
  weightedScore: number | null;
  confidenceAdjustedScore: number | null;
  breakdown: CriterionBreakdown[];
  scenarios: ScenarioResult[];
  currency: CurrencyCode;
  /** True when every number came with evidence; the engine adds no data. */
  evidenceComplete: boolean;
}

function validateEvidence(evidence: EvidenceRef[], field: string): string[] {
  const problems: string[] = [];
  if (!Array.isArray(evidence) || evidence.length === 0) {
    problems.push(`${field}: at least one evidence reference is required`);
    return problems;
  }
  evidence.forEach((item, index) => {
    if (!item.source?.trim() || !item.ref?.trim()) {
      problems.push(`${field}[${index}]: source and ref are required`);
    }
    if (!item.observedAt || Number.isNaN(new Date(item.observedAt).getTime())) {
      problems.push(`${field}[${index}]: observedAt must be a valid ISO timestamp`);
    }
  });
  return problems;
}

export function computeScenarios(input: ScenarioInputs, setupCostMinor: number): ScenarioResult[] {
  const priceMinor = assertNonNegativeMinor(input.priceMinor, "scenarios.priceMinor");
  const unitCostMinor = assertNonNegativeMinor(input.unitCostMinor, "scenarios.unitCostMinor");
  const fixed = assertNonNegativeMinor(input.monthlyFixedCostMinor, "scenarios.monthlyFixedCostMinor");
  assertNonNegativeMinor(setupCostMinor, "estimatedSetupCostMinor");
  const { conservative, base, optimistic } = input.unitsPerMonth;
  for (const [name, units] of Object.entries({ conservative, base, optimistic })) {
    assertFiniteNumber(units, `unitsPerMonth.${name}`);
    if (units < 0 || !Number.isInteger(units)) {
      throw new ValidationError(`unitsPerMonth.${name} must be a non-negative integer, got: ${units}`);
    }
  }
  if (!(conservative <= base && base <= optimistic)) {
    throw new ValidationError(
      "Scenario units must satisfy conservative <= base <= optimistic; refusing to reorder caller forecasts",
    );
  }
  const build = (name: ScenarioResult["name"], units: number): ScenarioResult => {
    const revenue = units * priceMinor;
    const variable = units * unitCostMinor;
    const profit = revenue - variable - fixed;
    return {
      name,
      unitsPerMonth: units,
      monthlyRevenueMinor: revenue,
      monthlyVariableCostMinor: variable,
      monthlyFixedCostMinor: fixed,
      monthlyProfitMinor: profit,
      paybackMonths: profit > 0 ? Math.ceil(setupCostMinor / profit) : null,
    };
  };
  return [build("conservative", conservative), build("base", base), build("optimistic", optimistic)];
}

export function assessOpportunity(input: OpportunityInput): OpportunityAssessment {
  const businessId = assertNonEmpty(input.businessId, "businessId");
  const title = assertNonEmpty(input.title, "title");
  const weights = input.weights ?? DEFAULT_SCORING_WEIGHTS;
  const pursueThreshold = input.pursueThreshold ?? 60;
  const minConfidence = input.minConfidence ?? 0.5;
  if (pursueThreshold < 0 || pursueThreshold > 100) {
    throw new ValidationError("pursueThreshold must be in [0, 100]");
  }
  if (minConfidence < 0 || minConfidence > 1) {
    throw new ValidationError("minConfidence must be in [0, 1]");
  }
  const currency = assertCurrency(input.budget.currency, "budget.currency");
  if (assertCurrency(input.scenarios.currency, "scenarios.currency") !== currency) {
    throw new ValidationError("budget.currency and scenarios.currency must match");
  }
  const setupCost = assertNonNegativeMinor(input.budget.estimatedSetupCostMinor, "estimatedSetupCostMinor");
  const available = assertMinorInteger(input.budget.availableBudgetMinor, "availableBudgetMinor");

  const reasons: string[] = [];
  const scenarios = computeScenarios(input.scenarios, setupCost);

  // --- Evidence completeness (never invent market data) ---
  const evidenceProblems: string[] = [];
  if (!Array.isArray(input.criteria) || input.criteria.length === 0) {
    evidenceProblems.push("criteria: at least one scored criterion is required");
  }
  const seenKeys = new Set<string>();
  for (const criterion of input.criteria ?? []) {
    const key = criterion.key?.trim();
    if (!key) {
      evidenceProblems.push("criteria: every criterion needs a key");
      continue;
    }
    if (seenKeys.has(key)) {
      throw new ValidationError(`Duplicate criterion key: ${key}`);
    }
    seenKeys.add(key);
    assertFiniteNumber(criterion.score, `criteria.${key}.score`);
    assertFiniteNumber(criterion.confidence, `criteria.${key}.confidence`);
    if (criterion.score < 0 || criterion.score > 100) {
      throw new ValidationError(`criteria.${key}.score must be in [0, 100]`);
    }
    if (criterion.confidence < 0 || criterion.confidence > 1) {
      throw new ValidationError(`criteria.${key}.confidence must be in [0, 1]`);
    }
    if (weights[key] === undefined) {
      evidenceProblems.push(`criteria.${key}: no weight configured for this criterion`);
    }
    evidenceProblems.push(...validateEvidence(criterion.evidence, `criteria.${key}.evidence`));
    if (criterion.confidence < minConfidence) {
      evidenceProblems.push(
        `criteria.${key}: confidence ${criterion.confidence} below minimum ${minConfidence}`,
      );
    }
  }
  evidenceProblems.push(...validateEvidence(input.scenarios.evidence, "scenarios.evidence"));
  evidenceProblems.push(...validateEvidence(input.compliance.evidence, "compliance.evidence"));

  // --- Hard rejects first: compliance, then budget. Score cannot override. ---
  if (input.compliance.status !== "pass") {
    reasons.push(
      input.compliance.status === "fail"
        ? "Compliance gate FAILED: hard reject regardless of score"
        : "Compliance status is unknown: hard reject until an explicit pass with evidence exists",
    );
    return {
      businessId,
      title,
      verdict: "hard_reject_compliance",
      reasons,
      weightedScore: null,
      confidenceAdjustedScore: null,
      breakdown: [],
      scenarios,
      currency,
      evidenceComplete: evidenceProblems.length === 0,
    };
  }
  if (setupCost > available) {
    reasons.push(
      `Estimated setup cost ${setupCost} exceeds available authorized budget ${available} minor units: hard reject`,
    );
    return {
      businessId,
      title,
      verdict: "hard_reject_budget",
      reasons,
      weightedScore: null,
      confidenceAdjustedScore: null,
      breakdown: [],
      scenarios,
      currency,
      evidenceComplete: evidenceProblems.length === 0,
    };
  }
  if (evidenceProblems.length > 0) {
    return {
      businessId,
      title,
      verdict: "insufficient_evidence",
      reasons: evidenceProblems,
      weightedScore: null,
      confidenceAdjustedScore: null,
      breakdown: [],
      scenarios,
      currency,
      evidenceComplete: false,
    };
  }

  // --- Weighted, confidence-adjusted score ---
  const totalWeight = input.criteria.reduce((sum, c) => {
    const weight = weights[c.key] ?? 0;
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new ValidationError(`weights.${c.key} must be a positive number`);
    }
    return sum + weight;
  }, 0);
  const breakdown: CriterionBreakdown[] = input.criteria.map((criterion) => {
    const weight = weights[criterion.key] ?? 0;
    return {
      key: criterion.key,
      weight,
      normalizedWeight: weight / totalWeight,
      score: criterion.score,
      confidence: criterion.confidence,
      confidenceAdjustedScore: criterion.score * criterion.confidence,
      evidenceCount: criterion.evidence.length,
    };
  });
  const weightedScore = breakdown.reduce((sum, b) => sum + b.normalizedWeight * b.score, 0);
  const confidenceAdjustedScore = breakdown.reduce(
    (sum, b) => sum + b.normalizedWeight * b.confidenceAdjustedScore,
    0,
  );

  const baseScenario = scenarios[1];
  let verdict: OpportunityVerdict;
  if (confidenceAdjustedScore >= pursueThreshold && baseScenario !== undefined && baseScenario.monthlyProfitMinor > 0) {
    verdict = "pursue";
    reasons.push(
      `Confidence-adjusted score ${confidenceAdjustedScore.toFixed(1)} >= threshold ${pursueThreshold} and base scenario is profitable`,
    );
  } else if (confidenceAdjustedScore >= pursueThreshold * 0.7) {
    verdict = "watch";
    reasons.push(
      baseScenario !== undefined && baseScenario.monthlyProfitMinor <= 0
        ? "Score is promising but the base scenario is not profitable; watch until economics improve"
        : `Confidence-adjusted score ${confidenceAdjustedScore.toFixed(1)} is below pursue threshold ${pursueThreshold}; watch`,
    );
  } else {
    verdict = "reject";
    reasons.push(
      `Confidence-adjusted score ${confidenceAdjustedScore.toFixed(1)} is well below pursue threshold ${pursueThreshold}`,
    );
  }

  return {
    businessId,
    title,
    verdict,
    reasons,
    weightedScore: Math.round(weightedScore * 100) / 100,
    confidenceAdjustedScore: Math.round(confidenceAdjustedScore * 100) / 100,
    breakdown,
    scenarios,
    currency,
    evidenceComplete: true,
  };
}
