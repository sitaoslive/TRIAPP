/**
 * Improvement engine: learning improves prompts, workflows, agent selection,
 * model routing, creative strategies and commercial decisions. Production
 * behavior changes are evaluated against previous performance before
 * promotion; regressions on guardrails block or roll back.
 */
export type ImprovementTarget =
  | 'prompt' | 'workflow' | 'agent_selection' | 'model_routing'
  | 'creative_strategy' | 'commercial_decision';

export interface PerformanceSnapshot {
  target: ImprovementTarget;
  version: string;
  sampleSize: number;
  /** Primary metric, higher is better (e.g. conversion rate, quality score). */
  primaryMetric: number;
  qualityScore: number; // 0-100
  avgCostCents: number;
  avgLatencyMs: number;
  errorRate: number; // 0-1
  synthetic: boolean;
}

export interface PromotionPolicy {
  minSampleSize: number;
  minPrimaryImprovement: number; // relative, e.g. 0.03 = +3%
  maxQualityDrop: number;
  maxCostIncrease: number; // relative
  maxLatencyIncrease: number; // relative
  maxErrorRateIncrease: number; // absolute
}

export const DEFAULT_PROMOTION_POLICY: PromotionPolicy = {
  minSampleSize: 30,
  minPrimaryImprovement: 0.03,
  maxQualityDrop: 2,
  maxCostIncrease: 0.1,
  maxLatencyIncrease: 0.15,
  maxErrorRateIncrease: 0.005,
};

export type PromotionDecision = 'promote' | 'hold' | 'rollback';

export function LearningEvaluatePromotion(
  previous: PerformanceSnapshot,
  candidate: PerformanceSnapshot,
  policy: PromotionPolicy = DEFAULT_PROMOTION_POLICY,
  producer = '',
  verifier = '',
): { decision: PromotionDecision; reasons: string[]; primaryDelta: number } {
  const reasons: string[] = [];
  if (previous.target !== candidate.target) reasons.push('target mismatch: compare like with like');
  if (previous.synthetic || candidate.synthetic) reasons.push('synthetic performance never promotes production behavior');
  if (producer && producer === verifier) reasons.push('producer cannot verify own promotion');
  if (candidate.sampleSize < policy.minSampleSize) {
    return { decision: 'hold', reasons: [...reasons, `candidate sample ${candidate.sampleSize} below ${policy.minSampleSize}`], primaryDelta: 0 };
  }
  const primaryDelta = previous.primaryMetric === 0
    ? (candidate.primaryMetric > 0 ? 1 : 0)
    : (candidate.primaryMetric - previous.primaryMetric) / Math.abs(previous.primaryMetric);
  const guardrailBreaches: string[] = [];
  if (previous.qualityScore - candidate.qualityScore > policy.maxQualityDrop) guardrailBreaches.push('quality regression');
  if (previous.avgCostCents > 0 && (candidate.avgCostCents - previous.avgCostCents) / previous.avgCostCents > policy.maxCostIncrease) guardrailBreaches.push('cost regression');
  if (previous.avgLatencyMs > 0 && (candidate.avgLatencyMs - previous.avgLatencyMs) / previous.avgLatencyMs > policy.maxLatencyIncrease) guardrailBreaches.push('latency regression');
  if (candidate.errorRate - previous.errorRate > policy.maxErrorRateIncrease) guardrailBreaches.push('error-rate regression');
  if (guardrailBreaches.length) {
    return { decision: 'rollback', reasons: [...reasons, ...guardrailBreaches], primaryDelta };
  }
  if (reasons.length) return { decision: 'hold', reasons, primaryDelta };
  if (primaryDelta < policy.minPrimaryImprovement) {
    return { decision: 'hold', reasons: [`primary improvement ${(primaryDelta * 100).toFixed(1)}% below required ${(policy.minPrimaryImprovement * 100).toFixed(1)}%`], primaryDelta };
  }
  return { decision: 'promote', reasons: [], primaryDelta };
}

/** Rank improvement candidates across all six targets by measured delta. */
export function LearningRankImprovements(
  pairs: Array<{ previous: PerformanceSnapshot; candidate: PerformanceSnapshot }>,
): Array<{ target: ImprovementTarget; decision: PromotionDecision; primaryDelta: number }> {
  return pairs
    .map((p) => {
      const r = LearningEvaluatePromotion(p.previous, p.candidate);
      return { target: p.candidate.target, decision: r.decision, primaryDelta: r.primaryDelta };
    })
    .sort((a, b) => b.primaryDelta - a.primaryDelta);
}
