import { describe, expect, it } from "vitest";
import {
  AssetRegistry, CommissionLedger, OrderRouter, budgetGuard, evaluateAsset,
  evaluateAttribution, evaluateChannel, evaluateProfitability, evaluateSellable,
  commerceExecutiveReport, optOutGuard, permissionAllowed, subscriptionTransition,
  upsellAllowed, type CommercialAsset, type Offer,
} from "../src/modules/commerce/muse-commerce.js";

const asset = (over: Partial<CommercialAsset> = {}): CommercialAsset => ({
  id: "a1", businessId: "trinity", kind: "digital_product", owner: "trinity",
  rightsClear: true, sensitivity: "commercial", problem: "no first sale",
  audience: "beginners", qualityScore: 92, demandEvidence: 60,
  recurringPotential: 70, licensable: true, affiliateDistributable: true,
  repurposable: true, fulfillmentCostMinor: 0, supportCostMinor: 50, ...over,
});

const offer = (over: Partial<Offer> = {}): Offer => ({
  id: "to-start", businessId: "trinity", name: "TRINITY TO START", priceMinor: 1300,
  currency: "USD", priceVerified: true, deliveryReady: true, legalReady: true,
  supportReady: true, qualityScore: 92, noExtraUpsell: true,
  registeredUpsellIds: ["power-pack", "action-lab"], ...over,
});

describe("MUSE COMMERCE asset registry", () => {
  it("prioritizes validated assets, excludes private/customer/LEX", () => {
    expect(evaluateAsset(asset()).verdict).toBe("prioritize");
    expect(evaluateAsset(asset({ sensitivity: "lex" })).verdict).toBe("excluded");
    expect(evaluateAsset(asset({ sensitivity: "customer" })).monetizable).toBe(false);
    expect(evaluateAsset(asset({ demandEvidence: 0 })).verdict).toBe("validate_demand");
  });
  it("registry dedupes and lists underutilized", () => {
    const r = new AssetRegistry();
    r.register(asset());
    expect(() => r.register(asset())).toThrow(/duplicate/);
    expect(r.underutilized()).toHaveLength(1);
  });
});

describe("sellable gate", () => {
  it("requires delivery/legal/support/price/quality>=92", () => {
    expect(evaluateSellable(offer()).sellable).toBe(true);
    expect(evaluateSellable(offer({ deliveryReady: false })).sellable).toBe(false);
    expect(evaluateSellable(offer({ qualityScore: 90 })).reasons.join()).toMatch(/below 92/);
  });
  it("no-extra-upsell policy enforced", () => {
    expect(upsellAllowed(offer(), "power-pack")).toBe(true);
    expect(upsellAllowed(offer(), "random-upsell")).toBe(false);
  });
});

describe("affiliate commission ledger", () => {
  const entry = {
    id: "c1", programId: "inbound-to-start", affiliateId: "aff1",
    transactionId: "tx1", customerId: "cust1", amountMinor: 650,
    currency: "USD", state: "ESTIMATED" as const, attributionEvidence: "ref aff1 server event",
  };
  it("state machine ESTIMATED->PAID, estimated is not earnings", () => {
    const l = new CommissionLedger();
    l.record(entry);
    expect(l.verifiedEarningsMinor()).toBe(0);
    l.transition("c1", "PENDING"); l.transition("c1", "VALIDATED");
    l.transition("c1", "PAYABLE"); l.transition("c1", "PAID");
    expect(l.verifiedEarningsMinor()).toBe(650);
    expect(() => l.transition("c1", "PENDING")).toThrow(/invalid/);
  });
  it("duplicate, self-referral, missing evidence prevented; refund reverses", () => {
    const l = new CommissionLedger();
    l.record(entry);
    expect(() => l.record({ ...entry, id: "c2" })).toThrow(/duplicate commission/);
    expect(() => l.record({ ...entry, id: "c3", transactionId: "tx2", affiliateId: "cust1" })).toThrow(/self-referral/);
    expect(() => l.record({ ...entry, id: "c4", transactionId: "tx3", attributionEvidence: " " })).toThrow(/evidence/);
    expect(l.reverseForTransaction("inbound-to-start", "tx1")?.state).toBe("REVERSED");
    expect(l.verifiedEarningsMinor()).toBe(0);
  });
  it("attribution requires server-verified event inside window", () => {
    const base = { referralId: "aff1", couponCode: null, serverVerifiedEvent: true, clickedAtMs: 0, purchasedAtMs: 86_400_000, windowDays: 30 };
    expect(evaluateAttribution(base).attributed).toBe(true);
    expect(evaluateAttribution({ ...base, serverVerifiedEvent: false }).attributed).toBe(false);
    expect(evaluateAttribution({ ...base, purchasedAtMs: 31 * 86_400_000 }).attributed).toBe(false);
  });
});

describe("order routing sandbox certification", () => {
  const order = {
    orderId: "o1", businessId: "trinity", productId: "to-start", customerId: "cust1",
    amountMinor: 1300, currency: "USD", expectedAmountMinor: 1300, expectedCurrency: "USD",
    paymentVerified: true, testMode: true, attributionEvidence: "MAP utm",
    fulfillmentKind: "digital" as const,
  };
  it("routes verified test order to delivery, never as verified revenue; idempotent", () => {
    const r = new OrderRouter();
    const routed = r.route(order);
    expect(routed.status).toBe("routed");
    expect(routed.fulfillmentWorkflow).toBe("digital_delivery");
    expect(routed.revenueKind).toBe("pending");
    expect(r.route(order).status).toBe("duplicate");
  });
  it("rejects unverified/mismatched payment; cross-business isolation", () => {
    const r = new OrderRouter();
    expect(r.route({ ...order, paymentVerified: false }).status).toBe("rejected");
    expect(r.route({ ...order, orderId: "o2", amountMinor: 999 }).status).toBe("rejected");
    expect(r.route({ ...order, businessId: "petwise" }).status).toBe("routed");
  });
  it("subscription lifecycle incl. fail/cancel/refund/dispute", () => {
    expect(subscriptionTransition("active", "renewal_paid")).toBe("active");
    expect(subscriptionTransition("active", "payment_failed")).toBe("past_due");
    expect(subscriptionTransition("past_due", "payment_recovered")).toBe("active");
    expect(subscriptionTransition("active", "cancel")).toBe("cancelled");
    expect(subscriptionTransition("active", "refund")).toBe("refunded");
    expect(subscriptionTransition("active", "dispute")).toBe("disputed");
    expect(() => subscriptionTransition("cancelled", "renewal_paid")).toThrow(/invalid/);
  });
});

describe("profitability, channels, permissions, report, guards", () => {
  it("margin kill/scale only on verified evidence", () => {
    const base = { priceMinor: 1300, feeBps: 500, productionMinor: 0, deliveryMinor: 0,
      supportMinor: 100, acquisitionMinor: 0, commissionBps: 0, refundBps: 200,
      infraMinor: 50, unitsSold: 20, evidenceKind: "verified" as const };
    expect(evaluateProfitability(base).verdict).toBe("scale");
    expect(evaluateProfitability({ ...base, acquisitionMinor: 2000 }).verdict).toBe("kill");
    expect(evaluateProfitability({ ...base, evidenceKind: "projected" }).verdict).toBe("insufficient_evidence");
  });
  it("channel evaluation is evaluation-only", () => {
    const c = evaluateChannel({ channel: "marketplace", eligible: true, rightsClear: true,
      feeBps: 1000, demandEvidence: 80, marginBps: 5000, restrictions: [] });
    expect(c.viable).toBe(true);
    expect(c.note).toMatch(/owner approval/);
  });
  it("owner gates and verified-vs-estimated report separation", () => {
    expect(permissionAllowed("payout", false)).toBe(false);
    expect(permissionAllowed("payout", true)).toBe(true);
    expect(permissionAllowed("product_create", false)).toBe(true);
    const r = commerceExecutiveReport({ verifiedRevenueMinor: 0, verifiedNetMinor: 0,
      estimatedCommissionMinor: 650, pendingCommissionMinor: 0, projectedRevenueMinor: 99900,
      ordersFulfilled: 0, activeOpportunities: 3, ownerDecisions: ["Stripe live tap"] });
    expect(r.verified.revenueMinor).toBe(0);
    expect(r.notVerified.warning).toMatch(/not earnings/);
  });
  it("budget $5/day and opt-out guards", () => {
    expect(budgetGuard(499).allowed).toBe(true);
    expect(budgetGuard(500).allowed).toBe(false);
    expect(optOutGuard(new Set(["x"]), "x")).toBe(false);
    expect(optOutGuard(new Set(["x"]), "y")).toBe(true);
  });
});
