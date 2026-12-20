import { evaluateOrder, type OrderIntentDraft, type RiskContext, type RiskLimits } from "./risk.js";
import { QuantError, fingerprint, type Quote } from "./types.js";

/**
 * NEXUS order intents: idempotency keys, explicit state machine, partial
 * fills, reconciliation, duplicate prevention. Paper broker simulates fills
 * from supplied quotes (labelled simulated). Real broker adapters (e.g.
 * Alpaca) implement BrokerAdapter; without legitimate configuration they
 * report not_configured and refuse — connections are never fabricated.
 */

export type OrderState =
  | "draft"
  | "risk_approved"
  | "risk_rejected"
  | "submitted"
  | "partially_filled"
  | "filled"
  | "cancelled"
  | "rejected"
  | "expired";

const TRANSITIONS: Record<OrderState, OrderState[]> = {
  draft: ["risk_approved", "risk_rejected", "cancelled"],
  risk_approved: ["submitted", "cancelled", "expired"],
  risk_rejected: [],
  submitted: ["partially_filled", "filled", "cancelled", "rejected", "expired"],
  partially_filled: ["partially_filled", "filled", "cancelled", "expired"],
  filled: [],
  cancelled: [],
  rejected: [],
  expired: [],
};

export interface OrderIntent {
  id: string;
  idempotencyKey: string;
  draft: OrderIntentDraft;
  state: OrderState;
  filledQuantity: number;
  averageFillPrice: number;
  riskRejections: string[];
  createdAt: string;
  updatedAt: string;
  brokerOrderId?: string;
  simulated: boolean;
}

export interface BrokerAdapter {
  name: string;
  status(): "configured" | "not_configured";
  submit(intent: OrderIntent): Promise<{ brokerOrderId: string }>;
  cancel(brokerOrderId: string): Promise<void>;
}

/** Honest unconfigured adapter: reports not_configured, refuses to submit. */
export class NotConfiguredBroker implements BrokerAdapter {
  public readonly name: string;
  public constructor(name = "alpaca") {
    this.name = name;
  }
  public status(): "not_configured" {
    return "not_configured";
  }
  public async submit(): Promise<{ brokerOrderId: string }> {
    throw new QuantError("BROKER_NOT_CONFIGURED", `${this.name} broker is not configured; no order sent`);
  }
  public async cancel(): Promise<void> {
    throw new QuantError("BROKER_NOT_CONFIGURED", `${this.name} broker is not configured`);
  }
}

export class OrderIntentService {
  private readonly byIdempotencyKey = new Map<string, OrderIntent>();
  private readonly byId = new Map<string, OrderIntent>();
  private sequence = 0;

  /**
   * Create + risk-check an intent. Same idempotency key returns the SAME
   * intent (duplicate prevention) — a second order is never created.
   */
  public createIntent(input: {
    idempotencyKey: string;
    draft: OrderIntentDraft;
    limits: RiskLimits;
    riskContext: RiskContext;
    now?: Date;
  }): { intent: OrderIntent; duplicate: boolean } {
    if (!input.idempotencyKey.trim()) throw new QuantError("IDEMPOTENCY_KEY", "idempotencyKey required");
    const existing = this.byIdempotencyKey.get(input.idempotencyKey);
    if (existing) return { intent: existing, duplicate: true };

    const now = (input.now ?? new Date()).toISOString();
    const decision = evaluateOrder(input.draft, input.limits, input.riskContext);
    this.sequence += 1;
    const intent: OrderIntent = {
      id: `qi_${fingerprint(input.idempotencyKey)}_${this.sequence}`,
      idempotencyKey: input.idempotencyKey,
      draft: input.draft,
      state: decision.approved ? "risk_approved" : "risk_rejected",
      filledQuantity: 0,
      averageFillPrice: 0,
      riskRejections: decision.rejections,
      createdAt: now,
      updatedAt: now,
      simulated: input.draft.mode !== "restricted_live",
    };
    this.byIdempotencyKey.set(input.idempotencyKey, intent);
    this.byId.set(intent.id, intent);
    return { intent, duplicate: false };
  }

  public get(id: string): OrderIntent {
    const intent = this.byId.get(id);
    if (!intent) throw new QuantError("ORDER_NOT_FOUND", id);
    return intent;
  }

  public list(): OrderIntent[] {
    return [...this.byId.values()];
  }

  private transition(intent: OrderIntent, next: OrderState, now: Date): void {
    if (!TRANSITIONS[intent.state].includes(next)) {
      throw new QuantError("ORDER_STATE", `illegal transition ${intent.state} -> ${next}`);
    }
    intent.state = next;
    intent.updatedAt = now.toISOString();
  }

  public markSubmitted(id: string, brokerOrderId: string, now = new Date()): OrderIntent {
    const intent = this.get(id);
    this.transition(intent, "submitted", now);
    intent.brokerOrderId = brokerOrderId;
    return intent;
  }

  /** Record a (possibly partial) fill. Overfills are rejected. */
  public recordFill(id: string, quantity: number, price: number, now = new Date()): OrderIntent {
    const intent = this.get(id);
    if (!(quantity > 0) || !(price > 0)) throw new QuantError("FILL_INPUT", "quantity/price must be > 0");
    const newFilled = intent.filledQuantity + quantity;
    if (newFilled > intent.draft.quantity) {
      throw new QuantError("OVERFILL", `fill ${newFilled} exceeds order ${intent.draft.quantity}`);
    }
    intent.averageFillPrice =
      (intent.averageFillPrice * intent.filledQuantity + price * quantity) / newFilled;
    intent.filledQuantity = newFilled;
    this.transition(intent, newFilled === intent.draft.quantity ? "filled" : "partially_filled", now);
    return intent;
  }

  public cancel(id: string, now = new Date()): OrderIntent {
    const intent = this.get(id);
    this.transition(intent, "cancelled", now);
    return intent;
  }

  /**
   * Reconcile local intents against broker-reported states. Mismatches are
   * reported, never silently overwritten.
   */
  public reconcile(brokerStates: ReadonlyArray<{ brokerOrderId: string; state: OrderState; filledQuantity: number }>): {
    matched: string[];
    mismatched: Array<{ intentId: string; local: OrderState; broker: OrderState }>;
    unknownBrokerOrders: string[];
  } {
    const matched: string[] = [];
    const mismatched: Array<{ intentId: string; local: OrderState; broker: OrderState }> = [];
    const unknownBrokerOrders: string[] = [];
    for (const bs of brokerStates) {
      const intent = this.list().find((i) => i.brokerOrderId === bs.brokerOrderId);
      if (!intent) {
        unknownBrokerOrders.push(bs.brokerOrderId);
      } else if (intent.state === bs.state && intent.filledQuantity === bs.filledQuantity) {
        matched.push(intent.id);
      } else {
        mismatched.push({ intentId: intent.id, local: intent.state, broker: bs.state });
      }
    }
    return { matched, mismatched, unknownBrokerOrders };
  }
}

/**
 * Paper broker: simulated fills from a supplied quote. Fill price crosses
 * the spread (buy at ask, sell at bid) plus optional slippage; quantity may
 * be capped by available volume for partial fills. Clearly simulated.
 */
export class PaperBroker implements BrokerAdapter {
  public readonly name = "paper";
  private readonly quotes: Map<string, Quote>;
  private readonly maxFillQuantity: number | undefined;
  private counter = 0;

  public constructor(quotes: Quote[], maxFillQuantity?: number) {
    this.quotes = new Map(quotes.map((q) => [q.symbol, q]));
    this.maxFillQuantity = maxFillQuantity;
  }

  public status(): "configured" {
    return "configured";
  }

  public async submit(intent: OrderIntent): Promise<{ brokerOrderId: string }> {
    if (intent.draft.mode === "restricted_live") {
      throw new QuantError("PAPER_BROKER_LIVE", "paper broker refuses restricted_live intents");
    }
    this.counter += 1;
    return { brokerOrderId: `paper_${this.counter}` };
  }

  public async cancel(): Promise<void> {
    // Paper orders are local; cancellation is a state transition on the intent.
  }

  /** Simulate execution; returns fill quantity/price or throws if no quote. */
  public simulateFill(intent: OrderIntent): { quantity: number; price: number; simulated: true } {
    const quote = this.quotes.get(intent.draft.symbol);
    if (!quote) throw new QuantError("NO_QUOTE", `no paper quote for ${intent.draft.symbol}; fill not fabricated`);
    const remaining = intent.draft.quantity - intent.filledQuantity;
    const quantity = this.maxFillQuantity !== undefined ? Math.min(remaining, this.maxFillQuantity) : remaining;
    const price = intent.draft.side === "buy" ? quote.ask : quote.bid;
    return { quantity, price, simulated: true };
  }
}
