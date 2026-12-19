import { ValidationError } from "../../errors/app-error.js";

export interface DigitalTwinScenarioInput {
  workspaceId: string;
  offerName: string;
  observedPriceCents: number;
  observedFulfillmentCostCents: number;
  observedPaymentFeeBps: number;
  monthlyFixedOverheadCents: number;
  assumedConversionRate: number; // e.g. 0.02 = 2%
  assumedTrafficPerMonth: number;
  targetMonthlyNetProfitCents: number;
}

export interface SensitivityCaseResult {
  caseName: "pessimistic" | "base" | "optimistic";
  assumedConversionRate: number;
  projectedSalesUnits: number;
  projectedGrossRevenueCents: number;
  projectedContributionCents: number;
  projectedNetProfitCents: number;
  breakEvenUnits: number;
  requiredSalesForTarget: number;
  requiredTrafficForTarget: number;
}

export interface DigitalTwinSimulationReport {
  workspaceId: string;
  offerName: string;
  simulationOnly: true;
  verifiedRevenueCents: 0;
  observedUnitEconomics: {
    priceCents: number;
    paymentFeeCents: number;
    fulfillmentCostCents: number;
    unitContributionCents: number;
    contributionMarginPct: number;
  };
  assumptionsWarning: string;
  scenarios: SensitivityCaseResult[];
}

/**
 * Part VII Sections 62 & 63: Business Digital Twin & Deterministic Financial Scenario Simulator.
 * Strictly separates observed unit facts from assumptions and NEVER presents simulated sales
 * as verified revenue (`simulationOnly: true`, `verifiedRevenueCents: 0`).
 */
export function runBusinessDigitalTwinSimulation(
  input: DigitalTwinScenarioInput,
): DigitalTwinSimulationReport {
  if (!input.workspaceId.trim() || !input.offerName.trim()) {
    throw new ValidationError("workspaceId and offerName are required");
  }
  if (input.observedPriceCents <= 0) {
    throw new ValidationError("observedPriceCents must be positive");
  }
  if (input.assumedConversionRate <= 0 || input.assumedConversionRate > 1) {
    throw new ValidationError("assumedConversionRate must be in (0, 1]");
  }

  const paymentFeeCents = Math.round((input.observedPriceCents * input.observedPaymentFeeBps) / 10_000);
  const unitContributionCents =
    input.observedPriceCents - input.observedFulfillmentCostCents - paymentFeeCents;

  if (unitContributionCents <= 0) {
    throw new ValidationError(
      `Non-positive unit contribution (${unitContributionCents}¢); offer is unprofitable before overhead`,
    );
  }

  const contributionMarginPct = Number(
    ((unitContributionCents / input.observedPriceCents) * 100).toFixed(2),
  );

  const buildCase = (
    caseName: "pessimistic" | "base" | "optimistic",
    convMultiplier: number,
  ): SensitivityCaseResult => {
    const conv = Number(Math.min(1, input.assumedConversionRate * convMultiplier).toFixed(4));
    const projectedSalesUnits = Math.floor(input.assumedTrafficPerMonth * conv);
    const projectedGrossRevenueCents = projectedSalesUnits * input.observedPriceCents;
    const projectedContributionCents = projectedSalesUnits * unitContributionCents;
    const projectedNetProfitCents = projectedContributionCents - input.monthlyFixedOverheadCents;
    const breakEvenUnits = Math.ceil(input.monthlyFixedOverheadCents / unitContributionCents);
    const requiredSalesForTarget = Math.ceil(
      (input.targetMonthlyNetProfitCents + input.monthlyFixedOverheadCents) / unitContributionCents,
    );
    const requiredTrafficForTarget = Math.ceil(requiredSalesForTarget / conv);

    return {
      caseName,
      assumedConversionRate: conv,
      projectedSalesUnits,
      projectedGrossRevenueCents,
      projectedContributionCents,
      projectedNetProfitCents,
      breakEvenUnits,
      requiredSalesForTarget,
      requiredTrafficForTarget,
    };
  };

  return {
    workspaceId: input.workspaceId,
    offerName: input.offerName.trim(),
    simulationOnly: true,
    verifiedRevenueCents: 0,
    observedUnitEconomics: {
      priceCents: input.observedPriceCents,
      paymentFeeCents,
      fulfillmentCostCents: input.observedFulfillmentCostCents,
      unitContributionCents,
      contributionMarginPct,
    },
    assumptionsWarning:
      "Simulation results are deterministic forecasts based on explicit assumptions, NOT verified earnings.",
    scenarios: [
      buildCase("pessimistic", 0.5),
      buildCase("base", 1.0),
      buildCase("optimistic", 1.5),
    ],
  };
}
