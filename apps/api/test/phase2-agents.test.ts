import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { PolicyBlockedError } from "../src/errors/app-error.js";
import { UniversalAgentManager } from "../src/modules/agent-manager/agent-manager.js";
import {
  AgentManifestRegistry, CORE_AGENT_MANIFESTS, createFullAgentRegistry,
} from "../src/modules/agents/agent-registry.js";
import { GovernedAgentRuntime } from "../src/modules/agents/agent-runtime.js";
import { registerGovernedTools } from "../src/modules/agents/governed-tools.js";
import { ApexExecutiveEngine, scoreApexActions } from "../src/modules/apex/apex-executive-engine.js";
import { CommerceAndFinancialLedger } from "../src/modules/commerce/commerce-ledger.js";
import { EmergencyControlsService } from "../src/modules/control/emergency-controls.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import {
  HermesRouter, WebhookHermesTransport, createHermesOutboxSink,
} from "../src/modules/hermes/hermes-router.js";
import { SystemIntegrityEngine } from "../src/modules/integrity/integrity-engine.js";
import {
  ContinuousLearningEngine, evaluateSelfImprovementProposal,
} from "../src/modules/learning/learning-engine.js";
import {
  ScopedMemoryService, chunkDocumentText, localDeterministicEmbed, cosineSimilarity,
} from "../src/modules/memory/memory-service.js";
import { NexusOrchestrator } from "../src/modules/nexus/nexus-orchestrator.js";
import {
  BLOCKED_JOB_TYPES, EXECUTABLE_JOB_TYPES, GATED_JOB_TYPES, NexusWorkerRuntime,
  SEPARATE_PATH_JOB_TYPES, buildNexusHandlers,
} from "../src/modules/nexus/worker-runtime.js";
import {
  CanonicalModelGateway, parseVerifiedModelCatalog, type ModelProviderAdapter,
} from "../src/modules/providers/model-gateway.js";
import { RevenueIntelligenceEngine } from "../src/modules/revenue/revenue-engine.js";
import { ToolGateway } from "../src/modules/tools/tool-gateway.js";
import {
  enqueueDueSchedules, executeWorkflow, scheduleCatalogStatus, workflowCatalogStatus,
} from "../src/modules/workflows/workflow-executor.js";
import { NATIVE_WORKFLOW_CATALOG } from "../src/modules/workflows/native-workflow-catalog.js";
import { CANONICAL_AUTONOMOUS_SCHEDULES } from "../src/modules/workflows/autonomous-scheduler.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("phase2 agents/model/hermes/workflows/memory", () => {
  const clients: SqliteDatabaseClient[] = [];
  const servers: Server[] = [];
  afterEach(async () => {
    while (clients.length) await clients.pop()?.close();
    while (servers.length) await new Promise<void>((r) => servers.pop()?.close(() => r()));
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const { workspace } = await workspaces.createWorkspace({
      slug: "phase2-agents", name: "Phase2", ownerUserId: "owner-1",
    });
    const financial = new FinancialGovernor(db, true);
    await financial.setPolicy({ workspaceId: workspace.id, prepaidOnly: true,
      dailyCapCents: 500, weeklyCapCents: 3500, monthlyCapCents: 15000 });
    const emergency = new EmergencyControlsService(db);
    const outbox = new EventOutboxService(db);
    const nexus = new NexusOrchestrator(db, financial, outbox);
    const memory = new ScopedMemoryService(db, workspaces);
    return { db, workspaces, workspace, financial, emergency, outbox, nexus, memory };
  }

  const freeAdapter = (invoke: ModelProviderAdapter["invoke"]): ModelProviderAdapter => ({
    provider: "freeprov",
    healthCheck: async () => ({ healthy: true }),
    listVerifiedModels: () => [{ provider: "freeprov", modelId: "free-1", tier: "routine",
      supportsTools: true, supportsStructuredOutput: true, maxCostCentsPerCall: 0,
      catalogueVerified: true, verifiedFree: true }],
    invoke,
  });

  it("B-015/B-016: every catalog workflow + schedule has a real or explicitly blocked handler", async () => {
    const { db, workspace, nexus } = await setup();
    const handlers = buildNexusHandlers(db);
    for (const w of NATIVE_WORKFLOW_CATALOG) {
      expect(handlers[w.workflowId], w.workflowId).toBeDefined();
      expect(
        EXECUTABLE_JOB_TYPES.has(w.workflowId)
        || GATED_JOB_TYPES.has(w.workflowId)
        || SEPARATE_PATH_JOB_TYPES.some((entry) => entry.jobType === w.workflowId),
      ).toBe(true);
      expect(Object.keys(BLOCKED_JOB_TYPES)).toHaveLength(0);
    }
    for (const s of CANONICAL_AUTONOMOUS_SCHEDULES) {
      expect(handlers[s.scheduleKey], s.scheduleKey).toBeDefined();
    }
    const catalog = workflowCatalogStatus();
    expect(catalog.filter((w) => w.executable).length).toBeGreaterThanOrEqual(40);
    expect(catalog.filter((w) => !w.executable).every((w) => w.blockedReason)).toBe(true);
    const schedules = scheduleCatalogStatus();
    expect(schedules.filter((s) => s.executable).length).toBeGreaterThanOrEqual(10);

    // Capability-gated workflow enqueues; its handler blocks fail-closed
    // naming the exact missing gate (no static-blocked registry remains).
    const gatedEnq = await executeWorkflow({ nexus, workspaceId: workspace.id,
      workflowId: "ghl.sync", idempotencyKey: "wf-gated" });
    expect(gatedEnq.status).toBe("enqueued");
    const runtime = new NexusWorkerRuntime({ nexus, handlers });
    const gatedOutcome = await runtime.processNextJob({ workspaceId: workspace.id, workerId: "w1" });
    expect(gatedOutcome.outcome).toBe("blocked");
    expect(gatedOutcome.reason).toBe("TRANSPORT_NOT_COMMISSIONED");
    const enq = await executeWorkflow({ nexus, workspaceId: workspace.id,
      workflowId: "finance.daily-reconciliation", idempotencyKey: "wf-fin" });
    expect(enq.status).toBe("enqueued");
    const outcome = await runtime.processNextJob({ workspaceId: workspace.id, workerId: "w1" });
    expect(outcome.outcome).toBe("completed");

    // Blocked handler job ends blocked, not fake-completed.
    await nexus.submitJob({ workspaceId: workspace.id, jobType: "social.publishing",
      idempotencyKey: "wf-social", payload: {}, estimatedCostCents: 0 });
    const blockedOutcome = await runtime.processNextJob({ workspaceId: workspace.id, workerId: "w1" });
    expect(blockedOutcome.outcome).toBe("blocked");
    expect(blockedOutcome.reason).toBe("APPROVAL_REQUIRED");

    // Schedule enqueue: customer.delivery + knowledge.freshness now executable.
    const due = await enqueueDueSchedules({ nexus, workspaceId: workspace.id,
      now: new Date("2026-12-21T20:00:00.000Z") }); // Mon 15:00 Bogota
    expect(due.blocked.every((b) => b.reason.length > 0)).toBe(true);
  });

  it("B-004/A-005: Hermes send E2E via local webhook + outbox, retry after failure, idempotent", async () => {
    const { db, workspace, outbox } = await setup();
    const received: Array<{ key: string | undefined; body: string }> = [];
    let failFirst = true;
    const server = createServer((req, res) => {
      let data = "";
      req.on("data", (c) => { data += c; });
      req.on("end", () => {
        if (failFirst) { failFirst = false; res.writeHead(500).end("{}"); return; }
        received.push({ key: req.headers["idempotency-key"] as string, body: data });
        res.writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ id: "provider-msg-1" }));
      });
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const hermes = new HermesRouter(db, {
      transports: [new WebhookHermesTransport({ url: `http://127.0.0.1:${port}/hook` })],
    });
    expect(hermes.transportStatus().find((t) => t.channel === "webhook")?.verification)
      .toBe("configured_not_live_verified");
    expect(hermes.transportStatus().find((t) => t.channel === "email")?.configured).toBe(false);

    // First attempt fails (500), bounded retry with same key succeeds.
    const sent = await hermes.dispatchWithBoundedRetry({
      workspaceId: workspace.id, idempotencyKey: "msg-1", channel: "webhook",
      recipient: "ops@example.co", body: "hola", respectQuietHours: false,
      maxAttempts: 3, sleepImpl: async () => undefined,
    });
    expect(sent.status).toBe("sent");
    expect(sent.attempts).toBe(2);
    expect(received).toHaveLength(1);
    // Idempotent replay does not resend.
    const replay = await hermes.dispatch({
      workspaceId: workspace.id, idempotencyKey: "msg-1", channel: "webhook",
      recipient: "ops@example.co", body: "hola", respectQuietHours: false,
    });
    expect(replay.status).toBe("sent");
    expect(received).toHaveLength(1);

    // Outbox -> Hermes E2E (approval required in payload).
    await outbox.enqueue({ eventId: "evt-hermes-1", workspaceId: workspace.id,
      eventType: "hermes.dispatch.requested",
      payload: { channel: "webhook", recipient: "ops@example.co", body: "via outbox",
        respectQuietHours: false, approvedByOwner: true } });
    const drained = await outbox.drain({ sink: createHermesOutboxSink(hermes) });
    expect(drained.published).toBe(1);
    expect(received).toHaveLength(2);
    // Unapproved external send is blocked by the sink.
    await outbox.enqueue({ eventId: "evt-hermes-2", workspaceId: workspace.id,
      eventType: "hermes.dispatch.requested",
      payload: { channel: "webhook", recipient: "ops@example.co", body: "no approval",
        respectQuietHours: false } });
    const drained2 = await outbox.drain({ sink: createHermesOutboxSink(hermes) });
    expect(drained2.published).toBe(0);
    expect(drained2.failed).toBe(1);
    expect(received).toHaveLength(2);
  });

  it("B-008: local deterministic embeddings (labeled), chunking, dedupe, accent folding", async () => {
    const { workspace, memory } = await setup();
    expect(cosineSimilarity(localDeterministicEmbed("ingresos por ventas"),
      localDeterministicEmbed("revenue from sales"))).toBeGreaterThan(0.1);
    const chunks = chunkDocumentText("Primera oración completa. Segunda oración aquí. ".repeat(60), 400);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.length <= 600)).toBe(true);

    const doc = "La aprobación del presupuesto comercial requiere revisión del propietario. ".repeat(10);
    const first = await memory.ingestDocument({ workspaceId: workspace.id,
      actorUserId: "owner-1", title: "Política", content: doc });
    expect(first.chunksStored).toBeGreaterThan(0);
    expect(first.deduplicated).toBe(false);
    const second = await memory.ingestDocument({ workspaceId: workspace.id,
      actorUserId: "owner-1", title: "Política", content: doc });
    expect(second.deduplicated).toBe(true);
    expect(second.chunksStored).toBe(0);

    await memory.store({ workspaceId: workspace.id, actorUserId: "owner-1",
      category: "commercial", epistemicType: "verified_fact", provenance: "test",
      confidence: 0.95, sensitivity: "internal",
      content: "Los ingresos verificados de ventas del trimestre fueron cero." });
    const local = await memory.semanticRetrieve({ workspaceId: workspace.id,
      actorUserId: "owner-1", query: "revenue sales aprobacion", allowLocalEmbedding: true });
    expect(local.length).toBeGreaterThan(0);
    expect(local[0]?.retrievalMode).toBe("local_deterministic_embedding");
    // Still fail-closed without any opt-in.
    await expect(memory.semanticRetrieve({ workspaceId: workspace.id,
      actorUserId: "owner-1", query: "revenue" })).rejects.toThrow(PolicyBlockedError);
  });

  it("B-002/B-003: catalog verification drops undiscovered models; unified routeAndExecute", async () => {
    const { db, workspaces, workspace, financial, emergency } = await setup();
    expect(() => parseVerifiedModelCatalog(
      '[{"modelId":"m","tier":"routine","maxCostCentsPerCall":5,"verifiedFree":true}]', "p"))
      .toThrow(/verifiedFree/);
    expect(() => parseVerifiedModelCatalog(
      '[{"modelId":"m","tier":"routine","maxCostCentsPerCall":0,"verifiedFree":true},'
      + '{"modelId":"m","tier":"routine","maxCostCentsPerCall":0,"verifiedFree":true}]', "p"))
      .toThrow(/duplicates/);

    const gateway = new CanonicalModelGateway({ financial, emergency });
    let models = [
      { provider: "freeprov", modelId: "free-1", tier: "routine" as const, supportsTools: true,
        supportsStructuredOutput: true, maxCostCentsPerCall: 0, catalogueVerified: true, verifiedFree: true },
      { provider: "freeprov", modelId: "ghost-9", tier: "routine" as const, supportsTools: true,
        supportsStructuredOutput: true, maxCostCentsPerCall: 0, catalogueVerified: true, verifiedFree: true },
    ];
    gateway.registerAdapter({
      provider: "freeprov", healthCheck: async () => ({ healthy: true }),
      listVerifiedModels: () => models,
      setVerifiedModels: (m) => { models = [...m]; },
      discoverModels: async () => ["free-1"],
      invoke: async () => ({ text: "respuesta", actualCostCents: 0, costSource: "verified_free" as const }),
    });
    const report = await gateway.verifyCatalogAgainstDiscovery();
    expect(report[0]?.kept).toEqual(["free-1"]);
    expect(report[0]?.dropped).toEqual(["ghost-9"]);

    const manager = new UniversalAgentManager({ db, workspaces, financial, emergency });
    manager.attachModelGateway(gateway);
    const routed = await manager.routeAndExecute({
      workspaceId: workspace.id, actorUserId: "owner-1", agentId: "agent-apex-omni",
      requestId: "route-1", operatingMode: "FREE_ONLY", tier: "routine",
      prompt: "hola", maxCostCents: 100,
    });
    expect(routed.text).toBe("respuesta");
    expect(routed.actualCostCents).toBe(0);
    // Catalog auto-synced into registry; selectRoute sees only catalog models.
    expect((await manager.listModels()).map((m) => m.canonicalModelId)).toContain("freeprov:free-1");
    const decision = await manager.selectRoute({
      requestId: "route-2", workspaceId: workspace.id, actorUserId: "owner-1",
      agentId: "agent-apex-omni", operatingMode: "FREE_ONLY",
      requestedCapability: "routine", privacyTier: "internal", maxCostCents: 0,
    });
    expect(decision.selectedModelId).toBe("freeprov:free-1");
  });

  it("B-001/B-009: governed tools cover core manifests; learning hints close the loop", async () => {
    const { db, workspaces, workspace, financial, emergency, outbox, nexus, memory } = await setup();
    const tools = new ToolGateway({ workspaces, financial, emergency, db });
    const commerce = new CommerceAndFinancialLedger(db, outbox);
    const { registered } = registerGovernedTools(tools, {
      db, memory, nexus, commerce, financial,
    });
    const coreTools = new Set(CORE_AGENT_MANIFESTS.flatMap((a) => a.toolAllowlist));
    // briefing.prepare needs APEX dep (not supplied here) — everything else covered.
    for (const toolId of coreTools) {
      if (toolId === "briefing.prepare") continue;
      expect(tools.hasTool(toolId), toolId).toBe(true);
    }
    expect(registered.length).toBeGreaterThanOrEqual(12);
    expect(createFullAgentRegistry().list()).toHaveLength(20);

    // Learning: free-text apply is refused; structured adjustment applies and
    // is consumed as a prompt hint by the agent runtime.
    const learning = new ContinuousLearningEngine({ db, workspaces, outbox });
    const freeText = await learning.recordLearning({ workspaceId: workspace.id,
      actorUserId: "owner-1", sourceDomain: "sales", outcome: "success",
      observation: "obs", lessonLearned: "lesson", proposedAction: "do better",
      touchesGovernanceOrFinance: false, evidenceRef: "ev-1" });
    await expect(learning.applyLearning({ workspaceId: workspace.id, actorUserId: "owner-1",
      learningId: freeText.id, approvedByOwner: true })).rejects.toThrow(PolicyBlockedError);
    const structured = await learning.recordLearning({ workspaceId: workspace.id,
      actorUserId: "owner-1", sourceDomain: "sales", outcome: "success",
      observation: "obs2", lessonLearned: "hint",
      proposedAction: JSON.stringify({ kind: "prompt_hint",
        value: "Prioriza leads calificados con consentimiento verificado", scope: "sales" }),
      touchesGovernanceOrFinance: false, evidenceRef: "ev-2" });
    await learning.applyLearning({ workspaceId: workspace.id, actorUserId: "owner-1",
      learningId: structured.id, approvedByOwner: true });
    const adjustments = await learning.getActiveAdjustments({
      workspaceId: workspace.id, actorUserId: "owner-1" });
    expect(adjustments).toHaveLength(1);
    expect(adjustments[0]?.kind).toBe("prompt_hint");

    const gateway = new CanonicalModelGateway({ financial, emergency });
    let seenPrompt = "";
    gateway.registerAdapter(freeAdapter(async (req) => {
      seenPrompt = req.prompt;
      return { text: '{"type":"final","text":"listo"}', actualCostCents: 0,
        costSource: "verified_free" as const };
    }));
    const runtime = new GovernedAgentRuntime({
      agents: new AgentManifestRegistry(), tools, gateway, db,
      promptHints: async (ws, actor) => (await learning.getActiveAdjustments({
        workspaceId: ws, actorUserId: actor }))
        .filter((a) => a.kind === "prompt_hint").map((a) => a.value),
    });
    const run = await runtime.run({ agentId: "agent-apex-omni", workspaceId: workspace.id,
      actorUserId: "owner-1", objective: "revisar pipeline", idempotencyKey: "run-hint" });
    expect(run.status).toBe("completed");
    expect(seenPrompt).toContain("Prioriza leads calificados");

    // Loop detection: identical tool call repeated >2 halts the run.
    const gateway2 = new CanonicalModelGateway({ financial, emergency });
    gateway2.registerAdapter(freeAdapter(async () => ({
      text: '{"type":"tool","toolId":"memory.query","input":{"query":"x"}}',
      actualCostCents: 0, costSource: "verified_free" as const })));
    const runtime2 = new GovernedAgentRuntime({
      agents: new AgentManifestRegistry(), tools, gateway: gateway2, db });
    const looped = await runtime2.run({ agentId: "agent-apex-omni", workspaceId: workspace.id,
      actorUserId: "owner-1", objective: "loop", idempotencyKey: "run-loop", maxTurns: 10 });
    expect(looped.status).toBe("blocked");
    expect(looped.finalText).toContain("Loop detected");
  });

  it("B-005/D-021: APEX scoring + enqueue gates; self-improvement guardrails", async () => {
    const { db, workspaces, workspace, financial, emergency, outbox, nexus } = await setup();
    const ranked = scoreApexActions([
      { title: "Recover jobs", jobType: "nexus.failed_job_recovery", impactScore: 80,
        riskScore: 10, estimatedCostCents: 0, deadlineDays: 0, requiresApproval: false,
        rationale: "stale leases" },
      { title: "Publish post", jobType: "social.publishing", impactScore: 90,
        riskScore: 80, estimatedCostCents: 0, deadlineDays: null, requiresApproval: true,
        rationale: "growth" },
    ]);
    expect(ranked[0]?.title).toBe("Recover jobs");
    expect(ranked[1]?.executable).toBe(false);

    const commerce = new CommerceAndFinancialLedger(db, outbox);
    const manager = new UniversalAgentManager({ db, workspaces, financial, emergency });
    const integrity = new SystemIntegrityEngine({ db, workspaces, emergency,
      omniroute: { isConfigured: () => false } as never,
      neokens: { isConfigured: () => false } as never });
    const revenue = new RevenueIntelligenceEngine({ db, workspaces, outbox });
    const apex = new ApexExecutiveEngine({ db, workspaces, commerce,
      agentManager: manager, integrity, revenue, nexus });
    const cycle = await apex.runExecutiveDecisionCycle({
      workspaceId: workspace.id, actorUserId: "owner-1",
      candidates: [
        { title: "Recover jobs", jobType: "nexus.failed_job_recovery", impactScore: 80,
          riskScore: 10, estimatedCostCents: 0, deadlineDays: 0, requiresApproval: false,
          rationale: "stale leases" },
        { title: "Publish post", jobType: "social.publishing", impactScore: 90,
          riskScore: 80, estimatedCostCents: 0, deadlineDays: null, requiresApproval: true,
          rationale: "growth" },
      ],
      enqueueTop: 2, approvedByOwner: false,
    });
    expect(cycle.narrativeSource).toBe("deterministic_real_state");
    expect(cycle.enqueued).toHaveLength(1);
    expect(cycle.skipped).toHaveLength(1);

    const blocked = evaluateSelfImprovementProposal({
      title: "t", targetRef: "x",
      evidence: { testsPassed: 10, testsFailed: 1, regressionScore: 0, maxRegressionScore: 0,
        costDeltaCentsPerDay: 0, sampleSize: 30, metricBefore: 10, metricAfter: 12,
        touchesGovernanceOrFinance: false, rollbackPlan: "revert" } });
    expect(blocked.decision).toBe("blocked_guardrails");
    expect(blocked.autoApplied).toBe(false);
    const eligible = evaluateSelfImprovementProposal({
      title: "t", targetRef: "x",
      evidence: { testsPassed: 10, testsFailed: 0, regressionScore: 0, maxRegressionScore: 0,
        costDeltaCentsPerDay: 10, sampleSize: 30, metricBefore: 10, metricAfter: 12,
        touchesGovernanceOrFinance: false, rollbackPlan: "revert" } });
    expect(eligible.decision).toBe("eligible_for_owner_approval");
    expect(eligible.liftPct).toBe(20);

    const learning = new ContinuousLearningEngine({ db, workspaces, outbox });
    expect(learning.checkRollbackTriggers({ metricBefore: 10, metricAfter: 9,
      errorRatePct: 0, maxErrorRatePct: 5, costDeltaCentsPerDay: 0 }).rollbackRecommended).toBe(true);
    const exp = await learning.createExperiment({ workspaceId: workspace.id, actorUserId: "owner-1",
      name: "e2", domain: "sales", championRef: "a", challengerRef: "b", metricName: "conv" });
    await learning.evaluateExperiment({ workspaceId: workspace.id, actorUserId: "owner-1",
      experimentId: exp.id, championScore: 10, challengerScore: 12, sampleSize: 30 });
    await expect(learning.promoteChallenger({ workspaceId: workspace.id, actorUserId: "owner-1",
      experimentId: exp.id, approvedByOwner: false, regressionScore: 0,
      maxRegressionScore: 0, costDeltaCentsPerDay: 0 })).rejects.toThrow(PolicyBlockedError);
    const promoted = await learning.promoteChallenger({ workspaceId: workspace.id,
      actorUserId: "owner-1", experimentId: exp.id, approvedByOwner: true,
      regressionScore: 0, maxRegressionScore: 0, costDeltaCentsPerDay: 10 });
    expect(promoted.promoted).toBe(true);
  });
});
