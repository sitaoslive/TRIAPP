import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { PolicyBlockedError } from "../src/errors/app-error.js";
import { AgentManifestRegistry } from "../src/modules/agents/agent-registry.js";
import { GovernedAgentRuntime } from "../src/modules/agents/agent-runtime.js";
import { EmergencyControlsService } from "../src/modules/control/emergency-controls.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import { HermesSessionService } from "../src/modules/hermes/hermes-session-service.js";
import { WebhookHermesTransport } from "../src/modules/hermes/hermes-router.js";
import { ContinuousLearningEngine } from "../src/modules/learning/learning-engine.js";
import { ScopedMemoryService } from "../src/modules/memory/memory-service.js";
import { NexusOrchestrator } from "../src/modules/nexus/nexus-orchestrator.js";
import { BlockedJobError, NexusWorkerRuntime, buildNexusHandlers } from "../src/modules/nexus/worker-runtime.js";
import { fetchWithBoundedRetry } from "../src/modules/providers/http-adapters.js";
import {
  CanonicalModelGateway, parseVerifiedModelCatalog, type ModelProviderAdapter,
} from "../src/modules/providers/model-gateway.js";
import { ToolGateway } from "../src/modules/tools/tool-gateway.js";
import {
  enqueueDueSchedules, isCronDue, runSandboxScenario, workflowCatalogStatus,
} from "../src/modules/workflows/workflow-executor.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("remediation-b worker/outbox/hermes/agents/model-gateway/memory/workflows", () => {
  const clients: SqliteDatabaseClient[] = [];
  afterEach(async () => { while (clients.length) await clients.pop()?.close(); });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const { workspace } = await workspaces.createWorkspace({
      slug: "rem-b", name: "Rem B", ownerUserId: "owner-1",
    });
    const financial = new FinancialGovernor(db, true);
    await financial.setPolicy({ workspaceId: workspace.id, prepaidOnly: true,
      dailyCapCents: 500, weeklyCapCents: 3500, monthlyCapCents: 15000 });
    const emergency = new EmergencyControlsService(db);
    const outbox = new EventOutboxService(db);
    const nexus = new NexusOrchestrator(db, financial, outbox);
    return { db, workspaces, workspace, financial, emergency, outbox, nexus };
  }

  it("model gateway: free-first, fallback, conservative cost, fail-closed empty catalog", async () => {
    const { workspace, financial, emergency } = await setup();
    const gateway = new CanonicalModelGateway({ financial, emergency });
    await expect(gateway.execute({ workspaceId: workspace.id, idempotencyKey: "x1",
      tier: "routine", maxCostCents: 0, maxOutputTokens: 10, prompt: "hi",
      prepaidWalletVerified: false })).rejects.toThrow(PolicyBlockedError);

    const failingFree: ModelProviderAdapter = {
      provider: "freeprov",
      healthCheck: async () => ({ healthy: true }),
      listVerifiedModels: () => [{ provider: "freeprov", modelId: "free-1", tier: "routine",
        supportsTools: true, supportsStructuredOutput: true, maxCostCentsPerCall: 0,
        catalogueVerified: true, verifiedFree: true }],
      invoke: async () => { throw new Error("upstream down"); },
    };
    const paid: ModelProviderAdapter = {
      provider: "paidprov",
      healthCheck: async () => ({ healthy: true }),
      listVerifiedModels: () => [{ provider: "paidprov", modelId: "paid-1", tier: "routine",
        supportsTools: true, supportsStructuredOutput: true, maxCostCentsPerCall: 7,
        catalogueVerified: true }],
      // No costSource / zero cost -> conservative estimate, never silent 0.
      invoke: async () => ({ text: "ok", actualCostCents: 0 }),
    };
    gateway.registerAdapter(paid);
    gateway.registerAdapter(failingFree);
    const res = await gateway.execute({ workspaceId: workspace.id, idempotencyKey: "x2",
      tier: "routine", maxCostCents: 10, maxOutputTokens: 10, prompt: "hi",
      prepaidWalletVerified: true });
    expect(res.provider).toBe("paidprov");
    expect(res.actualCostCents).toBe(7);
    expect(res.costSource).toBe("conservative_estimate");
    expect(res.attempts.map((a) => a.outcome)).toEqual(["failed", "succeeded"]);
    expect(parseVerifiedModelCatalog('[{"modelId":"m","tier":"routine","maxCostCentsPerCall":0,"verifiedFree":true}]', "p")[0]?.verifiedFree).toBe(true);
  });

  it("provider fetch retries 429 bounded", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return calls < 3
        ? new Response("slow", { status: 429, headers: { "retry-after": "0" } })
        : new Response("{}", { status: 200 });
    }) as typeof fetch;
    const res = await fetchWithBoundedRetry(fetchImpl, "http://x.test", {},
      { timeoutMs: 1000, maxRetries: 2, sleepImpl: async () => undefined });
    expect(res.status).toBe(200);
    expect(calls).toBe(3);
  });

  it("agent runtime: bounded loop, allowlisted tool, evidence; blocked without catalog", async () => {
    const { db, workspaces, workspace, financial, emergency } = await setup();
    const tools = new ToolGateway({ workspaces, financial, emergency, db });
    tools.register({
      toolId: "memory.query", description: "q", requiredRole: "viewer",
      estimatedMaxCostCents: 0, requiresApproval: false,
      inputSchema: z.object({ query: z.string() }),
      outputSchema: z.object({ answer: z.string() }),
      execute: async (input) => ({ output: { answer: `found:${input.query}` }, actualCostCents: 0 }),
    });
    const gateway = new CanonicalModelGateway({ financial, emergency });
    const runtime = new GovernedAgentRuntime({
      agents: new AgentManifestRegistry(), tools, gateway, db,
    });
    const blocked = await runtime.run({ agentId: "agent-apex-omni", workspaceId: workspace.id,
      actorUserId: "owner-1", objective: "check", idempotencyKey: "run-blocked" });
    expect(blocked.status).toBe("blocked");

    let turn = 0;
    gateway.registerAdapter({
      provider: "freeprov", healthCheck: async () => ({ healthy: true }),
      listVerifiedModels: () => [{ provider: "freeprov", modelId: "free-1", tier: "routine",
        supportsTools: true, supportsStructuredOutput: true, maxCostCentsPerCall: 0,
        catalogueVerified: true, verifiedFree: true }],
      invoke: async () => {
        turn += 1;
        return turn === 1
          ? { text: '{"type":"tool","toolId":"memory.query","input":{"query":"kpi"}}', actualCostCents: 0, costSource: "verified_free" as const }
          : { text: '{"type":"final","text":"done with evidence"}', actualCostCents: 0, costSource: "verified_free" as const };
      },
    });
    const run = await runtime.run({ agentId: "agent-apex-omni", workspaceId: workspace.id,
      actorUserId: "owner-1", objective: "check kpi", idempotencyKey: "run-1", maxTurns: 5 });
    expect(run.status).toBe("completed");
    expect(run.finalText).toContain("done");
    expect(run.evidence.some((e) => e.kind === "tool")).toBe(true);
    const traces = await db.query("SELECT status FROM execution_traces WHERE id = $1", [run.runId]);
    expect(traces.rows.length).toBe(1);
  });

  it("outbox drain claim/idempotency/DLQ and nexus retry/blocked handlers", async () => {
    const { db, workspace, outbox, nexus } = await setup();
    await outbox.enqueue({ eventId: "evt-1", workspaceId: workspace.id,
      eventType: "test.event", payload: { a: 1 } });
    await expect(outbox.drain({})).rejects.toThrow(PolicyBlockedError);
    const seen: string[] = [];
    const drained = await outbox.drain({ sink: async (e) => { seen.push(e.eventId); } });
    expect(drained.published).toBe(1);
    expect(seen).toEqual(["evt-1"]);
    expect((await outbox.drain({ sink: async () => undefined })).processed).toBe(0);

    const runtime = new NexusWorkerRuntime({ nexus, handlers: {
      ...buildNexusHandlers(db),
      "broken.job": async () => { throw new Error("boom"); },
      "blocked.job": async () => { throw new BlockedJobError("NOT_CONFIGURED", "no transport"); },
    } });
    await nexus.submitJob({ workspaceId: workspace.id, jobType: "broken.job",
      idempotencyKey: "broken-1", payload: {}, estimatedCostCents: 0 });
    const first = await runtime.processNextJob({ workspaceId: workspace.id, workerId: "w1" });
    expect(first.outcome).toBe("retry_scheduled");
    await nexus.submitJob({ workspaceId: workspace.id, jobType: "blocked.job",
      idempotencyKey: "blocked-1", payload: {}, estimatedCostCents: 0 });
    // broken job is backoff-delayed, so blocked job runs next
    const second = await runtime.processNextJob({ workspaceId: workspace.id, workerId: "w1" });
    expect(second.outcome).toBe("blocked");
    expect(second.reason).toBe("NOT_CONFIGURED");
  });

  it("hermes webhook transport + session checkpoint persistence", async () => {
    const { db, workspaces, workspace } = await setup();
    const transport = new WebhookHermesTransport({
      url: "http://127.0.0.1:9/hook",
      fetchImpl: (async () => new Response(JSON.stringify({ id: "msg-1" }), { status: 200 })) as typeof fetch,
    });
    expect(transport.verified).toBe(true);
    const sent = await transport.send({ workspaceId: workspace.id, recipient: "a@b.co",
      body: "hi", idempotencyKey: "k1" });
    expect(sent.providerMessageId).toBe("msg-1");

    const sessions = new HermesSessionService(db, workspaces);
    const session = await sessions.createSession({ workspaceId: workspace.id,
      ownerUserId: "owner-1", agentRole: "APEX" });
    await sessions.checkpointSession({ sessionId: session.id, workspaceId: workspace.id,
      actorUserId: "owner-1", turn: { role: "user", content: "hola" } });
    await sessions.pauseSession({ sessionId: session.id, workspaceId: workspace.id, actorUserId: "owner-1" });
    const resumed = await sessions.resumeSession({ sessionId: session.id,
      expectedWorkspaceId: workspace.id, actorUserId: "owner-1" });
    expect(resumed.status).toBe("active");
    expect((resumed.modelConfig.turns as unknown[]).length).toBe(1);
  });

  it("memory semantic fail-closed + labeled fallback, ingestion, expiration", async () => {
    const { db, workspaces, workspace } = await setup();
    const memory = new ScopedMemoryService(db, workspaces);
    await expect(memory.semanticRetrieve({ workspaceId: workspace.id,
      actorUserId: "owner-1", query: "kpi" })).rejects.toThrow(PolicyBlockedError);
    const ingested = await memory.ingestDocument({ workspaceId: workspace.id,
      actorUserId: "owner-1", title: "Doc", content: "KPI revenue verified ".repeat(50),
      expiresAt: new Date(Date.now() - 1000) });
    expect(ingested.chunksStored).toBeGreaterThan(0);
    const lexical = await memory.semanticRetrieve({ workspaceId: workspace.id,
      actorUserId: "owner-1", query: "KPI revenue", allowLexicalFallback: true });
    expect(lexical[0]?.retrievalMode).toBe("lexical_fallback");
    const expired = await memory.expireMemories({ workspaceId: workspace.id, actorUserId: "owner-1" });
    expect(expired.archivedCount).toBe(ingested.chunksStored);
  });

  it("learning apply approval-gated + rollback; workflows/sandbox honest", async () => {
    const { db, workspaces, workspace, outbox, nexus } = await setup();
    const learning = new ContinuousLearningEngine({ db, workspaces, outbox });
    const record = await learning.recordLearning({ workspaceId: workspace.id,
      actorUserId: "owner-1", sourceDomain: "sales", outcome: "success",
      observation: "obs", lessonLearned: "lesson", proposedAction: "act",
      touchesGovernanceOrFinance: false, evidenceRef: "ev-1" });
    await expect(learning.applyLearning({ workspaceId: workspace.id, actorUserId: "owner-1",
      learningId: record.id, approvedByOwner: false })).rejects.toThrow(PolicyBlockedError);
    const exp = await learning.createExperiment({ workspaceId: workspace.id, actorUserId: "owner-1",
      name: "e", domain: "sales", championRef: "a", challengerRef: "b", metricName: "conv" });
    const evaluated = await learning.evaluateExperiment({ workspaceId: workspace.id,
      actorUserId: "owner-1", experimentId: exp.id, championScore: 10,
      challengerScore: 12, sampleSize: 30 });
    expect(evaluated.winner).toBe("challenger");
    const applied = await learning.applyLearning({ workspaceId: workspace.id, actorUserId: "owner-1",
      learningId: record.id, approvedByOwner: true, experimentId: exp.id });
    expect(applied.status).toBe("applied");
    const rolled = await learning.rollbackExperiment({ workspaceId: workspace.id,
      actorUserId: "owner-1", experimentId: exp.id, approvedByOwner: true, reason: "regression" });
    expect(rolled.status).toBe("rolled_back");

    expect(isCronDue("*/5 * * * *", new Date("2026-12-20T15:00:00.000Z"))).toBe(true);
    const due = await enqueueDueSchedules({ nexus, workspaceId: workspace.id,
      now: new Date("2026-12-20T15:00:00.000Z") });
    expect(due.enqueued).toContain("worker.heartbeat");
    expect(due.blocked.some((b) => b.scheduleKey === "outbox.dispatch")).toBe(true);
    const catalog = workflowCatalogStatus();
    expect(catalog.some((w) => w.executable)).toBe(true);
    expect(catalog.filter((w) => !w.executable).every((w) => w.blockedReason)).toBe(true);
    const sandbox = runSandboxScenario({ scenarioId: "s1", visitors: 1000 });
    expect(sandbox.synthetic).toBe(true);
    expect(sandbox.revenueUsd).toBe(0);
  });
});
