import { createHmac, timingSafeEqual } from "node:crypto";
import { ConflictError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import { stripeModeFromKey } from "../integrations/stripe-checkout.js";
import { buildPilotCatalogue, type PilotManifest } from "./pilot-catalogue.js";
import {
  assertCurrency,
  assertMinorInteger,
  assertNonEmpty,
  fixedClock,
  sequentialIdGenerator,
  sha256Hex,
  type EngineClock,
  type IdGenerator,
} from "./types.js";
import {
  breakEvenUnits,
  contributionPerUnit,
  monthlyEconomics,
  requiredUnitsForTargetNet,
  type ContributionBreakdown,
  type OfferEconomicsInput,
} from "./unit-economics.js";

/**
 * Layer 9 — one-lane commercial pilot preparation (blueprint §13-15).
 *
 * TEST MODE ONLY deterministic sandbox harness. It reuses, and does not
 * duplicate: pilot-catalogue.ts (lane + planning price), stripe-checkout.ts
 * `stripeModeFromKey` (live-key rejection), unit-economics.ts (contribution /
 * break-even / required-units algebra), types.ts (clock/id/hash primitives).
 * The authoritative live paths remain commerce-ledger.ts (exact amount /
 * currency / status, cumulative refund/dispute, ambiguous reconciliation,
 * webhook mismatch rejection) and the real Stripe adapter; this harness
 * never touches network, DB, GHL, email or a real processor, sends nothing,
 * and records every amount as TEST/SIMULATED. Real revenue baseline stays
 * USD 0. Nothing here authorizes a live pilot — see
 * docs/operations/COMMERCIAL_PILOT_RUNBOOK_20261222.md owner gates.
 *
 * Lane: TRINITY TO START is documented historically at $13 (blueprint §14,
 * INFRASTRUCTURE_PRESERVATION_INVENTORY: "available but unverified") but is
 * NOT present in buildPilotCatalogue(), so it is not invented here. The
 * chosen lane is the catalogue's low-ticket digital-delivery entry
 * `pilot-printables-home` (planning price only, sample spec, not for
 * publication/sale until the owner confirms product + price).
 */

export const COMMERCIAL_PILOT_LANE_ID = "pilot-printables-home";
export const PILOT_REVENUE_KIND = "TEST_SIMULATED_NEVER_REAL" as const;
export const REAL_REVENUE_BASELINE_MINOR = 0;

export interface CommercialPilotLane {
  laneId: string;
  title: string;
  brandId: string;
  businessTypeId: string;
  /** Catalogue planning price; proposed only, owner must confirm. */
  priceMinor: number;
  currency: string;
  priceSource: "pilot_catalogue_planning_price_proposed_not_confirmed";
  status: PilotManifest["status"];
  isSample: true;
}

export function resolveCommercialPilotLane(laneId = COMMERCIAL_PILOT_LANE_ID): CommercialPilotLane {
  const manifest = buildPilotCatalogue().find((p) => p.id === laneId);
  if (!manifest) {
    throw new ValidationError(
      `commercial pilot lane not in pilot catalogue: ${laneId} (refusing to invent a lane/price)`,
    );
  }
  return {
    laneId: manifest.id,
    title: manifest.title,
    brandId: manifest.brandId,
    businessTypeId: manifest.businessTypeId,
    priceMinor: manifest.planningPriceMinor,
    currency: manifest.currency,
    priceSource: "pilot_catalogue_planning_price_proposed_not_confirmed",
    status: manifest.status,
    isSample: true,
  };
}

export interface PilotLead {
  leadId: string;
  /** Synthetic only; must use the reserved .invalid TLD. */
  email: string;
  optIn: true;
  consentSource: "synthetic_sandbox_opt_in";
  revenueKind: typeof PILOT_REVENUE_KIND;
}

export interface PilotCheckoutSession {
  sessionId: string;
  leadId: string;
  laneId: string;
  amountMinor: number;
  currency: string;
  mode: "test";
  processor: "fake_processor_sandbox_no_network";
  status: "open" | "paid" | "ambiguous_reconciliation_required" | "refunded";
  idempotencyKey: string;
  revenueKind: typeof PILOT_REVENUE_KIND;
}

export interface PilotWebhookEvent {
  eventId: string;
  type: "checkout.session.completed" | "charge.refunded";
  sessionId: string;
  laneId: string;
  amountMinor: number;
  currency: string;
  paymentStatus: "paid" | "refunded" | "unpaid";
  mode: "test";
}

export interface PilotEntitlement {
  entitlementId: string;
  leadId: string;
  laneId: string;
  sessionId: string;
  status: "active" | "revoked";
  /** Synthetic expiring private link; host is reserved .invalid, never sent. */
  deliveryLink: string;
  deliveryLinkExpiresAt: string;
  deliveryLinkHash: string;
}

export interface PilotReceipt {
  receiptId: string;
  sessionId: string;
  amountMinor: number;
  currency: string;
  label: "TEST/SIMULATED receipt — not a real sale";
  revenueKind: typeof PILOT_REVENUE_KIND;
}

export interface PilotRefund {
  refundId: string;
  sessionId: string;
  amountMinor: number;
  currency: string;
  entitlementRevoked: boolean;
  revenueKind: typeof PILOT_REVENUE_KIND;
}

export interface PilotReconciliation {
  sessionId: string;
  processorAmountMinor: number;
  ledgerAmountMinor: number;
  refundedMinor: number;
  netSimulatedMinor: number;
  matched: boolean;
  ambiguous: boolean;
  action: "none" | "reconcile_before_any_retry_never_blind_retry";
  /** Always 0: simulated money never moves the real baseline. */
  realRevenueBaselineMinor: typeof REAL_REVENUE_BASELINE_MINOR;
  revenueKind: typeof PILOT_REVENUE_KIND;
}

export interface PilotLifecycleResult {
  lane: CommercialPilotLane;
  lead: PilotLead;
  session: PilotCheckoutSession;
  entitlement: PilotEntitlement;
  receipt: PilotReceipt;
  refund: PilotRefund;
  reconciliation: PilotReconciliation;
  contribution: ContributionBreakdown;
  steps: string[];
  realRevenueBaselineMinor: typeof REAL_REVENUE_BASELINE_MINOR;
}

export interface CommercialPilotHarnessOptions {
  /** Must be exactly "test"; any live attempt is blocked. */
  mode?: string;
  /** Optional key-shaped string checked via stripeModeFromKey; live/unrecognized rejected. Never stored/logged. */
  processorKey?: string;
  /** Caller-supplied synthetic signing secret for webhook HMAC simulation. */
  signingSecret: string;
  laneId?: string;
  clock?: EngineClock;
  ids?: IdGenerator;
  deliveryTtlMinutes?: number;
}

export class CommercialPilotHarness {
  public readonly lane: CommercialPilotLane;
  private readonly signingSecret: string;
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;
  private readonly deliveryTtlMinutes: number;
  private readonly sessions = new Map<string, PilotCheckoutSession>();
  private readonly sessionByIdempotencyKey = new Map<string, string>();
  private readonly processedEventIds = new Set<string>();
  private readonly entitlements = new Map<string, PilotEntitlement>();
  private readonly refundedBySession = new Map<string, number>();

  public constructor(options: CommercialPilotHarnessOptions) {
    const mode = options.mode ?? "test";
    if (mode !== "test") {
      throw new PolicyBlockedError(
        `commercial pilot harness is test-mode only; mode=${mode} blocked (no live sale authorized)`,
        "APPROVAL_REQUIRED",
      );
    }
    if (options.processorKey !== undefined) {
      const keyMode = stripeModeFromKey(options.processorKey);
      if (keyMode !== "test") {
        throw new PolicyBlockedError(
          `commercial pilot harness rejects ${keyMode} processor keys; test-mode only, live keys blocked`,
          "APPROVAL_REQUIRED",
        );
      }
    }
    this.signingSecret = assertNonEmpty(options.signingSecret, "signingSecret");
    this.lane = resolveCommercialPilotLane(options.laneId);
    this.clock = options.clock ?? fixedClock("2026-12-22T00:00:00.000Z");
    this.ids = options.ids ?? sequentialIdGenerator();
    const ttl = options.deliveryTtlMinutes ?? 60;
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > 10_080) {
      throw new ValidationError("deliveryTtlMinutes must be an integer in [1, 10080]");
    }
    this.deliveryTtlMinutes = ttl;
  }

  public createOptInLead(email: string): PilotLead {
    const normalized = assertNonEmpty(email, "email").toLowerCase();
    if (!normalized.endsWith(".invalid")) {
      throw new ValidationError(
        "sandbox lead email must be synthetic and end in .invalid (no real customer data, no outbound)",
      );
    }
    return {
      leadId: this.ids.next("lead_test"),
      email: normalized,
      optIn: true,
      consentSource: "synthetic_sandbox_opt_in",
      revenueKind: PILOT_REVENUE_KIND,
    };
  }

  /** Idempotent on idempotencyKey: replay returns the same session, never a second charge. */
  public createCheckoutSession(lead: PilotLead, idempotencyKey: string): PilotCheckoutSession {
    const key = assertNonEmpty(idempotencyKey, "idempotencyKey");
    const existingId = this.sessionByIdempotencyKey.get(key);
    if (existingId) return { ...this.requireSession(existingId) };
    const session: PilotCheckoutSession = {
      sessionId: this.ids.next("cs_test"),
      leadId: lead.leadId,
      laneId: this.lane.laneId,
      amountMinor: this.lane.priceMinor,
      currency: this.lane.currency,
      mode: "test",
      processor: "fake_processor_sandbox_no_network",
      status: "open",
      idempotencyKey: key,
      revenueKind: PILOT_REVENUE_KIND,
    };
    this.sessions.set(session.sessionId, session);
    this.sessionByIdempotencyKey.set(key, session.sessionId);
    return { ...session };
  }

  /** Deterministic signed-webhook simulation (HMAC-SHA256 over canonical JSON). */
  public signWebhook(event: PilotWebhookEvent): string {
    return createHmac("sha256", this.signingSecret).update(canonicalEvent(event)).digest("hex");
  }

  public simulatePaidWebhook(session: PilotCheckoutSession): { event: PilotWebhookEvent; signature: string } {
    const event: PilotWebhookEvent = {
      eventId: this.ids.next("evt_test"),
      type: "checkout.session.completed",
      sessionId: session.sessionId,
      laneId: this.lane.laneId,
      amountMinor: this.lane.priceMinor,
      currency: this.lane.currency,
      paymentStatus: "paid",
      mode: "test",
    };
    return { event, signature: this.signWebhook(event) };
  }

  /**
   * Verify signature + exact amount/currency/product/status, then fulfill
   * exactly once. Replayed eventIds and duplicate fulfillment are
   * deduplicated (no second entitlement/receipt/revenue).
   */
  public handleWebhook(
    event: PilotWebhookEvent,
    signature: string,
  ): { deduplicated: boolean; entitlement: PilotEntitlement; receipt: PilotReceipt } {
    const expected = Buffer.from(this.signWebhook(event), "hex");
    const provided = /^[0-9a-f]{64}$/i.test(signature) ? Buffer.from(signature, "hex") : Buffer.alloc(0);
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      throw new PolicyBlockedError("webhook signature verification failed; fulfillment blocked", "APPROVAL_REQUIRED");
    }
    if (event.mode !== "test") {
      throw new PolicyBlockedError("live-mode webhook blocked in test-mode harness", "APPROVAL_REQUIRED");
    }
    const session = this.requireSession(event.sessionId);
    if (this.processedEventIds.has(event.eventId)) {
      const existing = this.entitlementForSession(session.sessionId);
      return { deduplicated: true, entitlement: { ...existing }, receipt: this.receiptFor(session) };
    }
    // Exact verification (mirrors commerce-ledger P0-05 semantics).
    if (event.laneId !== this.lane.laneId || session.laneId !== this.lane.laneId) {
      throw new ConflictError(`webhook product mismatch: ${event.laneId} != ${this.lane.laneId}`);
    }
    assertMinorInteger(event.amountMinor, "event.amountMinor");
    if (event.amountMinor !== this.lane.priceMinor || event.amountMinor !== session.amountMinor) {
      throw new ConflictError(
        `webhook amount mismatch: ${event.amountMinor} != expected ${this.lane.priceMinor} minor units`,
      );
    }
    if (assertCurrency(event.currency) !== this.lane.currency) {
      throw new ConflictError(`webhook currency mismatch: ${event.currency} != ${this.lane.currency}`);
    }
    if (event.paymentStatus !== "paid") {
      throw new ConflictError(`webhook paymentStatus must be paid, got ${event.paymentStatus}`);
    }
    if (session.status === "paid" || session.status === "refunded") {
      // Duplicate fulfillment attempt under a new event id: dedupe, never re-grant.
      this.processedEventIds.add(event.eventId);
      const existing = this.entitlementForSession(session.sessionId);
      return { deduplicated: true, entitlement: { ...existing }, receipt: this.receiptFor(session) };
    }
    if (session.status === "ambiguous_reconciliation_required") {
      throw new ConflictError(
        "processor state ambiguous: reconcile via readback/signed webhook before fulfillment; never blind-retry",
      );
    }
    this.processedEventIds.add(event.eventId);
    session.status = "paid";
    const expires = new Date(this.clock.now().getTime() + this.deliveryTtlMinutes * 60_000);
    const token = sha256Hex(`${session.sessionId}:${session.leadId}:${this.lane.laneId}`).slice(0, 32);
    const entitlement: PilotEntitlement = {
      entitlementId: this.ids.next("ent_test"),
      leadId: session.leadId,
      laneId: this.lane.laneId,
      sessionId: session.sessionId,
      status: "active",
      deliveryLink: `https://delivery.invalid/test/${token}`,
      deliveryLinkExpiresAt: expires.toISOString(),
      deliveryLinkHash: sha256Hex(token),
    };
    this.entitlements.set(entitlement.entitlementId, entitlement);
    return { deduplicated: false, entitlement: { ...entitlement }, receipt: this.receiptFor(session) };
  }

  /** Delivery check: active entitlement + unexpired link only. */
  public assertDeliveryAllowed(entitlementId: string, at?: Date): PilotEntitlement {
    const entitlement = this.entitlements.get(entitlementId);
    if (!entitlement) throw new ValidationError(`unknown entitlement: ${entitlementId}`);
    if (entitlement.status !== "active") {
      throw new PolicyBlockedError("entitlement revoked; delivery blocked", "APPROVAL_REQUIRED");
    }
    const when = at ?? this.clock.now();
    if (when.getTime() > new Date(entitlement.deliveryLinkExpiresAt).getTime()) {
      throw new PolicyBlockedError("delivery link expired; reissue requires verified active entitlement", "APPROVAL_REQUIRED");
    }
    return { ...entitlement };
  }

  /** Full/partial refund simulation; cumulative refunds may not exceed paid amount. Revokes on full refund. */
  public refund(sessionId: string, amountMinor = this.lane.priceMinor): PilotRefund {
    const session = this.requireSession(sessionId);
    if (session.status !== "paid" && session.status !== "refunded") {
      throw new ConflictError(`cannot refund session in status ${session.status}`);
    }
    assertMinorInteger(amountMinor, "amountMinor");
    if (amountMinor < 1) throw new ValidationError("refund amountMinor must be >= 1");
    const already = this.refundedBySession.get(sessionId) ?? 0;
    if (already + amountMinor > session.amountMinor) {
      throw new ConflictError(
        `cumulative refund ${already + amountMinor} exceeds paid ${session.amountMinor}`,
      );
    }
    const total = already + amountMinor;
    this.refundedBySession.set(sessionId, total);
    let revoked = false;
    if (total === session.amountMinor) {
      session.status = "refunded";
      const entitlement = this.entitlementForSession(sessionId);
      entitlement.status = "revoked";
      revoked = true;
    }
    return {
      refundId: this.ids.next("re_test"),
      sessionId,
      amountMinor,
      currency: session.currency,
      entitlementRevoked: revoked,
      revenueKind: PILOT_REVENUE_KIND,
    };
  }

  /** Mark processor outcome unknown: fulfillment/retry blocked until reconciled. */
  public markAmbiguous(sessionId: string): PilotCheckoutSession {
    const session = this.requireSession(sessionId);
    if (session.status === "open") session.status = "ambiguous_reconciliation_required";
    return { ...session };
  }

  public reconcile(sessionId: string, processorReadbackAmountMinor: number): PilotReconciliation {
    const session = this.requireSession(sessionId);
    assertMinorInteger(processorReadbackAmountMinor, "processorReadbackAmountMinor");
    const refunded = this.refundedBySession.get(sessionId) ?? 0;
    const ledger = session.status === "paid" || session.status === "refunded" ? session.amountMinor : 0;
    const ambiguous = session.status === "ambiguous_reconciliation_required";
    const matched = !ambiguous && processorReadbackAmountMinor === ledger;
    return {
      sessionId,
      processorAmountMinor: processorReadbackAmountMinor,
      ledgerAmountMinor: ledger,
      refundedMinor: refunded,
      netSimulatedMinor: ledger - refunded,
      matched,
      ambiguous,
      action: matched ? "none" : "reconcile_before_any_retry_never_blind_retry",
      realRevenueBaselineMinor: REAL_REVENUE_BASELINE_MINOR,
      revenueKind: PILOT_REVENUE_KIND,
    };
  }

  /** Full deterministic lifecycle: opt-in -> checkout -> signed webhook -> entitlement+link -> receipt -> refund -> revocation -> reconciliation -> contribution. */
  public runFullLifecycle(economics: Omit<OfferEconomicsInput, "offerId" | "currency" | "priceMinor" | "evidenceKind">): PilotLifecycleResult {
    const steps: string[] = [];
    const lead = this.createOptInLead("pilot-buyer@example.invalid");
    steps.push("opt_in_lead_synthetic");
    const session = this.createCheckoutSession(lead, `pilot-${lead.leadId}`);
    steps.push("checkout_session_test_mode_fake_processor");
    const { event, signature } = this.simulatePaidWebhook(session);
    const { entitlement, receipt } = this.handleWebhook(event, signature);
    steps.push("signed_webhook_verified_exact_amount_currency_product");
    this.assertDeliveryAllowed(entitlement.entitlementId);
    steps.push("entitlement_active_private_expiring_delivery_link_issued_synthetic_not_sent");
    steps.push("receipt_test_simulated");
    const refund = this.refund(session.sessionId);
    steps.push("refund_full_entitlement_revoked");
    const reconciliation = this.reconcile(session.sessionId, this.lane.priceMinor);
    steps.push("reconciliation_matched_net_simulated_zero_after_refund");
    const contribution = contributionPerUnit({
      ...economics,
      offerId: this.lane.laneId,
      currency: this.lane.currency,
      priceMinor: this.lane.priceMinor,
      evidenceKind: "illustrative",
    });
    steps.push("contribution_calculated_illustrative_not_forecast");
    const revoked = this.entitlements.get(entitlement.entitlementId);
    return {
      lane: this.lane,
      lead,
      session: { ...this.requireSession(session.sessionId) },
      entitlement: { ...(revoked ?? entitlement) },
      receipt,
      refund,
      reconciliation,
      contribution,
      steps,
      realRevenueBaselineMinor: REAL_REVENUE_BASELINE_MINOR,
    };
  }

  private requireSession(sessionId: string): PilotCheckoutSession {
    const session = this.sessions.get(sessionId);
    if (!session) throw new ValidationError(`unknown checkout session: ${sessionId}`);
    return session;
  }

  private entitlementForSession(sessionId: string): PilotEntitlement {
    for (const entitlement of this.entitlements.values()) {
      if (entitlement.sessionId === sessionId) return entitlement;
    }
    throw new ConflictError(`no entitlement for session ${sessionId}`);
  }

  private receiptFor(session: PilotCheckoutSession): PilotReceipt {
    return {
      receiptId: `rcpt_test_${sha256Hex(session.sessionId).slice(0, 16)}`,
      sessionId: session.sessionId,
      amountMinor: session.amountMinor,
      currency: session.currency,
      label: "TEST/SIMULATED receipt — not a real sale",
      revenueKind: PILOT_REVENUE_KIND,
    };
  }
}

function canonicalEvent(event: PilotWebhookEvent): string {
  return JSON.stringify([
    event.eventId, event.type, event.sessionId, event.laneId,
    event.amountMinor, event.currency, event.paymentStatus, event.mode,
  ]);
}

/**
 * Unit-economics scenario table for the chosen lane (blueprint §15).
 * Illustrative algebra ONLY — caller supplies every cost/fee assumption;
 * no demand, conversion or forecast claim. Baseline real revenue USD 0.
 */
export interface PilotEconomicsScenarioInput {
  variableCostMinor: number;
  variableSupportMinor: number;
  feeBps: number;
  refundBps: number;
  fixedMonthlyMinor: number;
  upfrontMinor: number;
}

export interface PilotEconomicsScenario {
  label: "illustrative_algebra_not_forecast_not_demand_evidence";
  lane: CommercialPilotLane;
  assumptions: PilotEconomicsScenarioInput;
  contribution: ContributionBreakdown;
  breakEvenSalesPerMonth: number | null;
  /** Sales whose gross equals the §15 $1k milestone (algebra, not a forecast). */
  salesToGross1000Usd: number;
  salesToNet1000Usd: number | null;
  stageGates: Array<{ gate: string; requirement: string; status: "not_reached_baseline_usd_0" }>;
  sensitivity: Array<{
    variable: "feeBps" | "refundBps" | "variableSupportMinor";
    value: number;
    contributionPerUnitMinor: number;
  }>;
  monthlyAtBreakEven: ReturnType<typeof monthlyEconomics> | null;
  realRevenueBaselineMinor: typeof REAL_REVENUE_BASELINE_MINOR;
}

export function pilotEconomicsScenario(
  input: PilotEconomicsScenarioInput,
  laneId = COMMERCIAL_PILOT_LANE_ID,
): PilotEconomicsScenario {
  const lane = resolveCommercialPilotLane(laneId);
  const offer: OfferEconomicsInput = {
    ...input,
    offerId: lane.laneId,
    currency: lane.currency,
    priceMinor: lane.priceMinor,
    evidenceKind: "illustrative",
  };
  const contribution = contributionPerUnit(offer);
  const breakEven = breakEvenUnits(offer);
  const sensitivity: PilotEconomicsScenario["sensitivity"] = [];
  for (const feeBps of [0, 290, 500, 1000]) {
    sensitivity.push({ variable: "feeBps", value: feeBps, contributionPerUnitMinor: contributionPerUnit({ ...offer, feeBps }).contributionPerUnitMinor });
  }
  for (const refundBps of [0, 500, 1000, 2000]) {
    sensitivity.push({ variable: "refundBps", value: refundBps, contributionPerUnitMinor: contributionPerUnit({ ...offer, refundBps }).contributionPerUnitMinor });
  }
  for (const variableSupportMinor of [0, 100, 300, 500]) {
    sensitivity.push({ variable: "variableSupportMinor", value: variableSupportMinor, contributionPerUnitMinor: contributionPerUnit({ ...offer, variableSupportMinor }).contributionPerUnitMinor });
  }
  return {
    label: "illustrative_algebra_not_forecast_not_demand_evidence",
    lane,
    assumptions: { ...input },
    contribution,
    breakEvenSalesPerMonth: breakEven,
    salesToGross1000Usd: Math.ceil(100_000 / lane.priceMinor),
    salesToNet1000Usd: requiredUnitsForTargetNet(offer, 100_000),
    stageGates: [
      { gate: "0_to_first_sale", requirement: "one real offer, deliverable, funnel, signed payment, fulfillment, refund test (blueprint §15)", status: "not_reached_baseline_usd_0" },
      { gate: "first_repeatable_sales_to_1k", requirement: "independently fulfilled + reconciled sales, customer feedback", status: "not_reached_baseline_usd_0" },
      { gate: "10k_per_month", requirement: "repeatable channel + positive unit contribution, no quality regressions", status: "not_reached_baseline_usd_0" },
    ],
    sensitivity,
    monthlyAtBreakEven: breakEven === null ? null : monthlyEconomics(offer, breakEven),
    realRevenueBaselineMinor: REAL_REVENUE_BASELINE_MINOR,
  };
}
