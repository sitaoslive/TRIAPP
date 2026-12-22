import { describe, expect, it, vi } from "vitest";
import {
  InMemoryRevenueRepository,
  REVENUE_TABLES,
  SqlRevenueRepository,
  persistenceState,
  type RevenueBusinessRecord,
  type RevenueEvidenceRecord,
  type RevenueOpportunityRecord,
  type RevenuePayoutRecord,
  type RevenuePortfolioEntryRecord,
  type RevenueRoyaltyRecord,
  type SqlExecutor,
} from "../src/modules/revenue-engine/revenue-persistence.js";
import {
  MarketEvidenceStore,
  capOpportunityStage,
  evidenceFreshness,
  evidenceGate,
  ingestEvidence,
  ingestLiveEvidence,
  isLiveEvidence,
  syntheticFixtureEvidence,
} from "../src/modules/revenue-engine/market-evidence.js";
import {
  assertPublicUseAllowed,
  checkAllTrinityBrands,
  checkBrandClearance,
  liveBrandLookup,
  similarityBps,
} from "../src/modules/revenue-engine/brand-clearance.js";
import { fixedClock, sequentialIdGenerator } from "../src/modules/revenue-engine/types.js";

/**
 * Layer 12 (Worker A): revenue persistence + market evidence + brand
 * clearance. Sandbox/fail-closed only: no live DB, no outbound, no spend,
 * production NO-GO, verified revenue USD 0.
 */

const NOW = "2026-12-22T12:00:00.000Z";
const clock = fixedClock(NOW);
const WS = "ws_alpha";
const WS2 = "ws_beta";

const business = (over: Partial<RevenueBusinessRecord> = {}): RevenueBusinessRecord => ({
  id: "biz_1",
  workspaceId: WS,
  businessType: "kdp_publishing",
  brandCode: "TRINITY_PRESS",
  name: "Trinity Press",
  status: "active",
  automationMode: "supervised",
  dailySpendLimitMinor: 0,
  monthlyBudgetMinor: 0,
  currency: "USD",
  snapshot: "{}",
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});
const opportunity = (over: Partial<RevenueOpportunityRecord> = {}): RevenueOpportunityRecord => ({
  id: "opp_1",
  workspaceId: WS,
  businessId: "biz_1",
  title: "Planner niche",
  scoreBps: 7000,
  decision: "candidate",
  evidence: "[]",
  scenarios: "{}",
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});
const evidenceRecord = (over: Partial<RevenueEvidenceRecord> = {}): RevenueEvidenceRecord => ({
  id: "evr_1",
  workspaceId: WS,
  opportunityId: "opp_1",
  source: "manual_research",
  retrievedAt: NOW,
  confidenceBps: 8000,
  claim: "Observed demand signal",
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});
const royalty = (over: Partial<RevenueRoyaltyRecord> = {}): RevenueRoyaltyRecord => ({
  id: "roy_1",
  workspaceId: WS,
  businessId: "biz_1",
  marketplace: "kdp",
  asin: null,
  period: "2026-12",
  units: 0,
  royaltyMinor: 0,
  currency: "USD",
  idempotencyKey: "roy-key-1",
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});
const payout = (over: Partial<RevenuePayoutRecord> = {}): RevenuePayoutRecord => ({
  id: "pay_1",
  workspaceId: WS,
  businessId: "biz_1",
  marketplace: "kdp",
  amountMinor: 0,
  currency: "USD",
  status: "pending",
  idempotencyKey: "pay-key-1",
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});
const portfolioEntry = (
  over: Partial<RevenuePortfolioEntryRecord> = {},
): RevenuePortfolioEntryRecord => ({
  id: "pf_1",
  workspaceId: WS,
  businessId: "biz_1",
  kind: "royalty",
  amountMinor: 0,
  currency: "USD",
  marketplace: "kdp",
  productRef: null,
  periodMonth: "2026-12",
  isForecast: true,
  idempotencyKey: "pf-key-1",
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

/** Capturing fake executor: records SQL+params, echoes INSERT params as a row. */
function fakeExecutor(handler?: (sql: string, params: readonly unknown[]) => Record<string, unknown>[]) {
  const calls: { sql: string; params: readonly unknown[] }[] = [];
  const executor: SqlExecutor = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (handler) return { rows: handler(sql, params) };
      if (sql.startsWith("INSERT")) {
        const table = /INSERT INTO (\w+)/.exec(sql)?.[1] ?? "";
        const spec = Object.values(REVENUE_TABLES).find((t) => t.table === table);
        const row: Record<string, unknown> = {};
        spec?.columns.forEach((col, i) => {
          row[col.column] = params[i];
        });
        return { rows: [row] };
      }
      return { rows: [] };
    },
  };
  return { executor, calls };
}

describe("persistence state honesty", () => {
  it("is not_configured without an executor, never fake success", () => {
    const state = persistenceState();
    expect(state.status).toBe("not_configured");
    expect(state.mode).toBeNull();
    expect(state.liveVerified).toBe(false);
    expect(state.productionGo).toBe(false);
    expect(state.verifiedRevenueMinor).toBe(0);
    expect(persistenceState(null).status).toBe("not_configured");
  });

  it("labels in-memory mode as sandbox and sql mode as not live verified", () => {
    expect(new InMemoryRevenueRepository(clock).mode).toBe("in_memory_sandbox");
    expect(new InMemoryRevenueRepository(clock).state().status).toBe("in_memory_sandbox");
    const { executor } = fakeExecutor();
    const sqlRepo = new SqlRevenueRepository(executor);
    expect(sqlRepo.mode).toBe("sql");
    expect(sqlRepo.state().status).toBe("configured_not_live_verified");
    expect(sqlRepo.state().liveVerified).toBe(false);
  });

  it("rejects constructing a SQL repo without an executor", () => {
    expect(() => new SqlRevenueRepository(undefined as never)).toThrow(/not_configured/);
  });
});

describe("in-memory repository semantics", () => {
  it("upserts, gets and lists all six entity kinds workspace-scoped", async () => {
    const repo = new InMemoryRevenueRepository(clock);
    await repo.upsert("business", business());
    await repo.upsert("opportunity", opportunity());
    await repo.upsert("evidence", evidenceRecord());
    await repo.upsert("royalty", royalty());
    await repo.upsert("payout", payout());
    await repo.upsert("portfolio_entry", portfolioEntry());
    expect((await repo.get("business", WS, "biz_1"))?.name).toBe("Trinity Press");
    expect(await repo.list("opportunity", WS, { businessId: "biz_1" })).toHaveLength(1);
    expect(await repo.list("evidence", WS, { opportunityId: "opp_1" })).toHaveLength(1);
    expect((await repo.list("portfolio_entry", WS))[0]?.isForecast).toBe(true);
    // Upsert updates in place.
    await repo.upsert("business", business({ name: "Renamed" }));
    expect((await repo.get("business", WS, "biz_1"))?.name).toBe("Renamed");
    expect(await repo.list("business", WS)).toHaveLength(1);
  });

  it("blocks cross-workspace reads and overwrites", async () => {
    const repo = new InMemoryRevenueRepository(clock);
    await repo.upsert("business", business());
    expect(await repo.get("business", WS2, "biz_1")).toBeNull();
    expect(await repo.list("business", WS2)).toHaveLength(0);
    await expect(repo.upsert("business", business({ workspaceId: WS2 }))).rejects.toThrow(
      /different workspace/,
    );
    expect((await repo.get("business", WS, "biz_1"))?.workspaceId).toBe(WS);
  });

  it("rejects missing workspace on every operation", async () => {
    const repo = new InMemoryRevenueRepository(clock);
    await expect(repo.get("business", "", "biz_1")).rejects.toThrow(/workspaceId is required/);
    await expect(repo.list("business", "  ")).rejects.toThrow(/workspaceId is required/);
    await expect(repo.upsert("business", business({ workspaceId: "" }))).rejects.toThrow(
      /workspaceId is required/,
    );
  });

  it("validates schema CHECK-equivalent rules", async () => {
    const repo = new InMemoryRevenueRepository(clock);
    await expect(
      repo.upsert("business", business({ status: "bogus" as never })),
    ).rejects.toThrow(/status must be one of/);
    await expect(repo.upsert("opportunity", opportunity({ scoreBps: 10_001 }))).rejects.toThrow(
      /scoreBps/,
    );
    await expect(
      repo.upsert("portfolio_entry", portfolioEntry({ periodMonth: "2026-13" })),
    ).rejects.toThrow(/periodMonth/);
    await expect(repo.upsert("royalty", royalty({ units: -1 }))).rejects.toThrow(/units/);
    await expect(repo.upsert("payout", payout({ amountMinor: 1.5 }))).rejects.toThrow(
      /amountMinor/,
    );
    await expect(repo.list("business", WS, { limit: 0 })).rejects.toThrow(/limit/);
    await expect(repo.list("business", WS, { businessId: "x" })).rejects.toThrow(/not supported/);
  });

  it("returns clones, not live references", async () => {
    const repo = new InMemoryRevenueRepository(clock);
    await repo.upsert("business", business());
    const got = await repo.get("business", WS, "biz_1");
    got!.name = "Mutated";
    expect((await repo.get("business", WS, "biz_1"))?.name).toBe("Trinity Press");
  });
});

describe("snapshot restart recovery", () => {
  it("round-trips through serialize/restore with integrity digest", async () => {
    const repo = new InMemoryRevenueRepository(clock);
    await repo.upsert("business", business());
    await repo.upsert("royalty", royalty());
    const snapshot = repo.serializeSnapshot();
    expect(snapshot.mode).toBe("in_memory_sandbox");
    expect(snapshot.integritySha256).toMatch(/^[0-9a-f]{64}$/);
    const restored = InMemoryRevenueRepository.fromSnapshot(
      JSON.parse(JSON.stringify(snapshot)) as typeof snapshot,
      clock,
    );
    expect((await restored.get("business", WS, "biz_1"))?.name).toBe("Trinity Press");
    expect(await restored.list("royalty", WS)).toHaveLength(1);
    expect(await restored.get("business", WS2, "biz_1")).toBeNull();
  });

  it("rejects a tampered snapshot and leaves existing state untouched", async () => {
    const repo = new InMemoryRevenueRepository(clock);
    await repo.upsert("business", business());
    const snapshot = repo.serializeSnapshot();
    const tampered = JSON.parse(JSON.stringify(snapshot)) as typeof snapshot;
    (tampered.entities.business[0] as RevenueBusinessRecord).name = "Forged";
    expect(() => repo.restoreSnapshot(tampered)).toThrow(/integrity check failed/);
    expect((await repo.get("business", WS, "biz_1"))?.name).toBe("Trinity Press");
    const badDigest = { ...snapshot, integritySha256: "0".repeat(64) };
    expect(() => repo.restoreSnapshot(badDigest)).toThrow(/integrity check failed/);
  });
});

describe("SQL repository (fake executor, no live DB)", () => {
  it("parameterizes upsert values and scopes the conflict guard by workspace", async () => {
    const { executor, calls } = fakeExecutor();
    const repo = new SqlRevenueRepository(executor);
    const saved = await repo.upsert("business", business());
    expect(saved.name).toBe("Trinity Press");
    const call = calls[0]!;
    expect(call.sql).toContain("INSERT INTO revenue_businesses");
    expect(call.sql).toContain("ON CONFLICT (id) DO UPDATE");
    expect(call.sql).toContain("revenue_businesses.workspace_id = EXCLUDED.workspace_id");
    expect(call.sql).not.toContain("Trinity Press");
    expect(call.params).toContain("Trinity Press");
    expect(call.params).toContain(WS);
  });

  it("treats an SQL injection string as a bound parameter, never SQL text", async () => {
    const { executor, calls } = fakeExecutor();
    const repo = new SqlRevenueRepository(executor);
    const evil = "x'; DROP TABLE revenue_businesses; --";
    await repo.upsert("business", business({ name: evil }));
    await repo.get("business", WS, evil);
    for (const call of calls) {
      expect(call.sql).not.toContain("DROP TABLE");
      expect(call.sql).not.toContain(evil);
    }
    expect(calls[0]?.params).toContain(evil);
    expect(calls[1]?.params).toEqual([WS, evil]);
    expect(calls[1]?.sql).toContain("WHERE workspace_id = $1 AND id = $2");
  });

  it("every list query carries the mandatory workspace filter", async () => {
    const { executor, calls } = fakeExecutor();
    const repo = new SqlRevenueRepository(executor);
    await repo.list("opportunity", WS, { businessId: "biz_1", limit: 10 });
    await repo.list("evidence", WS, { opportunityId: "opp_1" });
    await repo.list("payout", WS);
    for (const call of calls) {
      expect(call.sql).toContain("WHERE workspace_id = $1");
      expect(call.params[0]).toBe(WS);
    }
    expect(calls[0]?.sql).toContain("business_id = $2");
    expect(calls[0]?.params).toEqual([WS, "biz_1", 10]);
  });

  it("rejects missing workspace before touching the executor", async () => {
    const { executor, calls } = fakeExecutor();
    const repo = new SqlRevenueRepository(executor);
    await expect(repo.get("business", "", "biz_1")).rejects.toThrow(/workspaceId is required/);
    await expect(repo.list("business", "")).rejects.toThrow(/workspaceId is required/);
    expect(calls).toHaveLength(0);
  });

  it("surfaces cross-workspace upsert collision as a conflict (zero rows)", async () => {
    const { executor } = fakeExecutor(() => []);
    const repo = new SqlRevenueRepository(executor);
    await expect(repo.upsert("business", business())).rejects.toThrow(/different workspace/);
  });

  it("maps bool_int and int columns back to typed fields", async () => {
    const { executor, calls } = fakeExecutor();
    const repo = new SqlRevenueRepository(executor);
    const saved = await repo.upsert("portfolio_entry", portfolioEntry());
    expect(saved.isForecast).toBe(true);
    expect(calls[0]?.params).toContain(1); // is_forecast stored as INTEGER 1
  });
});

describe("market evidence ingestion", () => {
  const deps = { clock, ids: sequentialIdGenerator() };

  it("ingests sourced, dated manual evidence as non-synthetic", () => {
    const ev = ingestEvidence(
      {
        workspaceId: WS,
        opportunityId: "opp_1",
        source: "manual_research_note",
        sourceKind: "manual_research",
        retrievedAt: NOW,
        confidenceBps: 8000,
        claim: "Observed competitor listings",
      },
      deps,
    );
    expect(ev.synthetic).toBe(false);
    expect(ev.metrics).toBeUndefined(); // never invented/defaulted
    expect(isLiveEvidence(ev, new Date(NOW))).toBe(true);
  });

  it("rejects evidence without source or date, and future-dated evidence", () => {
    const base = {
      workspaceId: WS,
      sourceKind: "manual_research" as const,
      retrievedAt: NOW,
      confidenceBps: 8000,
      claim: "x",
    };
    expect(() => ingestEvidence({ ...base, source: "" }, deps)).toThrow(/source is required/);
    expect(() => ingestEvidence({ ...base, source: "s", retrievedAt: "" }, deps)).toThrow(
      /retrievedAt is required/,
    );
    expect(() =>
      ingestEvidence({ ...base, source: "s", retrievedAt: "2027-01-01T00:00:00Z" }, deps),
    ).toThrow(/future/);
    expect(() => ingestEvidence({ ...base, source: "s", confidenceBps: 10_001 }, deps)).toThrow(
      /confidenceBps/,
    );
    expect(() =>
      ingestEvidence({ ...base, source: "s", metrics: { searchVolume: -5 } }, deps),
    ).toThrow(/metrics\.searchVolume/);
  });

  it("forces synthetic labeling and blocks fixture masquerade", () => {
    const fixture = syntheticFixtureEvidence(
      {
        workspaceId: WS,
        opportunityId: "opp_1",
        retrievedAt: NOW,
        confidenceBps: 9900,
        claim: "Simulated demand",
        metrics: { searchVolume: 1000 },
      },
      deps,
    );
    expect(fixture.synthetic).toBe(true);
    expect(fixture.sourceKind).toBe("synthetic_fixture");
    expect(isLiveEvidence(fixture, new Date(NOW))).toBe(false);
    // Fixture-named source without the label is rejected.
    expect(() =>
      ingestEvidence(
        {
          workspaceId: WS,
          source: "synthetic_search_snapshot",
          sourceKind: "manual_research",
          retrievedAt: NOW,
          confidenceBps: 9000,
          claim: "x",
        },
        deps,
      ),
    ).toThrow(/must be labeled synthetic/);
    // Synthetic cannot claim a live/manual kind.
    expect(() =>
      ingestEvidence(
        {
          workspaceId: WS,
          source: "whatever",
          sourceKind: "manual_research",
          synthetic: true,
          retrievedAt: NOW,
          confidenceBps: 9000,
          claim: "x",
        },
        deps,
      ),
    ).toThrow(/cannot masquerade/);
    // Live-kind data cannot bypass the credential/approval gate.
    expect(() =>
      ingestEvidence(
        {
          workspaceId: WS,
          source: "dataforseo",
          sourceKind: "dataforseo",
          retrievedAt: NOW,
          confidenceBps: 9000,
          claim: "x",
        },
        deps,
      ),
    ).toThrow(/ingestLiveEvidence/);
  });
});

describe("evidence gate", () => {
  const deps = { clock, ids: sequentialIdGenerator() };
  const synthetic = () =>
    syntheticFixtureEvidence(
      {
        workspaceId: WS,
        opportunityId: "opp_1",
        retrievedAt: NOW,
        confidenceBps: 10_000,
        claim: "Simulated perfect demand",
      },
      deps,
    );
  const live = (over: { retrievedAt?: string; confidenceBps?: number } = {}) =>
    ingestEvidence(
      {
        workspaceId: WS,
        opportunityId: "opp_1",
        source: "manual_research_note",
        sourceKind: "manual_research",
        retrievedAt: over.retrievedAt ?? NOW,
        confidenceBps: over.confidenceBps ?? 8000,
        claim: "Observed signal",
      },
      deps,
    );

  it("synthetic evidence can never approve; caps at candidate", () => {
    const gate = evidenceGate([synthetic(), synthetic()], { now: new Date(NOW) });
    expect(gate.status).toBe("insufficient_live_evidence");
    expect(gate.canApprove).toBe(false);
    expect(gate.maxStage).toBe("candidate");
    expect(gate.liveCount).toBe(0);
    expect(gate.syntheticCount).toBe(2);
    const capped = capOpportunityStage("approved_eligible", gate);
    expect(capped.stage).toBe("candidate");
    expect(capped.capped).toBe(true);
  });

  it("expired and low-confidence live evidence does not count", () => {
    const stale = live({ retrievedAt: "2026-10-01T00:00:00.000Z" });
    expect(evidenceFreshness(stale, new Date(NOW))).toBe("expired");
    const gate = evidenceGate([stale, live({ confidenceBps: 1000 })], { now: new Date(NOW) });
    expect(gate.status).toBe("insufficient_live_evidence");
    expect(gate.expiredCount).toBe(1);
    expect(gate.lowConfidenceCount).toBe(1);
    expect(gate.canApprove).toBe(false);
  });

  it("fresh confident live evidence satisfies the gate; empty set does not", () => {
    const gate = evidenceGate([synthetic(), live()], { now: new Date(NOW) });
    expect(gate.status).toBe("sufficient_live_evidence");
    expect(gate.canApprove).toBe(true);
    expect(gate.maxStage).toBe("approved_eligible");
    const empty = evidenceGate([], { now: new Date(NOW) });
    expect(empty.maxStage).toBe("insufficient_evidence");
    expect(empty.canApprove).toBe(false);
    expect(empty.productionGo).toBe(false);
    expect(empty.verifiedRevenueMinor).toBe(0);
  });

  it("store is workspace-scoped and gates per opportunity", () => {
    const store = new MarketEvidenceStore();
    store.add(synthetic());
    expect(store.list(WS2)).toHaveLength(0);
    const gate = store.gateForOpportunity(WS, "opp_1", { now: new Date(NOW) });
    expect(gate.status).toBe("insufficient_live_evidence");
    expect(() => store.list("")).toThrow(/workspaceId is required/);
  });
});

describe("live evidence ingestion gate", () => {
  it("returns not_configured without credentials/approval; transport untouched", async () => {
    const transport = vi.fn(async () => ({
      source: "dataforseo",
      retrievedAt: NOW,
      confidenceBps: 9000,
      claim: "volume",
      metrics: { searchVolume: 5000 },
    }));
    const noCreds = await ingestLiveEvidence(
      { workspaceId: WS, sourceKind: "dataforseo", query: "planner" },
      { credentialsConfigured: false, approvalGranted: true, transport },
      { clock },
    );
    expect(noCreds.status).toBe("not_configured");
    expect(noCreds.transportTouched).toBe(false);
    expect(noCreds.evidence).toBeNull();
    if (noCreds.status === "not_configured") {
      expect(noCreds.missing).toContain("dataforseo_credentials");
    }
    const noApproval = await ingestLiveEvidence(
      { workspaceId: WS, sourceKind: "gsc", query: "planner" },
      { credentialsConfigured: true, approvalGranted: false, transport },
      { clock },
    );
    expect(noApproval.status).toBe("not_configured");
    expect(transport).not.toHaveBeenCalled();
  });

  it("ingests via transport only when fully gated-in, metrics as supplied", async () => {
    const transport = vi.fn(async () => ({
      source: "gsc_search_analytics",
      retrievedAt: NOW,
      confidenceBps: 8500,
      claim: "Impressions observed",
    }));
    const result = await ingestLiveEvidence(
      { workspaceId: WS, opportunityId: "opp_1", sourceKind: "gsc", query: "planner" },
      { credentialsConfigured: true, approvalGranted: true, transport },
      { clock, ids: sequentialIdGenerator() },
    );
    expect(result.status).toBe("ingested_live");
    expect(transport).toHaveBeenCalledTimes(1);
    if (result.status === "ingested_live") {
      expect(result.evidence.synthetic).toBe(false);
      expect(result.evidence.metrics).toBeUndefined(); // not invented
    }
  });
});

describe("brand clearance (fixture-only, never cleared)", () => {
  it("covers all eight Trinity brands with fixture-only verdicts", () => {
    const all = checkAllTrinityBrands();
    expect(all.map((c) => c.candidate)).toEqual([
      "Trinity Press",
      "Trinity Digital",
      "Trinity Assets",
      "Trinity Academy",
      "Trinity Automate",
      "Trinity Labs",
      "Trinity Goods",
      "Trinity Media",
    ]);
    for (const clearance of all) {
      expect(["clear_fixture_only", "conflict_found", "live_check_required"]).toContain(
        clearance.verdict,
      );
      expect(clearance.verdict).not.toBe("cleared" as never);
      expect(clearance.publicUseAllowed).toBe(false);
      expect(clearance.requiresLiveCheck).toBe(true);
      expect(clearance.requiresCounsel).toBe(true);
      expect(clearance.basis).toBe("offline_fixture_registry_only");
    }
  });

  it("finds fixture conflicts and near-matches deterministically", () => {
    expect(checkBrandClearance("TRINITY_LABS").verdict).toBe("conflict_found");
    expect(checkBrandClearance("TRINITY_ACADEMY").verdict).toBe("conflict_found");
    expect(checkBrandClearance("TRINITY_PRESS").verdict).toBe("live_check_required");
    expect(checkBrandClearance("TRINITY_DIGITAL").verdict).toBe("clear_fixture_only");
    expect(similarityBps("Trinity Labs", "Trinity Labs")).toBe(10_000);
    expect(similarityBps("Trinity Press", "Trinity Pressworks")).toBe(
      similarityBps("Trinity Press", "Trinity Pressworks"),
    );
    expect(similarityBps("Trinity Digital", "Unrelated Name")).toBeLessThan(6000);
  });

  it("labels unknown domains as live-check-required, never free", () => {
    const clearance = checkBrandClearance("TRINITY_DIGITAL");
    for (const domain of clearance.domains) {
      expect(domain.status).toBe("fixture_unknown_live_check_required");
      expect(domain.fixture).toBe(true);
    }
    const labs = checkBrandClearance("TRINITY_LABS");
    expect(labs.domains.some((d) => d.status === "fixture_taken")).toBe(true);
  });

  it("blocks public use on fixture-only clearance; requires live + counsel", () => {
    const clear = checkBrandClearance("TRINITY_DIGITAL");
    expect(clear.verdict).toBe("clear_fixture_only");
    expect(() =>
      assertPublicUseAllowed(clear, { liveCheckCompleted: false, counselApproved: false }),
    ).toThrow(/fixture-only clearance.*never sufficient/);
    expect(() =>
      assertPublicUseAllowed(clear, { liveCheckCompleted: true, counselApproved: false }),
    ).toThrow(/counsel review/);
    expect(
      assertPublicUseAllowed(clear, { liveCheckCompleted: true, counselApproved: true }),
    ).toEqual({ publicUseAllowed: true, candidate: "Trinity Digital" });
    const conflict = checkBrandClearance("TRINITY_LABS");
    expect(() =>
      assertPublicUseAllowed(conflict, { liveCheckCompleted: true, counselApproved: true }),
    ).toThrow(/conflict_found/);
  });

  it("live lookup is gated not_configured; transport untouched", async () => {
    const transport = vi.fn(async () => ({ verdict: "no_conflicts", detail: "x" }));
    const result = await liveBrandLookup("TRINITY_PRESS", {
      credentialsConfigured: false,
      approvalGranted: false,
      transport,
    });
    expect(result.status).toBe("not_configured");
    expect(result.transportTouched).toBe(false);
    expect(result.publicUseAllowed).toBe(false);
    expect(transport).not.toHaveBeenCalled();
    const live = await liveBrandLookup("TRINITY_PRESS", {
      credentialsConfigured: true,
      approvalGranted: true,
      transport,
    });
    expect(live.status).toBe("live_result_received_requires_counsel");
    expect(live.publicUseAllowed).toBe(false); // counsel still required
  });
});
