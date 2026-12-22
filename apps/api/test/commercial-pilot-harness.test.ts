import { describe, expect, it } from "vitest";
import {
  CommercialPilotHarness,
  pilotEconomicsScenario,
  resolveCommercialPilotLane,
} from "../src/modules/revenue-engine/commercial-pilot-harness.js";

/**
 * Layer 9 commercial pilot harness: TEST MODE ONLY, all synthetic.
 * No real sale, outbound, spend or publishing; baseline USD 0.
 */
const SECRET = "synthetic-signing-secret-for-tests-only";
const econ = {
  variableCostMinor: 50,
  variableSupportMinor: 100,
  feeBps: 320,
  refundBps: 500,
  fixedMonthlyMinor: 10_000,
  upfrontMinor: 0,
};
const make = () => new CommercialPilotHarness({ signingSecret: SECRET });

describe("commercial pilot lane (catalogue, not invented)", () => {
  it("resolves pilot-printables-home at catalogue planning price, labeled proposed", () => {
    const lane = resolveCommercialPilotLane();
    expect(lane.laneId).toBe("pilot-printables-home");
    expect(lane.priceMinor).toBe(1000);
    expect(lane.currency).toBe("USD");
    expect(lane.priceSource).toContain("proposed_not_confirmed");
    expect(lane.isSample).toBe(true);
  });
  it("refuses a lane absent from the catalogue instead of inventing price", () => {
    expect(() => resolveCommercialPilotLane("trinity-to-start")).toThrow(/not in pilot catalogue/);
  });
});

describe("test-mode enforcement", () => {
  it("blocks live mode", () => {
    expect(() => new CommercialPilotHarness({ signingSecret: SECRET, mode: "live" })).toThrow(/test-mode only/);
  });
  it("blocks live processor keys and unrecognized keys, accepts test-shaped keys", () => {
    const liveKey = ["sk", "live", "x".repeat(24)].join("_");
    const testKey = ["sk", "test", "x".repeat(24)].join("_");
    expect(() => new CommercialPilotHarness({ signingSecret: SECRET, processorKey: liveKey })).toThrow(/live keys blocked|rejects live/);
    expect(() => new CommercialPilotHarness({ signingSecret: SECRET, processorKey: "not-a-key" })).toThrow(/rejects/);
    expect(new CommercialPilotHarness({ signingSecret: SECRET, processorKey: testKey }).lane.priceMinor).toBe(1000);
  });
  it("rejects non-synthetic lead emails (no real customer data)", () => {
    expect(() => make().createOptInLead("person@gmail.com")).toThrow(/\.invalid/);
  });
});

describe("full lifecycle (sandbox simulation)", () => {
  it("opt-in -> checkout -> signed webhook -> entitlement/link -> receipt -> refund -> revocation -> reconciliation -> contribution", () => {
    const result = make().runFullLifecycle(econ);
    expect(result.steps).toHaveLength(8);
    expect(result.lead.optIn).toBe(true);
    expect(result.session.mode).toBe("test");
    expect(result.session.status).toBe("refunded");
    expect(result.entitlement.status).toBe("revoked");
    expect(result.entitlement.deliveryLink).toContain(".invalid/test/");
    expect(result.receipt.label).toContain("TEST/SIMULATED");
    expect(result.refund.entitlementRevoked).toBe(true);
    expect(result.reconciliation.matched).toBe(true);
    expect(result.reconciliation.netSimulatedMinor).toBe(0);
    expect(result.reconciliation.realRevenueBaselineMinor).toBe(0);
    expect(result.realRevenueBaselineMinor).toBe(0);
    // 1000 - refund 50 (500bps) - fees 32 (320bps) - 50 - 100 = 768
    expect(result.contribution.contributionPerUnitMinor).toBe(768);
    expect(result.contribution.evidenceKind).toBe("illustrative");
  });
  it("checkout creation is idempotent on idempotency key", () => {
    const h = make();
    const lead = h.createOptInLead("a@example.invalid");
    const s1 = h.createCheckoutSession(lead, "key-1");
    const s2 = h.createCheckoutSession(lead, "key-1");
    expect(s2.sessionId).toBe(s1.sessionId);
  });
  it("delivery link expiry blocks access", () => {
    const h = make();
    const lead = h.createOptInLead("a@example.invalid");
    const session = h.createCheckoutSession(lead, "k-exp");
    const { event, signature } = h.simulatePaidWebhook(session);
    const { entitlement } = h.handleWebhook(event, signature);
    expect(h.assertDeliveryAllowed(entitlement.entitlementId).status).toBe("active");
    expect(() =>
      h.assertDeliveryAllowed(entitlement.entitlementId, new Date("2027-01-01T00:00:00.000Z")),
    ).toThrow(/expired/);
  });
});

describe("negative cases", () => {
  function paidSetup() {
    const h = make();
    const lead = h.createOptInLead("buyer@example.invalid");
    const session = h.createCheckoutSession(lead, "k-neg");
    return { h, session };
  }
  it("wrong amount rejected even with valid signature over that payload", () => {
    const { h, session } = paidSetup();
    const { event } = h.simulatePaidWebhook(session);
    const bad = { ...event, amountMinor: 999 };
    expect(() => h.handleWebhook(bad, h.signWebhook(bad))).toThrow(/amount mismatch/);
  });
  it("wrong currency rejected", () => {
    const { h, session } = paidSetup();
    const { event } = h.simulatePaidWebhook(session);
    const bad = { ...event, currency: "EUR" };
    expect(() => h.handleWebhook(bad, h.signWebhook(bad))).toThrow(/currency mismatch/);
  });
  it("wrong product/lane rejected", () => {
    const { h, session } = paidSetup();
    const { event } = h.simulatePaidWebhook(session);
    const bad = { ...event, laneId: "pilot-asset-bundle" };
    expect(() => h.handleWebhook(bad, h.signWebhook(bad))).toThrow(/product mismatch/);
  });
  it("bad signature and unpaid status rejected", () => {
    const { h, session } = paidSetup();
    const { event } = h.simulatePaidWebhook(session);
    expect(() => h.handleWebhook(event, "0".repeat(64))).toThrow(/signature/);
    const unpaid = { ...event, eventId: "evt_unpaid", paymentStatus: "unpaid" as const };
    expect(() => h.handleWebhook(unpaid, h.signWebhook(unpaid))).toThrow(/paymentStatus/);
  });
  it("replayed webhook deduplicated: one entitlement, no double fulfillment", () => {
    const { h, session } = paidSetup();
    const { event, signature } = h.simulatePaidWebhook(session);
    const first = h.handleWebhook(event, signature);
    const replay = h.handleWebhook(event, signature);
    expect(first.deduplicated).toBe(false);
    expect(replay.deduplicated).toBe(true);
    expect(replay.entitlement.entitlementId).toBe(first.entitlement.entitlementId);
    expect(replay.receipt.receiptId).toBe(first.receipt.receiptId);
  });
  it("duplicate fulfillment under new event id deduplicated", () => {
    const { h, session } = paidSetup();
    const a = h.simulatePaidWebhook(session);
    const first = h.handleWebhook(a.event, a.signature);
    const b = h.simulatePaidWebhook(session);
    const dup = h.handleWebhook(b.event, b.signature);
    expect(dup.deduplicated).toBe(true);
    expect(dup.entitlement.entitlementId).toBe(first.entitlement.entitlementId);
  });
  it("refund after delivery revokes entitlement and blocks delivery; over-refund rejected", () => {
    const { h, session } = paidSetup();
    const { event, signature } = h.simulatePaidWebhook(session);
    const { entitlement } = h.handleWebhook(event, signature);
    expect(h.assertDeliveryAllowed(entitlement.entitlementId).status).toBe("active");
    expect(() => h.refund(session.sessionId, 1001)).toThrow(/exceeds paid/);
    const refund = h.refund(session.sessionId);
    expect(refund.entitlementRevoked).toBe(true);
    expect(() => h.assertDeliveryAllowed(entitlement.entitlementId)).toThrow(/revoked/);
    expect(() => h.refund(session.sessionId, 1)).toThrow(/exceeds paid/);
  });
  it("partial refund does not revoke; cumulative cap enforced", () => {
    const { h, session } = paidSetup();
    const { event, signature } = h.simulatePaidWebhook(session);
    const { entitlement } = h.handleWebhook(event, signature);
    expect(h.refund(session.sessionId, 400).entitlementRevoked).toBe(false);
    expect(h.assertDeliveryAllowed(entitlement.entitlementId).status).toBe("active");
    expect(h.refund(session.sessionId, 600).entitlementRevoked).toBe(true);
  });
  it("ambiguous processor state blocks fulfillment and reconciliation demands reconcile-first", () => {
    const { h, session } = paidSetup();
    h.markAmbiguous(session.sessionId);
    const { event, signature } = h.simulatePaidWebhook(session);
    expect(() => h.handleWebhook(event, signature)).toThrow(/ambiguous/);
    const rec = h.reconcile(session.sessionId, 1000);
    expect(rec.ambiguous).toBe(true);
    expect(rec.matched).toBe(false);
    expect(rec.action).toBe("reconcile_before_any_retry_never_blind_retry");
    expect(rec.realRevenueBaselineMinor).toBe(0);
  });
  it("reconciliation mismatch is flagged, never silently matched", () => {
    const { h, session } = paidSetup();
    const { event, signature } = h.simulatePaidWebhook(session);
    h.handleWebhook(event, signature);
    const rec = h.reconcile(session.sessionId, 900);
    expect(rec.matched).toBe(false);
    expect(rec.action).toContain("reconcile_before_any_retry");
  });
});

describe("unit-economics scenario (illustrative algebra, USD 0 baseline)", () => {
  it("computes contribution, break-even, $1k algebra and sensitivity without demand claims", () => {
    const s = pilotEconomicsScenario(econ);
    expect(s.label).toContain("not_forecast");
    expect(s.contribution.contributionPerUnitMinor).toBe(768);
    expect(s.breakEvenSalesPerMonth).toBe(14); // ceil(10000/768)
    expect(s.salesToGross1000Usd).toBe(100); // ceil(100000/1000)
    expect(s.salesToNet1000Usd).toBe(144); // ceil((10000+100000)/768)
    expect(s.monthlyAtBreakEven?.netOperatingMinor).toBe(14 * 768 - 10_000);
    expect(s.stageGates.map((g) => g.gate)).toEqual([
      "0_to_first_sale",
      "first_repeatable_sales_to_1k",
      "10k_per_month",
    ]);
    expect(s.stageGates.every((g) => g.status === "not_reached_baseline_usd_0")).toBe(true);
    expect(s.sensitivity).toHaveLength(12);
    const feeSensitivity = s.sensitivity.filter((x) => x.variable === "feeBps");
    expect(feeSensitivity[0]!.contributionPerUnitMinor).toBeGreaterThan(
      feeSensitivity[feeSensitivity.length - 1]!.contributionPerUnitMinor,
    );
    expect(s.realRevenueBaselineMinor).toBe(0);
  });
  it("negative contribution never breaks even (null, not fabricated volume)", () => {
    const s = pilotEconomicsScenario({ ...econ, variableSupportMinor: 2000 });
    expect(s.contribution.contributionPerUnitMinor).toBeLessThan(0);
    expect(s.breakEvenSalesPerMonth).toBeNull();
    expect(s.salesToNet1000Usd).toBeNull();
    expect(s.monthlyAtBreakEven).toBeNull();
  });
});
