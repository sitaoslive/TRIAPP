import { BOT_DESCRIPTORS } from "./bots.js";
import { QuantError, type Signal } from "./types.js";

/**
 * Carm1ne6/quant-strategies integration registry (partition P7).
 *
 * Upstream is a pinned, read-only research reference. No upstream code is
 * executed, vendored, imported, or granted credentials here. Trinity signals
 * come from the original reimplementations in methodology.ts/strategies.ts,
 * or from supplied JSON passed through the validating adapter below.
 * See docs/operations/QUANT_CARM1NE6_INTEGRATION.md and
 * docs/operations/QUANT_CARM1NE6_AUDIT.md.
 *
 * License attribution: upstream repository is MIT,
 * Copyright (c) 2026 Carm1ne6. Desk skills reference third-party
 * repositories that keep their own licenses; none are integrated here.
 */

export const UPSTREAM_REPO = "Carm1ne6/quant-strategies";
export const UPSTREAM_URL = "https://github.com/Carm1ne6/quant-strategies";
/** Verified read-only on 2026-12-20 via the GitHub repository page. */
export const UPSTREAM_PINNED_SHA = "0338f66b88e6244a773ae98d2e17332cb0e8c92e";
export const UPSTREAM_SHA_VERIFIED = true;
export const UPSTREAM_LICENSE = "MIT";
export const UPSTREAM_COPYRIGHT = "Copyright (c) 2026 Carm1ne6";

export type ComponentClassification =
  | "standalone_strategy"
  | "sizing_component"
  | "execution_component"
  | "factor_component"
  | "signal_component";

export type UpstreamCertificationStatus = "not_certified" | "research_only" | "paper_candidate";
export type ResultStatus = "not_run";

export interface StrategyResultField {
  status: ResultStatus;
  /** Always null until an independently reproduced Trinity run exists. */
  value: null;
  note: string;
}

const notRun = (): StrategyResultField => ({
  status: "not_run",
  value: null,
  note: "No independently reproduced Trinity result recorded; upstream or published-fund performance is not claimed.",
});

export interface UpstreamStrategyEntry {
  id: string;
  upstreamFolder: string;
  name: string;
  originalResearchSource: string;
  methodologySummary: string;
  requiredData: string[];
  instruments: string[];
  executionAssumptions: string;
  parameters: string[];
  frequency: string;
  limitations: string[];
  costs: string;
  risk: string;
  classification: ComponentClassification;
  /** None is certified for live. Paper/research only. */
  certificationStatus: UpstreamCertificationStatus;
  liveCertified: false;
  allowedModes: readonly ["research", "backtest", "paper"];
  backtestResult: StrategyResultField;
  outOfSampleResult: StrategyResultField;
  paperResult: StrategyResultField;
  /** Trinity original reimplementation, when one exists in methodology.ts. */
  trinityImplementation: string;
}

type EntrySeed = Omit<
  UpstreamStrategyEntry,
  "certificationStatus" | "liveCertified" | "allowedModes" | "backtestResult" | "outOfSampleResult" | "paperResult"
> & { certificationStatus?: UpstreamCertificationStatus };

function entry(seed: EntrySeed): UpstreamStrategyEntry {
  return {
    ...seed,
    certificationStatus: seed.certificationStatus ?? "research_only",
    liveCertified: false,
    allowedModes: ["research", "backtest", "paper"],
    backtestResult: notRun(),
    outOfSampleResult: notRun(),
    paperResult: notRun(),
  };
}

export const UPSTREAM_STRATEGIES: readonly UpstreamStrategyEntry[] = [
  entry({
    id: "worldquant-101-alphas", upstreamFolder: "strategies/worldquant-101-alphas",
    name: "WorldQuant 101 Formulaic Alphas (documented subset)",
    originalResearchSource: "Kakushadze (2016), '101 Formulaic Alphas', arXiv:1601.00991 (WorldQuant). Upstream implements 86 of 101; Trinity implements a smaller documented subset (#6/#12/#41/#101).",
    methodologySummary: "Cross-sectional formulaic alpha scores from OHLCV operators, ranked across the universe; long top-ranked names.",
    requiredData: ["daily OHLCV", "corporate-action-adjusted prices", "survivorship-aware universe"],
    instruments: ["liquid US equities / ETFs"],
    executionAssumptions: "Signal at close t, execution no earlier than t+1; high turnover assumed costly.",
    parameters: ["topFraction", "alpha subset selection", "rebalance interval"],
    frequency: "daily signal, rebalance per experiment design",
    limitations: ["86/101 upstream, 4 alphas in Trinity subset — name overstates coverage", "alpha decay and crowding", "look-ahead/survivorship sensitivity"],
    costs: "Turnover-driven commission/spread/slippage must be modelled; not yet measured in Trinity.",
    risk: "Crowded factor exposure, turnover cost drag, data-mining across many formulas.",
    classification: "standalone_strategy",
    trinityImplementation: "methodology.ts worldQuantSubsetStrategy",
  }),
  entry({
    id: "aqr-tsmom", upstreamFolder: "strategies/aqr-tsmom",
    name: "AQR Time-Series Momentum",
    originalResearchSource: "Moskowitz, Ooi & Pedersen (2012), 'Time Series Momentum', Journal of Financial Economics (AQR).",
    methodologySummary: "Sign of trailing 12-month return per instrument, inverse-volatility sized to a volatility target.",
    requiredData: ["12+ months daily closes per instrument", "realized volatility estimate"],
    instruments: ["diversified ETFs / futures proxies (equity, bond, commodity, FX)"],
    executionAssumptions: "Monthly rebalance typical; short leg is research weight only until SENTINEL permits shorts.",
    parameters: ["lookback=252", "volTarget"],
    frequency: "monthly rebalance, daily monitoring",
    limitations: ["trend reversals / whipsaw", "published futures universe differs from ETF proxy universe"],
    costs: "Moderate turnover; futures roll costs if futures used (not enabled).",
    risk: "Sharp reversal drawdowns, volatility-target leverage creep (capped in Trinity).",
    classification: "standalone_strategy",
    trinityImplementation: "methodology.ts aqrTsmomStrategy",
  }),
  entry({
    id: "aqr-momentum-rank", upstreamFolder: "strategies/aqr-momentum-rank",
    name: "AQR Cross-Sectional Momentum",
    originalResearchSource: "Asness, Moskowitz & Pedersen (2013), 'Value and Momentum Everywhere', Journal of Finance (AQR); Jegadeesh & Titman (1993).",
    methodologySummary: "Rank instruments by trailing return (skip recent month in classic form), rank-weighted long winners / short losers.",
    requiredData: ["cross-sectional return history", "point-in-time universe membership"],
    instruments: ["liquid equities / ETFs"],
    executionAssumptions: "Monthly rebalance; short leg research-only by default.",
    parameters: ["lookback months", "skip month", "rank weighting"],
    frequency: "monthly",
    limitations: ["momentum crashes", "survivorship bias if universe is today's winners"],
    costs: "Turnover at each rebalance; borrow costs on shorts if ever enabled.",
    risk: "Crash risk in bear-market rebounds, crowding.",
    classification: "standalone_strategy",
    trinityImplementation: "methodology.ts momentumRankWeights; strategies.ts momentumStrategy (long-only dual momentum)",
  }),
  entry({
    id: "aqr-century-trend", upstreamFolder: "strategies/aqr-century-trend",
    name: "AQR Century Trend",
    originalResearchSource: "Hurst, Ooi & Pedersen (2017), 'A Century of Evidence on Trend-Following Investing' (AQR).",
    methodologySummary: "Equal blend of 1/3/12-month time-series momentum signs, volatility-targeted.",
    requiredData: ["13+ months daily closes", "realized volatility"],
    instruments: ["diversified ETFs / futures proxies"],
    executionAssumptions: "Monthly rebalance; research weights for short side.",
    parameters: ["horizons 21/63/252", "volTarget"],
    frequency: "monthly",
    limitations: ["century sample uses futures markets not available as-is", "whipsaw in range-bound regimes"],
    costs: "Moderate turnover across horizons.",
    risk: "Reversal drawdowns, correlation spikes across trend books.",
    classification: "standalone_strategy",
    trinityImplementation: "methodology.ts aqrCenturyTrendStrategy",
  }),
  entry({
    id: "aqr-carry-currency", upstreamFolder: "strategies/aqr-carry-currency",
    name: "AQR Currency Carry",
    originalResearchSource: "Koijen, Moskowitz, Pedersen & Vrugt (2018), 'Carry', Journal of Financial Economics (AQR).",
    methodologySummary: "Long high interest-rate-differential currencies, short low-differential currencies, dollar-neutral research weights.",
    requiredData: ["FX spot history", "short-term interest rates per currency"],
    instruments: ["G10 FX spot / FX ETFs"],
    executionAssumptions: "Monthly rebalance; FX execution not enabled in Trinity.",
    parameters: ["currency universe", "carry definition", "volatility scaling"],
    frequency: "monthly",
    limitations: ["carry crashes in risk-off episodes", "rate data licensing/availability not configured"],
    costs: "FX spread and financing differentials; not measured.",
    risk: "Tail losses when funding currencies appreciate sharply.",
    classification: "standalone_strategy",
    trinityImplementation: "methodology.ts carryWeights (research weights only)",
  }),
  entry({
    id: "aqr-betting-against-beta", upstreamFolder: "strategies/aqr-betting-against-beta",
    name: "AQR Betting Against Beta",
    originalResearchSource: "Frazzini & Pedersen (2014), 'Betting Against Beta', Journal of Financial Economics (AQR).",
    methodologySummary: "Long low-beta assets scaled by inverse beta, short high-beta assets scaled by inverse beta, beta-neutral research weights.",
    requiredData: ["asset and market return history for beta estimation", "point-in-time universe"],
    instruments: ["liquid equities"],
    executionAssumptions: "Monthly rebalance; leverage in the published factor is capped/not used; shorts research-only.",
    parameters: ["beta estimation window", "weight cap"],
    frequency: "monthly",
    limitations: ["leverage constraints are the premise — unlevered version differs", "beta estimation error"],
    costs: "Turnover plus borrow/financing if shorts/leverage ever enabled.",
    risk: "Low-beta crowding, rate sensitivity of defensive names.",
    classification: "standalone_strategy",
    trinityImplementation: "methodology.ts bettingAgainstBetaWeights / estimateBeta",
  }),
  entry({
    id: "bridgewater-all-weather", upstreamFolder: "strategies/bridgewater-all-weather",
    name: "Bridgewater All Weather (risk parity description)",
    originalResearchSource: "Bridgewater published All Weather description: equal risk across growth/inflation environments. This is not Bridgewater's proprietary portfolio.",
    methodologySummary: "Inverse-volatility weights across asset buckets so each environment bucket contributes comparable risk.",
    requiredData: ["bucket price history", "bucket volatility estimates"],
    instruments: ["equity, bond, commodity and inflation-linked ETFs"],
    executionAssumptions: "Periodic rebalance to risk-parity weights; no leverage by default (published versions may lever bonds).",
    parameters: ["volWindow", "bucket definitions", "rebalance band"],
    frequency: "monthly/quarterly rebalance",
    limitations: ["unlevered ETF version is materially different from institutional implementation", "bond-equity correlation regime shifts"],
    costs: "Low turnover; ETF expense ratios apply.",
    risk: "Inflation-shock drawdowns when stocks and bonds fall together.",
    classification: "standalone_strategy",
    trinityImplementation: "methodology.ts allWeatherStrategy",
  }),
  entry({
    id: "turtle-trading", upstreamFolder: "strategies/turtle-trading",
    name: "Turtle Trading Rules",
    originalResearchSource: "Original Turtle rules (Dennis & Eckhardt), published rules document.",
    methodologySummary: "Donchian breakout entries (20/55-bar systems), N (ATR) based unit sizing, pyramiding and 2N stops in the original rules.",
    requiredData: ["daily OHLC history"],
    instruments: ["liquid ETFs / futures proxies"],
    executionAssumptions: "Breakout signal at close, execution t+1; Trinity emits long/flat weights, stops reported in rationale.",
    parameters: ["entryWindow", "exitWindow", "riskPct per unit"],
    frequency: "daily",
    limitations: ["false breakouts in choppy markets", "original futures universe and pyramiding not replicated"],
    costs: "Whipsaw turnover; slippage on breakout entries.",
    risk: "Gap risk through stops, correlated breakouts.",
    classification: "standalone_strategy",
    trinityImplementation: "methodology.ts turtleStrategy / turtleN / turtleUnitSize / turtleStop",
  }),
  entry({
    id: "pairs-trading-gatev", upstreamFolder: "strategies/pairs-trading-gatev",
    name: "Gatev Pairs Trading (distance method)",
    originalResearchSource: "Gatev, Goetzmann & Rouwenhorst (2006), 'Pairs Trading: Performance of a Relative-Value Arbitrage Rule', Review of Financial Studies.",
    methodologySummary: "Select historically close normalized-price pairs; trade spread divergence beyond a threshold toward convergence.",
    requiredData: ["formation-period price history", "trading-period prices", "point-in-time universe"],
    instruments: ["liquid equities"],
    executionAssumptions: "Dollar-neutral long/short research weights; short leg blocked by SENTINEL default.",
    parameters: ["formation window", "entry threshold (sigma)", "topK pairs"],
    frequency: "daily monitoring, monthly pair reselection typical",
    limitations: ["pair relationships break permanently", "published performance decayed in later samples"],
    costs: "Two-leg turnover and borrow costs; not measured.",
    risk: "Divergence widening, single-name events (earnings, M&A).",
    classification: "standalone_strategy",
    trinityImplementation: "methodology.ts selectClosestPairs / pairDistance; strategies.ts pairsStrategy",
  }),
  entry({
    id: "avellaneda-lee-stat-arb", upstreamFolder: "strategies/avellaneda-lee-stat-arb",
    name: "Avellaneda-Lee Statistical Arbitrage",
    originalResearchSource: "Avellaneda & Lee (2010), 'Statistical Arbitrage in the U.S. Equities Market', Quantitative Finance.",
    methodologySummary: "Factor-residual returns modelled as mean-reverting (OU); s-score thresholds trigger long/short residual trades.",
    requiredData: ["equity return panel", "factor returns (market/sector/PCA)", "liquidity filters"],
    instruments: ["liquid US equities"],
    executionAssumptions: "Daily s-score signals; market-neutral book requires shorts/leverage — research-only in Trinity.",
    parameters: ["residual window", "entry |s| (paper 1.25)", "exit |s| (paper 0.5)"],
    frequency: "daily",
    limitations: ["factor model misspecification", "capacity and crowding", "regime breaks in residual stationarity"],
    costs: "High turnover; borrow and market impact dominate if unmodelled.",
    risk: "Crowded unwinds, residual jumps on corporate events.",
    classification: "standalone_strategy",
    trinityImplementation: "methodology.ts statArbSScore / statArbSignal",
  }),
  entry({
    id: "fama-french-factors", upstreamFolder: "strategies/fama-french-factors",
    name: "Fama-French Factors",
    originalResearchSource: "Fama & French (1993), 'Common Risk Factors in the Returns on Stocks and Bonds', JFE; Ken French Data Library.",
    methodologySummary: "Market/size/value factor construction and OLS exposure estimation for portfolios; an attribution/factor component, not a standalone trade signal.",
    requiredData: ["factor return series (MKT/SMB/HML)", "asset excess returns"],
    instruments: ["factor portfolios / style ETFs for exposure only"],
    executionAssumptions: "No direct execution; used for attribution and risk decomposition.",
    parameters: ["estimation window", "factor set"],
    frequency: "monthly factor updates",
    limitations: ["factor premia are time-varying and debated", "library data has publication lag"],
    costs: "None directly; style-ETF implementation would incur fees/turnover.",
    risk: "Misattribution if factor model is incomplete.",
    classification: "factor_component",
    trinityImplementation: "methodology.ts famaFrenchExposures",
  }),
  entry({
    id: "bollerslev-variance-risk-premium", upstreamFolder: "strategies/bollerslev-variance-risk-premium",
    name: "Variance Risk Premium",
    originalResearchSource: "Bollerslev, Tauchen & Zhou (2009), 'Expected Stock Returns and Variance Risk Premia', Review of Financial Studies.",
    methodologySummary: "Implied variance minus realized variance as a return/regime signal component.",
    requiredData: ["implied volatility (e.g. VIX)", "realized volatility from index returns"],
    instruments: ["index-level signal; no direct instrument in Trinity"],
    executionAssumptions: "Signal component only; selling volatility is never implied or enabled.",
    parameters: ["realized-vol window", "signal thresholds"],
    frequency: "daily/monthly",
    limitations: ["predictive content is horizon- and sample-dependent", "VRP spikes coincide with stress"],
    costs: "None as a signal; option implementation costs not modelled and not enabled.",
    risk: "Misreading stress premia as opportunity; short-vol tail risk if misused.",
    classification: "signal_component",
    trinityImplementation: "methodology.ts varianceRiskPremium / vrpSignal",
  }),
  entry({
    id: "thorp-kelly-sizing", upstreamFolder: "strategies/thorp-kelly-sizing",
    name: "Kelly Sizing (Thorp)",
    originalResearchSource: "Kelly (1956); Thorp, 'The Kelly Criterion in Blackjack, Sports Betting and the Stock Market'.",
    methodologySummary: "Growth-optimal fraction f* = p - (1-p)/b, applied fractionally and hard-capped; a sizing component, not a strategy.",
    requiredData: ["win probability estimate", "payoff ratio estimate"],
    instruments: ["applies to any approved paper strategy"],
    executionAssumptions: "Sizing input to SENTINEL risk limits; never overrides them.",
    parameters: ["fraction (default 0.5)", "hard cap (default 0.1)"],
    frequency: "per decision",
    limitations: ["extremely sensitive to probability/payoff estimation error", "full Kelly drawdowns are severe"],
    costs: "None directly.",
    risk: "Overbetting from overconfident edge estimates; capped in Trinity.",
    classification: "sizing_component",
    trinityImplementation: "methodology.ts kellyFraction",
  }),
  entry({
    id: "almgren-chriss-execution", upstreamFolder: "strategies/almgren-chriss-execution",
    name: "Almgren-Chriss Optimal Execution",
    originalResearchSource: "Almgren & Chriss (2000), 'Optimal Execution of Portfolio Transactions', Journal of Risk.",
    methodologySummary: "Slices a parent order along a sinh trajectory balancing market-impact cost against volatility risk; an execution component, not a strategy.",
    requiredData: ["parent order size", "volatility and impact estimates (for kappa)"],
    instruments: ["any approved paper order"],
    executionAssumptions: "Schedule generation only; Trinity paper broker decides fills, live execution disabled.",
    parameters: ["steps", "kappa (risk aversion / impact)"],
    frequency: "per parent order",
    limitations: ["impact model is stylized", "kappa calibration needs real fill data Trinity does not have"],
    costs: "Models impact cost; does not measure it.",
    risk: "Front-loaded schedules raise impact; back-loaded raise variance.",
    classification: "execution_component",
    trinityImplementation: "methodology.ts almgrenChrissSchedule",
  }),
];

export function strategyEntry(id: string): UpstreamStrategyEntry {
  const found = UPSTREAM_STRATEGIES.find((s) => s.id === id);
  if (!found) throw new QuantError("UPSTREAM_STRATEGY_UNKNOWN", `unknown upstream strategy id: ${id}`);
  return found;
}

/** Certification matrix: honestly, nothing is live-certified. */
export function certificationMatrix(): Array<{
  id: string; classification: ComponentClassification;
  certificationStatus: UpstreamCertificationStatus; liveCertified: false;
  backtest: ResultStatus; outOfSample: ResultStatus; paper: ResultStatus;
}> {
  return UPSTREAM_STRATEGIES.map((s) => ({
    id: s.id, classification: s.classification,
    certificationStatus: s.certificationStatus, liveCertified: false,
    backtest: s.backtestResult.status, outOfSample: s.outOfSampleResult.status,
    paper: s.paperResult.status,
  }));
}

// --- Controlled upstream update mechanism -----------------------------------
export interface UpstreamUpdateProposal {
  proposedSha: string;
  reviewRecordId?: string;
  ownerApproved: boolean;
  autoDeploy: boolean;
}

/** Updates are never auto-deployed: review record + owner approval required. */
export function validateUpstreamUpdate(p: UpstreamUpdateProposal): { accepted: true; fromSha: string; toSha: string } {
  if (!/^[0-9a-f]{40}$/.test(p.proposedSha)) {
    throw new QuantError("UPSTREAM_UPDATE_SHA", "proposed upstream SHA must be a full 40-char commit hash");
  }
  if (p.autoDeploy) {
    throw new QuantError("UPSTREAM_UPDATE_AUTODEPLOY", "upstream updates must never auto-deploy; review and owner approval required");
  }
  if (!p.reviewRecordId?.trim()) {
    throw new QuantError("UPSTREAM_UPDATE_REVIEW", "upstream update requires a recorded review (diff, license, security patterns)");
  }
  if (!p.ownerApproved) {
    throw new QuantError("UPSTREAM_UPDATE_OWNER", "upstream update requires explicit owner approval");
  }
  return { accepted: true, fromSha: UPSTREAM_PINNED_SHA, toSha: p.proposedSha };
}

// --- Standardized adapter: supplied JSON -> Trinity research signals --------
export interface AdaptedResearchSignals {
  mode: "research" | "paper";
  liveOrderAuthorized: false;
  signals: Signal[];
  provenance: {
    source: "supplied_json";
    upstreamRepo: string;
    upstreamVersion: string;
    strategyId: string;
    generatedAt: string;
    dataTimestamp: string;
    adaptedAt: string;
  };
}

const FORBIDDEN_PAYLOAD_KEYS = new Set([
  "order", "orders", "ordertype", "broker", "brokeraccount", "accountid",
  "apikey", "api_key", "secret", "credential", "credentials", "password",
  "submit", "placeorder", "liveorder", "withdraw", "transfer",
]);

function scanForbidden(value: unknown, path: string): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => scanForbidden(v, `${path}[${i}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const norm = k.toLowerCase().replace(/[^a-z_]/g, "");
      if (FORBIDDEN_PAYLOAD_KEYS.has(norm)) {
        throw new QuantError("UPSTREAM_PAYLOAD_ORDER_SHAPED", `payload key '${path}.${k}' is order/credential-shaped; adapter accepts research signals only`);
      }
      scanForbidden(v, `${path}.${k}`);
    }
  }
}

function parseTime(name: string, value: unknown): number {
  if (typeof value !== "string") throw new QuantError("UPSTREAM_PAYLOAD_MALFORMED", `${name} must be an ISO timestamp string`);
  const t = Date.parse(value);
  if (!Number.isFinite(t)) throw new QuantError("UPSTREAM_PAYLOAD_MALFORMED", `${name} is not a valid timestamp: ${value}`);
  return t;
}

export interface AdapterOptions {
  now?: string;
  /** Reject signals whose data is older than this. Default 72h. */
  maxAgeMs?: number;
  mode?: "research" | "paper";
}

/**
 * Converts an upstream-shaped JSON payload (supplied by the caller; nothing
 * is fetched or executed) into Trinity Signal[]. Rejects malformed, stale,
 * future-dated, unpinned-version, and live-order-shaped payloads.
 */
export function adaptUpstreamPayload(payload: unknown, opts: AdapterOptions = {}): AdaptedResearchSignals {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new QuantError("UPSTREAM_PAYLOAD_MALFORMED", "payload must be a JSON object");
  }
  scanForbidden(payload, "$");
  const p = payload as Record<string, unknown>;
  if (p["live"] === true || p["mode"] === "live" || p["mode"] === "restricted_live") {
    throw new QuantError("UPSTREAM_PAYLOAD_LIVE", "live-mode payloads are rejected; paper/research only");
  }
  const strategyId = p["strategyId"];
  if (typeof strategyId !== "string") throw new QuantError("UPSTREAM_PAYLOAD_MALFORMED", "strategyId is required");
  const entryDef = strategyEntry(strategyId);
  const upstreamVersion = p["upstreamVersion"];
  if (typeof upstreamVersion !== "string" || upstreamVersion !== UPSTREAM_PINNED_SHA) {
    throw new QuantError("UPSTREAM_PAYLOAD_VERSION", `upstreamVersion must equal the pinned SHA ${UPSTREAM_PINNED_SHA}; unreviewed versions are rejected`);
  }
  const generatedAtMs = parseTime("generatedAt", p["generatedAt"]);
  const dataMs = parseTime("dataTimestamp", p["dataTimestamp"]);
  const nowMs = opts.now ? parseTime("now", opts.now) : Date.now();
  const maxAgeMs = opts.maxAgeMs ?? 72 * 60 * 60 * 1000;
  if (dataMs > generatedAtMs) throw new QuantError("UPSTREAM_PAYLOAD_LOOKAHEAD", "dataTimestamp after generatedAt implies look-ahead; rejected");
  if (generatedAtMs > nowMs + 5 * 60 * 1000) throw new QuantError("UPSTREAM_PAYLOAD_FUTURE", "generatedAt is in the future; rejected");
  if (nowMs - dataMs > maxAgeMs) throw new QuantError("UPSTREAM_PAYLOAD_STALE", `dataTimestamp is stale (> ${maxAgeMs}ms old); rejected`);

  const rawSignals = p["signals"] ?? p["positions"];
  if (!Array.isArray(rawSignals) || rawSignals.length === 0) {
    throw new QuantError("UPSTREAM_PAYLOAD_MALFORMED", "signals (or positions) must be a non-empty array");
  }
  let gross = 0;
  const signals: Signal[] = rawSignals.map((raw, i) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new QuantError("UPSTREAM_PAYLOAD_MALFORMED", `signals[${i}] must be an object`);
    }
    const r = raw as Record<string, unknown>;
    if ("quantity" in r || "shares" in r || "side" in r) {
      throw new QuantError("UPSTREAM_PAYLOAD_ORDER_SHAPED", `signals[${i}] carries quantity/shares/side — order-shaped, rejected; targetWeight only`);
    }
    const symbol = r["symbol"] ?? r["ticker"];
    if (typeof symbol !== "string" || !/^[A-Z0-9.\-]{1,12}$/.test(symbol)) {
      throw new QuantError("UPSTREAM_PAYLOAD_MALFORMED", `signals[${i}].symbol invalid`);
    }
    const weight = r["targetWeight"] ?? r["weight"];
    if (typeof weight !== "number" || !Number.isFinite(weight) || Math.abs(weight) > 1) {
      throw new QuantError("UPSTREAM_PAYLOAD_MALFORMED", `signals[${i}].targetWeight must be a finite number in [-1,1]`);
    }
    gross += Math.abs(weight);
    const direction = weight > 1e-9 ? "long" : weight < -1e-9 ? "short" : "flat";
    if (r["direction"] !== undefined && r["direction"] !== direction) {
      throw new QuantError("UPSTREAM_PAYLOAD_MALFORMED", `signals[${i}].direction contradicts targetWeight sign`);
    }
    const score = r["score"];
    if (score !== undefined && (typeof score !== "number" || !Number.isFinite(score))) {
      throw new QuantError("UPSTREAM_PAYLOAD_MALFORMED", `signals[${i}].score must be finite`);
    }
    const signal: Signal = {
      symbol, targetWeight: weight, direction,
      strategyId: entryDef.id, strategyVersion: `upstream@${UPSTREAM_PINNED_SHA.slice(0, 7)}`,
      dataTimestamp: p["dataTimestamp"] as string,
      generatedAt: p["generatedAt"] as string,
      rationale: `adapted supplied JSON for ${entryDef.id}; research/paper only, not live-certified`,
    };
    if (score !== undefined) signal.score = score;
    return signal;
  });
  if (gross > 2) throw new QuantError("UPSTREAM_PAYLOAD_GROSS", `gross target weight ${gross.toFixed(3)} exceeds 2.0 research cap`);

  return {
    mode: opts.mode ?? "paper",
    liveOrderAuthorized: false,
    signals,
    provenance: {
      source: "supplied_json",
      upstreamRepo: UPSTREAM_REPO,
      upstreamVersion,
      strategyId: entryDef.id,
      generatedAt: p["generatedAt"] as string,
      dataTimestamp: p["dataTimestamp"] as string,
      adaptedAt: new Date(nowMs).toISOString(),
    },
  };
}

// --- Bot inventory ------------------------------------------------------------
export interface UpstreamBotEntry {
  id: string;
  upstreamFolder: string;
  description: string;
  legitimateSource: string;
  sourceLegitimacy: string;
  reportingDelay: string;
  /** 13F/CFTC-style feeds are never real-time; labelled explicitly. */
  realTime: boolean;
  cachePolicy: string;
  rateLimitPolicy: string;
  validationPolicy: string;
  attributionPolicy: string;
  failureRecoveryPolicy: string;
  status: "not_configured";
}

function bot(id: string, folder: string, legitimacy: string, realTime: boolean, extra: Partial<UpstreamBotEntry> = {}): UpstreamBotEntry {
  const d = BOT_DESCRIPTORS.find((b) => b.id === id);
  if (!d) throw new QuantError("BOT_UNKNOWN", `bot descriptor missing: ${id}`);
  return {
    id, upstreamFolder: folder, description: d.description,
    legitimateSource: d.legitimateSource, sourceLegitimacy: legitimacy,
    reportingDelay: d.reportingDelay, realTime,
    cachePolicy: "cache with TTL >= reporting cadence; stale cache labelled with fetch timestamp, never presented as fresh",
    rateLimitPolicy: "respect source rate limits and declared User-Agent requirements; exponential backoff, no browser impersonation",
    validationPolicy: "schema-validate payloads, reject future-dated or malformed records, keep provenance (source, fetchedAt, asOf)",
    attributionPolicy: "cite source and reporting delay in every report using this bot",
    failureRecoveryPolicy: "on failure report not_configured/unavailable with reason; never fabricate or silently reuse stale data as current",
    status: "not_configured",
    ...extra,
  };
}

export const UPSTREAM_BOTS: readonly UpstreamBotEntry[] = [
  bot("sec-13f-tracker", "bots/sec-13f-tracker", "Official SEC EDGAR filings; declared User-Agent required. Holdings are quarter-end snapshots.", false),
  bot("cftc-hedge-fund-positioning", "bots/cftc-hedge-fund-positioning", "Official CFTC Commitments of Traders reports.", false),
  bot("insider-buys", "bots/insider-buys", "Official SEC EDGAR Form 4 filings; declared User-Agent required.", false),
  bot("vix-term-structure", "bots/vix-term-structure", "Cboe published index history (terms apply).", false),
  bot("macro-regime", "bots/macro-regime", "FRED series (API key and terms apply); revisions occur.", false),
  bot("short-volume", "bots/short-volume", "FINRA published short-volume files; short volume is not short interest.", false),
  bot("options-positioning", "bots/options-positioning", "Requires a licensed options data provider; upstream Yahoo scraping is not adopted.", false),
  bot("crypto-funding-oi", "bots/crypto-funding-oi", "Exchange public APIs only where terms permit; no trading keys.", true),
  bot("earnings-calendar-drift", "bots/earnings-calendar-drift", "Requires a licensed earnings data provider; upstream Yahoo scraping is not adopted.", false),
  bot("factor-monitor", "bots/factor-monitor", "Ken French Data Library / AQR published datasets, with attribution.", false),
];

// --- Desk inventory -------------------------------------------------------------
export interface UpstreamDeskEntry {
  id: string;
  upstreamFolder: string;
  namedAfter: string;
  externalReference: string;
  trinityCapability: string;
  officialIntegration: false;
  partnership: false;
  impersonationProhibited: true;
  status: "research_mapping_only" | "not_configured";
  note: string;
}

function desk(id: string, namedAfter: string, externalReference: string, trinityCapability: string): UpstreamDeskEntry {
  return {
    id, upstreamFolder: `skills/${id}`, namedAfter, externalReference, trinityCapability,
    officialIntegration: false, partnership: false, impersonationProhibited: true,
    status: "research_mapping_only",
    note: "Name is an upstream label only. Not an official integration, partnership, endorsement, or impersonation of the named firm; no firm code, data, or branding is used.",
  };
}

export const UPSTREAM_DESKS: readonly UpstreamDeskEntry[] = [
  desk("jane-street-gate", "Jane Street", "janestreet/agent_skills (upstream pointer, not integrated)", "SENTINEL explanation/certification gate: owner must be able to explain a strategy before paper"),
  desk("goldman-risk-report", "Goldman Sachs", "goldmansachs/gs-quant (upstream pointer, not integrated)", "Daily risk report: volatility, drawdown, correlation, exposure flags"),
  desk("blackrock-tuner", "BlackRock", "blackrock/HOLA (upstream pointer, not integrated)", "Parameter tuning with locked out-of-sample split (walk-forward in backtest.ts)"),
  desk("point72-streams", "Point72", "Point72/csp (upstream pointer, not integrated)", "Streaming/event processing research mapping; no live stream configured"),
  desk("citadel-fastfill", "Citadel Securities", "Carm1ne6/citadel-fastfill + SEC Release 33-10280 (upstream pointer, not integrated)", "Execution-quality / stale-quote research mapping; no order routing"),
  desk("man-group-tick-store", "Man Group", "man-group/ArcticDB + dtale (upstream pointers, not integrated)", "Versioned market-data storage research mapping"),
  desk("microsoft-alpha-factory", "Microsoft Qlib", "microsoft/qlib (upstream pointer, not integrated)", "Factor research / alpha factory mapping onto Trinity experiment registry"),
  desk("google-forecast", "Google Research", "google-research/timesfm (upstream pointer, not integrated)", "Time-series forecasting research mapping; forecasts graded vs naive baseline, never traded directly"),
  desk("market-maker", "Market-making (Optiver contest reference)", "nkaz001/hftbacktest (upstream pointer, not integrated)", "Quote-replay / market-making simulation research mapping; no live quoting"),
  desk("head-of-desk", "Head of desk (upstream orchestration skill)", "upstream skills/head-of-desk/SKILL.md (untrusted instructions, not followed)", "APEX Head of Quant Desk coordination model in quant-desk.ts — APEX coordinates, no competing orchestrator"),
];

// --- Security isolation policy ---------------------------------------------------
export interface IsolationConfig {
  productionCredentials: boolean;
  customerData: boolean;
  paymentsAccess: boolean;
  liveBrokerAccess: boolean;
  deploymentAccess: boolean;
  unrestrictedShell: boolean;
  unrestrictedNetwork: boolean;
  leastPrivilege: boolean;
  restrictedNetworkAllowlist: boolean;
  scopedSecretsOnly: boolean;
  pinnedDependencies: boolean;
  resourceLimits: boolean;
  timeouts: boolean;
  auditLogging: boolean;
}

export const UPSTREAM_ISOLATION_POLICY: Readonly<IsolationConfig> = {
  productionCredentials: false,
  customerData: false,
  paymentsAccess: false,
  liveBrokerAccess: false,
  deploymentAccess: false,
  unrestrictedShell: false,
  unrestrictedNetwork: false,
  leastPrivilege: true,
  restrictedNetworkAllowlist: true,
  scopedSecretsOnly: true,
  pinnedDependencies: true,
  resourceLimits: true,
  timeouts: true,
  auditLogging: true,
};

const FORBIDDEN_GRANTS: Array<keyof IsolationConfig> = [
  "productionCredentials", "customerData", "paymentsAccess", "liveBrokerAccess",
  "deploymentAccess", "unrestrictedShell", "unrestrictedNetwork",
];
const REQUIRED_CONTROLS: Array<keyof IsolationConfig> = [
  "leastPrivilege", "restrictedNetworkAllowlist", "scopedSecretsOnly",
  "pinnedDependencies", "resourceLimits", "timeouts", "auditLogging",
];

/** Rejects any research-environment config granting production reach. */
export function validateIsolationConfig(config: IsolationConfig): { ok: true } {
  const violations: string[] = [];
  for (const key of FORBIDDEN_GRANTS) {
    if (config[key]) violations.push(`${key} must never be granted to upstream research`);
  }
  for (const key of REQUIRED_CONTROLS) {
    if (!config[key]) violations.push(`${key} is a required isolation control`);
  }
  if (violations.length > 0) {
    throw new QuantError("UPSTREAM_ISOLATION", `isolation policy violated: ${violations.join("; ")}`);
  }
  return { ok: true };
}
