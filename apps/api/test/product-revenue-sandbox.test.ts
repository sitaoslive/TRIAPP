import { createHmac, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

it("inherits commercial policy, attributes only verified receipts and deductions, isolates workspaces, and optimizes without spending", async () => {
  const db = new SqliteDatabaseClient(":memory:");
  await applyCoreSchema(db);
  const secret = randomUUID() + randomUUID();
  const config = loadConfig({ NODE_ENV: "test", PORT: "0", TRINITY_AUTH_TOKEN_SECRET: secret, STRIPE_WEBHOOK_SECRET: secret });
  const app = buildApiApplication({ config, db, logger: createLogger("error") });
  await new Promise<void>(resolve => app.server.listen(0, "127.0.0.1", resolve));
  try {
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("Sandbox bind failed");
    const base = `http://127.0.0.1:${address.port}`;
    const owner = "sandbox-owner";
    const ws = (await app.services.workspaces.createWorkspace({ slug: "product-revenue", name: "Synthetic", ownerUserId: owner })).workspace;
    const other = (await app.services.workspaces.createWorkspace({ slug: "other-revenue", name: "Other synthetic", ownerUserId: "other-owner" })).workspace;
    const token = app.services.auth.signToken(owner);
    const request = (path: string, body?: object, auth = token) => fetch(base + path, {
      method: body ? "POST" : "GET", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const portfolio = async () => {
      const res = await request(`/v1/revenue/product-portfolio?workspaceId=${ws.id}`);
      expect(res.status).toBe(200);
      return (await res.json()).portfolio;
    };
    const first = await request("/v1/commerce/products", { workspaceId: ws.id, name: "Fixture A", code: "FIX-A", priceCents: 10000, checkoutEnabled: true, stripePriceId: "price_fixture" });
    expect(first.status).toBe(201);
    const { product, commercialPolicy } = await first.json();
    expect(commercialPolicy).toMatchObject({ version: 1, automaticPaidExecution: false, automaticExternalMessages: false, requiresOwnerApproval: true });
    const second = await request("/v1/commerce/products", { workspaceId: ws.id, name: "Fixture B", code: "FIX-B", priceCents: 1500, checkoutEnabled: false });
    expect(second.status).toBe(201);
    const { product: productB, commercialPolicy: secondPolicy } = await second.json();
    expect(secondPolicy).toEqual(commercialPolicy);
    expect((await portfolio()).products[0]).toMatchObject({ collectedRevenueCents: 0, contributionCents: 0, recommendation: "validate_demand_without_spend", liveExecutionAuthorized: false });
    const orderResponse = await request("/v1/commerce/orders", { workspaceId: ws.id, productId: product.id, customerRef: "synthetic@example.invalid" });
    const { order } = await orderResponse.json();
    expect(orderResponse.status).toBe(201);
    const payload = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "synthetic-payment", amount_total: 10000, payment_fee_cents: 300, payment_status: "paid", currency: "usd", metadata: { workspaceId: ws.id, orderId: order.id } } } });
    const ts = Math.floor(Date.now() / 1000);
    const signature = `t=${ts},v1=${createHmac("sha256", secret).update(`${ts}.${payload}`).digest("hex")}`;
    const webhook = (sig: string) => fetch(base + "/v1/commerce/webhooks/stripe", { method: "POST", headers: { "stripe-signature": sig }, body: payload });
    expect((await webhook("invalid")).status).toBe(403);
    expect((await portfolio()).products[0].collectedRevenueCents).toBe(0);
    const unpaidPayload = payload.replace('"paid"', '"unpaid"');
    const unpaidSig = `t=${ts},v1=${createHmac("sha256", secret).update(`${ts}.${unpaidPayload}`).digest("hex")}`;
    const unpaid = await fetch(base + "/v1/commerce/webhooks/stripe", { method: "POST", headers: { "stripe-signature": unpaidSig }, body: unpaidPayload });
    expect(unpaid.status).toBe(409);
    expect((await webhook(signature)).status).toBe(200);
    expect((await webhook(signature)).status).toBe(200);
    const afterPayment = await portfolio();
    const initialReview = await app.services.productRevenue.captureOptimizationReview(ws.id, owner);
    expect(initialReview).toEqual({ reviewedProducts: 2, newEvidenceRecords: 2 });
    expect((await app.services.productRevenue.captureOptimizationReview(ws.id, owner)).newEvidenceRecords).toBe(0);
    expect(afterPayment.products[0]).toMatchObject({ paidOrders: 1, collectedRevenueCents: 10000, deductionsCents: 300, contributionCents: 9700 });
    expect(afterPayment.products[1]).toMatchObject({ collectedRevenueCents: 0, contributionCents: 0 });
    const expense = randomUUID();
    await db.query("INSERT INTO financial_transactions (id, workspace_id, category, amount_cents, external_ref, verified, occurred_at) VALUES ($1,$2,'provider_cost',11000,$3,$4,$5)", [expense, ws.id, "synthetic-expense", true, new Date().toISOString()]);
    expect((await portfolio()).products[0].recommendation).toBe("reconcile_attribution");
    const allocation = { workspaceId: ws.id, productId: product.id, transactionId: expense };
    expect((await request("/v1/revenue/product-cost-allocation", allocation)).status).toBe(200);
    expect((await (await request("/v1/revenue/product-cost-allocation", allocation)).json()).allocation.deduplicated).toBe(true);
    expect((await request("/v1/revenue/product-cost-allocation", { ...allocation, productId: productB.id })).status).toBe(409);
    expect((await portfolio()).products[0]).toMatchObject({ contributionCents: -1300, recommendation: "pause_and_review_costs" });
    expect((await app.services.productRevenue.captureOptimizationReview(ws.id, owner)).newEvidenceRecords).toBeGreaterThan(0);
    expect((await request(`/v1/revenue/product-portfolio?workspaceId=${other.id}`)).status).toBe(403);
    expect((await request("/v1/revenue/product-cost-allocation", { ...allocation, workspaceId: other.id })).status).toBe(403);
    await app.services.commerce.processRefund({ workspaceId: ws.id, orderId: order.id, refundRef: "synthetic-refund", refundAmountCents: 10000 });
    expect((await portfolio()).products[0]).toMatchObject({ collectedRevenueCents: 10000, deductionsCents: 21300, contributionCents: -11300 });
    await app.services.emergency.setControl({ scopeType: "workspace", scopeId: ws.id, halted: true, reason: "Sandbox halt test", updatedBy: owner });
    expect((await portfolio()).products[0]).toMatchObject({ recommendation: "hold_emergency", liveExecutionAuthorized: false });
    expect(app.services.integrations.ghl.isConfigured()).toBe(false);
    expect(app.services.integrations.stripe.isConfigured()).toBe(false);
  } finally {
    await new Promise<void>(resolve => app.server.close(() => resolve()));
    await db.close();
  }
});

import { GhlRestV2Adapter } from "../src/modules/integrations/external-adapters.js";
import { PRODUCT_COMMERCIAL_POLICY } from "../src/modules/revenue/product-revenue-intelligence.js";

it("reuses one shared GHL pipeline, dry-runs safely, verifies writes, and refuses drift", async () => {
  const stages = PRODUCT_COMMERCIAL_POLICY.pipelineStages.map((name, index) => ({ id: `stage-${index}`, name, position: index + 1 }));
  let pipelines: object[] = [];
  let writes = 0;
  const fixture = { id: "synthetic-pipeline", name: PRODUCT_COMMERCIAL_POLICY.ghlSharedPipelineName, locationId: "synthetic-location", stages };
  const adapter = new GhlRestV2Adapter({
    apiKey: "local-fixture", locationId: "synthetic-location",
    fetchImpl: async (url, options) => {
      expect(String(url)).toContain("/opportunities/pipelines");
      if (options?.method === "POST") {
        writes++;
        expect(JSON.parse(String(options.body))).toMatchObject({ locationId: "synthetic-location", name: fixture.name });
        pipelines = [fixture];
      }
      return new Response(JSON.stringify({ pipelines }), { status: 200 });
    },
  });
  const input = { name: fixture.name, stages: PRODUCT_COMMERCIAL_POLICY.pipelineStages };
  expect((await adapter.ensureSharedRevenuePipeline({ ...input, apply: false })).status).toBe("would_create");
  expect(writes).toBe(0);
  expect((await adapter.ensureSharedRevenuePipeline({ ...input, apply: true })).status).toBe("verified_after_create");
  expect((await adapter.ensureSharedRevenuePipeline({ ...input, apply: true })).status).toBe("verified_existing");
  expect(writes).toBe(1);
  pipelines = [{ ...fixture, stages: stages.slice(1) }];
  await expect(adapter.ensureSharedRevenuePipeline({ ...input, apply: true })).rejects.toThrow(/differs/);
  expect(writes).toBe(1);
});
