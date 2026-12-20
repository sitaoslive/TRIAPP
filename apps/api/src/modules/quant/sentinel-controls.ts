import {
  QuantEmergencyControls,
  type HaltRecord,
  type HaltScope,
} from "./emergency.js";
import {
  DEFAULT_CAPABILITIES,
  evaluateOrder,
  type CapabilityFlags,
  type OrderIntentDraft,
  type RiskContext,
  type RiskDecision,
  type RiskLimits,
} from "./risk.js";
import {
  QuantError,
  fingerprint,
  type AccountSnapshot,
  type Actor,
  type QuantMode,
} from "./types.js";

/**
 * TRINITY QUANT §13–14 — SENTINEL full controls + emergency expansion.
 *
 * Extends (does not duplicate) risk.ts `evaluateOrder` and emergency.ts
 * `QuantEmergencyControls`:
 *  - config completeness validation: missing/invalid config BLOCKS LIVE
 *    explicitly (and blocks routing in any mode — fail-closed);
 *  - extra pre-trade gates risk.ts lacks: broker connectivity/heartbeat,
 *    data heartbeat, market-halt detection, quote staleness/crossed book,
 *    sliding-window order rate limiting, duplicate-order suspicion,
 *    unknown-sector and draft/account mode mismatch;
 *  - prohibited-by-default capabilities verified (leverage/margin/short/
 *    options/futures/derivatives/unapproved crypto);
 *  - post-trade breach detection with automatic suspension (pause only —
 *    never auto-liquidation);
 *  - §14 emergency: distinct stop-new-orders / cancel-open-orders /
 *    liquidate operations, outage & unexpected-position & duplicate
 *    detection, reconciliation escalation, owner-only manual recovery,
 *    emergency notification records.
 *
 * Hard rules: paper default elsewhere, live disabled without full config,
 * AI never overrides/resumes a halt and never authorizes liquidation.
 */

const SYSTEM_ACTOR: Actor = { kind: "system", id: "sentinel" };

/* ------------------------------------------------- prohibited capabilities */

export type ProhibitedCapability =
  | "short" | "leverage" | "margin" | "options" | "futures"
  | "derivatives" | "leveraged_derivatives" | "unapproved_crypto";

/** Capabilities enabled in `caps` that are prohibited by default. */
export function enabledProhibitedCapabilities(caps: CapabilityFlags): ProhibitedCapability[] {
  const out: ProhibitedCapability[] = [];
  if (caps.allowShort) out.push("short");
  if (caps.allowLeverage) out.push("leverage", "leveraged_derivatives");
  if (caps.allowMargin) out.push("margin");
  if (caps.allowOptions) out.push("options");
  if (caps.allowFutures) out.push("futures");
  if (caps.allowDerivatives) out.push("derivatives");
  // Crypto is approved-symbol-only; a non-empty list is an explicit approval,
  // so it is reported separately by config validation, not here.
  return out;
}

export function prohibitedDefaultsIntact(caps: CapabilityFlags = DEFAULT_CAPABILITIES): boolean {
  return enabledProhibitedCapabilities(caps).length === 0 && caps.approvedCryptoSymbols.length === 0;
}

/* ------------------------------------------------------ config validation */

export interface SentinelConfigReport {
  valid: boolean;
  problems: string[];
  /** True whenever config is missing/invalid — live is explicitly blocked. */
  blocksLive: boolean;
  /** Fail-closed: invalid config blocks order routing in every mode. */
  blocksRouting: boolean;
}

const POSITIVE_FIELDS = [
  "maxOrderNotional", "maxPositionNotional", "maxDailyLoss", "maxOrdersPerHour",
  "maxOpenOrders", "maxSlippageBps", "maxSpreadBps", "minLiquidityVolume", "maxDataAgeMs",
] as const;
const PCT_FIELDS = [
  "maxGrossExposurePct", "maxAssetExposurePct", "maxSectorExposurePct",
  "maxCorrelatedExposurePct", "maxDrawdownPct",
] as const;

/**
 * Validate SENTINEL config completeness. `undefined`/partial config is
 * missing config: it blocks live explicitly and routing generally.
 * Enabling a prohibited capability additionally requires a recorded owner
 * authorization, otherwise it is a config problem.
 */
export function validateSentinelConfig(
  limits: Partial<RiskLimits> | undefined,
  opts: { mode: QuantMode; ownerCapabilityAuthorization?: string } = { mode: "paper" },
): SentinelConfigReport {
  const problems: string[] = [];
  if (!limits) {
    return { valid: false, problems: ["MISSING_SENTINEL_CONFIG"], blocksLive: true, blocksRouting: true };
  }
  for (const f of POSITIVE_FIELDS) {
    const v = limits[f];
    if (v === undefined || !Number.isFinite(v) || v <= 0) problems.push(`INVALID_OR_MISSING:${f}`);
  }
  for (const f of PCT_FIELDS) {
    const v = limits[f];
    if (v === undefined || !Number.isFinite(v) || v <= 0 || v > 1) problems.push(`INVALID_OR_MISSING:${f}`);
  }
  if (limits.minCashReserve === undefined || !Number.isFinite(limits.minCashReserve) || limits.minCashReserve < 0) {
    problems.push("INVALID_OR_MISSING:minCashReserve");
  }
  if (!limits.universe || limits.universe.length === 0) problems.push("EMPTY_APPROVED_UNIVERSE");
  if (!limits.authorizedStrategies || limits.authorizedStrategies.length === 0) {
    problems.push("NO_AUTHORIZED_STRATEGIES");
  }
  if (!limits.authorizedAccounts || limits.authorizedAccounts.length === 0) {
    problems.push("NO_AUTHORIZED_ACCOUNTS");
  }
  if (!limits.sessionUtcHours || limits.sessionUtcHours.length === 0) {
    problems.push("NO_SESSION_CONFIGURED");
  } else {
    for (const [start, end] of limits.sessionUtcHours) {
      if (!(start >= 0 && start < end && end <= 24)) problems.push("INVALID_SESSION_HOURS");
    }
  }
  if (limits.correlatedGroups === undefined || typeof limits.correlatedGroups !== "object") {
    problems.push("INVALID_OR_MISSING:correlatedGroups");
  }
  const caps = limits.capabilities;
  if (!caps) {
    problems.push("MISSING_CAPABILITY_FLAGS");
  } else {
    for (const k of ["allowShort", "allowLeverage", "allowMargin", "allowOptions", "allowFutures", "allowDerivatives"] as const) {
      if (typeof caps[k] !== "boolean") problems.push(`INVALID_CAPABILITY_FLAG:${k}`);
    }
    if (!Array.isArray(caps.approvedCryptoSymbols)) problems.push("INVALID_CAPABILITY_FLAG:approvedCryptoSymbols");
    const enabled = enabledProhibitedCapabilities(caps);
    if (enabled.length > 0 && !opts.ownerCapabilityAuthorization?.trim()) {
      problems.push(`PROHIBITED_CAPABILITY_WITHOUT_OWNER_AUTHORIZATION:${enabled.join(",")}`);
    }
    if (caps.approvedCryptoSymbols.length > 0 && !opts.ownerCapabilityAuthorization?.trim()) {
      problems.push("CRYPTO_APPROVAL_WITHOUT_OWNER_AUTHORIZATION");
    }
    // Gross exposure > 100% is leverage; pct validation already caps at 1.
    if ((limits.maxGrossExposurePct ?? 0) > 1 && !caps.allowLeverage) problems.push("GROSS_EXPOSURE_IMPLIES_LEVERAGE");
  }
  const valid = problems.length === 0;
  return { valid, problems, blocksLive: !valid, blocksRouting: !valid };
}

/** Explicit live gate: missing/invalid SENTINEL config blocks live. */
export function sentinelBlocksLive(
  limits: Partial<RiskLimits> | undefined,
  ownerCapabilityAuthorization?: string,
): boolean {
  return validateSentinelConfig(limits, {
    mode: "restricted_live",
    ...(ownerCapabilityAuthorization !== undefined ? { ownerCapabilityAuthorization } : {}),
  }).blocksLive;
}

/* --------------------------------------------------------- rate limiting */

/** Deterministic sliding-window rate limiter (injected clock). */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  public constructor(
    private readonly maxInWindow: number,
    private readonly windowMs: number,
  ) {
    if (!(maxInWindow > 0) || !(windowMs > 0)) {
      throw new QuantError("RATE_LIMIT_CONFIG", "maxInWindow and windowMs must be > 0");
    }
  }

  public countInWindow(key: string, nowMs: number): number {
    const cutoff = nowMs - this.windowMs;
    const kept = (this.hits.get(key) ?? []).filter((t) => t > cutoff && t <= nowMs);
    this.hits.set(key, kept);
    return kept.length;
  }

  public wouldExceed(key: string, nowMs: number): boolean {
    return this.countInWindow(key, nowMs) >= this.maxInWindow;
  }

  /** Record an attempt; returns false (and records nothing) when limited. */
  public tryAcquire(key: string, nowMs: number): boolean {
    if (this.wouldExceed(key, nowMs)) return false;
    this.hits.get(key)!.push(nowMs);
    return true;
  }
}

/* ------------------------------------------------------ extended pre-trade */

export interface ExtendedRiskContext extends RiskContext {
  brokerStatus?: "configured" | "not_configured" | "disconnected";
  /** ISO timestamp of last broker heartbeat. */
  brokerHeartbeatAt?: string;
  /** ISO timestamp of last market-data heartbeat. */
  dataHeartbeatAt?: string;
  maxHeartbeatAgeMs?: number;
  /** Symbols currently halted by the exchange/venue. */
  haltedSymbols?: string[];
  /** Recent order submission timestamps (ms) for sliding-window limiting. */
  recentOrderTimestampsMs?: number[];
  maxOrdersPerWindow?: number;
  rateWindowMs?: number;
  /** Fingerprints of recently submitted orders (duplicate suspicion). */
  recentOrderFingerprints?: string[];
  ownerCapabilityAuthorization?: string;
}

export function orderFingerprint(draft: OrderIntentDraft): string {
  return fingerprint(
    [draft.accountId, draft.strategyId, draft.symbol, draft.side, draft.quantity, draft.assetClass].join("|"),
  );
}

/**
 * Full §13 pre-trade evaluation: risk.ts checks PLUS the gaps above.
 * Missing broker/heartbeat/halt inputs are rejections, never passes.
 */
export function evaluateExtendedPreTrade(
  draft: OrderIntentDraft,
  limits: Partial<RiskLimits> | undefined,
  ctx: ExtendedRiskContext,
): RiskDecision & { configProblems: string[] } {
  const config = validateSentinelConfig(limits, {
    mode: draft.mode,
    ...(ctx.ownerCapabilityAuthorization !== undefined
      ? { ownerCapabilityAuthorization: ctx.ownerCapabilityAuthorization }
      : {}),
  });
  if (!limits || config.blocksRouting) {
    return {
      approved: false,
      rejections: [
        draft.mode === "restricted_live" ? "MISSING_CONFIG_BLOCKS_LIVE" : "SENTINEL_CONFIG_INVALID",
        ...config.problems,
      ],
      notional: 0,
      configProblems: config.problems,
    };
  }
  const base = evaluateOrder(draft, limits as RiskLimits, ctx);
  const rejections = [...base.rejections];
  const reject = (code: string) => {
    if (!rejections.includes(code)) rejections.push(code);
  };
  const nowMs = ctx.now.getTime();
  const maxHeartbeatAge = ctx.maxHeartbeatAgeMs ?? 60_000;

  if (draft.mode !== ctx.account.mode) reject("MODE_ACCOUNT_MISMATCH");
  if (!draft.sector?.trim()) reject("SECTOR_UNKNOWN"); // risk.ts skips sector check when absent
  if (ctx.brokerStatus !== "configured") reject("BROKER_NOT_CONNECTED");
  const heartbeatStale = (at: string | undefined): boolean =>
    at === undefined || Number.isNaN(Date.parse(at)) || nowMs - Date.parse(at) > maxHeartbeatAge;
  if (heartbeatStale(ctx.brokerHeartbeatAt)) reject("BROKER_HEARTBEAT_STALE");
  if (heartbeatStale(ctx.dataHeartbeatAt)) reject("DATA_HEARTBEAT_STALE");
  if (ctx.haltedSymbols === undefined) reject("HALT_STATUS_UNKNOWN");
  else if (ctx.haltedSymbols.includes(draft.symbol)) reject("MARKET_HALTED");
  if (ctx.quote) {
    if (!(ctx.quote.bid > 0) || !(ctx.quote.ask > 0) || ctx.quote.bid > ctx.quote.ask) {
      reject("QUOTE_CROSSED_OR_INVALID");
    }
    if (Number.isNaN(Date.parse(ctx.quote.timestamp)) ||
        nowMs - Date.parse(ctx.quote.timestamp) > (limits.maxDataAgeMs ?? 0)) {
      reject("QUOTE_STALE");
    }
    if (ctx.quote.symbol !== draft.symbol) reject("QUOTE_SYMBOL_MISMATCH");
  }
  // Sliding-window frequency (finer than risk.ts hourly counter).
  const maxPerWindow = ctx.maxOrdersPerWindow ?? 5;
  const windowMs = ctx.rateWindowMs ?? 60_000;
  if (ctx.recentOrderTimestampsMs === undefined) {
    reject("ORDER_HISTORY_UNKNOWN");
  } else {
    const inWindow = ctx.recentOrderTimestampsMs.filter((t) => t > nowMs - windowMs && t <= nowMs).length;
    if (inWindow >= maxPerWindow) reject("ORDER_RATE_LIMIT_WINDOW");
  }
  if (ctx.recentOrderFingerprints?.includes(orderFingerprint(draft))) {
    reject("DUPLICATE_ORDER_SUSPECT");
  }
  return { approved: rejections.length === 0, rejections, notional: base.notional, configProblems: [] };
}

/* ------------------------------------------------------------ post-trade */

export interface PostTradeResult {
  breaches: string[];
  /** True when a breach triggered automatic suspension (pause). */
  suspended: boolean;
  notification?: EmergencyNotification;
}

/**
 * §13 post-trade checks over the current account state. Any breach
 * automatically SUSPENDS the account (pause via emergency controls).
 * Suspension never liquidates and never cancels by itself.
 */
export function evaluatePostTrade(
  account: AccountSnapshot,
  prices: Record<string, number>,
  limits: RiskLimits,
  emergency?: QuantEmergencyControls,
  now: Date = new Date(),
): PostTradeResult {
  const breaches: string[] = [];
  const equity = account.equity;
  if (!(equity > 0)) breaches.push("NON_POSITIVE_EQUITY");
  if (account.cash < 0) breaches.push("NEGATIVE_CASH_MARGIN");
  if (account.cash < limits.minCashReserve) breaches.push("MIN_CASH_RESERVE_BREACH");
  if (account.dailyRealizedPnl <= -limits.maxDailyLoss) breaches.push("DAILY_LOSS_BREACH");
  if (account.peakEquity > 0 && equity / account.peakEquity - 1 <= -limits.maxDrawdownPct) {
    breaches.push("DRAWDOWN_BREACH");
  }
  let gross = 0;
  const sectorExposure = new Map<string, number>();
  const symbolExposure = new Map<string, number>();
  for (const p of account.positions) {
    if (p.quantity === 0) continue;
    const price = prices[p.symbol];
    if (price === undefined || !(price > 0)) {
      breaches.push(`UNKNOWN_PRICE:${p.symbol}`); // fail closed
      continue;
    }
    const value = Math.abs(p.quantity) * price;
    gross += value;
    symbolExposure.set(p.symbol, (symbolExposure.get(p.symbol) ?? 0) + value);
    if (p.sector) sectorExposure.set(p.sector, (sectorExposure.get(p.sector) ?? 0) + value);
    else breaches.push(`SECTOR_UNKNOWN:${p.symbol}`);
    if (p.quantity < 0 && !limits.capabilities.allowShort) breaches.push(`SHORT_POSITION:${p.symbol}`);
    if (p.assetClass === "option" && !limits.capabilities.allowOptions) breaches.push(`PROHIBITED_POSITION:${p.symbol}`);
    if (p.assetClass === "future" && !limits.capabilities.allowFutures) breaches.push(`PROHIBITED_POSITION:${p.symbol}`);
    if (p.assetClass === "derivative" && !limits.capabilities.allowDerivatives) breaches.push(`PROHIBITED_POSITION:${p.symbol}`);
    if (p.assetClass === "leveraged_etf" && !limits.capabilities.allowLeverage) breaches.push(`PROHIBITED_POSITION:${p.symbol}`);
    if (p.assetClass === "crypto_spot" && !limits.capabilities.approvedCryptoSymbols.includes(p.symbol)) {
      breaches.push(`UNAPPROVED_CRYPTO_POSITION:${p.symbol}`);
    }
    if (!limits.universe.includes(p.symbol)) breaches.push(`POSITION_OUTSIDE_UNIVERSE:${p.symbol}`);
  }
  if (equity > 0) {
    if (gross / equity > limits.maxGrossExposurePct) breaches.push("GROSS_EXPOSURE_BREACH");
    for (const [symbol, value] of symbolExposure) {
      if (value / equity > limits.maxAssetExposurePct) breaches.push(`ASSET_EXPOSURE_BREACH:${symbol}`);
    }
    for (const [sector, value] of sectorExposure) {
      if (value / equity > limits.maxSectorExposurePct) breaches.push(`SECTOR_EXPOSURE_BREACH:${sector}`);
    }
    for (const [group, members] of Object.entries(limits.correlatedGroups)) {
      const value = members.reduce((a, s) => a + (symbolExposure.get(s) ?? 0), 0);
      if (value / equity > limits.maxCorrelatedExposurePct) breaches.push(`CORRELATED_EXPOSURE_BREACH:${group}`);
    }
  }
  const unique = [...new Set(breaches)];
  if (unique.length === 0) return { breaches: unique, suspended: false };
  let notification: EmergencyNotification | undefined;
  if (emergency) {
    emergency.pause("account", account.accountId, `post-trade breach: ${unique.join(", ")}`, SYSTEM_ACTOR, now);
    notification = makeNotification(
      "post_trade_suspension", "critical", "account", account.accountId,
      `Account suspended after post-trade breach: ${unique.join(", ")}`, now,
    );
  }
  return { breaches: unique, suspended: emergency !== undefined, ...(notification ? { notification } : {}) };
}

/* ------------------------------------------------------- §14 notifications */

export interface EmergencyNotification {
  id: string;
  kind: string;
  severity: "info" | "warning" | "critical";
  scope: HaltScope;
  scopeId: string;
  message: string;
  createdAt: string;
  requiresOwnerAction: boolean;
  /** Record generation only — no delivery channel is claimed here. */
  delivered: false;
}

let notificationSeq = 0;
export function makeNotification(
  kind: string,
  severity: EmergencyNotification["severity"],
  scope: HaltScope,
  scopeId: string,
  message: string,
  now: Date = new Date(),
): EmergencyNotification {
  notificationSeq += 1;
  return {
    id: `ntf_${fingerprint(`${kind}|${scope}|${scopeId}|${message}|${now.toISOString()}`)}_${notificationSeq}`,
    kind, severity, scope, scopeId, message,
    createdAt: now.toISOString(),
    requiresOwnerAction: severity === "critical",
    delivered: false,
  };
}

/* ------------------------------------------- §14 distinct emergency ops */

export type EmergencyOperation = "stop_new_orders" | "cancel_open_orders" | "liquidate";

export interface EmergencyOperationRecord {
  operation: EmergencyOperation;
  scope: HaltScope;
  scopeId: string;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  /** What this operation does NOT do — the three ops are never conflated. */
  doesNot: EmergencyOperation[];
}

export interface AutoLiquidationPolicy {
  enabled: boolean;
  /** Owner who separately authorized auto-liquidation (recorded id). */
  separatelyAuthorizedBy?: string;
  /** When the auto-liquidation path was tested. */
  testedAt?: string;
  testEvidenceRef?: string;
}

export const DEFAULT_AUTO_LIQUIDATION_POLICY: AutoLiquidationPolicy = { enabled: false };

export function autoLiquidationAllowed(policy: AutoLiquidationPolicy): boolean {
  return (
    policy.enabled === true &&
    Boolean(policy.separatelyAuthorizedBy?.trim()) &&
    policy.testedAt !== undefined &&
    !Number.isNaN(Date.parse(policy.testedAt)) &&
    Boolean(policy.testEvidenceRef?.trim())
  );
}

/**
 * §14 emergency manager composing QuantEmergencyControls.
 * stop_new_orders = pause; cancel_open_orders = cancel intent record
 * (does not halt new orders by itself, never liquidates); liquidate =
 * separate owner-only authorization. Auto-liquidation is OFF by default
 * and requires a separately authorized AND tested policy flag.
 */
export class SentinelEmergencyManager {
  public readonly controls: QuantEmergencyControls;
  private readonly operations: EmergencyOperationRecord[] = [];
  private readonly notifications: EmergencyNotification[] = [];
  private readonly heartbeats = new Map<string, number>();
  private readonly recoveryCases = new Map<string, RecoveryCase>();
  private recoverySeq = 0;

  public constructor(
    controls: QuantEmergencyControls = new QuantEmergencyControls(),
    private readonly autoLiquidation: AutoLiquidationPolicy = DEFAULT_AUTO_LIQUIDATION_POLICY,
  ) {
    this.controls = controls;
  }

  public requestOperation(
    operation: EmergencyOperation,
    scope: HaltScope,
    scopeId: string,
    reason: string,
    actor: Actor,
    now: Date = new Date(),
    liquidationConfirmation?: string,
  ): EmergencyOperationRecord {
    if (!scopeId.trim() || !reason.trim()) {
      throw new QuantError("EMERGENCY_INPUT", "scopeId and reason required");
    }
    if (operation === "stop_new_orders") {
      this.controls.pause(scope, scopeId, reason, actor, now);
    } else if (operation === "liquidate") {
      if (scope !== "account") throw new QuantError("LIQUIDATION_SCOPE", "liquidation is account-scoped");
      // Delegates to emergency.ts: owner-only + exact confirmation. AI rejected there.
      this.controls.authorizeLiquidation(scopeId, actor, liquidationConfirmation ?? "");
    }
    // cancel_open_orders: record intent only; routing layer cancels at broker.
    const record: EmergencyOperationRecord = {
      operation, scope, scopeId, reason,
      requestedBy: actor.id, requestedAt: now.toISOString(),
      doesNot: (["stop_new_orders", "cancel_open_orders", "liquidate"] as EmergencyOperation[])
        .filter((o) => o !== operation),
    };
    this.operations.push(record);
    this.notifications.push(makeNotification(
      `emergency_${operation}`, operation === "liquidate" ? "critical" : "warning",
      scope, scopeId, `${operation}: ${reason}`, now,
    ));
    return record;
  }

  /** Kill = stop new orders + cancel intent. Explicitly NOT liquidation. */
  public kill(scope: HaltScope, scopeId: string, reason: string, actor: Actor, now: Date = new Date()): HaltRecord {
    const halt = this.controls.kill(scope, scopeId, reason, actor, now);
    this.operations.push(
      { operation: "stop_new_orders", scope, scopeId, reason, requestedBy: actor.id, requestedAt: now.toISOString(), doesNot: ["liquidate"] },
      { operation: "cancel_open_orders", scope, scopeId, reason, requestedBy: actor.id, requestedAt: now.toISOString(), doesNot: ["liquidate"] },
    );
    this.notifications.push(makeNotification("emergency_kill", "critical", scope, scopeId, `kill: ${reason}`, now));
    return halt;
  }

  /**
   * Automatic liquidation attempt (e.g. from post-trade breach). Rejected
   * unless the policy flag is enabled AND separately owner-authorized AND
   * tested with evidence. Default policy always rejects.
   */
  public attemptAutoLiquidation(accountId: string, reason: string, now: Date = new Date()): EmergencyOperationRecord {
    if (!autoLiquidationAllowed(this.autoLiquidation)) {
      throw new QuantError(
        "AUTO_LIQUIDATION_DISABLED",
        "auto-liquidation requires a separately authorized and tested policy flag (default: off)",
      );
    }
    const record: EmergencyOperationRecord = {
      operation: "liquidate", scope: "account", scopeId: accountId, reason,
      requestedBy: SYSTEM_ACTOR.id, requestedAt: now.toISOString(),
      doesNot: ["stop_new_orders", "cancel_open_orders"],
    };
    this.operations.push(record);
    this.notifications.push(makeNotification(
      "auto_liquidation", "critical", "account", accountId, `auto-liquidation: ${reason}`, now,
    ));
    return record;
  }

  public listOperations(): EmergencyOperationRecord[] {
    return [...this.operations];
  }
  public listNotifications(): EmergencyNotification[] {
    return [...this.notifications];
  }
  public recordNotification(n: EmergencyNotification): void {
    this.notifications.push(n);
  }

  /* ---------------------------------------------------- outage detection */

  public heartbeat(source: string, at: Date): void {
    this.heartbeats.set(source, at.getTime());
  }

  /** Sources whose heartbeat is stale or never seen (fail-closed). */
  public staleSources(sources: string[], maxAgeMs: number, now: Date): string[] {
    return sources.filter((s) => {
      const at = this.heartbeats.get(s);
      return at === undefined || now.getTime() - at > maxAgeMs;
    });
  }

  /**
   * Broker/data outage: stale heartbeat pauses the scope (stop new orders)
   * and records a critical notification. Never liquidates.
   */
  public checkOutages(
    sources: string[],
    maxAgeMs: number,
    scope: HaltScope,
    scopeId: string,
    now: Date = new Date(),
  ): { stale: string[]; halted: boolean } {
    const stale = this.staleSources(sources, maxAgeMs, now);
    if (stale.length === 0) return { stale, halted: false };
    this.controls.pause(scope, scopeId, `outage: stale heartbeat ${stale.join(", ")}`, SYSTEM_ACTOR, now);
    this.notifications.push(makeNotification(
      "outage_detected", "critical", scope, scopeId,
      `Stale heartbeat from ${stale.join(", ")}; new orders stopped`, now,
    ));
    return { stale, halted: true };
  }

  /* ---------------------------------------------- reconciliation escalation */

  public escalateReconciliation(
    result: { mismatched: unknown[]; unknownBrokerOrders: string[] },
    accountId: string,
    now: Date = new Date(),
  ): { escalated: boolean; notification?: EmergencyNotification } {
    if (result.mismatched.length === 0 && result.unknownBrokerOrders.length === 0) {
      return { escalated: false };
    }
    this.controls.pause(
      "account", accountId,
      `reconciliation failure: ${result.mismatched.length} mismatched, ${result.unknownBrokerOrders.length} unknown broker orders`,
      SYSTEM_ACTOR, now,
    );
    const notification = makeNotification(
      "reconciliation_failure", "critical", "account", accountId,
      "Reconciliation failed; account suspended pending owner review", now,
    );
    this.notifications.push(notification);
    return { escalated: true, notification };
  }

  /* ------------------------------------------------- manual recovery flow */

  public openRecovery(scope: HaltScope, scopeId: string, reason: string, now: Date = new Date()): RecoveryCase {
    this.recoverySeq += 1;
    const recoveryCase: RecoveryCase = {
      id: `rcv_${this.recoverySeq}`,
      scope, scopeId, reason,
      state: "open",
      requiredChecks: ["positions_reconciled", "orders_reconciled", "data_fresh", "broker_connected"],
      completedChecks: [],
      openedAt: now.toISOString(),
    };
    this.recoveryCases.set(recoveryCase.id, recoveryCase);
    return recoveryCase;
  }

  public completeRecoveryCheck(caseId: string, check: string, actor: Actor): RecoveryCase {
    const c = this.getRecovery(caseId);
    if (c.state !== "open" && c.state !== "owner_review") {
      throw new QuantError("RECOVERY_STATE", `case ${caseId} is ${c.state}`);
    }
    if (!c.requiredChecks.includes(check)) throw new QuantError("RECOVERY_CHECK", `unknown check ${check}`);
    // Checks are evidence recorded by system/owner; AI cannot certify recovery.
    if (actor.kind === "ai") throw new QuantError("RECOVERY_FORBIDDEN", "AI cannot certify recovery checks");
    if (!c.completedChecks.includes(check)) c.completedChecks.push(check);
    if (c.completedChecks.length === c.requiredChecks.length) c.state = "owner_review";
    return c;
  }

  /**
   * Owner-only resume after all checks pass. AI/system attempts are
   * rejected here and again inside QuantEmergencyControls.resume.
   */
  public resumeRecovery(caseId: string, actor: Actor, now: Date = new Date()): RecoveryCase {
    const c = this.getRecovery(caseId);
    if (actor.kind !== "owner") {
      throw new QuantError("HALT_OVERRIDE_FORBIDDEN", `actor kind '${actor.kind}' cannot resume after emergency halt`);
    }
    if (c.state !== "owner_review") {
      throw new QuantError("RECOVERY_INCOMPLETE", `case ${caseId} is ${c.state}; all checks must pass first`);
    }
    this.controls.resume(c.scope, c.scopeId, actor);
    c.state = "resumed";
    c.resumedBy = actor.id;
    c.resumedAt = now.toISOString();
    this.notifications.push(makeNotification(
      "recovery_resumed", "info", c.scope, c.scopeId, `Resumed by owner after recovery ${c.id}`, now,
    ));
    return c;
  }

  private getRecovery(caseId: string): RecoveryCase {
    const c = this.recoveryCases.get(caseId);
    if (!c) throw new QuantError("RECOVERY_NOT_FOUND", caseId);
    return c;
  }
}

export interface RecoveryCase {
  id: string;
  scope: HaltScope;
  scopeId: string;
  reason: string;
  state: "open" | "owner_review" | "resumed" | "rejected";
  requiredChecks: string[];
  completedChecks: string[];
  openedAt: string;
  resumedBy?: string;
  resumedAt?: string;
}

/* --------------------------------------- unexpected position / duplicates */

export interface PositionDiff {
  symbol: string;
  expected: number;
  actual: number;
  kind: "unexpected" | "missing" | "quantity_mismatch";
}

export function detectUnexpectedPositions(
  expected: Array<{ symbol: string; quantity: number }>,
  actual: Array<{ symbol: string; quantity: number }>,
  toleranceQty = 0,
): PositionDiff[] {
  const exp = new Map(expected.map((p) => [p.symbol, p.quantity]));
  const act = new Map(actual.map((p) => [p.symbol, p.quantity]));
  const diffs: PositionDiff[] = [];
  for (const symbol of [...new Set([...exp.keys(), ...act.keys()])].sort()) {
    const e = exp.get(symbol) ?? 0;
    const a = act.get(symbol) ?? 0;
    if (Math.abs(a - e) <= toleranceQty) continue;
    const kind: PositionDiff["kind"] = e === 0 ? "unexpected" : a === 0 ? "missing" : "quantity_mismatch";
    diffs.push({ symbol, expected: e, actual: a, kind });
  }
  return diffs;
}

export interface DuplicateGroup {
  key: string;
  kind: "idempotency_key" | "content_fingerprint";
  orderIds: string[];
}

export function detectDuplicateOrders(
  orders: Array<{ id: string; idempotencyKey: string; draft: OrderIntentDraft; createdAtMs: number }>,
  windowMs = 60_000,
): DuplicateGroup[] {
  const groups: DuplicateGroup[] = [];
  const byKey = new Map<string, string[]>();
  for (const o of orders) byKey.set(o.idempotencyKey, [...(byKey.get(o.idempotencyKey) ?? []), o.id]);
  for (const [key, ids] of [...byKey.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (ids.length > 1) groups.push({ key, kind: "idempotency_key", orderIds: ids });
  }
  const byContent = new Map<string, typeof orders>();
  for (const o of orders) {
    const fp = orderFingerprint(o.draft);
    byContent.set(fp, [...(byContent.get(fp) ?? []), o]);
  }
  for (const [fp, list] of [...byContent.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.createdAtMs - b.createdAtMs);
    const clustered = sorted.filter(
      (o, i) => i === 0 || o.createdAtMs - sorted[i - 1]!.createdAtMs <= windowMs,
    );
    // Only flag when at least one adjacent pair falls inside the window and
    // the orders are not already the same idempotency key (handled above).
    const distinctKeys = new Set(clustered.map((o) => o.idempotencyKey));
    if (clustered.length > 1 && distinctKeys.size > 1) {
      groups.push({ key: fp, kind: "content_fingerprint", orderIds: clustered.map((o) => o.id) });
    }
  }
  return groups;
}
