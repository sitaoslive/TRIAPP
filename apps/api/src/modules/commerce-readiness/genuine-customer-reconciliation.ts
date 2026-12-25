import { createHash } from "node:crypto";

/**
 * Genuine customer readiness + direct provider / tool-gateway reconciliation.
 *
 * A brand is commercially autonomous only after a genuine customer has been
 * acquired with provable consent, paid with settled (not booked, not
 * synthetic, not test-mode) money, received delivery verified by readback,
 * and been supported through a tested route — with the direct provider
 * record and the tool-gateway record reconciled exactly. Anything less is
 * readiness work, never autonomy, and uncertified products receive no
 * traffic (TO START fix-first rule). This module evaluates evidence; it
 * never publishes, sends, charges, or grants anything itself.
 */

export const EXCLUDED_BRANDS: ReadonlySet<string> = new Set([
  "atome",
  "lex",
  "personal",
]);

export interface ProviderRecord {
  /** Provider-side external id (charge, order, message, delivery). */
  externalId: string;
  idempotencyKey: string;
  businessId: string;
  kind: "payment" | "delivery" | "message" | "refund";
  amountCents: number;
  currency: string;
  status: "settled" | "pending" | "failed" | "refunded" | "delivered";
  /** Synthetic/test records reconcile for plumbing proof, never for revenue. */
  synthetic: boolean;
}

export type DiscrepancyKind =
  | "missing_in_gateway"
  | "missing_at_provider"
  | "amount_mismatch"
  | "currency_mismatch"
  | "status_mismatch"
  | "duplicate_in_gateway"
  | "duplicate_at_provider"
  | "excluded_brand";

export interface Discrepancy {
  kind: DiscrepancyKind;
  externalId: string;
  detail: string;
}

export interface ReconciliationResult {
  reconciled: boolean;
  matched: number;
  /** Settled, non-synthetic matched payment cents. The only revenue truth. */
  settledRealCents: number;
  discrepancies: Discrepancy[];
  reason?: string;
}

/**
 * Reconcile direct provider records against tool-gateway records.
 * Matching is by externalId; amount, currency and status must agree
 * exactly. Duplicates on either side are discrepancies, never silently
 * merged. An empty pair proves nothing and is not reconciled.
 */
export function reconcileProviderGateway(
  direct: readonly ProviderRecord[],
  gateway: readonly ProviderRecord[],
): ReconciliationResult {
  const discrepancies: Discrepancy[] = [];
  const index = (
    records: readonly ProviderRecord[],
    side: "gateway" | "provider",
  ): Map<string, ProviderRecord> => {
    const map = new Map<string, ProviderRecord>();
    for (const r of records) {
      if (EXCLUDED_BRANDS.has(r.businessId)) {
        discrepancies.push({
          kind: "excluded_brand",
          externalId: r.externalId,
          detail: `${side} record for excluded brand ${r.businessId}`,
        });
        continue;
      }
      if (map.has(r.externalId)) {
        discrepancies.push({
          kind: side === "gateway" ? "duplicate_in_gateway" : "duplicate_at_provider",
          externalId: r.externalId,
          detail: `duplicate ${side} record`,
        });
        continue;
      }
      map.set(r.externalId, r);
    }
    return map;
  };
  const directById = index(direct, "provider");
  const gatewayById = index(gateway, "gateway");

  let matched = 0;
  let settledRealCents = 0;
  for (const [externalId, d] of directById) {
    const g = gatewayById.get(externalId);
    if (!g) {
      discrepancies.push({
        kind: "missing_in_gateway",
        externalId,
        detail: "provider record has no gateway counterpart",
      });
      continue;
    }
    let ok = true;
    if (d.amountCents !== g.amountCents) {
      ok = false;
      discrepancies.push({
        kind: "amount_mismatch",
        externalId,
        detail: `provider ${d.amountCents} != gateway ${g.amountCents}`,
      });
    }
    if (d.currency !== g.currency) {
      ok = false;
      discrepancies.push({
        kind: "currency_mismatch",
        externalId,
        detail: `provider ${d.currency} != gateway ${g.currency}`,
      });
    }
    if (d.status !== g.status) {
      ok = false;
      discrepancies.push({
        kind: "status_mismatch",
        externalId,
        detail: `provider ${d.status} != gateway ${g.status}`,
      });
    }
    if (ok) {
      matched += 1;
      if (d.kind === "payment" && d.status === "settled" && !d.synthetic && !g.synthetic) {
        settledRealCents += d.amountCents;
      }
    }
  }
  for (const externalId of gatewayById.keys()) {
    if (!directById.has(externalId)) {
      discrepancies.push({
        kind: "missing_at_provider",
        externalId,
        detail: "gateway record has no provider counterpart",
      });
    }
  }

  if (matched === 0 && discrepancies.length === 0) {
    return {
      reconciled: false,
      matched,
      settledRealCents,
      discrepancies,
      reason: "no_records_to_reconcile",
    };
  }
  return {
    reconciled: discrepancies.length === 0,
    matched,
    settledRealCents,
    discrepancies,
  };
}

export interface GenuineCustomerProof {
  /** Consent source/time/wording recorded; suppression checked pre-send. */
  consentRecorded: boolean;
  suppressionChecked: boolean;
  /** Settled real cents from reconciliation; synthetic/test never counts. */
  settledRealCents: number;
  /** Delivery read back from the serving system, hash/version matched. */
  deliveryReadbackMatched: boolean;
  /** Exactly-once grant proven (duplicate webhook did not double-grant). */
  exactlyOnceGrantProven: boolean;
  /** A real support interaction resolved through the tested route. */
  supportResolved: boolean;
  /** Refund path drilled: revoke on refund, kind customer copy. */
  refundDrillPassed: boolean;
}

export interface BrandReadinessInput {
  businessId: string;
  /** Independent product-promise certification passed for this brand. */
  productCertified: boolean;
  /** Owner approved the exact publishing/outreach batch. */
  exactBatchApproved: boolean;
  /** Test-mode end-to-end journey passed (checkout→delivery→support). */
  testJourneyPassed: boolean;
  reconciliation: ReconciliationResult;
  genuineCustomer: GenuineCustomerProof | null;
}

export interface BrandReadiness {
  businessId: string;
  /** Traffic may be sent only to a certified product in an exact batch. */
  trafficAllowed: boolean;
  /** True only with genuine settled-customer proof. Never assumed. */
  commerciallyAutonomous: boolean;
  blockers: string[];
  receiptHash: string;
}

export function evaluateBrandReadiness(input: BrandReadinessInput): BrandReadiness {
  const blockers: string[] = [];
  if (EXCLUDED_BRANDS.has(input.businessId)) {
    blockers.push("excluded_brand_isolation");
  }
  if (!input.productCertified) blockers.push("product_not_certified_no_traffic");
  if (!input.exactBatchApproved) blockers.push("exact_batch_not_approved");
  if (!input.testJourneyPassed) blockers.push("test_journey_not_passed");
  if (!input.reconciliation.reconciled) {
    blockers.push("provider_gateway_not_reconciled");
  }

  const g = input.genuineCustomer;
  if (!g) {
    blockers.push("no_genuine_customer_proof");
  } else {
    if (!g.consentRecorded) blockers.push("consent_not_recorded");
    if (!g.suppressionChecked) blockers.push("suppression_not_checked");
    if (g.settledRealCents <= 0) blockers.push("no_settled_real_payment");
    if (g.settledRealCents > input.reconciliation.settledRealCents) {
      blockers.push("settled_claim_exceeds_reconciled_settlement");
    }
    if (!g.deliveryReadbackMatched) blockers.push("delivery_readback_not_matched");
    if (!g.exactlyOnceGrantProven) blockers.push("exactly_once_grant_not_proven");
    if (!g.supportResolved) blockers.push("support_not_proven_with_genuine_customer");
    if (!g.refundDrillPassed) blockers.push("refund_drill_not_passed");
  }

  const trafficAllowed =
    !EXCLUDED_BRANDS.has(input.businessId) &&
    input.productCertified &&
    input.exactBatchApproved;
  const commerciallyAutonomous = blockers.length === 0 && trafficAllowed;

  const receiptHash = createHash("sha256")
    .update(
      JSON.stringify([
        input.businessId,
        trafficAllowed,
        commerciallyAutonomous,
        [...blockers].sort(),
        input.reconciliation.matched,
        input.reconciliation.settledRealCents,
      ]),
    )
    .digest("hex");

  return {
    businessId: input.businessId,
    trafficAllowed,
    commerciallyAutonomous,
    blockers,
    receiptHash,
  };
}
