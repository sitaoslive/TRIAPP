import type { BrokerAdapter, OrderIntent } from "./orders.js";
import { QuantError, type AssetClass, type QuantMode } from "./types.js";

/**
 * TRINITY QUANT §15 — standardized broker execution adapter architecture.
 *
 * Descriptors document each broker's capabilities, restrictions and
 * requirements. The adapters shipped here are honest `not_configured`
 * implementations: they fail closed, make no network calls, hold no
 * credential values (vault references only) and never bypass KYC,
 * geographic or regulatory restrictions — eligibility is checked before
 * anything else and an unverified jurisdiction blocks.
 *
 * Paper is the default environment; live is disabled in this layer.
 * Paper and live credentials / accounts / queues / endpoints must be
 * fully separate (validated below, extending modes.ts account binding
 * separation with broker credential-reference rules).
 */

export type BrokerId = "alpaca" | "interactive_brokers" | "coinbase_advanced" | "kraken";

export type BrokerOrderType =
  | "market"
  | "limit"
  | "stop"
  | "stop_limit"
  | "trailing_stop"
  | "bracket"
  | "oco"
  | "twap";

export interface BrokerCapabilityDescriptor {
  id: BrokerId;
  name: string;
  supportedAssetClasses: AssetClass[];
  /**
   * Geographic availability is governed by the broker's own licensing and
   * the account holder's residence. Never assume eligibility: the broker
   * must confirm it for the specific jurisdiction.
   */
  geographicRestrictions: string;
  /** Jurisdictions this codebase asserts support for. Empty = none asserted;
   *  eligibility then requires explicit broker confirmation on record. */
  assertedJurisdictions: readonly string[];
  accountRequirements: string;
  /** How authentication works (description only — never credential values). */
  authMethod: string;
  marketDataRequirements: string;
  orderTypes: BrokerOrderType[];
  feesNote: string;
  rateLimits: { note: string; requestsPerMinute?: number };
  tradingHours: string;
  sandboxAvailability: "available" | "limited" | "none";
  /** Paper/sandbox is integrated and proven before any live path. */
  paperFirst: boolean;
  defaultEnvironment: "paper" | "none";
  reconciliation: { supported: boolean; method: string };
  /** Example credential references (refs only, never values). */
  credentialRefExamples: { paper?: string; live: string };
}

export const BROKER_CAPABILITIES: Record<BrokerId, BrokerCapabilityDescriptor> = {
  alpaca: {
    id: "alpaca",
    name: "Alpaca",
    supportedAssetClasses: ["equity", "etf", "bond_etf", "commodity_etf", "option", "crypto_spot"],
    geographicRestrictions:
      "Brokerage availability depends on country of residence and Alpaca's licensing; " +
      "eligibility for the account holder's jurisdiction must be confirmed with Alpaca. " +
      "Never use VPNs, nominees or misrepresented residence to obtain access.",
    assertedJurisdictions: [],
    accountRequirements:
      "Alpaca brokerage account with completed KYC/identity verification; paper account " +
      "is separate from the live account. Pattern-day-trading and margin rules apply to live.",
    authMethod: "API key id + secret sent as headers; separate keys for paper and live.",
    marketDataRequirements:
      "Market data via Alpaca data API; free feed is IEX-only/delayed for some symbols, " +
      "real-time consolidated (SIP) data requires a paid subscription and license acceptance.",
    orderTypes: ["market", "limit", "stop", "stop_limit", "trailing_stop", "bracket", "oco"],
    feesNote:
      "Commission model and regulatory/pass-through fees per Alpaca's published schedule; " +
      "verify current fees before any live use. Paper trading is simulated, no real fees.",
    rateLimits: {
      note: "Per Alpaca's published API limits (account-tier dependent); verify before live.",
    },
    tradingHours:
      "US equity regular session plus limited extended hours; crypto trades 24/7 where offered. " +
      "Paper environment follows the same clock.",
    sandboxAvailability: "available",
    paperFirst: true,
    defaultEnvironment: "paper",
    reconciliation: {
      supported: true,
      method: "List orders/positions/activities via API and compare against local intents.",
    },
    credentialRefExamples: {
      paper: "vault:quant/alpaca/paper",
      live: "vault:quant/alpaca/live",
    },
  },
  interactive_brokers: {
    id: "interactive_brokers",
    name: "Interactive Brokers",
    supportedAssetClasses: [
      "equity",
      "etf",
      "bond_etf",
      "commodity_etf",
      "option",
      "future",
      "fx_spot",
    ],
    geographicRestrictions:
      "Account availability and product permissions depend on residence, the IBKR entity " +
      "serving that jurisdiction, and local regulation; some products are restricted for " +
      "retail clients in some regions. Confirm with IBKR; never circumvent restrictions.",
    assertedJurisdictions: [],
    accountRequirements:
      "IBKR account with full KYC, tax documentation and per-product trading permissions; " +
      "paper trading account is linked but separately credentialed (separate username).",
    authMethod:
      "Client Portal Gateway / TWS session with the account holder's own login and 2FA; " +
      "no credential sharing. Paper uses its own username.",
    marketDataRequirements:
      "Market data subscriptions per exchange are required for real-time data; delayed " +
      "data is available without subscription for many instruments.",
    orderTypes: ["market", "limit", "stop", "stop_limit", "trailing_stop", "bracket", "oco", "twap"],
    feesNote:
      "Commissions (fixed or tiered), exchange and data fees per IBKR's published schedule; " +
      "verify current fees and minimums before any live use.",
    rateLimits: {
      note: "Pacing limits per IBKR API documentation (session/message based); verify before live.",
    },
    tradingHours: "Per-exchange trading hours worldwide; follows each venue's calendar.",
    sandboxAvailability: "available",
    paperFirst: true,
    defaultEnvironment: "paper",
    reconciliation: {
      supported: true,
      method: "Executions/positions/account summary via API compared against local intents.",
    },
    credentialRefExamples: {
      paper: "vault:quant/interactive-brokers/paper",
      live: "vault:quant/interactive-brokers/live",
    },
  },
  coinbase_advanced: {
    id: "coinbase_advanced",
    name: "Coinbase Advanced",
    supportedAssetClasses: ["crypto_spot"],
    geographicRestrictions:
      "Coinbase services and listed assets vary by country/state of residence and local " +
      "licensing; some assets/features are unavailable in some jurisdictions. Confirm " +
      "eligibility with Coinbase; never bypass geographic restrictions.",
    assertedJurisdictions: [],
    accountRequirements:
      "Coinbase account with completed identity verification (KYC) and Advanced Trade " +
      "enabled; no paper-trading account is offered.",
    authMethod: "CDP API keys with JWT-signed requests; keys scoped per portfolio.",
    marketDataRequirements:
      "Public market data via Advanced Trade API/WebSocket; authenticated data requires API keys.",
    orderTypes: ["market", "limit", "stop_limit", "bracket"],
    feesNote:
      "Maker/taker fees by volume tier per Coinbase's published schedule; verify current " +
      "fees before any live use.",
    rateLimits: {
      note: "Per Coinbase Advanced Trade API rate-limit documentation; verify before live.",
    },
    tradingHours: "Crypto markets trade 24/7, subject to venue maintenance and asset halts.",
    sandboxAvailability: "none",
    paperFirst: true,
    defaultEnvironment: "none",
    reconciliation: {
      supported: true,
      method: "List orders/fills and account balances via API compared against local intents.",
    },
    credentialRefExamples: {
      live: "vault:quant/coinbase-advanced/live",
    },
  },
  kraken: {
    id: "kraken",
    name: "Kraken",
    supportedAssetClasses: ["crypto_spot", "fx_spot"],
    geographicRestrictions:
      "Kraken availability, verification tiers and listed assets vary by country/state of " +
      "residence and local licensing. Confirm eligibility with Kraken; never bypass " +
      "geographic or verification restrictions.",
    assertedJurisdictions: [],
    accountRequirements:
      "Kraken account with identity verification tier sufficient for API trading and " +
      "funding; no paper-trading account is offered.",
    authMethod: "API key + private key with HMAC-signed requests; restrict key permissions.",
    marketDataRequirements:
      "Public market data via REST/WebSocket; private data requires authenticated API keys.",
    orderTypes: ["market", "limit", "stop", "stop_limit", "trailing_stop", "oco"],
    feesNote:
      "Maker/taker fees by volume tier per Kraken's published schedule; verify current " +
      "fees before any live use.",
    rateLimits: {
      note: "Tiered counter-based limits per Kraken API documentation; verify before live.",
    },
    tradingHours: "Crypto markets trade 24/7, subject to venue maintenance and pair halts.",
    sandboxAvailability: "none",
    paperFirst: true,
    defaultEnvironment: "none",
    reconciliation: {
      supported: true,
      method: "Open/closed orders, trades history and balances via API vs local intents.",
    },
    credentialRefExamples: {
      live: "vault:quant/kraken/live",
    },
  },
};

export function listBrokerCapabilities(): BrokerCapabilityDescriptor[] {
  return Object.values(BROKER_CAPABILITIES);
}

export function brokerCapability(id: BrokerId): BrokerCapabilityDescriptor {
  return BROKER_CAPABILITIES[id];
}

// ---------------------------------------------------------------------------
// Eligibility — KYC / jurisdiction / asset / mode, fail-closed
// ---------------------------------------------------------------------------

export interface BrokerEligibilityContext {
  /** ISO country (and optionally region) of the account holder's residence. */
  jurisdiction?: string;
  /** True only when the broker has confirmed eligibility for that jurisdiction. */
  jurisdictionVerified: boolean;
  /** True only when the broker's KYC/identity verification is complete. */
  kycVerified: boolean;
  assetClass: AssetClass;
  mode: QuantMode;
}

export interface BrokerEligibilityDecision {
  eligible: boolean;
  reasons: string[];
}

/**
 * Eligibility gate. Blocks when: KYC is incomplete, jurisdiction is
 * missing or unverified, an asserted-jurisdiction list exists and does
 * not contain the jurisdiction, the asset class is unsupported, paper
 * mode is requested from a broker with no sandbox, or live mode is
 * requested (live is disabled in this layer, unconditionally).
 * This check never suggests a workaround for a restriction.
 */
export function evaluateBrokerEligibility(
  descriptor: BrokerCapabilityDescriptor,
  ctx: BrokerEligibilityContext,
): BrokerEligibilityDecision {
  const reasons: string[] = [];
  if (!ctx.kycVerified) reasons.push("KYC_NOT_VERIFIED");
  if (!ctx.jurisdiction?.trim()) {
    reasons.push("JURISDICTION_UNKNOWN");
  } else if (!ctx.jurisdictionVerified) {
    reasons.push("JURISDICTION_UNVERIFIED");
  } else if (
    descriptor.assertedJurisdictions.length > 0 &&
    !descriptor.assertedJurisdictions.includes(ctx.jurisdiction)
  ) {
    reasons.push("JURISDICTION_NOT_SUPPORTED");
  }
  if (!descriptor.supportedAssetClasses.includes(ctx.assetClass)) {
    reasons.push("ASSET_CLASS_UNSUPPORTED");
  }
  if (ctx.mode === "restricted_live") {
    reasons.push("LIVE_DISABLED");
  } else if (ctx.mode === "paper" && descriptor.sandboxAvailability === "none") {
    reasons.push("NO_PAPER_SANDBOX");
  } else if (ctx.mode !== "paper") {
    reasons.push("MODE_NOT_ROUTABLE");
  }
  return { eligible: reasons.length === 0, reasons };
}

// ---------------------------------------------------------------------------
// Paper/live environment separation (credentials, accounts, queues)
// ---------------------------------------------------------------------------

export interface BrokerEnvironmentBinding {
  environment: "paper" | "live";
  accountId: string;
  /** Opaque vault reference, e.g. vault:quant/alpaca/paper. Never a value. */
  credentialRef: string;
  queueName: string;
  /** Optional endpoint reference (config key), never a credential. */
  endpointRef?: string;
}

export interface BrokerEnvironmentConfig {
  brokerId: BrokerId;
  paper?: BrokerEnvironmentBinding;
  live?: BrokerEnvironmentBinding;
}

const CREDENTIAL_REF_PATTERN = /^vault:quant\/[a-z0-9][a-z0-9/_-]*$/;

function bindingProblems(
  binding: BrokerEnvironmentBinding,
  expected: "paper" | "live",
): string[] {
  const problems: string[] = [];
  if (binding.environment !== expected) {
    problems.push(`${expected} binding declares environment '${binding.environment}'`);
  }
  if (!binding.accountId.trim()) problems.push(`${expected} binding has empty accountId`);
  if (!binding.queueName.trim()) problems.push(`${expected} binding has empty queueName`);
  if (!CREDENTIAL_REF_PATTERN.test(binding.credentialRef)) {
    problems.push(
      `${expected} credentialRef must be a vault reference like vault:quant/<broker>/${expected} (values are forbidden)`,
    );
  } else if (!binding.credentialRef.includes(expected)) {
    problems.push(`${expected} credentialRef must name the ${expected} environment`);
  }
  if (!binding.queueName.toLowerCase().includes(expected)) {
    problems.push(`${expected} queueName must name the ${expected} environment`);
  }
  return problems;
}

/**
 * Validator: paper and live must not share a credential reference,
 * account id, queue name or endpoint reference. Also rejects raw
 * credential-looking values and environment/token mismatches.
 */
export function validateBrokerEnvironmentSeparation(
  config: BrokerEnvironmentConfig,
): string[] {
  const problems: string[] = [];
  if (config.paper) problems.push(...bindingProblems(config.paper, "paper"));
  if (config.live) problems.push(...bindingProblems(config.live, "live"));
  if (config.paper && config.live) {
    if (config.paper.credentialRef === config.live.credentialRef) {
      problems.push("paper and live share a credentialRef");
    }
    if (config.paper.accountId === config.live.accountId) {
      problems.push("paper and live share an accountId");
    }
    if (config.paper.queueName === config.live.queueName) {
      problems.push("paper and live share a queueName");
    }
    if (
      config.paper.endpointRef !== undefined &&
      config.paper.endpointRef === config.live.endpointRef
    ) {
      problems.push("paper and live share an endpointRef");
    }
  }
  const descriptor = BROKER_CAPABILITIES[config.brokerId];
  if (config.paper && descriptor.sandboxAvailability === "none") {
    problems.push(`${descriptor.id} offers no paper sandbox; paper binding is not credible`);
  }
  return problems;
}

export function assertBrokerEnvironmentSeparation(config: BrokerEnvironmentConfig): void {
  const problems = validateBrokerEnvironmentSeparation(config);
  if (problems.length > 0) {
    throw new QuantError("BROKER_ENV_SEPARATION", problems.join("; "));
  }
}

// ---------------------------------------------------------------------------
// Adapter implementations (not_configured, fail-closed, no network)
// ---------------------------------------------------------------------------

export interface BrokerAdapterOptions {
  /** When supplied, submit() checks eligibility before refusing. */
  eligibility?: BrokerEligibilityContext;
  environment?: BrokerEnvironmentConfig;
}

/**
 * Standardized adapter extending the existing BrokerAdapter contract.
 * Until a legitimate, owner-authorized integration is configured (which
 * this module deliberately does not perform), every broker reports
 * not_configured and refuses to submit or cancel. Live intents are
 * refused unconditionally; ineligible contexts are refused with reasons.
 */
export class NotConfiguredBrokerAdapter implements BrokerAdapter {
  public readonly name: BrokerId;
  public readonly descriptor: BrokerCapabilityDescriptor;
  private readonly eligibility: BrokerEligibilityContext | undefined;

  public constructor(id: BrokerId, opts: BrokerAdapterOptions = {}) {
    this.name = id;
    this.descriptor = BROKER_CAPABILITIES[id];
    if (opts.environment) {
      if (opts.environment.brokerId !== id) {
        throw new QuantError(
          "BROKER_ENV_MISMATCH",
          `environment config is for ${opts.environment.brokerId}, not ${id}`,
        );
      }
      assertBrokerEnvironmentSeparation(opts.environment);
    }
    this.eligibility = opts.eligibility;
  }

  public status(): "not_configured" {
    return "not_configured";
  }

  public checkEligibility(ctx: BrokerEligibilityContext): BrokerEligibilityDecision {
    return evaluateBrokerEligibility(this.descriptor, ctx);
  }

  public async submit(intent: OrderIntent): Promise<{ brokerOrderId: string }> {
    if (intent.draft.mode === "restricted_live") {
      throw new QuantError(
        "LIVE_DISABLED",
        `${this.name}: live trading is disabled; no order sent`,
      );
    }
    if (this.eligibility) {
      const decision = this.checkEligibility({
        ...this.eligibility,
        assetClass: intent.draft.assetClass,
        mode: intent.draft.mode,
      });
      if (!decision.eligible) {
        throw new QuantError(
          "BROKER_INELIGIBLE",
          `${this.name}: ${decision.reasons.join(", ")}; no order sent`,
        );
      }
    }
    throw new QuantError(
      "BROKER_NOT_CONFIGURED",
      `${this.name} broker is not configured; no order sent`,
    );
  }

  public async cancel(): Promise<void> {
    throw new QuantError("BROKER_NOT_CONFIGURED", `${this.name} broker is not configured`);
  }
}

export function createBrokerAdapter(
  id: BrokerId,
  opts: BrokerAdapterOptions = {},
): NotConfiguredBrokerAdapter {
  return new NotConfiguredBrokerAdapter(id, opts);
}
