import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { DatabaseClient } from "../../db/types.js";
import { ConflictError, NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { GhlRestV2Adapter } from "../integrations/external-adapters.js";

const shortText = z.string().trim().min(1).max(300);
const channel = z.enum(["instagram", "facebook", "tiktok", "youtube", "linkedin", "email", "sms", "whatsapp"]);
export const ProductFactoryBriefSchema = z.object({
  workspaceId: z.string().min(1).max(200),
  productCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,63}$/),
  name: z.string().trim().min(1).max(100),
  kind: z.enum(["digital", "physical", "service"]),
  audience: shortText,
  problem: shortText,
  promise: shortText,
  deliverables: z.array(shortText).min(1).max(12),
  priceCents: z.number().int().positive().max(100000000),
  estimatedUnitCostCents: z.number().int().min(0).max(100000000),
  channels: z.array(channel).min(1).max(8),
  evidence: z.array(z.object({ source: z.string().trim().min(1).max(1000), finding: shortText }).strict()).min(1).max(20),
}).strict();
type Brief = z.infer<typeof ProductFactoryBriefSchema>;
type Row = { id: string; digest: string; plan_json: string; status: string; ghl_product_id: string | null; ghl_price_id: string | null };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const normalize = (value: string) => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

export function buildProductLaunchPlan(raw: Brief, locationId: string | null) {
  const brief = ProductFactoryBriefSchema.parse(raw);
  if (brief.estimatedUnitCostCents >= brief.priceCents) throw new ValidationError("Estimated unit economics are not positive");
  const channels = [...new Set(brief.channels)].sort();
  const productType = brief.kind === "digital" ? "DIGITAL" : brief.kind === "physical" ? "PHYSICAL" : "SERVICE";
  const funnelStages = brief.kind === "service" ? ["offer", "qualification", "booking", "proposal", "checkout", "onboarding"] :
    ["offer", "product_details", "checkout", "confirmation", brief.kind === "digital" ? "entitlement_delivery" : "shipping", "support"];
  const callToAction = brief.kind === "service" ? "Request details" : "Explore the offer";
  return {
    schemaVersion: 1, brief: { ...brief, channels }, locationId,
    catalog: { name: `TRI-${digest(brief.workspaceId).slice(0, 16)}-${brief.productCode} | ${brief.name}`, productType, availableInStore: false, priceCents: brief.priceCents, currency: "USD" },
    economics: { estimatedContributionCents: brief.priceCents - brief.estimatedUnitCostCents, verifiedRevenueCents: null, adsBudgetCents: 0, excludesUnspecifiedFeesAndTaxes: true },
    funnel: { stages: funnelStages, headline: brief.promise, audience: brief.audience, painPoint: brief.problem, offer: brief.deliverables, callToAction, activation: "not_published" },
    campaigns: channels.map(platform => ({
      platform, status: "draft", requiresConsent: ["email", "sms", "whatsapp"].includes(platform),
      posts: [
        { objective: "awareness", copy: `${brief.problem} — for ${brief.audience}. Discover ${brief.name}.` },
        { objective: "education", copy: `${brief.name}: ${brief.deliverables.join("; ")}.` },
        { objective: "conversion", copy: `${brief.promise}. ${callToAction}: ${brief.name}.` },
      ],
    })),
    workflows: [
      { trigger: "lead_captured", actions: ["deduplicate", "record_consent", "qualify", "route_to_owner_if_needed"] },
      { trigger: "checkout_abandoned", actions: ["check_consent", "check_no_paid_order", "approved_followup"] },
      { trigger: "payment_verified", actions: ["deduplicate_order", "verify_settlement", "deliver_entitlement_or_route_fulfillment"] },
      { trigger: "delivery_failed", actions: ["alert_owner", "retry_only_idempotent_delivery"] },
      { trigger: "refund_or_chargeback", actions: ["reconcile_ledger", "review_entitlement", "stop_incompatible_campaigns"] },
      { trigger: "performance_review", actions: ["collect_verified_metrics", "calculate_net_profit", "propose_experiment"] },
    ],
    gates: ["owner_approved_claims", "native_funnel_readback", "checkout_sandbox", "verified_fulfillment", "consent_and_unsubscribe", "mobile_acceptance", "attribution_reconciliation", "separate_production_release"],
    evidenceStatus: "provided_not_independently_verified", generationMode: "deterministic_draft",
  } as const;
}
type LaunchPlan = ReturnType<typeof buildProductLaunchPlan>;

export class ProductFactoryService {
  public constructor(private readonly deps: { db: DatabaseClient; workspaces: WorkspaceService; emergency: EmergencyControlsService; ghl: Pick<GhlRestV2Adapter, "getConfiguredLocationId" | "isConfigured" | "readCommercialInventory" | "createHiddenCatalogProduct" | "verifyHiddenCatalogProduct" | "readProductPrices" | "createCatalogOneTimePrice"> }) {}

  private async find(workspaceId: string, id: string) {
    const result = await this.deps.db.query<Row>("SELECT id,digest,plan_json,status,ghl_product_id,ghl_price_id FROM product_factory_plans WHERE workspace_id=$1 AND id=$2", [workspaceId, id]);
    const row = result.rows[0];
    if (!row) throw new NotFoundError("Product factory plan not found");
    if (digest(row.plan_json) !== row.digest) throw new ConflictError("Product plan integrity verification failed");
    return row;
  }

  private view(row: Row) {
    return { id: row.id, digest: row.digest, approvalTarget: `${row.id}:${row.digest}`, approvalAction: "product_factory.hidden_catalog", status: row.status, plan: JSON.parse(row.plan_json) as LaunchPlan, ghlProductId: row.ghl_product_id, ghlPriceId: row.ghl_price_id, published: false, checkoutEnabled: false };
  }

  public async prepare(actorUserId: string, raw: Brief) {
    const brief = ProductFactoryBriefSchema.parse(raw);
    await this.deps.workspaces.assertWorkspaceAccess(brief.workspaceId, actorUserId, "member");
    const plan = buildProductLaunchPlan(brief, this.deps.ghl.getConfiguredLocationId() ?? null);
    const json = JSON.stringify(plan);
    const hash = digest(json), id = randomUUID(), now = new Date().toISOString();
    await this.deps.db.query(
      `INSERT INTO product_factory_plans (id,workspace_id,product_code,digest,plan_json,status,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,'draft',$6,$6) ON CONFLICT (workspace_id,product_code) DO NOTHING`,
      [id, brief.workspaceId, brief.productCode, hash, json, now],
    );
    const existing = await this.deps.db.query<{ id: string; digest: string }>("SELECT id,digest FROM product_factory_plans WHERE workspace_id=$1 AND product_code=$2", [brief.workspaceId, brief.productCode]);
    const current = existing.rows[0];
    if (!current || current.digest !== hash) throw new ConflictError("A different immutable plan exists for this product code; reconcile before creating another");
    return this.view(await this.find(brief.workspaceId, current.id));
  }

  public async get(workspaceId: string, actorUserId: string, id: string) {
    await this.deps.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    return this.view(await this.find(workspaceId, id));
  }

  private async checkHalt(workspaceId: string) {
    await this.deps.emergency.assertNotHalted([
      { scopeType: "workspace", scopeId: workspaceId },
      { scopeType: "global_autonomous_missions", scopeId: "global" },
      { scopeType: "global_paid_execution", scopeId: "global" },
      { scopeType: "global_external_comms", scopeId: "global" },
    ]);
  }

  public async provision(workspaceId: string, actorUserId: string, id: string, approvalId: string) {
    await this.deps.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "owner");
    await this.checkHalt(workspaceId);
    const row = await this.find(workspaceId, id), view = this.view(row), plan = view.plan;
    if (row.status !== "draft") throw new ConflictError("Plan already executed or requires reconciliation; no automatic retry");
    if (!plan.locationId || !this.deps.ghl.isConfigured() || plan.locationId !== this.deps.ghl.getConfiguredLocationId())
      throw new PolicyBlockedError("GHL location not configured or differs from immutable plan", "APPROVAL_REQUIRED", 403);
    const approvals = await this.deps.db.query<{ status: string; action_type: string; target_id: string; estimated_cost_cents: number; decided_at: string | Date | null }>(
      "SELECT status,action_type,target_id,estimated_cost_cents,decided_at FROM approval_requests WHERE id=$1 AND workspace_id=$2", [approvalId, workspaceId]);
    const approval = approvals.rows[0];
    const approvedAt = approval?.decided_at ? new Date(approval.decided_at).getTime() : NaN;
    if (!approval || approval.status !== "approved" || approval.action_type !== view.approvalAction || approval.target_id !== view.approvalTarget ||
      Number(approval.estimated_cost_cents) !== 0 || !Number.isFinite(approvedAt) || approvedAt > Date.now() || Date.now() - approvedAt > 86400000)
      throw new PolicyBlockedError("Fresh owner approval bound to this exact plan is required", "APPROVAL_REQUIRED", 403);
    const local = await this.deps.db.query<{ name: string; price_cents: number; checkout_enabled: number | boolean }>(
      "SELECT name,price_cents,checkout_enabled FROM products WHERE workspace_id=$1 AND code=$2", [workspaceId, plan.brief.productCode]);
    const product = local.rows[0];
    if (!product || product.name !== plan.brief.name || Number(product.price_cents) !== plan.brief.priceCents || Boolean(product.checkout_enabled))
      throw new ConflictError("Register the matching disabled local product through the commerce ledger first");
    // Preflight must be complete and unambiguous before any external write.
    const before = await this.deps.ghl.readCommercialInventory();
    if (!before.complete || before.locationId !== plan.locationId || before.products.some(p =>
      normalize(p.name) === normalize(plan.catalog.name) || normalize(p.name.split(" | ").at(-1) ?? p.name) === normalize(plan.brief.name)))
      throw new ConflictError("GHL catalog incomplete or matching product exists; reconcile without duplication");
    await this.checkHalt(workspaceId);
    const claimed = await this.deps.db.query("UPDATE product_factory_plans SET status='provisioning',updated_at=$1 WHERE id=$2 AND workspace_id=$3 AND status='draft'", [new Date().toISOString(), id, workspaceId]);
    if (claimed.rowCount !== 1) throw new ConflictError("Another execution already claimed this plan");
    try {
      await this.checkHalt(workspaceId);
      const ghlId = await this.deps.ghl.createHiddenCatalogProduct({ name: plan.catalog.name, productType: plan.catalog.productType, description: plan.brief.deliverables.join("; ").replace(/[&<>]/g, character => character === "&" ? "&amp;" : character === "<" ? "&lt;" : "&gt;") });
      await this.deps.db.query("UPDATE product_factory_plans SET ghl_product_id=$1,updated_at=$2 WHERE id=$3 AND workspace_id=$4", [ghlId, new Date().toISOString(), id, workspaceId]);
      await this.deps.ghl.verifyHiddenCatalogProduct(ghlId, plan.catalog.name, plan.catalog.productType);
      const pricesBefore = await this.deps.ghl.readProductPrices(ghlId);
      if (!pricesBefore.complete || pricesBefore.locationId !== plan.locationId || pricesBefore.productId !== ghlId || pricesBefore.prices.length !== 0)
        throw new ConflictError("New product price inventory is not empty or fully verified");
      await this.checkHalt(workspaceId);
      await this.deps.ghl.createCatalogOneTimePrice(ghlId, plan.brief.priceCents);
      const prices = await this.deps.ghl.readProductPrices(ghlId);
      const price = prices.prices[0];
      if (!prices.complete || prices.locationId !== plan.locationId || prices.productId !== ghlId || prices.prices.length !== 1 ||
        !price || price.currency !== "USD" || price.type !== "one_time" || price.amountCents !== plan.brief.priceCents)
        throw new ConflictError("Exact price readback not verified");
      await this.deps.ghl.verifyHiddenCatalogProduct(ghlId, plan.catalog.name, plan.catalog.productType);
      await this.deps.db.query("UPDATE product_factory_plans SET status='catalog_verified',ghl_price_id=$1,updated_at=$2 WHERE id=$3 AND workspace_id=$4 AND status='provisioning'", [price.id, new Date().toISOString(), id, workspaceId]);
      return this.view(await this.find(workspaceId, id));
    } catch {
      await this.deps.db.query("UPDATE product_factory_plans SET status='blocked_uncertain',updated_at=$1 WHERE id=$2 AND workspace_id=$3 AND status='provisioning'", [new Date().toISOString(), id, workspaceId]);
      throw new ConflictError("Catalog execution not certified. Manual GHL reconciliation required; automatic retries are disabled.");
    }
  }
}
