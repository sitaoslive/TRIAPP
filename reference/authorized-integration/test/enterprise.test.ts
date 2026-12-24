import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os";
import { join } from "node:path";
import { Enterprise } from "../src/enterprise.ts";

const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));

test("duplicate mission dedup + requirement gate + dashboard",()=>{
  const e=new Enterprise();
  e.addRequirement({id:"REQ-DEP",business:"trinity",title:"dep",dependsOn:[],status:"missing",evidence:[]});
  e.addRequirement({id:"REQ-1",business:"trinity",title:"main",dependsOn:["REQ-DEP"],status:"missing",evidence:[]});
  assert.throws(()=>e.missionForRequirement("REQ-1","k1"),/broken dependency/);
  e.requirements.get("REQ-DEP")!.status="verified";
  const m=e.missionForRequirement("REQ-1","k1");
  assert.equal(e.createMission({key:"k1",business:"trinity",title:"x"}).duplicate,true);
  assert.equal(e.dashboard().missions,1); assert.ok(m.id);
});
test("lease expiry recovery + stale fence rejected + checkpoint",async()=>{
  const e=new Enterprise();
  const m=e.createMission({key:"a",business:"trinity",title:"t",budgetCents:100});
  const c1=e.claim(m.id,"w1",20); e.checkpoint(m.id,"w1",c1.fence,{step:1});
  await sleep(30);
  const c2=e.claim(m.id,"w2"); assert.ok(c2.fence>c1.fence);
  assert.deepEqual(c2.checkpoint,{step:1});
  assert.throws(()=>e.complete(m.id,"w1",c1.fence,{}),/stale/);
  assert.throws(()=>e.spend(m.id,"w2",c2.fence,101),/budget/);
  e.complete(m.id,"w2",c2.fence,{ok:true});
  assert.equal(e.dashboard().completed,1);
});
test("retry to dead-letter, resume, cancel fencing",()=>{
  const e=new Enterprise();
  const m=e.createMission({key:"b",business:"trinity",title:"t",maxAttempts:1});
  const c=e.claim(m.id,"w"); assert.equal(e.fail(m.id,"w",c.fence),"dead");
  e.resume(m.id); const c2=e.claim(m.id,"w"); e.cancel(m.id);
  assert.throws(()=>e.complete(m.id,"w",c2.fence,{}),/stale/);
});
test("approval exact/business/expiry/replay",async()=>{
  const e=new Enterprise();
  const h=e.approve({pay:1300},"trinity");
  assert.throws(()=>e.consumeApproval(h,"other"),/does not bind/);
  e.consumeApproval(h,"trinity");
  assert.throws(()=>e.consumeApproval(h,"trinity"),/replay/);
  const h2=e.approve({pay:1},"trinity",10); await sleep(20);
  assert.throws(()=>e.consumeApproval(h2,"trinity"),/expired/);
});
test("webhook duplicate, uncertain effect reconcile, synthetic excluded",()=>{
  const e=new Enterprise();
  assert.equal(e.webhook("evt1").duplicate,false);
  assert.equal(e.webhook("evt1").duplicate,true);
  assert.throws(()=>e.effect("fx",()=>{throw new Error("timeout")}),/timeout/);
  assert.throws(()=>e.effect("fx",()=>1),/reconcile/);
  e.reconcileEffect("fx",true,{granted:true});
  assert.equal(e.effect("fx",()=>2).duplicate,true);
  e.recordMoney("trinity",6100,true,"test-61");
  assert.deepEqual(e.money("trinity"),{business:"trinity",realCents:0,syntheticCentsExcluded:6100});
});
test("bridge auth scopes/business + jarvis reads + persistence",()=>{
  const file=join(mkdtempSync(join(tmpdir(),"ent-")),"state.json");
  const e=new Enterprise(file);
  e.addPrincipal("tok-read",["read"],["trinity"]);
  e.addPrincipal("tok-write",["write","read"],["trinity"]);
  assert.throws(()=>e.dispatch("bad","jarvis.today","trinity"),/unauthorized/);
  assert.throws(()=>e.dispatch("tok-read","mission.create","trinity",{key:"x",title:"t"}),/unauthorized/);
  const m:any=e.dispatch("tok-write","mission.create","trinity",{key:"muse-1",title:"MUSE persistent mission"});
  const today:any=e.dispatch("tok-read","jarvis.today","trinity");
  assert.equal(today.production,"NO-GO"); assert.equal(today.money.realCents,0);
  const e2=new Enterprise(file); // restart readback
  assert.equal(e2.missions.get(m.id)?.title,"MUSE persistent mission");
  assert.equal((e2.dispatch("tok-read","jarvis.missions","trinity") as any[]).length,1);
});
