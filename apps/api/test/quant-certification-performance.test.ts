import { describe, expect, it } from "vitest";
import {
  HoldoutAccessLog,
  MANDATORY_GATES,
  applyAdverseScenarios,
  assertCertificationPreconditionForLive,
  benjaminiHochberg,
  bonferroni,
  certifyStrategy,
  confidenceIntervals,
  deflatedSharpeApproximation,
  evaluateCostSensitivity,
  inverseNormalCdf,
  liquidityStress,
  monteCarloCertification,
  normalCdf,
  planChronologicalSplit,
  planWalkForwardWindows,
  purgedCrossValidationFolds,
  sampleSizeAdequacy,
  simulateOperationalFailures,
  type CertificationEvidence,
} from "../src/modules/quant/certification.js";
import {
  aggregatePerformance,
  analyzeFullPerformance,
  assertCombinable,
  benchmarkRelative,
  drawdownProfile,
  herfindahlIndex,
  historicalVarCvar,
  type FullPerformanceReport,
} from "../src/modules/quant/performance.js";

const pattern = (n: number, cycle: number[]): number[] =>
  Array.from({ length: n }, (_, i) => cycle[i % cycle.length]!);
const goodReturns = pattern(500, [0.012, -0.004, 0.008, 0.002]);
const benchReturns = pattern(500, [0.004, -0.003, 0.003, 0.001]);

function passingEvidence(): CertificationEvidence {
  const log = new HoldoutAccessLog("split-1");
  log.recordAccess({ actorId: "owner-1", purpose: "final_certification" });
  return {
    strategyId: "trend-ma-cross",
    tag: "backtested",
    headlineReturn: 0.42,
    holdout: { accessLog: log, holdoutReturn: 0.12, holdoutSharpe: 1.1 },
    outOfSample: { inSampleReturns: goodReturns, outOfSampleReturns: goodReturns },
    walkForward: {
      windows: [
        { testReturn: 0.05, testSharpe: 0.9 },
        { testReturn: 0.03, testSharpe: 0.7 },
        { testReturn: -0.01, testSharpe: -0.2 },
        { testReturn: 0.04, testSharpe: 0.8 },
      ],
    },
    purgedCv: {
      folds: [
        { testReturn: 0.04, testSharpe: 0.8 },
        { testReturn: 0.02, testSharpe: 0.5 },
        { testReturn: 0.03, testSharpe: 0.6 },
        { testReturn: -0.005, testSharpe: -0.1 },
      ],
      purgeBars: 5,
      embargoBars: 5,
    },
    parameterStability: { centerMetric: 1.2, neighborhoodMetrics: [1.0, 1.1, 0.9, 1.3, 1.15, 0.95] },
    costSensitivity: {
      points: [
        { multiplier: 1, totalReturn: 0.3 },
        { multiplier: 2, totalReturn: 0.24 },
        { multiplier: 5, totalReturn: 0.1 },
      ],
    },
    monteCarlo: { returns: goodReturns, seed: 42, paths: 300 },
    adverseScenarios: { scenarios: [{ name: "crash", stressedReturn: -0.15, stressedMaxDrawdown: -0.2 }] },
    benchmark: { strategyReturns: goodReturns, benchmarkReturns: benchReturns },
    multipleTesting: {
      pValues: [0.001, 0.01, 0.2],
      deflatedSharpe: { observedSharpePerPeriod: 0.2, trials: 20, observations: 500 },
    },
    liquidity: { orders: [{ symbol: "AAA", quantity: 500, periodVolume: 100_000 }] },
    operationalFailures: {
      results: simulateOperationalFailures({ orderCount: 100, outageWindows: [{ start: 10, end: 20 }], brokerRejectRate: 0.1, seed: 7 }),
    },
    sampleSize: { observations: 500, trades: 80, returns: goodReturns },
  };
}

describe("§9 split planning and holdout discipline", () => {
  it("plans a chronological, contiguous train/validation/holdout split", () => {
    const split = planChronologicalSplit(1000);
    expect(split.train).toEqual({ start: 0, end: 600 });
    expect(split.validation).toEqual({ start: 600, end: 800 });
    expect(split.holdout).toEqual({ start: 800, end: 1000 });
    expect(() => planChronologicalSplit(100, { train: 0.5, validation: 0.2, holdout: 0.2 })).toThrow(/sum to 1/);
  });

  it("blocks and flags holdout tuning; allows exactly one final evaluation", () => {
    const log = new HoldoutAccessLog("s1");
    const tuning = log.recordAccess({ actorId: "ai", purpose: "tuning" });
    expect(tuning.allowed).toBe(false);
    expect(tuning.flagged).toBe(true);
    expect(log.contaminated).toBe(true);

    const clean = new HoldoutAccessLog("s2");
    expect(clean.recordAccess({ actorId: "owner", purpose: "final_certification" }).allowed).toBe(true);
    const peek = clean.recordAccess({ actorId: "owner", purpose: "evaluation" });
    expect(peek.allowed).toBe(false);
    expect(clean.contaminated).toBe(true);
  });

  it("walk-forward windows never overlap train/test and test is strictly after train", () => {
    for (const w of planWalkForwardWindows(1000, { trainSize: 400, testSize: 100, step: 100 })) {
      expect(w.test.start).toBeGreaterThanOrEqual(w.train.end);
      expect(w.test.end - w.test.start).toBe(100);
    }
    const anchored = planWalkForwardWindows(1000, { trainSize: 400, testSize: 100, anchored: true });
    expect(anchored.every((w) => w.train.start === 0)).toBe(true);
  });

  it("purged CV folds have no leakage overlap with purge+embargo exclusion zone", () => {
    const folds = purgedCrossValidationFolds(1000, { folds: 5, purgeBars: 10, embargoBars: 7, labelHorizonBars: 3 });
    expect(folds).toHaveLength(5);
    for (const fold of folds) {
      expect(fold.exclusion.start).toBeLessThanOrEqual(fold.test.start);
      expect(fold.exclusion.end).toBeGreaterThanOrEqual(fold.test.end);
      for (const seg of fold.trainSegments) {
        const overlaps = seg.start < fold.exclusion.end && seg.end > fold.exclusion.start;
        expect(overlaps).toBe(false);
        // No train index within purge+labelHorizon before test or embargo after.
        for (let i = seg.start; i < seg.end; i++) {
          expect(i < fold.test.start - 13 || i >= fold.test.end + 7).toBe(true);
        }
      }
    }
  });
});

describe("§9-10 statistical helpers", () => {
  it("normal CDF/inverse round-trip", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(inverseNormalCdf(0.975)).toBeCloseTo(1.95996, 3);
    expect(normalCdf(inverseNormalCdf(0.9))).toBeCloseTo(0.9, 5);
  });

  it("Benjamini-Hochberg adjustment math on a known set", () => {
    const bh = benjaminiHochberg([0.01, 0.04, 0.03, 0.005], 0.05);
    expect(bh.adjustedPValues[0]).toBeCloseTo(0.02, 10);
    expect(bh.adjustedPValues[1]).toBeCloseTo(0.04, 10);
    expect(bh.adjustedPValues[2]).toBeCloseTo(0.04, 10);
    expect(bh.adjustedPValues[3]).toBeCloseTo(0.02, 10);
    expect(bh.significantCount).toBe(4);
    const weak = benjaminiHochberg([0.04, 0.5, 0.6], 0.05);
    expect(weak.adjustedPValues[0]).toBeCloseTo(0.12, 10);
    expect(weak.significantCount).toBe(0);
  });

  it("Bonferroni adjustment math", () => {
    const bonf = bonferroni([0.01, 0.04, 0.5], 0.05);
    expect(bonf.adjustedPValues).toEqual([0.03, 0.12, 1]);
    expect(bonf.significant).toEqual([true, false, false]);
  });

  it("deflated Sharpe penalizes many trials", () => {
    const few = deflatedSharpeApproximation({ observedSharpePerPeriod: 0.1, trials: 1, observations: 250 });
    const many = deflatedSharpeApproximation({ observedSharpePerPeriod: 0.1, trials: 500, observations: 250 });
    expect(many.expectedMaxSharpeUnderNull).toBeGreaterThan(0);
    expect(many.deflatedSharpeProbability).toBeLessThan(few.deflatedSharpeProbability);
  });

  it("confidence intervals bracket the mean and widen honestly for small samples", () => {
    const ci = confidenceIntervals(goodReturns);
    expect(ci.meanReturnCi.low).toBeLessThan(ci.meanReturn);
    expect(ci.meanReturnCi.high).toBeGreaterThan(ci.meanReturn);
    const small = confidenceIntervals(goodReturns.slice(0, 10));
    expect(small.sharpeCi.high - small.sharpeCi.low).toBeGreaterThan(ci.sharpeCi.high - ci.sharpeCi.low);
  });

  it("sample-size adequacy flags thin evidence", () => {
    expect(sampleSizeAdequacy({ observations: 500, trades: 80 }).adequate).toBe(true);
    const thin = sampleSizeAdequacy({ observations: 40, trades: 3 });
    expect(thin.adequate).toBe(false);
    expect(thin.reasons).toHaveLength(2);
  });
});

describe("§9-10 stress evaluators", () => {
  it("cost sensitivity degrades monotonically and flags improvement as suspicious", () => {
    const cs = evaluateCostSensitivity((m) => ({ multiplier: m, totalReturn: 0.3 - 0.05 * m }), [1, 2, 5]);
    expect(cs.monotonicDegradation).toBe(true);
    expect(cs.returnAtMultiplier(2)).toBeCloseTo(0.2, 10);
    expect(cs.retentionAtDoubleCosts).toBeCloseTo(0.8, 10);
    const suspicious = evaluateCostSensitivity([
      { multiplier: 1, totalReturn: 0.1 },
      { multiplier: 2, totalReturn: 0.2 },
    ]);
    expect(suspicious.monotonicDegradation).toBe(false);
  });

  it("Monte Carlo is seeded/deterministic and reports loss probability", () => {
    const a = monteCarloCertification(goodReturns, { seed: 123, paths: 200 });
    const b = monteCarloCertification(goodReturns, { seed: 123, paths: 200 });
    expect(a).toEqual(b);
    expect(a.probLoss).toBeGreaterThanOrEqual(0);
    expect(a.p5Final).toBeLessThanOrEqual(a.medianFinal);
    expect(a.p95MaxDrawdown).toBeGreaterThanOrEqual(0);
  });

  it("adverse scenarios apply shocks; liquidity caps participation; ops injection blocks duplicates", () => {
    const equity = [100, 110, 121];
    const [shocked] = applyAdverseScenarios(equity, [{ name: "gap", equityShockPct: -0.2 }]);
    expect(shocked!.stressedReturn).toBeCloseTo(0.8 * 1.21 - 1, 10);
    expect(shocked!.stressedMaxDrawdown).toBeLessThanOrEqual(-0.2 + 1e-9);

    const liq = liquidityStress([{ symbol: "AAA", quantity: 20_000, periodVolume: 100_000 }], { maxParticipation: 0.1 });
    expect(liq.maxParticipation).toBeCloseTo(0.2, 10);
    expect(liq.unfilledFraction).toBeCloseTo(0.5, 10);
    expect(liq.stressedUnfilledFraction).toBeGreaterThan(liq.unfilledFraction);

    const ops = simulateOperationalFailures({ orderCount: 50, outageWindows: [{ start: 0, end: 10 }], brokerRejectRate: 0.2, seed: 3 });
    expect(ops[0]!.ordersBlockedOrRejected).toBe(10);
    expect(ops.every((r) => r.duplicateOrders === 0 && r.haltedSafely)).toBe(true);
  });
});

describe("§10 certification gate engine", () => {
  it("certifies for owner review only when every mandatory gate passes; never authorizes live", () => {
    const verdict = certifyStrategy(passingEvidence());
    expect(verdict.verdict).toBe("certified_for_owner_review");
    expect(verdict.mandatoryPassed).toBe(MANDATORY_GATES.length);
    expect(verdict.mandatoryTotal).toBe(MANDATORY_GATES.length);
    expect(verdict.authorizesLive).toBe(false);
    expect(verdict.ownerAuthorizationRequired).toBe(true);
    expect(verdict.highReturnAloneQualifies).toBe(false);
    expect(() =>
      assertCertificationPreconditionForLive({ verdict, explicitOwnerAuthorization: false, authorizedByKind: "owner" }),
    ).toThrow(/never authorizes live by itself/);
    expect(() =>
      assertCertificationPreconditionForLive({ verdict, explicitOwnerAuthorization: true, authorizedByKind: "ai" }),
    ).toThrow(/explicit owner authorization/);
    expect(
      assertCertificationPreconditionForLive({ verdict, explicitOwnerAuthorization: true, authorizedByKind: "owner" })
        .certificationPreconditionMet,
    ).toBe(true);
  });

  it("NEGATIVE: a spectacular historical return alone NEVER qualifies", () => {
    const verdict = certifyStrategy({ strategyId: "moonshot", tag: "backtested", headlineReturn: 25.0 });
    expect(verdict.verdict).toBe("not_certified");
    expect(verdict.mandatoryPassed).toBe(0);
    expect(verdict.failedGates).toEqual([...MANDATORY_GATES]);
    expect(verdict.headlineReturn).toBe(25.0);
    expect(verdict.authorizesLive).toBe(false);
  });

  it("NEGATIVE: holdout tuning contamination fails certification even with all other evidence", () => {
    const evidence = passingEvidence();
    const log = new HoldoutAccessLog("split-x");
    log.recordAccess({ actorId: "ai", purpose: "tuning" });
    log.recordAccess({ actorId: "owner", purpose: "final_certification" });
    evidence.holdout = { accessLog: log, holdoutReturn: 0.5, holdoutSharpe: 3 };
    const verdict = certifyStrategy(evidence);
    expect(verdict.verdict).toBe("not_certified");
    expect(verdict.failedGates).toContain("holdout_integrity");
  });

  it("NEGATIVE: edge eaten by costs, thin sample, and live-tagged evidence each fail", () => {
    const costly = passingEvidence();
    costly.costSensitivity = {
      points: [
        { multiplier: 1, totalReturn: 0.3 },
        { multiplier: 2, totalReturn: 0.02 },
        { multiplier: 5, totalReturn: -0.1 },
      ],
    };
    expect(certifyStrategy(costly).failedGates).toContain("transaction_cost_sensitivity");

    const thin = passingEvidence();
    thin.sampleSize = { observations: 60, trades: 5 };
    expect(certifyStrategy(thin).failedGates).toContain("sample_size_adequacy");

    const live = passingEvidence();
    live.tag = "live";
    const liveVerdict = certifyStrategy(live);
    expect(liveVerdict.verdict).toBe("not_certified");
    expect(liveVerdict.failedGates).toContain("holdout_integrity");
  });

  it("NEGATIVE: parameter spike and multiple-testing failure are caught", () => {
    const spiky = passingEvidence();
    spiky.parameterStability = { centerMetric: 2.0, neighborhoodMetrics: [0.1, -0.2, 0.05, -0.1, 0.2, -0.3] };
    expect(certifyStrategy(spiky).failedGates).toContain("parameter_stability");

    const mined = passingEvidence();
    mined.multipleTesting = { pValues: [0.04, 0.5, 0.6, 0.7] };
    expect(certifyStrategy(mined).failedGates).toContain("multiple_testing");
  });
});

describe("§11 performance analytics — known series", () => {
  it("metric math on a hand-computed series", () => {
    const report = analyzeFullPerformance({
      tag: "backtested",
      equityCurve: [100, 110, 99, 108.9],
      trades: [
        { symbol: "AAA", pnl: 30, costs: 1, notional: 1000 },
        { symbol: "AAA", pnl: -10, costs: 1, notional: 500 },
        { symbol: "BBB", pnl: 20, costs: 2, notional: 500 },
      ],
      exposures: [0.5, 0.6, 0.4, 0.5],
    });
    expect(report.simulated).toBe(true);
    expect(report.startingCapital.value).toBe(100);
    expect(report.endingEquity.value).toBeCloseTo(108.9, 10);
    expect(report.netReturn.value).toBeCloseTo(0.089, 10);
    expect(report.realizedPnl.value).toBe(40);
    expect(report.unrealizedPnl.value).toBeCloseTo(8.9 - 40, 10);
    // returns: +10%, -10%, +10% -> mean 1/30, sample sd = sqrt(0.013333...)
    const expectedSharpe = (1 / 30 / Math.sqrt(0.013333333333333334)) * Math.sqrt(252);
    expect(report.sharpe.value).toBeCloseTo(expectedSharpe, 6);
    expect(report.drawdown.maxDrawdown.value).toBeCloseTo(-0.1, 10);
    expect(report.drawdown.recovered).toBe(false);
    expect(report.drawdown.recoveryPeriods.value).toBeNull();
    expect(report.profitFactor.value).toBeCloseTo(5, 10);
    expect(report.winRate.value).toBeCloseTo(2 / 3, 10);
    expect(report.avgGain.value).toBe(25);
    expect(report.avgLoss.value).toBe(-10);
    expect(report.payoffRatio.value).toBeCloseTo(2.5, 10);
    expect(report.avgExposure.value).toBeCloseTo(0.5, 10);
    expect(report.tradingCosts.value).toBe(4);
    expect(report.tradeCount).toBe(3);
    // HHI from trade notional: AAA 1500, BBB 500 -> 0.75^2 + 0.25^2
    expect(report.riskConcentrationHhi.value).toBeCloseTo(0.625, 10);
    expect(report.effectivePositions.value).toBeCloseTo(1.6, 10);
    // Short series: annualization and tail risk honestly unavailable.
    expect(report.annualizedReturn.value).toBeNull();
    expect(report.annualizedReturn.reason).toMatch(/not be meaningful/);
    expect(report.tailRisk.valueAtRisk.value).toBeNull();
  });

  it("drawdown recovery time and annualized return on a long series", () => {
    const dd = drawdownProfile([100, 120, 90, 100, 120, 130]);
    expect(dd.maxDrawdown.value).toBeCloseTo(-0.25, 10);
    expect(dd.peakIndex).toBe(1);
    expect(dd.troughIndex).toBe(2);
    expect(dd.recoveryPeriods.value).toBe(2);
    expect(dd.underwaterPeriods.value).toBe(3);
    expect(dd.recovered).toBe(true);

    const equity = Array.from({ length: 253 }, (_, i) => 100 * 1.001 ** i);
    const report = analyzeFullPerformance({ tag: "paper", equityCurve: equity });
    expect(report.annualizedReturn.value).toBeCloseTo(1.001 ** 252 - 1, 6);
    expect(report.volatility.value).toBeCloseTo(0, 12);
    expect(report.sharpe.value).toBeNull(); // zero dispersion: undefined, not infinite
    expect(report.calmar.value).toBeNull(); // zero drawdown
  });

  it("benchmark-relative math: beta/alpha/tracking error/IR on constructed series", () => {
    const bench = pattern(100, [0.01, -0.01, 0.02, 0]);
    const strat = bench.map((r) => 0.001 + 2 * r); // alpha 0.001/period, beta 2
    const rel = benchmarkRelative(strat, bench, 252);
    expect(rel.beta.value).toBeCloseTo(2, 8);
    expect(rel.alphaAnnualized.value).toBeCloseTo(0.252, 8);
    expect(rel.correlation.value).toBeCloseTo(1, 8);
    expect(rel.excessReturn.value!).toBeGreaterThan(0);
    const misaligned = benchmarkRelative(strat, bench.slice(0, 50), 252);
    expect(misaligned.beta.value).toBeNull();
    expect(misaligned.beta.reason).toMatch(/does not align/);
  });

  it("historical VaR/CVaR on a known distribution; HHI bounds", () => {
    // 100 returns: -10%..-1% (10 values), then 90 values of +1%.
    const returns = [...Array.from({ length: 10 }, (_, i) => -0.1 + i * 0.01), ...Array(90).fill(0.01)];
    const tail = historicalVarCvar(returns, 0.95);
    // 5th percentile position = 0.05*99 = 4.95 -> between -0.06 and -0.05
    expect(tail.varLoss!).toBeCloseTo(0.0505, 10);
    expect(tail.cvarLoss!).toBeGreaterThan(tail.varLoss!);
    expect(historicalVarCvar([0.01, -0.02], 0.95).varLoss).toBeNull();
    expect(herfindahlIndex([1])).toBe(1);
    expect(herfindahlIndex([1, 1, 1, 1])).toBeCloseTo(0.25, 12);
    expect(herfindahlIndex([])).toBeNull();
  });

  it("every metric carries assumptions; no NaN/Infinity leaks on degenerate inputs", () => {
    const degenerate = analyzeFullPerformance({ tag: "shadow", equityCurve: [100] });
    expect(degenerate.netReturn.value).toBe(0);
    expect(degenerate.sharpe.value).toBeNull();
    expect(degenerate.realizedPnl.value).toBeNull();
    expect(degenerate.profitFactor.value).toBeNull();
    expect(degenerate.benchmark.beta.value).toBeNull();

    const flat = analyzeFullPerformance({
      tag: "backtested",
      equityCurve: Array(100).fill(100),
      trades: [{ symbol: "AAA", pnl: 5, costs: 0, notional: 100 }],
    });
    expect(flat.profitFactor.value).toBeNull(); // no losses: undefined, not Infinity
    expect(flat.profitFactor.reason).toMatch(/not infinite/);

    const scan = (obj: unknown): void => {
      if (typeof obj === "number") expect(Number.isFinite(obj)).toBe(true);
      else if (Array.isArray(obj)) obj.forEach(scan);
      else if (obj && typeof obj === "object") Object.values(obj).forEach(scan);
    };
    scan(degenerate);
    scan(flat);
    for (const m of [degenerate.sharpe, flat.profitFactor, flat.annualizedReturn]) {
      expect(m.assumptions.length).toBeGreaterThan(0);
    }
    expect(() => analyzeFullPerformance({ tag: "paper", equityCurve: [] })).toThrow(/must not be empty/);
    expect(() => analyzeFullPerformance({ tag: "paper", equityCurve: [100, Number.NaN] })).toThrow(/finite/);
  });

  it("NEGATIVE: combining simulated with live (or revenue) is rejected by API design", () => {
    const backtested = analyzeFullPerformance({ tag: "backtested", equityCurve: [100, 110, 121] });
    const paper = analyzeFullPerformance({ tag: "paper", equityCurve: [100, 105, 110] });
    const live = analyzeFullPerformance({ tag: "live", equityCurve: [100, 102, 104] });
    expect(live.simulated).toBe(false);
    expect(() => aggregatePerformance([backtested, live])).toThrow(/simulated != live/);
    expect(() => aggregatePerformance([backtested, paper])).toThrow(/refusing to combine/);
    const revenueTagged = { ...backtested, tag: "revenue" } as unknown as FullPerformanceReport;
    expect(() => assertCombinable([revenueTagged])).toThrow(/never be combined with live results or revenue/);
    const sameTag = aggregatePerformance([backtested, analyzeFullPerformance({ tag: "backtested", equityCurve: [100, 90, 99] })]);
    expect(sameTag.tag).toBe("backtested");
    expect(sameTag.meanNetReturn.value).toBeCloseTo((0.21 + -0.01) / 2, 10);
  });
});
