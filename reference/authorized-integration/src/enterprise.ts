// Clean-room TS port of verified enterprise behaviors (Stage 3/4 specs).
// Authored fresh for TRIAPP integration; no clone content copied/executed.
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

export type MissionStatus = "queued"|"leased"|"completed"|"dead"|"cancelled";
export interface Mission { id:string; key:string; business:string; title:string;
  requirementId?:string; status:MissionStatus; worker?:string; fence:number;
  leaseExpiresAt?:number; attempts:number; maxAttempts:number;
  budgetCents:number; spentCents:number; checkpoint?:unknown; result?:unknown; }
export interface Requirement { id:string; business:string; title:string;
  dependsOn:string[]; status:"missing"|"implemented"|"verified"; evidence:string[]; }
interface Approval { hash:string; business:string; expiresAt:number; used:boolean; }
interface Principal { tokenHash:string; scopes:string[]; businesses:string[]; }

const sha = (s:string)=>createHash("sha256").update(s).digest("hex");
const now = ()=>Date.now();

export class Enterprise {
  missions = new Map<string,Mission>(); byKey = new Map<string,string>();
  requirements = new Map<string,Requirement>();
  approvals = new Map<string,Approval>(); inbox = new Set<string>();
  outbox = new Map<string,{state:"pending"|"uncertain"|"done"; result?:unknown}>();
  ledger: {business:string; cents:number; synthetic:boolean; key:string}[] = [];
  principals: Principal[] = []; events: string[] = [];
  file?:string; constructor(file?:string){ this.file=file; if(file && existsSync(file)) this.load(); }
  save(){ if(!this.file) return; writeFileSync(this.file, JSON.stringify({
    missions:[...this.missions.values()], requirements:[...this.requirements.values()],
    approvals:[...this.approvals.entries()], inbox:[...this.inbox],
    outbox:[...this.outbox.entries()], ledger:this.ledger, events:this.events, principals:this.principals })); }
  load(){ const d=JSON.parse(readFileSync(this.file!,"utf8"));
    for(const m of d.missions){ this.missions.set(m.id,m); this.byKey.set(m.key,m.id); }
    for(const r of d.requirements) this.requirements.set(r.id,r);
    this.approvals=new Map(d.approvals); this.inbox=new Set(d.inbox);
    this.outbox=new Map(d.outbox); this.ledger=d.ledger; this.events=d.events; this.principals=d.principals??[]; }

  addPrincipal(token:string, scopes:string[], businesses:string[]){
    this.principals.push({tokenHash:sha(token), scopes, businesses}); this.save(); }
  auth(token:string, scope:string, business:string){
    const h=Buffer.from(sha(token));
    const p=this.principals.find(p=>timingSafeEqual(Buffer.from(p.tokenHash),h));
    if(!p || !p.scopes.includes(scope) || !p.businesses.includes(business))
      throw new Error("unauthorized"); }

  addRequirement(r:Requirement){ this.requirements.set(r.id,r); this.save(); return r; }
  brokenDependency(id:string):string|null{ const r=this.requirements.get(id);
    if(!r) return id;
    for(const d of r.dependsOn){ const dep=this.requirements.get(d);
      if(!dep || dep.status==="missing") return d; } return null; }
  missionForRequirement(reqId:string, key:string){
    const r=this.requirements.get(reqId); if(!r) throw new Error("unknown requirement");
    const broken=this.brokenDependency(reqId);
    if(broken) throw new Error(`broken dependency ${broken}`);
    return this.createMission({key, business:r.business, title:r.title, requirementId:reqId}); }
  dashboard(){ const rs=[...this.requirements.values()];
    return { total:rs.length,
      implemented:rs.filter(r=>r.status!=="missing").length,
      verified:rs.filter(r=>r.status==="verified").length,
      missions:this.missions.size,
      completed:[...this.missions.values()].filter(m=>m.status==="completed").length }; }

  createMission(o:{key:string;business:string;title:string;requirementId?:string;
      budgetCents?:number;maxAttempts?:number}){
    const dup=this.byKey.get(o.key);
    if(dup) return {...this.missions.get(dup)!, duplicate:true};
    const m:Mission={ id:randomUUID(), key:o.key, business:o.business, title:o.title,
      requirementId:o.requirementId, status:"queued", fence:0, attempts:0,
      maxAttempts:o.maxAttempts??3, budgetCents:o.budgetCents??0, spentCents:0 };
    this.missions.set(m.id,m); this.byKey.set(o.key,m.id);
    this.events.push(`mission.created ${m.id}`); this.save();
    return {...m, duplicate:false}; }

  claim(id:string, worker:string, leaseMs=30000){
    const m=this.must(id);
    if(m.status==="leased" && (m.leaseExpiresAt??0)>now())
      throw new Error("already leased");
    if(m.status!=="queued" && m.status!=="leased") throw new Error(`not claimable ${m.status}`);
    m.status="leased"; m.worker=worker; m.fence++; m.attempts++;
    m.leaseExpiresAt=now()+leaseMs; this.save();
    return { id:m.id, fence:m.fence, checkpoint:m.checkpoint }; }
  leased(id:string, worker:string, fence:number){ const m=this.must(id);
    if(m.status!=="leased"||m.worker!==worker||m.fence!==fence||(m.leaseExpiresAt??0)<=now())
      throw new Error("stale worker / fencing mismatch"); return m; }
  heartbeat(id:string,worker:string,fence:number,leaseMs=30000){
    const m=this.leased(id,worker,fence); m.leaseExpiresAt=now()+leaseMs; this.save(); }
  checkpoint(id:string,worker:string,fence:number,cp:unknown){
    const m=this.leased(id,worker,fence); m.checkpoint=cp; this.save(); }
  spend(id:string,worker:string,fence:number,cents:number){
    const m=this.leased(id,worker,fence);
    if(m.spentCents+cents>m.budgetCents) throw new Error("budget exhausted (fail-closed)");
    m.spentCents+=cents; this.save(); }
  fail(id:string,worker:string,fence:number){ const m=this.leased(id,worker,fence);
    m.status = m.attempts>=m.maxAttempts ? "dead" : "queued";
    m.worker=undefined; m.leaseExpiresAt=undefined; this.save(); return m.status; }
  resume(id:string){ const m=this.must(id);
    if(m.status!=="dead") throw new Error("not dead");
    m.status="queued"; m.attempts=0; m.fence++; this.save(); }
  cancel(id:string){ const m=this.must(id); m.status="cancelled"; m.fence++;
    m.worker=undefined; this.save(); }
  complete(id:string,worker:string,fence:number,result:unknown){
    const m=this.leased(id,worker,fence); m.status="completed"; m.result=result;
    this.events.push(`mission.completed ${m.id}`); this.save(); return m; }
  must(id:string){ const m=this.missions.get(id);
    if(!m) throw new Error("unknown mission"); return m; }

  approve(action:unknown, business:string, ttlMs=60000){
    const hash=sha(JSON.stringify({action,business,nonce:randomUUID()}));
    this.approvals.set(hash,{hash,business,expiresAt:now()+ttlMs,used:false});
    this.save(); return hash; }
  consumeApproval(hash:string, business:string){ const a=this.approvals.get(hash);
    if(!a||a.business!==business) throw new Error("approval does not bind this exact action/business");
    if(a.used) throw new Error("approval replay rejected");
    if(a.expiresAt<=now()) throw new Error("approval expired");
    a.used=true; this.save(); }

  webhook(eventId:string){ if(this.inbox.has(eventId)) return {duplicate:true};
    this.inbox.add(eventId); this.save(); return {duplicate:false}; }
  effect(key:string, fn:()=>unknown){ const e=this.outbox.get(key);
    if(e?.state==="done") return {duplicate:true, result:e.result};
    if(e?.state==="uncertain") throw new Error("uncertain effect: reconcile before retry");
    this.outbox.set(key,{state:"pending"}); this.save();
    try{ const result=fn(); this.outbox.set(key,{state:"done",result}); this.save();
      return {duplicate:false,result}; }
    catch(err){ this.outbox.set(key,{state:"uncertain"}); this.save(); throw err; } }
  reconcileEffect(key:string, applied:boolean, result?:unknown){
    const e=this.outbox.get(key); if(!e||e.state!=="uncertain")
      throw new Error("not uncertain");
    if(applied){ e.state="done"; e.result=result; } else this.outbox.delete(key);
    this.save(); }

  recordMoney(business:string,cents:number,synthetic:boolean,key:string){
    if(this.ledger.some(l=>l.key===key)) return {duplicate:true};
    this.ledger.push({business,cents,synthetic,key}); this.save();
    return {duplicate:false}; }
  money(business:string){ const rows=this.ledger.filter(l=>l.business===business);
    return { business,
      realCents:rows.filter(l=>!l.synthetic).reduce((s,l)=>s+l.cents,0),
      syntheticCentsExcluded:rows.filter(l=>l.synthetic).reduce((s,l)=>s+l.cents,0) }; }

  // Authenticated bridge / Jarvis read surface (mount behind HTTP in TRIAPP).
  dispatch(token:string, method:string, business:string, payload:any={}){
    const scope = method.startsWith("jarvis.") ? "read" : "write";
    this.auth(token, scope, business);
    switch(method){
      case "mission.create": return this.createMission({business,...payload});
      case "mission.list": return [...this.missions.values()].filter(m=>m.business===business);
      case "jarvis.today": return { business, dashboard:this.dashboard(),
        money:this.money(business), production:"NO-GO" };
      case "jarvis.missions": return [...this.missions.values()].filter(m=>m.business===business);
      default: throw new Error(`unknown method ${method}`); } }
}
