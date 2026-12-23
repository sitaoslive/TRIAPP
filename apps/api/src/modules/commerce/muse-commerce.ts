/**
 * MUSE COMMERCE core (2026-12-23) — enhance-only over Unified Commercial OS,
 * commerce ledger, custom checkout, durable customer journey, profit engine
 * and revenue-engine. No competing orchestrator: this module is the
 * decision/registry layer those systems consume.
 *
 * Honesty invariants:
 * - Estimated/pending/projected money is NEVER verified revenue.
 * - Nothing here publishes, sends, spends, switches Stripe live, pays out
 *   or contacts anyone. Owner gates stay owner gates.
 * - Private/customer/LEX assets are never monetizable here.
 * - Money is integer minor units; rates are basis points.
 */

export type EvidenceKind = "verified" | "estimated" | "pending" | "projected";

function assertMinor(name: string, v: number): void {
  if (!Number.isInteger(v) || v < 0) throw new Error(`${name} must be a non-negative integer minor amount`);
}
function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

/* ---------------- 1. Asset registry + monetization scoring ---------------- */

export type AssetKind =
  | "digital_product" | "software" | "website" | "agent" | "workflow"
  | "image" | "video" | "brand" | "course" | "template" | "character"
  | "research" | "knowledge" | "capability";

export interface CommercialAsset {
  id: string;
  businessId: string;
  kind: AssetKind;
  owner: string;
  rightsClear: boolean;
  /** private | customer | lex assets are excluded from monetization. */
  sensitivity: "commercial" | "private" | "customer" | "lex";
  problem: string;
  audience: string;
  qualityScore: number; // 0..100, independently scored
  demandEvidence: number; // 0..100, 0 = none
  recurringPotential: number; // 0..100
  licensable: boolean;
  affiliateDistributable: boolean;
  repurposable: boolean;
  fulfillmentCostMinor: number;
  supportCostMinor: number;
}

export interface MonetizationEvaluation {
  assetId: string;
  monetizable: boolean;
  score: number; // 0..100
  verdict: "prioritize" | "validate_demand" | "support_existing" | "hold" | "excluded";
  reasons: string[];
  recommendedModels: string[];
}

export function evaluateAsset(a: CommercialAsset): MonetizationEvaluation {
  const reasons: string[] = [];
  if (a.sensitivity !== "commercial") {
    return { assetId: a.id, monetizable: false, score: 0, verdict: "excluded",
      reasons: [`${a.sensitivity} asset: never monetized without separate authorization`], recommendedModels: [] };
  }
  if (!a.rightsClear) reasons.push("rights not clear");
  if (!a.problem.trim() || !a.audience.trim()) reasons.push("problem/audience undefined");
  const score = clampScore(
    a.demandEvidence * 0.35 + a.qualityScore * 0.3 + a.recurringPotential * 0.15 +
    (a.licensable ? 8 : 0) + (a.affiliateDistributable ? 7 : 0) + (a.repurposable ? 5 : 0),
  );
  const models: string[] = [];
  if (a.recurringPotential >= 60) models.push("subscription");
  if (a.licensable) models.push("licensing", "white_label");
  if (a.affiliateDistributable) models.push("affiliate_distribution");
  models.push("one_time_direct");
  let verdict: MonetizationEvaluation["verdict"] = "hold";
  if (reasons.length === 0 && score >= 70 && a.demandEvidence >= 50) verdict = "prioritize";
  else if (reasons.length === 0 && a.qualityScore >= 92 && a.demandEvidence < 50) verdict = "validate_demand";
  else if (reasons.length === 0 && score >= 45) verdict = "support_existing";
  if (a.demandEvidence === 0) reasons.push("no demand evidence: validate before building offers");
  return { assetId: a.id, monetizable: reasons.every((r) => !r.includes("rights")), score, verdict, reasons, recommendedModels: models };
}

export class AssetRegistry {
  private assets = new Map<string, CommercialAsset>();
  register(a: CommercialAsset): MonetizationEvaluation {
    if (this.assets.has(a.id)) throw new Error(`duplicate asset ${a.id}`);
    assertMinor("fulfillmentCostMinor", a.fulfillmentCostMinor);
    assertMinor("supportCostMinor", a.supportCostMinor);
    this.assets.set(a.id, a);
    return evaluateAsset(a);
  }
  underutilized(): MonetizationEvaluation[] {
    return [...this.assets.values()].map(evaluateAsset)
      .filter((e) => e.verdict === "prioritize" || e.verdict === "validate_demand")
      .sort((x, y) => y.score - x.score);
  }
  get size(): number { return this.assets.size; }
}

/* ---------------- 2. Product/offer sellable gate ---------------- */

export interface Offer {
  id: string;
  businessId: string;
  name: string;
  priceMinor: number;
  currency: string;
  priceVerified: boolean;
  deliveryReady: boolean;
  legalReady: boolean;
  supportReady: boolean;
  qualityScore: number;
  /** TRINITY TO START / ACTION LAB: no extra upsells beyond registered ladder. */
  noExtraUpsell: boolean;
  registeredUpsellIds: string[];
}

export function evaluateSellable(o: Offer): { sellable: boolean; reasons: string[] } {
  const reasons: string[] = [];
  assertMinor("priceMinor", o.priceMinor);
  if (!o.priceVerified) reasons.push("price not market-verified");
  if (!o.deliveryReady) reasons.push("delivery not ready: never list what cannot be delivered");
  if (!o.legalReady) reasons.push("legal/policies not ready");
  if (!o.supportReady) reasons.push("support not ready");
  if (o.qualityScore < 92) reasons.push(`quality ${o.qualityScore} below 92 gate`);
  return { sellable: reasons.length === 0, reasons };
}

export function upsellAllowed(o: Offer, upsellId: string): boolean {
  if (!o.noExtraUpsell) return true;
  return o.registeredUpsellIds.includes(upsellId);
}

/* ---------------- 3. Affiliate registry, attribution, commission ledger ---------------- */

export type CommissionState = "ESTIMATED" | "PENDING" | "VALIDATED" | "PAYABLE" | "PAID" | "REVERSED";

export interface AffiliateProgram {
  id: string;
  direction: "outbound" | "inbound";
  merchant: string;
  businessId: string;
  commissionBps: number;
  recurring: boolean;
  approvalStatus: "approved" | "pending" | "rejected" | "not_applied";
  disclosureRequired: boolean;
  linkHealthy: boolean;
}

export interface CommissionEntry {
  id: string;
  programId: string;
  affiliateId: string;
  transactionId: string;
  customerId: string;
  amountMinor: number;
  currency: string;
  state: CommissionState;
  attributionEvidence: string;
}

const NEXT: Record<CommissionState, CommissionState[]> = {
  ESTIMATED: ["PENDING", "REVERSED"],
  PENDING: ["VALIDATED", "REVERSED"],
  VALIDATED: ["PAYABLE", "REVERSED"],
  PAYABLE: ["PAID", "REVERSED"],
  PAID: ["REVERSED"],
  REVERSED: [],
};

export class CommissionLedger {
  private entries = new Map<string, CommissionEntry>();
  private byTransaction = new Map<string, string>();

  record(e: CommissionEntry): CommissionEntry {
    assertMinor("amountMinor", e.amountMinor);
    if (!e.attributionEvidence.trim()) throw new Error("attribution evidence required: no credit without evidence");
    if (e.affiliateId === e.customerId) throw new Error("self-referral prohibited");
    const dup = this.byTransaction.get(`${e.programId}:${e.transactionId}`);
    if (dup) throw new Error(`duplicate commission for transaction ${e.transactionId} (entry ${dup})`);
    if (this.entries.has(e.id)) throw new Error(`duplicate entry ${e.id}`);
    this.entries.set(e.id, { ...e });
    this.byTransaction.set(`${e.programId}:${e.transactionId}`, e.id);
    return { ...e };
  }

  transition(id: string, to: CommissionState): CommissionEntry {
    const e = this.entries.get(id);
    if (!e) throw new Error(`unknown commission ${id}`);
    if (!NEXT[e.state].includes(to)) throw new Error(`invalid commission transition ${e.state} -> ${to}`);
    e.state = to;
    return { ...e };
  }

  /** Refund/dispute reverses any non-terminal commission for the transaction. */
  reverseForTransaction(programId: string, transactionId: string): CommissionEntry | null {
    const id = this.byTransaction.get(`${programId}:${transactionId}`);
    if (!id) return null;
    const e = this.entries.get(id)!;
    if (e.state === "REVERSED") return { ...e };
    e.state = "REVERSED";
    return { ...e };
  }

  totals(): Record<CommissionState, number> {
    const t: Record<CommissionState, number> = { ESTIMATED: 0, PENDING: 0, VALIDATED: 0, PAYABLE: 0, PAID: 0, REVERSED: 0 };
    for (const e of this.entries.values()) t[e.state] += e.amountMinor;
    return t;
  }

  /** Only PAID is verified earnings; everything else is explicitly not. */
  verifiedEarningsMinor(): number { return this.totals().PAID; }
}

export interface AttributionInput {
  referralId: string | null;
  couponCode: string | null;
  serverVerifiedEvent: boolean;
  clickedAtMs: number;
  purchasedAtMs: number;
  windowDays: number;
}

export function evaluateAttribution(i: AttributionInput): { attributed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!i.referralId && !i.couponCode) reasons.push("no referral id or coupon");
  if (!i.serverVerifiedEvent) reasons.push("purchase event not server-verified");
  if (i.purchasedAtMs - i.clickedAtMs > i.windowDays * 86_400_000) reasons.push("outside attribution window");
  if (i.purchasedAtMs < i.clickedAtMs) reasons.push("purchase before click");
  return { attributed: reasons.length === 0, reasons };
}

/* ---------------- 4. Idempotent order routing ---------------- */

export interface OrderEvent {
  orderId: string;
  businessId: string;
  productId: string;
  customerId: string;
  amountMinor: number;
  currency: string;
  expectedAmountMinor: number;
  expectedCurrency: string;
  paymentVerified: boolean;
  testMode: boolean;
  attributionEvidence: string | null;
  fulfillmentKind: "digital" | "service" | "subscription" | "marketplace";
}

export interface RoutedOrder {
  orderId: string;
  status: "routed" | "rejected" | "duplicate";
  fulfillmentWorkflow: string | null;
  supportActivated: boolean;
  evidence: string[];
  reasons: string[];
  /** Sandbox/test orders are never verified revenue. */
  revenueKind: EvidenceKind;
}

export class OrderRouter {
  private seen = new Set<string>();
  route(o: OrderEvent): RoutedOrder {
    const key = `${o.businessId}:${o.orderId}`;
    if (this.seen.has(key)) {
      return { orderId: o.orderId, status: "duplicate", fulfillmentWorkflow: null,
        supportActivated: false, evidence: ["duplicate order event ignored (idempotent)"], reasons: [], revenueKind: "pending" };
    }
    const reasons: string[] = [];
    if (!o.paymentVerified) reasons.push("payment not verified");
    if (o.amountMinor !== o.expectedAmountMinor) reasons.push("amount mismatch");
    if (o.currency !== o.expectedCurrency) reasons.push("currency mismatch");
    if (!o.customerId.trim()) reasons.push("customer missing");
    if (!o.productId.trim()) reasons.push("product missing");
    if (reasons.length > 0) {
      return { orderId: o.orderId, status: "rejected", fulfillmentWorkflow: null,
        supportActivated: false, evidence: [], reasons, revenueKind: "pending" };
    }
    this.seen.add(key);
    const workflow = {
      digital: "digital_delivery", service: "service_production",
      subscription: "subscription_entitlement", marketplace: "marketplace_fulfillment",
    }[o.fulfillmentKind];
    return {
      orderId: o.orderId, status: "routed", fulfillmentWorkflow: workflow,
      supportActivated: true,
      evidence: [
        `payment verified ${o.amountMinor} ${o.currency}`,
        o.attributionEvidence ? `attribution: ${o.attributionEvidence}` : "attribution: direct/none",
        o.testMode ? "test mode: sandbox, not revenue" : "live mode",
      ],
      reasons: [],
      revenueKind: o.testMode ? "pending" : "verified",
    };
  }
}

/* ---------------- 5. Profitability + kill/scale ---------------- */

export interface ProfitabilityInput {
  priceMinor: number;
  feeBps: number;
  productionMinor: number;
  deliveryMinor: number;
  supportMinor: number;
  acquisitionMinor: number;
  commissionBps: number;
  refundBps: number;
  infraMinor: number;
  unitsSold: number;
  evidenceKind: EvidenceKind;
}

export function evaluateProfitability(i: ProfitabilityInput) {
  assertMinor("priceMinor", i.priceMinor);
  const bps = (b: number) => Math.round((i.priceMinor * b) / 10_000);
  const costs = bps(i.feeBps) + bps(i.commissionBps) + bps(i.refundBps) +
    i.productionMinor + i.deliveryMinor + i.supportMinor + i.acquisitionMinor + i.infraMinor;
  const contributionMinor = i.priceMinor - costs;
  const marginBps = i.priceMinor > 0 ? Math.round((contributionMinor / i.priceMinor) * 10_000) : null;
  let verdict: "scale" | "hold" | "kill" | "insufficient_evidence" = "hold";
  if (i.evidenceKind !== "verified" || i.unitsSold < 10) verdict = "insufficient_evidence";
  else if (contributionMinor <= 0) verdict = "kill";
  else if (marginBps !== null && marginBps >= 4_000) verdict = "scale";
  return { contributionMinor, marginBps, verdict,
    note: verdict === "kill" ? "unprofitable: never scale gross revenue" : undefined };
}

/* ---------------- 6. Channel evaluation (marketplace/licensing/white-label/recurring) ---------------- */

export interface ChannelEvaluationInput {
  channel: "marketplace" | "licensing" | "white_label" | "recurring" | "affiliate" | "direct";
  eligible: boolean;
  rightsClear: boolean;
  feeBps: number;
  demandEvidence: number;
  marginBps: number;
  restrictions: string[];
}

export function evaluateChannel(i: ChannelEvaluationInput) {
  const reasons: string[] = [];
  if (!i.eligible) reasons.push("not eligible");
  if (!i.rightsClear) reasons.push("rights not clear");
  if (i.marginBps <= 0) reasons.push("non-positive margin after fees");
  const score = clampScore(i.demandEvidence * 0.5 + Math.max(0, i.marginBps) / 200 - i.feeBps / 200 - i.restrictions.length * 5);
  return { channel: i.channel, score, viable: reasons.length === 0 && score >= 50, reasons,
    note: "evaluation only: listing/launch requires owner approval" };
}

/* ---------------- 7. Permissions + executive report ---------------- */

export type CommercePermission =
  | "product_create" | "product_publish" | "pricing_change" | "public_content"
  | "customer_comms" | "affiliate_apply" | "partnership_agree" | "refund"
  | "commission_rate" | "payout" | "spend" | "deploy";

/** Owner-gated forever in this layer; everything else follows charter lanes. */
export const OWNER_GATED: readonly CommercePermission[] = [
  "product_publish", "payout", "spend", "deploy", "partnership_agree",
];

export function permissionAllowed(p: CommercePermission, ownerApproved: boolean): boolean {
  return OWNER_GATED.includes(p) ? ownerApproved : true;
}

export interface ExecutiveReportInput {
  verifiedRevenueMinor: number;
  verifiedNetMinor: number;
  estimatedCommissionMinor: number;
  pendingCommissionMinor: number;
  projectedRevenueMinor: number;
  ordersFulfilled: number;
  activeOpportunities: number;
  ownerDecisions: string[];
}

export function commerceExecutiveReport(i: ExecutiveReportInput) {
  return {
    verified: { revenueMinor: i.verifiedRevenueMinor, netMinor: i.verifiedNetMinor, ordersFulfilled: i.ordersFulfilled },
    notVerified: {
      estimatedCommissionMinor: i.estimatedCommissionMinor,
      pendingCommissionMinor: i.pendingCommissionMinor,
      projectedRevenueMinor: i.projectedRevenueMinor,
      warning: "estimated/pending/projected are not earnings and never counted as revenue",
    },
    activeOpportunities: i.activeOpportunities,
    ownerDecisions: i.ownerDecisions,
  };
}

/* ---------------- 8. Sandbox certification helpers ---------------- */

export type SubscriptionState = "active" | "past_due" | "cancelled" | "refunded" | "disputed";

export function subscriptionTransition(from: SubscriptionState, event: string): SubscriptionState {
  const table: Record<string, SubscriptionState> = {
    "active:renewal_paid": "active",
    "active:payment_failed": "past_due",
    "past_due:payment_recovered": "active",
    "active:cancel": "cancelled",
    "past_due:cancel": "cancelled",
    "active:refund": "refunded",
    "active:dispute": "disputed",
  };
  const next = table[`${from}:${event}`];
  if (!next) throw new Error(`invalid subscription transition ${from} + ${event}`);
  return next;
}

export function budgetGuard(spentTodayMinor: number, capMinor = 500): { allowed: boolean; remainingMinor: number } {
  assertMinor("spentTodayMinor", spentTodayMinor);
  return { allowed: spentTodayMinor < capMinor, remainingMinor: Math.max(0, capMinor - spentTodayMinor) };
}

export function optOutGuard(suppressed: ReadonlySet<string>, contactId: string): boolean {
  return !suppressed.has(contactId);
}
