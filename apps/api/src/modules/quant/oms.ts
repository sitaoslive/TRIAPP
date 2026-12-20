import type { RiskDecision } from "./risk.js";
import { QuantError, fingerprint, type Actor, type Side } from "./types.js";

/**
 * §16 NEXUS OMS — deterministic order-management state machine.
 *
 * Lifecycle:
 *   intent -> risk_validation -> submitted -> acknowledged
 *     -> partially_filled -> filled
 *   terminal side exits: cancelled / rejected / expired
 *   uncertain: a submission whose outcome is unknown (e.g. timeout). An
 *   uncertain order MUST be reconciled against broker status before any
 *   retry; retrying first throws (double-submit prevention).
 *
 * Safety invariants (fail-closed, paper by default, live disabled):
 *  - No order reaches a broker without a risk-gate pass record. The proof
 *    token is minted only by `validateRisk` from an approved RiskDecision
 *    (risk.ts SENTINEL engine) and is bound to this order's payload hash;
 *    a fabricated / stale / mismatched token is rejected at submit.
 *  - Idempotency keys are workspace-scoped: a duplicate key with the same
 *    payload returns the original order (never a second submission); the
 *    same key with a different payload is a conflict and throws.
 *  - Every transition is appended to an append-only log and guarded by an
 *    optimistic-concurrency version check; illegal transitions throw and
 *    leave state untouched (validate-before-mutate = transactional here).
 *  - Live-environment orders cannot be submitted unless the OMS was
 *    constructed with an explicit owner live-authorization record. An AI
 *    actor can never supply that record, change mode, or override this.
 *
 * This module performs no network access. Broker interaction goes through
 * the injected OmsBrokerAdapter (paper adapter in orders.ts for simulation;
 * a real adapter is a routes-layer integration step, never fabricated).
 */

export type OmsOrderState =
  | "intent"
  | "risk_validation"
  | "submitted"
  | "acknowledged"
  | "partially_filled"
  | "filled"
  | "cancelled"
  | "rejected"
  | "expired"
  | "uncertain";

export const OMS_TERMINAL_STATES: readonly OmsOrderState[] = [
  "filled",
  "cancelled",
  "rejected",
  "expired",
];

/** Legal transitions. Anything not listed throws OMS_ILLEGAL_TRANSITION. */
export const OMS_TRANSITIONS: Readonly<Record<OmsOrderState, readonly OmsOrderState[]>> = {
  intent: ["risk_validation", "cancelled", "expired"],
  // risk reject -> rejected; risk pass stays in risk_validation until submit.
  risk_validation: ["submitted", "rejected", "cancelled", "expired"],
  submitted: ["acknowledged", "partially_filled", "filled", "cancelled", "rejected", "expired", "uncertain"],
  acknowledged: ["partially_filled", "filled", "cancelled", "rejected", "expired", "uncertain"],
  partially_filled: ["partially_filled", "filled", "cancelled", "expired"],
  filled: [],
  cancelled: [],
  rejected: [],
  expired: [],
  // Uncertain resolves ONLY via broker reconciliation: broker has it
  // (adopt broker state) or broker definitively does not (back to
  // risk_validation for a fresh risk check before any retry).
  uncertain: ["submitted", "acknowledged", "partially_filled", "filled", "cancelled", "rejected", "expired", "risk_validation"],
};

export type OmsEnvironment = "paper" | "live";

export interface OmsOrderPayload {
  workspaceId: string;
  accountId: string;
  strategyId: string;
  symbol: string;
  side: Side;
  quantity: number;
  /** Paper is the default; live requires owner authorization (see header). */
  environment?: OmsEnvironment;
  limitPrice?: number;
}

export interface RiskGateProof {
  proofId: string;
  orderId: string;
  /** Hash of the exact payload the risk engine approved. */
  payloadHash: string;
  approved: true;
  rejections: readonly string[];
  notional: number;
  evaluatedAt: string;
  expiresAt: string;
  evaluator: string;
}

export interface OmsOrder {
  /** Persistent, deterministic id derived from workspace + idempotency key. */
  id: string;
  idempotencyKey: string;
  payload: Required<Omit<OmsOrderPayload, "limitPrice">> & { limitPrice?: number };
  payloadHash: string;
  state: OmsOrderState;
  /** Optimistic-concurrency version; increments on every transition. */
  version: number;
  filledQuantity: number;
  averageFillPrice: number;
  brokerOrderId?: string;
  riskProof?: RiskGateProof;
  riskRejections: string[];
  submissionAttempts: number;
  /** True once an uncertain submission has been reconciled with the broker. */
  reconciledAfterUncertain: boolean;
  simulated: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OmsTransition {
  seq: number;
  orderId: string;
  from: OmsOrderState | null;
  to: OmsOrderState;
  at: string;
  actorId: string;
  actorKind: Actor["kind"];
  reason: string;
  versionAfter: number;
}

export interface OmsBrokerAdapter {
  name: string;
  status(): "configured" | "not_configured";
  submit(order: OmsOrder): Promise<{ brokerOrderId: string; acknowledged: boolean }>;
}

/** Throw this (or an error with code SUBMISSION_TIMEOUT) from an adapter. */
export class OmsSubmissionTimeoutError extends Error {
  public readonly code = "SUBMISSION_TIMEOUT";
  public constructor(message = "broker submission timed out; outcome unknown") {
    super(message);
    this.name = "OmsSubmissionTimeoutError";
  }
}

export interface OwnerLiveAuthorization {
  actorKind: "owner";
  authorizedBy: string;
  authorizedAt: string;
  scope: string;
}

export interface OmsOptions {
  /** Live submission gate. Default false; true requires owner record. */
  liveEnabled?: boolean;
  ownerLiveAuthorization?: OwnerLiveAuthorization;
  /** Risk proof validity window. Default 60s. */
  riskProofTtlMs?: number;
}

function stablePayloadHash(payload: OmsOrder["payload"]): string {
  const canonical = [
    payload.workspaceId, payload.accountId, payload.strategyId, payload.symbol,
    payload.side, String(payload.quantity), payload.environment,
    payload.limitPrice === undefined ? "" : String(payload.limitPrice),
  ].join("|");
  // Two independent FNV passes => 64-bit-ish fingerprint for ids/proofs.
  return `${fingerprint(canonical)}${fingerprint(`#${canonical}#`)}`;
}

function isTimeoutError(err: unknown): boolean {
  if (err instanceof OmsSubmissionTimeoutError) return true;
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return code === "SUBMISSION_TIMEOUT" || err.name === "TimeoutError";
  }
  return false;
}

const SYSTEM: Actor = { kind: "system", id: "nexus-oms" };

export class NexusOms {
  private readonly byId = new Map<string, OmsOrder>();
  private readonly byIdempotencyKey = new Map<string, OmsOrder>();
  private readonly log: OmsTransition[] = [];
  private seq = 0;
  private readonly liveEnabled: boolean;
  private readonly riskProofTtlMs: number;

  public constructor(options: OmsOptions = {}) {
    this.liveEnabled = options.liveEnabled ?? false;
    if (this.liveEnabled) {
      const auth = options.ownerLiveAuthorization;
      if (!auth || auth.actorKind !== "owner" || !auth.authorizedBy.trim()) {
        throw new QuantError(
          "OMS_LIVE_NOT_AUTHORIZED",
          "liveEnabled requires an explicit owner live-authorization record; AI/system cannot supply it",
        );
      }
    }
    this.riskProofTtlMs = options.riskProofTtlMs ?? 60_000;
  }

  public isLiveEnabled(): boolean {
    return this.liveEnabled;
  }

  /**
   * Create an order intent. Duplicate idempotency key + same payload
   * returns the original order (duplicate: true) — never a second order.
   * Same key + different payload throws OMS_IDEMPOTENCY_CONFLICT.
   */
  public createIntent(input: {
    idempotencyKey: string;
    payload: OmsOrderPayload;
    actor?: Actor;
    now?: Date;
  }): { order: OmsOrder; duplicate: boolean } {
    const key = input.idempotencyKey.trim();
    if (!key) throw new QuantError("OMS_IDEMPOTENCY_KEY", "idempotencyKey required");
    const p = input.payload;
    if (!p.workspaceId.trim() || !p.accountId.trim() || !p.strategyId.trim() || !p.symbol.trim()) {
      throw new QuantError("OMS_PAYLOAD", "workspaceId/accountId/strategyId/symbol required");
    }
    if (!(p.quantity > 0) || !Number.isFinite(p.quantity)) {
      throw new QuantError("OMS_PAYLOAD", "quantity must be > 0");
    }
    if (p.limitPrice !== undefined && !(p.limitPrice > 0)) {
      throw new QuantError("OMS_PAYLOAD", "limitPrice must be > 0 when present");
    }
    const payload: OmsOrder["payload"] = {
      workspaceId: p.workspaceId,
      accountId: p.accountId,
      strategyId: p.strategyId,
      symbol: p.symbol,
      side: p.side,
      quantity: p.quantity,
      environment: p.environment ?? "paper",
      ...(p.limitPrice !== undefined ? { limitPrice: p.limitPrice } : {}),
    };
    const payloadHash = stablePayloadHash(payload);
    const scopedKey = `${payload.workspaceId}:${key}`;
    const existing = this.byIdempotencyKey.get(scopedKey);
    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        throw new QuantError(
          "OMS_IDEMPOTENCY_CONFLICT",
          `idempotency key '${key}' already used with a different payload in workspace ${payload.workspaceId}`,
        );
      }
      return { order: existing, duplicate: true };
    }
    const now = input.now ?? new Date();
    const order: OmsOrder = {
      id: `qoms_${fingerprint(scopedKey)}${fingerprint(`id:${scopedKey}`)}`,
      idempotencyKey: key,
      payload,
      payloadHash,
      state: "intent",
      version: 1,
      filledQuantity: 0,
      averageFillPrice: 0,
      riskRejections: [],
      submissionAttempts: 0,
      reconciledAfterUncertain: false,
      simulated: payload.environment !== "live",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    this.byId.set(order.id, order);
    this.byIdempotencyKey.set(scopedKey, order);
    this.appendLog(order, null, "intent", input.actor ?? SYSTEM, "intent created", now);
    return { order, duplicate: false };
  }

  public get(id: string): OmsOrder {
    const order = this.byId.get(id);
    if (!order) throw new QuantError("OMS_ORDER_NOT_FOUND", id);
    return order;
  }

  public list(workspaceId?: string): OmsOrder[] {
    const all = [...this.byId.values()];
    return workspaceId ? all.filter((o) => o.payload.workspaceId === workspaceId) : all;
  }

  /** Append-only transition log (defensive copies; mutating them is inert). */
  public transitionLog(orderId?: string): OmsTransition[] {
    return this.log
      .filter((t) => orderId === undefined || t.orderId === orderId)
      .map((t) => ({ ...t }));
  }

  private appendLog(
    order: OmsOrder,
    from: OmsOrderState | null,
    to: OmsOrderState,
    actor: Actor,
    reason: string,
    now: Date,
  ): void {
    this.seq += 1;
    this.log.push({
      seq: this.seq,
      orderId: order.id,
      from,
      to,
      at: now.toISOString(),
      actorId: actor.id,
      actorKind: actor.kind,
      reason,
      versionAfter: order.version,
    });
  }

  /**
   * The single transition gate: version + legality are validated BEFORE any
   * mutation, so a rejected transition leaves order and log untouched.
   */
  private transition(
    order: OmsOrder,
    to: OmsOrderState,
    opts: { expectedVersion?: number; actor?: Actor; reason: string; now?: Date },
  ): OmsOrder {
    if (opts.expectedVersion !== undefined && opts.expectedVersion !== order.version) {
      throw new QuantError(
        "OMS_VERSION_CONFLICT",
        `order ${order.id} at version ${order.version}, caller expected ${opts.expectedVersion}`,
      );
    }
    if (!OMS_TRANSITIONS[order.state].includes(to)) {
      throw new QuantError("OMS_ILLEGAL_TRANSITION", `illegal transition ${order.state} -> ${to}`);
    }
    const from = order.state;
    const now = opts.now ?? new Date();
    order.state = to;
    order.version += 1;
    order.updatedAt = now.toISOString();
    this.appendLog(order, from, to, opts.actor ?? SYSTEM, opts.reason, now);
    return order;
  }

  /** intent -> risk_validation. */
  public beginRiskValidation(
    id: string,
    opts: { expectedVersion?: number; actor?: Actor; now?: Date } = {},
  ): OmsOrder {
    return this.transition(this.get(id), "risk_validation", {
      ...opts,
      reason: "risk validation started",
    });
  }

  /**
   * Record the SENTINEL risk decision (risk.ts evaluateOrder output).
   * Approved => mints the bound proof token required by submit and returns
   * it; the order stays in risk_validation. Rejected => terminal `rejected`
   * with the machine-readable codes preserved. No proof exists for a
   * rejected order, so it can never be submitted.
   */
  public validateRisk(
    id: string,
    decision: RiskDecision,
    opts: { expectedVersion?: number; actor?: Actor; now?: Date; evaluator?: string } = {},
  ): { order: OmsOrder; proof: RiskGateProof | null } {
    const order = this.get(id);
    if (order.state !== "risk_validation") {
      throw new QuantError(
        "OMS_ILLEGAL_TRANSITION",
        `risk validation requires state risk_validation, order is ${order.state}`,
      );
    }
    if (opts.expectedVersion !== undefined && opts.expectedVersion !== order.version) {
      throw new QuantError("OMS_VERSION_CONFLICT", `order ${id} at version ${order.version}`);
    }
    const now = opts.now ?? new Date();
    if (!decision.approved || decision.rejections.length > 0) {
      order.riskRejections = [...decision.rejections];
      delete order.riskProof;
      this.transition(order, "rejected", {
        actor: opts.actor ?? SYSTEM,
        reason: `risk gate rejected: ${decision.rejections.join(",") || "not approved"}`,
        now,
      });
      return { order, proof: null };
    }
    const proof: RiskGateProof = {
      proofId: `riskproof_${fingerprint(`${order.id}|${order.payloadHash}|${now.toISOString()}`)}${fingerprint(order.payloadHash)}`,
      orderId: order.id,
      payloadHash: order.payloadHash,
      approved: true,
      rejections: [],
      notional: decision.notional,
      evaluatedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + this.riskProofTtlMs).toISOString(),
      evaluator: opts.evaluator ?? "sentinel-risk",
    };
    order.riskProof = proof;
    order.riskRejections = [];
    order.version += 1;
    order.updatedAt = now.toISOString();
    this.appendLog(order, "risk_validation", "risk_validation", opts.actor ?? SYSTEM,
      `risk gate passed (proof ${proof.proofId})`, now);
    return { order, proof };
  }

  /** Fail-closed proof check shared by every submission path. */
  private assertSubmittable(order: OmsOrder, proofToken: string | undefined, now: Date): void {
    if (order.state === "uncertain") {
      throw new QuantError(
        "OMS_UNCERTAIN_RECONCILIATION_REQUIRED",
        `order ${order.id} submission outcome is uncertain; reconcile with broker status before any retry`,
      );
    }
    if (order.state !== "risk_validation") {
      throw new QuantError(
        "OMS_ILLEGAL_TRANSITION",
        `submit requires state risk_validation, order is ${order.state}`,
      );
    }
    if (order.payload.environment === "live" && !this.liveEnabled) {
      throw new QuantError(
        "OMS_LIVE_DISABLED",
        "live submission is disabled (paper default); owner live authorization required",
      );
    }
    const proof = order.riskProof;
    if (!proof || !proofToken) {
      throw new QuantError(
        "OMS_RISK_GATE_REQUIRED",
        "no order reaches a broker without a risk-gate pass record (proof token required)",
      );
    }
    if (proofToken !== proof.proofId || proof.orderId !== order.id || proof.payloadHash !== order.payloadHash) {
      throw new QuantError("OMS_RISK_PROOF_MISMATCH", "risk proof token does not match this order/payload");
    }
    if (Date.parse(proof.expiresAt) <= now.getTime()) {
      throw new QuantError("OMS_RISK_PROOF_EXPIRED", "risk proof expired; re-run risk validation");
    }
  }

  /**
   * risk_validation -> submitted. Requires the exact proof token minted by
   * validateRisk. This is the ONLY path into `submitted` from validation.
   */
  public markSubmitted(
    id: string,
    proofToken: string,
    brokerOrderId: string,
    opts: { expectedVersion?: number; actor?: Actor; now?: Date } = {},
  ): OmsOrder {
    const order = this.get(id);
    const now = opts.now ?? new Date();
    this.assertSubmittable(order, proofToken, now);
    if (!brokerOrderId.trim()) throw new QuantError("OMS_PAYLOAD", "brokerOrderId required");
    order.submissionAttempts += 1;
    order.brokerOrderId = brokerOrderId;
    return this.transition(order, "submitted", {
      ...opts,
      now,
      reason: `submitted to broker as ${brokerOrderId} (risk proof verified)`,
    });
  }

  /**
   * Submit through a broker adapter. Proof is verified BEFORE the adapter
   * is touched. A timeout moves the order to `uncertain` (the broker may
   * or may not hold it) and rethrows as OMS_SUBMISSION_UNCERTAIN; any
   * retry then throws until reconcileUncertain() resolves it. A definite
   * broker rejection moves it to `rejected`. Duplicate submission of an
   * already-submitted order throws instead of double-submitting.
   */
  public async submitToBroker(
    id: string,
    proofToken: string,
    broker: OmsBrokerAdapter,
    opts: { expectedVersion?: number; actor?: Actor; now?: Date } = {},
  ): Promise<OmsOrder> {
    const order = this.get(id);
    const now = opts.now ?? new Date();
    this.assertSubmittable(order, proofToken, now);
    if (opts.expectedVersion !== undefined && opts.expectedVersion !== order.version) {
      throw new QuantError("OMS_VERSION_CONFLICT", `order ${id} at version ${order.version}`);
    }
    if (broker.status() !== "configured") {
      throw new QuantError("OMS_BROKER_NOT_CONFIGURED", `${broker.name} broker is not configured; no order sent`);
    }
    if (order.payload.environment === "live" && broker.name === "paper") {
      throw new QuantError("OMS_BROKER_ENV_MISMATCH", "paper broker refuses live-environment orders");
    }
    order.submissionAttempts += 1;
    let result: { brokerOrderId: string; acknowledged: boolean };
    try {
      result = await broker.submit(order);
    } catch (err) {
      if (isTimeoutError(err)) {
        // Outcome unknown: park in submitted->uncertain via the legal path.
        order.brokerOrderId = order.brokerOrderId ?? `unknown:${order.id}`;
        this.transition(order, "submitted", {
          actor: opts.actor ?? SYSTEM, now,
          reason: "submission attempted; awaiting broker outcome",
        });
        this.transition(order, "uncertain", {
          actor: opts.actor ?? SYSTEM, now,
          reason: "submission timed out; outcome uncertain — reconciliation required before retry",
        });
        throw new QuantError(
          "OMS_SUBMISSION_UNCERTAIN",
          `order ${order.id} is uncertain after timeout; reconcile with broker before any retry`,
        );
      }
      this.transition(order, "rejected", {
        actor: opts.actor ?? SYSTEM, now,
        reason: `broker rejected submission: ${err instanceof Error ? err.message : "unknown error"}`,
      });
      throw err;
    }
    order.brokerOrderId = result.brokerOrderId;
    this.transition(order, "submitted", {
      actor: opts.actor ?? SYSTEM, now,
      reason: `submitted to ${broker.name} as ${result.brokerOrderId} (risk proof verified)`,
    });
    if (result.acknowledged) {
      this.transition(order, "acknowledged", {
        actor: opts.actor ?? SYSTEM, now, reason: "broker acknowledged",
      });
    }
    return order;
  }

  public acknowledge(
    id: string,
    opts: { expectedVersion?: number; actor?: Actor; now?: Date } = {},
  ): OmsOrder {
    return this.transition(this.get(id), "acknowledged", { ...opts, reason: "broker acknowledged" });
  }

  /** Record a (possibly partial) fill. Overfills throw before any mutation. */
  public recordFill(
    id: string,
    quantity: number,
    price: number,
    opts: { expectedVersion?: number; actor?: Actor; now?: Date } = {},
  ): OmsOrder {
    const order = this.get(id);
    if (!(quantity > 0) || !(price > 0) || !Number.isFinite(quantity) || !Number.isFinite(price)) {
      throw new QuantError("OMS_FILL_INPUT", "fill quantity/price must be > 0");
    }
    const newFilled = order.filledQuantity + quantity;
    if (newFilled > order.payload.quantity) {
      throw new QuantError("OMS_OVERFILL", `fill ${newFilled} exceeds order quantity ${order.payload.quantity}`);
    }
    const target: OmsOrderState = newFilled === order.payload.quantity ? "filled" : "partially_filled";
    // Validate transition legality/version first (transactional), then mutate.
    if (opts.expectedVersion !== undefined && opts.expectedVersion !== order.version) {
      throw new QuantError("OMS_VERSION_CONFLICT", `order ${id} at version ${order.version}`);
    }
    if (!OMS_TRANSITIONS[order.state].includes(target)) {
      throw new QuantError("OMS_ILLEGAL_TRANSITION", `illegal transition ${order.state} -> ${target}`);
    }
    order.averageFillPrice =
      (order.averageFillPrice * order.filledQuantity + price * quantity) / newFilled;
    order.filledQuantity = newFilled;
    return this.transition(order, target, {
      ...opts,
      reason: `fill ${quantity} @ ${price} (filled ${newFilled}/${order.payload.quantity})`,
    });
  }

  public cancel(
    id: string,
    opts: { expectedVersion?: number; actor?: Actor; reason?: string; now?: Date } = {},
  ): OmsOrder {
    const order = this.get(id);
    if (order.state === "uncertain") {
      throw new QuantError(
        "OMS_UNCERTAIN_RECONCILIATION_REQUIRED",
        "cannot cancel an uncertain order locally; reconcile with broker status first",
      );
    }
    return this.transition(order, "cancelled", { ...opts, reason: opts.reason ?? "cancelled" });
  }

  public reject(
    id: string,
    reason: string,
    opts: { expectedVersion?: number; actor?: Actor; now?: Date } = {},
  ): OmsOrder {
    return this.transition(this.get(id), "rejected", { ...opts, reason });
  }

  public expire(
    id: string,
    opts: { expectedVersion?: number; actor?: Actor; now?: Date } = {},
  ): OmsOrder {
    return this.transition(this.get(id), "expired", { ...opts, reason: "expired" });
  }

  /**
   * Resolve an uncertain order from authoritative broker status.
   *  - broker holds it: adopt the broker state (fills included), mark
   *    reconciled; no resubmission is needed or permitted from there.
   *  - broker definitively does not hold it (`found: false`): back to
   *    risk_validation with the old proof invalidated — a retry requires a
   *    fresh risk validation, so stale approvals cannot be replayed.
   *  - broker status unknown: stays uncertain; retry remains blocked.
   */
  public reconcileUncertain(
    id: string,
    brokerStatus:
      | { found: true; brokerOrderId: string; state: OmsOrderState; filledQuantity?: number; averageFillPrice?: number }
      | { found: false }
      | { found: "unknown" },
    opts: { actor?: Actor; now?: Date } = {},
  ): { order: OmsOrder; resolved: boolean } {
    const order = this.get(id);
    if (order.state !== "uncertain") {
      throw new QuantError("OMS_NOT_UNCERTAIN", `order ${id} is ${order.state}, not uncertain`);
    }
    const now = opts.now ?? new Date();
    if (brokerStatus.found === "unknown") {
      return { order, resolved: false };
    }
    if (brokerStatus.found === false) {
      delete order.brokerOrderId;
      delete order.riskProof;
      order.reconciledAfterUncertain = true;
      this.transition(order, "risk_validation", {
        actor: opts.actor ?? SYSTEM, now,
        reason: "reconciled: broker has no such order; fresh risk validation required before retry",
      });
      return { order, resolved: true };
    }
    if (brokerStatus.state === "uncertain" || brokerStatus.state === "intent" || brokerStatus.state === "risk_validation") {
      throw new QuantError("OMS_RECONCILE_INPUT", `broker cannot report local-only state ${brokerStatus.state}`);
    }
    const filled = brokerStatus.filledQuantity ?? order.filledQuantity;
    if (filled < 0 || filled > order.payload.quantity) {
      throw new QuantError("OMS_RECONCILE_INPUT", `broker filledQuantity ${filled} out of range`);
    }
    order.brokerOrderId = brokerStatus.brokerOrderId;
    order.filledQuantity = filled;
    if (brokerStatus.averageFillPrice !== undefined) {
      order.averageFillPrice = brokerStatus.averageFillPrice;
    }
    order.reconciledAfterUncertain = true;
    this.transition(order, brokerStatus.state, {
      actor: opts.actor ?? SYSTEM, now,
      reason: `reconciled: broker holds order as ${brokerStatus.brokerOrderId} in state ${brokerStatus.state}`,
    });
    return { order, resolved: true };
  }

  /**
   * Broker reconciliation diff (pure: flags mismatches, never silently
   * overwrites local state). Matches on brokerOrderId, falling back to the
   * client idempotency key when the broker echoes it.
   */
  public reconcileAll(
    brokerOrders: ReadonlyArray<{
      brokerOrderId: string;
      idempotencyKey?: string;
      state: OmsOrderState;
      filledQuantity: number;
    }>,
  ): {
    matched: string[];
    mismatched: Array<{
      orderId: string;
      brokerOrderId: string;
      diffs: Array<{ field: "state" | "filledQuantity"; local: string | number; broker: string | number }>;
    }>;
    missingAtBroker: string[];
    unknownAtBroker: string[];
    uncertainOrderIds: string[];
  } {
    const matched: string[] = [];
    const mismatched: Array<{
      orderId: string;
      brokerOrderId: string;
      diffs: Array<{ field: "state" | "filledQuantity"; local: string | number; broker: string | number }>;
    }> = [];
    const unknownAtBroker: string[] = [];
    const seenLocal = new Set<string>();
    for (const b of brokerOrders) {
      const local =
        this.list().find((o) => o.brokerOrderId === b.brokerOrderId) ??
        (b.idempotencyKey
          ? this.list().find((o) => o.idempotencyKey === b.idempotencyKey)
          : undefined);
      if (!local) {
        unknownAtBroker.push(b.brokerOrderId);
        continue;
      }
      seenLocal.add(local.id);
      const diffs: Array<{ field: "state" | "filledQuantity"; local: string | number; broker: string | number }> = [];
      if (local.state !== b.state) diffs.push({ field: "state", local: local.state, broker: b.state });
      if (local.filledQuantity !== b.filledQuantity) {
        diffs.push({ field: "filledQuantity", local: local.filledQuantity, broker: b.filledQuantity });
      }
      if (diffs.length === 0) matched.push(local.id);
      else mismatched.push({ orderId: local.id, brokerOrderId: b.brokerOrderId, diffs });
    }
    const brokerVisible: OmsOrderState[] = [
      "submitted", "acknowledged", "partially_filled", "filled", "uncertain",
    ];
    const missingAtBroker = this.list()
      .filter((o) => brokerVisible.includes(o.state) && !seenLocal.has(o.id))
      .map((o) => o.id);
    const uncertainOrderIds = this.list()
      .filter((o) => o.state === "uncertain")
      .map((o) => o.id);
    return { matched, mismatched, missingAtBroker, unknownAtBroker, uncertainOrderIds };
  }

  /** Serializable state for persistence.ts snapshot wiring. */
  public exportState(): { orders: OmsOrder[]; log: OmsTransition[] } {
    return {
      orders: this.list().map((o) => structuredClone(o)),
      log: this.transitionLog(),
    };
  }

  /**
   * Restore exported state with integrity checks: duplicate ids/keys,
   * payload-hash tampering, non-monotonic log sequence and version/log
   * disagreement are all rejected rather than silently accepted.
   */
  public static fromState(
    state: { orders: OmsOrder[]; log: OmsTransition[] },
    options: OmsOptions = {},
  ): NexusOms {
    const oms = new NexusOms(options);
    for (const order of state.orders) {
      if (oms.byId.has(order.id)) throw new QuantError("OMS_RESTORE", `duplicate order id ${order.id}`);
      const scopedKey = `${order.payload.workspaceId}:${order.idempotencyKey}`;
      if (oms.byIdempotencyKey.has(scopedKey)) {
        throw new QuantError("OMS_RESTORE", `duplicate idempotency key ${order.idempotencyKey}`);
      }
      if (stablePayloadHash(order.payload) !== order.payloadHash) {
        throw new QuantError("OMS_RESTORE", `payload hash mismatch for order ${order.id} (tampered snapshot)`);
      }
      if (order.riskProof && order.riskProof.payloadHash !== order.payloadHash) {
        throw new QuantError("OMS_RESTORE", `risk proof payload mismatch for order ${order.id}`);
      }
      const copy = structuredClone(order);
      oms.byId.set(copy.id, copy);
      oms.byIdempotencyKey.set(scopedKey, copy);
    }
    let lastSeq = 0;
    for (const entry of state.log) {
      if (entry.seq <= lastSeq) throw new QuantError("OMS_RESTORE", "transition log sequence not monotonic");
      if (!oms.byId.has(entry.orderId)) {
        throw new QuantError("OMS_RESTORE", `log entry for unknown order ${entry.orderId}`);
      }
      lastSeq = entry.seq;
      oms.log.push({ ...entry });
    }
    oms.seq = lastSeq;
    for (const order of oms.byId.values()) {
      const entries = oms.log.filter((t) => t.orderId === order.id);
      const last = entries[entries.length - 1];
      if (last && last.versionAfter !== order.version) {
        throw new QuantError(
          "OMS_RESTORE",
          `order ${order.id} version ${order.version} disagrees with log (${last.versionAfter})`,
        );
      }
    }
    return oms;
  }
}
