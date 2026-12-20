import { describe, expect, it } from "vitest";
import {
  classifyRegime,
  factorResearch,
  pairsResearch,
  type FactorInput,
} from "../src/modules/quant/research.js";
import {
  ImmutableExperimentRegistry,
  StrategyLab,
  type ExperimentProvenance,
} from "../src/modules/quant/strategy-lab.js";
import { trendFollowingStrategy } from "../src/modules/quant/strategies.js";
import {
  assertSignalProvenance,
  attachProvenance,
  deterministicReplay,
  specFromStrategy,
  validateParamsAgainstSpec,
  validateStrategySpec,
  type StrategySpec,
} from "../src/modules/quant/strategy-spec.js";
import { seededRng, type Actor, type Signal } from "../src/modules/quant/types.js";

const owner: Actor = { kind: "owner", id: "owner-1" };
const otherOwner: Actor = { kind: "owner", id: "owner-2" };
const ai: Actor = { kind: "ai", id: "apex-omni" };
const NOW = "2026-12-20T12:00:00Z";

function makeSpec(): StrategySpec {
  return specFromStrategy(trendFollowingStrategy, {
    parameters: [
      { name: "fastWindow", min: 2, max: 100, default: 20, integer: true },
      { name: "slowWindow", min: 5, max: 400, default: 100, integer: true },
    ],
  });
}

function provenance(spec: StrategySpec): ExperimentProvenance {
  return {
    datasetVersion: "ds-2026-12-20",
    datasetFingerprint: "fp-abc",
    codeCommit: "deadbeef",
    strategyId: spec.id,
    strategyVersion: spec.version,
    parameters: { fastWindow: 10, slowWindow: 50 },
    seed: 42,
    runtimeEnvironment: "node-test",
    modelVersion: "none",
    executionAssumptions: spec.executionAssumptions,
  };
}

function growthCloses(n: number, drift: number, vol: number, seed: number, start = 100): number[] {
  const rng = seededRng(seed);
  const closes = [start];
  for (let i = 1; i < n; i++) closes.push(closes[i - 1]! * Math.exp(drift + (rng() - 0.5) * 2 * vol));
  return closes;
}

describe("§6 strategy spec", () => {
  it("builds a complete valid paper-default spec from an existing strategy", () => {
    const spec = makeSpec();
    expect(validateStrategySpec(spec)).toEqual({ valid: true, issues: [] });
    expect(spec.defaultMode).toBe("paper");
    expect(spec.allowedModes).not.toContain("restricted_live");
    expect(spec.benchmark.symbol).toBeTruthy();
    expect(spec.requiredApprovals).toContain("owner");
  });

  it("rejects live/leverage/short specs without the required approvals", () => {
    const spec = makeSpec();
    const live = validateStrategySpec({ ...spec, allowedModes: ["paper", "restricted_live"] });
    expect(live.valid).toBe(false);
    expect(live.issues.join(" ")).toMatch(/owner_live_authorization/);
    expect(live.issues.join(" ")).toMatch(/certified/);

    const lev = validateStrategySpec({
      ...spec,
      positionSizing: { ...spec.positionSizing, allowLeverage: true, maxGrossExposure: 2 },
    });
    expect(lev.issues.join(" ")).toMatch(/risk_review/);

    const sameBar = validateStrategySpec({
      ...spec,
      executionAssumptions: { ...spec.executionAssumptions, latencyBars: 0 },
    });
    expect(sameBar.valid).toBe(false);
  });

  it("rejects out-of-bounds, unknown, non-integer and non-finite params", () => {
    const spec = makeSpec();
    expect(validateParamsAgainstSpec(spec, { fastWindow: 10 })).toEqual({ fastWindow: 10, slowWindow: 100 });
    expect(() => validateParamsAgainstSpec(spec, { fastWindow: 101 })).toThrow(/outside \[2, 100\]/);
    expect(() => validateParamsAgainstSpec(spec, { fastWindow: 1 })).toThrow(/PARAM_OUT_OF_BOUNDS|outside/);
    expect(() => validateParamsAgainstSpec(spec, { nope: 1 })).toThrow(/no parameter/);
    expect(() => validateParamsAgainstSpec(spec, { fastWindow: 10.5 })).toThrow(/integer/);
    expect(() => validateParamsAgainstSpec(spec, { fastWindow: Number.NaN })).toThrow(/finite/);
  });
});

describe("§6 signal provenance + deterministic replay", () => {
  const spec = makeSpec();
  const inputs = { closes: [100, 101, 102], universe: ["AAA", "BBB"] };
  const plainSignal: Signal = {
    symbol: "AAA", targetWeight: 0.5, direction: "long",
    strategyId: spec.id, strategyVersion: spec.version,
    dataTimestamp: "2026-12-19T00:00:00Z", generatedAt: NOW, rationale: "test",
  };

  it("attaches and verifies provenance; missing provenance is rejected", () => {
    const provenanced = attachProvenance(plainSignal, spec, inputs, { fastWindow: 10 }, 7);
    expect(provenanced.provenance.decisionInputsHash).toMatch(/^[0-9a-f]{64}$/);
    expect(() => assertSignalProvenance(provenanced, spec, inputs)).not.toThrow();
    expect(() => assertSignalProvenance(plainSignal, spec)).toThrow(/no provenance/);
    // Tampered decision inputs no longer match the recorded hash.
    expect(() => assertSignalProvenance(provenanced, spec, { closes: [1] })).toThrow(/hash mismatch/);
    // Lookahead: generated before its data timestamp.
    const lookahead = { ...provenanced, generatedAt: "2026-12-18T00:00:00Z" };
    expect(() => assertSignalProvenance(lookahead, spec)).toThrow(/lookahead/);
  });

  it("replay is deterministic: same inputs+seed => identical fingerprint and ordering", () => {
    const evaluator = (ctx: { rng: () => number }): Signal[] => [
      { ...plainSignal, symbol: "BBB", targetWeight: 0.25 + ctx.rng() * 0.01 },
      { ...plainSignal, symbol: "AAA", targetWeight: 0.25 + ctx.rng() * 0.01 },
    ];
    const a = deterministicReplay(spec, inputs, 42, { fastWindow: 10 }, evaluator);
    const b = deterministicReplay(spec, inputs, 42, { fastWindow: 10 }, evaluator);
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.signals.map((s) => s.symbol)).toEqual(["AAA", "BBB"]); // canonical order
    expect(a.signals).toEqual(b.signals);

    const otherSeed = deterministicReplay(spec, inputs, 43, { fastWindow: 10 }, evaluator);
    expect(otherSeed.fingerprint).not.toBe(a.fingerprint);
  });

  it("replay rejects a non-deterministic evaluator and out-of-bounds params", () => {
    let counter = 0;
    const flaky = (): Signal[] => [{ ...plainSignal, targetWeight: 0.1 + counter++ * 0.01 }];
    expect(() => deterministicReplay(spec, inputs, 1, {}, flaky)).toThrow(/NON_DETERMINISTIC|different signals/);
    expect(() => deterministicReplay(spec, inputs, 1, { fastWindow: 999 }, () => [])).toThrow(/outside/);
  });
});

describe("§7 factor research", () => {
  const universe: FactorInput[] = [
    { symbol: "AAA", asOf: "2026-12-01", earningsYield: 0.09, bookToPrice: 0.8, returnOnEquity: 0.25, grossMargin: 0.6, debtToEquity: 0.2, closes: growthCloses(200, 0.001, 0.005, 1) },
    { symbol: "BBB", asOf: "2026-12-01", earningsYield: 0.05, bookToPrice: 0.5, returnOnEquity: 0.15, grossMargin: 0.4, debtToEquity: 0.6, closes: growthCloses(200, 0.0002, 0.01, 2) },
    { symbol: "CCC", asOf: "2026-12-01", earningsYield: 0.02, bookToPrice: 0.2, returnOnEquity: 0.05, grossMargin: 0.25, debtToEquity: 1.5, closes: growthCloses(200, -0.0005, 0.02, 3) },
    { symbol: "DDD", asOf: "2026-12-01", earningsYield: 0.07, bookToPrice: 0.6, returnOnEquity: 0.2, grossMargin: 0.5, debtToEquity: 0.4, closes: growthCloses(200, 0.0006, 0.008, 4) },
    // Missing almost everything: honest nulls, no fabricated scores.
    { symbol: "EEE", asOf: "2026-12-01" },
  ];

  it("scores factors cross-sectionally, labelled research-only", () => {
    const result = factorResearch(universe);
    expect(result.researchOnly).toBe(true);
    expect(result.canCreateOrders).toBe(false);
    const aaa = result.scores.find((s) => s.symbol === "AAA")!;
    const ccc = result.scores.find((s) => s.symbol === "CCC")!;
    expect(aaa.factors.value!).toBeGreaterThan(ccc.factors.value!);
    expect(aaa.factors.quality!).toBeGreaterThan(ccc.factors.quality!);
    expect(aaa.rank).toBe(1);
    expect(aaa.coverage).toBe(1);
  });

  it("missing data yields null factors, partial flag and withheld composite", () => {
    const result = factorResearch(universe);
    const eee = result.scores.find((s) => s.symbol === "EEE")!;
    expect(eee.composite).toBeNull();
    expect(eee.rank).toBeNull();
    expect(eee.coverage).toBe(0);
    expect(eee.missingFactors).toEqual(expect.arrayContaining(["value", "momentum", "quality", "low_volatility"]));
    expect(eee.warnings.join(" ")).toMatch(/missing data/);
  });
});

describe("§7 statistical arbitrage research", () => {
  function cointegratedPair(n = 240): { a: number[]; b: number[] } {
    const rng = seededRng(99);
    const b: number[] = [100];
    for (let i = 1; i < n; i++) b.push(b[i - 1]! * Math.exp((rng() - 0.5) * 0.02));
    let noise = 0;
    const a = b.map((price) => {
      noise = 0.7 * noise + (rng() - 0.5) * 0.02; // stationary AR(1) spread
      return Math.exp(0.5 + 0.9 * Math.log(price) + noise);
    });
    return { a, b };
  }

  it("finds the cointegrated pair with spread z, half-life and explicit uncertainty", () => {
    const { a, b } = cointegratedPair();
    const independent = growthCloses(240, 0, 0.015, 1234);
    const result = pairsResearch([
      { symbol: "AAA", closes: a },
      { symbol: "BBB", closes: b },
      { symbol: "ZZZ", closes: independent },
    ]);
    expect(result.researchOnly).toBe(true);
    expect(result.canCreateOrders).toBe(false);
    const top = result.pairs[0]!;
    expect([top.a, top.b]).toEqual(["AAA", "BBB"]);
    expect(top.hedgeRatio).toBeGreaterThan(0.7);
    expect(top.hedgeRatio).toBeLessThan(1.1);
    expect(top.spreadZScore).not.toBeNull();
    expect(top.halfLifeBars).not.toBeNull();
    expect(top.adfLite.approximationNote).toMatch(/approximation/i);
    expect(top.uncertainty.confidence).toBeGreaterThan(0);
    expect(top.uncertainty.confidence).toBeLessThanOrEqual(0.9); // never certainty
    expect(top.uncertainty.limitations.join(" ")).toMatch(/out-of-sample/);
  });

  it("short samples are excluded rather than scored on noise", () => {
    const result = pairsResearch([
      { symbol: "AAA", closes: growthCloses(10, 0, 0.01, 1) },
      { symbol: "BBB", closes: growthCloses(10, 0, 0.01, 2) },
    ]);
    expect(result.pairs).toEqual([]);
  });
});

describe("§7 regime detection", () => {
  it("classifies a steady uptrend with capped confidence and explicit uncertainty", () => {
    const result = classifyRegime(growthCloses(260, 0.0015, 0.004, 7));
    expect(result.researchOnly).toBe(true);
    expect(result.canCreateOrders).toBe(false);
    expect(result.isCertain).toBe(false);
    expect(result.confidence).toBeLessThanOrEqual(0.85);
    expect(result.uncertainty).toBeGreaterThan(0);
    const shareSum = Object.values(result.evidence).reduce((x, y) => x + y, 0);
    expect(shareSum).toBeCloseTo(1, 6);
    expect(result.explanation.join(" ")).toMatch(/not certain/);
  });

  it("insufficient history returns uncertain instead of a dressed-up guess", () => {
    const result = classifyRegime(growthCloses(20, 0.001, 0.01, 7));
    expect(result.primary).toBe("uncertain");
    expect(result.metrics.realizedVolAnnualized).toBeNull();
    expect(result.uncertainty).toBeGreaterThan(0.5);
  });
});

describe("§8 Strategy Lab approval workflow", () => {
  it("draft → in_review → approved, with AI self-approval and creator approval rejected", () => {
    const lab = new StrategyLab();
    const spec = makeSpec();
    const exp = lab.createExperiment(
      { spec, provenance: provenance(spec), hypothesis: "MA cross beats benchmark OOS", createdAt: NOW, results: { sharpe: 0.8 } },
      ai,
    );
    expect(exp.status).toBe("draft");
    expect(() => lab.approve(exp.id, owner, NOW)).toThrow(/not allowed/); // must be in_review first

    lab.submitForReview(exp.id, ai, NOW);
    expect(() => lab.approve(exp.id, ai, NOW)).toThrow(/owner approver is required/);
    const approved = lab.approve(exp.id, owner, NOW, "reviewed");
    expect(approved.status).toBe("approved");
    expect(approved.history.map((h) => h.to)).toEqual(["in_review", "approved"]);

    // Creator (even an owner) cannot approve their own experiment.
    const own = lab.createExperiment(
      { spec, provenance: provenance(spec), hypothesis: "h2", createdAt: NOW }, owner,
    );
    lab.submitForReview(own.id, owner, NOW);
    expect(() => lab.approve(own.id, owner, NOW)).toThrow(/own experiment/);
    expect(lab.reject(own.id, otherOwner, NOW).status).toBe("rejected");
  });

  it("rejects out-of-bounds experiment params and spec/provenance mismatch", () => {
    const lab = new StrategyLab();
    const spec = makeSpec();
    const bad = provenance(spec);
    bad.parameters = { fastWindow: 500, slowWindow: 50 };
    expect(() => lab.createExperiment({ spec, provenance: bad, hypothesis: "h", createdAt: NOW }, ai))
      .toThrow(/outside/);
    const mismatched = { ...provenance(spec), strategyVersion: "9.9.9" };
    expect(() => lab.createExperiment({ spec, provenance: mismatched, hypothesis: "h", createdAt: NOW }, ai))
      .toThrow(/!= spec/);
  });

  it("benchmark comparison and feature research records carry honest warnings", () => {
    const lab = new StrategyLab();
    const spec = makeSpec();
    const exp = lab.createExperiment(
      { spec, provenance: provenance(spec), hypothesis: "h", createdAt: NOW }, ai,
    );
    const cmp = lab.recordBenchmarkComparison({
      experimentId: exp.id, observations: 30,
      strategy: { totalReturn: 0.12, sharpe: 0.9, maxDrawdown: -0.08 },
      benchmark: { totalReturn: 0.1, sharpe: 0.7, maxDrawdown: -0.12 },
    });
    expect(cmp.excessReturn).toBeCloseTo(0.02);
    expect(cmp.informationRatio).toBeNull(); // no tracking error supplied
    expect(cmp.warnings.join(" ")).toMatch(/statistically weak/);
    expect(cmp.canCreateOrders).toBe(false);

    const feat = lab.recordFeatureResearch({
      featureName: "vol-adjusted momentum", hypothesis: "ranks forward returns",
      datasetVersion: "ds-1", metrics: { ic: 0.03 },
      leakageChecks: ["point-in-time fundamentals", "no same-bar fill"], createdAt: NOW,
    }, ai);
    expect(feat.status).toBe("research_only");
    expect(() => lab.recordFeatureResearch({
      featureName: "x", hypothesis: "y", datasetVersion: "ds-1", metrics: {},
      leakageChecks: [], createdAt: NOW,
    }, ai)).toThrow(/leakageChecks/);
  });

  it("parameter sensitivity: deterministic grid, fragility flag, bounds enforced", () => {
    const lab = new StrategyLab();
    const spec = makeSpec();
    const result = lab.parameterSensitivity({
      spec,
      grid: { fastWindow: [30, 10, 20], slowWindow: [50, 100] },
      metricName: "sharpe",
      evaluator: (p) => 1 - Math.abs(p["fastWindow"]! - 20) / 5, // peaks at 20, sign-flips
    });
    expect(result.points).toHaveLength(6);
    expect(result.points[0]!.params["fastWindow"]).toBe(10); // ascending deterministic order
    expect(result.best.metric).toBeCloseTo(1);
    expect(result.signFlip).toBe(true);
    expect(result.perParameter.find((p) => p.parameter === "fastWindow")!.sensitivity).toBeGreaterThan(0);
    expect(result.warnings.join(" ")).toMatch(/in-sample-selected/);

    expect(() => lab.parameterSensitivity({
      spec, grid: { fastWindow: [10, 500] }, metricName: "sharpe", evaluator: () => 0,
    })).toThrow(/outside/);
    expect(() => lab.parameterSensitivity({
      spec, grid: { fastWindow: [10, 20], slowWindow: [50, 100] },
      metricName: "sharpe", evaluator: () => 0, maxCombinations: 3,
    })).toThrow(/exceeds cap/);
  });
});

describe("§8 immutable experiment registry", () => {
  function registryWithCertified(): { registry: ImmutableExperimentRegistry; certifiedId: string } {
    const spec = makeSpec();
    const registry = new ImmutableExperimentRegistry();
    const rec = registry.register({
      ...provenance(spec), results: { sharpe: 0.8, totalReturn: 0.12 },
      createdAt: NOW, createdBy: ai,
    });
    const certified = registry.certify(rec.id, owner, NOW);
    return { registry, certifiedId: certified.id };
  }

  it("records full provenance, hash-chained, owner-certified", () => {
    const { registry, certifiedId } = registryWithCertified();
    const rec = registry.get(certifiedId);
    expect(rec.certified).toBe(true);
    expect(rec.certifiedBy).toBe("owner-1");
    expect(rec.datasetVersion).toBe("ds-2026-12-20");
    expect(rec.codeCommit).toBe("deadbeef");
    expect(rec.seed).toBe(42);
    expect(rec.recordHash).toMatch(/^[0-9a-f]{64}$/);
    expect(registry.verifyChain()).toEqual({ valid: true, checked: 1 });
  });

  it("certified records cannot be mutated or deleted; AI cannot certify", () => {
    const { registry, certifiedId } = registryWithCertified();
    expect(() => registry.update(certifiedId, { results: { sharpe: 9 } })).toThrow(/immutable/);
    expect(() => registry.delete(certifiedId)).toThrow(/cannot be deleted/);
    const rec = registry.get(certifiedId);
    expect(() => {
      (rec.results as Record<string, number>)["sharpe"] = 9;
    }).toThrow(); // deep-frozen copy

    const spec = makeSpec();
    const draft = registry.register({
      ...provenance(spec), results: { sharpe: 0.1 }, createdAt: NOW, createdBy: ai,
    });
    expect(() => registry.certify(draft.id, ai, NOW)).toThrow(/owner required/);
    // Uncertified records before a certified one cannot rewrite the chain either.
    expect(registry.verifyChain().valid).toBe(true);
  });

  it("hash chain detects tampering in a snapshot; clean snapshot restores", () => {
    const { registry } = registryWithCertified();
    const spec = makeSpec();
    registry.register({ ...provenance(spec), results: { sharpe: 0.2 }, createdAt: NOW, createdBy: ai });

    const snapshot = registry.snapshot();
    expect(ImmutableExperimentRegistry.verifySnapshot(snapshot).valid).toBe(true);
    const restored = ImmutableExperimentRegistry.fromSnapshot(snapshot);
    expect(restored.list()).toHaveLength(2);
    expect(restored.verifyChain().valid).toBe(true);

    const tampered = registry.snapshot();
    tampered.records[0]!.results["sharpe"] = 99; // rewrite history
    const check = ImmutableExperimentRegistry.verifySnapshot(tampered);
    expect(check.valid).toBe(false);
    expect(check.brokenAtId).toBe(tampered.records[0]!.id);
    expect(() => ImmutableExperimentRegistry.fromSnapshot(tampered)).toThrow(/TAMPERED|verification/);
  });

  it("lab publishes only approved experiments into the certified registry", () => {
    const lab = new StrategyLab();
    const registry = new ImmutableExperimentRegistry();
    const spec = makeSpec();
    const exp = lab.createExperiment(
      { spec, provenance: provenance(spec), hypothesis: "h", createdAt: NOW, results: { sharpe: 0.8 } },
      ai,
    );
    expect(() => lab.publishToRegistry(exp.id, registry, owner, NOW)).toThrow(/only approved/);
    lab.submitForReview(exp.id, ai, NOW);
    lab.approve(exp.id, owner, NOW);
    const record = lab.publishToRegistry(exp.id, registry, owner, NOW);
    expect(record.certified).toBe(true);
    expect(record.labExperimentId).toBe(exp.id);
    expect(registry.verifyChain().valid).toBe(true);
  });
});
