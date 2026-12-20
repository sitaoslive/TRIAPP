import { describe, expect, it, vi } from "vitest";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import { EmergencyControlsService } from "../src/modules/control/emergency-controls.js";
import { CanonicalModelGateway } from "../src/modules/providers/model-gateway.js";
import { OmniRouteHttpAdapter } from "../src/modules/providers/http-adapters.js";
import { parseOmniFreePolicy } from "../src/modules/providers/omniroute-free-policy.js";
import { OptimizerDispatchGate } from "../src/modules/providers/optimizer-dispatch-gate.js";

const policy = {modelId:"fixture/model",responseModelId:"model",family:"fixture",tier:"reasoning" as const,contextWindow:20000,maxOutputTokens:8192,evidence:"Synthetic no-overage fixture",validUntil:"2099-01-01T00:00:00Z",hardZeroOverage:true as const,providerTermsReviewed:true as const};
async function setup(limit=2) {
 const db=new SqliteDatabaseClient(":memory:");
 await applyCoreSchema(db);
 const {workspace}=await new WorkspaceService(db).createWorkspace({slug:"free-first",name:"Free first",ownerUserId:"owner"});
 const financial=new FinancialGovernor(db,true);
 await financial.setPolicy({workspaceId:workspace.id,prepaidOnly:true,dailyCapCents:500,weeklyCapCents:1000,monthlyCapCents:2000});
 const emergency=new EmergencyControlsService(db);
 const gate=new OptimizerDispatchGate(db,limit,100000,2);
 const gateway=new CanonicalModelGateway({financial,emergency,dispatchGate:gate});
 const fake=vi.fn<typeof fetch>();
 fake.mockResolvedValueOnce(new Response(JSON.stringify({data:[{id:"fixture/model"},{id:"auto"},{id:"unreviewed/model"}]})));
 const free=new OmniRouteHttpAdapter({baseUrl:"http://127.0.0.1:20128/v1",apiKey:"fixture",freePolicies:[policy],fetchImpl:fake});
 gateway.registerAdapter(free);
 const paid=vi.fn(async()=>({text:"paid fixture",actualCostCents:1}));
 gateway.registerAdapter({provider:"neokens",healthCheck:async()=>({healthy:true}),listVerifiedModels:()=>[{provider:"neokens",modelId:"paid-fixture",tier:"reasoning",supportsTools:false,supportsStructuredOutput:false,maxCostCentsPerCall:2,catalogueVerified:true}],invoke:paid});
 const request={workspaceId:workspace.id,idempotencyKey:"first",tier:"reasoning" as const,maxCostCents:0,maxOutputTokens:512,prompt:"public example",prepaidWalletVerified:true,freeFirst:true,allowFree:true,allowPaidFallback:false};
 return {db,workspace,financial,emergency,gate,gateway,fake,free,paid,request};
}
function completion(cost?:string,model="model"){return new Response(JSON.stringify({model,choices:[{message:{content:"fixture"}}]}),cost===undefined?{}:{headers:{"x-omniroute-cost-cents":cost}});}
describe("OmniRoute free-first",()=>{
 it("rejects aliases, missing reviewed terms, duplicates and overage-enabled policy",()=>{
  expect(parseOmniFreePolicy(JSON.stringify([policy]))).toHaveLength(1);
  for(const p of [{...policy,modelId:"auto"},{...policy,modelId:"auto/cheap"},{...policy,hardZeroOverage:false},{...policy,providerTermsReviewed:false}]) expect(()=>parseOmniFreePolicy(JSON.stringify([p]))).toThrow();
  expect(()=>parseOmniFreePolicy(JSON.stringify([policy,policy]))).toThrow();
 });
 it("chooses free reasoning instead of paid, does not fabricate cost, and rejects replay",async()=>{
  const x=await setup();
  try{
   x.fake.mockResolvedValueOnce(completion());
   const result=await x.gateway.execute({...x.request,maxCostCents:10,allowPaidFallback:true});
   expect(result.provider).toBe("omniroute"); expect(result.reservationId).toBeNull(); expect(result.actualCostCents).toBeNull(); expect(result.authorizedCostCents).toBe(0);
   expect(x.free.listVerifiedModels().map(m=>m.modelId)).toEqual(["fixture/model"]);
   expect(x.paid).not.toHaveBeenCalled();
   await expect(x.gateway.execute(x.request)).rejects.toThrow();
   expect(x.fake).toHaveBeenCalledTimes(2);
  }finally{await x.db.close();}
 });
 it("does not fall back to paid at quota exhaustion without explicit authorization",async()=>{
  const x=await setup(1);
  try{
   x.fake.mockResolvedValueOnce(completion("0")); await x.gateway.execute(x.request);
   await expect(x.gateway.execute({...x.request,idempotencyKey:"second"})).rejects.toThrow(/paid fallback is not authorized/);
   expect(x.paid).not.toHaveBeenCalled();
   const result=await x.gateway.execute({...x.request,idempotencyKey:"second",maxCostCents:5,allowPaidFallback:true});
   expect(result.provider).toBe("neokens"); expect(x.paid).toHaveBeenCalledTimes(1);
   await expect(x.gateway.execute({...x.request,idempotencyKey:"first",maxCostCents:5,allowPaidFallback:true})).rejects.toThrow();
   expect(x.paid).toHaveBeenCalledTimes(1);
  }finally{await x.db.close();}
 });
 it("halts free admission on unexpected cost, and never automatically retries a failed submission",async()=>{
  const x=await setup();
  try{
   x.fake.mockResolvedValueOnce(completion("1"));
   await expect(x.gateway.execute({...x.request,maxCostCents:10,allowPaidFallback:true})).rejects.toThrow(/Unexpected/);
   expect(await x.gate.canUseFree(10)).toBe(false);
   expect(x.paid).not.toHaveBeenCalled();
  }finally{await x.db.close();}
 });
 it("blocks model identity mismatch; never dispatches internal data to free providers",async()=>{
  const x=await setup();
  try{
   await expect(x.gateway.execute({...x.request,allowFree:false})).rejects.toThrow();
   x.fake.mockResolvedValueOnce(completion(undefined,"different-model"));
   await expect(x.gateway.execute(x.request)).rejects.toThrow(/identity/);
   expect(x.paid).not.toHaveBeenCalled();
  }finally{await x.db.close();}
 });
 it("atomically admits paid fallback and rolls back an unfunded dispatch",async()=>{
  const x=await setup();
  try {
   const request={...x.request,idempotencyKey:"paid-admission",allowFree:false,allowPaidFallback:true,maxCostCents:5};
   await expect(x.gateway.execute({...request,prepaidWalletVerified:false})).rejects.toThrow(/verified prepaid provider wallet/);
   expect((await x.db.query("SELECT id FROM ai_optimizer_dispatches WHERE workspace_id=$1",[x.workspace.id])).rows).toHaveLength(0);
   expect((await x.db.query("SELECT id FROM budget_reservations WHERE workspace_id=$1",[x.workspace.id])).rows).toHaveLength(0);
   expect(x.paid).not.toHaveBeenCalled();
   const result=await x.gateway.execute(request);
   expect(result.actualCostCents).toBe(1);
   expect((await x.db.query("SELECT status FROM ai_optimizer_dispatches WHERE id=$1",[result.dispatchId!])).rows[0]).toMatchObject({status:"completed"});
   expect((await x.db.query("SELECT status,settled_cents FROM budget_reservations WHERE id=$1",[result.reservationId])).rows[0]).toMatchObject({status:"committed",settled_cents:1});
  } finally { await x.db.close(); }
 });
 it("retains paid holds and marks provider or settlement failures ambiguous without repeating calls",async()=>{
  const x=await setup();
  try {
   const request={...x.request,allowFree:false,allowPaidFallback:true,maxCostCents:5};
   x.paid.mockRejectedValueOnce(new Error("provider timed out"));
   await expect(x.gateway.execute({...request,idempotencyKey:"paid-timeout"})).rejects.toThrow(/timed out/);
   x.paid.mockResolvedValueOnce({text:"overcharge fixture",actualCostCents:3});
   await expect(x.gateway.execute({...request,idempotencyKey:"paid-overcharge"})).rejects.toThrow(/exceeds reserved/);
   const dispatches=await x.db.query<{status:string}>("SELECT status FROM ai_optimizer_dispatches WHERE workspace_id=$1",[x.workspace.id]);
   expect(dispatches.rows.map(r=>r.status)).toEqual(["ambiguous","ambiguous"]);
   expect((await x.db.query("SELECT status,settled_cents FROM budget_reservations WHERE workspace_id=$1",[x.workspace.id])).rows).toEqual([{status:"held",settled_cents:null},{status:"held",settled_cents:null}]);
   expect(await x.financial.recoverExpiredReservations(900,new Date(Date.now()+901000))).toEqual({recoveredCount:0,releasedCents:0});
   await expect(x.gateway.execute({...request,idempotencyKey:"paid-overcharge"})).rejects.toThrow(/already admitted/);
   expect(x.paid).toHaveBeenCalledTimes(2);
  } finally { await x.db.close(); }
 });
 it("atomically bounds concurrent free admissions across workspaces",async()=>{
  const x=await setup(1);
  try{
   const other=await new WorkspaceService(x.db).createWorkspace({slug:"other",name:"Other",ownerUserId:"other"});
   const a={workspaceId:x.workspace.id,idempotencyKey:"race",provider:"omniroute",modelId:policy.modelId,plannedTokens:100};
   const results=await Promise.allSettled([x.gate.claim(a),x.gate.claim({...a,workspaceId:other.workspace.id})]);
   expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
  }finally{await x.db.close();}
 });
});
