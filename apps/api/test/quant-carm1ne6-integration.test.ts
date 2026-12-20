import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  UPSTREAM_BOTS, UPSTREAM_DESKS, UPSTREAM_ISOLATION_POLICY, UPSTREAM_PINNED_SHA,
  UPSTREAM_STRATEGIES, adaptUpstreamPayload, certificationMatrix,
  validateIsolationConfig, validateUpstreamUpdate,
} from "../src/modules/quant/upstream.js";
import {
  DESK_WORKFLOWS, SENTINEL_CHECKLIST, assertDeskActionAllowed,
  assertSentinelPassed, createDecisionRecord, evaluateSentinelValidation,
  mapNaturalLanguageCommand, routeDeskModel, scoreStrategy,
  validateChampionChallenger, type ModelCandidate, type SentinelCheck,
} from "../src/modules/quant/quant-desk.js";

const ai = { kind: "ai" as const, id: "apex-omni" };
const owner = { kind: "owner" as const, id: "owner-1" };
const NOW = "2026-12-20T12:00:00Z";

function validPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    strategyId: "aqr-tsmom",
    upstreamVersion: UPSTREAM_PINNED_SHA,
    generatedAt: "2026-12-20T11:00:00Z",
    dataTimestamp: "2026-12-19T21:00:00Z",
    signals: [{ symbol: "SPY", targetWeight: 0.4, direction: "long" }, { symbol: "TLT", targetWeight: 0 }],
    ...overrides,
  };
}

describe("upstream inventory 14/10/10", () => {
  it("registers 14 strategies with classifications", () => {
    expect(UPSTREAM_STRATEGIES).toHaveLength(14);
    const byClass = (c: string) => UPSTREAM_STRATEGIES.filter((s) => s.classification === c).map((s) => s.id);
    expect(byClass("standalone_strategy")).toHaveLength(10);
    expect(byClass("sizing_component")).toEqual(["thorp-kelly-sizing"]);
    expect(byClass("execution_component")).toEqual(["almgren-chriss-execution"]);
    expect(byClass("factor_component")).toEqual(["fama-french-factors"]);
    expect(byClass("signal_component")).toEqual(["bollerslev-variance-risk-premium"]);
    for (const s of UPSTREAM_STRATEGIES) {
      expect(s.originalResearchSource.length).toBeGreaterThan(10);
      expect(s.requiredData.length).toBeGreaterThan(0);
      expect(s.limitations.length).toBeGreaterThan(0);
    }
  });

  it("certification matrix: none live-certified, all results not_run", () => {
    const matrix = certificationMatrix();
    expect(matrix).toHaveLength(14);
    expect(matrix.every((m) => m.liveCertified === false)).toBe(true);
    expect(matrix.every((m) => m.backtest === "not_run" && m.outOfSample === "not_run" && m.paper === "not_run")).toBe(true);
    for (const s of UPSTREAM_STRATEGIES) {
      expect(s.backtestResult.value).toBeNull();
      expect(s.allowedModes).not.toContain("restricted_live");
    }
  });

  it("registers 10 bots, not_configured, 13F/CFTC never real-time", () => {
    expect(UPSTREAM_BOTS).toHaveLength(10);
    expect(UPSTREAM_BOTS.every((b) => b.status === "not_configured")).toBe(true);
    const f13 = UPSTREAM_BOTS.find((b) => b.id === "sec-13f-tracker")!;
    const cftc = UPSTREAM_BOTS.find((b) => b.id === "cftc-hedge-fund-positioning")!;
    expect(f13.realTime).toBe(false);
    expect(f13.reportingDelay).toMatch(/45 days/);
    expect(cftc.realTime).toBe(false);
    for (const b of UPSTREAM_BOTS) {
      expect(b.cachePolicy).toBeTruthy();
      expect(b.rateLimitPolicy).toMatch(/impersonation/);
      expect(b.failureRecoveryPolicy).toMatch(/never fabricate/);
    }
  });

  it("registers 10 desks mapped, never official integrations", () => {
    expect(UPSTREAM_DESKS).toHaveLength(10);
    for (const d of UPSTREAM_DESKS) {
      expect(d.officialIntegration).toBe(false);
      expect(d.partnership).toBe(false);
      expect(d.impersonationProhibited).toBe(true);
      expect(d.trinityCapability.length).toBeGreaterThan(10);
    }
    expect(UPSTREAM_DESKS.map((d) => d.id)).toContain("microsoft-alpha-factory");
    expect(UPSTREAM_DESKS.map((d) => d.id)).toContain("head-of-desk");
  });
});

describe("adapter", () => {
  it("converts a valid supplied payload with provenance, paper only", () => {
    const out = adaptUpstreamPayload(validPayload(), { now: NOW });
    expect(out.mode).toBe("paper");
    expect(out.liveOrderAuthorized).toBe(false);
    expect(out.signals).toHaveLength(2);
    expect(out.signals[0]).toMatchObject({ symbol: "SPY", direction: "long", strategyId: "aqr-tsmom" });
    expect(out.provenance.upstreamVersion).toBe(UPSTREAM_PINNED_SHA);
  });

  it("rejects malformed payloads", () => {
    expect(() => adaptUpstreamPayload(null, { now: NOW })).toThrow(/object/);
    expect(() => adaptUpstreamPayload(validPayload({ signals: [] }), { now: NOW })).toThrow(/non-empty/);
    expect(() => adaptUpstreamPayload(validPayload({ signals: [{ symbol: "SPY", targetWeight: 2 }] }), { now: NOW })).toThrow(/targetWeight/);
    expect(() => adaptUpstreamPayload(validPayload({ strategyId: "nope" }), { now: NOW })).toThrow(/unknown/);
    expect(() => adaptUpstreamPayload(validPayload({ upstreamVersion: "deadbeef" }), { now: NOW })).toThrow(/pinned SHA/);
  });

  it("rejects stale, future and look-ahead payloads", () => {
    expect(() => adaptUpstreamPayload(validPayload({ dataTimestamp: "2026-12-01T00:00:00Z" }), { now: NOW })).toThrow(/stale/);
    expect(() => adaptUpstreamPayload(validPayload({ generatedAt: "2026-12-21T00:00:00Z" }), { now: NOW })).toThrow(/future/);
    expect(() => adaptUpstreamPayload(validPayload({ dataTimestamp: "2026-12-20T11:30:00Z" }), { now: NOW })).toThrow(/look-ahead/);
  });

  it("rejects live-order-shaped payloads", () => {
    expect(() => adaptUpstreamPayload(validPayload({ mode: "restricted_live" }), { now: NOW })).toThrow(/live/);
    expect(() => adaptUpstreamPayload(validPayload({ signals: [{ symbol: "SPY", targetWeight: 0.5, quantity: 10, side: "buy" }] }), { now: NOW })).toThrow(/order-shaped/);
    expect(() => adaptUpstreamPayload(validPayload({ broker: "x" }), { now: NOW })).toThrow(/order\/credential-shaped/);
    expect(() => adaptUpstreamPayload(validPayload({ nested: { apiKey: "x" } }), { now: NOW })).toThrow(/order\/credential-shaped/);
  });
});

describe("isolation and update control", () => {
  it("accepts the policy and rejects credential/production grants", () => {
    expect(validateIsolationConfig({ ...UPSTREAM_ISOLATION_POLICY })).toEqual({ ok: true });
    expect(() => validateIsolationConfig({ ...UPSTREAM_ISOLATION_POLICY, productionCredentials: true })).toThrow(/productionCredentials/);
    expect(() => validateIsolationConfig({ ...UPSTREAM_ISOLATION_POLICY, liveBrokerAccess: true })).toThrow(/liveBrokerAccess/);
    expect(() => validateIsolationConfig({ ...UPSTREAM_ISOLATION_POLICY, unrestrictedShell: true })).toThrow(/unrestrictedShell/);
    expect(() => validateIsolationConfig({ ...UPSTREAM_ISOLATION_POLICY, auditLogging: false })).toThrow(/auditLogging/);
  });

  it("upstream updates need review + owner, never auto-deploy", () => {
    const sha = "a".repeat(40);
    expect(() => validateUpstreamUpdate({ proposedSha: sha, ownerApproved: true, autoDeploy: true, reviewRecordId: "r1" })).toThrow(/auto-deploy/);
    expect(() => validateUpstreamUpdate({ proposedSha: sha, ownerApproved: true, autoDeploy: false })).toThrow(/review/);
    expect(() => validateUpstreamUpdate({ proposedSha: sha, ownerApproved: false, autoDeploy: false, reviewRecordId: "r1" })).toThrow(/owner/);
    expect(validateUpstreamUpdate({ proposedSha: sha, ownerApproved: true, autoDeploy: false, reviewRecordId: "r1" }).toSha).toBe(sha);
  });
});

describe("quant desk", () => {
  it("defines daily/weekly/monthly APEX workflows with calendar + cost fields", () => {
    expect(DESK_WORKFLOWS.map((w) => w.cadence)).toEqual(["daily", "weekly", "monthly"]);
    for (const w of DESK_WORKFLOWS) {
      expect(w.coordinator).toBe("APEX");
      expect(w.checkpoints.length).toBeGreaterThan(0);
      for (const s of w.steps) {
        expect(s.marketCalendar).toMatch(/calendar|holiday/i);
        expect(s.costMinimization.length).toBeGreaterThan(5);
      }
    }
    expect(DESK_WORKFLOWS[0]!.steps.map((s) => s.id)).toContain("reconciliation");
    expect(DESK_WORKFLOWS[2]!.steps.map((s) => s.id)).toContain("certification-review");
  });

  it("decision records require evidence; AI cannot record owner approval", () => {
    const base = {
      workflowId: "quant-daily", checkpoint: "risk-check-pass", decision: "proceed paper",
      rationale: "limits ok", evidenceRefs: ["report:2026-12-20"], decidedAt: NOW,
    };
    expect(createDecisionRecord({ ...base, decidedBy: ai, kind: "recommendation" }).id).toMatch(/^desk-/);
    expect(() => createDecisionRecord({ ...base, evidenceRefs: [], decidedBy: ai, kind: "recommendation" })).toThrow(/evidence/);
    expect(() => createDecisionRecord({ ...base, decidedBy: ai, kind: "owner_approval" })).toThrow(/only the owner/);
    expect(createDecisionRecord({ ...base, decidedBy: owner, kind: "owner_approval" }).kind).toBe("owner_approval");
  });

  it("OmniRoute: free first, NeoKens cap, no broker access, untested not claimed", () => {
    const free: ModelCandidate = { id: "free-1", tier: "verified_free", capabilityScore: 0.7, reliabilityScore: 0.8, contextTokens: 128000, costPerCallUsd: 0, compatibility: "verified", brokerCredentialAccess: false };
    const paid: ModelCandidate = { id: "nk-1", tier: "neokens_paid", capabilityScore: 0.99, reliabilityScore: 0.99, contextTokens: 200000, costPerCallUsd: 1, compatibility: "verified", brokerCredentialAccess: false };
    expect(routeDeskModel([paid, free], { spentTodayUsd: 0 }).model.id).toBe("free-1");
    expect(() => routeDeskModel([paid], { spentTodayUsd: 4.5 })).toThrow(/no eligible/);
    expect(routeDeskModel([paid], { spentTodayUsd: 4 }).projectedSpendTodayUsd).toBe(5);
    expect(() => routeDeskModel([{ ...free, brokerCredentialAccess: true }], { spentTodayUsd: 0 })).toThrow(/broker/);
    const untested = { ...free, id: "u-1", compatibility: "untested" as const };
    expect(() => routeDeskModel([untested], { spentTodayUsd: 0 })).toThrow(/no eligible/);
    expect(routeDeskModel([untested], { spentTodayUsd: 0, allowUntestedForTest: true }).compatibilityClaim).toBe("untested");
  });

  it("scoring recommends only; challengers isolated paper; AI live-switch rejected", () => {
    const inputs = {
      marketConditionFit: 0.8, outOfSamplePerformance: 0.7, paperPerformance: 0.6,
      drawdownControl: 0.9, volatilityControl: 0.8, costEfficiency: 0.7, liquidity: 0.9,
      lowCorrelation: 0.5, parameterStability: 0.8, dataQuality: 0.9, operationalReliability: 0.9,
    };
    const rec = scoreStrategy("aqr-tsmom", inputs);
    expect(rec.score).toBeGreaterThan(0.6);
    expect(rec.action).toBe("recommend_only");
    expect(rec.liveSwitchAuthorized).toBe(false);
    expect(() => scoreStrategy("x", { ...inputs, liquidity: 2 })).toThrow(/\[0,1\]/);
    expect(validateChampionChallenger({ championId: "a", challengerIds: ["b"], challengerMode: "paper", challengersIsolated: true })).toEqual({ ok: true });
    expect(() => assertDeskActionAllowed("switch_live_strategy", ai)).toThrow(/AI cannot/);
    expect(() => assertDeskActionAllowed("modify_risk_limits", ai)).toThrow(/AI cannot/);
    expect(() => assertDeskActionAllowed("deploy_generated_code", ai)).toThrow(/AI cannot/);
    expect(() => assertDeskActionAllowed("enable_live_trading", owner)).toThrow(/disabled/);
    expect(assertDeskActionAllowed("run_backtest", ai)).toEqual({ ok: true });
  });

  it("NL mapper ES/EN; real-money and ambiguous need owner, never authorize trades", () => {
    expect(mapNaturalLanguageCommand("show quant dashboard").command).toBe("show_quant_dashboard");
    expect(mapNaturalLanguageCommand("run backtest").command).toBe("run_backtest");
    expect(mapNaturalLanguageCommand("pausar la estrategia").command).toBe("pause_strategy");
    expect(mapNaturalLanguageCommand("kill switch status").command).toBe("kill_switch_status");
    expect(mapNaturalLanguageCommand("comparar estrategias").command).toBe("compare_strategies");
    expect(mapNaturalLanguageCommand("daily quant report").command).toBe("daily_quant_report");
    expect(mapNaturalLanguageCommand("resumen de mercado").command).toBe("market_intelligence_summary");
    expect(mapNaturalLanguageCommand("paper trading status").command).toBe("paper_trading_status");
    expect(mapNaturalLanguageCommand("reporte de riesgo").command).toBe("risk_report");
    expect(mapNaturalLanguageCommand("certification status").command).toBe("certification_status");
    expect(mapNaturalLanguageCommand("start paper experiment").command).toBe("start_paper_experiment");
    const real = mapNaturalLanguageCommand("buy SPY with real money now");
    expect(real.command).toBeNull();
    expect(real.ownerApprovalRequired).toBe(true);
    expect(real.authorizesTrades).toBe(false);
    expect(mapNaturalLanguageCommand("haz algo").ownerApprovalRequired).toBe(true);
    expect(mapNaturalLanguageCommand("").ownerApprovalRequired).toBe(true);
  });

  it("SENTINEL checklist: all must pass, reproduction required, no bypass", () => {
    const allTrue = Object.fromEntries(SENTINEL_CHECKLIST.map((c) => [c, true])) as Record<SentinelCheck, boolean>;
    const ok = { strategyId: "aqr-tsmom", checks: allTrue, independentlyReproduced: true, upstreamPerformanceTrusted: false as const };
    expect(evaluateSentinelValidation(ok).passed).toBe(true);
    expect(assertSentinelPassed(ok, ai)).toEqual({ ok: true });
    const noRepro = { ...ok, independentlyReproduced: false };
    expect(evaluateSentinelValidation(noRepro).passed).toBe(false);
    expect(() => assertSentinelPassed(noRepro, owner)).toThrow(/independent reproduction/);
    const oneFail = { ...ok, checks: { ...allTrue, look_ahead: false } };
    expect(evaluateSentinelValidation(oneFail).failedChecks).toEqual(["look_ahead"]);
    expect(() => assertSentinelPassed(oneFail, owner)).toThrow(/no bypass/);
  });
});

describe("integration doc", () => {
  it("contains SHA, inventory and decision", () => {
    const doc = readFileSync(new URL("../../../docs/operations/QUANT_CARM1NE6_INTEGRATION.md", import.meta.url), "utf8");
    expect(doc).toContain(UPSTREAM_PINNED_SHA);
    expect(doc).toContain("14 strategies");
    expect(doc).toContain("86 of 101");
    expect(doc).toMatch(/Isolated adapter \+ original reimplementation/);
    expect(doc).toContain("Copyright (c) 2026 Carm1ne6");
    expect(doc).toContain("https://github.com/Carm1ne6/quant-strategies");
  });
});
