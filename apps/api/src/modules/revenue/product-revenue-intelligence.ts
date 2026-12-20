import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { ConflictError, NotFoundError } from "../../errors/app-error.js";
import type { FinancialGovernor } from "../financial/financial-governor.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { GhlSyncRegistryService } from "../integrations/ghl-sync-registry.js";
import { CANONICAL_COMMERCIAL_STAGES } from "./acquisition-factory.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

const COST_CATEGORIES = ["fulfillment_cost", "provider_cost", "infrastructure_cost", "operating_expense", "tax_provision"] as const;
const DEDUCTION_CATEGORIES = ["refund", "chargeback", "payment_fee", ...COST_CATEGORIES] as const;

/** Every canonical product, including historical products, inherits this versioned
 * policy. The product registry and verified ledger remain the sources of truth. */
export const PRODUCT_COMMERCIAL_POLICY = {
  version: 1,
  ghlSharedPipelineName: "TRIAPP Revenue v1",
  pipelineStages: CANONICAL_COMMERCIAL_STAGES,
  requiredInfrastructure: ["GHL synchronized CRM", "TRI native workflows", "signed payment webhooks", "entitlement and fulfillment", "FINANCE", "SENTINEL"],
  prepaidOnly: true,
  automaticPaidExecution: false,
  automaticExternalMessages: false,
  requiresConsent: true,
  requiresOwnerApproval: true,
  livePromotionRequiresIsolatedSandbox: true,
} as const;

export class ProductRevenueIntelligence {
  public constructor(private readonly deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    financial: FinancialGovernor;
    emergency: EmergencyControlsService;
    ghlSync: GhlSyncRegistryService;
  }) {}

  /** Recompute from durable verified transactions; never treat quotes, leads,
   * checkout attempts, forecasts or synthetic fixtures as production receipts. */
  public async evaluatePortfolio(workspaceId: string, actorUserId: string) {
    const { db, workspaces, financial, emergency, ghlSync } = this.deps;
    await workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "owner");
    const products = await db.query<{ id: string; code: string; name: string; price_cents: number | string; checkout_enabled: boolean | number }>(
      "SELECT id, code, name, price_cents, checkout_enabled FROM products WHERE workspace_id = $1 ORDER BY code", [workspaceId],
    );
    const transactions = await db.query<{ product_id: string | null; category: string; total: string | number }>(
      "SELECT product_id, category, SUM(amount_cents) AS total FROM financial_transactions WHERE workspace_id = $1 AND verified = $2 GROUP BY product_id, category",
      [workspaceId, true],
    );
    const orders = await db.query<{ product_id: string; total: number | string }>(
      "SELECT product_id, COUNT(*) AS total FROM orders WHERE workspace_id = $1 AND external_payment_id IS NOT NULL GROUP BY product_id", [workspaceId],
    );
    const byProduct = new Map<string | null, Map<string, number>>();
    for (const row of transactions.rows) {
      const totals = byProduct.get(row.product_id) ?? new Map<string, number>();
      totals.set(row.category, Number(row.total));
      byProduct.set(row.product_id, totals);
    }
    const missing = byProduct.get(null) ?? new Map<string, number>();
    const unallocatedDeductionsCents = DEDUCTION_CATEGORIES.reduce((sum, category) => sum + Math.abs(missing.get(category) ?? 0), 0);
    const unallocatedCollectedRevenueCents = missing.get("collected_revenue") ?? 0;
    const budget = await financial.getPolicy(workspaceId);
    const halted = (await Promise.all([
      emergency.isHalted("workspace", workspaceId),
      emergency.isHalted("global_paid_execution", "global"),
      emergency.isHalted("global_external_comms", "global"),
      emergency.isHalted("global_autonomous_missions", "global"),
    ])).some(Boolean);
    const sync = await ghlSync.listWorkspaceSyncRecords(workspaceId);
    const pipelineEvidence = await db.query<{ resource_id: string; created_at: string }>(
      "SELECT resource_id, created_at FROM audit_logs WHERE workspace_id = $1 AND action = 'revenue.ghl_pipeline_verified' AND outcome = 'allowed' ORDER BY created_at DESC LIMIT 1",
      [workspaceId],
    );
    const latestPipeline = pipelineEvidence.rows[0];
    const sharedGhlPipeline = latestPipeline
      ? { state: "previously_verified" as const, pipelineId: latestPipeline.resource_id, lastVerifiedAt: latestPipeline.created_at }
      : { state: "not_verified" as const, pipelineId: null, lastVerifiedAt: null };
    return {
      workspaceId, policy: PRODUCT_COMMERCIAL_POLICY, budget, halted, sharedGhlPipeline,
      unallocatedDeductionsCents, unallocatedCollectedRevenueCents,
      products: products.rows.map(product => {
        const ledger = byProduct.get(product.id) ?? new Map<string, number>();
        const collectedRevenueCents = ledger.get("collected_revenue") ?? 0;
        const deductionsCents = DEDUCTION_CATEGORIES.reduce((sum, category) => sum + Math.abs(ledger.get(category) ?? 0), 0);
        const contributionCents = collectedRevenueCents - deductionsCents;
        const paidOrders = Number(orders.rows.find(order => order.product_id === product.id)?.total ?? 0);
        const mapping = sync.find(row => row.entityType === "product" && row.internalEntityId === product.id);
        const blockers = [
          ...(halted ? ["Emergency halt is active"] : []),
          ...(!budget || !budget.prepaidOnly || budget.dailyCapCents === 0 ? ["No authorized positive prepaid workspace budget"] : []),
          ...(!Boolean(product.checkout_enabled) ? ["Checkout disabled"] : []),
          ...(latestPipeline ? [] : ["Shared GHL pipeline has no server-recorded read-back verification"]),
          ...(unallocatedDeductionsCents || unallocatedCollectedRevenueCents ? ["Workspace has unallocated verified transactions"] : []),
          "Live sandbox certification and owner authorization must be checked independently",
        ];
        const recommendation = halted ? "hold_emergency"
          : contributionCents < 0 ? "pause_and_review_costs"
          : unallocatedDeductionsCents || unallocatedCollectedRevenueCents ? "reconcile_attribution"
          : paidOrders === 0 ? "validate_demand_without_spend"
          : contributionCents === 0 ? "improve_unit_economics"
          : "review_profitable_experiment";
        return {
          productId: product.id, code: product.code, name: product.name,
          priceCents: Number(product.price_cents), checkoutEnabled: Boolean(product.checkout_enabled),
          paidOrders, collectedRevenueCents, deductionsCents, contributionCents,
          marginBps: collectedRevenueCents > 0 ? Math.round(contributionCents * 10_000 / collectedRevenueCents) : null,
          ghl: { state: mapping?.syncStatus ?? "not_mapped", recordedVerificationAt: mapping?.lastVerifiedAt ?? null },
          recommendation, blockers, liveExecutionAuthorized: false,
        };
      }),
    };
  }

  /** Internal zero-cost feedback cycle, deduplicated on actual evidence.
   * Reuses the canonical audit ledger, not an external campaign or a new scheduler. */
  public async captureOptimizationReview(workspaceId: string, actorUserId: string) {
    const portfolio = await this.evaluatePortfolio(workspaceId, actorUserId);
    let recorded = 0;
    for (const product of portfolio.products) {
      const evidence = JSON.stringify({
        productId: product.productId,
        collectedRevenueCents: product.collectedRevenueCents,
        deductionsCents: product.deductionsCents,
        contributionCents: product.contributionCents,
        paidOrders: product.paidOrders,
        recommendation: product.recommendation,
        blockers: product.blockers,
        unallocatedDeductionsCents: portfolio.unallocatedDeductionsCents,
        unallocatedCollectedRevenueCents: portfolio.unallocatedCollectedRevenueCents,
        policyVersion: portfolio.policy.version,
        liveExecutionAuthorized: false,
      });
      const id = createHash("sha256").update(`${workspaceId}:revenue-review:${evidence}`).digest("hex");
      const result = await this.deps.db.query(
        "INSERT INTO audit_logs (id,workspace_id,actor_id,action,resource_type,resource_id,outcome,metadata_json,created_at) VALUES ($1,$2,$3,'revenue.optimization_review','product',$4,'allowed',$5,$6) ON CONFLICT (id) DO NOTHING",
        [id, workspaceId, actorUserId, product.productId, evidence, new Date().toISOString()],
      );
      recorded += result.rowCount;
    }
    return { reviewedProducts: portfolio.products.length, newEvidenceRecords: recorded };
  }

  /** Allocate an already-verified business expense without creating revenue or
   * spending money. A transaction cannot be double-counted across products. */
  public async allocateVerifiedCost(input: { workspaceId: string; actorUserId: string; productId: string; transactionId: string }) {
    const { db, workspaces } = this.deps;
    await workspaces.assertWorkspaceAccess(input.workspaceId, input.actorUserId, "owner");
    return db.withTransaction(async tx => {
      const product = await tx.query("SELECT id FROM products WHERE workspace_id = $1 AND id = $2", [input.workspaceId, input.productId]);
      if (!product.rowCount) throw new NotFoundError("Product not found in workspace");
      const changed = await tx.query(
        "UPDATE financial_transactions SET product_id = $1 WHERE workspace_id = $2 AND id = $3 AND verified = $4 AND product_id IS NULL AND category IN ('fulfillment_cost','provider_cost','infrastructure_cost','operating_expense','tax_provision')",
        [input.productId, input.workspaceId, input.transactionId, true],
      );
      if (!changed.rowCount) {
        const existing = await tx.query<{ product_id: string; category: string; verified: boolean | number }>(
          "SELECT product_id, category, verified FROM financial_transactions WHERE workspace_id = $1 AND id = $2", [input.workspaceId, input.transactionId],
        );
        const row = existing.rows[0];
        if (!row) throw new NotFoundError("Transaction not found in workspace");
        if (row.product_id !== input.productId || !Boolean(row.verified) || !COST_CATEGORIES.some(c => c === row.category)) {
          throw new ConflictError("Transaction is not an unallocated verified expense");
        }
      }
      if (changed.rowCount) {
        await tx.query(
          "INSERT INTO audit_logs (id,workspace_id,actor_id,action,resource_type,resource_id,outcome,metadata_json,created_at) VALUES ($1,$2,$3,'revenue.cost_allocated','financial_transaction',$4,'allowed',$5,$6)",
          [randomUUID(), input.workspaceId, input.actorUserId, input.transactionId, JSON.stringify({ productId: input.productId }), new Date().toISOString()],
        );
      }
      return { productId: input.productId, transactionId: input.transactionId, deduplicated: !changed.rowCount };
    });
  }
}
