import { dnaReadAuthoredPortfolio } from "../business-dna/business-dna.js";
import { createHash } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { ConflictError, NotFoundError, ValidationError } from "../../errors/app-error.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";
import { BusinessRegistry, type BusinessTypeId } from "./business-registry.js";
import { MarketplaceRegistry, type MarketplaceId } from "./marketplaces.js";

const identity=(...parts:string[])=>createHash("sha256").update(JSON.stringify(parts)).digest("hex");
/** Persistent catalogue over the existing revenue tables. A business is an internal
 * supervised record only. Product associations reuse canonical products; a marketplace
 * assessment never manufactures connection evidence or grants external permission. */
export class DurableRevenueCatalogue {
  public constructor(private readonly db:DatabaseClient,private readonly workspaces:WorkspaceService){}
  public async registerBusiness(input:{workspaceId:string;actorUserId:string;typeId:BusinessTypeId;name:string}){
    await this.workspaces.assertWorkspaceAccess(input.workspaceId,input.actorUserId,"owner");
    const b=new BusinessRegistry().createBusiness({workspaceId:input.workspaceId,typeId:input.typeId,
      name:input.name,automationMode:"supervised",dailySpendCapMinor:0,monthlySpendCapMinor:0});
    const id="business:"+identity(b.workspaceId,b.typeId,b.slug);
    const snapshot={...b,id};
    await this.db.query(`INSERT INTO revenue_businesses
      (id,workspace_id,business_type,brand_code,name,status,automation_mode,daily_spend_limit_minor,monthly_budget_minor,currency,snapshot,created_at,updated_at)
      VALUES ($1,$2,$3,$4,$5,'active','supervised',0,0,'USD',$6,$7,$7) ON CONFLICT (id) DO NOTHING`,
      [id,b.workspaceId,b.typeId,b.brandId,b.name,JSON.stringify(snapshot),b.createdAt]);
    const existing=(await this.db.query<{snapshot:unknown}>("SELECT snapshot FROM revenue_businesses WHERE id=$1 AND workspace_id=$2",[id,b.workspaceId])).rows[0];
    if(!existing)throw new ConflictError("Business registration could not be reconciled");
    return typeof existing.snapshot==="string"?JSON.parse(existing.snapshot):existing.snapshot;
  }
  private async assertBusiness(workspaceId:string,businessId:string){
    const row=(await this.db.query<{status:string}>("SELECT status FROM revenue_businesses WHERE id=$1 AND workspace_id=$2",[businessId,workspaceId])).rows[0];
    if(!row)throw new NotFoundError("Business not found in workspace");
    if(row.status!=="active")throw new ConflictError("Business inactive");
  }
  public async linkExistingProduct(input:{workspaceId:string;actorUserId:string;businessId:string;productId:string;format:string}){
    await this.workspaces.assertWorkspaceAccess(input.workspaceId,input.actorUserId,"owner");
    await this.assertBusiness(input.workspaceId,input.businessId);
    if(!["pdf","zip","video","audio","template","software","digital"].includes(input.format))throw new ValidationError("Unsupported draft delivery format");
    const p=(await this.db.query<{code:string;price_cents:number|string;currency:string}>("SELECT code,price_cents,currency FROM products WHERE workspace_id=$1 AND id=$2",[input.workspaceId,input.productId])).rows[0];
    if(!p)throw new NotFoundError("Existing canonical product required");
    const id="variant:"+identity(input.workspaceId,input.productId),now=new Date().toISOString();
    await this.db.query(`INSERT INTO digital_product_variants
      (id,workspace_id,product_id,business_id,sku,format,price_minor,currency,version,created_at,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'1.0.0',$9,$9) ON CONFLICT (workspace_id,sku) DO NOTHING`,
      [id,input.workspaceId,input.productId,input.businessId,p.code,input.format,Number(p.price_cents),p.currency,now]);
    const row=(await this.db.query<{id:string;business_id:string;product_id:string;format:string}>("SELECT id,business_id,product_id,format FROM digital_product_variants WHERE workspace_id=$1 AND sku=$2",[input.workspaceId,p.code])).rows[0];
    if(!row||row.business_id!==input.businessId||row.product_id!==input.productId||row.format!==input.format)
      throw new ConflictError("Existing SKU association conflicts; no implicit reassignment");
    return {id:row.id,productId:input.productId,businessId:input.businessId,sku:p.code,deliveryVerified:false};
  }
  public async assessMarketplace(input:{workspaceId:string;actorUserId:string;businessId:string;marketplaceId:MarketplaceId}){
    await this.workspaces.assertWorkspaceAccess(input.workspaceId,input.actorUserId,"owner");
    await this.assertBusiness(input.workspaceId,input.businessId);
    const c=new MarketplaceRegistry().evaluate({workspaceId:input.workspaceId,businessId:input.businessId,marketplaceId:input.marketplaceId});
    const id="market:"+identity(input.workspaceId,input.businessId,input.marketplaceId);
    await this.db.query(`INSERT INTO marketplace_connections(id,workspace_id,business_id,marketplace,state,evidence,created_at,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$7) ON CONFLICT(workspace_id,marketplace,business_id) DO NOTHING`,
      [id,input.workspaceId,input.businessId,input.marketplaceId,c.state,JSON.stringify(c),c.updatedAt]);
    const row=(await this.db.query<{id:string;state:string;evidence:unknown}>("SELECT id,state,evidence FROM marketplace_connections WHERE workspace_id=$1 AND business_id=$2 AND marketplace=$3",[input.workspaceId,input.businessId,input.marketplaceId])).rows[0];
    if(!row)throw new ConflictError("Marketplace assessment unavailable");
    return {id:row.id,recordedState:row.state,liveVerified:false,assessment:c};
  }
  public async list(workspaceId:string,actorUserId:string){
    await this.workspaces.assertWorkspaceAccess(workspaceId,actorUserId,"owner");
    const [b,v,m]=await Promise.all([
      this.db.query("SELECT id,business_type,brand_code,name,status,automation_mode,daily_spend_limit_minor,monthly_budget_minor FROM revenue_businesses WHERE workspace_id=$1 ORDER BY id",[workspaceId]),
      this.db.query("SELECT id,business_id,product_id,sku,format,price_minor,currency,file_sha256 FROM digital_product_variants WHERE workspace_id=$1 ORDER BY id",[workspaceId]),
      this.db.query("SELECT id,business_id,marketplace,state FROM marketplace_connections WHERE workspace_id=$1 ORDER BY id",[workspaceId]),
    ]);
    return {businesses:b.rows,products:v.rows,marketplaces:m.rows,authoredPortfolio:dnaReadAuthoredPortfolio(),liveVerification:"not_performed"};
  }
}
