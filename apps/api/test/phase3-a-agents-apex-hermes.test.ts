import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { UniversalAgentManager } from "../src/modules/agent-manager/agent-manager.js";
import { createFullAgentRegistry } from "../src/modules/agents/agent-registry.js";
import { GovernedAgentRuntime } from "../src/modules/agents/agent-runtime.js";
import { manifestToolCoverage } from "../src/modules/agents/governed-tools.js";
import { ApexExecutiveEngine } from "../src/modules/apex/apex-executive-engine.js";
import { CommerceAndFinancialLedger } from "../src/modules/commerce/commerce-ledger.js";
import { EmergencyControlsService } from "../src/modules/control/emergency-controls.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import { GovernanceService } from "../src/modules/governance/governance-service.js";
import {
  HermesRouter, hermesDispatchApprovalPayload, type HermesTransportAdapter,
} from "../src/modules/hermes/hermes-router.js";
import { SystemIntegrityEngine } from "../src/modules/integrity/integrity-engine.js";
import { ScopedMemoryService } from "../src/modules/memory/memory-service.js";
import { NexusOrchestrator } from "../src/modules/nexus/nexus-orchestrator.js";
import {
  ClaudeHttpAdapter, OpenAiCompatibleHttpAdapter,
} from "../src/modules/providers/http-adapters.js";
import {
  CanonicalModelGateway, type ModelProviderAdapter,
} from "../src/modules/providers/model-gateway.js";
import { RevenueIntelligenceEngine } from "../src/modules/revenue/revenue-engine.js";
import { ToolGateway } from "../src/modules/tools/tool-gateway.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";
import { registerGovernedTools } from "../src/modules/agents/governed-tools.js";

/**
 * PHASE3 partition A (synthetic sandbox only): fake providers/transports,
 * verified revenue remains USD 0, no live calls, no spend.
 */
describe("phase3-A agent/APEX/Hermes/model/approvals (synthetic)", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => { while (closers.length) await closers.pop()?.(); });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    closers.push(async () => db.close());
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const { workspace } = await workspaces.createWorkspace({
      slug: "phase3-a", name: "Phase3A synthetic", ownerUserId: "owner-1" });
    const financial = new FinancialGovernor(db, true);
    await financial.setPolicy({ workspaceId: workspace.id, prepaidOnly: true,
      dailyCapCents: 500, weeklyCapCents: 3500, monthlyCapCents: 15000 });
    const emergency = new EmergencyControlsService(db);
    const outbox = new EventOutboxService(db);
    const governance = new GovernanceService(db, workspaces, outbox);
    const nexus = new NexusOrchestrator(db, financial, outbox);
    const memory = new ScopedMemoryService(db, workspaces);
    return { db, workspaces, workspace, financial, emergency, outbox, governance, nexus, memory };
  }

  async function approvedApproval(
    governance: GovernanceService, workspaceId: string,
    params: { actionType: string; targetId: string; payload?: unknown; estimatedCostCents?: number },
  ): Promise<string> {
    const req = await governance.createApprovalRequest({
      workspaceId, requestedBy: "owner-1", summary: "synthetic approval",
      estimatedCostCents: params.estimatedCostCents ?? 0, ...params });
    await governance.decideApproval({ workspaceId, approvalId: req.id,
      decidedBy: "owner-1", decision: "approved", reason: "synthetic" });
    return req.id;
  }

  const freeModel = (tier: "routine" | "standard", invoke: ModelProviderAdapter["invoke"]):
    ModelProviderAdapter => ({
      provider: "synthetic-free", healthCheck: async () => ({ healthy: true }),
      listVerifiedModels: () => [{ provider: "synthetic-free", modelId: "synthetic-1", tier,
        supportsTools: true, supportsStructuredOutput: true, maxCostCentsPerCall: 0,
        catalogueVerified: true, verifiedFree: true }],
      invoke,
    });

  it("B-002 OpenAI-compatible + Claude adapters are catalog-bound and fail closed (fake fetch)", async () => {
    const catalog = [{ provider: "openai", modelId: "synthetic-oai", tier: "routine" as const,
      supportsTools: true, supportsStructuredOutput: true, maxCostCentsPerCall: 0,
      catalogueVerified: true, verifiedFree: true }];
    const openai = new OpenAiCompatibleHttpAdapter({
      baseUrl: "https://api.openai.com/v1", apiKey: "synthetic-test-key",
      verifiedModels: catalog, maxRetries: 0,
      fetchImpl: (async (url: string) => String(url).endsWith("/models")
        ? new Response(JSON.stringify({ data: [{ id: "synthetic-oai" }] }), { status: 200 })
        : new Response(JSON.stringify({ id: "r1",
            choices: [{ message: { content: "hola synthetic" } }],
            usage: { prompt_tokens: 3, completion_tokens: 2 } }), { status: 200 })) as typeof fetch,
    });
    expect(await openai.discoverModels()).toEqual(["synthetic-oai"]);
    const res = await openai.invoke({ modelId: "synthetic-oai", prompt: "hola",
      maxOutputTokens: 16, idempotencyKey: "synthetic-1" });
    expect(res.text).toBe("hola synthetic");
    expect(res.costSource).toBe("verified_free");
    await expect(openai.invoke({ modelId: "not-in-catalog", prompt: "x",
      maxOutputTokens: 16, idempotencyKey: "synthetic-2" })).rejects.toThrow(/verified catalog/);
    const unconfigured = new OpenAiCompatibleHttpAdapter({});
    expect(unconfigured.isConfigured()).toBe(false);
    await expect(unconfigured.invoke({ modelId: "synthetic-oai", prompt: "x",
      maxOutputTokens: 16, idempotencyKey: "synthetic-3" })).rejects.toThrow(/not configured/);

    const claude = new ClaudeHttpAdapter({
      baseUrl: "https://api.anthropic.com/v1", apiKey: "synthetic-test-key",
      verifiedModels: [{ ...catalog[0]!, provider: "claude", modelId: "synthetic-claude" }],
      maxRetries: 0,
      fetchImpl: (async () => new Response(JSON.stringify({ id: "r2",
        content: [{ type: "text", text: "respuesta synthetic" }],
        usage: { input_tokens: 4, output_tokens: 2 } }), { status: 200 })) as typeof fetch,
    });
    const cres = await claude.invoke({ modelId: "synthetic-claude", prompt: "hola",
      maxOutputTokens: 16, idempotencyKey: "synthetic-4" });
    expect(cres.text).toBe("respuesta synthetic");
    await expect(claude.invoke({ modelId: "ghost", prompt: "x",
      maxOutputTokens: 16, idempotencyKey: "synthetic-5" })).rejects.toThrow(/verified catalog/);
  });

  it("B-002 catalog verification fails closed on discovery failure and restores on re-verify", async () => {
    const { financial, emergency } = await setup();
    const gateway = new CanonicalModelGateway({ financial, emergency });
    let models = [{ provider: "synthetic-free", modelId: "synthetic-1", tier: "routine" as const,
      supportsTools: true, supportsStructuredOutput: true, maxCostCentsPerCall: 0,
      catalogueVerified: true, verifiedFree: true }];
    let discoveryFails = true;
    gateway.registerAdapter({
      provider: "synthetic-free", healthCheck: async () => ({ healthy: true }),
      listVerifiedModels: () => models,
      setVerifiedModels: (m) => { models = [...m]; },
      discoverModels: async () => {
        if (discoveryFails) throw new Error("synthetic discovery down");
        return ["synthetic-1"];
      },
      invoke: async () => ({ text: "ok", actualCostCents: 0, costSource: "verified_free" as const }),
    });
    const failed = await gateway.verifyCatalogAgainstDiscovery();
    expect(failed[0]?.verification).toBe("discovery_failed");
    expect(gateway.readiness().status).toBe("blocked_not_configured");
    discoveryFails = false;
    const restored = await gateway.verifyCatalogAgainstDiscovery();
    expect(restored[0]?.verification).toBe("discovery_intersected");
    expect(restored[0]?.kept).toEqual(["synthetic-1"]);
    expect(gateway.readiness().status).toBe("ready");
    expect(gateway.readiness().catalogVerification[0]?.verifiedAt).toBeTruthy();
  });

  it("B-001/C-008 runtime approval queue, deterministic binding, duplicate-run refusal", async () => {
    const { db, workspaces, workspace, financial, emergency, governance, nexus, memory } = await setup();
    const tools = new ToolGateway({ workspaces, financial, emergency, db, governance });
    registerGovernedTools(tools, { db, memory, nexus, financial });
    const gateway = new CanonicalModelGateway({ financial, emergency });
    let turn = 0;
    gateway.registerAdapter(freeModel("routine", async () => {
      turn += 1;
      return turn === 1
        ? { text: '{"type":"tool","toolId":"memory.store","input":{"content":"synthetic note"}}',
            actualCostCents: 0, costSource: "verified_free" as const }
        : { text: '{"type":"final","text":"done synthetic"}',
            actualCostCents: 0, costSource: "verified_free" as const };
    }));
    const runtime = new GovernedAgentRuntime({
      agents: createFullAgentRegistry(), tools, gateway, db, workspaces });
    // Without approval the side-effecting tool blocks the run.
    const blocked = await runtime.run({ agentId: "agent-trinity-personal",
      workspaceId: workspace.id, actorUserId: "owner-1",
      objective: "store synthetic", idempotencyKey: "run-no-approval" });
    expect(blocked.status).toBe("blocked");
    expect(blocked.finalText).toMatch(/approval/i);
    // With a payload-bound single-use approval it completes.
    turn = 0;
    const approvalId = await approvedApproval(governance, workspace.id, {
      actionType: "tool:memory.store", targetId: "run-approved:memory.store",
      payload: { content: "synthetic note", category: "semantic" } });
    const run = await runtime.run({ agentId: "agent-trinity-personal",
      workspaceId: workspace.id, actorUserId: "owner-1",
      objective: "store synthetic", idempotencyKey: "run-approved",
      approvalIds: [approvalId] });
    expect(run.status).toBe("completed");
    expect(run.evidenceSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(run.totalCostCents).toBe(0);
    // Duplicate idempotency key refuses to re-spend/re-execute.
    const duplicate = await runtime.run({ agentId: "agent-trinity-personal",
      workspaceId: workspace.id, actorUserId: "owner-1",
      objective: "store synthetic", idempotencyKey: "run-approved",
      approvalIds: [approvalId] });
    expect(duplicate.status).toBe("blocked");
    expect(duplicate.finalText).toMatch(/Duplicate/);
  });

  it("B-004/C-008 Hermes dispatch approval gate + inbound opt-out/dedupe (fake transport)", async () => {
    const { db, workspace, governance, outbox } = await setup();
    let sends = 0;
    const transport: HermesTransportAdapter = {
      channel: "webhook", verified: true,
      send: async () => { sends += 1; return { providerMessageId: `synthetic-${sends}` }; },
    };
    const hermes = new HermesRouter(db, { transports: [transport], governance, outbox });
    await expect(hermes.dispatch({ workspaceId: workspace.id, idempotencyKey: "msg-no-approval",
      channel: "webhook", recipient: "ops@example.co", body: "hola synthetic",
      respectQuietHours: false })).rejects.toThrow(/approval/);
    expect(sends).toBe(0);
    const approvalId = await approvedApproval(governance, workspace.id, {
      actionType: "hermes.dispatch", targetId: "msg-approved",
      payload: hermesDispatchApprovalPayload({
        channel: "webhook", recipient: "ops@example.co", body: "hola synthetic" }) });
    const sent = await hermes.dispatch({ workspaceId: workspace.id, idempotencyKey: "msg-approved",
      channel: "webhook", recipient: "ops@example.co", body: "hola synthetic",
      respectQuietHours: false, approvalId, actorUserId: "owner-1" });
    expect(sent.status).toBe("sent");
    expect(sends).toBe(1);
    // Approval reuse for a new send fails (single-use).
    await expect(hermes.dispatch({ workspaceId: workspace.id, idempotencyKey: "msg-reuse",
      channel: "webhook", recipient: "ops@example.co", body: "hola synthetic",
      respectQuietHours: false, approvalId, actorUserId: "owner-1" }))
      .rejects.toThrow(/already consumed|different targetId/);
    expect(sends).toBe(1);

    const inbound = await hermes.receiveInbound({ workspaceId: workspace.id, channel: "email",
      sender: "lead@example.co", body: "Please unsubscribe me",
      externalMessageId: "synthetic-inbound-1", actorUserId: "owner-1" });
    expect(inbound.classification).toBe("opt_out");
    expect(inbound.suppressed).toBe(true);
    expect(inbound.outboxEventId).toBeTruthy();
    const dupe = await hermes.receiveInbound({ workspaceId: workspace.id, channel: "email",
      sender: "lead@example.co", body: "Please unsubscribe me",
      externalMessageId: "synthetic-inbound-1", actorUserId: "owner-1" });
    expect(dupe.deduplicated).toBe(true);
    expect(await hermes.isSuppressed(workspace.id, "email", "lead@example.co")).toBe(true);
  });

  it("B-005 APEX decision history kinds, delegation gate, model briefing fail-closed/synthetic", async () => {
    const { db, workspaces, workspace, financial, emergency, outbox, governance, nexus } = await setup();
    const commerce = new CommerceAndFinancialLedger(db, outbox);
    const manager = new UniversalAgentManager({ db, workspaces, financial, emergency });
    const integrity = new SystemIntegrityEngine({ db, workspaces, emergency,
      omniroute: { isConfigured: () => false } as never,
      neokens: { isConfigured: () => false } as never });
    const revenue = new RevenueIntelligenceEngine({ db, workspaces, outbox });
    const apexNoModel = new ApexExecutiveEngine({ db, workspaces, commerce,
      agentManager: manager, integrity, revenue, nexus, governance });
    await expect(apexNoModel.generateBriefing({ workspaceId: workspace.id,
      actorUserId: "owner-1", briefingType: "morning",
      modelNarrative: { maxCostCents: 0, prepaidWalletVerified: false,
        idempotencyKey: "synthetic-briefing-blocked" } })).rejects.toThrow(/fail-closed/);

    const gateway = new CanonicalModelGateway({ financial, emergency });
    gateway.registerAdapter(freeModel("standard", async () => ({
      text: "Resumen synthetic sin cifras inventadas; ingresos verificados USD 0.",
      actualCostCents: 0, costSource: "verified_free" as const })));
    const apex = new ApexExecutiveEngine({ db, workspaces, commerce,
      agentManager: manager, integrity, revenue, nexus, governance, modelGateway: gateway });
    const briefing = await apex.generateBriefing({ workspaceId: workspace.id,
      actorUserId: "owner-1", briefingType: "morning",
      modelNarrative: { maxCostCents: 0, prepaidWalletVerified: false,
        idempotencyKey: "synthetic-briefing-1" } });
    expect(briefing.narrativeSource).toBe("model_gateway");
    expect(briefing.verifiedFinancials.collectedRevenueCents).toBe(0);

    const cycle = await apex.runExecutiveDecisionCycle({
      workspaceId: workspace.id, actorUserId: "owner-1", enqueueTop: 1,
      candidates: [{ title: "Recover synthetic jobs", jobType: "nexus.failed_job_recovery",
        impactScore: 80, riskScore: 10, estimatedCostCents: 0, deadlineDays: 0,
        requiresApproval: false, rationale: "synthetic stale leases" }] });
    expect(cycle.enqueued).toHaveLength(1);
    const history = await apex.listDecisionHistory({
      workspaceId: workspace.id, actorUserId: "owner-1" });
    const kinds = new Set(history.map((h) => h.kind));
    expect(kinds.has("recommendation")).toBe(true);
    expect(kinds.has("proposed")).toBe(true);
    expect(kinds.has("completed")).toBe(false);
    expect(history.some((h) => h.kind === "proposed" && h.jobId === cycle.enqueued[0]?.jobId)).toBe(true);
    await expect(apex.runExecutiveDecisionCycle({ workspaceId: workspace.id, actorUserId: "owner-1", candidates: [{ title: "Invalid cost", jobType: "nexus.failed_job_recovery", impactScore: 80, riskScore: 10, estimatedCostCents: -1, deadlineDays: 0, requiresApproval: false, rationale: "invalid" }] })).rejects.toThrow(/Invalid APEX candidate/);

    const awaiting = await apex.delegateDecision({ workspaceId: workspace.id,
      actorUserId: "owner-1", title: "Synthetic delegation",
      jobType: "nexus.failed_job_recovery", assigneeAgentId: "agent-nexus-orchestrator",
      rationale: "synthetic", requiresApproval: true,
      dueAt: new Date(Date.now() - 1000).toISOString() });
    expect(awaiting.status).toBe("proposed_awaiting_approval");
    expect(awaiting.jobId).toBeNull();
    const followUps = await apex.listFollowUpsDue({
      workspaceId: workspace.id, actorUserId: "owner-1" });
    expect(followUps.some((f) => f.title === "Synthetic delegation")).toBe(true);
    const unverified = await apex.delegateDecision({ workspaceId: workspace.id,
      actorUserId: "owner-1", title: "Synthetic unverified",
      jobType: "social.publishing", assigneeAgentId: "agent-apex-omni",
      rationale: "synthetic" });
    expect(unverified.status).toBe("blocked_unverified");
  });

  it("HTTP composition: 20 agents, commercial tool coverage, runtime/model/APEX/Hermes routes (synthetic)", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error",
      TRINITY_AUTH_TOKEN_SECRET: "synthetic-test-secret-at-least-32-chars",
      TRINITY_PREPAID_ONLY: "true" });
    const app = buildApiApplication({ config, db, logger: createLogger("error", () => {}) });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    closers.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });
    const baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    const ownerToken = app.services.auth.signToken("owner-1");
    const { workspace } = await app.services.workspaces.createWorkspace({
      slug: "phase3-http", name: "Phase3 HTTP synthetic", ownerUserId: "owner-1" });
    await app.services.workspaces.addMember({ workspaceId: workspace.id,
      actorUserId: "owner-1", targetUserId: "admin-1", role: "admin" });
    const adminToken = app.services.auth.signToken("admin-1");
    const call = async (method: string, path: string, token: string, body?: unknown) => {
      const res = await fetch(`${baseUrl}${path}`, { method,
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, json: await res.json() as Record<string, never> };
    };

    // Composition coverage: every manifest tool registered except the
    // unconfigured paid Apify tool, which stays explicitly blocked.
    const coverage = manifestToolCoverage(app.services.toolGateway, app.services.agents.list());
    expect(app.services.agents.list()).toHaveLength(20);
    const blockedTools = [...new Set(coverage.flatMap((c) => c.blockedTools))];
    expect(blockedTools).toEqual(["apify.approved.run"]);

    const readiness = await call("GET",
      `/v1/agents/readiness?workspaceId=${workspace.id}`, ownerToken);
    expect(readiness.status).toBe(200);
    const modelReadiness = await call("GET",
      `/v1/model-gateway/readiness?workspaceId=${workspace.id}`, ownerToken);
    expect(modelReadiness.status).toBe(200);
    expect((modelReadiness.json as { readiness: { status: string } }).readiness.status)
      .toBe("blocked_not_configured");

    // Runtime route fails closed without a verified catalog (no fake run).
    const run = await call("POST", "/v1/agents/run", ownerToken, {
      workspaceId: workspace.id, agentId: "agent-apex-omni",
      objective: "synthetic objective", idempotencyKey: "http-run-1" });
    expect(run.status).toBe(409);
    expect((run.json as { run: { status: string } }).run.status).toBe("blocked");

    // Commercial tool approval gate at composition level.
    const prospectInput = { businessName: "Synthetic Co", domain: "synthetic.example.co",
      marketCategory: "restaurants", sourceProvenance: "synthetic_test" };
    await expect(app.services.toolGateway.invoke({
      toolId: "acquisition.prospect.upsert", workspaceId: workspace.id,
      actorUserId: "owner-1", idempotencyKey: "prospect-no-approval",
      input: prospectInput })).rejects.toThrow(/approval/);
    const approvalId = await approvedApproval(app.services.governance, workspace.id, {
      actionType: "tool:acquisition.prospect.upsert", targetId: "prospect-approved",
      payload: prospectInput });
    const invoked = await app.services.toolGateway.invoke({
      toolId: "acquisition.prospect.upsert", workspaceId: workspace.id,
      actorUserId: "owner-1", idempotencyKey: "prospect-approved",
      approvalId, input: prospectInput });
    expect((invoked.output as { canonicalDomain: string }).canonicalDomain)
      .toBe("synthetic.example.co");

    // Hermes: non-owner admin without approval blocked; owner-direct reaches
    // fail-closed transport (503), proving the gate distinction.
    const adminDispatch = await call("POST", "/v1/hermes/dispatches", adminToken, {
      workspaceId: workspace.id, idempotencyKey: "http-msg-admin", channel: "email",
      recipient: "synthetic@example.co", body: "hola synthetic", respectQuietHours: false });
    expect(adminDispatch.status).toBe(403);
    const ownerDispatch = await call("POST", "/v1/hermes/dispatches", ownerToken, {
      workspaceId: workspace.id, idempotencyKey: "http-msg-owner", channel: "email",
      recipient: "synthetic@example.co", body: "hola synthetic", respectQuietHours: false });
    expect(ownerDispatch.status).toBe(503);

    // APEX routes + Hermes inbound/session recovery.
    const cycle = await call("POST", "/v1/apex/decision-cycle", ownerToken, {
      workspaceId: workspace.id, enqueueTop: 0,
      candidates: [{ title: "Synthetic priority", jobType: "nexus.failed_job_recovery",
        impactScore: 70, riskScore: 10, estimatedCostCents: 0, deadlineDays: 1,
        requiresApproval: false, rationale: "synthetic" }] });
    expect(cycle.status).toBe(200);
    const decisions = await call("GET", `/v1/apex/decisions?workspaceId=${workspace.id}`, ownerToken);
    expect(decisions.status).toBe(200);
    expect((decisions.json as { decisions: unknown[] }).decisions.length).toBeGreaterThan(0);

    const session = await app.services.hermesSessions.createSession({
      workspaceId: workspace.id, ownerUserId: "owner-1", agentRole: "APEX" });
    await app.services.hermesSessions.checkpointSession({ sessionId: session.id,
      workspaceId: workspace.id, actorUserId: "owner-1",
      turn: { role: "owner", content: "synthetic checkpoint" } });
    await app.services.hermesSessions.pauseSession({ sessionId: session.id,
      workspaceId: workspace.id, actorUserId: "owner-1" });
    const recovered = await call("POST", "/v1/hermes/sessions/recover", ownerToken, {
      workspaceId: workspace.id, sessionId: session.id });
    expect(recovered.status).toBe(200);
    expect((recovered.json as { recovered: { recoveryState: string } })
      .recovered.recoveryState).toBe("resumed_with_checkpoint");
    const inbound = await call("POST", "/v1/hermes/inbound", ownerToken, {
      workspaceId: workspace.id, channel: "email", sender: "lead2@example.co",
      body: "Me interesa el precio", externalMessageId: "synthetic-http-inbound-1",
      sessionId: session.id });
    expect(inbound.status).toBe(201);
    expect((inbound.json as { receipt: { classification: string } })
      .receipt.classification).toBe("interested");
  });
});
