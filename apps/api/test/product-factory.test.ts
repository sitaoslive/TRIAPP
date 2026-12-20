import { describe, expect, it, vi } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { ProductFactoryService, type ProductFactoryBriefSchema } from "../src/modules/commerce/product-factory.js";
import { UnifiedCommercialOsService } from "../src/modules/commerce/unified-commercial-os.js";
import type { z } from "zod";

describe("GHL product factory — governed hidden catalog, no live traffic", () => {
  it("isolates workspaces, pins approval, deduplicates and verifies product and price, never retries uncertain writes", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    try {
      await applyCoreSchema(db);
      const app = buildApiApplication({ db, config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: "product-factory-test-secret-at-least-32-characters" }), logger: createLogger("error") });
      const { workspaces, commerce, governance, emergency, outbox } = app.services;
      const owner = "owner-factory";
      const a = (await workspaces.createWorkspace({ slug: "factory-a", name: "Factory A", ownerUserId: owner })).workspace;
      const b = (await workspaces.createWorkspace({ slug: "factory-b", name: "Factory B", ownerUserId: "another-owner" })).workspace;
      const price = { id: "price-1", type: "one_time", currency: "USD", amountCents: 1300 };
      const inventory = { locationId: "mock-location", complete: true, products: [], workflows: [], funnels: [], pipelines: [] };
      const ghl = {
        getConfiguredLocationId: () => "mock-location",
        isConfigured: () => true,
        readCommercialInventory: vi.fn(async () => inventory),
        createHiddenCatalogProduct: vi.fn(async (_input: unknown) => "product-1"),
        verifyHiddenCatalogProduct: vi.fn(async (_id: string, _name: string, _type: string) => {}),
        readProductPrices: vi.fn(async (productId: string) => ({ locationId: "mock-location", productId, complete: true, prices: [price] })),
        createCatalogOneTimePrice: vi.fn(async (_id: string, _price: number) => {}),
      };
      ghl.readProductPrices.mockResolvedValueOnce({ locationId: "mock-location", productId: "product-1", complete: true, prices: [] });
      const factory = new ProductFactoryService({ db, workspaces, emergency, ghl });
      const brief: z.infer<typeof ProductFactoryBriefSchema> = {
        workspaceId: a.id, productCode: "START", name: "Starter Guide", kind: "digital", audience: "new founders",
        problem: "Unclear first steps", promise: "Plan a launch", deliverables: ["Guide", "Checklist"], priceCents: 1300,
        estimatedUnitCostCents: 100, channels: ["instagram", "email"], evidence: [{ source: "fixture interview", finding: "Founders requested guidance" }],
      };
      const draft = await factory.prepare(owner, brief);
      expect(draft.plan.economics.estimatedContributionCents).toBe(1200);
      expect(draft.plan.economics.verifiedRevenueCents).toBeNull();
      expect(draft.published).toBe(false);
      expect((await factory.prepare(owner, brief)).id).toBe(draft.id);
      await expect(factory.prepare(owner, { ...brief, priceCents: 2000 })).rejects.toThrow();
      await expect(factory.prepare(owner, { ...brief, productCode: "LOSS", estimatedUnitCostCents: 1300 })).rejects.toThrow();
      await expect(factory.get(b.id, "another-owner", draft.id)).rejects.toThrow();
      await expect(factory.get(a.id, "another-owner", draft.id)).rejects.toThrow();
      await expect(factory.provision(a.id, owner, draft.id, "wrong")).rejects.toThrow();
      expect(ghl.createHiddenCatalogProduct).not.toHaveBeenCalled();

      const approve = async (plan: typeof draft) => {
        const req = await governance.createApprovalRequest({ workspaceId: a.id, requestedBy: owner, actionType: plan.approvalAction, targetId: plan.approvalTarget, summary: "Hidden product only", estimatedCostCents: 0 });
        await governance.decideApproval({ workspaceId: a.id, approvalId: req.id, decidedBy: owner, decision: "approved", reason: "Fixture approval" });
        return req.id;
      };
      const approvalId = await approve(draft);
      await expect(factory.provision(a.id, owner, draft.id, approvalId)).rejects.toThrow(/Register/);
      await commerce.registerProduct({ workspaceId: a.id, code: brief.productCode, name: brief.name, priceCents: brief.priceCents });
      const verified = await factory.provision(a.id, owner, draft.id, approvalId);
      expect(verified.status).toBe("catalog_verified");
      expect(verified.ghlPriceId).toBe("price-1");
      expect(verified.checkoutEnabled).toBe(false);
      expect(ghl.createHiddenCatalogProduct).toHaveBeenCalledTimes(1);
      expect(ghl.createCatalogOneTimePrice).toHaveBeenCalledWith("product-1", 1300);
      await expect(factory.provision(a.id, owner, draft.id, approvalId)).rejects.toThrow();

      const brief2 = { ...brief, productCode: "SECOND", name: "Second Guide" };
      const second = await factory.prepare(owner, brief2);
      await commerce.registerProduct({ workspaceId: a.id, code: brief2.productCode, name: brief2.name, priceCents: brief2.priceCents });
      const secondApproval = await approve(second);
      await expect(factory.provision(a.id, owner, second.id, approvalId)).rejects.toThrow();
      ghl.createHiddenCatalogProduct.mockRejectedValueOnce(new Error("timeout after potentially successful write"));
      await expect(factory.provision(a.id, owner, second.id, secondApproval)).rejects.toThrow(/reconciliation/);
      expect((await factory.get(a.id, owner, second.id)).status).toBe("blocked_uncertain");
      await expect(factory.provision(a.id, owner, second.id, secondApproval)).rejects.toThrow();
      expect(ghl.createHiddenCatalogProduct).toHaveBeenCalledTimes(2);

      const strictFunnel = new UnifiedCommercialOsService({ db, workspaces, outbox });
      const funnel = await strictFunnel.createFunnel({ workspaceId: a.id, actorUserId: owner, name: "Unverified", offerCode: "START", funnelUrl: "https://example.invalid", checkoutConfigured: true, fulfillmentConnected: true, mobileVerified: true, sandboxCheckoutVerified: true, completedPurchases: 99 });
      await expect(strictFunnel.publishFunnel(a.id, owner, funnel.funnelId)).rejects.toThrow(/independent provider/);
      const records = await db.query<{ completed_purchases: number }>("SELECT completed_purchases FROM commercial_funnels WHERE id=$1", [funnel.funnelId]);
      expect(Number(records.rows[0]?.completed_purchases)).toBe(0);
    } finally { await db.close(); }
  });
});
