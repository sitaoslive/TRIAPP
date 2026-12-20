import { spreadBps } from "./market-data.js";
import { modeAllowsOrderRouting } from "./modes.js";
import type { QuantEmergencyControls } from "./emergency.js";
import type {
  AccountSnapshot,
  AssetClass,
  Quote,
  QuantMode,
  Side,
} from "./types.js";

/**
 * SENTINEL risk engine — fail-closed. Every limit is checked; any missing
 * input (quote, authorization, freshness) is a rejection, never a pass.
 * Leverage/margin/short/options/futures/derivatives/unapproved crypto are
 * DISABLED by default and rejected unless the owner explicitly enables a
 * capability in config (and even then all other limits still apply).
 */

export interface CapabilityFlags {
  allowShort: boolean;
  allowLeverage: boolean;
  allowMargin: boolean;
  allowOptions: boolean;
  allowFutures: boolean;
  allowDerivatives: boolean;
  /** Symbols explicitly approved for crypto spot; empty = crypto disabled. */
  approvedCryptoSymbols: string[];
}

export const DEFAULT_CAPABILITIES: CapabilityFlags = {
  allowShort: false,
  allowLeverage: false,
  allowMargin: false,
  allowOptions: false,
  allowFutures: false,
  allowDerivatives: false,
  approvedCryptoSymbols: [],
};

export interface RiskLimits {
  maxOrderNotional: number;
  maxPositionNotional: number;
  /** Max gross exposure as fraction of equity (1 = fully invested, no leverage). */
  maxGrossExposurePct: number;
  maxAssetExposurePct: number;
  maxSectorExposurePct: number;
  /** Max combined exposure to a declared correlated group, fraction of equity. */
  maxCorrelatedExposurePct: number;
  correlatedGroups: Record<string, string[]>; // group -> symbols
  maxDailyLoss: number;
  maxDrawdownPct: number;
  maxOrdersPerHour: number;
  maxOpenOrders: number;
  maxSlippageBps: number;
  maxSpreadBps: number;
  minLiquidityVolume: number;
  minCashReserve: number;
  maxDataAgeMs: number;
  universe: string[];
  /** Trading session in UTC hours [startHour, endHour); empty = always closed (fail-closed). */
  sessionUtcHours: Array<[number, number]>;
  authorizedStrategies: string[];
  authorizedAccounts: string[];
  capabilities: CapabilityFlags;
}

export const DEFAULT_RISK_LIMITS: RiskLimits = {
  maxOrderNotional: 1_000,
  maxPositionNotional: 5_000,
  maxGrossExposurePct: 1,
  maxAssetExposurePct: 0.25,
  maxSectorExposurePct: 0.4,
  maxCorrelatedExposurePct: 0.4,
  correlatedGroups: {},
  maxDailyLoss: 200,
  maxDrawdownPct: 0.1,
  maxOrdersPerHour: 20,
  maxOpenOrders: 10,
  maxSlippageBps: 50,
  maxSpreadBps: 100,
  minLiquidityVolume: 100_000,
  minCashReserve: 0,
  maxDataAgeMs: 15 * 60 * 1000,
  universe: [],
  sessionUtcHours: [],
  authorizedStrategies: [],
  authorizedAccounts: [],
  capabilities: DEFAULT_CAPABILITIES,
};

export interface OrderIntentDraft {
  symbol: string;
  side: Side;
  quantity: number;
  assetClass: AssetClass;
  sector?: string;
  strategyId: string;
  accountId: string;
  mode: QuantMode;
  /** Reference/expected price used for slippage check. */
  referencePrice: number;
  usesMargin?: boolean;
  leverageMultiple?: number;
}

export interface RiskContext {
  account: AccountSnapshot;
  quote?: Quote;
  /** Latest bar volume for liquidity check. */
  latestVolume?: number;
  /** Timestamp of newest market data used for the decision. */
  dataTimestamp?: string;
  /** Current market prices by symbol for exposure valuation. */
  prices: Record<string, number>;
  now: Date;
  emergency?: QuantEmergencyControls;
}

export interface RiskDecision {
  approved: boolean;
  /** Machine-readable rejection codes; empty when approved. */
  rejections: string[];
  notional: number;
}

export function evaluateOrder(
  draft: OrderIntentDraft,
  limits: RiskLimits,
  ctx: RiskContext,
): RiskDecision {
  const rejections: string[] = [];
  const price = ctx.quote?.last ?? draft.referencePrice;
  const notional = Math.abs(draft.quantity) * price;
  const equity = ctx.account.equity;
  const reject = (code: string) => rejections.push(code);

  if (!modeAllowsOrderRouting(draft.mode)) reject("MODE_NOT_ROUTABLE");
  if (draft.accountId !== ctx.account.accountId) reject("ACCOUNT_MISMATCH");
  if (!limits.authorizedAccounts.includes(draft.accountId)) reject("ACCOUNT_NOT_AUTHORIZED");
  if (!limits.authorizedStrategies.includes(draft.strategyId)) reject("STRATEGY_NOT_AUTHORIZED");
  if (ctx.emergency?.isHalted(draft.accountId, draft.strategyId)) reject("EMERGENCY_HALT");
  if (!limits.universe.includes(draft.symbol)) reject("NOT_IN_UNIVERSE");
  if (!(draft.quantity > 0) || !Number.isFinite(draft.quantity)) reject("INVALID_QUANTITY");
  if (!(price > 0) || !Number.isFinite(price)) reject("INVALID_PRICE");

  // Disabled-by-default capabilities.
  const held = ctx.account.positions.find((p) => p.symbol === draft.symbol);
  const heldQty = held?.quantity ?? 0;
  const resultingQty = draft.side === "buy" ? heldQty + draft.quantity : heldQty - draft.quantity;
  if (resultingQty < 0 && !limits.capabilities.allowShort) reject("SHORT_DISABLED");
  if (draft.usesMargin && !limits.capabilities.allowMargin) reject("MARGIN_DISABLED");
  if ((draft.leverageMultiple ?? 1) > 1 && !limits.capabilities.allowLeverage) reject("LEVERAGE_DISABLED");
  if (draft.assetClass === "option" && !limits.capabilities.allowOptions) reject("OPTIONS_DISABLED");
  if (draft.assetClass === "future" && !limits.capabilities.allowFutures) reject("FUTURES_DISABLED");
  if (draft.assetClass === "derivative" && !limits.capabilities.allowDerivatives) reject("DERIVATIVES_DISABLED");
  if (draft.assetClass === "leveraged_etf" && !limits.capabilities.allowLeverage) reject("LEVERAGE_DISABLED");
  if (draft.assetClass === "crypto_spot" && !limits.capabilities.approvedCryptoSymbols.includes(draft.symbol)) {
    reject("CRYPTO_NOT_APPROVED");
  }

  // Freshness / quote quality (fail-closed on missing data).
  if (!ctx.dataTimestamp || Number.isNaN(Date.parse(ctx.dataTimestamp))) {
    reject("MISSING_DATA_TIMESTAMP");
  } else if (ctx.now.getTime() - Date.parse(ctx.dataTimestamp) > limits.maxDataAgeMs) {
    reject("STALE_DATA");
  }
  if (!ctx.quote) {
    reject("MISSING_QUOTE");
  } else {
    if (spreadBps(ctx.quote) > limits.maxSpreadBps) reject("SPREAD_TOO_WIDE");
    const slippageBps = draft.referencePrice > 0
      ? (Math.abs(ctx.quote.last - draft.referencePrice) / draft.referencePrice) * 10_000
      : Number.POSITIVE_INFINITY;
    if (slippageBps > limits.maxSlippageBps) reject("SLIPPAGE_TOO_HIGH");
  }
  if (ctx.latestVolume === undefined || ctx.latestVolume < limits.minLiquidityVolume) {
    reject("INSUFFICIENT_LIQUIDITY");
  }

  // Session (fail-closed: no configured session = closed).
  const hour = ctx.now.getUTCHours();
  if (!limits.sessionUtcHours.some(([start, end]) => hour >= start && hour < end)) {
    reject("OUTSIDE_SESSION");
  }

  // Size / exposure limits.
  if (notional > limits.maxOrderNotional) reject("ORDER_NOTIONAL_LIMIT");
  const resultingPositionNotional = Math.abs(resultingQty) * price;
  if (resultingPositionNotional > limits.maxPositionNotional) reject("POSITION_NOTIONAL_LIMIT");
  if (equity <= 0) reject("NON_POSITIVE_EQUITY");

  const positionValue = (symbol: string, qty: number): number => {
    const p = symbol === draft.symbol ? price : ctx.prices[symbol];
    return p !== undefined && p > 0 ? Math.abs(qty) * p : Number.POSITIVE_INFINITY; // unknown price = fail closed
  };
  let gross = 0;
  const sectorExposure = new Map<string, number>();
  const symbolExposure = new Map<string, number>();
  const symbols = new Set([...ctx.account.positions.map((p) => p.symbol), draft.symbol]);
  for (const symbol of symbols) {
    const pos = ctx.account.positions.find((p) => p.symbol === symbol);
    const qty = symbol === draft.symbol ? resultingQty : (pos?.quantity ?? 0);
    if (qty === 0) continue;
    const value = positionValue(symbol, qty);
    gross += value;
    symbolExposure.set(symbol, value);
    const sector = symbol === draft.symbol ? draft.sector : pos?.sector;
    if (sector) sectorExposure.set(sector, (sectorExposure.get(sector) ?? 0) + value);
  }
  if (equity > 0) {
    if (gross / equity > limits.maxGrossExposurePct) reject("GROSS_EXPOSURE_LIMIT");
    if ((symbolExposure.get(draft.symbol) ?? 0) / equity > limits.maxAssetExposurePct) reject("ASSET_EXPOSURE_LIMIT");
    if (draft.sector && (sectorExposure.get(draft.sector) ?? 0) / equity > limits.maxSectorExposurePct) {
      reject("SECTOR_EXPOSURE_LIMIT");
    }
    for (const members of Object.values(limits.correlatedGroups)) {
      if (!members.includes(draft.symbol)) continue;
      const groupValue = members.reduce((a, s) => a + (symbolExposure.get(s) ?? 0), 0);
      if (groupValue / equity > limits.maxCorrelatedExposurePct) reject("CORRELATED_EXPOSURE_LIMIT");
    }
  }

  // Loss / drawdown / frequency / cash.
  if (ctx.account.dailyRealizedPnl <= -limits.maxDailyLoss) reject("DAILY_LOSS_LIMIT");
  if (ctx.account.peakEquity > 0 && equity / ctx.account.peakEquity - 1 <= -limits.maxDrawdownPct) {
    reject("DRAWDOWN_LIMIT");
  }
  if (ctx.account.ordersLastHour >= limits.maxOrdersPerHour) reject("ORDER_FREQUENCY_LIMIT");
  if (ctx.account.openOrderCount >= limits.maxOpenOrders) reject("OPEN_ORDERS_LIMIT");
  if (draft.side === "buy" && ctx.account.cash - notional < limits.minCashReserve) {
    reject("MIN_CASH_RESERVE");
  }

  return { approved: rejections.length === 0, rejections, notional };
}
