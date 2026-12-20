import { randomUUID } from "node:crypto";
import type { DatabaseClient, QueryExecutor } from "../../db/types.js";
import { ConflictError, AppError } from "../../errors/app-error.js";
type Status = "completed" | "ambiguous" | "unexpected_charge";
export class OptimizerDispatchGate {
 constructor(private readonly db: DatabaseClient, private readonly dailyRequests: number, private readonly dailyTokens: number, private readonly maxInFlight: number) {}
 private async usage(tx: QueryExecutor, now: Date) {
  const r = await tx.query<{ calls: number | string; tokens: number | string; in_flight: number | string; unexpected: number | string }>(
   `SELECT COALESCE(SUM(CASE WHEN created_at >= $1 THEN 1 ELSE 0 END),0) AS calls,
     COALESCE(SUM(CASE WHEN created_at >= $1 THEN planned_tokens ELSE 0 END),0) AS tokens,
     COALESCE(SUM(CASE WHEN status = 'held' OR status = 'ambiguous' THEN 1 ELSE 0 END),0) AS in_flight,
     COALESCE(SUM(CASE WHEN status = 'unexpected_charge' THEN 1 ELSE 0 END),0) AS unexpected
     FROM ai_optimizer_dispatches WHERE provider='omniroute'`, [new Date(now.getTime()-86400000).toISOString()]);
  const row=r.rows[0]; return {calls:Number(row?.calls??0),tokens:Number(row?.tokens??0),inFlight:Number(row?.in_flight??0),unexpected:Number(row?.unexpected??0)};
 }
 private fits(u: Awaited<ReturnType<OptimizerDispatchGate["usage"]>>, tokens:number) {
  return u.unexpected===0 && u.calls<this.dailyRequests && u.tokens+tokens<=this.dailyTokens && u.inFlight<this.maxInFlight;
 }
 public async canUseFree(tokens:number, now=new Date()) { return this.fits(await this.usage(this.db,now),tokens); }
 public async claim(p:{workspaceId:string;idempotencyKey:string;provider:string;modelId:string;plannedTokens:number},now=new Date(), reserve?: (tx: QueryExecutor) => Promise<void>) {
  return this.db.withTransaction(async tx=>{
   if(this.db.engine==="postgres") await tx.query("SELECT pg_advisory_xact_lock(547210, 17)");
   const existing=await tx.query("SELECT id FROM ai_optimizer_dispatches WHERE workspace_id=$1 AND idempotency_key=$2",[p.workspaceId,p.idempotencyKey]);
   if(existing.rowCount) throw new ConflictError("Optimizer request already admitted; do not repeat dispatch","IDEMPOTENCY_CONFLICT");
   if(p.provider==="omniroute" && !this.fits(await this.usage(tx,now),p.plannedTokens)) throw new AppError({message:"Free inference capacity exhausted or halted",code:"RATE_LIMITED",statusCode:429});
   const id=randomUUID(),stamp=now.toISOString();
   await tx.query("INSERT INTO ai_optimizer_dispatches(id,workspace_id,idempotency_key,provider,model_id,planned_tokens,status,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,'held',$7,$7)",[id,p.workspaceId,p.idempotencyKey,p.provider,p.modelId,p.plannedTokens,stamp]);
   if (reserve) await reserve(tx);
   return id;
  });
 }
 public async finish(id:string,status:Status, settle?: (tx: QueryExecutor) => Promise<void>) {
  await this.db.withTransaction(async tx => {
   const updated = await tx.query("UPDATE ai_optimizer_dispatches SET status=$1,updated_at=$2 WHERE id=$3 AND status='held'",[status,new Date().toISOString(),id]);
   if (updated.rowCount !== 1) throw new ConflictError("Optimizer dispatch state changed; reconcile before reporting outcome");
   if (settle) await settle(tx);
  });
 }
}
