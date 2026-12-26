import { createHash } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { ConflictError, NotFoundError } from "../../errors/app-error.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";
import { approvalPayloadHash, type GovernanceService } from "../governance/governance-service.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import { FLAG_COMMERCE_CHECKOUT, type FeatureFlagService } from "../flags/feature-flags.js";
import type { GhlAdapter } from "../integrations/ghl-adapter.js";
import type { GhlSyncRegistryService } from "../integrations/ghl-sync-registry.js";
import type { StripeCheckoutAdapter } from "../integrations/stripe-checkout.js";
import type { EventOutboxService } from "../events/outbox-service.js";

type Order = { id:string; customer_ref:string; amount_cents:number|string; status:string; product_id:string;
  checkout_enabled:boolean|number; stripe_price_id:string|null; code:string; currency:string; price_cents:number|string;
  normalized_email:string; ambiguous_merge_flagged:boolean|number; consent_status:string };
type Binding = { order_id:string; status:string; stripe_session_id:string|null; checkout_url:string|null;
  request_sha256:string; ghl_contact_id:string; ghl_opportunity_id:string };
const digest=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Production adapter over existing orders, customer profiles, GHL mappings and ledger.
 * No parallel journey state machine, payment records, or synthetic provider path. */
export class DurableCustomerJourney {
  public constructor(private readonly deps:{
    db:DatabaseClient; workspaces:WorkspaceService; governance:GovernanceService;
    emergency:EmergencyControlsService; flags:FeatureFlagService; ghl:GhlAdapter;
    ghlSync:GhlSyncRegistryService; ghlLocationId?:string; stripe:StripeCheckoutAdapter;
    outbox:EventOutboxService;
  }){}

  private async order(workspaceId:string,orderId:string):Promise<Order>{
    const row=(await this.deps.db.query<Order>(`SELECT o.id,o.customer_ref,o.amount_cents,o.status,o.product_id,
      p.checkout_enabled,p.stripe_price_id,p.code,p.currency,p.price_cents,c.normalized_email,c.ambiguous_merge_flagged,c.consent_status
      FROM orders o JOIN products p ON p.id=o.product_id AND p.workspace_id=o.workspace_id
      JOIN customer_profiles c ON c.id=o.customer_ref AND c.workspace_id=o.workspace_id
      WHERE o.id=$1 AND o.workspace_id=$2`,[orderId,workspaceId])).rows[0];
    if(!row) throw new NotFoundError("Order with an explicitly linked workspace customer required");
    return row;
  }

  /** Reconcile existing GHL bindings: provider response must match contact, location,
   * opportunity, pipeline and commercial amount, rather than caller-supplied booleans. */
  public async verifyCrm(workspaceId:string,orderId:string,actorUserId:string){
    await this.deps.workspaces.assertWorkspaceAccess(workspaceId,actorUserId,"owner");
    const order=await this.order(workspaceId,orderId);
    const location=this.deps.ghlLocationId;
    if(!location||order.ambiguous_merge_flagged||order.consent_status!=="granted")
      throw new ConflictError("Configured GHL location, unambiguous customer and authorized contact data required");
    const mappings=await this.deps.ghlSync.listWorkspaceSyncRecords(workspaceId);
    const contact=mappings.find(m=>m.entityType==="contact"&&m.internalEntityId===order.customer_ref);
    const opportunity=mappings.find(m=>m.entityType==="opportunity"&&m.internalEntityId===orderId);
    if(!contact||!opportunity||contact.locationId!==location||opportunity.locationId!==location)
      throw new ConflictError("Bind existing GHL contact and opportunity to this customer/order before verification");
    const [c,o,pipelines]=await Promise.all([this.deps.ghl.getContact(contact.externalEntityId),
      this.deps.ghl.getOpportunity(opportunity.externalEntityId),this.deps.ghl.listPipelines()]);
    if(c.id!==contact.externalEntityId||c.locationId!==location||c.email?.trim().toLowerCase()!==order.normalized_email||
       o.id!==opportunity.externalEntityId||o.contactId!==c.id||o.status!=="open"||
       !pipelines.some(p=>p.id===o.pipelineId&&p.stages.some(s=>s.id===o.pipelineStageId))||
       typeof o.monetaryValue!=="number"||!Number.isFinite(o.monetaryValue)||
       !Number.isSafeInteger(Number(order.amount_cents))||o.monetaryValue!==Number(order.amount_cents)/100)
      throw new ConflictError("GHL provider readback does not match order, customer, open pipeline stage or amount");
    for(const m of [contact,opportunity]){
      await this.deps.ghlSync.recordSyncMapping({workspaceId,locationId:location,entityType:m.entityType,
        internalEntityId:m.internalEntityId,externalEntityId:m.externalEntityId,sourceOfTruth:m.sourceOfTruth,
        verifiedReadAfterWrite:true});
    }
    return {contactId:c.id,opportunityId:o.id,locationId:location,verified:true as const,
      approvalPayload:{orderId,productId:order.product_id,amountCents:Number(order.amount_cents),currency:"USD",
        stripePriceId:order.stripe_price_id,customerId:order.customer_ref,ghlContactId:c.id,ghlOpportunityId:o.id}};
  }

  private async binding(workspaceId:string,orderId:string){
    return (await this.deps.db.query<Binding>("SELECT order_id,status,stripe_session_id,checkout_url,request_sha256,ghl_contact_id,ghl_opportunity_id FROM commercial_checkout_bindings WHERE workspace_id=$1 AND order_id=$2",[workspaceId,orderId])).rows[0];
  }

  /** A single approval-bound checkout session. A crash or ambiguous provider
   * outcome parks the claim; no blind retries and no automatic charge. */
  public async createCheckout(input:{workspaceId:string;orderId:string;actorUserId:string;approvalId:string}){
    const {workspaceId,orderId,actorUserId,approvalId}=input;
    await this.deps.workspaces.assertWorkspaceAccess(workspaceId,actorUserId,"owner");
    await this.deps.emergency.assertExecutionNotHalted(workspaceId);
    await this.deps.flags.assertEnabled(FLAG_COMMERCE_CHECKOUT,workspaceId);
    const order=await this.order(workspaceId,orderId);
    const previous=await this.binding(workspaceId,orderId);
    if(previous) return {status:previous.status,sessionId:previous.stripe_session_id,
      checkoutUrl:null,replayed:true}; // Never reissue a potentially stale, paid or expired link.
    if(order.status!=="pending_payment"||!order.checkout_enabled||!order.stripe_price_id||
       !Number.isSafeInteger(Number(order.amount_cents))||Number(order.amount_cents)!==Number(order.price_cents)||order.currency!=="USD"||Number(order.amount_cents)<=0)
      throw new ConflictError("Current enabled catalog price and pending order required");
    if(this.deps.stripe.mode()!=="live") throw new ConflictError("Live Stripe configuration required; test sessions cannot enter this journey");
    const crm=await this.verifyCrm(workspaceId,orderId,actorUserId);
    const payload={orderId,productId:order.product_id,amountCents:Number(order.amount_cents),currency:"USD",
      stripePriceId:order.stripe_price_id,customerId:order.customer_ref,ghlContactId:crm.contactId,ghlOpportunityId:crm.opportunityId};
    const hash=digest(payload),now=new Date().toISOString();
    await this.deps.db.withTransaction(async tx=>{
      const current=await tx.query(`SELECT o.id FROM orders o
        JOIN products p ON p.id=o.product_id AND p.workspace_id=o.workspace_id
        JOIN customer_profiles c ON c.id=o.customer_ref AND c.workspace_id=o.workspace_id
        WHERE o.workspace_id=$1 AND o.id=$2 AND o.status='pending_payment' AND o.amount_cents=$3
        AND o.product_id=$4 AND o.customer_ref=$5 AND p.price_cents=$3 AND p.currency='USD'
        AND p.checkout_enabled=true AND p.stripe_price_id=$6 AND c.normalized_email=$7
        AND c.consent_status='granted' AND c.ambiguous_merge_flagged=false`+(this.deps.db.engine==="postgres"?" FOR UPDATE OF o,p,c":""),
        [workspaceId,orderId,Number(order.amount_cents),order.product_id,order.customer_ref,order.stripe_price_id,order.normalized_email]);
      if(current.rowCount!==1) throw new ConflictError("Order changed before checkout claim");
      const approval=await this.deps.governance.consumeApprovalForExecution({workspaceId,approvalId,consumedBy:actorUserId,
        actionType:"commerce.checkout.create",targetId:orderId,payload,maxCostCents:0,tx});
      if(approval.payloadHash!==approvalPayloadHash({actionType:"commerce.checkout.create",targetId:orderId,estimatedCostCents:approval.estimatedCostCents,payload}))
        throw new ConflictError("Explicit checkout payload-bound approval required");
      await tx.query(`INSERT INTO commercial_checkout_bindings (order_id,workspace_id,customer_id,approval_id,request_sha256,ghl_contact_id,ghl_opportunity_id,status,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'claimed',$8,$8)`,[orderId,workspaceId,order.customer_ref,approvalId,hash,crm.contactId,crm.opportunityId,now]);
    });
    try{
      await this.deps.emergency.assertExecutionNotHalted(workspaceId);
      await this.deps.flags.assertEnabled(FLAG_COMMERCE_CHECKOUT,workspaceId);
      const session=await this.deps.stripe.createCheckoutSession({workspaceId,clientReferenceId:orderId,
        lineItems:[{stripePriceId:order.stripe_price_id}],customerEmail:order.normalized_email,
        ownerApproved:true,idempotencyKey:"commercial-checkout:"+orderId,metadata:{workspaceId,orderId}});
      // Save known remote identity even when readback or pricing fails; never expose unverified URL.
      await this.deps.db.query("UPDATE commercial_checkout_bindings SET stripe_session_id=$1,updated_at=$2 WHERE workspace_id=$3 AND order_id=$4 AND status='claimed'",
        [session.sessionId,new Date().toISOString(),workspaceId,orderId]);
      const proof=await this.deps.stripe.retrieveCheckoutSession(session.sessionId);
      if(session.mode!=="live"||proof.sessionId!==session.sessionId||proof.clientReferenceId!==orderId||
        proof.amountTotalCents!==Number(order.amount_cents)||proof.currency?.toLowerCase()!=="usd"||
        proof.status!=="open"||proof.paymentStatus!=="unpaid")
        throw new ConflictError("Checkout readback mismatch; link withheld and reconciliation required");
      await this.deps.db.withTransaction(async tx=>{
        const changed=await tx.query("UPDATE commercial_checkout_bindings SET status='session_created',checkout_url=$1,updated_at=$2 WHERE workspace_id=$3 AND order_id=$4 AND status='claimed'",
          [session.checkoutUrl,new Date().toISOString(),workspaceId,orderId]);
        if(changed.rowCount!==1) throw new ConflictError("Checkout claim changed");
        await this.deps.outbox.enqueue({workspaceId,eventId:"commerce.checkout.created:"+orderId,eventType:"commerce.checkout.created",
          payload:{orderId,sessionId:session.sessionId,verifiedRevenue:false}},tx);
      });
      return {status:"session_created",sessionId:session.sessionId,checkoutUrl:session.checkoutUrl,replayed:false};
    }catch(error){
      await this.deps.db.query("UPDATE commercial_checkout_bindings SET status='reconciliation_required',updated_at=$1 WHERE workspace_id=$2 AND order_id=$3 AND status='claimed'",
        [new Date().toISOString(),workspaceId,orderId]);
      throw error;
    }
  }

  public async status(workspaceId:string,orderId:string,actorUserId:string){
    await this.deps.workspaces.assertWorkspaceAccess(workspaceId,actorUserId,"owner");
    const order=await this.order(workspaceId,orderId);
    const binding=await this.binding(workspaceId,orderId);
    const entitlement=(await this.deps.db.query<{id:string;status:string}>("SELECT id,status FROM entitlements WHERE workspace_id=$1 AND order_id=$2",[workspaceId,orderId])).rows[0];
    const delivery=(await this.deps.db.query<{id:string;artifact_count:number}>("SELECT id,artifact_count FROM delivery_records WHERE workspace_id=$1 AND order_id=$2 ORDER BY delivered_at DESC LIMIT 1",[workspaceId,orderId])).rows[0];
    const support=await this.deps.db.query<{id:string;approval_status:string}>("SELECT id,approval_status FROM customer_conversations WHERE workspace_id=$1 AND customer_id=$2 ORDER BY updated_at DESC LIMIT 20",[workspaceId,order.customer_ref]);
    const paid=Boolean(binding?.status==="session_created"&&["payment_verified","fulfilled"].includes(order.status)&&entitlement?.status==="active");
    return {orderId,productId:order.product_id,orderStatus:order.status,checkout:binding?.status??"not_started",
      sessionId:binding?.stripe_session_id??null,verifiedPayment:paid,verifiedEntitlementId:paid?entitlement?.id:null,
      deliveryManifest:paid&&delivery?{id:delivery.id,artifactCount:Number(delivery.artifact_count),externalDeliveryVerified:false}:null,
      supportConversations:support.rows,profitStatus:"unknown_pending_cost_and_settlement_reconciliation",
      verifiedProfitCents:null};
  }
}
