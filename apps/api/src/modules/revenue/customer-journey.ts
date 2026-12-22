import { randomUUID } from "node:crypto";
import { ValidationError } from "../../errors/app-error.js";
import { approvalRequired, blockedUnconfigured, deriveIdempotencyKey } from "../integrations/http-client.js";

/**
 * B-014 — Product/customer journey wired end-to-end in sandbox:
 *   product -> funnel -> checkout -> delivery -> support -> reconcile
 *
 * Ports are injected (Stripe checkout, GHL contact/opportunity, delivery,
 * support). With no ports injected each external step is an explicit blocked
 * state. `synthetic: true` runs are labelled synthetic in every record and
 * NEVER contribute to verified revenue (baseline stays USD 0).
 */
export type JourneyStep =
  | "product_defined"
  | "funnel_ready"
  | "checkout_created"
  | "paid_verified"
  | "delivered"
  | "support_opened"
  | "reconciled"
  | "blocked"
  | "failed";

export interface JourneyProduct {
  sku: string;
  name: string;
  priceCents: number;
  currency: string;
  stripePriceId?: string;
}

export interface JourneyPorts {
  createCheckout?: (input: {
    product: JourneyProduct; customerEmail: string; clientReferenceId: string; idempotencyKey: string;
  }) => Promise<{ sessionId: string; checkoutUrl: string; mode: "test" | "live" }>;
  verifyPayment?: (input: { sessionId: string }) => Promise<{
    paymentStatus: string | undefined; amountTotalCents: number | undefined;
  }>;
  syncCrm?: (input: {
    customerName: string; customerEmail: string; product: JourneyProduct; ownerApproved: boolean;
  }) => Promise<{ contactId: string; opportunityId: string }>;
  deliver?: (input: { product: JourneyProduct; customerEmail: string }) => Promise<{ deliveryRef: string }>;
  openSupport?: (input: { customerEmail: string; subject: string }) => Promise<{ ticketRef: string }>;
}

export interface CustomerJourney {
  id: string;
  workspaceId: string;
  synthetic: boolean;
  dataLabel: "synthetic_sandbox" | "live";
  product: JourneyProduct;
  customerName: string;
  customerEmail: string;
  step: JourneyStep;
  blockedReason: string | undefined;
  checkoutSessionId: string | undefined;
  checkoutUrl: string | undefined;
  checkoutMode: "test" | "live" | undefined;
  crmContactId: string | undefined;
  crmOpportunityId: string | undefined;
  deliveryRef: string | undefined;
  supportTicketRef: string | undefined;
  /** Verified paid amount; synthetic runs always report 0 verified revenue. */
  verifiedRevenueCents: number;
  history: Array<{ step: JourneyStep; atIso: string; detail: string }>;
  createdAt: string;
}

export class CustomerJourneyEngine {
  private readonly ports: JourneyPorts;
  private readonly store = new Map<string, CustomerJourney>();
  private readonly byKey = new Map<string, string>();

  public constructor(ports: JourneyPorts = {}) {
    this.ports = ports;
  }

  public start(input: {
    workspaceId: string;
    product: JourneyProduct;
    customerName: string;
    customerEmail: string;
    synthetic: boolean;
    idempotencyKey?: string;
  }): CustomerJourney {
    if (!input.workspaceId.trim() || !input.product.sku.trim() || !input.product.name.trim()) {
      throw new ValidationError("workspaceId, product.sku and product.name are required");
    }
    if (!Number.isInteger(input.product.priceCents) || input.product.priceCents < 1) {
      throw new ValidationError("product.priceCents must be a positive integer (verified offer price)");
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.customerEmail.trim())) {
      throw new ValidationError("customerEmail must be a valid email");
    }
    const key = deriveIdempotencyKey([input.idempotencyKey ?? "default",
      "journey", input.workspaceId, input.product.sku, input.customerEmail.trim().toLowerCase(),
      input.synthetic ? "synthetic" : "live",
    ]);
    const existingId = this.byKey.get(key);
    if (existingId) {
      const existing = this.store.get(existingId);
      if (existing) return existing;
    }
    const journey: CustomerJourney = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      synthetic: input.synthetic,
      dataLabel: input.synthetic ? "synthetic_sandbox" : "live",
      product: input.product,
      customerName: input.customerName.trim(),
      customerEmail: input.customerEmail.trim(),
      step: "product_defined",
      blockedReason: undefined,
      checkoutSessionId: undefined,
      checkoutUrl: undefined,
      checkoutMode: undefined,
      crmContactId: undefined,
      crmOpportunityId: undefined,
      deliveryRef: undefined,
      supportTicketRef: undefined,
      verifiedRevenueCents: 0,
      history: [],
      createdAt: new Date().toISOString(),
    };
    this.store.set(journey.id, journey);
    this.byKey.set(key, journey.id);
    this.record(journey, "product_defined", `product ${input.product.sku} (${journey.dataLabel})`);
    return journey;
  }

  public get(id: string): CustomerJourney {
    const journey = this.store.get(id);
    if (!journey) throw new ValidationError(`customer journey not found: ${id}`);
    return journey;
  }

  private record(journey: CustomerJourney, step: JourneyStep, detail: string): CustomerJourney {
    journey.step = step;
    journey.history.push({ step, atIso: new Date().toISOString(), detail });
    return journey;
  }

  private requireStep(journey: CustomerJourney, steps: JourneyStep[], action: string): void {
    if (!steps.includes(journey.step)) {
      throw new ValidationError(`cannot ${action} from step ${journey.step}; requires ${steps.join(" or ")}`);
    }
  }

  /** Funnel step: CRM sync when a port exists; explicit blocked otherwise (live only). */
  public async prepareFunnel(id: string, input: { ownerApproved: boolean }): Promise<CustomerJourney> {
    const journey = this.get(id);
    this.requireStep(journey, ["product_defined", "blocked"], "prepare funnel");
    if (journey.synthetic || !this.ports.syncCrm) {
      if (journey.synthetic) {
        return this.record(journey, "funnel_ready", "synthetic funnel (no CRM write; labelled synthetic_sandbox)");
      }
      journey.blockedReason = "GHL CRM port not configured";
      this.record(journey, "blocked", journey.blockedReason);
      throw blockedUnconfigured("Customer journey funnel (GHL)", ["GHL_API_KEY", "GHL_LOCATION_ID"]);
    }
    if (!input.ownerApproved) throw approvalRequired("CRM contact/opportunity sync");
    const crm = await this.ports.syncCrm({
      customerName: journey.customerName,
      customerEmail: journey.customerEmail,
      product: journey.product,
      ownerApproved: true,
    });
    journey.crmContactId = crm.contactId;
    journey.crmOpportunityId = crm.opportunityId;
    return this.record(journey, "funnel_ready", `CRM contact ${crm.contactId} opportunity ${crm.opportunityId}`);
  }

  public async createCheckout(id: string): Promise<CustomerJourney> {
    const journey = this.get(id);
    this.requireStep(journey, ["funnel_ready"], "create checkout");
    if (journey.synthetic || !this.ports.createCheckout) {
      if (journey.synthetic) {
        journey.checkoutSessionId = `synthetic_session_${journey.id}`;
        journey.checkoutMode = "test";
        return this.record(journey, "checkout_created", "synthetic checkout session (no Stripe call; labelled synthetic_sandbox)");
      }
      journey.blockedReason = "Stripe checkout port not configured";
      this.record(journey, "blocked", journey.blockedReason);
      throw blockedUnconfigured("Customer journey checkout (Stripe)", ["STRIPE_SECRET_KEY"]);
    }
    const session = await this.ports.createCheckout({
      product: journey.product,
      customerEmail: journey.customerEmail,
      clientReferenceId: journey.id,
      idempotencyKey: deriveIdempotencyKey(["journey.checkout", journey.id]),
    });
    if (!journey.synthetic && session.mode !== "live") {
      // A test-mode session on a live journey must never be treated as revenue.
      journey.checkoutSessionId = session.sessionId;
      journey.checkoutUrl = session.checkoutUrl;
      journey.checkoutMode = session.mode;
      return this.record(journey, "checkout_created", "test-mode checkout on live journey; revenue remains unverified USD 0");
    }
    journey.checkoutSessionId = session.sessionId;
    journey.checkoutUrl = session.checkoutUrl;
    journey.checkoutMode = session.mode;
    return this.record(journey, "checkout_created", `Stripe ${session.mode} session ${session.sessionId}`);
  }

  /** Payment is verified by provider read-back, never by redirect/synthetic flag. */
  public async verifyPayment(id: string): Promise<CustomerJourney> {
    const journey = this.get(id);
    this.requireStep(journey, ["checkout_created"], "verify payment");
    if (!journey.synthetic && (!this.ports.verifyPayment || !journey.checkoutSessionId || journey.checkoutMode !== "live")) {
      journey.blockedReason = "Live provider verification required";
      this.record(journey, "blocked", journey.blockedReason);
      throw blockedUnconfigured("Customer journey payment verification", ["LIVE_STRIPE_PAYMENT"]);
    }
    if (journey.synthetic) {
      journey.verifiedRevenueCents = 0;
      return this.record(
        journey, "paid_verified",
        journey.synthetic
          ? "synthetic payment marker; verified revenue stays USD 0"
          : "no payment verification port; verified revenue stays USD 0",
      );
    }
    const result = await this.ports.verifyPayment!({ sessionId: journey.checkoutSessionId! });
    if (result.paymentStatus !== "paid" || result.amountTotalCents !== journey.product.priceCents) {
      journey.blockedReason = `payment not verified (payment_status=${result.paymentStatus ?? "unknown"})`;
      this.record(journey, "blocked", journey.blockedReason);
      throw new ValidationError(journey.blockedReason);
    }
    journey.verifiedRevenueCents =
      journey.checkoutMode === "live" ? (result.amountTotalCents ?? 0) : 0;
    return this.record(journey, "paid_verified",
      `provider-verified paid; verifiedRevenueCents=${journey.verifiedRevenueCents}`);
  }

  public async deliver(id: string): Promise<CustomerJourney> {
    const journey = this.get(id);
    this.requireStep(journey, ["paid_verified"], "deliver");
    if (journey.synthetic || !this.ports.deliver) {
      if (journey.synthetic) {
        journey.deliveryRef = `synthetic_delivery_${journey.id}`;
        return this.record(journey, "delivered", "synthetic delivery (labelled synthetic_sandbox)");
      }
      journey.blockedReason = "delivery port not configured";
      this.record(journey, "blocked", journey.blockedReason);
      throw blockedUnconfigured("Customer journey delivery", ["DELIVERY_ADAPTER"]);
    }
    const result = await this.ports.deliver({ product: journey.product, customerEmail: journey.customerEmail });
    if (!result.deliveryRef.trim()) throw new ValidationError("delivery port returned no deliveryRef");
    journey.deliveryRef = result.deliveryRef;
    return this.record(journey, "delivered", `delivery ${result.deliveryRef}`);
  }

  public async openSupport(id: string, input: { subject: string }): Promise<CustomerJourney> {
    const journey = this.get(id);
    this.requireStep(journey, ["delivered"], "open support");
    if (!input.subject.trim()) throw new ValidationError("support subject is required");
    if (journey.synthetic || !this.ports.openSupport) {
      if (journey.synthetic) {
        journey.supportTicketRef = `synthetic_ticket_${journey.id}`;
        return this.record(journey, "support_opened", "synthetic support ticket (labelled synthetic_sandbox)");
      }
      journey.blockedReason = "support port not configured";
      this.record(journey, "blocked", journey.blockedReason);
      throw blockedUnconfigured("Customer journey support", ["SUPPORT_ADAPTER"]);
    }
    const result = await this.ports.openSupport({ customerEmail: journey.customerEmail, subject: input.subject.trim() });
    if (!result.ticketRef.trim()) throw new ValidationError("support port returned no ticketRef");
    journey.supportTicketRef = result.ticketRef;
    return this.record(journey, "support_opened", `support ticket ${result.ticketRef}`);
  }

  /** Reconcile: verified revenue vs product price; synthetic always USD 0. */
  public reconcile(id: string): CustomerJourney & {
    reconciliation: { expectedCents: number; verifiedCents: number; matches: boolean; dataLabel: string };
  } {
    const journey = this.get(id);
    this.requireStep(journey, ["support_opened", "delivered"], "reconcile");
    const verifiedCents = journey.synthetic ? 0 : journey.verifiedRevenueCents;
    this.record(journey, "reconciled",
      `expected=${journey.product.priceCents} verified=${verifiedCents} label=${journey.dataLabel}`);
    return Object.assign(journey, {
      reconciliation: {
        expectedCents: journey.product.priceCents,
        verifiedCents,
        matches: !journey.synthetic && verifiedCents === journey.product.priceCents,
        dataLabel: journey.dataLabel,
      },
    });
  }
}
