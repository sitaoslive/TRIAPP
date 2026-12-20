import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { WebhookGateway } from "../src/modules/webhooks/webhook-gateway.js";
import { GhlSyncRegistryService } from "../src/modules/integrations/ghl-sync-registry.js";
import { GhlRestV2Adapter } from "../src/modules/integrations/external-adapters.js";
import { GhlReconciliationService } from "../src/modules/integrations/ghl-reconciliation.js";

async function setup() {
 const db=new SqliteDatabaseClient(":memory:");await applyCoreSchema(db);const ws=new WorkspaceService(db);
 const {workspace:{id:workspaceId}}=await ws.createWorkspace({slug:"sandbox-ghl",name:"Sandbox GHL",ownerUserId:"sandbox-owner"});
 const {workspace:{id:otherId}}=await ws.createWorkspace({slug:"sandbox-other",name:"Other",ownerUserId:"sandbox-owner"});
 const registry=new GhlSyncRegistryService(db),gateway=new WebhookGateway(db,new EventOutboxService(db));
 const {publicKey,privateKey}=generateKeyPairSync("ed25519"); const publicKeyPem=publicKey.export({type:"spki",format:"pem"}).toString();
 const bind={workspaceId,locationId:"sandbox-loc",entityType:"contact" as const,internalEntityId:"internal-contact",externalEntityId:"external-contact"};
 const ingest=(data:object,signatureOverride?:string)=>{const rawBody=JSON.stringify(data);return gateway.ingestGhl({rawBody,publicKeyPem,expectedLocationId:bind.locationId,expectedWorkspaceId:bind.workspaceId,signatureBase64:signatureOverride??sign(null,Buffer.from(rawBody),privateKey).toString("base64")});};
 const event={type:"ContactUpdate",locationId:bind.locationId,id:bind.externalEntityId};
 return {db,registry,bind,otherId,ingest,event};
}
describe("GHL durable signed intake and trusted reconciliation",()=>{
 it("checks location, trusted mapping, signature, workspace and exact replay; persists one receipt/outbox",async()=>{const s=await setup();try{
   await expect(s.ingest(s.event)).rejects.toMatchObject({statusCode:409});
   await s.registry.recordSyncMapping({...s.bind,sourceOfTruth:"ghl",verifiedReadAfterWrite:true});
   await expect(s.ingest({...s.event,locationId:"foreign"})).rejects.toMatchObject({statusCode:403});
   await expect(s.ingest({...s.event,workspaceId:s.otherId})).rejects.toMatchObject({statusCode:403});
   await expect(s.ingest(s.event,"bad")).rejects.toMatchObject({statusCode:403});
   await expect(s.ingest({...s.event,type:"PaymentReceived"})).rejects.toMatchObject({statusCode:400});
   const results=await Promise.all([s.ingest(s.event),s.ingest(s.event)]);
   expect(results.map(r=>r.status).sort()).toEqual(["accepted","duplicate"]);
   expect((await s.db.query("SELECT id FROM webhook_receipts")).rowCount).toBe(1);
   expect((await s.db.query("SELECT event_id FROM event_outbox WHERE event_type = 'webhook.ghl.received'")).rowCount).toBe(1);
   const [r]=await s.registry.listWorkspaceSyncRecords(s.bind.workspaceId);expect(r?.syncStatus).toBe("pending_verification");expect(r?.lastKnownVersion).toBe(2);
 }finally{await s.db.close()}});
 it("disallows stale or conflicting identity writes and rejects ambiguous verified mappings",async()=>{const s=await setup();try{
   const original=await s.registry.recordSyncMapping({...s.bind,sourceOfTruth:"ghl",verifiedReadAfterWrite:true,incomingVersion:3});
   const stale=await s.registry.recordSyncMapping({...s.bind,externalEntityId:"wrong",sourceOfTruth:"ghl",verifiedReadAfterWrite:true,incomingVersion:2});expect(stale.syncStatus).toBe("conflict");
   const changed=await s.registry.recordSyncMapping({...s.bind,externalEntityId:"wrong",sourceOfTruth:"ghl",verifiedReadAfterWrite:true,incomingVersion:4});expect(changed.syncStatus).toBe("conflict");
   expect((await s.registry.listWorkspaceSyncRecords(s.bind.workspaceId))[0]).toEqual(original);
   await s.registry.recordSyncMapping({...s.bind,workspaceId:s.otherId,sourceOfTruth:"ghl",verifiedReadAfterWrite:true});await expect(s.ingest(s.event)).rejects.toMatchObject({statusCode:409});
 }finally{await s.db.close()}});
 it("uses actual scoped provider readback and fails closed on foreign identity",async()=>{const s=await setup();try{
   const adapter=new GhlRestV2Adapter({apiKey:"fixture",locationId:s.bind.locationId,workspaceId:s.bind.workspaceId,baseUrl:"https://sandbox.invalid",fetchImpl:async(url,init)=>{expect(String(url)).toBe("https://sandbox.invalid/contacts/external-contact");expect(init?.method).toBe("GET");return Response.json({contact:{id:s.bind.externalEntityId,locationId:s.bind.locationId,dnd:true}})}});
   const service=new GhlReconciliationService(s.db,adapter,s.registry);await expect(service.reconcile({...s.bind,workspaceId:s.otherId})).rejects.toMatchObject({statusCode:403});const result=await service.reconcile(s.bind);expect(result.record.syncStatus).toBe("synced");expect(result.paymentAuthorized).toBe(false);expect(result.dndObserved).toBe(true);
   await s.ingest(s.event);const again=await service.reconcile(s.bind);expect(again.record.lastKnownVersion).toBe(3);
   const foreign=new GhlRestV2Adapter({apiKey:"fixture",locationId:s.bind.locationId,workspaceId:s.bind.workspaceId,fetchImpl:async()=>Response.json({contact:{id:s.bind.externalEntityId,locationId:"foreign"}})});
   await expect(new GhlReconciliationService(s.db,foreign,s.registry).reconcile(s.bind)).rejects.toMatchObject({statusCode:403});
 }finally{await s.db.close()}});
});
