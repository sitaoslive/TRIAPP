import { createHmac, timingSafeEqual } from "node:crypto";
import { ConflictError, ValidationError } from "../../errors/app-error.js";
import { stripeModeFromKey } from "../integrations/stripe-checkout.js";
import {
  assertCurrency,
  assertMinorInteger,
  assertNonEmpty,
  cloneRecord,
  sequentialIdGenerator,
  systemClock,
  type EngineClock,
  type IdGenerator,
  type Money,
} from "./types.js";

/**
 * Layer 12 — own-storefront sandbox: Stripe test-mode-SHAPED end-to-end flow
 * over a mock transport. No network, no real processor, no real secrets:
 * the webhook signing secret must be an obviously-fake test fixture string,
 * and live mode (explicit mode:"live" or a live-shaped processor key, via
 * the existing stripeModeFromKey) is blocked before the transport is
 * touched — credentials + owner approval would still not suffice here,
 * because no live transport is wired in this module.
 *
 * Semantics mirrored from the authoritative paths (commerce ledger /
 * stripe-checkout / commercial-pilot-harness), not re-invented:
 * exact amount/currency verification, signed-webhook HMAC-SHA256 with a
 * replay window, event + idempotency-key deduplication, ambiguous POST =>
 * reconciliation_required with no blind retry, refund revokes entitlement,
 * chargeback suspends it. All money is integer minor units, labeled
 * sandbox; real revenue baseline stays USD 0 (production NO-GO).
 */

export const STOREFRONT_SANDBOX_REVENUE_KIND = "sandbox_simulated_never_real" as const;
const REAL_REVENUE_BASELINE_MINOR = 0;

/** Thrown by a transport when the POST outcome is unknown (may have landed). */
export class AmbiguousTransportError extends Error {
  public readonly ambiguous = true;
  public constructor(message = "transport outcome unknown (ambiguous)") {
    super(message);
    this.name = "AmbiguousTransportError";
  }
}

export interface CheckoutTransportRequest {
  orderId: string;
  productId: string;
  amount: Money;
  idempotencyKey: string;
}

export interface StorefrontTransport {
  createCheckoutSession(
    request: CheckoutTransportRequest,
  ): Promise<{ sessionId: string; checkoutUrl: string }>;
}

/** In-memory mock transport with injectable ambiguity; counts every call. */
export class MockStorefrontTransport implements StorefrontTransport {
  public calls = 0;
  public behavior: "ok" | "ambiguous" = "ok";
  private readonly ids: IdGenerator;

  public constructor(options?: { ids?: IdGenerator; behavior?: "ok" | "ambiguous" }) {
    this.ids = options?.ids ?? sequentialIdGenerator();
    this.behavior = options?.behavior ?? "ok";
  }

  public async createCheckoutSession(
    request: CheckoutTransportRequest,
  ): Promise<{ sessionId: string; checkoutUrl: string }> {
    this.calls += 1;
    if (this.behavior === "ambiguous") {
      throw new AmbiguousTransportError(
        `checkout POST for order ${request.orderId} timed out; outcome unknown`,
      );
    }
    const sessionId = this.ids.next("cs_test_sandbox");
    return { sessionId, checkoutUrl: `https://checkout.invalid/test/${sessionId}` };
  }
}

export type SandboxOrderState =
  | "pending_payment"
  | "paid"
  | "partially_refunded"
  | "refunded"
  | "chargeback"
  | "reconciliation_required";

export interface SandboxOrder {
  orderId: string;
  customerRef: string;
  productId: string;
  amount: Money;
  state: SandboxOrderState;
  sessionId: string | null;
  refundedMinor: number;
  revenueKind: typeof STOREFRONT_SANDBOX_REVENUE_KIND;
}

export interface SandboxEntitlement {
  entitlementId: string;
  orderId: string;
  customerRef: string;
  productId: string;
  status: "active" | "revoked" | "suspended_chargeback";
  revenueKind: typeof STOREFRONT_SANDBOX_REVENUE_KIND;
}

export type CheckoutResult =
  | {
      state: "session_created" | "deduplicated";
      order: SandboxOrder;
      sessionId: string;
      checkoutUrl: string;
      transportTouched: boolean;
      revenueKind: typeof STOREFRONT_SANDBOX_REVENUE_KIND;
      realRevenueBaselineMinor: number;
    }
  | {
      state: "reconciliation_required";
      order: SandboxOrder;
      reason: string;
      retryPolicy: "never_retry_new_key_reconcile_first";
      transportTouched: boolean;
      revenueKind: typeof STOREFRONT_SANDBOX_REVENUE_KIND;
      realRevenueBaselineMinor: number;
    }
  | {
      state: "blocked_live";
      reason: string;
      transportTouched: false;
      revenueKind: typeof STOREFRONT_SANDBOX_REVENUE_KIND;
      realRevenueBaselineMinor: number;
    };

export interface SandboxWebhookEvent {
  eventId: string;
  type: "checkout.session.completed" | "charge.refunded" | "charge.dispute.created";
  sessionId: string;
  amountMinor: number;
  currency: string;
  livemode: boolean;
}

export interface WebhookResult {
  state: "processed" | "deduplicated" | "blocked_live";
  eventId: string;
  order: SandboxOrder | null;
  entitlement: SandboxEntitlement | null;
  revenueKind: typeof STOREFRONT_SANDBOX_REVENUE_KIND;
  realRevenueBaselineMinor: number;
}

export interface StorefrontSandboxOptions {
  mode?: "test" | "live";
  /** Only its shape is inspected (stripeModeFromKey); never stored or sent. */
  processorKey?: string;
  ownerApprovedLive?: boolean;
  /** Must be an obviously-fake fixture (contains fake/test/fixture). */
  webhookSecretFixture: string;
  transport?: StorefrontTransport;
  clock?: EngineClock;
  ids?: IdGenerator;
  replayWindowSeconds?: number;
  downloadTtlSeconds?: number;
}

function hmacHex(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  if (!/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b)) return false;
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/** Stripe-shaped signature header: `t=<epochSeconds>,v1=<hmac(t.payload)>`. */
export function signSandboxWebhook(
  payload: string,
  secretFixture: string,
  timestampEpochSeconds: number,
): string {
  return `t=${timestampEpochSeconds},v1=${hmacHex(secretFixture, `${timestampEpochSeconds}.${payload}`)}`;
}

export class StorefrontSandbox {
  private readonly liveBlockedReason: string | null;
  private readonly webhookSecretFixture: string;
  private readonly transport: StorefrontTransport;
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;
  private readonly replayWindowSeconds: number;
  private readonly downloadTtlSeconds: number;

  private readonly orders = new Map<string, SandboxOrder>();
  private readonly orderIdBySession = new Map<string, string>();
  private readonly orderIdByIdempotencyKey = new Map<string, string>();
  private readonly checkoutFingerprintByKey = new Map<string, string>();
  private readonly checkoutUrlByOrder = new Map<string, string>();
  private readonly entitlements = new Map<string, SandboxEntitlement>();
  private readonly entitlementIdByOrder = new Map<string, string>();
  private readonly processedEventIds = new Set<string>();
  private readonly processedWebhookKeys = new Set<string>();

  public constructor(options: StorefrontSandboxOptions) {
    const secret = options.webhookSecretFixture ?? "";
    if (secret.length < 16 || !/fake|test|fixture/i.test(secret)) {
      throw new ValidationError(
        "webhookSecretFixture must be an obviously-fake test fixture string (>=16 chars, containing fake/test/fixture); real secrets are refused in the sandbox",
      );
    }
    this.webhookSecretFixture = secret;
    this.transport = options.transport ?? new MockStorefrontTransport();
    this.clock = options.clock ?? systemClock;
    this.ids = options.ids ?? sequentialIdGenerator();
    this.replayWindowSeconds = options.replayWindowSeconds ?? 300;
    this.downloadTtlSeconds = options.downloadTtlSeconds ?? 3600;
    if (!Number.isInteger(this.replayWindowSeconds) || this.replayWindowSeconds <= 0) {
      throw new ValidationError("replayWindowSeconds must be a positive integer");
    }
    if (!Number.isInteger(this.downloadTtlSeconds) || this.downloadTtlSeconds <= 0) {
      throw new ValidationError("downloadTtlSeconds must be a positive integer");
    }

    const keyMode = stripeModeFromKey(options.processorKey);
    if (options.mode === "live" || keyMode === "live") {
      const gates = ["live mode is blocked in the storefront sandbox"];
      if (!options.ownerApprovedLive) gates.push("owner approval for live mode not granted");
      gates.push("no live transport is wired here (approval + credentials are necessary, not sufficient)");
      this.liveBlockedReason = gates.join("; ");
    } else if (options.processorKey !== undefined && keyMode === "unconfigured") {
      this.liveBlockedReason =
        "unrecognized processor key shape blocked fail-closed (only test-shaped keys are accepted in the sandbox)";
    } else {
      this.liveBlockedReason = null;
    }
  }

  public async createCheckout(input: {
    orderId: string;
    customerRef: string;
    productId: string;
    amount: Money;
    idempotencyKey: string;
  }): Promise<CheckoutResult> {
    const base = {
      revenueKind: STOREFRONT_SANDBOX_REVENUE_KIND,
      realRevenueBaselineMinor: REAL_REVENUE_BASELINE_MINOR,
    } as const;
    if (this.liveBlockedReason !== null) {
      return { ...base, state: "blocked_live", reason: this.liveBlockedReason, transportTouched: false };
    }
    const orderId = assertNonEmpty(input.orderId, "orderId");
    const customerRef = assertNonEmpty(input.customerRef, "customerRef");
    const productId = assertNonEmpty(input.productId, "productId");
    const idempotencyKey = assertNonEmpty(input.idempotencyKey, "idempotencyKey");
    assertMinorInteger(input.amount.amountMinor, "amount.amountMinor");
    if (input.amount.amountMinor <= 0) {
      throw new ValidationError("amount.amountMinor must be > 0 minor units");
    }
    const amount: Money = {
      amountMinor: input.amount.amountMinor,
      currency: assertCurrency(input.amount.currency, "amount.currency"),
    };
    const fingerprint = [orderId, customerRef, productId, amount.amountMinor, amount.currency].join("|");

    const priorOrderId = this.orderIdByIdempotencyKey.get(idempotencyKey);
    if (priorOrderId !== undefined) {
      if (this.checkoutFingerprintByKey.get(idempotencyKey) !== fingerprint) {
        throw new ConflictError(
          `idempotency key ${idempotencyKey} was already used with a different checkout payload`,
        );
      }
      const order = this.requireOrder(priorOrderId);
      if (order.state === "reconciliation_required") {
        return {
          ...base,
          state: "reconciliation_required",
          order: cloneRecord(order),
          reason: "prior checkout POST outcome is ambiguous; reconcile before any retry",
          retryPolicy: "never_retry_new_key_reconcile_first",
          transportTouched: false,
        };
      }
      return {
        ...base,
        state: "deduplicated",
        order: cloneRecord(order),
        sessionId: order.sessionId!,
        checkoutUrl: this.checkoutUrlByOrder.get(orderId)!,
        transportTouched: false,
      };
    }

    const existingOrder = this.orders.get(orderId);
    if (existingOrder?.state === "reconciliation_required") {
      // A new key for the same order while ambiguous is a blind retry: refuse.
      return {
        ...base,
        state: "reconciliation_required",
        order: cloneRecord(existingOrder),
        reason: "order has an ambiguous checkout POST; a new idempotency key would be a blind retry",
        retryPolicy: "never_retry_new_key_reconcile_first",
        transportTouched: false,
      };
    }
    if (existingOrder) {
      throw new ConflictError(`order ${orderId} already exists in state ${existingOrder.state}`);
    }

    const order: SandboxOrder = {
      orderId,
      customerRef,
      productId,
      amount,
      state: "pending_payment",
      sessionId: null,
      refundedMinor: 0,
      revenueKind: STOREFRONT_SANDBOX_REVENUE_KIND,
    };
    this.orders.set(orderId, order);
    this.orderIdByIdempotencyKey.set(idempotencyKey, orderId);
    this.checkoutFingerprintByKey.set(idempotencyKey, fingerprint);

    try {
      const session = await this.transport.createCheckoutSession({
        orderId,
        productId,
        amount,
        idempotencyKey,
      });
      order.sessionId = session.sessionId;
      this.orderIdBySession.set(session.sessionId, orderId);
      this.checkoutUrlByOrder.set(orderId, session.checkoutUrl);
      return {
        ...base,
        state: "session_created",
        order: cloneRecord(order),
        sessionId: session.sessionId,
        checkoutUrl: session.checkoutUrl,
        transportTouched: true,
      };
    } catch (error) {
      if (error instanceof AmbiguousTransportError || (error as { ambiguous?: unknown })?.ambiguous === true) {
        order.state = "reconciliation_required";
        return {
          ...base,
          state: "reconciliation_required",
          order: cloneRecord(order),
          reason: error instanceof Error ? error.message : "ambiguous transport outcome",
          retryPolicy: "never_retry_new_key_reconcile_first",
          transportTouched: true,
        };
      }
      throw error;
    }
  }

  /** Sign a payload with the fixture secret (test helper; sandbox only). */
  public signWebhook(payload: string, atEpochSeconds?: number): string {
    const t = atEpochSeconds ?? Math.floor(this.clock.now().getTime() / 1000);
    return signSandboxWebhook(payload, this.webhookSecretFixture, t);
  }

  /**
   * Verify + process a signed webhook. Bad signature, stale timestamp
   * (replay window), live-mode events, and amount/currency mismatches are
   * rejected before any state change; replays dedupe by event id and by
   * caller idempotency key.
   */
  public handleWebhook(input: {
    payload: string;
    signatureHeader: string;
    idempotencyKey?: string;
    now?: Date;
  }): WebhookResult {
    const base = {
      revenueKind: STOREFRONT_SANDBOX_REVENUE_KIND,
      realRevenueBaselineMinor: REAL_REVENUE_BASELINE_MINOR,
    } as const;

    const match = /^t=(\d+),v1=([0-9a-f]+)$/i.exec(input.signatureHeader.trim());
    if (!match) throw new ValidationError("webhook signature header must be t=<epoch>,v1=<hex hmac>");
    const timestamp = Number(match[1]);
    const expected = hmacHex(this.webhookSecretFixture, `${timestamp}.${input.payload}`);
    if (!safeEqualHex(match[2]!, expected)) {
      throw new ConflictError("webhook signature verification failed; event rejected, no state changed");
    }
    const nowSeconds = Math.floor((input.now ?? this.clock.now()).getTime() / 1000);
    if (Math.abs(nowSeconds - timestamp) > this.replayWindowSeconds) {
      throw new ConflictError(
        `webhook timestamp outside replay window (${this.replayWindowSeconds}s); event rejected as possible replay`,
      );
    }

    let event: SandboxWebhookEvent;
    try {
      event = JSON.parse(input.payload) as SandboxWebhookEvent;
    } catch {
      throw new ValidationError("webhook payload is not valid JSON");
    }
    assertNonEmpty(event.eventId ?? "", "event.eventId");
    assertNonEmpty(event.sessionId ?? "", "event.sessionId");

    if (event.livemode === true || this.liveBlockedReason !== null) {
      return { ...base, state: "blocked_live", eventId: event.eventId, order: null, entitlement: null };
    }

    const orderId = this.orderIdBySession.get(event.sessionId);
    if (orderId === undefined) {
      throw new ConflictError(`webhook references unknown sandbox session ${event.sessionId}`);
    }
    const order = this.requireOrder(orderId);

    const webhookKey = input.idempotencyKey?.trim();
    if (
      this.processedEventIds.has(event.eventId) ||
      (webhookKey !== undefined && webhookKey !== "" && this.processedWebhookKeys.has(webhookKey))
    ) {
      return {
        ...base,
        state: "deduplicated",
        eventId: event.eventId,
        order: cloneRecord(order),
        entitlement: this.entitlementForOrder(orderId),
      };
    }

    assertMinorInteger(event.amountMinor, "event.amountMinor");
    if (assertCurrency(event.currency, "event.currency") !== order.amount.currency) {
      throw new ConflictError(
        `webhook currency mismatch: ${event.currency} != order currency ${order.amount.currency}`,
      );
    }

    let entitlement: SandboxEntitlement | null = this.rawEntitlementForOrder(orderId);
    switch (event.type) {
      case "checkout.session.completed": {
        if (event.amountMinor !== order.amount.amountMinor) {
          throw new ConflictError(
            `webhook amount mismatch: ${event.amountMinor} != order amount ${order.amount.amountMinor} minor units`,
          );
        }
        if (order.state === "reconciliation_required") {
          throw new ConflictError(
            "order is reconciliation_required; signed webhook alone does not clear ambiguity without readback reconciliation",
          );
        }
        if (order.state === "pending_payment") {
          order.state = "paid";
          entitlement = {
            entitlementId: this.ids.next("ent_sandbox"),
            orderId,
            customerRef: order.customerRef,
            productId: order.productId,
            status: "active",
            revenueKind: STOREFRONT_SANDBOX_REVENUE_KIND,
          };
          this.entitlements.set(entitlement.entitlementId, entitlement);
          this.entitlementIdByOrder.set(orderId, entitlement.entitlementId);
        }
        // Already-paid under a new event id: fall through as processed no-op
        // (never a second entitlement / second revenue count).
        break;
      }
      case "charge.refunded": {
        if (order.state !== "paid" && order.state !== "partially_refunded") {
          throw new ConflictError(`cannot refund order in state ${order.state}`);
        }
        if (event.amountMinor <= 0 || order.refundedMinor + event.amountMinor > order.amount.amountMinor) {
          throw new ConflictError(
            `cumulative refund ${order.refundedMinor + event.amountMinor} exceeds paid ${order.amount.amountMinor} minor units`,
          );
        }
        order.refundedMinor += event.amountMinor;
        if (order.refundedMinor === order.amount.amountMinor) {
          order.state = "refunded";
          if (entitlement) entitlement.status = "revoked";
        } else {
          order.state = "partially_refunded";
        }
        break;
      }
      case "charge.dispute.created": {
        if (order.state !== "paid" && order.state !== "partially_refunded") {
          throw new ConflictError(`cannot dispute order in state ${order.state}`);
        }
        order.state = "chargeback";
        if (entitlement) entitlement.status = "suspended_chargeback";
        break;
      }
      default:
        throw new ValidationError(`unsupported sandbox webhook type: ${String(event.type)}`);
    }

    this.processedEventIds.add(event.eventId);
    if (webhookKey) this.processedWebhookKeys.add(webhookKey);
    return {
      ...base,
      state: "processed",
      eventId: event.eventId,
      order: cloneRecord(order),
      entitlement: entitlement ? cloneRecord(entitlement) : null,
    };
  }

  /** Issue an expiring signed download token for an ACTIVE entitlement only. */
  public issueDownloadToken(entitlementId: string, now?: Date): { token: string; expiresAt: string } {
    const entitlement = this.entitlements.get(entitlementId);
    if (!entitlement) throw new ValidationError(`unknown entitlement: ${entitlementId}`);
    if (entitlement.status !== "active") {
      throw new ConflictError(`entitlement ${entitlementId} is ${entitlement.status}; download token refused`);
    }
    const expiresAtSeconds =
      Math.floor((now ?? this.clock.now()).getTime() / 1000) + this.downloadTtlSeconds;
    const body = Buffer.from(
      JSON.stringify({ ent: entitlementId, exp: expiresAtSeconds, nonce: this.ids.next("dl") }),
      "utf8",
    ).toString("base64url");
    const signature = hmacHex(this.webhookSecretFixture, `download.${body}`);
    return {
      token: `${body}.${signature}`,
      expiresAt: new Date(expiresAtSeconds * 1000).toISOString(),
    };
  }

  public verifyDownloadToken(
    token: string,
    now?: Date,
  ):
    | { ok: true; entitlementId: string; productId: string }
    | { ok: false; reason: "malformed" | "bad_signature" | "expired" | "entitlement_not_active" } {
    const parts = token.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };
    const [body, signature] = parts as [string, string];
    if (!safeEqualHex(signature, hmacHex(this.webhookSecretFixture, `download.${body}`))) {
      return { ok: false, reason: "bad_signature" };
    }
    let parsed: { ent?: unknown; exp?: unknown };
    try {
      parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as typeof parsed;
    } catch {
      return { ok: false, reason: "malformed" };
    }
    if (typeof parsed.ent !== "string" || typeof parsed.exp !== "number") {
      return { ok: false, reason: "malformed" };
    }
    const nowSeconds = Math.floor((now ?? this.clock.now()).getTime() / 1000);
    if (nowSeconds >= parsed.exp) return { ok: false, reason: "expired" };
    const entitlement = this.entitlements.get(parsed.ent);
    if (!entitlement || entitlement.status !== "active") {
      return { ok: false, reason: "entitlement_not_active" };
    }
    return { ok: true, entitlementId: entitlement.entitlementId, productId: entitlement.productId };
  }

  public getOrder(orderId: string): SandboxOrder | null {
    const order = this.orders.get(orderId);
    return order ? cloneRecord(order) : null;
  }

  public getEntitlement(entitlementId: string): SandboxEntitlement | null {
    const entitlement = this.entitlements.get(entitlementId);
    return entitlement ? cloneRecord(entitlement) : null;
  }

  /** Sandbox net (paid - refunded, chargebacks excluded) per currency. */
  public sandboxSummary(): {
    netSandboxMinorByCurrency: Record<string, number>;
    orderCount: number;
    revenueKind: typeof STOREFRONT_SANDBOX_REVENUE_KIND;
    realRevenueBaselineMinor: number;
  } {
    const net: Record<string, number> = {};
    for (const order of this.orders.values()) {
      if (order.state === "paid" || order.state === "partially_refunded" || order.state === "refunded") {
        net[order.amount.currency] =
          (net[order.amount.currency] ?? 0) + order.amount.amountMinor - order.refundedMinor;
      }
    }
    return {
      netSandboxMinorByCurrency: net,
      orderCount: this.orders.size,
      revenueKind: STOREFRONT_SANDBOX_REVENUE_KIND,
      realRevenueBaselineMinor: REAL_REVENUE_BASELINE_MINOR,
    };
  }

  private requireOrder(orderId: string): SandboxOrder {
    const order = this.orders.get(orderId);
    if (!order) throw new ValidationError(`unknown sandbox order: ${orderId}`);
    return order;
  }

  private rawEntitlementForOrder(orderId: string): SandboxEntitlement | null {
    const id = this.entitlementIdByOrder.get(orderId);
    if (id === undefined) return null;
    return this.entitlements.get(id) ?? null;
  }

  private entitlementForOrder(orderId: string): SandboxEntitlement | null {
    const entitlement = this.rawEntitlementForOrder(orderId);
    return entitlement ? cloneRecord(entitlement) : null;
  }
}
