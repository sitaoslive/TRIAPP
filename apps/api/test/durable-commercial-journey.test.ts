import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { DurableCustomerJourney } from "../src/modules/revenue/durable-customer-journey.js";
import { GhlAdapter } from "../src/modules/integrations/ghl-adapter.js";
import { StripeCheckoutAdapter } from "../src/modules/integrations/stripe-checkout.js";
import { StripeHttpAdapter } from "../src/modules/integrations/external-adapters.js";
import { DurableRevenueCatalogue } from "../src/modules/revenue-engine/durable-catalogue.js";
import { CustomerJourneyEngine } from "../src/modules/revenue/customer-journey.js";

describe("durable commercial journey (synthetic provider transport)",()=>{
 const closers:Array<()=>Promise<void>>=[];
 afterEach(async()=>{while(closers.length)await closers.pop()?.()});
 async function setup(options:{wrongAmount?:boolean;wrongContact?:boolean;ambiguous?:boolean;fractionalCrm?:boolean;revokeConsentDuringReadback?:boolean}={}){
  const db=new SqliteDatabaseClient(":memory:");closers.push(()=>db.close());await applyCoreSchema(db);
  const app=buildApiApplication({db,logger:createLogger("error",()=>{}),config:loadConfig({NODE_ENV:"test",PORT:"0",LOG_LEVEL:"error",
    TRINITY_AUTH_TOKEN_SECRET:"synthetic-test-secret-at-least-32-chars",TRINITY_PREPAID_ONLY:"true"})});
  const s=app.services;
  const {workspace}=await s.workspaces.createWorkspace({slug:"commercial-sandbox",name:"Sandbox",ownerUserId:"owner"});
  const workspaceId=workspace.id;
  const customer=await s.unifiedCommercial.upsertCustomerProfile({workspaceId,actorUserId:"owner",email:"buyer@example.invalid",fullName:"Test Buyer",consentStatus:"granted"});
  const product=await s.commerce.registerProduct({workspaceId,code:"START",name:"Existing product",priceCents:1300,stripePriceId:"price_synthetic",checkoutEnabled:true});
  const order=await s.commerce.createOrder({workspaceId,productId:product.id,customerRef:customer.customerId});
  for(const [entityType,internalEntityId,externalEntityId] of [["contact",customer.customerId,"ct1"],["opportunity",order.id,"opp1"]] as const){
    await s.ghlSync.recordSyncMapping({workspaceId,locationId:"loc1",entityType,internalEntityId,externalEntityId,sourceOfTruth:"ghl",verifiedReadAfterWrite:false});
  }
  let writes=0;
  const ghl=new GhlAdapter({apiKey:"synthetic",locationId:"loc1",fetchImpl:async url=>{
    const u=String(url);
    if(options.revokeConsentDuringReadback && u.includes("/contacts/ct1")) await db.query("UPDATE customer_profiles SET consent_status=$1 WHERE id=$2",["revoked",customer.customerId]);
    const data=u.includes("/contacts/ct1")?{contact:{id:"ct1",locationId:"loc1",email:options.wrongContact?"other@example.invalid":"buyer@example.invalid"}}
      :u.includes("/opportunities/opp1")?{opportunity:{id:"opp1",contactId:"ct1",pipelineId:"p1",pipelineStageId:"stage1",status:"open",monetaryValue:options.fractionalCrm?13.001:13}}
      :{pipelines:[{id:"p1",stages:[{id:"stage1"}]}]};
    return new Response(JSON.stringify(data),{status:200});
  }});
  const stripe=new StripeCheckoutAdapter({secretKey:["sk","live","synthetic_fixture"].join("_"),allowLive:true,
    successUrl:"https://example.invalid/success",cancelUrl:"https://example.invalid/cancel",
    fetchImpl:async (_url,init)=>{
      if(init?.method==="POST"){
        writes++; if(options.ambiguous)throw new Error("synthetic timeout");
        return new Response(JSON.stringify({id:"cs_synthetic",url:"https://example.invalid/checkout"}),{status:200});
      }
      return new Response(JSON.stringify({id:"cs_synthetic",client_reference_id:order.id,status:"open",payment_status:"unpaid",
        amount_total:options.wrongAmount?1400:1300,currency:"usd"}),{status:200});
    }});
  const create=()=>new DurableCustomerJourney({db,workspaces:s.workspaces,governance:s.governance,emergency:s.emergency,flags:s.flags,ghl,
    ghlSync:s.ghlSync,ghlLocationId:"loc1",stripe,outbox:s.outbox});
  await s.flags.setFlag({flagKey:"commerce_checkout",scopeType:"workspace",scopeId:workspaceId,enabled:true,owner:"owner",purpose:"synthetic",rollbackBehavior:"halt"});
  const payload={orderId:order.id,productId:product.id,amountCents:1300,currency:"USD",stripePriceId:"price_synthetic",
    customerId:customer.customerId,ghlContactId:"ct1",ghlOpportunityId:"opp1"};
  const approval=await s.governance.createApprovalRequest({workspaceId,requestedBy:"owner",actionType:"commerce.checkout.create",targetId:order.id,summary:"synthetic checkout",payload});
  await s.governance.decideApproval({workspaceId,approvalId:approval.id,decidedBy:"owner",decision:"approved",reason:"synthetic"});
  const args={workspaceId,orderId:order.id,actorUserId:"owner",approvalId:approval.id};
  const secret="synthetic_webhook_signing_fixture";
  const adapter=new StripeHttpAdapter({webhookSecret:secret});
  const payment=async(livemode:boolean,sessionId="cs_synthetic")=>{
    const rawBody=JSON.stringify({type:"checkout.session.completed",livemode,data:{object:{id:sessionId,status:"complete",payment_status:"paid",amount_total:1300,currency:"usd",metadata:{workspaceId,orderId:order.id}}}});
    const t=Math.floor(Date.now()/1000);
    return s.commerce.ingestSignedStripePaymentWebhook({rawBody,stripeSignatureHeader:"t="+t+",v1="+createHmac("sha256",secret).update(t+"."+rawBody).digest("hex"),stripeAdapter:adapter});
  };
  return {app,db,s,create,args,order,workspaceId,payment,writes:()=>writes};
 }
 it("links GHL readback to one approved checkout, survives recomposition, grants once from signed live payment",async()=>{
  const {create,args,s,workspaceId,payment,writes,db}=await setup();
  expect((await create().createCheckout(args)).status).toBe("session_created");
  expect(await create().createCheckout(args)).toMatchObject({replayed:true,checkoutUrl:null});
  expect(writes()).toBe(1);
  expect((await s.ghlSync.listWorkspaceSyncRecords(workspaceId)).every(m=>m.syncStatus==="synced")).toBe(true);
  expect((await create().status(workspaceId,args.orderId,"owner")).verifiedPayment).toBe(false);
  await expect(payment(false)).rejects.toThrow(/test-mode/);
  await expect(payment(true,"wrong-session")).rejects.toThrow(/signed live session/);
  await expect(s.commerce.verifyPaymentAndGrantEntitlement({workspaceId,orderId:args.orderId,externalPaymentId:"cs_synthetic",paymentFeeCents:0,paymentSignatureVerified:true})).rejects.toThrow();
  expect(await payment(true)).toMatchObject({deduplicated:false});
  expect(await payment(true)).toMatchObject({deduplicated:true});
  expect(await create().status(workspaceId,args.orderId,"owner")).toMatchObject({verifiedPayment:true,verifiedProfitCents:null,deliveryManifest:null});
  expect(Number((await db.query<{n:number}>("SELECT COUNT(*) n FROM entitlements")).rows[0]?.n)).toBe(1);
 });
 it("rejects fractional CRM amounts and consent revoked during readback before checkout",async()=>{
  const fractional=await setup({fractionalCrm:true});
  await expect(fractional.create().createCheckout(fractional.args)).rejects.toThrow(/readback does not match/);
  expect(fractional.writes()).toBe(0);
  const revoked=await setup({revokeConsentDuringReadback:true});
  await expect(revoked.create().createCheckout(revoked.args)).rejects.toThrow(/Order changed before checkout claim/);
  expect(revoked.writes()).toBe(0);
 });
 it("rejects legacy unbound approvals before external writes",async()=>{
  const {create,args,s,workspaceId,writes}=await setup();
  const unbound=await s.governance.createApprovalRequest({workspaceId,requestedBy:"owner",actionType:"commerce.checkout.create",targetId:args.orderId,summary:"unbound"});
  await s.governance.decideApproval({workspaceId,approvalId:unbound.id,decidedBy:"owner",decision:"approved",reason:"synthetic"});
  await expect(create().createCheckout({...args,approvalId:unbound.id})).rejects.toThrow(/payload-bound/);
  expect(writes()).toBe(0);
 });
 it("parks mismatched price and refuses any repeat or payment; does not expose the checkout link",async()=>{
  const {create,args,payment,writes}=await setup({wrongAmount:true});
  await expect(create().createCheckout(args)).rejects.toThrow(/readback mismatch/);
  expect(await create().createCheckout(args)).toMatchObject({status:"reconciliation_required",checkoutUrl:null,replayed:true});
  expect(writes()).toBe(1);await expect(payment(true)).rejects.toThrow();
 });
 it("rejects incorrect GHL contact and unauthorized workspace before any checkout",async()=>{
  const {create,args,writes}=await setup({wrongContact:true});
  await expect(create().createCheckout({...args,actorUserId:"stranger"})).rejects.toThrow();
  await expect(create().createCheckout(args)).rejects.toThrow(/readback does not match/);
  expect(writes()).toBe(0);
 });
 it("does not retry an ambiguous write across runtime restarts",async()=>{
  const {create,args,writes}=await setup({ambiguous:true});
  await expect(create().createCheckout(args)).rejects.toThrow();
  expect(await create().createCheckout(args)).toMatchObject({status:"reconciliation_required",checkoutUrl:null});
  expect(writes()).toBe(1);
 });
 it("persists business, existing product association and marketplace readiness across service reconstruction",async()=>{
  const {db,s,workspaceId,order}=await setup();
  const cat=()=>new DurableRevenueCatalogue(db,s.workspaces);
  const input={workspaceId,actorUserId:"owner",typeId:"digital_courses" as const,name:"Existing training"};
  const b=await cat().registerBusiness(input);
  expect((await cat().registerBusiness(input)).id).toBe(b.id);
  const link={workspaceId,actorUserId:"owner",businessId:b.id,productId:order.productId,format:"video"};
  expect(await cat().linkExistingProduct(link)).toMatchObject({deliveryVerified:false});
  expect(await cat().linkExistingProduct(link)).toMatchObject({deliveryVerified:false});
  expect(await cat().assessMarketplace({workspaceId,actorUserId:"owner",businessId:b.id,marketplaceId:"own_store"})).toMatchObject({liveVerified:false});
  const inventory=await cat().list(workspaceId,"owner");
  expect(inventory.businesses).toHaveLength(1);expect(inventory.products).toHaveLength(1);expect(inventory.marketplaces).toHaveLength(1);
  await expect(cat().list(workspaceId,"stranger")).rejects.toThrow();
 });
 it("never invokes real ports from synthetic journey, nor advances a missing live payment verifier",async()=>{
  const unsafe=new CustomerJourneyEngine({syncCrm:async()=>{throw new Error("unexpected external call")}});
  const input={workspaceId:"ws",product:{sku:"existing",name:"Existing",priceCents:13,currency:"USD"},customerName:"Synthetic",customerEmail:"sample@example.invalid"};
  const synthetic=unsafe.start({...input,synthetic:true});await unsafe.prepareFunnel(synthetic.id,{ownerApproved:false});await unsafe.createCheckout(synthetic.id);
  expect((await unsafe.verifyPayment(synthetic.id)).verifiedRevenueCents).toBe(0);
  const live=new CustomerJourneyEngine({syncCrm:async()=>({contactId:"c",opportunityId:"o"}),
    createCheckout:async()=>({sessionId:"s",checkoutUrl:"https://example.invalid",mode:"live"})});
  const j=live.start({...input,synthetic:false});await live.prepareFunnel(j.id,{ownerApproved:true});await live.createCheckout(j.id);
  await expect(live.verifyPayment(j.id)).rejects.toThrow();expect(live.get(j.id).step).toBe("blocked");
 });
});
