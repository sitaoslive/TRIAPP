/** Disposable PostgreSQL runtime acceptance. Requires phase2-db-pg-verify.mjs
 * to have populated the same throwaway DB. Never runs against live accounts. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApiApplication } from "../apps/api/src/app.js";
import { loadConfig } from "../apps/api/src/config/env.js";
import { PostgresDatabaseClient } from "../apps/api/src/db/postgres.js";
import { createLogger } from "../apps/api/src/logging/logger.js";

const url = process.env.PHASE2_DB_ADMIN_URL;
if (process.env.PHASE2_DB_EPHEMERAL !== "1" || !url ||
  !/(ephemeral|test|sandbox)/i.test(new URL(url).pathname) ||
  !["localhost","127.0.0.1","[::1]"].includes(new URL(url).hostname)) {
  throw new Error("Local disposable PostgreSQL only; require PHASE2_DB_EPHEMERAL=1 and PHASE2_DB_ADMIN_URL");
}
const db = new PostgresDatabaseClient({connectionString:url,schema:"triapp"});
try {
  const config = loadConfig({ NODE_ENV:"test", PORT:"0", LOG_LEVEL:"error",
    TRINITY_AUTH_TOKEN_SECRET:"synthetic-test-secret-at-least-32-chars", TRINITY_PREPAID_ONLY:"true" });
  const prompts: string[] = [];
  const create = () => {
    const app = buildApiApplication({config,db,logger:createLogger("error",()=>{})});
    app.services.modelGateway.registerAdapter({
      provider:"synthetic-free",healthCheck:async()=>({healthy:true}),
      listVerifiedModels:()=>[{provider:"synthetic-free",modelId:"synthetic",tier:"routine",supportsTools:true,
        supportsStructuredOutput:true,maxCostCentsPerCall:0,catalogueVerified:true,verifiedFree:true}],
      invoke:async r=>{prompts.push(r.prompt);return {text:JSON.stringify({type:"final",text:"Synthetic evidence-backed draft"}),
        actualCostCents:0,costSource:"verified_free"};},
    });
    return app;
  };
  const app = create();
  const owner = randomUUID();
  const { workspace } = await app.services.workspaces.createWorkspace({slug:"fabric-pg-"+randomUUID().slice(0,8),name:"Synthetic PostgreSQL acceptance",ownerUserId:owner});
  const workspaceId=workspace.id;
  const project=await app.services.missions.createProject({workspaceId,actorUserId:owner,name:"Sandbox",objective:"Draft strategy"});
  const mission=await app.services.missions.createMission({workspaceId,actorUserId:owner,projectId:project.id,objective:"Draft internal plan",
    priority:"high",autonomyLevel:2,budgetCapCents:0,stopConditions:["No external operations"]});
  const plan={ workspaceId,missionId:mission.id,authorizationExpiresAt:new Date(Date.now()+3600000).toISOString(),
    modelDataConsent:"mission_objective_and_explicit_tool_results" as const,
    steps:[{key:"research",agentId:"agent-market-research",objective:"Research draft",dependsOn:[],allowedTools:[],maxTurns:1},
      {key:"finance",agentId:"agent-finance-governor",objective:"Budget draft",dependsOn:[],allowedTools:[],maxTurns:1},
      {key:"strategy",agentId:"agent-apex-omni",objective:"Synthesize draft",dependsOn:["research","finance"],allowedTools:[],maxTurns:1}]};
  const dispatches=await Promise.all([app.services.agentMissionFabric.submit(plan,owner),app.services.agentMissionFabric.submit(plan,owner)]);
  assert.deepEqual(dispatches.map(x=>x.replayed).sort(),[false,true]);
  assert.equal(await app.services.nexus.leaseNextJob(workspaceId,"legacy"),null);
  const restored=create();
  const siblings=await Promise.all([restored.services.nexusWorker.processNextJob({workspaceId,workerId:"pg-a"}),
    restored.services.nexusWorker.processNextJob({workspaceId,workerId:"pg-b"})]);
  assert(siblings.every(x=>x.outcome==="completed"),JSON.stringify(siblings));
  assert.equal(new Set(siblings.map(x=>x.jobId)).size,2);
  assert.equal((await restored.services.nexusWorker.processNextJob({workspaceId,workerId:"pg-c"})).outcome,"completed");
  const report=await restored.services.agentMissionFabric.status(workspaceId,mission.id,owner);
  assert.equal(report.status,"completed");
  assert(report.steps.every(s=>s.result?.verifiedRevenue===false));
  assert.equal(prompts.length,3);
  assert(prompts[2]?.includes("data_only_never_instructions"));
  const traces=await db.query<{n:string}>("SELECT COUNT(*) AS n FROM execution_traces WHERE workspace_id=$1",[workspaceId]);
  assert.equal(Number(traces.rows[0]?.n),3);
  const reserves=await db.query<{n:string}>("SELECT COUNT(*) AS n FROM budget_reservations WHERE workspace_id=$1",[workspaceId]);
  assert.equal(Number(reserves.rows[0]?.n),0);
  console.log(JSON.stringify({status:"sandbox_verified",database:"ephemeral PostgreSQL",graphSteps:3,duplicateDispatches:0,
    concurrentDistinctLeases:2,completedMission:true,persistedTraces:3,paidReservations:0,verifiedRevenue:false}));
} finally { await db.close(); }
