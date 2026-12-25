import { describe, expect, it } from "vitest";
import {
  evaluateBrandReadiness,
  reconcileProviderGateway,
  type BrandReadinessInput,
  type ProviderRecord,
} from "../src/modules/commerce-readiness/genuine-customer-reconciliation.js";

const payment = (over: Partial<ProviderRecord> = {}): ProviderRecord => ({
  externalId: "ch_1",
  idempotencyKey: "order-1",
  businessId: "trinity-to-start",
  kind: "payment",
  amountCents: 1300,
  currency: "USD",
  status: "settled",
  synthetic: false,
  ...over,
});

const readyInput = (over: Partial<BrandReadinessInput> = {}): BrandReadinessInput => ({
  businessId: "trinity-to-start",
  productCertified: true,
  exactBatchApproved: true,
  testJourneyPassed: true,
  reconciliation: reconcileProviderGateway([payment()], [payment()]),
  genuineCustomer: {
    consentRecorded: true,
    suppressionChecked: true,
    settledRealCents: 1300,
    deliveryReadbackMatched: true,
    exactlyOnceGrantProven: true,
    supportResolved: true,
    refundDrillPassed: true,
  },
  ...over,
});

describe("provider / tool-gateway reconciliation", () => {
  it("exact match reconciles and counts settled real cents once", () => {
    const r = reconcileProviderGateway([payment()], [payment()]);
    expect(r.reconciled).toBe(true);
    expect(r.matched).toBe(1);
    expect(r.settledRealCents).toBe(1300);
  });

  it("synthetic/test settlement reconciles plumbing but never counts as revenue", () => {
    const r = reconcileProviderGateway(
      [payment({ synthetic: true })],
      [payment({ synthetic: true })],
    );
    expect(r.reconciled).toBe(true);
    expect(r.settledRealCents).toBe(0);
  });

  it("amount, status and missing counterparts are discrepancies, not merges", () => {
    const r = reconcileProviderGateway(
      [payment(), payment({ externalId: "ch_2" })],
      [payment({ amountCents: 999, status: "pending" })],
    );
    expect(r.reconciled).toBe(false);
    expect(r.discrepancies.map((d) => d.kind).sort()).toEqual([
      "amount_mismatch",
      "missing_in_gateway",
      "status_mismatch",
    ]);
    expect(r.settledRealCents).toBe(0);
  });

  it("duplicates and excluded brands fail closed", () => {
    const dup = reconcileProviderGateway([payment()], [payment(), payment()]);
    expect(dup.reconciled).toBe(false);
    expect(dup.discrepancies[0]?.kind).toBe("duplicate_in_gateway");
    const excluded = reconcileProviderGateway(
      [payment({ businessId: "lex" })],
      [payment({ businessId: "lex" })],
    );
    expect(excluded.reconciled).toBe(false);
    expect(excluded.settledRealCents).toBe(0);
  });

  it("empty records prove nothing", () => {
    const r = reconcileProviderGateway([], []);
    expect(r.reconciled).toBe(false);
    expect(r.reason).toBe("no_records_to_reconcile");
  });
});

describe("genuine customer readiness", () => {
  it("full genuine proof is the only path to commercially autonomous", () => {
    const r = evaluateBrandReadiness(readyInput());
    expect(r.trafficAllowed).toBe(true);
    expect(r.commerciallyAutonomous).toBe(true);
    expect(r.blockers).toEqual([]);
  });

  it("uncertified product gets no traffic and no autonomy (fix-first)", () => {
    const r = evaluateBrandReadiness(readyInput({ productCertified: false }));
    expect(r.trafficAllowed).toBe(false);
    expect(r.commerciallyAutonomous).toBe(false);
    expect(r.blockers).toContain("product_not_certified_no_traffic");
  });

  it("no genuine customer proof means not autonomous, however ready the plumbing", () => {
    const r = evaluateBrandReadiness(readyInput({ genuineCustomer: null }));
    expect(r.commerciallyAutonomous).toBe(false);
    expect(r.blockers).toContain("no_genuine_customer_proof");
  });

  it("settled claim above reconciled settlement is rejected", () => {
    const input = readyInput();
    const r = evaluateBrandReadiness({
      ...input,
      genuineCustomer: { ...input.genuineCustomer!, settledRealCents: 999999 },
    });
    expect(r.commerciallyAutonomous).toBe(false);
    expect(r.blockers).toContain("settled_claim_exceeds_reconciled_settlement");
  });

  it("excluded brands never enter Trinity commerce readiness", () => {
    const r = evaluateBrandReadiness(readyInput({ businessId: "atome" }));
    expect(r.trafficAllowed).toBe(false);
    expect(r.commerciallyAutonomous).toBe(false);
    expect(r.blockers).toContain("excluded_brand_isolation");
  });
});
