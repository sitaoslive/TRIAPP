/**
 * Data-bot adapters (13F / CFTC / insider / VIX / etc.), reimplemented as
 * honest adapters: without a legitimate, configured source they report
 * not_configured and return NO data — values are never fabricated.
 * Each declares its reporting delay so stale-by-design feeds (e.g. 13F,
 * filed up to 45 days after quarter-end) cannot be mistaken for live data.
 */

export interface BotDescriptor {
  id: string;
  description: string;
  legitimateSource: string;
  /** Human label of inherent reporting delay. */
  reportingDelay: string;
  requiresConfig: string[];
}

export const BOT_DESCRIPTORS: BotDescriptor[] = [
  { id: "sec-13f-tracker", description: "Institutional holdings from Form 13F", legitimateSource: "SEC EDGAR (declared User-Agent required)", reportingDelay: "quarterly; filed up to 45 days after quarter-end — stale by design", requiresConfig: ["secUserAgent"] },
  { id: "cftc-hedge-fund-positioning", description: "Leveraged-fund futures positioning (COT)", legitimateSource: "CFTC Commitments of Traders", reportingDelay: "weekly; Tuesday positions published Friday", requiresConfig: [] },
  { id: "insider-buys", description: "Open-market insider purchases (Form 4)", legitimateSource: "SEC EDGAR (declared User-Agent required)", reportingDelay: "filed within 2 business days of transaction", requiresConfig: ["secUserAgent"] },
  { id: "short-volume", description: "Short-sale volume ratio", legitimateSource: "FINRA short volume files", reportingDelay: "daily, published after close", requiresConfig: [] },
  { id: "macro-regime", description: "Yield curve / credit / financial conditions", legitimateSource: "FRED (API key required)", reportingDelay: "series-dependent; CPI monthly with lag", requiresConfig: ["fredApiKeyRef"] },
  { id: "factor-monitor", description: "Factor returns (value/size/momentum/quality/BAB)", legitimateSource: "Ken French Data Library / AQR datasets", reportingDelay: "monthly updates with lag", requiresConfig: [] },
  { id: "vix-term-structure", description: "VIX futures/indices term structure", legitimateSource: "Cboe published index history", reportingDelay: "daily close", requiresConfig: [] },
  { id: "crypto-funding-oi", description: "Perpetual funding / open interest", legitimateSource: "Exchange public APIs (terms permitting)", reportingDelay: "near-real-time where licensed", requiresConfig: ["exchangeTermsAccepted"] },
  { id: "options-positioning", description: "Put/call ratios, open interest by strike", legitimateSource: "Licensed options data provider", reportingDelay: "daily open interest (prior day)", requiresConfig: ["optionsDataProviderRef"] },
  { id: "earnings-calendar-drift", description: "Earnings calendar and post-earnings drift", legitimateSource: "Licensed earnings data provider", reportingDelay: "estimates revised continuously; actuals at release", requiresConfig: ["earningsDataProviderRef"] },
];

export type BotStatus = "not_configured" | "configured";

export interface BotResult {
  botId: string;
  status: BotStatus;
  reportingDelay: string;
  /** Present only when a real fetch was performed by an injected fetcher. */
  data?: unknown;
  message: string;
}

/**
 * Adapter shell. A real fetcher must be injected by the integration layer
 * (with its own credentials/terms handling); this module performs no
 * network access and fabricates nothing.
 */
export class DataBotAdapter {
  public readonly descriptor: BotDescriptor;
  private readonly config: Record<string, string>;
  private readonly fetcher: ((config: Record<string, string>) => Promise<unknown>) | undefined;

  public constructor(
    descriptor: BotDescriptor,
    config: Record<string, string> = {},
    fetcher?: (config: Record<string, string>) => Promise<unknown>,
  ) {
    this.descriptor = descriptor;
    this.config = config;
    this.fetcher = fetcher;
  }

  public status(): BotStatus {
    const missing = this.descriptor.requiresConfig.filter((k) => !this.config[k]?.trim());
    return missing.length === 0 && this.fetcher ? "configured" : "not_configured";
  }

  public async run(): Promise<BotResult> {
    if (this.status() !== "configured" || !this.fetcher) {
      const missing = this.descriptor.requiresConfig.filter((k) => !this.config[k]?.trim());
      return {
        botId: this.descriptor.id,
        status: "not_configured",
        reportingDelay: this.descriptor.reportingDelay,
        message: `not configured (missing: ${missing.length ? missing.join(", ") : "fetcher"}); no data returned, none fabricated`,
      };
    }
    const data = await this.fetcher(this.config);
    return {
      botId: this.descriptor.id,
      status: "configured",
      reportingDelay: this.descriptor.reportingDelay,
      data,
      message: `fetched from ${this.descriptor.legitimateSource}; delay: ${this.descriptor.reportingDelay}`,
    };
  }
}

export function createBotAdapters(
  configs: Record<string, Record<string, string>> = {},
): DataBotAdapter[] {
  return BOT_DESCRIPTORS.map((d) => new DataBotAdapter(d, configs[d.id] ?? {}));
}
