import { DEFAULT_QUANT_MODE, QuantError, type Actor, type QuantMode } from "./types.js";

/**
 * Mode governance. restricted_live requires ALL THREE, independently:
 *  1. explicit owner authorization flag (owner actor, recorded),
 *  2. a certification record (strategy/account certified, not expired),
 *  3. a complete risk config.
 * An AI actor can never change mode. Paper and live credentials/accounts/
 * queues must be distinct — enforced at config validation.
 */

export interface RiskConfigRef {
  maxOrderNotional: number;
  maxDailyLoss: number;
  maxDrawdownPct: number;
}

export interface Certification {
  id: string;
  strategyId: string;
  accountId: string;
  certifiedBy: string;
  certifiedAt: string;
  expiresAt: string;
}

export interface AccountBinding {
  accountId: string;
  mode: QuantMode;
  /** Opaque credential reference (vault key name), never a raw secret. */
  credentialRef: string;
  queueName: string;
}

export interface QuantConfig {
  mode: QuantMode;
  ownerLiveAuthorization: boolean;
  ownerLiveAuthorizedBy?: string;
  ownerLiveAuthorizedAt?: string;
  certification?: Certification;
  risk?: RiskConfigRef;
  accounts: AccountBinding[];
}

export function defaultQuantConfig(paperAccount: AccountBinding): QuantConfig {
  if (paperAccount.mode !== "paper") {
    throw new QuantError("MODE_ACCOUNT_MISMATCH", "default account binding must be paper");
  }
  return { mode: DEFAULT_QUANT_MODE, ownerLiveAuthorization: false, accounts: [paperAccount] };
}

export function validateQuantConfig(config: QuantConfig, now: Date = new Date()): string[] {
  const problems: string[] = [];
  // Separation: paper vs live credentials, accounts and queues must differ.
  const paper = config.accounts.filter((a) => a.mode === "paper");
  const live = config.accounts.filter((a) => a.mode === "restricted_live");
  for (const p of paper) {
    for (const l of live) {
      if (p.accountId === l.accountId) problems.push("paper and live share an accountId");
      if (p.credentialRef === l.credentialRef) problems.push("paper and live share a credentialRef");
      if (p.queueName === l.queueName) problems.push("paper and live share a queueName");
    }
  }
  const seenAccounts = new Set<string>();
  for (const a of config.accounts) {
    if (!a.accountId.trim() || !a.credentialRef.trim() || !a.queueName.trim()) {
      problems.push("account binding has empty accountId/credentialRef/queueName");
    }
    if (seenAccounts.has(a.accountId)) problems.push(`duplicate accountId ${a.accountId}`);
    seenAccounts.add(a.accountId);
  }
  if (config.mode === "restricted_live") {
    problems.push(...liveGateProblems(config, now));
    if (live.length === 0) problems.push("restricted_live mode has no live account binding");
  }
  return problems;
}

export function liveGateProblems(config: QuantConfig, now: Date = new Date()): string[] {
  const problems: string[] = [];
  if (!config.ownerLiveAuthorization || !config.ownerLiveAuthorizedBy?.trim()) {
    problems.push("missing explicit owner live authorization");
  }
  if (!config.certification) {
    problems.push("missing certification");
  } else if (Date.parse(config.certification.expiresAt) <= now.getTime()) {
    problems.push("certification expired");
  }
  const r = config.risk;
  if (
    !r ||
    !(r.maxOrderNotional > 0) ||
    !(r.maxDailyLoss > 0) ||
    !(r.maxDrawdownPct > 0 && r.maxDrawdownPct <= 1)
  ) {
    problems.push("missing or invalid risk config");
  }
  return problems;
}

export function isLiveEnabled(config: QuantConfig, now: Date = new Date()): boolean {
  return config.mode === "restricted_live" && validateQuantConfig(config, now).length === 0;
}

/** Only the owner may change mode. AI/system actors are always rejected. */
export function changeMode(
  config: QuantConfig,
  next: QuantMode,
  actor: Actor,
  now: Date = new Date(),
): QuantConfig {
  if (actor.kind !== "owner") {
    throw new QuantError("MODE_CHANGE_FORBIDDEN", `actor kind '${actor.kind}' cannot change quant mode`);
  }
  const candidate: QuantConfig = { ...config, mode: next };
  const problems = validateQuantConfig(candidate, now);
  if (problems.length > 0) {
    throw new QuantError("MODE_CONFIG_INVALID", `cannot enter ${next}: ${problems.join("; ")}`);
  }
  return candidate;
}

/** Orders may only be routed in paper / restricted_live; research/backtest/shadow never route. */
export function modeAllowsOrderRouting(mode: QuantMode): boolean {
  return mode === "paper" || mode === "restricted_live";
}
