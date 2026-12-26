import { createHash, randomUUID } from "node:crypto";
import { createTelegramInviteLink } from "../integrations/telegram-bot.js";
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
  PolicyBlockedError,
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
    if (!Number.isSafeInteger(params.priceCents) || params.priceCents < 0) {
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
    if (!Number.isSafeInteger(amountCents) || amountCents < 0 || !params.customerRef.trim()) {
      throw new ValidationError("Order requires a valid price and customer reference");
    }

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
    /**
     * P0-05 captured-payment evidence. When supplied (always, from the signed
     * webhook / provider readback paths) every field must match the order
     * exactly; entitlement is granted only on a captured, exact-amount,
     * exact-currency payment. Omitted only by legacy internal callers that
     * already verified the signed event upstream.
     */
    /** Only the cryptographically verified live webhook supplies this for a bound checkout. */
    verifiedLiveCheckoutSessionId?: string;
    paidAmountCents?: number;
    currency?: string;
    paymentStatus?: string;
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
    if (!Number.isSafeInteger(params.paymentFeeCents) || params.paymentFeeCents < 0) {
      throw new ValidationError("paymentFeeCents must be a non-negative integer");
    }
    if (params.paidAmountCents !== undefined &&
        (!Number.isSafeInteger(params.paidAmountCents) || params.paidAmountCents < 0)) {
      throw new ValidationError("paidAmountCents must be a non-negative integer");
    }
    if (params.currency !== undefined && params.currency.trim().toLowerCase() !== "usd") {
      throw new ConflictError(
        `Payment currency "${params.currency}" does not match order currency USD; entitlement grant blocked`,
      );
    }
    if (params.paymentStatus !== undefined &&
        !["paid", "captured", "succeeded"].includes(params.paymentStatus.trim().toLowerCase())) {
      throw new ConflictError(
        `Payment status "${params.paymentStatus}" is not captured/paid; entitlement grant blocked`,
      );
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
      const checkout = (await tx.query<{stripe_session_id:string|null;status:string}>(
        "SELECT stripe_session_id,status FROM commercial_checkout_bindings WHERE workspace_id=$1 AND order_id=$2",
        [params.workspaceId,params.orderId])).rows[0];
      if (checkout && (checkout.status !== "session_created" || !checkout.stripe_session_id ||
          params.verifiedLiveCheckoutSessionId !== checkout.stripe_session_id ||
          params.externalPaymentId !== checkout.stripe_session_id ||
          params.paidAmountCents !== Number(orderRow.amount_cents) || params.currency?.toLowerCase() !== "usd" ||
          params.paymentStatus !== "paid")) {
        throw new ConflictError("Bound commercial checkout requires exact signed live session evidence");
      }
      // P0-05: exact amount only — partial AND overpayment both block the
      // grant (overpayment needs reconciliation, never silent acceptance).
      if (params.paidAmountCents !== undefined &&
          params.paidAmountCents !== Number(orderRow.amount_cents)) {
        throw new ConflictError(
          `Paid amount (${params.paidAmountCents}¢) does not exactly match order amount (${Number(orderRow.amount_cents)}¢); entitlement grant blocked`,
        );
      }
      if (params.paymentFeeCents > Number(orderRow.amount_cents)) {
        throw new ConflictError("paymentFeeCents exceeds order amount; entitlement grant blocked");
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
      // One external payment can fund exactly one order (clean conflict
      // instead of a raw unique-violation under concurrent duplicates).
      const otherRes = await tx.query<{ id: string }>(
        `SELECT id FROM orders WHERE external_payment_id = $1 AND id <> $2 LIMIT 1`,
        [params.externalPaymentId, orderRow.id],
      );
      if (otherRes.rows.length > 0) {
        throw new ConflictError(
          "externalPaymentId already applied to a different order; entitlement grant blocked",
          "IDEMPOTENCY_CONFLICT",
        );
      }

      const amountCents = Number(orderRow.amount_cents);
      const updated = await tx.query(
        `UPDATE orders SET status = 'payment_verified', external_payment_id = $1, updated_at = $2
         WHERE id = $3 AND workspace_id = $4 AND status = 'pending_payment'`,
        [params.externalPaymentId, nowIso, orderRow.id, params.workspaceId],
      );
      if (updated.rowCount === 0) {
        throw new ConflictError("Order state changed concurrently; payment grant requires reconciliation");
      }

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
    | { eventType: "checkout.session.completed"; orderId: string; entitlementId: string; deduplicated: boolean }
    | { eventType: "charge.refunded"; orderId: string; refundAmountCents: number; deduplicated: boolean }
    | { eventType: "charge.dispute.created"; orderId: string; disputeAmountCents: number; deduplicated: boolean }
  > {
    const now = params.now ?? new Date();
    // C-002: (rawBody, header, toleranceSeconds, nowEpochSec) — passing the
    // epoch as tolerance previously disabled the anti-replay window.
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
      livemode?: boolean;
      data?: {
        object?: {
          id?: string;
          amount_total?: number;
          amount_refunded?: number;
          amount?: number;
          currency?: string;
          payment_status?: string;
          status?: string;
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
    const workspaceId = obj?.metadata?.workspaceId?.trim();
    const orderId = obj?.metadata?.orderId?.trim();
    if (!workspaceId || !orderId || !obj?.id) {
      throw new ValidationError("Signed Stripe event missing metadata.workspaceId, metadata.orderId, or object.id");
    }

    if (parsed.type === "checkout.session.completed") {
      if (parsed.livemode === false) throw new ConflictError("Stripe test-mode payment cannot grant live entitlement");
      const orderRes = await this.db.query<{ amount_cents: number | string }>(
        "SELECT amount_cents FROM orders WHERE id = $1 AND workspace_id = $2",
        [orderId, workspaceId],
      );
      const expectedAmountCents = Number(orderRes.rows[0]?.amount_cents ?? -1);
      if (expectedAmountCents < 0) {
        throw new NotFoundError("Order not found in workspace");
      }
      // P0-05: entitlement only on captured evidence — a completed session
      // with payment_status != "paid" (unpaid/async/failed), a missing or
      // non-USD currency, or any amount other than the exact order amount
      // (partial or overpayment) never grants access.
      if (obj.payment_status !== "paid") {
        throw new ConflictError(
          `Checkout session payment_status "${obj.payment_status ?? "missing"}" is not "paid"; entitlement grant blocked`,
        );
      }
      if (obj.status !== undefined && obj.status !== "complete") {
        throw new ConflictError(
          `Checkout session status "${obj.status}" is not "complete"; entitlement grant blocked`,
        );
      }
      if ((obj.currency ?? "").trim().toLowerCase() !== "usd") {
        throw new ConflictError(
          `Checkout session currency "${obj.currency ?? "missing"}" does not match order currency USD; entitlement grant blocked`,
        );
      }
      const paidCents = obj.amount_total ?? 0;
      if (!Number.isInteger(paidCents) || paidCents !== expectedAmountCents) {
        throw new ConflictError(
          `Paid amount (${paidCents}¢) does not exactly match order amount (${expectedAmountCents}¢); entitlement grant blocked`,
        );
      }
      const result = await this.verifyPaymentAndGrantEntitlement({
        workspaceId,
        orderId,
        externalPaymentId: obj.id,
        paymentFeeCents: obj.payment_fee_cents ?? 0,
        paymentSignatureVerified: true,
        paidAmountCents: paidCents,
        currency: obj.currency ?? "usd",
        paymentStatus: obj.payment_status,
        ...(parsed.livemode === true ? { verifiedLiveCheckoutSessionId: obj.id } : {}),
        now,
      });
      return {
        eventType: "checkout.session.completed",
        orderId: result.order.id,
        entitlementId: result.entitlement.id,
        deduplicated: result.deduplicated,
      };
    }

    if (parsed.type === "charge.refunded") {
      if (obj.currency !== undefined && obj.currency.trim().toLowerCase() !== "usd") {
        throw new ConflictError(
          `Refund currency "${obj.currency}" does not match order currency USD; blocked`,
        );
      }
      // Stripe charge.amount_refunded is CUMULATIVE for the charge. Convert
      // to the incremental refund not yet recorded; a replay or an
      // out-of-order older cumulative total records nothing new.
      const cumulativeRefundedCents = obj.amount_refunded ?? obj.amount ?? 0;
      if (!Number.isInteger(cumulativeRefundedCents) || cumulativeRefundedCents <= 0) {
        throw new ValidationError("charge.refunded requires a positive integer amount_refunded");
      }
      const priorRes = await this.db.query<{ total: number | string | null }>(
        `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM financial_transactions
         WHERE workspace_id = $1 AND category = 'refund'
           AND substr(external_ref, 1, $2) = $3`,
        [workspaceId, orderId.length + 1, `${orderId}:`],
      );
      const incrementalCents = cumulativeRefundedCents - Number(priorRes.rows[0]?.total ?? 0);
      if (incrementalCents <= 0) {
        return {
          eventType: "charge.refunded", orderId,
          refundAmountCents: cumulativeRefundedCents, deduplicated: true,
        };
      }
      const refund = await this.processRefund({
        workspaceId,
        orderId,
        refundRef: `${obj.id}:${cumulativeRefundedCents}`,
        refundAmountCents: incrementalCents,
        now,
      });
      return { eventType: "charge.refunded", orderId, refundAmountCents: cumulativeRefundedCents, deduplicated: refund.deduplicated };
    }

    if (parsed.type === "charge.dispute.created") {
      if (obj.currency !== undefined && obj.currency.trim().toLowerCase() !== "usd") {
        throw new ConflictError(
          `Dispute currency "${obj.currency}" does not match order currency USD; blocked`,
        );
      }
      const disputeAmountCents = obj.amount ?? 0;
      if (!Number.isInteger(disputeAmountCents) || disputeAmountCents <= 0) {
        throw new ValidationError("charge.dispute.created requires a positive integer amount");
      }
      const dispute = await this.processDisputeOrChargeback({
        workspaceId,
        orderId,
        disputeRef: obj.id,
        disputeAmountCents,
        now,
      });
      return { eventType: "charge.dispute.created", orderId, disputeAmountCents, deduplicated: dispute.deduplicated };
    }

    throw new ValidationError(`Unsupported Stripe payment webhook event type "${parsed.type ?? "unknown"}"`);
  }

  /**
   * P0-05 ambiguous-state reconciliation: when a checkout/payment call's
   * outcome is unknown (timeout, dropped response), the ONLY safe next step
   * is provider readback — never a blind retry that could double-charge or
   * double-grant. This classifies readback evidence and grants entitlement
   * solely when the provider confirms a captured, exact-amount, USD payment.
   * Missing readback stays explicitly unknown and grants nothing.
   */
  public async reconcileAmbiguousPayment(params: {
    workspaceId: string;
    orderId: string;
    externalPaymentId: string;
    paymentFeeCents?: number;
    readback: {
      paymentStatus?: string;
      sessionStatus?: string;
      amountTotalCents?: number;
      currency?: string;
    } | null;
    now?: Date;
  }): Promise<{
    state: "captured_granted" | "captured_deduplicated" | "not_captured" | "mismatch" | "unknown_requires_readback";
    entitlementGranted: boolean;
    entitlementId: string | null;
    reason: string;
  }> {
    if (!params.readback) {
      return {
        state: "unknown_requires_readback",
        entitlementGranted: false,
        entitlementId: null,
        reason: "Provider outcome unknown and no readback evidence; do not retry blindly — reconcile via provider readback first",
      };
    }
    const orderRes = await this.db.query<{ amount_cents: number | string }>(
      "SELECT amount_cents FROM orders WHERE id = $1 AND workspace_id = $2",
      [params.orderId, params.workspaceId],
    );
    const orderRow = orderRes.rows[0];
    if (!orderRow) throw new NotFoundError("Order not found in workspace");
    const expected = Number(orderRow.amount_cents);
    const rb = params.readback;
    if (rb.paymentStatus !== "paid" ||
        (rb.sessionStatus !== undefined && rb.sessionStatus !== "complete")) {
      return {
        state: "not_captured", entitlementGranted: false, entitlementId: null,
        reason: `Provider readback payment_status="${rb.paymentStatus ?? "missing"}" session_status="${rb.sessionStatus ?? "n/a"}" is not captured; no entitlement`,
      };
    }
    if ((rb.currency ?? "").trim().toLowerCase() !== "usd" ||
        rb.amountTotalCents !== expected) {
      return {
        state: "mismatch", entitlementGranted: false, entitlementId: null,
        reason: `Provider readback amount=${rb.amountTotalCents ?? "missing"} currency=${rb.currency ?? "missing"} does not exactly match order ${expected} USD; manual reconciliation required, no entitlement`,
      };
    }
    const result = await this.verifyPaymentAndGrantEntitlement({
      workspaceId: params.workspaceId,
      orderId: params.orderId,
      externalPaymentId: params.externalPaymentId,
      paymentFeeCents: params.paymentFeeCents ?? 0,
      // Provider readback is the authoritative payment evidence here.
      paymentSignatureVerified: true,
      paidAmountCents: rb.amountTotalCents,
      currency: rb.currency ?? "usd",
      paymentStatus: rb.paymentStatus,
      ...(params.now ? { now: params.now } : {}),
    });
    return {
      state: result.deduplicated ? "captured_deduplicated" : "captured_granted",
      entitlementGranted: result.entitlement.status === "active",
      entitlementId: result.entitlement.id,
      reason: result.deduplicated
        ? "Readback confirms captured payment already granted; replay deduplicated"
        : "Readback confirms captured exact payment; entitlement granted",
    };
  }

  public async processDisputeOrChargeback(params: {
    workspaceId: string;
    orderId: string;
    disputeRef: string;
    disputeAmountCents: number;
    now?: Date;
  }): Promise<{ deduplicated: boolean; entitlementRevoked: boolean }> {
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();

    if (!params.disputeRef.trim() || !Number.isInteger(params.disputeAmountCents) || params.disputeAmountCents <= 0) {
      throw new ValidationError("disputeRef and positive integer disputeAmountCents are required");
    }
    // Order-scoped ledger ref: enables per-order cumulative accounting and
    // keeps the (workspace, category, external_ref) unique replay guard.
    const ledgerRef = `${params.orderId}:${params.disputeRef}`;
    return this.db.withTransaction(async (tx) => {
      const orderRes = await tx.query<{ id: string; amount_cents: number | string; status: string }>(
        `SELECT id, amount_cents, status FROM orders WHERE id = $1 AND workspace_id = $2${this.db.engine === "postgres" ? " FOR UPDATE" : ""}`,
        [params.orderId, params.workspaceId],
      );
      const order = orderRes.rows[0];
      if (!order) {
        throw new NotFoundError("Order not found in workspace");
      }
      if (params.disputeAmountCents > Number(order.amount_cents)) {
        throw new ConflictError("Dispute amount exceeds order amount; blocked");
      }
      // C-006: replay of the same dispute ref never duplicates ledger rows.
      const existing = await tx.query<{ id: string; amount_cents: number | string }>(
        `SELECT id, amount_cents FROM financial_transactions
         WHERE workspace_id = $1 AND category = 'chargeback' AND external_ref IN ($2, $3) LIMIT 1`,
        [params.workspaceId, ledgerRef, params.disputeRef],
      );
      if (existing.rows.length > 0) {
        if (Number(existing.rows[0]?.amount_cents) !== params.disputeAmountCents) {
          throw new ConflictError("Conflicting chargeback replay amount; reconciliation required", "IDEMPOTENCY_CONFLICT");
        }
        return { deduplicated: true, entitlementRevoked: true };
      }
      // A dispute can only claw back a captured payment.
      if (order.status !== "payment_verified" && order.status !== "fulfilled") {
        throw new ConflictError(
          `Cannot dispute order in status "${order.status}" (no captured payment to claw back)`,
        );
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
        [randomUUID(), params.workspaceId, params.disputeAmountCents, ledgerRef, true, nowIso],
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
      return { deduplicated: false, entitlementRevoked: true };
    });
  }

  /**
   * Records ONE incremental refund. Partial refunds keep the entitlement
   * active; entitlement is revoked (and the order marked refunded) only
   * when cumulative refunds reach the full order amount. Cumulative
   * refunds can never exceed the captured amount.
   */
  public async processRefund(params: {
    workspaceId: string;
    orderId: string;
    refundRef: string;
    refundAmountCents: number;
    now?: Date;
  }): Promise<{
    deduplicated: boolean;
    entitlementRevoked: boolean;
    partial: boolean;
    cumulativeRefundedCents: number;
  }> {
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();

    if (!params.refundRef.trim() || !Number.isInteger(params.refundAmountCents) || params.refundAmountCents <= 0) {
      throw new ValidationError("refundRef and positive integer refundAmountCents are required");
    }
    const ledgerRef = `${params.orderId}:${params.refundRef}`;
    return this.db.withTransaction(async (tx) => {
      const orderRes = await tx.query<{ id: string; amount_cents: number | string; status: string }>(
        `SELECT id, amount_cents, status FROM orders WHERE id = $1 AND workspace_id = $2${this.db.engine === "postgres" ? " FOR UPDATE" : ""}`,
        [params.orderId, params.workspaceId],
      );
      const order = orderRes.rows[0];
      if (!order) {
        throw new NotFoundError("Order not found in workspace");
      }
      const orderAmountCents = Number(order.amount_cents);
      if (params.refundAmountCents > orderAmountCents) {
        throw new ConflictError("Refund amount exceeds order amount; blocked");
      }
      const priorRes = await tx.query<{ total: number | string | null }>(
        `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM financial_transactions
         WHERE workspace_id = $1 AND category = 'refund'
           AND substr(external_ref, 1, $2) = $3`,
        [params.workspaceId, params.orderId.length + 1, `${params.orderId}:`],
      );
      const priorRefundedCents = Number(priorRes.rows[0]?.total ?? 0);
      // C-006: replay of the same refund ref never duplicates ledger rows.
      const existing = await tx.query<{ id: string; amount_cents: number | string }>(
        `SELECT id, amount_cents FROM financial_transactions
         WHERE workspace_id = $1 AND category = 'refund' AND external_ref IN ($2, $3) LIMIT 1`,
        [params.workspaceId, ledgerRef, params.refundRef],
      );
      if (existing.rows.length > 0) {
        if (Number(existing.rows[0]?.amount_cents) !== params.refundAmountCents) {
          throw new ConflictError("Conflicting refund replay amount; reconciliation required", "IDEMPOTENCY_CONFLICT");
        }
        return {
          deduplicated: true,
          entitlementRevoked: priorRefundedCents >= orderAmountCents,
          partial: priorRefundedCents < orderAmountCents,
          cumulativeRefundedCents: priorRefundedCents,
        };
      }
      // A refund can only return a captured payment.
      if (order.status !== "payment_verified" && order.status !== "fulfilled") {
        throw new ConflictError(
          `Cannot refund order in status "${order.status}" (no captured payment to refund)`,
        );
      }
      const cumulativeRefundedCents = priorRefundedCents + params.refundAmountCents;
      if (cumulativeRefundedCents > orderAmountCents) {
        throw new ConflictError(
          `Cumulative refunds (${cumulativeRefundedCents}¢) exceed order amount (${orderAmountCents}¢); blocked`,
        );
      }
      const fullRefund = cumulativeRefundedCents >= orderAmountCents;

      await tx.query(
        `INSERT INTO financial_transactions (id, workspace_id, project_id, category, amount_cents, currency, external_ref, verified, occurred_at)
         VALUES ($1, $2, NULL, 'refund', $3, 'USD', $4, $5, $6)`,
        [randomUUID(), params.workspaceId, params.refundAmountCents, ledgerRef, true, nowIso],
      );
      if (fullRefund) {
        await tx.query(
          "UPDATE orders SET status = 'refunded', updated_at = $1 WHERE id = $2 AND workspace_id = $3",
          [nowIso, params.orderId, params.workspaceId],
        );
        await tx.query(
          "UPDATE entitlements SET status = 'revoked', updated_at = $1 WHERE order_id = $2 AND workspace_id = $3",
          [nowIso, params.orderId, params.workspaceId],
        );
      }
      await this.outbox.enqueue(
        {
          eventId: `payment.refunded:${params.refundRef}`,
          workspaceId: params.workspaceId,
          eventType: "payment.refunded",
          payload: {
            orderId: params.orderId,
            refundAmountCents: params.refundAmountCents,
            cumulativeRefundedCents,
            partial: !fullRefund,
            entitlementRevoked: fullRefund,
          },
          now,
        },
        tx,
      );
      return {
        deduplicated: false,
        entitlementRevoked: fullRefund,
        partial: !fullRefund,
        cumulativeRefundedCents,
      };
    });
  }

  public async computeVerifiedProfitLoss(
    workspaceId: string,
    period?: { from: Date; through: Date },
  ): Promise<VerifiedProfitLossSummary> {
    const res = await this.db.query<{ category: string; currency: string; total: number | string }>(
      `SELECT category, currency, COALESCE(SUM(amount_cents), 0) AS total
       FROM financial_transactions
       WHERE workspace_id = $1 AND verified = $2
       ${period ? "AND occurred_at >= $3 AND occurred_at <= $4" : ""}
       GROUP BY category, currency`,
      period ? [workspaceId, true, period.from.toISOString(), period.through.toISOString()] : [workspaceId, true],
    );

    const byCategory = new Map<string, number>();
    for (const row of res.rows) {
      if (row.currency !== "USD") {
        throw new ConflictError("Verified P&L requires USD-only ledger entries; currency reconciliation required");
      }
      const total = Number(row.total);
      if (!Number.isSafeInteger(total)) throw new ConflictError("Verified P&L exceeds safe integer precision");
      byCategory.set(row.category, total);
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

    if (!Number.isSafeInteger(netProfitCents) || !Number.isSafeInteger(operatingExpensesCents)) {
      throw new ConflictError("Verified P&L exceeds safe integer precision");
    }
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
       ORDER BY created_at DESC
       LIMIT 200`,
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
    if (!Number.isSafeInteger(unitPriceCents) || unitPriceCents < 0 ||
        !Number.isSafeInteger(unitPriceCents * params.quantity) || !params.buyerAgentId.trim()) {
      throw new ValidationError("Quote requires valid monetary precision and buyer agent identity");
    }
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
    if (!params.buyerAgentId.trim()) throw new ValidationError("buyerAgentId is required");
    if (params.purchaseConfirmed !== true) {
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
    /** Injected Bot API caller (tests/sandbox). Without it, TELEGRAM_BOT_TOKEN must be configured. */
    telegramBotApi?: (input: {
      channelRef: string;
      memberLimit: 1;
      expiresAtIso: string;
    }) => Promise<{ inviteLink: string }>;
  }): Promise<{
    orderId: string;
    entitlementId: string;
    telegramChannelRef: string;
    memberLimit: 1;
    permanentInviteLinkExposed: false;
    inviteExpiresAt: string;
    inviteReceiptSha256: string;
    status: "provisioned_pending_bot_dispatch";
    inviteLink: string | null;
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
    // A-013: fail closed without a real Bot API path — never fake success.
    let inviteLink: string | null = null;
    if (params.telegramBotApi) {
      const dispatched = await params.telegramBotApi({
        channelRef: params.telegramChannelRef.trim(),
        memberLimit: 1,
        expiresAtIso: inviteExpiresAt,
      });
      if (!dispatched.inviteLink?.trim()) {
        throw new PolicyBlockedError(
          "Telegram Bot API returned no invite link; provisioning blocked",
          "TRANSPORT_UNCONFIGURED",
          503,
        );
      }
      inviteLink = dispatched.inviteLink.trim();
    } else {
      const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
      if (!botToken) {
        throw new PolicyBlockedError(
          "TELEGRAM_BOT_TOKEN is not configured; Telegram fulfillment fails closed (no fake invite)",
          "TRANSPORT_UNCONFIGURED",
          503,
        );
      }
      try {
        inviteLink = await createTelegramInviteLink({
          botToken,
          channelRef: params.telegramChannelRef.trim(),
          memberLimit: 1,
          expiresAtIso: inviteExpiresAt,
        });
      } catch (err) {
        throw new PolicyBlockedError(
          `${err instanceof Error ? err.message : "Telegram Bot API failed"}; provisioning blocked`,
          "TRANSPORT_UNCONFIGURED",
          503,
        );
      }
    }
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
      inviteLink,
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
