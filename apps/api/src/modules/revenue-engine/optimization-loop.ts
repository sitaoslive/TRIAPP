import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { BusinessTypeId } from "./business-registry.js";
import { assertNonEmpty } from "./types.js";

/**
 * Portfolio optimization loop (Layer 12): recommendations only.
 *
 * Hard invariants:
 *  - NO auto-spend, NO auto-price-change, NO auto kill/scale execution.
 *    Every recommendation is approval-gated and `executed` is always false;
 *    executeOptimizationRecommendation() refuses unconditionally in sandbox.
 *  - Evidence thresholds: below the minimum sample, or when the Wilson
 *    bound does not clear the kill/scale threshold, the answer is
 *    hold / insufficient_evidence — never a kill on thin data.
 *  - Sandbox fixtures and forecasts are labeled and never counted as real:
 *    verifiedRevenueMinor sums live_verified sources only (forecast !=
 *    actual, per portfolio-finance), so it stays 0 on fixture data.
 *  - Only live_verified metrics can support a kill/scale recommendation;
 *    sandbox/forecast inputs are scored but held for live evidence.
 */

export type MetricsSource = "sandbox_fixture" | "forecast" | "live_verified";

export interface ProductMetrics {
  productId: string;
  businessTypeId?: BusinessTypeId;
  source: MetricsSource;
  /** Denominator for conversion (sessions/views). */
  sampleSize: number;
  conversions: number;
  revenueMinor: number;
  costMinor: number;
  priceMinor?: number;
  previousSampleSize?: number;
  previousRevenueMinor?: number;
  bundleCandidateIds?: readonly string[];
}

export interface OptimizationThresholds {
  minSample: number;
  /** Kill only if the Wilson upper bound of conversion is below this. */
  killConversionCeiling: number;
  /** Scale only if the Wilson lower bound of conversion exceeds this. */
  scaleConversionFloor: number;
  /** Revenue-per-sample drop (0..1) that flags a declining product. */
  declineDropRatio: number;
}

export const DEFAULT_OPTIMIZATION_THRESHOLDS: OptimizationThresholds = {
  minSample: 100,
  killConversionCeiling: 0.01,
  scaleConversionFloor: 0.05,
  declineDropRatio: 0.3,
};

export type RecommendationAction = "kill" | "scale" | "hold";
export type EvidenceStatus =
  | "sufficient"
  | "insufficient_evidence"
  | "sandbox_fixture_not_live"
  | "forecast_not_actual";

export interface ProductRecommendation {
  productId: string;
  source: MetricsSource;
  action: RecommendationAction;
  evidenceStatus: EvidenceStatus;
  declining: boolean;
  conversionRate: number;
  conversionLowerBound: number;
  conversionUpperBound: number;
  sampleSize: number;
  netMinor: number;
  reasons: string[];
  pricingRecommendation: {
    kind: "price_test_up" | "price_test_down";
    currentPriceMinor: number;
    proposedPriceMinor: number;
    autoPriceChange: false;
  } | null;
  bundleRecommendation: { bundleWithProductIds: string[]; autoAction: false } | null;
  approvalRequired: true;
  autoAction: false;
  executed: false;
  spendMinor: 0;
}

export interface PortfolioReview {
  recommendations: ProductRecommendation[];
  /** live_verified revenue only; sandbox/forecast never inflate this. */
  verifiedRevenueMinor: number;
  sandboxRevenueMinor: number;
  forecastRevenueMinor: number;
  mode: "sandbox";
  productionGo: false;
}

/** Wilson score interval for a binomial proportion (significance-ish bound). */
export function wilsonInterval(
  conversions: number,
  sampleSize: number,
  z = 1.96,
): { rate: number; lower: number; upper: number } {
  if (!Number.isInteger(sampleSize) || sampleSize < 0 || !Number.isInteger(conversions) || conversions < 0) {
    throw new ValidationError("conversions/sampleSize must be non-negative integers");
  }
  if (conversions > sampleSize) {
    throw new ValidationError("conversions cannot exceed sampleSize");
  }
  if (sampleSize === 0) return { rate: 0, lower: 0, upper: 1 };
  const rate = conversions / sampleSize;
  const denom = 1 + (z * z) / sampleSize;
  const centre = (rate + (z * z) / (2 * sampleSize)) / denom;
  const margin =
    (z * Math.sqrt((rate * (1 - rate)) / sampleSize + (z * z) / (4 * sampleSize * sampleSize))) / denom;
  return { rate, lower: Math.max(0, centre - margin), upper: Math.min(1, centre + margin) };
}

function validateMetrics(m: ProductMetrics): void {
  assertNonEmpty(m.productId, "productId");
  if (!Number.isInteger(m.revenueMinor) || !Number.isInteger(m.costMinor) || m.costMinor < 0) {
    throw new ValidationError("revenueMinor/costMinor must be integers with costMinor >= 0");
  }
  if (m.priceMinor !== undefined && (!Number.isInteger(m.priceMinor) || m.priceMinor <= 0)) {
    throw new ValidationError("priceMinor must be a positive integer when present");
  }
  wilsonInterval(m.conversions, m.sampleSize); // validates sample/conversions
}

export function reviewProduct(
  metrics: ProductMetrics,
  thresholds: OptimizationThresholds = DEFAULT_OPTIMIZATION_THRESHOLDS,
): ProductRecommendation {
  validateMetrics(metrics);
  const { rate, lower, upper } = wilsonInterval(metrics.conversions, metrics.sampleSize);
  const netMinor = metrics.revenueMinor - metrics.costMinor;
  const reasons: string[] = [];

  const declining = (() => {
    if (
      metrics.previousSampleSize === undefined ||
      metrics.previousRevenueMinor === undefined ||
      metrics.previousSampleSize < thresholds.minSample ||
      metrics.sampleSize < thresholds.minSample ||
      metrics.previousRevenueMinor <= 0
    ) {
      return false;
    }
    const before = metrics.previousRevenueMinor / metrics.previousSampleSize;
    const now = metrics.revenueMinor / metrics.sampleSize;
    return now <= before * (1 - thresholds.declineDropRatio);
  })();
  if (declining) reasons.push("declining: revenue per sample dropped beyond threshold");

  let action: RecommendationAction = "hold";
  let evidenceStatus: EvidenceStatus;
  if (metrics.source !== "live_verified") {
    evidenceStatus = metrics.source === "sandbox_fixture" ? "sandbox_fixture_not_live" : "forecast_not_actual";
    reasons.push(
      metrics.source === "sandbox_fixture"
        ? "sandbox fixture metrics are labeled, not live evidence; hold for live verification"
        : "forecast is not actual; hold for live verification",
    );
  } else if (metrics.sampleSize < thresholds.minSample) {
    evidenceStatus = "insufficient_evidence";
    reasons.push(
      `sample ${metrics.sampleSize} below minimum ${thresholds.minSample}; insufficient evidence`,
    );
  } else if (upper < thresholds.killConversionCeiling && netMinor <= 0) {
    evidenceStatus = "sufficient";
    action = "kill";
    reasons.push(
      `conversion upper bound ${upper.toFixed(4)} below kill ceiling ` +
        `${thresholds.killConversionCeiling} over ${metrics.sampleSize} samples and net <= 0`,
    );
  } else if (lower > thresholds.scaleConversionFloor && netMinor > 0 && !declining) {
    evidenceStatus = "sufficient";
    action = "scale";
    reasons.push(
      `conversion lower bound ${lower.toFixed(4)} above scale floor ` +
        `${thresholds.scaleConversionFloor} over ${metrics.sampleSize} samples and net > 0`,
    );
  } else {
    evidenceStatus = "sufficient";
    reasons.push("evidence clears minimum sample but neither kill nor scale bound; hold");
  }

  // Pricing/bundle ideas are recommendations only; nothing is applied.
  let pricingRecommendation: ProductRecommendation["pricingRecommendation"] = null;
  if (metrics.priceMinor !== undefined && metrics.sampleSize >= thresholds.minSample) {
    if (lower > thresholds.scaleConversionFloor) {
      pricingRecommendation = {
        kind: "price_test_up",
        currentPriceMinor: metrics.priceMinor,
        proposedPriceMinor: Math.round(metrics.priceMinor * 1.1),
        autoPriceChange: false,
      };
    } else if (upper < thresholds.killConversionCeiling && action !== "kill") {
      pricingRecommendation = {
        kind: "price_test_down",
        currentPriceMinor: metrics.priceMinor,
        proposedPriceMinor: Math.max(1, Math.round(metrics.priceMinor * 0.9)),
        autoPriceChange: false,
      };
    }
  }
  const bundleRecommendation =
    metrics.bundleCandidateIds && metrics.bundleCandidateIds.length > 0 && action !== "kill"
      ? { bundleWithProductIds: [...metrics.bundleCandidateIds], autoAction: false as const }
      : null;
  if (bundleRecommendation) reasons.push("bundle candidate(s) present; bundle test recommended, not applied");

  return {
    productId: metrics.productId,
    source: metrics.source,
    action,
    evidenceStatus,
    declining,
    conversionRate: rate,
    conversionLowerBound: lower,
    conversionUpperBound: upper,
    sampleSize: metrics.sampleSize,
    netMinor,
    reasons,
    pricingRecommendation,
    bundleRecommendation,
    approvalRequired: true,
    autoAction: false,
    executed: false,
    spendMinor: 0,
  };
}

export function reviewPortfolio(
  products: readonly ProductMetrics[],
  thresholds: OptimizationThresholds = DEFAULT_OPTIMIZATION_THRESHOLDS,
): PortfolioReview {
  const recommendations = products.map((p) => reviewProduct(p, thresholds));
  const sumBy = (source: MetricsSource): number =>
    products.filter((p) => p.source === source).reduce((s, p) => s + p.revenueMinor, 0);
  return {
    recommendations,
    verifiedRevenueMinor: sumBy("live_verified"),
    sandboxRevenueMinor: sumBy("sandbox_fixture"),
    forecastRevenueMinor: sumBy("forecast"),
    mode: "sandbox",
    productionGo: false,
  };
}

export interface ExperimentScore {
  variantA: { sampleSize: number; conversions: number; rate: number };
  variantB: { sampleSize: number; conversions: number; rate: number };
  liftRatio: number | null;
  zScore: number;
  significant: boolean;
  verdict: "b_wins" | "a_wins" | "insufficient_evidence";
  autoAction: false;
}

/**
 * Two-proportion experiment scoring with a minimum-sample gate and a
 * pooled-standard-error z bound (|z| >= 1.96). Below either, the verdict
 * is insufficient_evidence — no winner is declared on thin data.
 */
export function scoreExperiment(input: {
  a: { sampleSize: number; conversions: number };
  b: { sampleSize: number; conversions: number };
  minSamplePerVariant?: number;
}): ExperimentScore {
  const minSample = input.minSamplePerVariant ?? DEFAULT_OPTIMIZATION_THRESHOLDS.minSample;
  const a = wilsonInterval(input.a.conversions, input.a.sampleSize);
  const b = wilsonInterval(input.b.conversions, input.b.sampleSize);
  const pooled =
    (input.a.conversions + input.b.conversions) /
    Math.max(1, input.a.sampleSize + input.b.sampleSize);
  const se = Math.sqrt(
    pooled * (1 - pooled) * (1 / Math.max(1, input.a.sampleSize) + 1 / Math.max(1, input.b.sampleSize)),
  );
  const zScore = se === 0 ? 0 : (b.rate - a.rate) / se;
  const enoughSample = input.a.sampleSize >= minSample && input.b.sampleSize >= minSample;
  const significant = enoughSample && Math.abs(zScore) >= 1.96;
  return {
    variantA: { ...input.a, rate: a.rate },
    variantB: { ...input.b, rate: b.rate },
    liftRatio: a.rate > 0 ? b.rate / a.rate - 1 : null,
    zScore,
    significant,
    verdict: !significant ? "insufficient_evidence" : zScore > 0 ? "b_wins" : "a_wins",
    autoAction: false,
  };
}

/**
 * Owner approval records intent for owner execution elsewhere; it does not
 * execute anything here and authorizes no spend in this module.
 */
export function approveRecommendation(
  recommendation: ProductRecommendation,
  ownerApprovalRef: string,
): { productId: string; action: RecommendationAction; approvedForOwnerExecution: true; executed: false; spendMinor: 0 } {
  assertNonEmpty(ownerApprovalRef, "ownerApprovalRef");
  return {
    productId: recommendation.productId,
    action: recommendation.action,
    approvedForOwnerExecution: true,
    executed: false,
    spendMinor: 0,
  };
}

/** Auto-action is impossible by construction: this always refuses. */
export function executeOptimizationRecommendation(recommendation: ProductRecommendation): never {
  throw new PolicyBlockedError(
    `auto-${recommendation.action} for ${recommendation.productId} is impossible: ` +
      "recommendations are approval-gated and executed only by the owner outside sandbox",
    "APPROVAL_REQUIRED",
  );
}
