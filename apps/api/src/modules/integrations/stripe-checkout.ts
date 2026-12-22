import { AppError, ValidationError } from "../../errors/app-error.js";
import {
  blockedUnconfigured,
  deriveIdempotencyKey,
  normalizeBaseUrl,
  requireNonEmpty,
  resilientFetch,
  type CostAttributionHook,
} from "./http-client.js";

/**
 * B-011 — Stripe Checkout initiation, test-mode capable, fail-closed.
 *
 *  - Mode is derived from the key prefix: sk_test_/rk_test_ => "test",
 *    sk_live_/rk_live_ => "live". Live initiation additionally requires
 *    explicit owner approval AND allowLive=true in config; otherwise it is
 *    blocked before any network call (no live charge from sandbox work).
 *  - Success/cancel URLs come from config/env (STRIPE_CHECKOUT_SUCCESS_URL /
 *    STRIPE_CHECKOUT_CANCEL_URL) unless overridden per call; missing URLs
 *    block initiation instead of inventing a redirect.
 *  - Every session creation sends a deterministic Idempotency-Key so retries
 *    cannot create duplicate sessions for the same order.
 *  - Amounts are never trusted from the client: callers pass a verified
 *    Stripe Price id, or price_data built from the authoritative offer
 *    registry (unitAmountCents + currency) — validated here for sanity.
 */
export type StripeMode = "test" | "live" | "unconfigured";

/**
 * P0-05 ambiguous outcome: the checkout-session POST may or may not have
 * been processed by Stripe (network failure / 5xx / idempotency-in-progress
 * after retries). Callers must NOT blind-retry with a new idempotency key;
 * reconcile first (same key replay is Stripe-idempotent, or read back the
 * session / await the signed webhook) before any new charge attempt.
 */
export class StripeAmbiguousOutcomeError extends AppError {
  public readonly ambiguous = true;
  public readonly reconciliationRequired = true;
  public readonly idempotencyKey: string;
  public readonly clientReferenceId: string;
  public constructor(input: { idempotencyKey: string; clientReferenceId: string; cause: unknown }) {
    super({
      code: "SERVICE_UNAVAILABLE",
      statusCode: 502,
      message:
        "Stripe checkout outcome unknown (ambiguous): do not blind-retry; reconcile via readback/signed webhook or replay with the SAME idempotency key",
      details: {
        ambiguous: true,
        reconciliationRequired: true,
        retryPolicy: "never_blind_retry_new_key_readback_first",
        idempotencyKey: input.idempotencyKey,
        clientReferenceId: input.clientReferenceId,
      },
      cause: input.cause,
    });
    this.idempotencyKey = input.idempotencyKey;
    this.clientReferenceId = input.clientReferenceId;
  }
}

export interface StripeCheckoutConfig {
  baseUrl?: string;
  secretKey?: string;
  successUrl?: string;
  cancelUrl?: string;
  /** Must be true (and ownerApproved per call) before a live key is used. */
  allowLive?: boolean;
  timeoutMs?: number;
  maxAttempts?: number;
  backoffBaseMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  onCostAttribution?: CostAttributionHook;
}

export interface CheckoutLineItemPrice { stripePriceId: string; quantity?: number }
export interface CheckoutLineItemAmount {
  productName: string; unitAmountCents: number; currency: string; quantity?: number;
}

export function stripeModeFromKey(secretKey: string | undefined): StripeMode {
  const key = secretKey?.trim();
  if (!key) return "unconfigured";
  if (key.startsWith("sk_test_") || key.startsWith("rk_test_")) return "test";
  if (key.startsWith("sk_live_") || key.startsWith("rk_live_")) return "live";
  return "unconfigured";
}

function requireHttpsOrLocalhost(url: string, field: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ValidationError(`${field} must be a valid URL`);
  }
  const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !local) {
    throw new ValidationError(`${field} must use https:// (http allowed only for localhost)`);
  }
  return url;
}

export class StripeCheckoutAdapter {
  private readonly baseUrl: string;
  private readonly secretKey: string | undefined;
  private readonly cfg: StripeCheckoutConfig;

  public constructor(config: StripeCheckoutConfig = {}) {
    this.cfg = config;
    this.baseUrl = normalizeBaseUrl(config.baseUrl ?? "https://api.stripe.com/v1", "Stripe");
    this.secretKey = config.secretKey?.trim() || undefined;
  }

  public mode(): StripeMode {
    return stripeModeFromKey(this.secretKey);
  }

  public isConfigured(): boolean {
    return this.mode() !== "unconfigured";
  }

  public getHealth(): { id: string; configured: boolean; mode: StripeMode; healthState: "unverified" | "authentication_required"; detail: string } {
    const mode = this.mode();
    return {
      id: "stripe_checkout",
      configured: mode !== "unconfigured",
      mode,
      healthState: mode === "unconfigured" ? "authentication_required" : "unverified",
      detail:
        mode === "unconfigured"
          ? "Blocked: STRIPE_SECRET_KEY missing or unrecognised prefix (fail-closed)"
          : mode === "test"
            ? "Stripe test-mode key present; no live charge possible with this key"
            : this.cfg.allowLive
              ? "Stripe live key present and live initiation enabled; per-call owner approval still required"
              : "Stripe live key present but live initiation disabled (allowLive=false)",
    };
  }

  private requireUsableKey(
    ownerApproved: boolean,
    readOnly = false,
  ): { secretKey: string; mode: "test" | "live" } {
    const mode = this.mode();
    if (mode === "unconfigured" || !this.secretKey) {
      throw blockedUnconfigured("Stripe Checkout", ["STRIPE_SECRET_KEY"]);
    }
    // Read-only reconciliation is always allowed with a configured key;
    // only session initiation (a charge path) is approval/live gated.
    if (!readOnly && mode === "live" && (!this.cfg.allowLive || !ownerApproved)) {
      throw blockedUnconfigured("Stripe Checkout (live)", [
        "STRIPE_ALLOW_LIVE=true",
        "explicit owner approval for live checkout",
      ]);
    }
    return { secretKey: this.secretKey, mode };
  }

  public async createCheckoutSession(input: {
    clientReferenceId: string;
    lineItems: Array<CheckoutLineItemPrice | CheckoutLineItemAmount>;
    customerEmail?: string;
    successUrl?: string;
    cancelUrl?: string;
    idempotencyKey?: string;
    ownerApproved?: boolean;
    workspaceId?: string;
    metadata?: Record<string, string>;
  }): Promise<{ sessionId: string; checkoutUrl: string; mode: "test" | "live"; expiresAt: number | undefined }> {
    const { secretKey, mode } = this.requireUsableKey(input.ownerApproved ?? false);
    const clientReferenceId = requireNonEmpty(input.clientReferenceId, "clientReferenceId");
    if (input.lineItems.length === 0) throw new ValidationError("lineItems must be non-empty");
    const successUrl = requireHttpsOrLocalhost(
      requireNonEmpty(input.successUrl ?? this.cfg.successUrl, "STRIPE_CHECKOUT_SUCCESS_URL"),
      "successUrl",
    );
    const cancelUrl = requireHttpsOrLocalhost(
      requireNonEmpty(input.cancelUrl ?? this.cfg.cancelUrl, "STRIPE_CHECKOUT_CANCEL_URL"),
      "cancelUrl",
    );

    const form = new URLSearchParams({
      mode: "payment",
      success_url: successUrl,
      cancel_url: cancelUrl,
      client_reference_id: clientReferenceId,
    });
    if (input.customerEmail?.trim()) form.set("customer_email", input.customerEmail.trim());
    input.lineItems.forEach((item, i) => {
      const quantity = item.quantity ?? 1;
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
        throw new ValidationError(`lineItems[${i}].quantity must be an integer in [1, 999]`);
      }
      form.set(`line_items[${i}][quantity]`, String(quantity));
      if ("stripePriceId" in item) {
        form.set(`line_items[${i}][price]`, requireNonEmpty(item.stripePriceId, `lineItems[${i}].stripePriceId`));
      } else {
        if (!Number.isInteger(item.unitAmountCents) || item.unitAmountCents < 1) {
          throw new ValidationError(`lineItems[${i}].unitAmountCents must be a positive integer (verified offer price)`);
        }
        const currency = requireNonEmpty(item.currency, `lineItems[${i}].currency`).toLowerCase();
        if (!/^[a-z]{3}$/.test(currency)) throw new ValidationError(`lineItems[${i}].currency must be ISO 4217`);
        form.set(`line_items[${i}][price_data][currency]`, currency);
        form.set(`line_items[${i}][price_data][unit_amount]`, String(item.unitAmountCents));
        form.set(`line_items[${i}][price_data][product_data][name]`, requireNonEmpty(item.productName, `lineItems[${i}].productName`));
      }
    });
    for (const [k, v] of Object.entries(input.metadata ?? {})) {
      form.set(`metadata[${k}]`, v);
    }
    form.set("metadata[trinity_mode]", mode);
    form.set("metadata[trinity_client_reference_id]", clientReferenceId);

    const idempotencyKey =
      input.idempotencyKey ??
      deriveIdempotencyKey(["stripe.checkout", mode, clientReferenceId, form.toString()]);

    let res: Response;
    try {
      res = await resilientFetch(
      `${this.baseUrl}/checkout/sessions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/x-www-form-urlencoded",
          "Idempotency-Key": idempotencyKey,
        },
        body: form.toString(),
      },
      {
        provider: "stripe",
        operation: "checkout.sessions.create",
        ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
        estimatedCostCents: 0,
        ...(this.cfg.timeoutMs !== undefined ? { timeoutMs: this.cfg.timeoutMs } : {}),
        ...(this.cfg.maxAttempts !== undefined ? { maxAttempts: this.cfg.maxAttempts } : {}),
        ...(this.cfg.backoffBaseMs !== undefined ? { backoffBaseMs: this.cfg.backoffBaseMs } : {}),
        ...(this.cfg.fetchImpl ? { fetchImpl: this.cfg.fetchImpl } : {}),
        ...(this.cfg.sleepImpl ? { sleepImpl: this.cfg.sleepImpl } : {}),
        ...(this.cfg.onCostAttribution ? { onCostAttribution: this.cfg.onCostAttribution } : {}),
      },
      );
    } catch (err) {
      // Definite rejections (4xx validation/auth, except 409
      // idempotency-in-progress and 429) mean Stripe did not create a
      // session. Everything else is ambiguous: the session may exist.
      const httpStatus =
        err instanceof AppError && typeof err.details?.httpStatus === "number"
          ? err.details.httpStatus
          : undefined;
      const definite =
        httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500 &&
        httpStatus !== 409 && httpStatus !== 429;
      if (definite) throw err;
      throw new StripeAmbiguousOutcomeError({ idempotencyKey, clientReferenceId, cause: err });
    }
    const payload = (await res.json()) as { id?: string; url?: string; expires_at?: number; livemode?: boolean };
    if (!payload.id || !payload.url) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "Stripe returned malformed checkout session payload" });
    }
    if (mode === "test" && payload.livemode === true) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "Stripe returned a live session for a test-mode key; refusing to surface it" });
    }
    return { sessionId: payload.id, checkoutUrl: payload.url, mode, expiresAt: payload.expires_at };
  }

  /** Read-back verification of a session (never trust the redirect alone). */
  public async retrieveCheckoutSession(sessionId: string): Promise<{
    sessionId: string; status: string | undefined; paymentStatus: string | undefined;
    clientReferenceId: string | undefined; amountTotalCents: number | undefined; currency: string | undefined;
  }> {
    const { secretKey } = this.requireUsableKey(false, true);
    const res = await resilientFetch(
      `${this.baseUrl}/checkout/sessions/${encodeURIComponent(requireNonEmpty(sessionId, "sessionId"))}`,
      { method: "GET", headers: { Authorization: `Bearer ${secretKey}` } },
      {
        provider: "stripe", operation: "checkout.sessions.retrieve", estimatedCostCents: 0,
        ...(this.cfg.timeoutMs !== undefined ? { timeoutMs: this.cfg.timeoutMs } : {}),
        ...(this.cfg.fetchImpl ? { fetchImpl: this.cfg.fetchImpl } : {}),
        ...(this.cfg.sleepImpl ? { sleepImpl: this.cfg.sleepImpl } : {}),
        ...(this.cfg.onCostAttribution ? { onCostAttribution: this.cfg.onCostAttribution } : {}),
      },
    );
    const p = (await res.json()) as {
      id?: string; status?: string; payment_status?: string;
      client_reference_id?: string; amount_total?: number; currency?: string;
    };
    if (!p.id) throw new AppError({ code: "INTERNAL_ERROR", statusCode: 502, message: "Stripe session payload missing id" });
    return {
      sessionId: p.id, status: p.status, paymentStatus: p.payment_status,
      clientReferenceId: p.client_reference_id, amountTotalCents: p.amount_total, currency: p.currency,
    };
  }

  /**
   * P0-05 readback reconciliation for an ambiguous/unknown checkout
   * outcome. Entitlement-eligible ONLY when Stripe confirms a complete,
   * paid session for the exact expected reference, amount and currency.
   * Any other state grants nothing and is classified, never retried blind.
   */
  public async reconcileCheckoutSession(
    sessionId: string,
    expected: { clientReferenceId: string; amountTotalCents: number; currency: string },
  ): Promise<{
    state: "captured" | "pending" | "expired" | "mismatch";
    entitlementEligible: boolean;
    reasons: string[];
    session: Awaited<ReturnType<StripeCheckoutAdapter["retrieveCheckoutSession"]>>;
  }> {
    const session = await this.retrieveCheckoutSession(sessionId);
    const reasons: string[] = [];
    if (session.clientReferenceId !== expected.clientReferenceId) {
      reasons.push("client_reference_id mismatch");
    }
    if (session.amountTotalCents !== expected.amountTotalCents) {
      reasons.push("amount_total mismatch");
    }
    if ((session.currency ?? "").toLowerCase() !== expected.currency.trim().toLowerCase()) {
      reasons.push("currency mismatch");
    }
    if (reasons.length > 0) {
      return { state: "mismatch", entitlementEligible: false, reasons, session };
    }
    if (session.status === "expired") {
      return { state: "expired", entitlementEligible: false, reasons: ["session expired unpaid"], session };
    }
    if (session.status === "complete" && session.paymentStatus === "paid") {
      return { state: "captured", entitlementEligible: true, reasons: [], session };
    }
    return {
      state: "pending", entitlementEligible: false,
      reasons: [`status=${session.status ?? "unknown"} payment_status=${session.paymentStatus ?? "unknown"} not captured`],
      session,
    };
  }
}
