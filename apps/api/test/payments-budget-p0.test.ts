import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { CommerceAndFinancialLedger } from "../src/modules/commerce/commerce-ledger.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import {
  FinancialGovernor,
  isAmbiguousProviderOutcome,
} from "../src/modules/financial/financial-governor.js";
import { StripeHttpAdapter } from "../src/modules/integrations/external-adapters.js";
import {
  StripeAmbiguousOutcomeError,
  StripeCheckoutAdapter,
} from "../src/modules/integrations/stripe-checkout.js";
import { WebhookGateway } from "../src/modules/webhooks/webhook-gateway.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

/**
 * Blueprint P0-05 (payments) + P0-06 (budget) negative-path closure.
 * Synthetic fixtures only; no provider is contacted.
 */
describe("P0-05/P0-06 payments + budget negative paths", () => {
  const clients: SqliteDatabaseClient[] = [];
  afterEach(async () => {
    while (clients.length > 0) await clients.pop()?.close();
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const { workspace } = await workspaces.createWorkspace({
      slug: "p0-ws", name: "P0 WS", ownerUserId: "owner-1",
    });
    const commerce = new CommerceAndFinancialLedger(db, new EventOutboxService(db));
    const product = await commerce.registerProduct({
      workspaceId: workspace.id, code: "P0_PROD", name: "P0 Product",
      priceCents: 1300, stripePriceId: "price_p0", checkoutEnabled: true,
    });
    const order = await commerce.createOrder({
      workspaceId: workspace.id, productId: product.id, customerRef: "cust-p0",
    });
    return { db, workspace, commerce, product, order };
  }

  const WH_SECRET = "whsec_p0_test_secret";
  function signedStripe(commerce: CommerceAndFinancialLedger, body: unknown, tsOffsetSec = 0) {
    const rawBody = JSON.stringify(body);
    const now = new Date();
    const ts = Math.floor(now.getTime() / 1000) + tsOffsetSec;
    const sig = createHmac("sha256", WH_SECRET).update(`${ts}.${rawBody}`).digest("hex");
    return commerce.ingestSignedStripePaymentWebhook({
      rawBody,
      stripeSignatureHeader: `t=${ts},v1=${sig}`,
      stripeAdapter: new StripeHttpAdapter({ webhookSecret: WH_SECRET }),
      now,
    });
  }
  const checkoutEvent = (ws: string, orderId: string, over: Record<string, unknown> = {}) => ({
    type: "checkout.session.completed",
    data: { object: {
      id: "cs_p0_1", status: "complete", payment_status: "paid",
      amount_total: 1300, currency: "usd", payment_fee_cents: 68,
      metadata: { workspaceId: ws, orderId }, ...over,
    } },
  });

  it("P0-05: invalid signature and stale timestamp are rejected, no entitlement", async () => {
    const { db, workspace, commerce, order } = await setup();
    const rawBody = JSON.stringify(checkoutEvent(workspace.id, order.id));
    const now = new Date();
    const ts = Math.floor(now.getTime() / 1000);
    await expect(commerce.ingestSignedStripePaymentWebhook({
      rawBody, stripeSignatureHeader: `t=${ts},v1=${"0".repeat(64)}`,
      stripeAdapter: new StripeHttpAdapter({ webhookSecret: WH_SECRET }), now,
    })).rejects.toThrow(/signature/i);
    await expect(signedStripe(commerce, checkoutEvent(workspace.id, order.id), -3600))
      .rejects.toThrow(/replay|tolerance/i);
    const ents = await db.query<{ n: number }>("SELECT COUNT(*) AS n FROM entitlements");
    expect(Number(ents.rows[0]?.n)).toBe(0);
  });

  it("P0-05: wrong amount (partial/over), currency, and uncaptured status never grant", async () => {
    const { db, workspace, commerce, order } = await setup();
    await expect(signedStripe(commerce, checkoutEvent(workspace.id, order.id, { amount_total: 1299 })))
      .rejects.toThrow(/exactly match/);
    await expect(signedStripe(commerce, checkoutEvent(workspace.id, order.id, { amount_total: 1301 })))
      .rejects.toThrow(/exactly match/);
    await expect(signedStripe(commerce, checkoutEvent(workspace.id, order.id, { currency: "eur" })))
      .rejects.toThrow(/currency/);
    await expect(signedStripe(commerce, checkoutEvent(workspace.id, order.id, { currency: undefined })))
      .rejects.toThrow(/currency/);
    await expect(signedStripe(commerce, checkoutEvent(workspace.id, order.id, { payment_status: "unpaid" })))
      .rejects.toThrow(/not "paid"/);
    await expect(signedStripe(commerce, checkoutEvent(workspace.id, order.id, { payment_status: undefined })))
      .rejects.toThrow(/not "paid"/);
    await expect(signedStripe(commerce, checkoutEvent(workspace.id, order.id, { status: "open" })))
      .rejects.toThrow(/not "complete"/);
    const ents = await db.query<{ n: number }>("SELECT COUNT(*) AS n FROM entitlements");
    expect(Number(ents.rows[0]?.n)).toBe(0);
    // Exact captured evidence grants exactly once.
    const ok = await signedStripe(commerce, checkoutEvent(workspace.id, order.id));
    expect(ok).toMatchObject({ eventType: "checkout.session.completed", deduplicated: false });
  });

  it("P0-05: concurrent duplicate grants deduplicate to one entitlement/revenue", async () => {
    const { db, workspace, commerce, order } = await setup();
    const results = await Promise.allSettled(
      [1, 2, 3].map(() => signedStripe(commerce, checkoutEvent(workspace.id, order.id))),
    );
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const ents = await db.query<{ n: number }>("SELECT COUNT(*) AS n FROM entitlements");
    expect(Number(ents.rows[0]?.n)).toBe(1);
    const pnl = await commerce.computeVerifiedProfitLoss(workspace.id);
    expect(pnl.grossSalesCents).toBe(1300);
    expect(pnl.collectedRevenueCents).toBe(1300);
  });

  it("P0-05: same external payment cannot fund a second order", async () => {
    const { workspace, commerce, product, order } = await setup();
    await commerce.verifyPaymentAndGrantEntitlement({
      workspaceId: workspace.id, orderId: order.id, externalPaymentId: "pi_shared",
      paymentFeeCents: 0, paymentSignatureVerified: true,
      paidAmountCents: 1300, currency: "usd", paymentStatus: "paid",
    });
    const order2 = await commerce.createOrder({
      workspaceId: workspace.id, productId: product.id, customerRef: "cust-2",
    });
    await expect(commerce.verifyPaymentAndGrantEntitlement({
      workspaceId: workspace.id, orderId: order2.id, externalPaymentId: "pi_shared",
      paymentFeeCents: 0, paymentSignatureVerified: true,
      paidAmountCents: 1300, currency: "usd", paymentStatus: "paid",
    })).rejects.toThrow(/different order/);
  });

  it("P0-05: partial refunds keep entitlement, cumulative full refund revokes, over-refund blocked", async () => {
    const { db, workspace, commerce, order } = await setup();
    await signedStripe(commerce, checkoutEvent(workspace.id, order.id));
    const refundEvent = (cumulative: number) => ({
      type: "charge.refunded",
      data: { object: {
        id: "ch_p0_1", amount_refunded: cumulative, currency: "usd",
        metadata: { workspaceId: workspace.id, orderId: order.id },
      } },
    });
    // Stripe amount_refunded is cumulative: 500 then 1300 = 500 + 800.
    await signedStripe(commerce, refundEvent(500));
    let ent = await db.query<{ status: string }>(
      "SELECT status FROM entitlements WHERE order_id = $1", [order.id]);
    expect(ent.rows[0]?.status).toBe("active");
    // Replay of the same cumulative total records nothing new.
    const replay = await signedStripe(commerce, refundEvent(500));
    expect(replay).toMatchObject({ deduplicated: true });
    await signedStripe(commerce, refundEvent(1300));
    ent = await db.query<{ status: string }>(
      "SELECT status FROM entitlements WHERE order_id = $1", [order.id]);
    expect(ent.rows[0]?.status).toBe("revoked");
    const pnl = await commerce.computeVerifiedProfitLoss(workspace.id);
    expect(pnl.refundsCents).toBe(1300);
    // Any further refund exceeds the captured amount.
    await expect(commerce.processRefund({
      workspaceId: workspace.id, orderId: order.id,
      refundRef: "re_extra", refundAmountCents: 1,
    })).rejects.toThrow(/exceed|status/);
    // Replay of the original payment event must not resurrect entitlement.
    const paymentReplay = await signedStripe(commerce, checkoutEvent(workspace.id, order.id));
    expect(paymentReplay).toMatchObject({ deduplicated: true });
    ent = await db.query<{ status: string }>(
      "SELECT status FROM entitlements WHERE order_id = $1", [order.id]);
    expect(ent.rows[0]?.status).toBe("revoked");
  });

  it("P0-05: refund/dispute on an unpaid order and zero-amount events are rejected", async () => {
    const { workspace, commerce, order } = await setup();
    await expect(commerce.processRefund({
      workspaceId: workspace.id, orderId: order.id, refundRef: "re_0", refundAmountCents: 0,
    })).rejects.toThrow(/positive/);
    await expect(commerce.processRefund({
      workspaceId: workspace.id, orderId: order.id, refundRef: "re_1", refundAmountCents: 100,
    })).rejects.toThrow(/no captured payment/);
    await expect(commerce.processDisputeOrChargeback({
      workspaceId: workspace.id, orderId: order.id, disputeRef: "dp_1", disputeAmountCents: 100,
    })).rejects.toThrow(/no captured payment/);
  });

  it("P0-05: dispute revokes entitlement and replay deduplicates", async () => {
    const { db, workspace, commerce, order } = await setup();
    await signedStripe(commerce, checkoutEvent(workspace.id, order.id));
    const dispute = {
      type: "charge.dispute.created",
      data: { object: {
        id: "dp_p0_1", amount: 1300, currency: "usd",
        metadata: { workspaceId: workspace.id, orderId: order.id },
      } },
    };
    await signedStripe(commerce, dispute);
    const replay = await signedStripe(commerce, dispute);
    expect(replay).toMatchObject({ deduplicated: true });
    const ent = await db.query<{ status: string }>(
      "SELECT status FROM entitlements WHERE order_id = $1", [order.id]);
    expect(ent.rows[0]?.status).toBe("revoked");
    const pnl = await commerce.computeVerifiedProfitLoss(workspace.id);
    expect(pnl.chargebacksCents).toBe(1300);
  });

  it("P0-05: ambiguous outcome requires readback; only captured exact readback grants", async () => {
    const { workspace, commerce, order } = await setup();
    const base = {
      workspaceId: workspace.id, orderId: order.id, externalPaymentId: "cs_amb_1",
    };
    expect(await commerce.reconcileAmbiguousPayment({ ...base, readback: null }))
      .toMatchObject({ state: "unknown_requires_readback", entitlementGranted: false });
    expect(await commerce.reconcileAmbiguousPayment({
      ...base, readback: { paymentStatus: "unpaid", sessionStatus: "open", amountTotalCents: 1300, currency: "usd" },
    })).toMatchObject({ state: "not_captured", entitlementGranted: false });
    expect(await commerce.reconcileAmbiguousPayment({
      ...base, readback: { paymentStatus: "paid", sessionStatus: "complete", amountTotalCents: 999, currency: "usd" },
    })).toMatchObject({ state: "mismatch", entitlementGranted: false });
    expect(await commerce.reconcileAmbiguousPayment({
      ...base, readback: { paymentStatus: "paid", sessionStatus: "complete", amountTotalCents: 1300, currency: "eur" },
    })).toMatchObject({ state: "mismatch", entitlementGranted: false });
    const granted = await commerce.reconcileAmbiguousPayment({
      ...base, readback: { paymentStatus: "paid", sessionStatus: "complete", amountTotalCents: 1300, currency: "usd" },
    });
    expect(granted).toMatchObject({ state: "captured_granted", entitlementGranted: true });
    const again = await commerce.reconcileAmbiguousPayment({
      ...base, readback: { paymentStatus: "paid", sessionStatus: "complete", amountTotalCents: 1300, currency: "usd" },
    });
    expect(again).toMatchObject({ state: "captured_deduplicated" });
  });

  it("P0-05: Stripe create network failure is ambiguous (never blind-retry); 4xx is definite", async () => {
    const failing = new StripeCheckoutAdapter({
      secretKey: "sk_test_p0", successUrl: "https://example.com/ok",
      cancelUrl: "https://example.com/no", maxAttempts: 1, backoffBaseMs: 1,
      fetchImpl: (async () => { throw new Error("socket hang up"); }) as typeof fetch,
      sleepImpl: async () => undefined,
    });
    await expect(failing.createCheckoutSession({
      clientReferenceId: "ord_amb",
      lineItems: [{ productName: "P", unitAmountCents: 1300, currency: "usd" }],
    })).rejects.toBeInstanceOf(StripeAmbiguousOutcomeError);

    const rejected = new StripeCheckoutAdapter({
      secretKey: "sk_test_p0", successUrl: "https://example.com/ok",
      cancelUrl: "https://example.com/no", maxAttempts: 1, backoffBaseMs: 1,
      fetchImpl: (async () => new Response("{}", { status: 400 })) as typeof fetch,
      sleepImpl: async () => undefined,
    });
    const err = await rejected.createCheckoutSession({
      clientReferenceId: "ord_def",
      lineItems: [{ productName: "P", unitAmountCents: 1300, currency: "usd" }],
    }).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(StripeAmbiguousOutcomeError);
  });

  it("P0-05: Stripe readback reconciliation classifies captured/pending/mismatch", async () => {
    const mk = (payload: Record<string, unknown>) => new StripeCheckoutAdapter({
      secretKey: "sk_test_p0",
      fetchImpl: (async () => new Response(JSON.stringify(payload), {
        status: 200, headers: { "content-type": "application/json" },
      })) as typeof fetch,
      sleepImpl: async () => undefined,
    });
    const expected = { clientReferenceId: "ord_1", amountTotalCents: 1300, currency: "usd" };
    const captured = await mk({
      id: "cs_1", status: "complete", payment_status: "paid",
      client_reference_id: "ord_1", amount_total: 1300, currency: "usd",
    }).reconcileCheckoutSession("cs_1", expected);
    expect(captured).toMatchObject({ state: "captured", entitlementEligible: true });
    const pending = await mk({
      id: "cs_1", status: "open", payment_status: "unpaid",
      client_reference_id: "ord_1", amount_total: 1300, currency: "usd",
    }).reconcileCheckoutSession("cs_1", expected);
    expect(pending).toMatchObject({ state: "pending", entitlementEligible: false });
    const mismatch = await mk({
      id: "cs_1", status: "complete", payment_status: "paid",
      client_reference_id: "ord_1", amount_total: 1300, currency: "eur",
    }).reconcileCheckoutSession("cs_1", expected);
    expect(mismatch).toMatchObject({ state: "mismatch", entitlementEligible: false });
  });

  it("P0-05: webhook gateway rejects same event id with different payload/workspace", async () => {
    const { db, workspace } = await setup();
    const gateway = new WebhookGateway(db, new EventOutboxService(db), {
      providerSecrets: { stripe: "gateway-secret-at-least-16-chars" },
    });
    const now = new Date();
    const ts = Math.floor(now.getTime() / 1000);
    const ingest = (payload: string, ws: string) => gateway.ingest({
      provider: "stripe", externalEventId: "evt_p0_1", workspaceId: ws,
      rawPayload: payload, timestampSeconds: ts, now,
      signatureHex: WebhookGateway.signPayload(ts, payload, "gateway-secret-at-least-16-chars"),
    });
    expect((await ingest('{"a":1}', workspace.id)).status).toBe("accepted");
    expect((await ingest('{"a":1}', workspace.id)).status).toBe("duplicate");
    await expect(ingest('{"a":2}', workspace.id)).rejects.toThrow(/different payload/);
    await expect(ingest('{"a":1}', "other-workspace")).rejects.toThrow(/different payload/);
    // Concurrent identical deliveries: one accepted, rest duplicate, one row.
    const many = await Promise.allSettled(
      [1, 2, 3].map(() => gateway.ingest({
        provider: "stripe", externalEventId: "evt_p0_conc", workspaceId: workspace.id,
        rawPayload: '{"b":1}', timestampSeconds: ts, now,
        signatureHex: WebhookGateway.signPayload(ts, '{"b":1}', "gateway-secret-at-least-16-chars"),
      })),
    );
    expect(many.every((r) => r.status === "fulfilled")).toBe(true);
    const rows = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM webhook_receipts WHERE external_event_id = 'evt_p0_conc'");
    expect(Number(rows.rows[0]?.n)).toBe(1);
  });

  async function budgetSetup() {
    const { db, workspace } = await setup();
    const governor = new FinancialGovernor(db, true);
    await governor.setPolicy({
      workspaceId: workspace.id, prepaidOnly: true,
      dailyCapCents: 500, weeklyCapCents: 3500, monthlyCapCents: 15000,
    });
    return { db, workspace, governor };
  }
  const reserveInput = (ws: string, over: Record<string, unknown> = {}) => ({
    workspaceId: ws, idempotencyKey: "k-1", provider: "neokens",
    estimatedCostCents: 100, prepaidWalletVerified: true, ...over,
  });

  it("P0-06: reserve-before-call — unknown/over-cap cost blocks and call never runs", async () => {
    const { workspace, governor } = await budgetSetup();
    let calls = 0;
    const call = async () => { calls += 1; return "done"; };
    await expect(governor.executeWithBudgetReservation(
      reserveInput(workspace.id, { estimatedCostCents: null }), call, 10,
    )).rejects.toThrow(/cost estimate/);
    await expect(governor.executeWithBudgetReservation(
      reserveInput(workspace.id, { idempotencyKey: "k-big", estimatedCostCents: 501 }), call, 10,
    )).rejects.toThrow(/global prepaid ceiling/);
    expect(calls).toBe(0);
  });

  it("P0-06: partial actual cost commits and releases the unused remainder", async () => {
    const { workspace, governor } = await budgetSetup();
    const { reservation } = await governor.executeWithBudgetReservation(
      reserveInput(workspace.id, { estimatedCostCents: 500 }),
      async () => "ok", 120,
    );
    expect(reservation).toMatchObject({ status: "committed", settledCents: 120 });
    // 380 unused cents are free again under the USD 5/day global cap.
    const next = await governor.reserveBudget(
      reserveInput(workspace.id, { idempotencyKey: "k-2", estimatedCostCents: 380 }));
    expect(next.status).toBe("held");
    await expect(governor.reserveBudget(
      reserveInput(workspace.id, { idempotencyKey: "k-3", estimatedCostCents: 1 }),
    )).rejects.toThrow(/ceiling|cap/);
  });

  it("P0-06: definite failure releases hold; ambiguous failure keeps it; replay never re-runs call", async () => {
    const { db, workspace, governor } = await budgetSetup();
    let calls = 0;
    await expect(governor.executeWithBudgetReservation(
      reserveInput(workspace.id, { idempotencyKey: "k-def" }),
      async () => { calls += 1; throw new Error("validation rejected by provider"); }, 10,
    )).rejects.toThrow(/validation/);
    let rows = await db.query<{ status: string }>(
      "SELECT status FROM budget_reservations WHERE idempotency_key = 'k-def'");
    expect(rows.rows[0]?.status).toBe("released");

    await expect(governor.executeWithBudgetReservation(
      reserveInput(workspace.id, { idempotencyKey: "k-amb" }),
      async () => { calls += 1; throw new Error("network failure after 3 attempt(s)"); }, 10,
    )).rejects.toThrow(/network/);
    rows = await db.query<{ status: string }>(
      "SELECT status FROM budget_reservations WHERE idempotency_key = 'k-amb'");
    expect(rows.rows[0]?.status).toBe("held");

    // Idempotent replay of either key must not re-run the provider call.
    const before = calls;
    await expect(governor.executeWithBudgetReservation(
      reserveInput(workspace.id, { idempotencyKey: "k-amb" }),
      async () => { calls += 1; return "again"; }, 10,
    )).rejects.toThrow(/not re-run/);
    expect(calls).toBe(before);
    expect(isAmbiguousProviderOutcome(new Error("network failure"))).toBe(true);
    expect(isAmbiguousProviderOutcome(new Error("validation"))).toBe(false);
  });

  it("P0-06: commit cannot exceed reservation; commit/release replays are idempotent", async () => {
    const { workspace, governor } = await budgetSetup();
    const held = await governor.reserveBudget(reserveInput(workspace.id));
    await expect(governor.commitReservation(workspace.id, held.id, 101))
      .rejects.toThrow(/exceeds reserved/);
    const committed = await governor.commitReservation(workspace.id, held.id, 80);
    const replay = await governor.commitReservation(workspace.id, held.id, 80);
    expect(replay.id).toBe(committed.id);
    expect(replay.settledCents).toBe(80);
    await expect(governor.commitReservation(workspace.id, held.id, 81))
      .rejects.toThrow(/already committed/);
    await expect(governor.releaseReservation(workspace.id, held.id))
      .rejects.toThrow(/Cannot release/);

    const held2 = await governor.reserveBudget(
      reserveInput(workspace.id, { idempotencyKey: "k-rel" }));
    await governor.releaseReservation(workspace.id, held2.id);
    const releaseReplay = await governor.releaseReservation(workspace.id, held2.id);
    expect(releaseReplay.status).toBe("released");
  });

  it("P0-06: prepaid wallet draws down in aggregate; no auto-top-up when insufficient", async () => {
    const { workspace, governor } = await budgetSetup();
    await governor.registerVerifiedPrepaidWalletPersisted("neokens", 150, 3600);
    const first = await governor.reserveBudget(
      reserveInput(workspace.id, { idempotencyKey: "w-1", estimatedCostCents: 100, prepaidWalletVerified: false }));
    expect(first.status).toBe("held");
    // Second 100¢ hold would collectively exceed the 150¢ prepaid wallet,
    // even though each hold alone fits the balance snapshot and the caps.
    await expect(governor.reserveBudget(
      reserveInput(workspace.id, { idempotencyKey: "w-2", estimatedCostCents: 100, prepaidWalletVerified: false }),
    )).rejects.toThrow(/prepaid/);
    // Balance is untouched (no top-up, no silent refill) after the block.
    expect(governor.getVerifiedPrepaidWalletBalance("neokens")).toBe(150);
    // Releasing the first hold frees wallet headroom again.
    await governor.releaseReservation(workspace.id, first.id);
    const retry = await governor.reserveBudget(
      reserveInput(workspace.id, { idempotencyKey: "w-2", estimatedCostCents: 100, prepaidWalletVerified: false }));
    expect(retry.status).toBe("held");
  });

  it("P0-06: USD 5/day cap is a global aggregate across workspaces under concurrency", async () => {
    const { db, workspace, governor } = await budgetSetup();
    const workspaces = new WorkspaceService(db);
    const { workspace: wsB } = await workspaces.createWorkspace({
      slug: "p0-ws-b", name: "P0 WS B", ownerUserId: "owner-1",
    });
    await governor.setPolicy({
      workspaceId: wsB.id, prepaidOnly: true,
      dailyCapCents: 500, weeklyCapCents: 3500, monthlyCapCents: 15000,
    });
    const outcomes = await Promise.allSettled([
      ...[1, 2, 3].map((i) => governor.reserveBudget(
        reserveInput(workspace.id, { idempotencyKey: `g-a-${i}`, estimatedCostCents: 200 }))),
      ...[1, 2, 3].map((i) => governor.reserveBudget(
        reserveInput(wsB.id, { idempotencyKey: `g-b-${i}`, estimatedCostCents: 200 }))),
    ]);
    const held = outcomes.filter((o) => o.status === "fulfilled");
    expect(held).toHaveLength(2); // 2 x 200 <= 500 global; a third breaches it
  });
});
