import { environmentOf, type Environment } from "./analytics.js";
import { QuantError, type QuantMode } from "./types.js";

/**
 * Quant business financial reporting separation.
 * Capital, deposits, withdrawals, realized/unrealized P&L and fees are
 * distinct ledgers. Deposits are NEVER revenue. No auto-transfer: moving
 * money out requires explicit owner authorization (enforced here as a
 * policy check; actual transfer rails are out of scope / not fabricated).
 */

export type LedgerEntryKind =
  | "deposit"
  | "withdrawal"
  | "realized_pnl"
  | "unrealized_pnl_mark"
  | "fee"
  | "interest";

export interface LedgerEntry {
  kind: LedgerEntryKind;
  amount: number; // signed: deposits/realized gains positive, withdrawals/fees negative
  timestamp: string;
  note: string;
  environment: Environment;
}

export interface FinancialSummary {
  environment: Environment;
  totalDeposits: number;
  totalWithdrawals: number;
  netCapitalContributed: number;
  realizedPnl: number;
  unrealizedPnl: number;
  fees: number;
  interest: number;
  /** Trading profit only — excludes deposits/withdrawals by construction. */
  netTradingPnl: number;
  /** Equity implied by ledger: net capital + trading P&L. */
  impliedEquity: number;
}

export class QuantLedger {
  private readonly entries: LedgerEntry[] = [];
  public readonly mode: QuantMode;

  public constructor(mode: QuantMode) {
    this.mode = mode;
  }

  public record(entry: Omit<LedgerEntry, "environment">): LedgerEntry {
    if (!Number.isFinite(entry.amount)) throw new QuantError("LEDGER_INPUT", "amount must be finite");
    if (entry.kind === "deposit" && entry.amount <= 0) throw new QuantError("LEDGER_INPUT", "deposit must be > 0");
    if (entry.kind === "withdrawal" && entry.amount >= 0) throw new QuantError("LEDGER_INPUT", "withdrawal must be < 0");
    if (entry.kind === "fee" && entry.amount > 0) throw new QuantError("LEDGER_INPUT", "fee must be <= 0");
    const full: LedgerEntry = { ...entry, environment: environmentOf(this.mode) };
    this.entries.push(full);
    return full;
  }

  public summary(): FinancialSummary {
    const sum = (kind: LedgerEntryKind) =>
      this.entries.filter((e) => e.kind === kind).reduce((a, e) => a + e.amount, 0);
    const deposits = sum("deposit");
    const withdrawals = sum("withdrawal");
    const realized = sum("realized_pnl");
    const unrealized = sum("unrealized_pnl_mark");
    const fees = sum("fee");
    const interest = sum("interest");
    const netTradingPnl = realized + unrealized + fees + interest;
    return {
      environment: environmentOf(this.mode),
      totalDeposits: deposits,
      totalWithdrawals: withdrawals,
      netCapitalContributed: deposits + withdrawals,
      realizedPnl: realized,
      unrealizedPnl: unrealized,
      fees,
      interest,
      netTradingPnl,
      impliedEquity: deposits + withdrawals + netTradingPnl,
    };
  }

  public list(): LedgerEntry[] {
    return [...this.entries];
  }
}

/** Withdrawals/transfers are never automatic; owner authorization is mandatory. */
export function authorizeWithdrawal(input: {
  amount: number;
  actorKind: "owner" | "ai" | "system";
  explicitOwnerConfirmation: boolean;
}): { authorized: true } {
  if (input.actorKind !== "owner" || !input.explicitOwnerConfirmation) {
    throw new QuantError("WITHDRAWAL_FORBIDDEN", "withdrawals require explicit owner authorization; no auto-transfer");
  }
  if (!(input.amount > 0)) throw new QuantError("WITHDRAWAL_INPUT", "amount must be > 0");
  return { authorized: true };
}
