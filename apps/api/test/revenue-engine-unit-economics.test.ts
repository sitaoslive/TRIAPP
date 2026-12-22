import { describe, expect, it } from "vitest";
import {
  breakEvenUnits,
  contributionPerUnit,
  evaluateStopLoss,
  funnelAlgebra,
  monthlyEconomics,
  paybackMonths,
  requiredUnitsForTargetNet,
  type OfferEconomicsInput,
} from "../src/modules/revenue-engine/unit-economics.js";

/**
 * P1-15 unit economics. All numbers below are synthetic test fixtures,
 * labeled as such via evidenceKind; none are market/demand claims.
 */
const offer: OfferEconomicsInput = {
  offerId: "fixture-offer",
  currency: "USD",
  evidenceKind: "illustrative",
  priceMinor: 2_500, // $25.00
  variableCostMinor: 400,
  variableSupportMinor: 100,
  feeBps: 500, // 5% fees = 125
  refundBps: 400, // 4% expected refunds = 100
  fixedMonthlyMinor: 177_500,
  upfrontMinor: 100_000,
};
// contribution/unit = 2500 - 100 - 125 - 400 - 100 = 1775

describe("unit economics: contribution", () => {
  it("computes contribution, components and margin with labeled evidence", () => {
    const result = contributionPerUnit(offer);
    expect(result.evidenceKind).toBe("illustrative");
    expect(result.expectedRefundMinor).toBe(100);
    expect(result.feesMinor).toBe(125);
    expect(result.contributionPerUnitMinor).toBe(1_775);
    expect(result.contributionMarginBps).toBe(7_100);
  });

  it("reports negative contribution honestly and null margin at zero price", () => {
    const loss = contributionPerUnit({ ...offer, priceMinor: 300 });
    expect(loss.contributionPerUnitMinor).toBeLessThan(0);
    expect(contributionPerUnit({ ...offer, priceMinor: 0 }).contributionMarginBps).toBeNull();
  });

  it("rejects unlabeled/invalid inputs instead of assuming defaults", () => {
    expect(() =>
      contributionPerUnit({ ...offer, evidenceKind: "actuals" as never }),
    ).toThrow(/evidenceKind/);
    expect(() => contributionPerUnit({ ...offer, feeBps: 10_001 })).toThrow(/feeBps/);
    expect(() => contributionPerUnit({ ...offer, priceMinor: -1 })).toThrow(/priceMinor/);
    expect(() => contributionPerUnit({ ...offer, priceMinor: 10.5 })).toThrow(/priceMinor/);
    expect(() => contributionPerUnit({ ...offer, offerId: " " })).toThrow(/offerId/);
  });
});

describe("unit economics: break-even, target and monthly", () => {
  it("break-even covers fixed cost exactly at the ceiling unit", () => {
    expect(breakEvenUnits(offer)).toBe(100); // 177500 / 1775
    expect(monthlyEconomics(offer, 100).netOperatingMinor).toBe(0);
    expect(monthlyEconomics(offer, 99).netOperatingMinor).toBeLessThan(0);
  });

  it("never breaks even when contribution is zero or negative", () => {
    expect(breakEvenUnits({ ...offer, variableCostMinor: 2_175 })).toBeNull();
    expect(breakEvenUnits({ ...offer, variableCostMinor: 9_999 })).toBeNull();
    expect(requiredUnitsForTargetNet({ ...offer, variableCostMinor: 9_999 }, 1)).toBeNull();
  });

  it("monthly economics sums rounded per-unit components at explicit volume", () => {
    const month = monthlyEconomics({ ...offer, evidenceKind: "forecast" }, 10);
    expect(month.evidenceKind).toBe("forecast");
    expect(month.grossRevenueMinor).toBe(25_000);
    expect(month.contributionMinor).toBe(17_750);
    expect(month.netOperatingMinor).toBe(17_750 - 177_500);
    expect(() => monthlyEconomics(offer, -1)).toThrow(/units/);
  });

  it("required units for a target net result", () => {
    // (177500 fixed + 177500 target) / 1775 = 200
    expect(requiredUnitsForTargetNet(offer, 177_500)).toBe(200);
    expect(requiredUnitsForTargetNet({ ...offer, fixedMonthlyMinor: 0 }, 0)).toBe(0);
  });
});

describe("unit economics: payback", () => {
  it("ceilings whole months, null when never, zero when nothing to recover", () => {
    expect(paybackMonths(100_000, 30_000)).toBe(4);
    expect(paybackMonths(100_000, 100_000)).toBe(1);
    expect(paybackMonths(100_000, 0)).toBeNull();
    expect(paybackMonths(100_000, -5)).toBeNull();
    expect(paybackMonths(0, 0)).toBe(0);
  });
});

describe("unit economics: funnel algebra", () => {
  it("visits x conversion x order value x refund retention", () => {
    const funnel = funnelAlgebra({
      evidenceKind: "forecast",
      qualifiedVisits: 10_000,
      conversionBps: 200, // 2% -> 200 expected orders
      averageOrderValueMinor: 2_500,
      refundBps: 400,
    });
    expect(funnel.expectedOrders).toBe(200);
    expect(funnel.grossRevenueMinor).toBe(500_000);
    expect(funnel.netRevenueAfterRefundsMinor).toBe(480_000);
    expect(funnel.evidenceKind).toBe("forecast");
  });

  it("zero visits/conversion yields zero, not invented demand", () => {
    const funnel = funnelAlgebra({
      evidenceKind: "actual",
      qualifiedVisits: 0,
      conversionBps: 200,
      averageOrderValueMinor: 2_500,
      refundBps: 0,
    });
    expect(funnel.expectedOrders).toBe(0);
    expect(funnel.netRevenueAfterRefundsMinor).toBe(0);
  });
});

describe("unit economics: stop-loss", () => {
  const criteria = {
    maxCumulativeLossMinor: 50_000,
    minContributionPerUnitMinor: 0,
    maxRefundBps: 1_000,
    minUnitsByReview: 50,
  };
  const healthy = {
    evidenceKind: "actual" as const,
    cumulativeNetMinor: -10_000,
    contributionPerUnitMinor: 1_775,
    refundBps: 400,
    unitsToDate: 80,
    reviewPointReached: true,
  };

  it("continues when measured actuals are inside every criterion", () => {
    expect(evaluateStopLoss(criteria, healthy)).toEqual({ verdict: "continue", reasons: [] });
  });

  it("stops on loss cap, contribution floor or refund ceiling breach", () => {
    expect(
      evaluateStopLoss(criteria, { ...healthy, cumulativeNetMinor: -50_000 }).verdict,
    ).toBe("stop");
    expect(
      evaluateStopLoss(criteria, { ...healthy, contributionPerUnitMinor: -1 }).verdict,
    ).toBe("stop");
    expect(evaluateStopLoss(criteria, { ...healthy, refundBps: 1_001 }).verdict).toBe("stop");
  });

  it("reviews (not auto-stops) when the unit floor is missed at the review point", () => {
    const result = evaluateStopLoss(criteria, { ...healthy, unitsToDate: 10 });
    expect(result.verdict).toBe("review");
    expect(result.reasons).toHaveLength(1);
    // Before the review point the same shortfall does not fire.
    expect(
      evaluateStopLoss(criteria, { ...healthy, unitsToDate: 10, reviewPointReached: false })
        .verdict,
    ).toBe("continue");
  });

  it("refuses to judge stop-loss from a forecast", () => {
    expect(() =>
      evaluateStopLoss(criteria, { ...healthy, evidenceKind: "forecast" }),
    ).toThrow(/actual/);
  });
});
