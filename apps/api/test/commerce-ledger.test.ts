import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { AuthorizationError, ConflictError, ValidationError } from "../src/errors/app-error.js";
import { CommerceAndFinancialLedger } from "../src/modules/commerce/commerce-ledger.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("WP-4B: CommerceAndFinancialLedger (Sections 17, 42-44, 67)", () => {
  const clients: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    while (clients.length > 0) {
      await clients.pop()?.close();
    }
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const outbox = new EventOutboxService(db);
    const commerce = new CommerceAndFinancialLedger(db, outbox);
    const { workspace } = await workspaces.createWorkspace({
      slug: "trinity-to-start",
      name: "Trinity To Start",
      ownerUserId: "daniela",
    });
    return { workspace, commerce, db };
  }

  it("rejects mixed-currency verified profit totals", async () => {
    const { workspace, commerce, db } = await setup();
    await db.query(
      `INSERT INTO financial_transactions (id, workspace_id, project_id, category, amount_cents, currency, external_ref, verified, occurred_at)
       VALUES ($1, $2, NULL, 'collected_revenue', 100, 'EUR', $3, $4, $5)`,
      ["synthetic-eur", workspace.id, "synthetic-ref", true, new Date().toISOString()],
    );
    await expect(commerce.computeVerifiedProfitLoss(workspace.id)).rejects.toThrow(/currency reconciliation/);
  });

  it("blocks checkout without verified Stripe price ID and blocks unverified payment grants", async () => {
    const { workspace, commerce } = await setup();

    // Cannot enable checkout without stripePriceId
    await expect(
      commerce.registerProduct({
        workspaceId: workspace.id,
        code: "TRINITY_TO_START",
        name: "TRINITY TO START",
        priceCents: 1300,
        checkoutEnabled: true,
      }),
    ).rejects.toThrow(ValidationError);

    // Disabled product cannot create orders
    const disabled = await commerce.registerProduct({
      workspaceId: workspace.id,
      code: "TRINITY_ACTION_LAB",
      name: "TRINITY ACTION LAB",
      priceCents: 2900,
      checkoutEnabled: false,
    });
    await expect(
      commerce.createOrder({
        workspaceId: workspace.id,
        productId: disabled.id,
        customerRef: "cust-1",
      }),
    ).rejects.toThrow(ConflictError);

    // Verified product -> unverified payment event fails closed
    const product = await commerce.registerProduct({
      workspaceId: workspace.id,
      code: "TRINITY_TO_START",
      name: "TRINITY TO START",
      priceCents: 1300,
      stripePriceId: "price_verified_tts_13",
      checkoutEnabled: true,
    });
    const order = await commerce.createOrder({
      workspaceId: workspace.id,
      productId: product.id,
      customerRef: "cust-1",
    });

    await expect(
      commerce.verifyPaymentAndGrantEntitlement({
        workspaceId: workspace.id,
        orderId: order.id,
        externalPaymentId: "pi_unverified",
        paymentFeeCents: 68,
        paymentSignatureVerified: false,
      }),
    ).rejects.toThrow(AuthorizationError);
  });

  it("handles idempotent payment verification, refund revocation, and exact P&L accounting", async () => {
    const { workspace, commerce } = await setup();

    const product = await commerce.registerProduct({
      workspaceId: workspace.id,
      code: "TRINITY_TO_START",
      name: "TRINITY TO START",
      priceCents: 1300,
      stripePriceId: "price_verified_tts_13",
      checkoutEnabled: true,
    });
    const order = await commerce.createOrder({
      workspaceId: workspace.id,
      productId: product.id,
      customerRef: "cust-42",
    });

    const first = await commerce.verifyPaymentAndGrantEntitlement({
      workspaceId: workspace.id,
      orderId: order.id,
      externalPaymentId: "pi_12345",
      paymentFeeCents: 68,
      paymentSignatureVerified: true,
    });
    expect(first.deduplicated).toBe(false);
    expect(first.entitlement.status).toBe("active");

    // Duplicate webhook event must NOT duplicate revenue or entitlements
    const replay = await commerce.verifyPaymentAndGrantEntitlement({
      workspaceId: workspace.id,
      orderId: order.id,
      externalPaymentId: "pi_12345",
      paymentFeeCents: 68,
      paymentSignatureVerified: true,
    });
    expect(replay.deduplicated).toBe(true);
    expect(replay.entitlement.id).toBe(first.entitlement.id);

    const pnlBeforeRefund = await commerce.computeVerifiedProfitLoss(workspace.id);
    expect(pnlBeforeRefund.grossSalesCents).toBe(1300);
    expect(pnlBeforeRefund.paymentFeesCents).toBe(68);
    expect(pnlBeforeRefund.netProfitCents).toBe(1232);

    // Full refund revokes entitlement and updates verified P&L
    await commerce.processRefund({
      workspaceId: workspace.id,
      orderId: order.id,
      refundRef: "re_12345",
      refundAmountCents: 1300,
    });

    const pnlAfterRefund = await commerce.computeVerifiedProfitLoss(workspace.id);
    expect(pnlAfterRefund.refundsCents).toBe(1300);
    expect(pnlAfterRefund.netProfitCents).toBe(-68);
  });
});
