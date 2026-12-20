import { environmentOf, type Environment } from "./analytics.js";
import {
  assertFinite,
  DEFAULT_QUANT_MODE,
  QuantError,
  type Actor,
  type QuantMode,
} from "./types.js";

/**
 * TRINITY QUANT as an independent business division (§2).
 *
 * This is division-level accounting ABOVE the trade ledger in reporting.ts
 * (which stays the per-mode capital/P&L/fee ledger — not duplicated here).
 * Four money concepts are kept as distinct branded kinds and can never be
 * silently substituted for one another:
 *
 *   - TradingCapital        capital committed to the division
 *   - DivisionRevenue       VERIFIED business revenue only (evidence required)
 *   - OperatingProfit       verified revenue − verified losses − opex (signed)
 *   - AvailableBusinessCash trading capital + retained operating profit
 *
 * Hard rules, all fail-closed:
 *   - Capital deposits/withdrawals and inter-division transfers are capital
 *     movements, NEVER revenue.
 *   - Simulated P&L (research/backtest/paper/shadow) is recorded in its own
 *     bucket and is never combined with verified business revenue, operating
 *     profit or available cash in any report field.
 *   - No auto-reinvestment: revenue from other businesses never flows in
 *     automatically. Every transfer in/out, capital withdrawal and profit
 *     distribution requires an explicit, single-use owner authorization
 *     record. AI and system actors are always rejected for money movement.
 *   - The division has its own independent risk budget (capital cap,
 *     operational-expense cap, verified-loss cap) enforced on entry.
 *
 * Deterministic and network-free: every timestamp is supplied by the caller.
 * This module moves no money and enables no trading; mode governance and
 * the live gate remain in modes.ts (paper default, live disabled).
 */

// ---------------------------------------------------------------------------
// Branded money kinds
// ---------------------------------------------------------------------------

export type TradingCapital = number & { readonly __moneyKind: "trading_capital" };
export type DivisionRevenue = number & { readonly __moneyKind: "division_revenue" };
export type OperatingProfit = number & { readonly __moneyKind: "operating_profit" };
export type AvailableBusinessCash = number & {
  readonly __moneyKind: "available_business_cash";
};

function nonNegative(name: string, value: number): number {
  assertFinite(name, value);
  if (value < 0) throw new QuantError("DIVISION_INPUT", `${name} must be >= 0`);
  return value;
}

function positive(name: string, value: number): number {
  assertFinite(name, value);
  if (value <= 0) throw new QuantError("DIVISION_INPUT", `${name} must be > 0`);
  return value;
}

export function tradingCapital(value: number): TradingCapital {
  return nonNegative("tradingCapital", value) as TradingCapital;
}

export function divisionRevenue(value: number): DivisionRevenue {
  return nonNegative("divisionRevenue", value) as DivisionRevenue;
}

/** Signed: a division can operate at a loss. Finite only. */
export function operatingProfit(value: number): OperatingProfit {
  assertFinite("operatingProfit", value);
  return value as OperatingProfit;
}

/** Signed: negative means the division's cash is in deficit (reported, not hidden). */
export function availableBusinessCash(value: number): AvailableBusinessCash {
  assertFinite("availableBusinessCash", value);
  return value as AvailableBusinessCash;
}

// ---------------------------------------------------------------------------
// Authorization
// ---------------------------------------------------------------------------

/**
 * Explicit owner authorization record for one money movement. Single-use:
 * an account rejects a second movement carrying the same authorization id.
 * `fromDivisionId`/`toDivisionId` bind the record to one direction; use
 * `null` for the external side of a withdrawal/distribution.
 */
export interface OwnerAuthorizationRecord {
  id: string;
  authorizedBy: Actor;
  authorizedAt: string;
  purpose: string;
  fromDivisionId: string | null;
  toDivisionId: string | null;
  /** Upper bound the owner approved; the movement must not exceed it. */
  maxAmount: number;
  expiresAt?: string;
}

function assertActor(actor: Actor): void {
  if (!actor || typeof actor.id !== "string" || !actor.id.trim()) {
    throw new QuantError("DIVISION_ACTOR", "actor id must be non-empty");
  }
  if (actor.kind !== "owner" && actor.kind !== "ai" && actor.kind !== "system") {
    throw new QuantError("DIVISION_ACTOR", `unknown actor kind '${String(actor.kind)}'`);
  }
}

/** Money movement is owner-only. AI/system actors are always rejected. */
function assertOwnerActor(actor: Actor, action: string): void {
  assertActor(actor);
  if (actor.kind !== "owner") {
    throw new QuantError(
      "DIVISION_FORBIDDEN",
      `actor kind '${actor.kind}' cannot ${action}; explicit owner authorization is required`,
    );
  }
}

function assertTimestamp(name: string, value: string): number {
  const t = typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(t)) {
    throw new QuantError("DIVISION_INPUT", `${name} must be a valid ISO timestamp`);
  }
  return t;
}

export function validateOwnerAuthorization(
  authorization: OwnerAuthorizationRecord | undefined,
  expected: {
    fromDivisionId: string | null;
    toDivisionId: string | null;
    amount: number;
    at: string;
  },
): OwnerAuthorizationRecord {
  if (!authorization) {
    throw new QuantError(
      "DIVISION_AUTHORIZATION_REQUIRED",
      "transfer blocked: no owner authorization record",
    );
  }
  if (!authorization.id?.trim() || !authorization.purpose?.trim()) {
    throw new QuantError("DIVISION_AUTHORIZATION_INVALID", "authorization id/purpose required");
  }
  assertOwnerActor(authorization.authorizedBy, "authorize division transfers");
  positive("authorization.maxAmount", authorization.maxAmount);
  if (expected.amount > authorization.maxAmount) {
    throw new QuantError(
      "DIVISION_AUTHORIZATION_INVALID",
      "amount exceeds the authorized maximum",
    );
  }
  if (
    authorization.fromDivisionId !== expected.fromDivisionId ||
    authorization.toDivisionId !== expected.toDivisionId
  ) {
    throw new QuantError(
      "DIVISION_AUTHORIZATION_INVALID",
      "authorization is bound to a different from/to division pair",
    );
  }
  const at = assertTimestamp("timestamp", expected.at);
  const authorizedAt = assertTimestamp("authorization.authorizedAt", authorization.authorizedAt);
  if (authorizedAt > at) {
    throw new QuantError("DIVISION_AUTHORIZATION_INVALID", "authorization postdates the movement");
  }
  if (authorization.expiresAt !== undefined) {
    const expiresAt = assertTimestamp("authorization.expiresAt", authorization.expiresAt);
    if (expiresAt <= at) {
      throw new QuantError("DIVISION_AUTHORIZATION_INVALID", "authorization expired");
    }
  }
  return authorization;
}

// ---------------------------------------------------------------------------
// Risk budget, entries, report
// ---------------------------------------------------------------------------

/** Independent division risk budget. Zero means "none permitted" (fail-closed). */
export interface DivisionRiskBudget {
  maxTradingCapital: number;
  maxOperationalExpenses: number;
  maxVerifiedLoss: number;
}

export type DivisionEntryKind =
  | "capital_deposit"
  | "capital_withdrawal"
  | "transfer_in"
  | "transfer_out"
  | "verified_revenue"
  | "verified_trading_loss"
  | "operational_expense"
  | "profit_distribution"
  | "simulated_pnl";

export type OperationalExpenseCategory =
  | "data"
  | "infrastructure"
  | "software"
  | "compliance"
  | "trading_fees"
  | "other";

export interface DivisionEntry {
  kind: DivisionEntryKind;
  /** Signed only for simulated_pnl; all other kinds store a positive magnitude. */
  amount: number;
  timestamp: string;
  note: string;
  actorId: string;
  counterpartyDivisionId?: string;
  authorizationId?: string;
  evidenceRef?: string;
  expenseCategory?: OperationalExpenseCategory;
}

export interface DivisionPerformanceReport {
  divisionId: string;
  mode: QuantMode;
  environment: Environment;
  // The four distinct money concepts — never merged into one another.
  tradingCapital: TradingCapital;
  verifiedBusinessRevenue: DivisionRevenue;
  operatingProfit: OperatingProfit;
  availableBusinessCash: AvailableBusinessCash;
  /** Capital movements (explicitly NOT revenue). */
  capitalDeposits: number;
  capitalWithdrawals: number;
  transfersIn: number;
  transfersOut: number;
  netCapitalContributed: number;
  verifiedTradingLosses: number;
  operationalExpenses: number;
  profitDistributions: number;
  /**
   * Simulated results live here and ONLY here. They are excluded from
   * revenue, operating profit and cash by construction; there is
   * deliberately no field that adds simulated P&L to verified revenue.
   */
  simulatedPnl: {
    amount: number;
    includedInRevenue: false;
    includedInOperatingProfit: false;
    includedInAvailableCash: false;
  };
  riskBudget: DivisionRiskBudget & {
    capitalUtilization: number;
    remainingCapitalCapacity: number;
    remainingOperationalExpenseBudget: number;
    verifiedLossBudgetBreached: boolean;
  };
  entryCount: number;
  disclaimer: string;
}

export interface QuantDivisionOptions {
  divisionId?: string;
  mode?: QuantMode;
  riskBudget: DivisionRiskBudget;
}

interface MoneyMovementInput {
  amount: number;
  actor: Actor;
  timestamp: string;
  note?: string;
}

export class QuantDivisionAccount {
  public readonly divisionId: string;
  public readonly mode: QuantMode;
  private riskBudget: DivisionRiskBudget;
  private readonly entries: DivisionEntry[] = [];
  private readonly usedAuthorizationIds = new Set<string>();

  public constructor(options: QuantDivisionOptions) {
    this.divisionId = options.divisionId?.trim() || "trinity-quant";
    this.mode = options.mode ?? DEFAULT_QUANT_MODE;
    this.riskBudget = QuantDivisionAccount.validateRiskBudget(options.riskBudget);
  }

  private static validateRiskBudget(budget: DivisionRiskBudget): DivisionRiskBudget {
    if (!budget) throw new QuantError("DIVISION_INPUT", "riskBudget is required");
    return {
      maxTradingCapital: nonNegative("riskBudget.maxTradingCapital", budget.maxTradingCapital),
      maxOperationalExpenses: nonNegative(
        "riskBudget.maxOperationalExpenses",
        budget.maxOperationalExpenses,
      ),
      maxVerifiedLoss: nonNegative("riskBudget.maxVerifiedLoss", budget.maxVerifiedLoss),
    };
  }

  /** Only the owner may resize the division's independent risk budget. */
  public setRiskBudget(budget: DivisionRiskBudget, actor: Actor): void {
    assertOwnerActor(actor, "change the division risk budget");
    this.riskBudget = QuantDivisionAccount.validateRiskBudget(budget);
  }

  private sum(kind: DivisionEntryKind): number {
    return this.entries.filter((e) => e.kind === kind).reduce((a, e) => a + e.amount, 0);
  }

  private record(entry: DivisionEntry): DivisionEntry {
    assertTimestamp("timestamp", entry.timestamp);
    this.entries.push(entry);
    return entry;
  }

  private consumeAuthorization(
    authorization: OwnerAuthorizationRecord | undefined,
    expected: Parameters<typeof validateOwnerAuthorization>[1],
  ): OwnerAuthorizationRecord {
    const valid = validateOwnerAuthorization(authorization, expected);
    if (this.usedAuthorizationIds.has(valid.id)) {
      throw new QuantError(
        "DIVISION_AUTHORIZATION_INVALID",
        "authorization already used (single-use records only)",
      );
    }
    this.usedAuthorizationIds.add(valid.id);
    return valid;
  }

  // -- derived balances -----------------------------------------------------

  public tradingCapitalBalance(): TradingCapital {
    const capital =
      this.sum("capital_deposit") +
      this.sum("transfer_in") -
      this.sum("capital_withdrawal") -
      this.sum("transfer_out");
    return tradingCapital(capital);
  }

  public verifiedRevenueBalance(): DivisionRevenue {
    return divisionRevenue(this.sum("verified_revenue"));
  }

  public operatingProfitBalance(): OperatingProfit {
    return operatingProfit(
      this.sum("verified_revenue") -
        this.sum("verified_trading_loss") -
        this.sum("operational_expense"),
    );
  }

  public availableCashBalance(): AvailableBusinessCash {
    const retainedProfit = this.operatingProfitBalance() - this.sum("profit_distribution");
    return availableBusinessCash(this.tradingCapitalBalance() + retainedProfit);
  }

  // -- capital movements (never revenue) ------------------------------------

  /**
   * Owner capital deposit. Increases trading capital only; it is not, and
   * can never be reported as, revenue.
   */
  public depositCapital(input: MoneyMovementInput): DivisionEntry {
    assertOwnerActor(input.actor, "deposit division capital");
    const amount = positive("amount", input.amount);
    this.assertCapitalCapacity(amount);
    return this.record({
      kind: "capital_deposit",
      amount,
      timestamp: input.timestamp,
      note: input.note ?? "capital deposit (not revenue)",
      actorId: input.actor.id,
    });
  }

  public assertCapitalCapacity(additional: number): void {
    positive("amount", additional);
    if (this.tradingCapitalBalance() + additional > this.riskBudget.maxTradingCapital) {
      throw new QuantError(
        "DIVISION_RISK_BUDGET",
        "movement would exceed the division maxTradingCapital risk budget",
      );
    }
  }

  /** Capital withdrawal: owner actor + explicit authorization record required. */
  public withdrawCapital(
    input: MoneyMovementInput & { authorization?: OwnerAuthorizationRecord },
  ): DivisionEntry {
    assertOwnerActor(input.actor, "withdraw division capital");
    const amount = positive("amount", input.amount);
    if (amount > this.tradingCapitalBalance()) {
      throw new QuantError("DIVISION_INPUT", "withdrawal exceeds trading capital");
    }
    const authorization = this.consumeAuthorization(input.authorization, {
      fromDivisionId: this.divisionId,
      toDivisionId: null,
      amount,
      at: input.timestamp,
    });
    return this.record({
      kind: "capital_withdrawal",
      amount,
      timestamp: input.timestamp,
      note: input.note ?? "capital withdrawal (not negative revenue)",
      actorId: input.actor.id,
      authorizationId: authorization.id,
    });
  }

  /**
   * Transfer INTO this division (e.g. from another business). This is the
   * only way other-business money can arrive: never automatic, never by an
   * AI/system actor, always with an explicit owner authorization record
   * bound to the exact from/to pair. Counted as capital, never revenue.
   */
  public transferIn(
    input: MoneyMovementInput & {
      fromDivisionId: string;
      authorization?: OwnerAuthorizationRecord;
      automatic?: boolean;
    },
  ): DivisionEntry {
    this.assertCanTransferIn(input);
    const authorization = this.consumeAuthorization(input.authorization, {
      fromDivisionId: input.fromDivisionId,
      toDivisionId: this.divisionId,
      amount: input.amount,
      at: input.timestamp,
    });
    return this.record({
      kind: "transfer_in",
      amount: input.amount,
      timestamp: input.timestamp,
      note: input.note ?? "inter-division transfer in (capital, not revenue)",
      actorId: input.actor.id,
      counterpartyDivisionId: input.fromDivisionId,
      authorizationId: authorization.id,
    });
  }

  /** Dry-run validation for transferIn (no mutation), for atomic pairing. */
  public assertCanTransferIn(
    input: MoneyMovementInput & {
      fromDivisionId: string;
      authorization?: OwnerAuthorizationRecord;
      automatic?: boolean;
    },
  ): void {
    if (input.automatic) {
      throw new QuantError(
        "DIVISION_AUTO_REINVESTMENT_FORBIDDEN",
        "auto-reinvestment of other-business revenue is forbidden; explicit owner authorization per transfer is required",
      );
    }
    assertOwnerActor(input.actor, "transfer funds into the division");
    positive("amount", input.amount);
    assertTimestamp("timestamp", input.timestamp);
    if (!input.fromDivisionId?.trim() || input.fromDivisionId === this.divisionId) {
      throw new QuantError("DIVISION_INPUT", "fromDivisionId must be another division");
    }
    validateOwnerAuthorization(input.authorization, {
      fromDivisionId: input.fromDivisionId,
      toDivisionId: this.divisionId,
      amount: input.amount,
      at: input.timestamp,
    });
    if (
      input.authorization &&
      this.usedAuthorizationIds.has(input.authorization.id)
    ) {
      throw new QuantError(
        "DIVISION_AUTHORIZATION_INVALID",
        "authorization already used (single-use records only)",
      );
    }
    this.assertCapitalCapacity(input.amount);
  }

  /** Transfer OUT to another division: same owner-authorization gate. */
  public transferOut(
    input: MoneyMovementInput & {
      toDivisionId: string;
      authorization?: OwnerAuthorizationRecord;
      automatic?: boolean;
    },
  ): DivisionEntry {
    this.assertCanTransferOut(input);
    const authorization = this.consumeAuthorization(input.authorization, {
      fromDivisionId: this.divisionId,
      toDivisionId: input.toDivisionId,
      amount: input.amount,
      at: input.timestamp,
    });
    return this.record({
      kind: "transfer_out",
      amount: input.amount,
      timestamp: input.timestamp,
      note: input.note ?? "inter-division transfer out (capital, not an expense)",
      actorId: input.actor.id,
      counterpartyDivisionId: input.toDivisionId,
      authorizationId: authorization.id,
    });
  }

  /** Dry-run validation for transferOut (no mutation), for atomic pairing. */
  public assertCanTransferOut(
    input: MoneyMovementInput & {
      toDivisionId: string;
      authorization?: OwnerAuthorizationRecord;
      automatic?: boolean;
    },
  ): void {
    if (input.automatic) {
      throw new QuantError(
        "DIVISION_AUTO_REINVESTMENT_FORBIDDEN",
        "automatic inter-division transfers are forbidden; explicit owner authorization per transfer is required",
      );
    }
    assertOwnerActor(input.actor, "transfer funds out of the division");
    positive("amount", input.amount);
    assertTimestamp("timestamp", input.timestamp);
    if (!input.toDivisionId?.trim() || input.toDivisionId === this.divisionId) {
      throw new QuantError("DIVISION_INPUT", "toDivisionId must be another division");
    }
    validateOwnerAuthorization(input.authorization, {
      fromDivisionId: this.divisionId,
      toDivisionId: input.toDivisionId,
      amount: input.amount,
      at: input.timestamp,
    });
    if (
      input.authorization &&
      this.usedAuthorizationIds.has(input.authorization.id)
    ) {
      throw new QuantError(
        "DIVISION_AUTHORIZATION_INVALID",
        "authorization already used (single-use records only)",
      );
    }
    if (input.amount > this.tradingCapitalBalance()) {
      throw new QuantError("DIVISION_INPUT", "transfer out exceeds trading capital");
    }
  }

  /**
   * Auto-reinvestment entry point, present so the policy is explicit and
   * testable: it always fails closed, whoever asks.
   */
  public requestAutoReinvestment(input: {
    amount: number;
    fromDivisionId: string;
    actor: Actor;
  }): never {
    assertActor(input.actor);
    positive("amount", input.amount);
    throw new QuantError(
      "DIVISION_AUTO_REINVESTMENT_FORBIDDEN",
      `auto-reinvestment from '${input.fromDivisionId}' is forbidden; each transfer in requires an explicit owner authorization record`,
    );
  }

  // -- verified business results (evidence required) -------------------------

  /**
   * Verified business revenue. Requires an evidence reference (e.g. a
   * settled-transaction / broker-statement id from the existing financial
   * system of record). Simulated results must use recordSimulatedPnl.
   */
  public recordVerifiedRevenue(
    input: MoneyMovementInput & { evidenceRef: string },
  ): DivisionEntry {
    assertActor(input.actor);
    if (input.actor.kind === "ai") {
      throw new QuantError(
        "DIVISION_FORBIDDEN",
        "an AI actor cannot declare verified business revenue",
      );
    }
    const amount = positive("amount", input.amount);
    if (!input.evidenceRef?.trim()) {
      throw new QuantError(
        "DIVISION_INPUT",
        "verified revenue requires an evidenceRef; unverified amounts belong in simulated P&L",
      );
    }
    return this.record({
      kind: "verified_revenue",
      amount,
      timestamp: input.timestamp,
      note: input.note ?? "verified business revenue",
      actorId: input.actor.id,
      evidenceRef: input.evidenceRef,
    });
  }

  public recordVerifiedTradingLoss(
    input: MoneyMovementInput & { evidenceRef: string },
  ): DivisionEntry {
    assertActor(input.actor);
    if (input.actor.kind === "ai") {
      throw new QuantError(
        "DIVISION_FORBIDDEN",
        "an AI actor cannot declare verified trading losses",
      );
    }
    const amount = positive("amount", input.amount);
    if (!input.evidenceRef?.trim()) {
      throw new QuantError("DIVISION_INPUT", "verified trading loss requires an evidenceRef");
    }
    return this.record({
      kind: "verified_trading_loss",
      amount,
      timestamp: input.timestamp,
      note: input.note ?? "verified trading loss",
      actorId: input.actor.id,
      evidenceRef: input.evidenceRef,
    });
  }

  /** Operational expenses, tracked against the division's own opex budget. */
  public recordOperationalExpense(
    input: MoneyMovementInput & { category: OperationalExpenseCategory },
  ): DivisionEntry {
    assertActor(input.actor);
    const amount = positive("amount", input.amount);
    const categories: OperationalExpenseCategory[] = [
      "data",
      "infrastructure",
      "software",
      "compliance",
      "trading_fees",
      "other",
    ];
    if (!categories.includes(input.category)) {
      throw new QuantError("DIVISION_INPUT", `unknown expense category '${String(input.category)}'`);
    }
    if (this.sum("operational_expense") + amount > this.riskBudget.maxOperationalExpenses) {
      throw new QuantError(
        "DIVISION_RISK_BUDGET",
        "expense would exceed the division maxOperationalExpenses risk budget",
      );
    }
    return this.record({
      kind: "operational_expense",
      amount,
      timestamp: input.timestamp,
      note: input.note ?? `operational expense (${input.category})`,
      actorId: input.actor.id,
      expenseCategory: input.category,
    });
  }

  /** Distribute retained operating profit to the owner (authorization-gated). */
  public distributeOperatingProfit(
    input: MoneyMovementInput & { authorization?: OwnerAuthorizationRecord },
  ): DivisionEntry {
    assertOwnerActor(input.actor, "distribute division operating profit");
    const amount = positive("amount", input.amount);
    const retained = this.operatingProfitBalance() - this.sum("profit_distribution");
    if (amount > retained) {
      throw new QuantError(
        "DIVISION_INPUT",
        "distribution exceeds retained operating profit (simulated P&L is not distributable)",
      );
    }
    const authorization = this.consumeAuthorization(input.authorization, {
      fromDivisionId: this.divisionId,
      toDivisionId: null,
      amount,
      at: input.timestamp,
    });
    return this.record({
      kind: "profit_distribution",
      amount,
      timestamp: input.timestamp,
      note: input.note ?? "operating profit distribution",
      actorId: input.actor.id,
      authorizationId: authorization.id,
    });
  }

  // -- simulated results (never revenue) -------------------------------------

  /**
   * Simulated P&L (research/backtest/paper/shadow). Signed. Kept in its own
   * bucket; it never touches revenue, operating profit or available cash.
   */
  public recordSimulatedPnl(input: {
    amount: number;
    actor: Actor;
    timestamp: string;
    note?: string;
  }): DivisionEntry {
    assertActor(input.actor);
    assertFinite("amount", input.amount);
    if (environmentOf(this.mode) === "live") {
      throw new QuantError(
        "DIVISION_INPUT",
        "simulated P&L cannot be recorded on a restricted_live division account",
      );
    }
    return this.record({
      kind: "simulated_pnl",
      amount: input.amount,
      timestamp: input.timestamp,
      note: input.note ?? "simulated P&L (not verified business revenue)",
      actorId: input.actor.id,
    });
  }

  // -- reporting --------------------------------------------------------------

  public report(): DivisionPerformanceReport {
    const capital = this.tradingCapitalBalance();
    const operationalExpenses = this.sum("operational_expense");
    const verifiedLosses = this.sum("verified_trading_loss");
    return {
      divisionId: this.divisionId,
      mode: this.mode,
      environment: environmentOf(this.mode),
      tradingCapital: capital,
      verifiedBusinessRevenue: this.verifiedRevenueBalance(),
      operatingProfit: this.operatingProfitBalance(),
      availableBusinessCash: this.availableCashBalance(),
      capitalDeposits: this.sum("capital_deposit"),
      capitalWithdrawals: this.sum("capital_withdrawal"),
      transfersIn: this.sum("transfer_in"),
      transfersOut: this.sum("transfer_out"),
      netCapitalContributed: capital,
      verifiedTradingLosses: verifiedLosses,
      operationalExpenses,
      profitDistributions: this.sum("profit_distribution"),
      simulatedPnl: {
        amount: this.sum("simulated_pnl"),
        includedInRevenue: false,
        includedInOperatingProfit: false,
        includedInAvailableCash: false,
      },
      riskBudget: {
        ...this.riskBudget,
        capitalUtilization:
          this.riskBudget.maxTradingCapital > 0
            ? capital / this.riskBudget.maxTradingCapital
            : 0,
        remainingCapitalCapacity: this.riskBudget.maxTradingCapital - capital,
        remainingOperationalExpenseBudget:
          this.riskBudget.maxOperationalExpenses - operationalExpenses,
        verifiedLossBudgetBreached: verifiedLosses > this.riskBudget.maxVerifiedLoss,
      },
      entryCount: this.entries.length,
      disclaimer:
        "Simulated P&L is not verified business revenue and is excluded from " +
        "revenue, operating profit and available cash. Past or simulated " +
        "performance does not promise or guarantee future returns.",
    };
  }

  public listEntries(): DivisionEntry[] {
    return this.entries.map((e) => ({ ...e }));
  }
}

/**
 * Transfer between two division accounts. Both sides are dry-run validated
 * before either mutates, so a blocked transfer leaves both accounts
 * untouched. Without an owner authorization record this always throws.
 */
export function transferBetweenDivisions(
  source: QuantDivisionAccount,
  target: QuantDivisionAccount,
  input: MoneyMovementInput & {
    authorization?: OwnerAuthorizationRecord;
    automatic?: boolean;
  },
): { out: DivisionEntry; into: DivisionEntry } {
  if (source.divisionId === target.divisionId) {
    throw new QuantError("DIVISION_INPUT", "source and target divisions must differ");
  }
  source.assertCanTransferOut({ ...input, toDivisionId: target.divisionId });
  target.assertCanTransferIn({ ...input, fromDivisionId: source.divisionId });
  const out = source.transferOut({ ...input, toDivisionId: target.divisionId });
  const into = target.transferIn({ ...input, fromDivisionId: source.divisionId });
  return { out, into };
}
