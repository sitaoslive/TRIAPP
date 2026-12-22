import { ValidationError } from "../../errors/app-error.js";
import {
  assertCurrency,
  assertMinorInteger,
  assertNonEmpty,
  type CurrencyCode,
} from "./types.js";

/**
 * P1-15 unit economics (blueprint §15): contribution, break-even, payback,
 * funnel algebra and stop-loss criteria for ONE offer.
 *
 * Honesty invariants:
 * - Every input is explicit and caller-supplied. This module contains no
 *   demand, price, conversion or cost assumptions of its own and never
 *   fabricates market volumes.
 * - Every result echoes an `evidenceKind` label: `actual` (measured,
 *   settled), `forecast` (caller projection) or `illustrative`
 *   (planning algebra only, e.g. the §15 USD 500k/month illustration).
 *   A forecast/illustrative result must never be recorded as revenue.
 * - Money is integer minor units. Rates are integer basis points
 *   (10_000 bps = 100%). Rounding is round-half-up per component and is
 *   documented per function; totals are sums of rounded components.
 * - This is a calculator, not a ledger: settled-money truth stays in the
 *   commerce ledger / payment processor, spend ceilings stay in the
 *   financial governor. Nothing here authorizes spend, ads or launch.
 */

export type EconomicsEvidenceKind = "actual" | "forecast" | "illustrative";

const EVIDENCE_KINDS: readonly EconomicsEvidenceKind[] = [
  "actual",
  "forecast",
  "illustrative",
];

export interface OfferEconomicsInput {
  /** Stable offer/SKU identifier supplied by the caller (P1-12 canonical ID). */
  offerId: string;
  currency: CurrencyCode;
  /** Required label; there is no default, so projections cannot pass as actuals. */
  evidenceKind: EconomicsEvidenceKind;
  /** Gross price charged per unit/order, minor units, >= 0. */
  priceMinor: number;
  /** Variable COGS per unit (production, delivery, provider usage), >= 0. */
  variableCostMinor: number;
  /** Variable support/fulfillment cost per unit, >= 0. */
  variableSupportMinor: number;
  /** Payment + marketplace fees as bps of gross price, 0..10_000. */
  feeBps: number;
  /**
   * Expected refund/chargeback rate as bps of gross price, 0..10_000.
   * For `actual` inputs this must come from measured refunds; the module
   * does not estimate it.
   */
  refundBps: number;
  /** Fixed monthly overhead attributable to this offer, >= 0. */
  fixedMonthlyMinor: number;
  /** One-time upfront investment to recover (build, setup), >= 0. */
  upfrontMinor: number;
}

export interface ContributionBreakdown {
  offerId: string;
  currency: CurrencyCode;
  evidenceKind: EconomicsEvidenceKind;
  priceMinor: number;
  /** round(price * refundBps / 10_000) — expected refunded gross per unit. */
  expectedRefundMinor: number;
  /** round(price * feeBps / 10_000) — fees on gross; fee-on-refund recovery is NOT assumed. */
  feesMinor: number;
  variableCostMinor: number;
  variableSupportMinor: number;
  /** price - expectedRefund - fees - variableCost - variableSupport. May be negative. */
  contributionPerUnitMinor: number;
  /** contributionPerUnit / price in bps; null when price is 0. */
  contributionMarginBps: number | null;
}

export interface MonthlyEconomics {
  offerId: string;
  currency: CurrencyCode;
  evidenceKind: EconomicsEvidenceKind;
  /** Caller-supplied units for the month; never derived from assumed demand here. */
  units: number;
  grossRevenueMinor: number;
  expectedRefundsMinor: number;
  feesMinor: number;
  variableCostsMinor: number;
  /** units * contributionPerUnitMinor. */
  contributionMinor: number;
  fixedMonthlyMinor: number;
  /** contribution - fixedMonthly. Before taxes/other verified expenses (§15). */
  netOperatingMinor: number;
}

function assertEvidenceKind(value: EconomicsEvidenceKind): EconomicsEvidenceKind {
  if (!EVIDENCE_KINDS.includes(value)) {
    throw new ValidationError(
      `evidenceKind must be one of ${EVIDENCE_KINDS.join("/")}, got: ${String(value)}`,
    );
  }
  return value;
}

function assertNonNegativeMinor(value: number, field: string): number {
  assertMinorInteger(value, field);
  if (value < 0) {
    throw new ValidationError(`${field} must be >= 0, got: ${value}`);
  }
  return value;
}

function assertBps(value: number, field: string): number {
  assertMinorInteger(value, field);
  if (value < 0 || value > 10_000) {
    throw new ValidationError(`${field} must be within 0..10000 bps, got: ${value}`);
  }
  return value;
}

function assertUnits(value: number, field = "units"): number {
  assertMinorInteger(value, field);
  if (value < 0) {
    throw new ValidationError(`${field} must be >= 0, got: ${value}`);
  }
  return value;
}

/** round-half-up of amountMinor * bps / 10_000 for non-negative inputs. */
function bpsOf(amountMinor: number, bps: number): number {
  return Math.floor((amountMinor * bps + 5_000) / 10_000);
}

function validateOffer(input: OfferEconomicsInput): OfferEconomicsInput {
  return {
    offerId: assertNonEmpty(input.offerId, "offerId"),
    currency: assertCurrency(input.currency),
    evidenceKind: assertEvidenceKind(input.evidenceKind),
    priceMinor: assertNonNegativeMinor(input.priceMinor, "priceMinor"),
    variableCostMinor: assertNonNegativeMinor(input.variableCostMinor, "variableCostMinor"),
    variableSupportMinor: assertNonNegativeMinor(
      input.variableSupportMinor,
      "variableSupportMinor",
    ),
    feeBps: assertBps(input.feeBps, "feeBps"),
    refundBps: assertBps(input.refundBps, "refundBps"),
    fixedMonthlyMinor: assertNonNegativeMinor(input.fixedMonthlyMinor, "fixedMonthlyMinor"),
    upfrontMinor: assertNonNegativeMinor(input.upfrontMinor, "upfrontMinor"),
  };
}

/** Per-unit contribution (§15: net sales - variable COGS - provider/fee/support costs). */
export function contributionPerUnit(input: OfferEconomicsInput): ContributionBreakdown {
  const offer = validateOffer(input);
  const expectedRefundMinor = bpsOf(offer.priceMinor, offer.refundBps);
  const feesMinor = bpsOf(offer.priceMinor, offer.feeBps);
  const contributionPerUnitMinor =
    offer.priceMinor -
    expectedRefundMinor -
    feesMinor -
    offer.variableCostMinor -
    offer.variableSupportMinor;
  return {
    offerId: offer.offerId,
    currency: offer.currency,
    evidenceKind: offer.evidenceKind,
    priceMinor: offer.priceMinor,
    expectedRefundMinor,
    feesMinor,
    variableCostMinor: offer.variableCostMinor,
    variableSupportMinor: offer.variableSupportMinor,
    contributionPerUnitMinor,
    contributionMarginBps:
      offer.priceMinor === 0
        ? null
        : Math.round((contributionPerUnitMinor * 10_000) / offer.priceMinor),
  };
}

/**
 * Break-even units/month to cover fixedMonthlyMinor.
 * Returns null when contribution per unit <= 0: the offer never breaks
 * even at any volume (scaling a negative contribution loses more).
 * Returns 0 when there is no fixed cost to cover and contribution > 0.
 */
export function breakEvenUnits(input: OfferEconomicsInput): number | null {
  const offer = validateOffer(input);
  const { contributionPerUnitMinor } = contributionPerUnit(offer);
  if (contributionPerUnitMinor <= 0) return null;
  return Math.ceil(offer.fixedMonthlyMinor / contributionPerUnitMinor);
}

/** Units/month needed for a target net operating result; null if contribution <= 0. */
export function requiredUnitsForTargetNet(
  input: OfferEconomicsInput,
  targetNetMonthlyMinor: number,
): number | null {
  const offer = validateOffer(input);
  assertMinorInteger(targetNetMonthlyMinor, "targetNetMonthlyMinor");
  const { contributionPerUnitMinor } = contributionPerUnit(offer);
  if (contributionPerUnitMinor <= 0) return null;
  const needed = offer.fixedMonthlyMinor + targetNetMonthlyMinor;
  return needed <= 0 ? 0 : Math.ceil(needed / contributionPerUnitMinor);
}

/** Monthly economics at an explicit, caller-supplied unit volume. */
export function monthlyEconomics(
  input: OfferEconomicsInput,
  units: number,
): MonthlyEconomics {
  const offer = validateOffer(input);
  const checkedUnits = assertUnits(units);
  const perUnit = contributionPerUnit(offer);
  const contributionMinor = checkedUnits * perUnit.contributionPerUnitMinor;
  return {
    offerId: offer.offerId,
    currency: offer.currency,
    evidenceKind: offer.evidenceKind,
    units: checkedUnits,
    grossRevenueMinor: checkedUnits * offer.priceMinor,
    expectedRefundsMinor: checkedUnits * perUnit.expectedRefundMinor,
    feesMinor: checkedUnits * perUnit.feesMinor,
    variableCostsMinor:
      checkedUnits * (offer.variableCostMinor + offer.variableSupportMinor),
    contributionMinor,
    fixedMonthlyMinor: offer.fixedMonthlyMinor,
    netOperatingMinor: contributionMinor - offer.fixedMonthlyMinor,
  };
}

/**
 * Payback period in whole months for upfrontMinor at a given monthly net.
 * Returns null when monthly net <= 0 (never pays back), 0 when there is
 * no upfront investment to recover.
 */
export function paybackMonths(
  upfrontMinor: number,
  monthlyNetMinor: number,
): number | null {
  assertNonNegativeMinor(upfrontMinor, "upfrontMinor");
  assertMinorInteger(monthlyNetMinor, "monthlyNetMinor");
  if (upfrontMinor === 0) return 0;
  if (monthlyNetMinor <= 0) return null;
  return Math.ceil(upfrontMinor / monthlyNetMinor);
}

export interface FunnelInput {
  evidenceKind: EconomicsEvidenceKind;
  /** Qualified visits/sessions in the period, explicit caller input. */
  qualifiedVisits: number;
  /** Visit -> order conversion, bps 0..10_000. Caller-measured or labeled forecast. */
  conversionBps: number;
  /** Average gross order value, minor units >= 0. */
  averageOrderValueMinor: number;
  /** Refund rate bps of gross, 0..10_000 (refund retention = 1 - refundBps). */
  refundBps: number;
}

export interface FunnelResult {
  evidenceKind: EconomicsEvidenceKind;
  qualifiedVisits: number;
  /**
   * Expected orders = visits * conversionBps / 10_000. Fractional by
   * design (an expectation, not a count of real orders); callers needing
   * whole orders must floor explicitly and label the result.
   */
  expectedOrders: number;
  grossRevenueMinor: number;
  /** gross * (1 - refundBps), rounded half-up. */
  netRevenueAfterRefundsMinor: number;
}

/** Funnel algebra (§15): qualified visits x conversion x order value x refund retention. */
export function funnelAlgebra(input: FunnelInput): FunnelResult {
  const evidenceKind = assertEvidenceKind(input.evidenceKind);
  const qualifiedVisits = assertUnits(input.qualifiedVisits, "qualifiedVisits");
  const conversionBps = assertBps(input.conversionBps, "conversionBps");
  const averageOrderValueMinor = assertNonNegativeMinor(
    input.averageOrderValueMinor,
    "averageOrderValueMinor",
  );
  const refundBps = assertBps(input.refundBps, "refundBps");
  const expectedOrders = (qualifiedVisits * conversionBps) / 10_000;
  const grossRevenueMinor = Math.round(expectedOrders * averageOrderValueMinor);
  return {
    evidenceKind,
    qualifiedVisits,
    expectedOrders,
    grossRevenueMinor,
    netRevenueAfterRefundsMinor: grossRevenueMinor - bpsOf(grossRevenueMinor, refundBps),
  };
}

export interface StopLossCriteria {
  /** Stop if cumulative measured net loss reaches this amount (minor units, > 0). */
  maxCumulativeLossMinor: number;
  /** Stop if measured contribution per unit falls below this floor (may be <= 0). */
  minContributionPerUnitMinor: number;
  /** Stop if measured refund rate exceeds this ceiling, bps 0..10_000. */
  maxRefundBps: number;
  /** Review/stop if measured units by the review point are below this floor. */
  minUnitsByReview: number;
}

export interface StopLossActuals {
  /** Must be `actual`: stop-loss is judged on measured results, not forecasts. */
  evidenceKind: EconomicsEvidenceKind;
  /** Cumulative net result to date, minor units; negative means loss. */
  cumulativeNetMinor: number;
  contributionPerUnitMinor: number;
  refundBps: number;
  unitsToDate: number;
  /** True only when the pre-agreed review point has been reached. */
  reviewPointReached: boolean;
}

export type StopLossVerdict = "continue" | "stop" | "review";

export interface StopLossEvaluation {
  verdict: StopLossVerdict;
  /** Every criterion that fired, in evaluation order; empty when continuing. */
  reasons: string[];
}

/**
 * Stop-loss gate (P1-15): scale/discontinue from real evidence only.
 * Hard breaches (loss cap, contribution floor, refund ceiling) => `stop`.
 * Missing the unit floor at the review point => `review` (owner decides;
 * the module never auto-scales or auto-kills a business on its own).
 * Throws when actuals are not labeled `actual` — a forecast cannot
 * trigger or clear a stop-loss.
 */
export function evaluateStopLoss(
  criteria: StopLossCriteria,
  actuals: StopLossActuals,
): StopLossEvaluation {
  assertNonNegativeMinor(criteria.maxCumulativeLossMinor, "maxCumulativeLossMinor");
  if (criteria.maxCumulativeLossMinor === 0) {
    throw new ValidationError("maxCumulativeLossMinor must be > 0");
  }
  assertMinorInteger(criteria.minContributionPerUnitMinor, "minContributionPerUnitMinor");
  assertBps(criteria.maxRefundBps, "maxRefundBps");
  assertUnits(criteria.minUnitsByReview, "minUnitsByReview");

  if (actuals.evidenceKind !== "actual") {
    throw new ValidationError(
      `stop-loss requires evidenceKind=actual, got: ${String(actuals.evidenceKind)}`,
    );
  }
  assertMinorInteger(actuals.cumulativeNetMinor, "cumulativeNetMinor");
  assertMinorInteger(actuals.contributionPerUnitMinor, "contributionPerUnitMinor");
  assertBps(actuals.refundBps, "refundBps");
  assertUnits(actuals.unitsToDate, "unitsToDate");

  const reasons: string[] = [];
  let hardStop = false;
  if (actuals.cumulativeNetMinor <= -criteria.maxCumulativeLossMinor) {
    hardStop = true;
    reasons.push(
      `cumulative net ${actuals.cumulativeNetMinor} reached loss cap -${criteria.maxCumulativeLossMinor}`,
    );
  }
  if (actuals.contributionPerUnitMinor < criteria.minContributionPerUnitMinor) {
    hardStop = true;
    reasons.push(
      `contribution per unit ${actuals.contributionPerUnitMinor} below floor ${criteria.minContributionPerUnitMinor}`,
    );
  }
  if (actuals.refundBps > criteria.maxRefundBps) {
    hardStop = true;
    reasons.push(
      `refund rate ${actuals.refundBps}bps above ceiling ${criteria.maxRefundBps}bps`,
    );
  }
  if (actuals.reviewPointReached && actuals.unitsToDate < criteria.minUnitsByReview) {
    reasons.push(
      `units ${actuals.unitsToDate} below review floor ${criteria.minUnitsByReview} at review point`,
    );
  }

  if (hardStop) return { verdict: "stop", reasons };
  if (reasons.length > 0) return { verdict: "review", reasons };
  return { verdict: "continue", reasons };
}
