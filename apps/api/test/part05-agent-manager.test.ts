import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { InferenceCacheEngine } from "../src/modules/agent-manager/cache-engine.js";

const TEST_SECRET = "part05-agent-manager-secret-32-chars-min-3333";

describe("Part 05: Universal AI Agent Manager — Routing, Caching, Circuit Breaker, 100x Concurrency & Journeys", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      await closers.pop()?.();
    }
  });

  async function startApp() {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const config = loadConfig({
      NODE_ENV: "test",
      PORT: "0",
      LOG_LEVEL: "error",
      TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET,
      TRINITY_PREPAID_ONLY: "true",
    });
    const logger = createLogger("error", () => {});
    const app = buildApiApplication({ config, db, logger });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    const address = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;
    closers.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });
    return { baseUrl, services: app.services };
  }

  it("proves 100 concurrent paid requests cannot overspend the USD $5/day (500c) shared budget (Section 92)", async () => {
    const { services } = await startApp();
    const { workspace } = await services.workspaces.createWorkspace({
      slug: "hundred-conc",
      name: "100x Concurrency WS",
      ownerUserId: "owner-1",
    });
    await services.financial.setPolicy({
      workspaceId: workspace.id,
      prepaidOnly: true,
      dailyCapCents: 500,
      weeklyCapCents: 2000,
      monthlyCapCents: 5000,
    });

    await services.agentManager.registerModel({
      canonicalModelId: "neokens:claude-sonnet-4",
      provider: "neokens",
      providerModelId: "claude-sonnet-4",
      routeCombo: "trinity-claude-strategic",
      billingCategory: "prepaid_credits",
      contextWindow: 200000,
      supportsTools: true,
      supportsStructuredOutput: true,
      supportsVision: true,
      maxPrivacyTier: "confidential",
      commercialEligible: true,
      estimatedCostCentsPerCall: 50,
      healthStatus: "healthy",
    });

    const results = await Promise.allSettled(
      Array.from({ length: 100 }, (_, i) =>
        services.agentManager.selectRoute({
          requestId: `req-100-${i}`,
          workspaceId: workspace.id,
          actorUserId: "owner-1",
          agentId: "agent-apex-omni",
          operatingMode: "BALANCED",
          requestedCapability: "strategic_planning",
          privacyTier: "internal",
          maxCostCents: 50,
          prepaidWalletVerified: true,
        }),
      ),
    );
    const succeeded = results.filter((r) => r.status === "fulfilled");
    const blocked = results.filter((r) => r.status === "rejected");

    expect(succeeded).toHaveLength(10); // Exactly 10 * 50c = 500c cap!
    expect(blocked).toHaveLength(90);
  });

  it("enforces FREE_ONLY, unknown-billing block, confidential privacy gate, circuit breaker failover & Claude strategy", async () => {
    const { baseUrl, services } = await startApp();
    const owner = "owner-daniela";
    const token = services.auth.signToken(owner);
    const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "agent-mgr-hq", name: "Agent Manager HQ" }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };
    const workspaceId = workspace.id;

    await services.financial.setPolicy({
      workspaceId,
      prepaidOnly: true,
      dailyCapCents: 500,
      weeklyCapCents: 2000,
      monthlyCapCents: 5000,
    });

    // Register 3 models: unknown billing (must be blocked), free OmniRoute, paid Claude Sonnet via Neokens
    await fetch(`${baseUrl}/v1/agent-manager/models`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        canonicalModelId: "mystery:unknown",
        provider: "mystery",
        providerModelId: "m1",
        routeCombo: "trinity-free-fast",
        billingCategory: "unknown",
        contextWindow: 32000,
        maxPrivacyTier: "public",
        commercialEligible: true,
        estimatedCostCentsPerCall: 0,
      }),
    });
    await fetch(`${baseUrl}/v1/agent-manager/models`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        canonicalModelId: "omniroute:gemini-free",
        provider: "omniroute",
        providerModelId: "gemini-2.5-flash-free",
        routeCombo: "trinity-free-fast",
        billingCategory: "free_quota",
        contextWindow: 128000,
        supportsTools: true,
        supportsStructuredOutput: true,
        maxPrivacyTier: "internal",
        commercialEligible: true,
        estimatedCostCentsPerCall: 0,
      }),
    });
    await fetch(`${baseUrl}/v1/agent-manager/models`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        canonicalModelId: "neokens:claude-sonnet-4",
        provider: "neokens",
        providerModelId: "claude-sonnet-4",
        routeCombo: "trinity-claude-strategic",
        billingCategory: "prepaid_credits",
        contextWindow: 200000,
        supportsTools: true,
        supportsStructuredOutput: true,
        maxPrivacyTier: "confidential",
        commercialEligible: true,
        estimatedCostCentsPerCall: 25,
      }),
    });

    // Journey A: FREE_ONLY selects verified OmniRoute free model (never unknown or paid)
    const freeRes = await fetch(`${baseUrl}/v1/agent-manager/route`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        requestId: "j-a-1",
        workspaceId,
        agentId: "agent-apex-omni",
        operatingMode: "FREE_ONLY",
        requestedCapability: "extraction",
        privacyTier: "internal",
        maxCostCents: 0,
      }),
    });
    expect(freeRes.status).toBe(200);
    expect(((await freeRes.json()) as { decision: { selectedModelId: string } }).decision.selectedModelId).toBe(
      "omniroute:gemini-free",
    );

    // Privacy gate: confidential data in FREE_ONLY mode is blocked (cannot route to free external provider)
    const confFree = await fetch(`${baseUrl}/v1/agent-manager/route`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        requestId: "j-priv-1",
        workspaceId,
        agentId: "agent-apex-omni",
        operatingMode: "FREE_ONLY",
        requestedCapability: "strategy",
        privacyTier: "confidential",
        maxCostCents: 0,
      }),
    });
    expect(confFree.status).toBe(503);

    // Journey B: Confidential strategic request routes to Claude Sonnet via Neokens with prepaid reservation
    const claudeRes = await fetch(`${baseUrl}/v1/agent-manager/route`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        requestId: "j-b-1",
        workspaceId,
        agentId: "agent-apex-omni",
        operatingMode: "BALANCED",
        requestedCapability: "strategic_planning",
        privacyTier: "confidential",
        maxCostCents: 50,
        prepaidWalletVerified: true,
      }),
    });
    expect(claudeRes.status).toBe(200);
    const claudeBody = (await claudeRes.json()) as {
      decision: { selectedModelId: string; reservationId: string };
    };
    expect(claudeBody.decision.selectedModelId).toBe("neokens:claude-sonnet-4");
    expect(claudeBody.decision.reservationId).toBeTruthy();

    // Circuit Breaker opens after 3 failures -> blocks omniroute:gemini-free
    services.agentManager.circuitBreaker.recordFailure("omniroute:omniroute:gemini-free", "rate_limited");
    services.agentManager.circuitBreaker.recordFailure("omniroute:omniroute:gemini-free", "rate_limited");
    services.agentManager.circuitBreaker.recordFailure("omniroute:omniroute:gemini-free", "rate_limited");
    expect(services.agentManager.circuitBreaker.isAllowed("omniroute:omniroute:gemini-free")).toBe(false);

    // Journey C: Owner-assisted ChatGPT image workflow returns waiting_for_owner
    const ownerImg = await fetch(`${baseUrl}/v1/agent-manager/images/owner-assisted`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        prompt: "Minimalist luxury product shot on matte black stone",
        dimensions: "1024x1536",
        brandRules: ["#000000", "#FF6A00"],
      }),
    });
    expect(ownerImg.status).toBe(200);
    expect(((await ownerImg.json()) as { brief: { status: string } }).brief.status).toBe(
      "waiting_for_owner",
    );

    // Dashboard telemetry reports actual routing counts
    const dashRes = await fetch(`${baseUrl}/v1/agent-manager/dashboard?workspaceId=${workspaceId}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(dashRes.status).toBe(200);
    const { dashboard } = (await dashRes.json()) as {
      dashboard: { totalDecisions: number; freeModelCalls: number; paidModelCalls: number };
    };
    expect(dashboard.totalDecisions).toBe(3);
    expect(dashboard.freeModelCalls).toBe(1);
    expect(dashboard.paidModelCalls).toBe(1);

    // Prompts, Knowledge Packs, Strategic Plan Validation & Cache Invalidation over HTTP
    const promptRes = await fetch(`${baseUrl}/v1/agent-manager/prompts`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        promptId: "apex-strategy",
        version: "1.0.0",
        workspaceId,
        agentRole: "APEX",
        purpose: "Executive strategic planning",
        systemPrompt: "Follow AGENTS.md constitution and USD $5/day prepaid limit.",
        tokenBudget: 1500,
        approvalState: "approved",
      }),
    });
    expect(promptRes.status).toBe(201);

    const packRes = await fetch(`${baseUrl}/v1/agent-manager/knowledge-packs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        packId: "finance-rules",
        version: "1.0.0",
        workspaceId,
        domain: "finance",
        content: { dailyCapCents: 500, prepaidOnly: true },
        privacyTier: "internal",
      }),
    });
    expect(packRes.status).toBe(201);

    const planRes = await fetch(`${baseUrl}/v1/agent-manager/plans/validate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        objective: "Launch first verified digital product sale",
        workspaceId,
        deliverables: ["Landing page", "Verified Stripe checkout"],
        tasks: [
          {
            taskId: "t1",
            title: "Verify offer copy",
            suggestedTier: "trinity-free-fast",
            dependencies: [],
          },
        ],
        budgetCapCents: 100,
        stopConditions: ["budget_cap_reached"],
        acceptanceCriteria: ["SENTINEL inspection passed"],
      }),
    });
    expect(planRes.status).toBe(200);

    const invRes = await fetch(`${baseUrl}/v1/agent-manager/cache/invalidate`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId }),
    });
    expect(invRes.status).toBe(200);

    // Reconcile paid Claude routing decision & commit actual cost
    const recRes = await fetch(`${baseUrl}/v1/agent-manager/reconcile`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        decisionId: (claudeBody as unknown as { decision: { decisionId: string } }).decision
          .decisionId,
        actualCostCents: 18,
        latencyMs: 420,
        outcome: "succeeded",
        reservationId: claudeBody.decision.reservationId,
      }),
    });
    expect(recRes.status).toBe(200);
    expect(
      ((await recRes.json()) as { reconciliation: { actualCostCents: number } }).reconciliation
        .actualCostCents,
    ).toBe(18);

    // Hermes session list + close + block resuming closed session (409)
    const sesCreate = await fetch(`${baseUrl}/v1/hermes/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId, agentRole: "APEX" }),
    });
    const { session } = (await sesCreate.json()) as { session: { id: string } };

    const sesList = await fetch(`${baseUrl}/v1/hermes/sessions?workspaceId=${workspaceId}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(sesList.status).toBe(200);
    expect(((await sesList.json()) as { sessions: unknown[] }).sessions).toHaveLength(1);

    const sesClose = await fetch(`${baseUrl}/v1/hermes/sessions/close`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId, sessionId: session.id }),
    });
    expect(sesClose.status).toBe(200);

    const sesResumeClosed = await fetch(`${baseUrl}/v1/hermes/sessions/resume`, {
      method: "POST",
      headers,
      body: JSON.stringify({ sessionId: session.id, expectedWorkspaceId: workspaceId }),
    });
    expect(sesResumeClosed.status).toBe(409);
  });

  it("certifies exact cache isolation, dependency invalidation, 5-way request coalescing & break-even math (Section 93)", async () => {
    const { services } = await startApp();
    const { workspace: wsA } = await services.workspaces.createWorkspace({
      slug: "cache-a",
      name: "Cache A",
      ownerUserId: "owner-1",
    });
    const { workspace: wsB } = await services.workspaces.createWorkspace({
      slug: "cache-b",
      name: "Cache B",
      ownerUserId: "owner-1",
    });

    const keyA = InferenceCacheEngine.buildCacheKey({
      workspaceId: wsA.id,
      actorScope: "agent-apex-omni",
      routeId: "trinity-free-fast",
      promptVersion: "v1",
      dependencyVersion: "v1",
      privacyTier: "internal",
      normalizedInput: "summarize Q1 roadmap",
    });
    await services.agentManager.cache.put({
      workspaceId: wsA.id,
      cacheKey: keyA,
      routeId: "trinity-free-fast",
      dependencyVersion: "v1",
      privacyTier: "internal",
      response: { summary: "Q1 roadmap" },
      tokensSaved: 400,
    });

    // Same workspace gets hit; other workspace CANNOT read wsA cache
    expect(await services.agentManager.cache.get(wsA.id, keyA, "internal")).not.toBeNull();
    expect(await services.agentManager.cache.get(wsB.id, keyA, "internal")).toBeNull();

    // Confidential tier bypasses cache even if key matches
    expect(await services.agentManager.cache.get(wsA.id, keyA, "confidential")).toBeNull();

    // Knowledge pack update automatically invalidates workspace cache
    await services.agentManager.registerKnowledgePack({
      packId: "pack-sales",
      version: "1.0.0",
      workspaceId: wsA.id,
      actorUserId: "owner-1",
      domain: "commercial",
      content: { offer: "TRINITY TO START" },
      privacyTier: "internal",
    });
    expect(await services.agentManager.cache.get(wsA.id, keyA, "internal")).toBeNull();

    // 5-way concurrent request coalescing executes underlying call ONLY ONCE
    let executions = 0;
    const coalescedResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        services.agentManager.cache.coalesce(wsA.id, "coalesce-key-1", async () => {
          executions += 1;
          await new Promise((r) => setTimeout(r, 15));
          return { ok: true };
        }),
      ),
    );
    expect(executions).toBe(1);
    expect(coalescedResults.filter((r) => r.coalesced)).toHaveLength(4);

    // Fixed-precision prompt cache break-even math
    const worthIt = InferenceCacheEngine.analyzePromptCacheBreakEven({
      writeCostMicroCents: 125,
      readCostMicroCents: 10,
      uncachedCostMicroCents: 100,
      expectedReuseCount: 5,
    });
    expect(worthIt.shouldWriteCache).toBe(true);
    expect(worthIt.projectedNetSavingsMicroCents).toBe(335);

    const notWorthIt = InferenceCacheEngine.analyzePromptCacheBreakEven({
      writeCostMicroCents: 125,
      readCostMicroCents: 10,
      uncachedCostMicroCents: 100,
      expectedReuseCount: 1,
    });
    expect(notWorthIt.shouldWriteCache).toBe(false);
  });
});
