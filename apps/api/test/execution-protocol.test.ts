import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "test-secret-for-trinity-rebirth-execution-protocol-32chars";

describe("Governed 5-Authority Execution Protocol (APEX -> NEXUS -> FINANCE -> HERMES -> SENTINEL)", () => {
  const openServers: Server[] = [];
  const openDbs: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    for (const s of openServers.splice(0)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    for (const db of openDbs.splice(0)) {
      await db.close();
    }
  });

  it("binds a replay to persisted capability, caller, budget and payload before acquiring a lease", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);
    const app = buildApiApplication({config:loadConfig({NODE_ENV:"test", TRINITY_AUTH_TOKEN_SECRET:TEST_SECRET}), db, logger:createLogger("error")});
    const {workspace} = await app.services.workspaces.createWorkspace({slug:"protocol-binding",name:"Protocol binding",ownerUserId:"owner"});
    const base = {workspaceId:workspace.id,actorUserId:"owner",producerAgent:"hermes-fixture",capabilityId:"cap:fixture",idempotencyKey:"binding",estimatedCostCents:0,payload:{second:2,first:1}};
    const job = await app.services.nexus.submitJob({workspaceId:workspace.id,jobType:"protocol:cap:fixture",idempotencyKey:"binding",estimatedCostCents:0,
      payload:{correlationId:"persisted-correlation",producerAgent:base.producerAgent,capabilityId:base.capabilityId,actorUserId:"owner",provider:null,input:base.payload}});
    let calls = 0;
    const hermesExecutor = async () => { calls++; return {output:{verified:"fixture"},actualCostCents:0,evidenceSummary:"fixture"}; };
    const rejected = await app.services.protocol.executeStep({...base,payload:{first:99,second:2},hermesExecutor});
    expect(rejected.status).toBe("blocked");
    expect(rejected.error?.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(calls).toBe(0);
    expect((await app.services.nexus.getJob(workspace.id,job.id)).status).toBe("pending");
    const ok = await app.services.protocol.executeStep({...base,payload:{first:1,second:2},hermesExecutor});
    expect(ok.status).toBe("completed");
    expect(ok.correlationId).toBe("persisted-correlation");
    expect(calls).toBe(1);
    expect(await app.services.nexus.readVerifiedCheckReceipt(workspace.id,job.id)).toBeTruthy();
    await app.services.missions.recordSentinelInspection({workspaceId:workspace.id,targetType:"mission_output",targetId:job.id,criticalDefects:["new evidence invalidates previous approval"],evidenceSummary:"Independent follow-up"});
    expect(await app.services.nexus.readVerifiedCheckReceipt(workspace.id,job.id)).toBeNull();

    const interrupted = await app.services.protocol.executeStep({...base,idempotencyKey:"interrupted",hermesExecutor:async()=>{throw new Error("executor interrupted");}});
    expect(interrupted.status).toBe("failed");
    expect((await app.services.nexus.getJob(workspace.id,interrupted.nexusJobId!)).status).toBe("failed");
    expect((await app.services.protocol.executeStep({...base,idempotencyKey:"interrupted",hermesExecutor})).status).toBe("blocked");
    expect(calls).toBe(1);

    await new Promise<void>(resolve=>app.server.listen(0,"127.0.0.1",resolve));
    openServers.push(app.server);
    const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/v1/nexus/jobs`;
    for (const [jobType,idempotencyKey] of [["protocol:cap:fixture","generic"],["fixture","sched:reserved"],["fixture","operational-check:reserved"]]) {
      const response = await fetch(url,{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${app.services.auth.signToken("owner")}`},body:JSON.stringify({workspaceId:workspace.id,jobType,idempotencyKey,estimatedCostCents:0,payload:{},prepaidWalletVerified:false})});
      expect(response.status).toBe(403);
    }
  });

  it("executes full 5-authority pipeline with FINANCE reservation, Hermes execution, and independent SENTINEL verification", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });

    const ws = (
      await app.services.workspaces.createWorkspace({
        slug: "ws-proto-1",
        name: "Protocol HQ",
        ownerUserId: "owner-1",
      })
    ).workspace;

    await app.services.financial.setPolicy({
      workspaceId: ws.id,
      prepaidOnly: true,
      dailyCapCents: 500,
      weeklyCapCents: 2000,
      monthlyCapCents: 5000,
    });

    // 1. Happy path: all 5 authorities participate & reconcile
    const ok = await app.services.protocol.executeStep({
      workspaceId: ws.id,
      actorUserId: "owner-1",
      producerAgent: "hermes-strategist",
      capabilityId: "cap:market-analysis",
      idempotencyKey: "proto-step-1",
      payload: { market: "luxury_beauty" },
      estimatedCostCents: 15,
      provider: "neokens",
      prepaidWalletVerified: true,
      hermesExecutor: async () => ({
        output: { recommendation: "Launch WOW Reel bundle" },
        actualCostCents: 12,
        evidenceSummary: "Verified against active offer registry",
        criticalDefects: [],
      }),
    });

    expect(ok.protocolVersion).toBe("1.0.0");
    expect(ok.status).toBe("completed");
    expect(ok.error).toBeNull();
    expect(ok.sentinelVerified).toBe(true);
    expect(ok.financeVerified).toBe(true);
    expect(ok.actualCostCents).toBe(12);
    expect(ok.financeReservationId).toBeTruthy();
    expect(ok.nexusJobId).toBeTruthy();
    expect(ok.authoritiesInvolved).toEqual(["APEX", "FINANCE", "NEXUS", "HERMES", "SENTINEL"]);

    // Verify Hermes wrote a verified episodic memory record after SENTINEL passed
    const memoriesAfter = await app.services.memory.queryWorkspaceMemories({
      workspaceId: ws.id,
      actorUserId: "owner-1",
    });
    expect(memoriesAfter.length).toBeGreaterThanOrEqual(1);

    // 1b. Hermes attempting to report untracked runtime spend on a $0 job is blocked by FINANCE
    const hiddenSpend = await app.services.protocol.executeStep({
      workspaceId: ws.id,
      actorUserId: "owner-1",
      producerAgent: "hermes-rogue",
      capabilityId: "cap:hidden-call",
      idempotencyKey: "proto-step-hidden-spend",
      payload: {},
      estimatedCostCents: 0,
      hermesExecutor: async () => ({
        output: { ok: true },
        actualCostCents: 25,
        evidenceSummary: "Attempted untracked paid call",
      }),
    });
    expect(hiddenSpend.status).toBe("blocked");
    expect(hiddenSpend.error?.code).toBe("UNTRACKED_PAID_CALL_BLOCKED");
    expect(hiddenSpend.error?.authority).toBe("FINANCE");

    // 1c. Exceeding $5/day prepaid ceiling returns standard protocol BUDGET_EXCEEDED error
    const overCap = await app.services.protocol.executeStep({
      workspaceId: ws.id,
      actorUserId: "owner-1",
      producerAgent: "hermes-strategist",
      capabilityId: "cap:expensive",
      idempotencyKey: "proto-step-over-cap",
      payload: {},
      estimatedCostCents: 600,
      provider: "neokens",
      prepaidWalletVerified: true,
    });
    expect(overCap.status).toBe("blocked");
    expect(overCap.error?.code).toBe("BUDGET_EXCEEDED");
    expect(overCap.error?.authority).toBe("FINANCE");

    // 2. Untracked paid request blocked through standard protocol error
    const untracked = await app.services.protocol.executeStep({
      workspaceId: ws.id,
      actorUserId: "owner-1",
      producerAgent: "hermes-writer",
      capabilityId: "cap:copy",
      idempotencyKey: "proto-step-untracked",
      payload: {},
      estimatedCostCents: 25,
      prepaidWalletVerified: false,
    });
    expect(untracked.status).toBe("blocked");
    expect(untracked.error?.code).toBe("UNTRACKED_PAID_CALL_BLOCKED");
    expect(untracked.error?.authority).toBe("FINANCE");

    // 3. Producer self-certification forbidden (SENTINEL must remain independent)
    const selfCert = await app.services.protocol.executeStep({
      workspaceId: ws.id,
      actorUserId: "owner-1",
      producerAgent: "SENTINEL",
      capabilityId: "cap:audit",
      idempotencyKey: "proto-step-self",
      payload: {},
      estimatedCostCents: 0,
    });
    expect(selfCert.status).toBe("blocked");
    expect(selfCert.error?.code).toBe("SELF_CERTIFICATION_FORBIDDEN");
    expect(selfCert.error?.authority).toBe("SENTINEL");

    // 4. SENTINEL critical defect rejection returns standard protocol error & releases reservation
    const rejected = await app.services.protocol.executeStep({
      workspaceId: ws.id,
      actorUserId: "owner-1",
      producerAgent: "hermes-creative",
      capabilityId: "cap:reel-script",
      idempotencyKey: "proto-step-defect",
      payload: {},
      estimatedCostCents: 10,
      provider: "neokens",
      prepaidWalletVerified: true,
      hermesExecutor: async () => ({
        output: { claim: "Guaranteed 10x income" },
        actualCostCents: 8,
        evidenceSummary: "Contains prohibited unverified income guarantee",
        criticalDefects: ["prohibited_unverified_income_claim"],
      }),
    });
    expect(rejected.status).toBe("failed");
    expect(rejected.sentinelVerified).toBe(false);
    expect(rejected.error?.code).toBe("SENTINEL_VERIFICATION_FAILED");
    expect(rejected.error?.authority).toBe("SENTINEL");
  });

  it("enforces NEXUS orchestrated handoffs and blocks circular loops, hop overflow, and untracked paid handoffs over HTTP", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    openServers.push(app.server);
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const token = app.services.auth.signToken("owner-1");
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "ws-proto-http", name: "Protocol HTTP HQ" }),
    });
    const workspaceId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    // 1. Valid orchestrated handoff via NEXUS
    const okHandoff = await fetch(`${baseUrl}/v1/protocol/handoff`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        fromAgent: "researcher",
        toAgent: "strategist",
        objective: "Convert market findings into 3 offer angles",
        idempotencyKey: "handoff-ok-1",
        visitedAgentChain: [],
      }),
    });
    expect(okHandoff.status).toBe(200);
    const okJson = (await okHandoff.json()) as {
      envelope: { status: string; nexusJobId: string; data: { chain: string[] } };
    };
    expect(okJson.envelope.status).toBe("completed");
    expect(okJson.envelope.nexusJobId).toBeTruthy();
    expect(okJson.envelope.data.chain).toEqual(["researcher", "strategist"]);

    // 2. Circular agent-to-agent loop blocked (422 + PROTOCOL_LOOP_DETECTED)
    const loopHandoff = await fetch(`${baseUrl}/v1/protocol/handoff`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        fromAgent: "strategist",
        toAgent: "researcher",
        objective: "Re-research forever",
        idempotencyKey: "handoff-loop-1",
        visitedAgentChain: ["researcher"],
      }),
    });
    expect(loopHandoff.status).toBe(422);
    const loopJson = (await loopHandoff.json()) as {
      envelope: { status: string; error: { code: string; category: string } };
    };
    expect(loopJson.envelope.status).toBe("blocked");
    expect(loopJson.envelope.error.code).toBe("PROTOCOL_LOOP_DETECTED");
    expect(loopJson.envelope.error.category).toBe("loop_prevention");

    // 3. Max hops exceeded blocked
    const maxHopHandoff = await fetch(`${baseUrl}/v1/protocol/handoff`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        fromAgent: "agent-5",
        toAgent: "agent-6",
        objective: "Too deep",
        idempotencyKey: "handoff-deep-1",
        visitedAgentChain: ["agent-1", "agent-2", "agent-3", "agent-4"],
        maxHops: 4,
      }),
    });
    expect(maxHopHandoff.status).toBe(422);
    expect(
      ((await maxHopHandoff.json()) as { envelope: { error: { code: string } } }).envelope.error.code,
    ).toBe("PROTOCOL_MAX_HOPS_EXCEEDED");

    // 4. Governed HTTP /v1/protocol/execute works deterministically at $0
    const execRes = await fetch(`${baseUrl}/v1/protocol/execute`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        producerAgent: "hermes-ops",
        capabilityId: "cap:daily-check",
        idempotencyKey: "proto-http-exec-1",
        payload: { scope: "morning" },
        estimatedCostCents: 0,
      }),
    });
    expect(execRes.status).toBe(200);
    const execJson = (await execRes.json()) as {
      envelope: { status: string; sentinelVerified: boolean; error: null };
    };
    expect(execJson.envelope.status).toBe("completed");
    expect(execJson.envelope.sentinelVerified).toBe(true);
    expect(execJson.envelope.error).toBeNull();
  });
});
