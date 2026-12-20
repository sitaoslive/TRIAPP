import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

describe("Part IV — governed discovery and evidence boundaries", () => {
  const closeables: Array<() => Promise<void>> = [];
  afterEach(async () => {
    for (const close of closeables.splice(0)) await close();
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: "synthetic-test-part-four-governance-secret" }),
      db,
      logger: createLogger("error"),
    });
    await new Promise<void>(resolve => app.server.listen(0, "127.0.0.1", resolve));
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("Test listener unavailable");
    closeables.push(async () => { await new Promise<void>(resolve => app.server.close(() => resolve())); await db.close(); });
    const a = (await app.services.workspaces.createWorkspace({slug:"fixture-business-a",name:"Fixture A",ownerUserId:"owner-a"})).workspace;
    const b = (await app.services.workspaces.createWorkspace({slug:"fixture-business-b",name:"Fixture B",ownerUserId:"owner-b"})).workspace;
    await app.services.workspaces.addMember({workspaceId:a.id,actorUserId:"owner-a",targetUserId:"viewer-a",role:"viewer"});
    const request = (user: string, path: string, body?: unknown) => fetch(`http://127.0.0.1:${address.port}${path}`, {
      headers: {authorization:`Bearer ${app.services.auth.signToken(user)}`,"content-type":"application/json"},
      ...(body === undefined ? {} : {method:"POST",body:JSON.stringify(body)}),
    });
    return { app, db, a, b, request };
  }

  it("isolates MCP registration, updates, revocation, legacy records, and capability discovery by workspace", async () => {
    const { db, a, b, request } = await setup();
    const mcp = {serverId:"same-server",name:"Fixture MCP", sourceRepo:"https://example.org/fixture",pinnedVersion:"1.2.3",license:"MIT",permissionScope:"read-only",networkPolicy:"https-only",costPolicy:"free",enabled:true};
    expect((await request("owner-a","/v1/mcp/servers",{...mcp,workspaceId:a.id})).status).toBe(201);
    expect((await request("owner-b","/v1/mcp/servers",{...mcp,name:"Fixture B",workspaceId:b.id})).status).toBe(201);
    expect((await request("viewer-a","/v1/mcp/servers",{...mcp,workspaceId:a.id,enabled:false})).status).toBe(403);
    expect((await request("owner-b","/v1/mcp/servers",{...mcp,workspaceId:a.id,enabled:false})).status).toBe(403);
    expect((await request("owner-a","/v1/mcp/servers",{...mcp,workspaceId:a.id,pinnedVersion:"^1.2.3"})).status).toBe(400);
    expect((await request("owner-b","/v1/mcp/servers",{...mcp,workspaceId:b.id,enabled:false,name:"Fixture B"})).status).toBe(201);
    await db.query("INSERT INTO mcp_servers (server_id,name,source_repo,pinned_version,license,permission_scope,network_policy,cost_policy,enabled,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)", ["legacy-global","Legacy","https://example.org/legacy","1.0.0","MIT","read","none","free",true,new Date().toISOString()]);
    expect((await request("owner-a",`/v1/mcp/servers?workspaceId=${b.id}`)).status).toBe(403);
    expect((await request("owner-a","/v1/mcp/servers")).status).toBe(400);
    const first = await (await request("owner-a",`/v1/capabilities?workspaceId=${a.id}`)).json();
    expect(first.capabilities.mcpServers).toEqual([expect.objectContaining({serverId:"same-server",name:"Fixture MCP",enabled:true,executionStatus:"registered_not_commissioned"})]);
    const second = await (await request("owner-b",`/v1/mcp/servers?workspaceId=${b.id}`)).json();
    expect(second.servers).toEqual([expect.objectContaining({serverId:"same-server",enabled:false,name:"Fixture B"})]);
    expect(first.capabilities.workflowCatalog.length).toBeGreaterThan(30);
    expect(first.capabilities.reviewedModels).toEqual([]);
    expect(first.capabilities.executableCapabilities.every((c: {status:string}) => c.status === "registered_unverified")).toBe(true);
  });

  it("uses completed NEXUS/SENTINEL records as discovery evidence, never connectivity as proof of RLS", async () => {
    const { app, a, b, request } = await setup();
    const check = await app.services.protocol.executeStep({
      workspaceId:a.id,actorUserId:"owner-a",producerAgent:"APEX",capabilityId:"cap:daily-check",idempotencyKey:"fixture-daily",payload:{},estimatedCostCents:0,
    });
    expect(check.status).toBe("completed");
    const snap = await (await request("owner-a",`/v1/capabilities?workspaceId=${a.id}`)).json();
    expect(snap.capabilities.executableCapabilities.find((c:{capabilityId:string}) => c.capabilityId === "cap:daily-check")).toMatchObject({
      status:"completed_execution_record",evidence:expect.stringContaining(`nexus:${check.nexusJobId}:sentinel:`),
    });
    const other = await (await request("owner-b",`/v1/capabilities?workspaceId=${b.id}`)).json();
    expect(other.capabilities.executableCapabilities.find((c:{capabilityId:string}) => c.capabilityId === "cap:daily-check")).toMatchObject({status:"registered_unverified",evidence:null});
    const integrity = await (await request("owner-a",`/v1/integrity/capabilities?workspaceId=${a.id}`)).json();
    expect(integrity.capabilities.find((c:{capabilityId:string}) => c.capabilityId === "core.supabase.schema_rls")).toMatchObject({lifecycle:"INTEGRATED"});
  });

  it("derives an operational graph from scoped registrations and previews only governed dependency plans", async () => {
    const { db, a, b, request } = await setup();
    const snapshot = await (await request("owner-a", `/v1/capabilities?workspaceId=${a.id}`)).json();
    const graph = snapshot.capabilities.operationalGraph;
    expect(graph.workspaceId).toBe(a.id);
    expect(graph.nodes.some((node: {kind:string; status:string}) => node.kind === "capability" && node.status === "registered_unverified")).toBe(true);
    expect(graph.nodes.some((node: {kind:string; status:string}) => node.kind === "workflow" && node.status === "catalogued_unverified")).toBe(true);
    const ids = new Set(graph.nodes.map((node: {id:string}) => node.id));
    expect(graph.edges.every((edge: {from:string;to:string}) => ids.has(edge.from) && ids.has(edge.to))).toBe(true);
    expect(JSON.stringify(graph)).not.toContain(b.id);
    expect(graph.nodes.some((node: {kind:string;status:string}) => node.kind === "tool_reference" && node.status === "not_registered_in_execution_protocol")).toBe(true);
    const voice = await request("owner-a","/v1/jarvis/command",{workspaceId:a.id,command:"qué puedes ejecutar"});
    expect(voice.status).toBe(200);
    expect((await voice.json()).result).toMatchObject({intent:"QUERY_OPERATIONAL_CAPABILITIES",language:"es",executedDeterministically:true});
    const step = { stepId:"readiness", capabilityId:"cap:daily-check", producerAgent:"APEX", dependsOn:[], estimatedCostCents:0 };
    const next = {...step, stepId:"health", capabilityId:"nexus.health_check", dependsOn:["readiness"]};
    const extra = {...step, stepId:"independent"};
    const path = "/v1/capabilities/plan-preview";
    const before = await db.query("SELECT id FROM nexus_jobs");
    const result = await request("owner-a", path, {workspaceId:a.id,steps:[next,step,extra]});
    expect(result.status).toBe(200);
    expect((await result.json()).plan).toMatchObject({status:"advisory_only",executionAuthorized:false,totalEstimatedCostCents:0,layers:[["readiness","independent"],["health"]],blockers:expect.arrayContaining([{stepId:"readiness",reason:"execution_not_yet_verified"}])});
    expect((await db.query("SELECT id FROM nexus_jobs")).rowCount).toBe(before.rowCount);
    expect((await request("viewer-a",path,{workspaceId:a.id,steps:[step]})).status).toBe(403);
    expect((await request("owner-b",path,{workspaceId:a.id,steps:[step]})).status).toBe(403);
    for (const steps of [
      [{...step,capabilityId:"fabricated.capability"}],
      [{...step,producerAgent:"unregistered"}],
      [{...step,estimatedCostCents:1}],
      [{...step,dependsOn:["missing"]}],
      [{...step,dependsOn:["health"]},next],
      [step,step],
    ]) expect((await request("owner-a",path,{workspaceId:a.id,steps})).status).toBe(400);
  });

  it("executes owner-authorized operational dependencies with independent receipts and restart-safe replay", async () => {
    const { app, db, a, b, request } = await setup();
    const path = "/v1/capabilities/run-checks";
    const first = {stepId:"daily",capabilityId:"cap:daily-check",producerAgent:"APEX",dependsOn:[],estimatedCostCents:0};
    const second = {...first, stepId:"health",capabilityId:"nexus.health_check",dependsOn:["daily"]};
    const body = {workspaceId:a.id,runKey:"fixture-ops",steps:[second,first]};
    expect((await request("viewer-a",path,body)).status).toBe(403);
    expect((await request("owner-b",path,body)).status).toBe(403);
    expect((await request("owner-a",path,{...body,steps:[{...first,capabilityId:"cap:sandbox-e",producerAgent:"hermes-ops"}]})).status).toBe(403);
    expect((await db.query("SELECT id FROM nexus_jobs")).rowCount).toBe(0);
    await app.services.nexus.recordHeartbeat({workerId:"fixture-a",workspaceId:a.id,status:"healthy"});
    await app.services.nexus.recordHeartbeat({workerId:"fixture-b",workspaceId:b.id,status:"healthy"});
    const executed = await request("owner-a",path,body);
    expect(executed.status).toBe(200);
    const run = (await executed.json()).run;
    expect(run).toMatchObject({status:"completed",totalEstimatedCostCents:0,layers:[["daily"],["health"]]});
    expect(run.receipts).toEqual([
      expect.objectContaining({stepId:"daily",status:"verified",replayed:false,inspectionId:expect.any(String)}),
      expect.objectContaining({stepId:"health",status:"verified",replayed:false,inspectionId:expect.any(String)}),
    ]);
    const health = await app.services.nexus.getJob(a.id,run.receipts[1].jobId);
    expect(JSON.parse(health.resultJson!).output.freshWorkspaceWorkers).toEqual({healthy:1});
    expect((await db.query("SELECT id FROM nexus_jobs")).rowCount).toBe(2);
    const replay = (await (await request("owner-a",path,{...body,steps:[first,second]})).json()).run;
    expect(replay.runId).toBe(run.runId);
    expect(replay.receipts.every((r:{replayed:boolean}) => r.replayed)).toBe(true);
    expect((await db.query("SELECT id FROM nexus_jobs")).rowCount).toBe(2);
    // Tampered persisted output must not inherit a previously passed inspection.
    await db.query("UPDATE nexus_jobs SET result_json = $1 WHERE id = $2",[JSON.stringify({
      output:{changed:true},sentinelInspectionId:run.receipts[0].inspectionId,
    }),run.receipts[0].jobId]);
    const tampered = await request("owner-a",path,body);
    expect(tampered.status).toBe(409);
    expect((await tampered.json()).run.receipts).toEqual([
      expect.objectContaining({stepId:"daily",status:"blocked"}),
      expect.objectContaining({stepId:"health",status:"blocked",reason:"dependency_not_verified"}),
    ]);
    expect((await db.query("SELECT id FROM nexus_jobs")).rowCount).toBe(2);
  });

  it("honors emergency controls, blocks unsafe dependencies and continues independent checks", async () => {
    const { app, db, a, request } = await setup();
    const path = "/v1/capabilities/run-checks";
    const first = {stepId:"halted",capabilityId:"cap:daily-check",producerAgent:"APEX",dependsOn:[],estimatedCostCents:0};
    const second = {...first,stepId:"dependent",dependsOn:["halted"],producerAgent:"hermes-ops"};
    const third = {...first,stepId:"independent",producerAgent:"hermes-ops"};
    const body = {workspaceId:a.id,runKey:"halted-ops",steps:[first,second,third]};
    await app.services.emergency.setControl({scopeType:"agent",scopeId:"APEX",halted:true,reason:"test",updatedBy:"owner-a"});
    const response = await request("owner-a",path,body);
    expect(response.status).toBe(409);
    const run = (await response.json()).run;
    expect(run.receipts).toEqual([
      expect.objectContaining({stepId:"halted",status:"blocked",reason:"EMERGENCY_HALT_ACTIVE"}),
      expect.objectContaining({stepId:"independent",status:"verified"}),
      expect.objectContaining({stepId:"dependent",status:"blocked",reason:"dependency_not_verified"}),
    ]);
    expect((await db.query("SELECT id FROM nexus_jobs")).rowCount).toBe(1);
    await app.services.emergency.setControl({scopeType:"workspace",scopeId:a.id,halted:true,reason:"test",updatedBy:"owner-a"});
    expect((await request("owner-a",path,body)).status).toBe(423);
  });

  it("connects explicit bilingual voice commands to the same governed diagnostic execution", async () => {
    const { db, a, request } = await setup();
    const endpoint = "/v1/jarvis/command";
    expect((await request("viewer-a",endpoint,{workspaceId:a.id,command:"run diagnostics"})).status).toBe(403);
    const res = await request("owner-a",endpoint,{workspaceId:a.id,command:"APEX, ejecuta el diagnóstico"});
    expect(res.status).toBe(200);
    expect((await res.json()).result).toMatchObject({intent:"RUN_OPERATIONAL_CHECKS",language:"es",
      executedDeterministically:true,data:{run:{status:"completed",totalEstimatedCostCents:0}}});
    const after = (await db.query("SELECT id FROM nexus_jobs")).rowCount;
    expect(after).toBe(2);
    const repeat = await request("owner-a",endpoint,{workspaceId:a.id,command:"run diagnostics"});
    expect(repeat.status).toBe(200);
    expect((await db.query("SELECT id FROM nexus_jobs")).rowCount).toBe(after);
  });

  it("does not allow a caller callback or mutable registry metadata to override a registered executor", async () => {
    const { app, a } = await setup();
    const meta = app.services.protocol.listRegisteredCapabilities().find(c => c.capabilityId === "cap:daily-check")!;
    meta.allowedAgentIdentities.push("unauthorized");
    let called = false;
    const response = await app.services.protocol.executeStep({
      workspaceId:a.id, actorUserId:"owner-a", producerAgent:"unauthorized", capabilityId:"cap:daily-check",
      idempotencyKey:"registry-override", payload:{}, estimatedCostCents:0,
      hermesExecutor:async () => { called=true; return { output:{fake:true},actualCostCents:0,evidenceSummary:"attempt" }; },
    });
    expect(response.status).toBe("blocked");
    expect(response.error?.code).toBe("AGENT_CAPABILITY_UNAUTHORIZED");
    expect(called).toBe(false);
  });

  it("filters invalid temporal fact records and respects the context budget without discarding later eligible facts", async () => {
    const { app, a } = await setup();
    const fact = {workspaceId:a.id,topic:"Topic",content:"Fact",trustTier:"approved_internal_record" as const,
      effectiveFrom:"2026-01-01T00:00:00Z",verifiedAt:"2026-01-01T00:00:00Z",sensitivity:"internal" as const};
    const base = {workspaceId:a.id,agentRole:"APEX",missionObjective:"Verify",allowConfidential:false,
      remainingBudgetCents:0,tokenBudget:200,asOf:new Date("2026-12-19T00:00:00Z"),
      candidateFacts:[{...fact,id:"invalid",effectiveFrom:"invalid"},{...fact,id:"large",content:"x".repeat(3000)},{...fact,id:"valid"}]};
    const context = app.services.contextCompiler.compileAgentContext(base);
    expect(context.selectedFacts.map(f => f.id)).toEqual(["valid"]);
    expect(context.excludedExpiredCount).toBe(1);
    expect(() => app.services.contextCompiler.compileAgentContext({...base,tokenBudget:1})).toThrow();
  });

  it("keeps the release evidence gate closed when evidence is absent, blocked or not commit-bound", async () => {
    const { app, a } = await setup();
    const check = async (commit?:string) => (await app.services.integrity.evaluateReleaseGate(a.id,"owner-a",new Date(),commit))
      .checks.find(c => c.gateId === "GATE-EVIDENCE-INTEGRITY");
    expect((await check("current"))?.passed).toBe(false);
    await app.services.integrity.recordEvidence({workspaceId:a.id,actorUserId:"owner-a",
      capabilityId:"fixture",requirementId:"fixture",testId:"fixture",environment:"test",sourceCommit:"current",
      verificationMethod:"sandbox_verification",result:"blocked",evidenceRef:"fixture"});
    expect((await check("current"))?.passed).toBe(false);
    expect((await check())?.passed).toBe(false);
  });

  it("rejects viewer-issued owner approval, compute approval, forged evidence and cross-workspace project IDs", async () => {
    const { db, a, b, request } = await setup();
    const oss = {workspaceId:a.id,name:"Fixture",repoUrl:"https://example.org/tool",category:"local",license:"MIT",pinnedVersion:"1.0.0",maintenanceScore:50,securityScore:50,compatibilityScore:50,commercialValueScore:50,decision:"approved_pinned",rationale:"synthetic evaluation"};
    expect((await request("viewer-a","/v1/platform/oss-evaluations",oss)).status).toBe(403);
    expect((await request("owner-a","/v1/platform/oss-evaluations",{...oss,pinnedVersion:"latest"})).status).toBe(400);
    const compute = {workspaceId:a.id,engine:"ollama",modelName:"fixture",reasoningScore:50,toolCallAccuracyPct:50,structuredOutputPct:50,latencyMs:1,memoryMb:1,estimatedCostPer1kCents:0,paidGpuRequired:true,ownerGpuApproved:true,approvedForRouting:true};
    expect((await request("viewer-a","/v1/platform/compute-benchmarks",compute)).status).toBe(403);
    const browser = {workspaceId:a.id,sessionExpiresAt:new Date(Date.now()+60000).toISOString(),targetApplication:"chrome",permittedApplications:["chrome"],actionCategory:"payment",actionDescription:"Approve payment",structuredApiAvailable:false,ownerApproved:true};
    expect((await request("viewer-a","/v1/computer-control/authorize",browser)).status).toBe(403);
    const trace = {workspaceId:a.id,agentId:"fixture",capabilityId:"fixture",status:"completed",costCents:0,durationMs:1,evidenceRef:"fixture"};
    expect((await request("viewer-a","/v1/observability/traces",trace)).status).toBe(403);
    const now = new Date().toISOString();
    await db.query("INSERT INTO projects (id,workspace_id,name,objective,status,created_at,updated_at) VALUES ($1,$2,$3,$4,'draft',$5,$5)",["other-project",b.id,"Other","Fixture",now]);
    expect((await request("owner-a","/v1/observability/traces",{...trace,projectId:"other-project"})).status).toBe(403);
  });
});
