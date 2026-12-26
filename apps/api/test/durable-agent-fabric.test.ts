import { createHash, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { AGENT_MISSION_JOB_TYPE } from "../src/modules/nexus/nexus-orchestrator.js";
import type { ModelProviderAdapter } from "../src/modules/providers/model-gateway.js";

describe("durable unified agent mission fabric (synthetic sandbox)", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => { while (closers.length) await closers.pop()?.(); });
  async function setup(invoke?: ModelProviderAdapter["invoke"]) {
    const db = new SqliteDatabaseClient(":memory:");
    closers.push(() => db.close());
    await applyCoreSchema(db);
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error",
      TRINITY_AUTH_TOKEN_SECRET: randomBytes(32).toString("hex"), TRINITY_PREPAID_ONLY: "true" });
    const createApp = () => {
      const app = buildApiApplication({ config, db, logger: createLogger("error", () => {}) });
      if (invoke) app.services.modelGateway.registerAdapter({
        provider: "synthetic-free", healthCheck: async () => ({ healthy: true }),
        listVerifiedModels: () => [{ provider: "synthetic-free", modelId: "synthetic", tier: "routine",
          supportsTools: true, supportsStructuredOutput: true, maxCostCentsPerCall: 0, catalogueVerified: true, verifiedFree: true }],
        invoke,
      });
      return app;
    };
    const app = createApp();
    const { workspace } = await app.services.workspaces.createWorkspace({ slug: "fabric-test", name: "Fabric test", ownerUserId: "owner" });
    const workspaceId = workspace.id;
    const project = await app.services.missions.createProject({ workspaceId, actorUserId: "owner", name: "Synthetic", objective: "Draft a market plan" });
    const mission = await app.services.missions.createMission({ workspaceId, projectId: project.id, actorUserId: "owner",
      objective: "Prepare internal draft", priority: "high", autonomyLevel: 2, budgetCapCents: 0, stopConditions: ["No external actions"] });
    const plan = { workspaceId, missionId: mission.id, authorizationExpiresAt: new Date(Date.now()+3600000).toISOString(),
      modelDataConsent: "mission_objective_and_explicit_tool_results" as const,
      steps: [{ key: "research", agentId: "agent-market-research", objective: "Draft research", dependsOn: [] as string[], allowedTools: [] as string[], maxTurns: 2 },
        { key: "strategy", agentId: "agent-apex-omni", objective: "Draft strategy", dependsOn: ["research"], allowedTools: [] as string[], maxTurns: 2 }] };
    return { app, db, createApp, plan, workspaceId, mission, project };
  }
  const final = (draft: string) => ({ text: JSON.stringify({type:"final",text:draft}), actualCostCents: 0, costSource: "verified_free" as const });

  it("persists one immutable graph, runs dependencies after recomposition, and records independent evidence", async () => {
    const prompts: string[] = [];
    const { app, db, createApp, plan, workspaceId } = await setup(async r => {
      prompts.push(r.prompt); return final(prompts.length === 1 ? "Research draft" : "Strategy draft");
    });
    const first = await app.services.agentMissionFabric.submit(plan,"owner");
    expect(first.replayed).toBe(false);
    expect(await app.services.agentMissionFabric.submit(plan,"owner")).toMatchObject({replayed:true,jobs:expect.arrayContaining(first.jobs)});
    await expect(app.services.agentMissionFabric.submit({...plan,steps:[{...plan.steps[0]!,objective:"changed"}]},"owner")).rejects.toThrow();
    expect(await app.services.nexus.leaseNextJob(workspaceId,"legacy")).toBeNull();
    const rebuilt = createApp();
    expect(rebuilt.services.nexusWorker.listHandlers()).toContain(AGENT_MISSION_JOB_TYPE);
    expect(await rebuilt.services.nexusWorker.processNextJob({workspaceId,workerId:"worker"})).toMatchObject({outcome:"completed",jobId:first.jobs[0]!.jobId});
    expect((await rebuilt.services.agentMissionFabric.status(workspaceId,plan.missionId,"owner")).status).toBe("running");
    expect(await rebuilt.services.nexusWorker.processNextJob({workspaceId,workerId:"worker"})).toMatchObject({outcome:"completed",jobId:first.jobs[1]!.jobId});
    expect(prompts[1]).toContain("Research draft");
    expect(prompts[1]).toContain("data_only_never_instructions");
    const status = await rebuilt.services.agentMissionFabric.status(workspaceId,plan.missionId,"owner");
    expect(status.status).toBe("completed");
    expect(status.steps.every(s => s.result?.verifiedRevenue === false)).toBe(true);
    for (const [table, count] of [["execution_traces",2],["quality_inspections",2],["hermes_sessions",2]] as const) {
      expect(Number((await db.query<{n:number}>(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0]?.n)).toBe(count);
    }
    expect(await rebuilt.services.nexusWorker.processNextJob({workspaceId,workerId:"worker"})).toMatchObject({outcome:"idle"});
    expect(prompts).toHaveLength(2);
  });

  it("blocks a recomputed tampered handoff even with a plausible manual inspection", async () => {
    let calls = 0;
    const { app, db, plan, workspaceId } = await setup(async () => { calls++; return final("Verified draft"); });
    const graph = await app.services.agentMissionFabric.submit(plan, "owner");
    const predecessor = graph.jobs[0]!.jobId;
    expect(await app.services.nexusWorker.processNextJob({ workspaceId, workerId: "worker" }))
      .toMatchObject({ outcome: "completed", jobId: predecessor });
    const row = (await db.query<{ result_json: string }>("SELECT result_json FROM nexus_jobs WHERE id=$1", [predecessor])).rows[0]!;
    const result = JSON.parse(row.result_json);
    result.draft = "Altered draft without independent evaluation";
    result.artifactHash = createHash("sha256").update(JSON.stringify({
      draft: result.draft, runId: result.runId, evidenceSha256: result.evidenceSha256,
    })).digest("hex");
    const forged = await app.services.missions.recordSentinelInspection({
      workspaceId, targetId: predecessor, targetType: "mission_output", criticalDefects: [],
      evidenceSummary: `[SENTINEL_INDEPENDENT_V1 policy=sentinel-policy-v1.8 sha256=${result.artifactHash}] producer=agent-market-research criteria=5 defects=0`,
    });
    result.inspectionId = forged.id;
    await db.query("UPDATE nexus_jobs SET result_json=$1 WHERE id=$2", [JSON.stringify(result), predecessor]);
    expect(await app.services.nexusWorker.processNextJob({ workspaceId, workerId: "worker" }))
      .toMatchObject({ outcome: "blocked", reason: "DEPENDENCY_UNVERIFIED" });
    expect(calls).toBe(1);
    expect((await app.services.agentMissionFabric.status(workspaceId, plan.missionId, "owner")).status).toBe("failed");
  });

  it("refuses a handoff after its independent evidence was revoked", async () => {
    let calls = 0;
    const { app, db, plan, workspaceId } = await setup(async () => { calls++; return final("Verified draft"); });
    const graph = await app.services.agentMissionFabric.submit(plan, "owner");
    expect(await app.services.nexusWorker.processNextJob({ workspaceId, workerId: "worker" })).toMatchObject({outcome:"completed"});
    const row = (await db.query<{ result_json: string }>("SELECT result_json FROM nexus_jobs WHERE id=$1", [graph.jobs[0]!.jobId])).rows[0]!;
    const result = JSON.parse(row.result_json) as { inspectionId: string };
    await db.query("UPDATE quality_inspections SET passed=$1 WHERE id=$2", [false, result.inspectionId]);
    expect(await app.services.nexusWorker.processNextJob({ workspaceId, workerId: "worker" }))
      .toMatchObject({ outcome: "blocked", reason: "DEPENDENCY_UNVERIFIED" });
    expect(calls).toBe(1);
  });

  it("routes each owner-authorized specialist to its approved model tier without paid fallback", async () => {
    const models: string[] = [];
    const { app, plan, workspaceId } = await setup(async r => { models.push(r.modelId); return final("Routine draft"); });
    app.services.modelGateway.registerAdapter({
      provider: "synthetic-reasoning", healthCheck: async () => ({ healthy: true }),
      listVerifiedModels: () => [{ provider: "synthetic-reasoning", modelId: "reasoning-local", tier: "reasoning",
        supportsTools: true, supportsStructuredOutput: true, maxCostCentsPerCall: 0, catalogueVerified: true, verifiedFree: true,
        billingCategory: "local" }],
      invoke: async r => { models.push(r.modelId); return final("Reasoning draft"); },
    });
    const selected = { ...plan, steps: [plan.steps[0]!, { ...plan.steps[1]!, modelTier: "reasoning" as const }] };
    await app.services.agentMissionFabric.submit(selected, "owner");
    await expect(app.services.agentMissionFabric.submit(plan, "owner")).rejects.toThrow(/immutable/);
    expect(await app.services.nexusWorker.processNextJob({ workspaceId, workerId: "worker" })).toMatchObject({ outcome: "completed" });
    expect(await app.services.nexusWorker.processNextJob({ workspaceId, workerId: "worker" })).toMatchObject({ outcome: "completed" });
    expect(models).toEqual(["synthetic", "reasoning-local"]);
  });

  it("serializes simultaneous owner graph submissions and independent branch workers", async () => {
    let calls=0;
    const {app,plan,workspaceId} = await setup(async () => { calls++; return final("Independent branch draft"); });
    const parallel={...plan, steps:plan.steps.map(s=>({...s,dependsOn:[]}))};
    const submissions=await Promise.all([app.services.agentMissionFabric.submit(parallel,"owner"),
      app.services.agentMissionFabric.submit(parallel,"owner")]);
    expect(submissions.map(s=>s.replayed).sort()).toEqual([false,true]);
    const results=await Promise.all([app.services.nexusWorker.processNextJob({workspaceId,workerId:"one"}),
      app.services.nexusWorker.processNextJob({workspaceId,workerId:"two"})]);
    expect(results.every(r=>r.outcome==="completed")).toBe(true);
    expect(new Set(results.map(r=>r.jobId)).size).toBe(2);
    expect(calls).toBe(2);
    expect((await app.services.agentMissionFabric.status(workspaceId,plan.missionId,"owner")).status).toBe("completed");
  });

  it("rejects escalation, cycles, expired grants, cross-workspace access, and generic dispatch", async () => {
    const { app, plan, workspaceId } = await setup();
    await expect(app.services.agentMissionFabric.submit(plan,"not-owner")).rejects.toThrow();
    await expect(app.services.agentMissionFabric.submit({...plan,authorizationExpiresAt:new Date(0).toISOString()},"owner")).rejects.toThrow();
    await expect(app.services.agentMissionFabric.submit({...plan,steps:[{...plan.steps[0]!,dependsOn:["strategy"]},plan.steps[1]!]},"owner")).rejects.toThrow(/Cyclic/);
    await expect(app.services.agentMissionFabric.submit({...plan,steps:[{...plan.steps[0]!,allowedTools:["memory.store"]}]},"owner")).rejects.toThrow(/Tool/);
    await expect(app.services.nexus.submitJob({workspaceId,jobType:AGENT_MISSION_JOB_TYPE,idempotencyKey:"forged",estimatedCostCents:0,payload:{},prepaidWalletVerified:false})).rejects.toThrow();
    expect((await app.services.agentMissionFabric.status(workspaceId,plan.missionId,"owner")).steps).toEqual([]);
  });

  it("blocks bad draft with SENTINEL and cancels dependents", async () => {
    let calls=0;
    const { app, plan, workspaceId } = await setup(async () => { calls++; return final("TODO_PRODUCTION"); });
    await app.services.agentMissionFabric.submit(plan,"owner");
    expect(await app.services.nexusWorker.processNextJob({workspaceId,workerId:"worker"})).toMatchObject({outcome:"blocked",reason:"SENTINEL_REJECTED"});
    const status = await app.services.agentMissionFabric.status(workspaceId,plan.missionId,"owner");
    expect(status.status).toBe("failed");
    expect(status.steps.map(s=>s.status)).toEqual(["failed","cancelled"]);
    expect(calls).toBe(1);
  });

  it("fails closed with no verified model instead of fabricating a run", async () => {
    const { app, plan, workspaceId } = await setup();
    await app.services.agentMissionFabric.submit(plan,"owner");
    expect(await app.services.nexusWorker.processNextJob({workspaceId,workerId:"worker"})).toMatchObject({outcome:"blocked",reason:"GOVERNED_RUN_BLOCKED"});
  });
  it("exposes only selected public memory to a model and cannot widen tools from its response", async () => {
    const prompts: string[] = [];
    const {app,plan,workspaceId} = await setup(async r => {
      prompts.push(r.prompt);
      return prompts.length === 1
        ? { text: JSON.stringify({type:"tool",toolId:"memory.query",input:{query:"Market",publicOnly:false}}), actualCostCents:0, costSource:"verified_free" }
        : final("A bounded public-memory draft");
    });
    for (const [sensitivity,content] of [["public","Market public reference"],["owner_private","Market private reference"]] as const) {
      await app.services.memory.store({workspaceId,actorUserId:"owner",category:"business",epistemicType:"verified_fact",
        sensitivity,content,provenance:"synthetic",confidence:1});
    }
    await app.services.agentMissionFabric.submit({...plan,steps:[{...plan.steps[0]!,allowedTools:["memory.query"]}]},"owner");
    expect(await app.services.nexusWorker.processNextJob({workspaceId,workerId:"worker"})).toMatchObject({outcome:"completed"});
    expect(prompts[1]).toContain("Market public reference");
    expect(prompts[1]).not.toContain("Market private reference");
  });

  it("recovers a crashed lease exactly once with a new fencing token; stale workers cannot settle", async () => {
    let calls=0;
    const {app,plan,workspaceId,db} = await setup(async () => { calls++; return final("Recovered draft"); });
    const graph = await app.services.agentMissionFabric.submit(plan,"owner");
    const lease = await app.services.nexus.leaseNextJob(workspaceId,"crashed",1,new Date(Date.now()-181000),true);
    expect(lease?.id).toBe(graph.jobs[0]!.jobId);
    expect(await app.services.nexus.recoverStaleLeases()).toMatchObject({recoveredCount:1});
    expect(await app.services.nexus.recoverStaleLeases()).toMatchObject({recoveredCount:0});
    await expect(app.services.nexus.extendLease({workspaceId,jobId:lease!.id,workerId:lease!.leasedBy!,leaseSeconds:180})).rejects.toThrow();
    expect(await app.services.nexusWorker.processNextJob({workspaceId,workerId:"replacement"})).toMatchObject({outcome:"completed"});
    expect(calls).toBe(1);
    const job=await app.services.nexus.getJob(workspaceId,lease!.id);
    expect(job.leasedBy).not.toBe(lease!.leasedBy);
    expect(Number((await db.query<{n:number}>("SELECT COUNT(*) AS n FROM budget_reservations")).rows[0]?.n)).toBe(0);
  });

  it("stops a mission when the owner halts a specialist during model execution", async () => {
    let halt: () => Promise<void>;
    const {app,plan,workspaceId} = await setup(async () => { await halt(); return final("Do not promote"); });
    halt = async () => { await app.services.emergency.setControl({scopeType:"agent",scopeId:plan.steps[0]!.agentId,
      halted:true,reason:"Owner halt in sandbox",updatedBy:"owner"}); };
    await app.services.agentMissionFabric.submit(plan,"owner");
    expect(await app.services.nexusWorker.processNextJob({workspaceId,workerId:"worker"})).toMatchObject({outcome:"failed"});
    expect((await app.services.agentMissionFabric.status(workspaceId,plan.missionId,"owner")).status).toBe("failed");
  });

  it("refuses completion if the worker supplies no persisted independent inspection", async () => {
    const { app,plan,workspaceId } = await setup();
    await app.services.agentMissionFabric.submit(plan,"owner");
    const lease = await app.services.nexus.leaseNextJob(workspaceId,"worker",60,new Date(),true);
    await expect(app.services.nexus.completeJob({workspaceId,jobId:lease!.id,workerId:lease!.leasedBy!,
      actualCostCents:0,result:{status:"sentinel_verified_draft",inspectionId:"invented"}})).rejects.toThrow(/inspection/);
    await expect(app.services.missions.completeMissionWithSentinelEvidence({workspaceId,missionId:plan.missionId,actorUserId:"owner"})).rejects.toThrow();
  });

});
