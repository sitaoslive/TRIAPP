import { createHash, randomUUID } from "node:crypto";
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
import type { StripeHttpAdapter } from "../integrations/external-adapters.js";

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

  public async createCheckoutForOrder(params: {
    workspaceId: string; orderId: string; successUrl: string; cancelUrl: string; stripeAdapter: StripeHttpAdapter;
  }): Promise<{ sessionId: string; checkoutUrl: string }> {
    const result = await this.db.query<{ status: string; stripe_price_id: string | null; checkout_enabled: boolean | number; amount_cents: number | string; price_cents: number | string }>(
      `SELECT o.status, o.amount_cents, p.price_cents, p.stripe_price_id, p.checkout_enabled
       FROM orders o JOIN products p ON p.id = o.product_id AND p.workspace_id = o.workspace_id
       WHERE o.id = $1 AND o.workspace_id = $2`, [params.orderId, params.workspaceId],
    );
    const order = result.rows[0];
    if (!order) throw new NotFoundError("Order not found in workspace");
    if (order.status !== "pending_payment" || !order.checkout_enabled || !order.stripe_price_id ||
        Number(order.amount_cents) !== Number(order.price_cents)) {
      throw new ConflictError("Order is not eligible for checkout at its recorded price");
    }
    return params.stripeAdapter.createCheckoutSession({
      stripePriceId: order.stripe_price_id, successUrl: params.successUrl, cancelUrl: params.cancelUrl,
      clientReferenceId: params.orderId, workspaceId: params.workspaceId,
      idempotencyKey: `checkout:${params.orderId}`,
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
         FROM orders WHERE id = $1 AND workspace_id = $2${this.db.engine === "postgres" ? " FOR UPDATE" : ""}`,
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

  /**
   * Part 18 Section 7: Trusted cryptographic payment webhook ingestion boundary.
   * Rejects any forged/unsigned payload, enforces full-amount match (blocking partial payments
   * from granting entitlements), and routes refunds/disputes deterministically.
   */
  public async ingestSignedStripePaymentWebhook(params: {
    rawBody: string;
    stripeSignatureHeader: string;
    stripeAdapter: StripeHttpAdapter;
    now?: Date;
  }): Promise<
    | { eventType: "checkout.session.completed" | "checkout.session.async_payment_succeeded"; orderId: string; entitlementId: string; deduplicated: boolean }
    | { eventType: "charge.refunded"; orderId: string; refundAmountCents: number }
    | { eventType: "charge.dispute.created"; orderId: string; disputeAmountCents: number }
  > {
    const now = params.now ?? new Date();
    const verified = params.stripeAdapter.verifyWebhookSignature(
      params.rawBody,
      params.stripeSignatureHeader,
      300,
      Math.floor(now.getTime() / 1000),
    );
    if (!verified) {
      throw new AuthorizationError(
        "Cryptographic Stripe-Signature verification failed; payment event rejected",
        "AUTHORIZATION_DENIED",
      );
    }

    let parsed: {
      type?: string;
      data?: {
        object?: {
          id?: string;
          amount_total?: number;
          currency?: string;
          payment_status?: string;
          payment_intent?: string;
          client_reference_id?: string;
          amount_refunded?: number;
          amount?: number;
          payment_fee_cents?: number;
          metadata?: { workspaceId?: string; orderId?: string };
        };
      };
    };
    try {
      parsed = JSON.parse(params.rawBody) as typeof parsed;
    } catch {
      throw new ValidationError("Malformed JSON in signed Stripe webhook body");
    }

    const obj = parsed.data?.object;
    let workspaceId = obj?.metadata?.workspaceId?.trim();
    let orderId = obj?.metadata?.orderId?.trim();
    if (obj?.payment_intent && (parsed.type === "charge.refunded" || parsed.type === "charge.dispute.created")) {
      const capture = await params.stripeAdapter.getCapturedPayment(obj.payment_intent);
      workspaceId = capture.workspaceId;
      orderId = capture.orderId;
    }
    if (!workspaceId || !orderId || !obj?.id) {
      throw new ValidationError("Signed Stripe event missing metadata.workspaceId, metadata.orderId, or object.id");
    }

    if (parsed.type === "checkout.session.completed" || parsed.type === "checkout.session.async_payment_succeeded") {
      const orderRes = await this.db.query<{ amount_cents: number | string }>(
        "SELECT amount_cents FROM orders WHERE id = $1 AND workspace_id = $2",
        [orderId, workspaceId],
      );
      const expectedAmountCents = Number(orderRes.rows[0]?.amount_cents ?? -1);
      if (expectedAmountCents < 0) {
        throw new NotFoundError("Order not found in workspace");
      }
      const paidCents = obj.amount_total;
      if (paidCents === undefined || !Number.isSafeInteger(paidCents) || paidCents !== expectedAmountCents) {
        throw new ConflictError(
          `Payment amount mismatch (${paidCents}¢ vs ${expectedAmountCents}¢); entitlement grant blocked`,
        );
      }
      if (obj.payment_status !== "paid" || obj.currency !== "usd" ||
          obj.client_reference_id !== orderId || !obj.payment_intent) {
        throw new ConflictError("Checkout is not a paid, USD, order-matched payment");
      }
      const capture = await params.stripeAdapter.getCapturedPayment(obj.payment_intent);
      if (capture.workspaceId !== workspaceId || capture.orderId !== orderId ||
          capture.amountCents !== expectedAmountCents || capture.currency !== "usd") {
        throw new ConflictError("Processor payment evidence does not match order");
      }
      const result = await this.verifyPaymentAndGrantEntitlement({
        workspaceId,
        orderId,
        externalPaymentId: obj.payment_intent,
        paymentFeeCents: capture.feeCents,
        paymentSignatureVerified: true,
        now,
      });
      return {
        eventType: parsed.type,
        orderId: result.order.id,
        entitlementId: result.entitlement.id,
        deduplicated: result.deduplicated,
      };
    }

    if (parsed.type === "charge.refunded" || parsed.type === "charge.dispute.created") {
      const original = await this.db.query<{ external_payment_id: string; amount_cents: number | string }>(
        "SELECT external_payment_id, amount_cents FROM orders WHERE id = $1 AND workspace_id = $2",
        [orderId, workspaceId],
      );
      if (!obj.payment_intent || obj.currency !== "usd" ||
          original.rows[0]?.external_payment_id !== obj.payment_intent) {
        throw new ConflictError("Refund or dispute is not linked to a verified USD payment");
      }
    }

    if (parsed.type === "charge.refunded") {
      const refundAmountCents = obj.amount_refunded ?? 0;
      const delta = await this.processCumulativeStripeRefund({
        workspaceId, orderId, chargeId: obj.id, cumulativeRefundCents: refundAmountCents, now,
      });
      return { eventType: "charge.refunded", orderId, refundAmountCents: delta };
    }

    if (parsed.type === "charge.dispute.created") {
      const disputeAmountCents = obj.amount ?? 0;
      await this.processDisputeOrChargeback({
        workspaceId,
        orderId,
        disputeRef: obj.id,
        disputeAmountCents,
        now,
      });
      return { eventType: "charge.dispute.created", orderId, disputeAmountCents };
    }

    throw new ValidationError(`Unsupported Stripe payment webhook event type "${parsed.type ?? "unknown"}"`);
  }

  /** Stripe charge.refunded events expose a cumulative total. Atomically book only new
   * amounts, tolerate out-of-order notifications, and revoke access only on full refund. */
  private async processCumulativeStripeRefund(params: {
    workspaceId: string; orderId: string; chargeId: string; cumulativeRefundCents: number; now: Date;
  }): Promise<number> {
    if (!/^ch_[a-zA-Z0-9_]+$/.test(params.chargeId) || !Number.isSafeInteger(params.cumulativeRefundCents) ||
        params.cumulativeRefundCents <= 0) throw new ValidationError("Invalid signed Stripe cumulative refund");
    return this.db.withTransaction(async tx => {
      const res = await tx.query<{ amount_cents: number | string; status: string; external_payment_id: string | null }>(
        `SELECT amount_cents, status, external_payment_id FROM orders WHERE id = $1 AND workspace_id = $2${this.db.engine === "postgres" ? " FOR UPDATE" : ""}`,
        [params.orderId, params.workspaceId],
      );
      const order = res.rows[0];
      if (!order || !order.external_payment_id || !["payment_verified", "fulfilled", "refunded"].includes(order.status) ||
          params.cumulativeRefundCents > Number(order.amount_cents)) throw new ConflictError("Refund is not linked to a verified order or exceeds its payment");
      // Restrict each adjustment to the original order and charge. Account for all
      // previously booked amounts on this order, including manual ledger adjustments.
      const existing = await tx.query<{ total: number | string }>(
        "SELECT COALESCE(SUM(amount_cents), 0) AS total FROM financial_transactions WHERE workspace_id = $1 AND category = 'refund' AND external_ref LIKE $2",
        [params.workspaceId, `${params.orderId}:%`],
      );
      const prior = Number(existing.rows[0]?.total ?? 0);
      const delta = params.cumulativeRefundCents - prior;
      if (delta <= 0) return 0;
      if (order.status === "refunded") throw new ConflictError("Refunded order has inconsistent recorded refund total");
      const ref = `${params.orderId}:${params.chargeId}:${params.cumulativeRefundCents}`;
      const nowIso = params.now.toISOString();
      await tx.query(
        `INSERT INTO financial_transactions (id, workspace_id, project_id, category, amount_cents, currency, external_ref, verified, occurred_at)
         VALUES ($1, $2, NULL, 'refund', $3, 'USD', $4, $5, $6)`,
        [randomUUID(), params.workspaceId, delta, ref, true, nowIso],
      );
      if (params.cumulativeRefundCents === Number(order.amount_cents)) {
        await tx.query("UPDATE orders SET status = 'refunded', updated_at = $1 WHERE id = $2 AND workspace_id = $3", [nowIso, params.orderId, params.workspaceId]);
        await tx.query("UPDATE entitlements SET status = 'revoked', updated_at = $1 WHERE order_id = $2 AND workspace_id = $3", [nowIso, params.orderId, params.workspaceId]);
      }
      await this.outbox.enqueue({
        eventId: `payment.refunded:${ref}`, workspaceId: params.workspaceId, eventType: "payment.refunded",
        payload: { orderId: params.orderId, refundAmountCents: delta, cumulativeRefundCents: params.cumulativeRefundCents },
        now: params.now,
      }, tx);
      return delta;
    });
  }

  public async processDisputeOrChargeback(params: {
    workspaceId: string;
    orderId: string;
    disputeRef: string;
    disputeAmountCents: number;
    now?: Date;
  }): Promise<void> {
    if (!params.disputeRef.trim() || !Number.isSafeInteger(params.disputeAmountCents) || params.disputeAmountCents <= 0) {
      throw new ValidationError("Positive integer amount and processor reference required");
    }
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();

    await this.db.withTransaction(async (tx) => {
      const orderRes = await tx.query<{ id: string; status: string; amount_cents: number | string; external_payment_id: string | null }>(
        `SELECT id, status, amount_cents, external_payment_id FROM orders WHERE id = $1 AND workspace_id = $2${this.db.engine === "postgres" ? " FOR UPDATE" : ""}`,
        [params.orderId, params.workspaceId],
      );
      if (orderRes.rows.length === 0) {
        throw new NotFoundError("Order not found in workspace");
      }

      const order = orderRes.rows[0]!;
      const ref = `${params.orderId}:${params.disputeRef}`;
      const prior = await tx.query<{ amount_cents: number | string }>(
        "SELECT amount_cents FROM financial_transactions WHERE workspace_id = $1 AND category = 'chargeback' AND external_ref = $2",
        [params.workspaceId, ref],
      );
      if (prior.rows[0]) {
        if (Number(prior.rows[0].amount_cents) !== params.disputeAmountCents) throw new ConflictError("Processor reference amount changed");
        return;
      }
      if (!order.external_payment_id || !["payment_verified", "fulfilled"].includes(order.status) ||
          params.disputeAmountCents > Number(order.amount_cents)) {
        throw new ConflictError("Adjustment exceeds or does not reference an active verified payment");
      }

      await tx.query(
        "UPDATE orders SET status = 'disputed', updated_at = $1 WHERE id = $2 AND workspace_id = $3",
        [nowIso, params.orderId, params.workspaceId],
      );
      await tx.query(
        "UPDATE entitlements SET status = 'revoked', updated_at = $1 WHERE order_id = $2 AND workspace_id = $3",
        [nowIso, params.orderId, params.workspaceId],
      );
      await tx.query(
        `INSERT INTO financial_transactions (id, workspace_id, project_id, category, amount_cents, currency, external_ref, verified, occurred_at)
         VALUES ($1, $2, NULL, 'chargeback', $3, 'USD', $4, $5, $6)`,
        [randomUUID(), params.workspaceId, params.disputeAmountCents, ref, true, nowIso],
      );
      await this.outbox.enqueue(
        {
          eventId: `payment.disputed:${params.disputeRef}`,
          workspaceId: params.workspaceId,
          eventType: "payment.disputed",
          payload: { orderId: params.orderId, disputeAmountCents: params.disputeAmountCents },
          now,
        },
        tx,
      );
    });
  }

  public async processRefund(params: {
    workspaceId: string;
    orderId: string;
    refundRef: string;
    refundAmountCents: number;
    now?: Date;
  }): Promise<void> {
    if (!params.refundRef.trim() || !Number.isSafeInteger(params.refundAmountCents) || params.refundAmountCents <= 0) {
      throw new ValidationError("Positive integer amount and processor reference required");
    }
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();

    await this.db.withTransaction(async (tx) => {
      const orderRes = await tx.query<{ id: string; status: string; amount_cents: number | string; external_payment_id: string | null }>(
        `SELECT id, status, amount_cents, external_payment_id FROM orders WHERE id = $1 AND workspace_id = $2${this.db.engine === "postgres" ? " FOR UPDATE" : ""}`,
        [params.orderId, params.workspaceId],
      );
      if (orderRes.rows.length === 0) {
        throw new NotFoundError("Order not found in workspace");
      }

      const order = orderRes.rows[0]!;
      const ref = `${params.orderId}:${params.refundRef}`;
      const prior = await tx.query<{ amount_cents: number | string }>(
        "SELECT amount_cents FROM financial_transactions WHERE workspace_id = $1 AND category = 'refund' AND external_ref = $2",
        [params.workspaceId, ref],
      );
      if (prior.rows[0]) {
        if (Number(prior.rows[0].amount_cents) !== params.refundAmountCents) throw new ConflictError("Processor reference amount changed");
        return;
      }
      if (!order.external_payment_id || !["payment_verified", "fulfilled"].includes(order.status) ||
          params.refundAmountCents > Number(order.amount_cents)) {
        throw new ConflictError("Adjustment exceeds or does not reference an active verified payment");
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
        [randomUUID(), params.workspaceId, params.refundAmountCents, ref, true, nowIso],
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

  public async computeVerifiedProfitLoss(workspaceId: string, period?: { start: Date; end: Date }): Promise<VerifiedProfitLossSummary> {
    if (period && (!Number.isFinite(period.start.getTime()) || !Number.isFinite(period.end.getTime()) || period.start >= period.end)) {
      throw new ValidationError("Invalid financial reporting period");
    }
    const res = await this.db.query<{ category: string; total: number | string }>(
      `SELECT category, COALESCE(SUM(amount_cents), 0) AS total
       FROM financial_transactions
       WHERE workspace_id = $1 AND verified = $2
       ${period ? "AND occurred_at >= $3 AND occurred_at < $4" : ""}
       GROUP BY category`,
      [workspaceId, true, ...(period ? [period.start.toISOString(), period.end.toISOString()] : [])],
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

  /**
   * APEX OMNI 12.0 Section 20: Machine-consumable Agentic Commerce Catalog.
   * Exposes ONLY authorized, public-safe structured product metadata from canonical `products`
   * without leaking private pricing rules, internal margins, or customer records.
   */
  public async getAgenticCatalog(workspaceId: string): Promise<{
    catalogSchemaVersion: "1.0.0";
    workspaceId: string;
    generatedAt: string;
    offers: Array<{
      stableId: string;
      code: string;
      name: string;
      priceCents: number;
      currency: string;
      availableForCheckout: boolean;
      fulfillmentProcess: string;
      refundPolicy: string;
      termsSummary: string;
      supportedActions: Array<"discover" | "quote" | "checkout">;
    }>;
  }> {
    const res = await this.db.query<{
      id: string;
      code: string;
      name: string;
      price_cents: number | string;
      currency: string;
      checkout_enabled: boolean | number;
    }>(
      `SELECT id, code, name, price_cents, currency, checkout_enabled
       FROM products
       WHERE workspace_id = $1
       ORDER BY created_at DESC`,
      [workspaceId],
    );

    return {
      catalogSchemaVersion: "1.0.0",
      workspaceId,
      generatedAt: new Date().toISOString(),
      offers: res.rows.map((r) => {
        const available = Boolean(r.checkout_enabled);
        return {
          stableId: r.id,
          code: r.code,
          name: r.name,
          priceCents: Number(r.price_cents),
          currency: r.currency || "USD",
          availableForCheckout: available,
          fulfillmentProcess: "Verified payment settlement -> automated entitlement & delivery manifest",
          refundPolicy: "Refunds processed via canonical payment processor verification policy",
          termsSummary: "Authorized commercial offer; payment verification required before access",
          supportedActions: available ? ["discover", "quote", "checkout"] : ["discover"],
        };
      }),
    };
  }

  /**
   * Section 20: Controlled machine-consumable quote & checkout initiation routed through
   * canonical `createOrder()` with explicit purchase confirmation guard.
   */
  public async generateAgenticQuote(params: {
    workspaceId: string;
    productCode: string;
    quantity: number;
    buyerAgentId: string;
  }): Promise<{
    quoteId: string;
    productId: string;
    productCode: string;
    productName: string;
    quantity: number;
    unitPriceCents: number;
    totalPriceCents: number;
    currency: string;
    buyerAgentId: string;
    requiresExplicitPurchaseConfirmation: true;
    expiresAt: string;
  }> {
    if (!Number.isInteger(params.quantity) || params.quantity < 1 || params.quantity > 100) {
      throw new ValidationError("quantity must be an integer between 1 and 100");
    }
    const res = await this.db.query<{
      id: string;
      code: string;
      name: string;
      price_cents: number | string;
      currency: string;
      checkout_enabled: boolean | number;
    }>(
      `SELECT id, code, name, price_cents, currency, checkout_enabled
       FROM products
       WHERE workspace_id = $1 AND code = $2`,
      [params.workspaceId, params.productCode.trim().toUpperCase()],
    );
    const product = res.rows[0];
    if (!product) {
      throw new NotFoundError(`Product code not found in workspace: ${params.productCode}`);
    }
    if (!Boolean(product.checkout_enabled)) {
      throw new ConflictError(`Checkout is not enabled for product ${product.code}`);
    }
    const unitPriceCents = Number(product.price_cents);
    return {
      quoteId: `qt_${randomUUID().slice(0, 12)}`,
      productId: product.id,
      productCode: product.code,
      productName: product.name,
      quantity: params.quantity,
      unitPriceCents,
      totalPriceCents: unitPriceCents * params.quantity,
      currency: product.currency || "USD",
      buyerAgentId: params.buyerAgentId.trim(),
      requiresExplicitPurchaseConfirmation: true,
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    };
  }

  public async initiateAgenticCheckout(params: {
    workspaceId: string;
    productCode: string;
    customerRef: string;
    buyerAgentId: string;
    purchaseConfirmed: boolean;
    now?: Date;
  }): Promise<{ order: OrderContract; buyerAgentId: string; checkoutMode: "canonical_order_pending_payment" }> {
    if (!params.purchaseConfirmed) {
      throw new AuthorizationError(
        "Agentic checkout blocked: explicit purchaseConfirmed=true is required (Section 20)",
        "AUTHORIZATION_DENIED",
      );
    }
    const res = await this.db.query<{ id: string }>(
      "SELECT id FROM products WHERE workspace_id = $1 AND code = $2",
      [params.workspaceId, params.productCode.trim().toUpperCase()],
    );
    const product = res.rows[0];
    if (!product) {
      throw new NotFoundError(`Product code not found in workspace: ${params.productCode}`);
    }
    const order = await this.createOrder({
      workspaceId: params.workspaceId,
      productId: product.id,
      customerRef: params.customerRef,
      ...(params.now ? { now: params.now } : {}),
    });
    return {
      order,
      buyerAgentId: params.buyerAgentId.trim(),
      checkoutMode: "canonical_order_pending_payment",
    };
  }

  /**
   * Part V Section 35: Telegram Academy Course Single-Use Entitlement Provisioning.
   * Strictly requires a verified paid order (`payment_verified`), issues a single-use
   * time-bounded invite receipt (`memberLimit: 1`, expires in 60 min), and NEVER exposes
   * permanent unrestricted invitation links.
   */
  public async provisionTelegramCourseEntitlement(params: {
    workspaceId: string;
    orderId: string;
    telegramChannelRef: string;
    customerTelegramHandle?: string;
    now?: Date;
  }): Promise<{
    orderId: string;
    entitlementId: string;
    telegramChannelRef: string;
    memberLimit: 1;
    permanentInviteLinkExposed: false;
    inviteExpiresAt: string;
    inviteReceiptSha256: string;
    status: "provisioned_pending_bot_dispatch";
  }> {
    if (!params.telegramChannelRef.trim()) {
      throw new ValidationError("telegramChannelRef is required");
    }
    const orderRes = await this.db.query<{ id: string; status: string; customer_ref: string }>(
      `SELECT id, status, customer_ref FROM orders WHERE id = $1 AND workspace_id = $2`,
      [params.orderId, params.workspaceId],
    );
    const order = orderRes.rows[0];
    if (!order) {
      throw new NotFoundError(`Order not found in workspace: ${params.orderId}`);
    }
    if (order.status !== "payment_verified" && order.status !== "fulfilled") {
      throw new AuthorizationError(
        `Telegram course entitlement blocked: order "${params.orderId}" status is "${order.status}" (verified payment required, Part V Section 35)`,
        "AUTHORIZATION_DENIED",
      );
    }

    const entRes = await this.db.query<{ id: string; status: string }>(
      `SELECT id, status FROM entitlements WHERE order_id = $1 AND workspace_id = $2 LIMIT 1`,
      [params.orderId, params.workspaceId],
    );
    const entitlement = entRes.rows[0];
    if (!entitlement || entitlement.status !== "active") {
      throw new AuthorizationError(
        `Telegram course entitlement blocked: no active entitlement exists for order "${params.orderId}"`,
        "AUTHORIZATION_DENIED",
      );
    }

    const now = params.now ?? new Date();
    const inviteExpiresAt = new Date(now.getTime() + 60 * 60_000).toISOString();
    const inviteReceiptSha256 = createHash("sha256")
      .update(
        JSON.stringify({
          workspaceId: params.workspaceId,
          orderId: params.orderId,
          entitlementId: entitlement.id,
          telegramChannelRef: params.telegramChannelRef.trim(),
          customerTelegramHandle: params.customerTelegramHandle?.trim() ?? null,
          memberLimit: 1,
          inviteExpiresAt,
        }),
      )
      .digest("hex");

    return {
      orderId: params.orderId,
      entitlementId: entitlement.id,
      telegramChannelRef: params.telegramChannelRef.trim(),
      memberLimit: 1,
      permanentInviteLinkExposed: false,
      inviteExpiresAt,
      inviteReceiptSha256,
      status: "provisioned_pending_bot_dispatch",
    };
  }

  /**
   * Part V Section 35: Revoke Telegram Academy Course entitlement upon refund or policy action.
   */
  public async revokeTelegramCourseEntitlement(params: {
    workspaceId: string;
    orderId: string;
    reason: string;
    now?: Date;
  }): Promise<{
    orderId: string;
    revokedCount: number;
    status: "revoked";
    revokedAt: string;
  }> {
    if (!params.reason.trim()) {
      throw new ValidationError("Revocation reason is required");
    }
    const nowIso = (params.now ?? new Date()).toISOString();
    const res = await this.db.query(
      `UPDATE entitlements
       SET status = 'revoked', updated_at = $1
       WHERE order_id = $2 AND workspace_id = $3 AND status = 'active'`,
      [nowIso, params.orderId, params.workspaceId],
    );
    return {
      orderId: params.orderId,
      revokedCount: res.rowCount,
      status: "revoked",
      revokedAt: nowIso,
    };
  }
}
