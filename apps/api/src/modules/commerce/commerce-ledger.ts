import { randomUUID } from "node:crypto";
import {
  EntitlementContractSchema,
  OrderContractSchema,
  ProductContractSchema,
  type EntitlementContract,
  type OrderContract,
  type ProductContract,
} from "@triapp/contracts";
import type { DatabaseClient } from "../../db/types.js";
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../errors/app-error.js";
import type { EventOutboxService } from "../events/outbox-service.js";

export interface VerifiedProfitLossSummary {
  workspaceId: string;
  grossSalesCents: number;
  collectedRevenueCents: number;
  settledCashCents: number;
  refundsCents: number;
  chargebacksCents: number;
  paymentFeesCents: number;
  providerCostsCents: number;
  operatingExpensesCents: number;
  netProfitCents: number;
}

export class CommerceAndFinancialLedger {
  private readonly db: DatabaseClient;
  private readonly outbox: EventOutboxService;

  public constructor(db: DatabaseClient, outbox: EventOutboxService) {
    this.db = db;
    this.outbox = outbox;
  }

  public async registerProduct(params: {
    workspaceId: string;
    code: string;
    name: string;
    priceCents: number;
    stripePriceId?: string | null;
    checkoutEnabled?: boolean;
    now?: Date;
  }): Promise<ProductContract> {
    if (!params.code.trim() || !params.name.trim()) {
      throw new ValidationError("Product code and name are required");
    }
    if (!Number.isInteger(params.priceCents) || params.priceCents < 0) {
      throw new ValidationError("priceCents must be a non-negative integer");
    }
    const stripePriceId = params.stripePriceId?.trim() || null;
    const checkoutEnabled = params.checkoutEnabled ?? false;
    if (checkoutEnabled && !stripePriceId) {
      throw new ValidationError(
        "Cannot enable checkout without a verified payment processor stripePriceId",
      );
    }

    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO products (id, workspace_id, code, name, price_cents, currency, checkout_enabled, stripe_price_id, created_at)
       VALUES ($1, $2, $3, $4, $5, 'USD', $6, $7, $8)`,
      [
        id,
        params.workspaceId,
        params.code.trim().toUpperCase(),
        params.name.trim(),
        params.priceCents,
        checkoutEnabled,
        stripePriceId,
        nowIso,
      ],
    );

    return ProductContractSchema.parse({
      schemaVersion: 1,
      id,
      workspaceId: params.workspaceId,
      code: params.code.trim().toUpperCase(),
      name: params.name.trim(),
      priceCents: params.priceCents,
      currency: "USD",
      checkoutEnabled,
      stripePriceId,
    });
  }

  public async createOrder(params: {
    workspaceId: string;
    productId: string;
    customerRef: string;
    now?: Date;
  }): Promise<OrderContract> {
    const prodRes = await this.db.query<{
      id: string;
      price_cents: number | string;
      checkout_enabled: boolean | number;
    }>(
      "SELECT id, price_cents, checkout_enabled FROM products WHERE id = $1 AND workspace_id = $2",
      [params.productId, params.workspaceId],
    );
    const product = prodRes.rows[0];
    if (!product) {
      throw new NotFoundError("Product not found in workspace");
    }
    if (!Boolean(product.checkout_enabled)) {
      throw new ConflictError("Checkout is disabled for this product");
    }

    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    const amountCents = Number(product.price_cents);

    await this.db.query(
      `INSERT INTO orders (id, workspace_id, product_id, customer_ref, amount_cents, status, external_payment_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'pending_payment', NULL, $6, $7)`,
      [id, params.workspaceId, params.productId, params.customerRef.trim(), amountCents, nowIso, nowIso],
    );

    return OrderContractSchema.parse({
      schemaVersion: 1,
      id,
      workspaceId: params.workspaceId,
      productId: params.productId,
      customerRef: params.customerRef.trim(),
      amountCents,
      status: "pending_payment",
      externalPaymentId: null,
      createdAt: nowIso,
    });
  }

  /**
   * Verifies a payment event and grants entitlement atomically.
   * Never grants access when paymentSignatureVerified is false.
   * Idempotent on externalPaymentId: duplicate events never duplicate revenue or entitlements.
   */
  public async verifyPaymentAndGrantEntitlement(params: {
    workspaceId: string;
    orderId: string;
    externalPaymentId: string;
    paymentFeeCents: number;
    paymentSignatureVerified: boolean;
    now?: Date;
  }): Promise<{ order: OrderContract; entitlement: EntitlementContract; deduplicated: boolean }> {
    if (!params.paymentSignatureVerified) {
      throw new AuthorizationError(
        "Payment event signature not verified; entitlement grant blocked",
        "AUTHORIZATION_DENIED",
      );
    }
    if (!params.externalPaymentId.trim()) {
      throw new ValidationError("externalPaymentId is required");
    }
    if (!Number.isInteger(params.paymentFeeCents) || params.paymentFeeCents < 0) {
      throw new ValidationError("paymentFeeCents must be a non-negative integer");
    }

    const now = params.now ?? new Date();
    const nowIso = now.toISOString();

    return this.db.withTransaction(async (tx) => {
      const orderRes = await tx.query<{
        id: string;
        workspace_id: string;
        product_id: string;
        customer_ref: string;
        amount_cents: number | string;
        status: string;
        external_payment_id: string | null;
        created_at: string;
      }>(
        `SELECT id, workspace_id, product_id, customer_ref, amount_cents, status, external_payment_id, created_at
         FROM orders WHERE id = $1 AND workspace_id = $2`,
        [params.orderId, params.workspaceId],
      );
      const orderRow = orderRes.rows[0];
      if (!orderRow) {
        throw new NotFoundError("Order not found in workspace");
      }

      // Idempotent duplicate payment replay check
      if (orderRow.external_payment_id === params.externalPaymentId) {
        const entRes = await tx.query<{
          id: string;
          workspace_id: string;
          order_id: string;
          product_id: string;
          customer_ref: string;
          status: string;
          granted_at: string;
        }>(
          `SELECT id, workspace_id, order_id, product_id, customer_ref, status, granted_at
           FROM entitlements WHERE order_id = $1 AND workspace_id = $2`,
          [orderRow.id, params.workspaceId],
        );
        const ent = entRes.rows[0];
        if (!ent) {
          throw new ConflictError("Verified order missing expected entitlement");
        }
        return {
          order: OrderContractSchema.parse({
            schemaVersion: 1,
            id: orderRow.id,
            workspaceId: orderRow.workspace_id,
            productId: orderRow.product_id,
            customerRef: orderRow.customer_ref,
            amountCents: Number(orderRow.amount_cents),
            status: orderRow.status,
            externalPaymentId: orderRow.external_payment_id,
            createdAt: orderRow.created_at,
          }),
          entitlement: EntitlementContractSchema.parse({
            schemaVersion: 1,
            id: ent.id,
            workspaceId: ent.workspace_id,
            orderId: ent.order_id,
            productId: ent.product_id,
            customerRef: ent.customer_ref,
            status: ent.status,
            grantedAt: ent.granted_at,
          }),
          deduplicated: true,
        };
      }

      if (orderRow.status !== "pending_payment") {
        throw new ConflictError(`Cannot verify payment for order in status "${orderRow.status}"`);
      }

      const amountCents = Number(orderRow.amount_cents);
      await tx.query(
        `UPDATE orders SET status = 'payment_verified', external_payment_id = $1, updated_at = $2
         WHERE id = $3 AND workspace_id = $4`,
        [params.externalPaymentId, nowIso, orderRow.id, params.workspaceId],
      );

      const entId = randomUUID();
      await tx.query(
        `INSERT INTO entitlements (id, workspace_id, order_id, product_id, customer_ref, status, granted_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'active', $6, $7)`,
        [
          entId,
          params.workspaceId,
          orderRow.id,
          orderRow.product_id,
          orderRow.customer_ref,
          nowIso,
          nowIso,
        ],
      );

      // Record verified financial transactions separately (Section 17)
      await tx.query(
        `INSERT INTO financial_transactions (id, workspace_id, project_id, category, amount_cents, currency, external_ref, verified, occurred_at)
         VALUES ($1, $2, NULL, 'gross_sale', $3, 'USD', $4, $5, $6)`,
        [randomUUID(), params.workspaceId, amountCents, params.externalPaymentId, true, nowIso],
      );
      await tx.query(
        `INSERT INTO financial_transactions (id, workspace_id, project_id, category, amount_cents, currency, external_ref, verified, occurred_at)
         VALUES ($1, $2, NULL, 'collected_revenue', $3, 'USD', $4, $5, $6)`,
        [randomUUID(), params.workspaceId, amountCents, params.externalPaymentId, true, nowIso],
      );
      if (params.paymentFeeCents > 0) {
        await tx.query(
          `INSERT INTO financial_transactions (id, workspace_id, project_id, category, amount_cents, currency, external_ref, verified, occurred_at)
           VALUES ($1, $2, NULL, 'payment_fee', $3, 'USD', $4, $5, $6)`,
          [
            randomUUID(),
            params.workspaceId,
            params.paymentFeeCents,
            params.externalPaymentId,
            true,
            nowIso,
          ],
        );
      }

      await this.outbox.enqueue(
        {
          eventId: `payment.verified:${params.externalPaymentId}`,
          workspaceId: params.workspaceId,
          eventType: "payment.verified",
          payload: {
            orderId: orderRow.id,
            entitlementId: entId,
            amountCents,
            externalPaymentId: params.externalPaymentId,
          },
          now,
        },
        tx,
      );

      return {
        order: OrderContractSchema.parse({
          schemaVersion: 1,
          id: orderRow.id,
          workspaceId: orderRow.workspace_id,
          productId: orderRow.product_id,
          customerRef: orderRow.customer_ref,
          amountCents,
          status: "payment_verified",
          externalPaymentId: params.externalPaymentId,
          createdAt: orderRow.created_at,
        }),
        entitlement: EntitlementContractSchema.parse({
          schemaVersion: 1,
          id: entId,
          workspaceId: params.workspaceId,
          orderId: orderRow.id,
          productId: orderRow.product_id,
          customerRef: orderRow.customer_ref,
          status: "active",
          grantedAt: nowIso,
        }),
        deduplicated: false,
      };
    });
  }

  public async processRefund(params: {
    workspaceId: string;
    orderId: string;
    refundRef: string;
    refundAmountCents: number;
    now?: Date;
  }): Promise<void> {
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();

    await this.db.withTransaction(async (tx) => {
      const orderRes = await tx.query<{ id: string }>(
        "SELECT id FROM orders WHERE id = $1 AND workspace_id = $2",
        [params.orderId, params.workspaceId],
      );
      if (orderRes.rows.length === 0) {
        throw new NotFoundError("Order not found in workspace");
      }

      await tx.query(
        "UPDATE orders SET status = 'refunded', updated_at = $1 WHERE id = $2 AND workspace_id = $3",
        [nowIso, params.orderId, params.workspaceId],
      );
      await tx.query(
        "UPDATE entitlements SET status = 'revoked', updated_at = $1 WHERE order_id = $2 AND workspace_id = $3",
        [nowIso, params.orderId, params.workspaceId],
      );
      await tx.query(
        `INSERT INTO financial_transactions (id, workspace_id, project_id, category, amount_cents, currency, external_ref, verified, occurred_at)
         VALUES ($1, $2, NULL, 'refund', $3, 'USD', $4, $5, $6)`,
        [randomUUID(), params.workspaceId, params.refundAmountCents, params.refundRef, true, nowIso],
      );
      await this.outbox.enqueue(
        {
          eventId: `payment.refunded:${params.refundRef}`,
          workspaceId: params.workspaceId,
          eventType: "payment.refunded",
          payload: { orderId: params.orderId, refundAmountCents: params.refundAmountCents },
          now,
        },
        tx,
      );
    });
  }

  public async computeVerifiedProfitLoss(workspaceId: string): Promise<VerifiedProfitLossSummary> {
    const res = await this.db.query<{ category: string; total: number | string }>(
      `SELECT category, COALESCE(SUM(amount_cents), 0) AS total
       FROM financial_transactions
       WHERE workspace_id = $1 AND verified = $2
       GROUP BY category`,
      [workspaceId, true],
    );

    const byCategory = new Map<string, number>();
    for (const row of res.rows) {
      byCategory.set(row.category, Number(row.total));
    }

    const grossSalesCents = byCategory.get("gross_sale") ?? 0;
    const collectedRevenueCents = byCategory.get("collected_revenue") ?? 0;
    const settledCashCents = byCategory.get("settled_cash") ?? 0;
    const refundsCents = byCategory.get("refund") ?? 0;
    const chargebacksCents = byCategory.get("chargeback") ?? 0;
    const paymentFeesCents = byCategory.get("payment_fee") ?? 0;
    const providerCostsCents = byCategory.get("provider_cost") ?? 0;
    const operatingExpensesCents =
      (byCategory.get("fulfillment_cost") ?? 0) +
      (byCategory.get("infrastructure_cost") ?? 0) +
      (byCategory.get("operating_expense") ?? 0) +
      (byCategory.get("tax_provision") ?? 0);

    const netProfitCents =
      collectedRevenueCents -
      refundsCents -
      chargebacksCents -
      paymentFeesCents -
      providerCostsCents -
      operatingExpensesCents;

    return {
      workspaceId,
      grossSalesCents,
      collectedRevenueCents,
      settledCashCents,
      refundsCents,
      chargebacksCents,
      paymentFeesCents,
      providerCostsCents,
      operatingExpensesCents,
      netProfitCents,
    };
  }
}
