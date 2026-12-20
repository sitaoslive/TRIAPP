import { describe, expect, it } from "vitest";
import {
  ALL_STRATEGIES,
  ExperimentRegistry,
  almgrenChrissSchedule,
  alpha101,
  alpha6,
  allWeatherWeights,
  bettingAgainstBetaWeights,
  carryWeights,
  centuryTrendWeight,
  costSensitivity,
  datasetFingerprint,
  detectRegime,
  famaFrenchExposures,
  kellyFraction,
  momentumRankWeights,
  monteCarloStress,
  runBacktest,
  runStrategy,
  selectClosestPairs,
  statArbSScore,
  trendFollowingStrategy,
  tsmomWeight,
  turtleStop,
  turtleUnitSize,
  varianceRiskPremium,
  walkForwardSplits,
  type BarSeries,
} from "../src/modules/quant/index.js";

function series(closes: number[], symbol = "AAA", volume = 1_000_000): BarSeries {
  return {
    symbol, source: "fixture", fetchedAt: "2026-12-20T00:00:00Z",
    bars: closes.map((close, i) => ({
      symbol,
      timestamp: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
      open: close, high: close * 1.01, low: close * 0.99, close, volume,
    })),
  };
}
const rising = Array.from({ length: 300 }, (_, i) => 100 * 1.002 ** i);
const falling = Array.from({ length: 300 }, (_, i) => 100 * 0.998 ** i);

describe("methodology strategies (deterministic fixtures)", () => {
  it("registry exposes core + methodology strategies with attribution", () => {
    expect(ALL_STRATEGIES.length).toBeGreaterThanOrEqual(12);
    for (const s of ALL_STRATEGIES) {
      expect(s.attribution.length).toBeGreaterThan(10);
      expect(s.version).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it("trend/momentum/regime signals carry provenance and bounded weights", () => {
    const signals = runStrategy(trendFollowingStrategy, [series(rising)], "2026-12-20T00:00:00Z", {
      fastWindow: 10, slowWindow: 50,
    });
    expect(signals[0]!.direction).toBe("long");
    expect(signals[0]!.strategyId).toBe("trend-ma-cross");
    expect(signals[0]!.dataTimestamp).toBe(series(rising).bars.at(-1)!.timestamp);
    expect(() => runStrategy(trendFollowingStrategy, [series(rising)], "2026-12-20T00:00:00Z", { fastWindow: 9999 }))
      .toThrow(/outside/);
    expect(detectRegime(series(rising)).regime).toBe("risk_on");
    expect(detectRegime(series(falling)).regime).toBe("risk_off");
  });

  it("AQR TSMOM / century trend: long rising, short-or-flat falling (research weight)", () => {
    expect(tsmomWeight(rising, 252, 0.1)).toBeGreaterThan(0);
    expect(tsmomWeight(falling, 252, 0.1)).toBeLessThan(0);
    expect(centuryTrendWeight(rising)).toBeGreaterThan(0);
    expect(centuryTrendWeight(falling)).toBeLessThan(0);
  });

  it("BAB longs low beta / shorts high beta; carry longs high carry; rank momentum sums ~0", () => {
    const bab = bettingAgainstBetaWeights([0.5, 0.8, 1.2, 1.6]);
    expect(bab[0]).toBeGreaterThan(0);
    expect(bab[3]).toBeLessThan(0);
    const carry = carryWeights([-0.01, 0.0, 0.02, 0.05]);
    expect(carry[3]).toBeGreaterThan(0);
    expect(carry[0]).toBeLessThan(0);
    const rank = momentumRankWeights([-0.1, 0.0, 0.1, 0.2]);
    expect(rank.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 10);
    expect(rank[3]).toBeGreaterThan(rank[0]!);
  });

  it("All Weather inverse-vol weights sum to 1 and favor low-vol buckets", () => {
    const w = allWeatherWeights([0.05, 0.1, 0.2, 0.2]);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(w[0]).toBeGreaterThan(w[2]!);
  });

  it("Turtle unit size and 2N stop; Kelly is fractional and capped", () => {
    expect(turtleUnitSize(100_000, 2, 50)).toBe(500); // 1% of 100k / N=2
    expect(turtleStop(50, 2)).toBe(46);
    expect(kellyFraction(0.6, 1, 1, 1)).toBeCloseTo(0.2, 10);
    expect(kellyFraction(0.6, 1, 0.5, 0.1)).toBeCloseTo(0.1, 10); // capped
    expect(kellyFraction(0.4, 1)).toBe(0); // negative edge -> no bet
  });

  it("Gatev closest pair, Avellaneda-Lee s-score, VRP", () => {
    const pairs = selectClosestPairs([
      { symbol: "A", closes: [100, 101, 102, 103] },
      { symbol: "B", closes: [50, 50.5, 51, 51.5] },
      { symbol: "C", closes: [100, 90, 80, 70] },
    ], 1);
    expect(pairs[0]).toMatchObject({ a: "A", b: "B" });
    expect(statArbSScore([0, 0, 0, 0, 0, 0])).toBe(0);
    expect(varianceRiskPremium(0.2, 0.1)).toBeCloseTo(0.03, 10);
  });

  it("Fama-French OLS recovers known exposures", () => {
    const factors = Array.from({ length: 60 }, (_, i) => ({
      market: Math.sin(i) * 0.01, smb: Math.cos(i * 1.3) * 0.005, hml: Math.sin(i * 0.7) * 0.004,
    }));
    const y = factors.map((f) => 0.001 + 1.2 * f.market + 0.5 * f.smb - 0.3 * f.hml);
    const fit = famaFrenchExposures(y, factors);
    expect(fit.alpha).toBeCloseTo(0.001, 6);
    expect(fit.betaMarket).toBeCloseTo(1.2, 6);
    expect(fit.betaSmb).toBeCloseTo(0.5, 6);
    expect(fit.betaHml).toBeCloseTo(-0.3, 6);
    expect(fit.rSquared).toBeCloseTo(1, 6);
  });

  it("Almgren-Chriss: TWAP when kappa=0, front-loaded when kappa>0, sums to total", () => {
    const twap = almgrenChrissSchedule(1000, 10, 0);
    expect(twap.every((s) => Math.abs(s.shares - 100) < 1e-9)).toBe(true);
    const urgent = almgrenChrissSchedule(1000, 10, 0.5);
    expect(urgent[0]!.shares).toBeGreaterThan(urgent.at(-1)!.shares);
    expect(urgent.at(-1)!.cumulative).toBeCloseTo(1000, 6);
  });

  it("WorldQuant subset alphas compute on fixtures", () => {
    const s = series(rising.slice(0, 30));
    expect(Number.isFinite(alpha6(s))).toBe(true);
    expect(alpha101(s)).toBeCloseTo(0, 10); // open == close in fixture
  });
});

describe("backtester", () => {
  const base = {
    strategy: trendFollowingStrategy,
    series: [series(rising)],
    params: { fastWindow: 10, slowWindow: 50 },
    initialCash: 100_000,
  };

  it("anti-lookahead: every fill executes strictly after its signal bar", () => {
    const result = runBacktest(base);
    expect(result.fills.length).toBeGreaterThan(0);
    for (const fill of result.fills) {
      expect(fill.executionTimestamp > fill.signalTimestamp).toBe(true);
    }
    expect(() => runBacktest({ ...base, costs: { delayBars: 0 } })).toThrow(/anti-lookahead/);
  });

  it("deterministic replay: identical inputs give identical results", () => {
    const a = runBacktest(base);
    const b = runBacktest(base);
    expect(a.equityCurve).toEqual(b.equityCurve);
    expect(a.fills).toEqual(b.fills);
    expect(a.report.environment).toBe("simulated");
  });

  it("costs reduce returns (cost sensitivity is monotone non-improving)", () => {
    const rows = costSensitivity(base, [0, 1, 5]);
    expect(rows[0]!.totalCosts).toBe(0);
    expect(rows[2]!.totalCosts).toBeGreaterThan(rows[1]!.totalCosts);
    expect(rows[2]!.totalReturn).toBeLessThanOrEqual(rows[0]!.totalReturn + 1e-12);
  });

  it("cash constraint and volume participation produce partial fills, never negative cash", () => {
    const result = runBacktest({
      ...base,
      series: [series(rising, "AAA", 10)], // tiny volume
      costs: { maxVolumeParticipation: 0.1 },
    });
    expect(result.finalCash).toBeGreaterThanOrEqual(0);
    expect(result.fills.some((f) => f.partial)).toBe(true);
    expect(result.fills.every((f) => f.quantity <= 1)).toBe(true);
  });

  it("walk-forward splits are ordered and non-overlapping train/test", () => {
    const splits = walkForwardSplits(1000, 5);
    expect(splits).toHaveLength(5);
    for (const s of splits) {
      expect(s.trainStart).toBeLessThan(s.trainEnd);
      expect(s.trainEnd).toBe(s.testStart);
      expect(s.testStart).toBeLessThan(s.testEnd);
    }
  });

  it("Monte Carlo is seeded/deterministic and sane", () => {
    const rets = [0.01, -0.005, 0.02, -0.01, 0.005];
    const a = monteCarloStress(rets, { paths: 200, seed: 7 });
    const b = monteCarloStress(rets, { paths: 200, seed: 7 });
    expect(a).toEqual(b);
    expect(a.p5Final).toBeLessThanOrEqual(a.medianFinal);
    expect(a.medianFinal).toBeLessThanOrEqual(a.p95Final);
    expect(a.probLoss).toBeGreaterThanOrEqual(0);
  });
});

describe("experiment registry", () => {
  it("certified records are immutable; challenger needs OOS margin", () => {
    const registry = new ExperimentRegistry();
    const mk = (oos: number) => registry.register({
      strategyId: "trend-ma-cross", strategyVersion: "1.0.0", codeVersion: "abc123",
      datasetFingerprint: datasetFingerprint(["AAA,2026-01-01,100"]),
      datasetDescription: "fixture", params: { fastWindow: 10 }, seed: 42,
      assumptions: ["delay 1 bar", "5bps commission"],
      inSampleSharpe: 1.5, outOfSampleSharpe: oos, totalReturn: 0.2, maxDrawdown: -0.1,
      createdAt: "2026-12-20T00:00:00Z",
    });
    const champ = mk(1.0);
    expect(() => registry.setChampion(champ.id)).toThrow(/certified/);
    registry.certify(champ.id, "owner-1");
    expect(() => registry.update(champ.id, { totalReturn: 9 })).toThrow(/immutable/);
    registry.setChampion(champ.id);

    const weak = mk(1.05);
    registry.certify(weak.id, "owner-1");
    expect(registry.evaluateChallenger(weak.id, 0.1).promoted).toBe(false);
    const strong = mk(1.3);
    registry.certify(strong.id, "owner-1");
    expect(registry.evaluateChallenger(strong.id, 0.1).promoted).toBe(true);
    expect(registry.champion()?.id).toBe(strong.id);
  });
});
