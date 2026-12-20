/**
 * TRINITY QUANT — service API for routes wiring.
 *
 * Default mode: paper. Live (restricted_live) requires owner authorization
 * + certification + risk config (modes.ts) and a configured broker adapter;
 * without one, submissions fail closed with BROKER_NOT_CONFIGURED.
 * Nothing here performs network access or fabricates market/broker data.
 */

import { QuantEmergencyControls } from "./emergency.js";
import { ExperimentRegistry } from "./experiments.js";
import { METHODOLOGY_STRATEGIES } from "./methodology.js";
import {
  changeMode,
  defaultQuantConfig,
  isLiveEnabled,
  validateQuantConfig,
  type AccountBinding,
  type QuantConfig,
} from "./modes.js";
import { NotConfiguredBroker, OrderIntentService, PaperBroker, type BrokerAdapter } from "./orders.js";
import { QuantLedger } from "./reporting.js";
import { DEFAULT_RISK_LIMITS, type OrderIntentDraft, type RiskContext, type RiskLimits } from "./risk.js";
import { CORE_STRATEGIES, runStrategy, type Strategy } from "./strategies.js";
import type { BarSeries } from "./market-data.js";
import { QuantError, type Actor, type QuantMode, type Quote, type Signal } from "./types.js";

export * from "./types.js";
export * from "./modes.js";
export * from "./market-data.js";
export * from "./strategies.js";
export * from "./methodology.js";
export * from "./analytics.js";
export * from "./risk.js";
export * from "./emergency.js";
export * from "./backtest.js";
export * from "./orders.js";
export * from "./experiments.js";
export * from "./reporting.js";
export * from "./bots.js";
export * from "./division.js";
export * from "./data-layer.js";
export * from "./brokers.js";
export * from "./strategy-spec.js";
export * from "./research.js";
export * from "./strategy-lab.js";
export * from "./certification.js";
export * from "./performance.js";
export * from "./portfolio.js";
export * from "./sentinel-controls.js";
export * from "./oms.js";
export * from "./orchestration.js";
export * from "./persistence.js";
export * from "./upstream.js";
export * from "./quant-desk.js";

export const ALL_STRATEGIES: Strategy[] = [...CORE_STRATEGIES, ...METHODOLOGY_STRATEGIES];

export interface QuantServiceOptions {
  paperAccount?: AccountBinding;
  config?: QuantConfig;
  riskLimits?: RiskLimits;
  /** Live broker adapter; defaults to honest not_configured. */
  liveBroker?: BrokerAdapter;
}

export class QuantService {
  public readonly emergency = new QuantEmergencyControls();
  public readonly orders = new OrderIntentService();
  public readonly experiments = new ExperimentRegistry();
  public readonly ledger: QuantLedger;
  private config: QuantConfig;
  private readonly riskLimits: RiskLimits;
  private readonly liveBroker: BrokerAdapter;

  public constructor(options: QuantServiceOptions = {}) {
    this.config =
      options.config ??
      defaultQuantConfig(
        options.paperAccount ?? {
          accountId: "paper-main",
          mode: "paper",
          credentialRef: "vault:quant/paper",
          queueName: "quant-paper",
        },
      );
    const problems = validateQuantConfig(this.config);
    if (problems.length > 0) {
      throw new QuantError("QUANT_CONFIG_INVALID", problems.join("; "));
    }
    this.riskLimits = options.riskLimits ?? DEFAULT_RISK_LIMITS;
    this.liveBroker = options.liveBroker ?? new NotConfiguredBroker("alpaca");
    this.ledger = new QuantLedger(this.config.mode);
  }

  public mode(): QuantMode {
    return this.config.mode;
  }

  public liveEnabled(now = new Date()): boolean {
    return isLiveEnabled(this.config, now) && this.liveBroker.status() === "configured";
  }

  public brokerStatus(): { paper: string; live: string; liveBroker: string } {
    return { paper: "simulated", live: this.liveBroker.status(), liveBroker: this.liveBroker.name };
  }

  /** Owner-only mode change; AI actors are rejected in modes.changeMode. */
  public changeMode(next: QuantMode, actor: Actor, now = new Date()): QuantMode {
    this.config = changeMode(this.config, next, actor, now);
    return this.config.mode;
  }

  public strategies(): Array<{ id: string; version: string; description: string; attribution: string }> {
    return ALL_STRATEGIES.map(({ id, version, description, attribution }) => ({
      id, version, description, attribution,
    }));
  }

  public generateSignals(
    strategyId: string,
    series: BarSeries[],
    generatedAt: string,
    params: Record<string, number> = {},
  ): Signal[] {
    const strategy = ALL_STRATEGIES.find((s) => s.id === strategyId);
    if (!strategy) throw new QuantError("STRATEGY_NOT_FOUND", strategyId);
    return runStrategy(strategy, series, generatedAt, params);
  }

  /**
   * Create a risk-checked order intent in the current mode and, when paper
   * and approved, execute it against the paper broker with supplied quotes.
   * Live intents require liveEnabled() and go to the live broker adapter.
   */
  public async submitOrder(input: {
    idempotencyKey: string;
    draft: Omit<OrderIntentDraft, "mode">;
    riskContext: Omit<RiskContext, "emergency">;
    paperQuotes?: Quote[];
    now?: Date;
  }): Promise<{ intentId: string; state: string; duplicate: boolean; rejections: string[]; simulated: boolean }> {
    const draft: OrderIntentDraft = { ...input.draft, mode: this.config.mode };
    if (draft.mode === "restricted_live" && !this.liveEnabled(input.now)) {
      throw new QuantError(
        "LIVE_NOT_ENABLED",
        "restricted_live requires owner authorization + certification + risk config + configured broker",
      );
    }
    const { intent, duplicate } = this.orders.createIntent({
      idempotencyKey: input.idempotencyKey,
      draft,
      limits: this.riskLimits,
      riskContext: { ...input.riskContext, emergency: this.emergency },
      ...(input.now ? { now: input.now } : {}),
    });
    if (duplicate || intent.state !== "risk_approved") {
      return {
        intentId: intent.id, state: intent.state, duplicate,
        rejections: intent.riskRejections, simulated: intent.simulated,
      };
    }
    if (draft.mode === "paper") {
      const broker = new PaperBroker(input.paperQuotes ?? []);
      const { brokerOrderId } = await broker.submit(intent);
      this.orders.markSubmitted(intent.id, brokerOrderId, input.now);
      const fill = broker.simulateFill(intent);
      if (fill.quantity > 0) this.orders.recordFill(intent.id, fill.quantity, fill.price, input.now);
    } else if (draft.mode === "restricted_live") {
      const { brokerOrderId } = await this.liveBroker.submit(intent);
      this.orders.markSubmitted(intent.id, brokerOrderId, input.now);
    }
    const final = this.orders.get(intent.id);
    return {
      intentId: final.id, state: final.state, duplicate: false,
      rejections: final.riskRejections, simulated: final.simulated,
    };
  }
}
