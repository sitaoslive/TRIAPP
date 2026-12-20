import { QuantError, clamp, fingerprint, type Actor } from "./types.js";

/**
 * APEX Head of Quant Desk coordination model (partition P7).
 *
 * APEX coordinates research; there is no competing orchestrator (the
 * upstream head-of-desk/Astra agent is not adopted and its instructions are
 * untrusted content). Everything here is paper/research: AI recommends,
 * the owner decides, SENTINEL validates independently. AI can never switch
 * live strategies, modify risk limits, or deploy generated code.
 */

export const DESK_COORDINATOR = "APEX";
export const DESK_DEFAULT_MODE = "paper" as const;
export const DESK_LIVE_ENABLED = false;

// --- Workflow definitions ------------------------------------------------------
export type WorkflowCadence = "daily" | "weekly" | "monthly";

export interface DeskWorkflowStep {
  id: string;
  description: string;
  /** Exchange-calendar / market-hours awareness for this step. */
  marketCalendar: string;
  costMinimization: string;
}

export interface DeskWorkflow {
  id: string;
  cadence: WorkflowCadence;
  coordinator: typeof DESK_COORDINATOR;
  mode: "research" | "paper";
  steps: DeskWorkflowStep[];
  checkpoints: string[];
}

const CAL = "skip exchange holidays; use exchange calendar for the traded venue, data as-of timestamps recorded";
const COST = "batch and cache; free/self-hosted models first; no paid call when cached data is within TTL";

function step(id: string, description: string, marketCalendar = CAL, costMinimization = COST): DeskWorkflowStep {
  return { id, description, marketCalendar, costMinimization };
}

export const DESK_WORKFLOWS: readonly DeskWorkflow[] = [
  {
    id: "quant-daily", cadence: "daily", coordinator: DESK_COORDINATOR, mode: "paper",
    steps: [
      step("data-refresh", "Refresh market/bot data from configured legitimate sources only"),
      step("data-integrity", "Validate gaps, duplicates, staleness, outliers; fail closed on bad data"),
      step("market-conditions", "Summarize regime/conditions (trend, volatility, VIX curve, macro flags)"),
      step("research", "Run scheduled research/backtests on validated data"),
      step("paper-signals", "Generate paper signals from certified-for-paper strategies only"),
      step("risk-check", "SENTINEL risk check on paper book (limits, exposure, drawdown)"),
      step("reconciliation", "Reconcile paper positions/cash vs expected; investigate breaks"),
      step("daily-report", "Daily quant report: signals, paper P&L (labelled simulated), risk, costs, blockers"),
    ],
    checkpoints: ["data-integrity-pass", "risk-check-pass", "reconciliation-clean-or-escalated", "report-archived"],
  },
  {
    id: "quant-weekly", cadence: "weekly", coordinator: DESK_COORDINATOR, mode: "paper",
    steps: [
      step("strategy-comparison", "Compare strategies on out-of-sample/paper evidence, not in-sample fit"),
      step("concentration-review", "Review concentration by symbol/sector/factor across the paper book"),
      step("cost-review", "Review modelled vs realized paper costs (spread, slippage, fees, model spend)"),
      step("deteriorating-review", "Flag deteriorating strategies (drawdown, hit-rate decay, data issues)"),
      step("candidate-review", "Review research candidates for paper promotion via SENTINEL checklist"),
    ],
    checkpoints: ["comparison-archived", "deteriorating-flagged-or-none", "candidates-decided-by-owner"],
  },
  {
    id: "quant-monthly", cadence: "monthly", coordinator: DESK_COORDINATOR, mode: "paper",
    steps: [
      step("financial-report", "Monthly financial report separating deposits, simulated P&L, and any real revenue (baseline USD 0 until real transactions)"),
      step("operating-costs", "Operating costs: model spend vs USD 5/day cap, data, infrastructure"),
      step("risk-adjusted-review", "Risk-adjusted performance review (Sharpe/Sortino/drawdown) on paper evidence only"),
      step("certification-review", "Certification review: which strategies advance, stay, or retire; none live without owner + SENTINEL"),
      step("recommendations", "APEX recommendations to owner with evidence; owner decides"),
    ],
    checkpoints: ["financials-reconciled", "certification-decisions-recorded", "owner-review"],
  },
];

export function deskWorkflow(cadence: WorkflowCadence): DeskWorkflow {
  const w = DESK_WORKFLOWS.find((x) => x.cadence === cadence);
  if (!w) throw new QuantError("DESK_WORKFLOW_UNKNOWN", `no desk workflow for cadence ${cadence}`);
  return w;
}

// --- Auditable decision records ---------------------------------------------------
export interface DeskDecisionRecord {
  id: string;
  workflowId: string;
  checkpoint: string;
  decision: string;
  rationale: string;
  evidenceRefs: string[];
  decidedBy: Actor;
  decidedAt: string;
  /** APEX/AI records recommendations; owner records approvals. */
  kind: "recommendation" | "owner_approval" | "owner_rejection" | "sentinel_verdict";
}

export function createDecisionRecord(
  input: Omit<DeskDecisionRecord, "id">,
): DeskDecisionRecord {
  if (!input.decision.trim() || !input.rationale.trim()) {
    throw new QuantError("DESK_DECISION_INCOMPLETE", "decision and rationale are required for an auditable record");
  }
  if (input.evidenceRefs.length === 0) {
    throw new QuantError("DESK_DECISION_EVIDENCE", "decision record requires at least one evidence reference");
  }
  if ((input.kind === "owner_approval" || input.kind === "owner_rejection") && input.decidedBy.kind !== "owner") {
    throw new QuantError("DESK_DECISION_ACTOR", "only the owner can record owner approvals/rejections");
  }
  const id = `desk-${fingerprint(JSON.stringify([input.workflowId, input.checkpoint, input.decision, input.decidedAt, input.decidedBy.id]))}`;
  return { ...input, id };
}

// --- OmniRoute routing policy -------------------------------------------------------
export const NEOKENS_DAILY_CAP_USD = 5;

export type ModelTier = "verified_free" | "self_hosted" | "neokens_paid" | "other_paid";
export type CompatibilityStatus = "verified" | "untested" | "incompatible";

export interface ModelCandidate {
  id: string;
  tier: ModelTier;
  capabilityScore: number; // 0..1, measured — not assumed
  reliabilityScore: number; // 0..1
  contextTokens: number;
  costPerCallUsd: number;
  compatibility: CompatibilityStatus;
  /** Research models must never see broker credentials. */
  brokerCredentialAccess: boolean;
}

export const OMNIROUTE_POLICY = {
  order: ["verified_free", "self_hosted", "neokens_paid"] as const,
  neokensDailyCapUsd: NEOKENS_DAILY_CAP_USD,
  prepaidOnly: true,
  autoTopUp: false,
  selectionCriteria: ["capability", "reliability", "context", "cost"] as const,
  brokerCredentialsAccessibleToResearchModels: false,
  untestedCompatibilityClaimed: false,
} as const;

export function validateModelCandidate(c: ModelCandidate): void {
  if (c.brokerCredentialAccess) {
    throw new QuantError("OMNIROUTE_BROKER_ACCESS", `model ${c.id}: broker credentials must be inaccessible to research models`);
  }
  if (c.tier === "other_paid") {
    throw new QuantError("OMNIROUTE_TIER", `model ${c.id}: only verified free, self-hosted, or NeoKens-within-cap tiers are allowed`);
  }
}

/**
 * Selects a model: verified free first, then self-hosted, then NeoKens only
 * within the USD 5/day cap. Untested compatibility is never claimed as
 * working — such candidates are skipped unless explicitly allowed for a
 * compatibility test (and then labelled untested).
 */
export function routeDeskModel(
  candidates: readonly ModelCandidate[],
  opts: { spentTodayUsd: number; minContextTokens?: number; allowUntestedForTest?: boolean },
): { model: ModelCandidate; compatibilityClaim: CompatibilityStatus; projectedSpendTodayUsd: number } {
  for (const c of candidates) validateModelCandidate(c);
  const minCtx = opts.minContextTokens ?? 0;
  const tierRank: Record<ModelTier, number> = { verified_free: 0, self_hosted: 1, neokens_paid: 2, other_paid: 3 };
  const eligible = candidates
    .filter((c) => c.contextTokens >= minCtx)
    .filter((c) => c.compatibility !== "incompatible")
    .filter((c) => c.compatibility === "verified" || opts.allowUntestedForTest === true)
    .filter((c) => c.tier !== "neokens_paid" || opts.spentTodayUsd + c.costPerCallUsd <= NEOKENS_DAILY_CAP_USD)
    .sort((a, b) =>
      tierRank[a.tier] - tierRank[b.tier] ||
      b.capabilityScore + b.reliabilityScore - (a.capabilityScore + a.reliabilityScore) ||
      a.costPerCallUsd - b.costPerCallUsd,
    );
  const chosen = eligible[0];
  if (!chosen) {
    throw new QuantError("OMNIROUTE_NO_MODEL", "no eligible model (free/self-hosted exhausted, NeoKens cap, context, or compatibility); failing closed rather than overspending");
  }
  return {
    model: chosen,
    compatibilityClaim: chosen.compatibility,
    projectedSpendTodayUsd: opts.spentTodayUsd + chosen.costPerCallUsd,
  };
}

// --- Strategy selection intelligence --------------------------------------------------
export interface StrategyScoreInputs {
  marketConditionFit: number;
  outOfSamplePerformance: number;
  paperPerformance: number;
  drawdownControl: number;
  volatilityControl: number;
  costEfficiency: number;
  liquidity: number;
  lowCorrelation: number;
  parameterStability: number;
  dataQuality: number;
  operationalReliability: number;
}

export const SCORE_WEIGHTS: Record<keyof StrategyScoreInputs, number> = {
  marketConditionFit: 0.1, outOfSamplePerformance: 0.15, paperPerformance: 0.15,
  drawdownControl: 0.1, volatilityControl: 0.05, costEfficiency: 0.1,
  liquidity: 0.05, lowCorrelation: 0.05, parameterStability: 0.1,
  dataQuality: 0.1, operationalReliability: 0.05,
};

export interface StrategyRecommendation {
  strategyId: string;
  score: number;
  /** APEX recommends only; promotion is an owner decision. */
  action: "recommend_only";
  ownerDecisionRequired: true;
  liveSwitchAuthorized: false;
}

export function scoreStrategy(strategyId: string, inputs: StrategyScoreInputs): StrategyRecommendation {
  let score = 0;
  for (const [key, weight] of Object.entries(SCORE_WEIGHTS) as Array<[keyof StrategyScoreInputs, number]>) {
    const v = inputs[key];
    if (!Number.isFinite(v) || v < 0 || v > 1) {
      throw new QuantError("DESK_SCORE_INPUT", `${key} must be in [0,1], got ${v}`);
    }
    score += weight * v;
  }
  return {
    strategyId, score: clamp(score, 0, 1),
    action: "recommend_only", ownerDecisionRequired: true, liveSwitchAuthorized: false,
  };
}

export interface ChampionChallenger {
  championId: string;
  challengerIds: string[];
  challengerMode: "paper";
  challengersIsolated: true;
}

export function validateChampionChallenger(cc: ChampionChallenger): { ok: true } {
  if (cc.challengerMode !== "paper" || cc.challengersIsolated !== true) {
    throw new QuantError("DESK_CHALLENGER_ISOLATION", "challengers run isolated in paper only; they never share the champion book or live capital");
  }
  if (cc.challengerIds.includes(cc.championId)) {
    throw new QuantError("DESK_CHALLENGER_ISOLATION", "champion cannot be its own challenger");
  }
  return { ok: true };
}

// --- Hard AI authority limits ------------------------------------------------------------
export type DeskAction =
  | "recommend_strategy" | "run_backtest" | "run_paper_experiment" | "generate_report"
  | "switch_live_strategy" | "modify_risk_limits" | "deploy_generated_code"
  | "enable_live_trading" | "place_live_order";

const AI_FORBIDDEN: ReadonlySet<DeskAction> = new Set([
  "switch_live_strategy", "modify_risk_limits", "deploy_generated_code",
  "enable_live_trading", "place_live_order",
]);

export function assertDeskActionAllowed(action: DeskAction, actor: Actor): { ok: true } {
  if (actor.kind === "ai" && AI_FORBIDDEN.has(action)) {
    throw new QuantError("DESK_AI_FORBIDDEN", `AI cannot ${action}; owner decision and SENTINEL validation required`);
  }
  if (action === "enable_live_trading" || action === "place_live_order" || action === "switch_live_strategy") {
    throw new QuantError("DESK_LIVE_DISABLED", `${action} is disabled: live trading is not enabled and no strategy is live-certified`);
  }
  return { ok: true };
}

// --- Natural-language command mapper (ES/EN) ------------------------------------------------
export type DeskCommand =
  | "show_quant_dashboard" | "run_backtest" | "pause_strategy" | "kill_switch_status"
  | "compare_strategies" | "daily_quant_report" | "market_intelligence_summary"
  | "paper_trading_status" | "risk_report" | "certification_status" | "start_paper_experiment";

export interface MappedCommand {
  command: DeskCommand | null;
  workflowId: string | null;
  mode: "research" | "paper";
  ownerApprovalRequired: boolean;
  authorizesTrades: false;
  reason: string;
}

const COMMAND_PATTERNS: Array<{ command: DeskCommand; workflowId: string; patterns: RegExp[] }> = [
  { command: "show_quant_dashboard", workflowId: "quant-daily", patterns: [/quant dashboard/i, /tablero (de )?quant/i, /panel quant/i] },
  { command: "run_backtest", workflowId: "quant-daily", patterns: [/run (a )?backtest/i, /backtest/i, /prueba hist[oó]rica/i] },
  { command: "pause_strategy", workflowId: "quant-daily", patterns: [/pause (the )?strategy/i, /pausa(r)? (la )?estrategia/i, /detener estrategia/i] },
  { command: "kill_switch_status", workflowId: "quant-daily", patterns: [/kill switch/i, /interruptor de emergencia/i, /estado del kill/i] },
  { command: "compare_strategies", workflowId: "quant-weekly", patterns: [/compare strategies/i, /comparar estrategias/i, /compara(r)? estrategias/i] },
  { command: "daily_quant_report", workflowId: "quant-daily", patterns: [/daily quant report/i, /reporte (diario )?quant/i, /informe diario/i] },
  { command: "market_intelligence_summary", workflowId: "quant-daily", patterns: [/market intelligence/i, /inteligencia de mercado/i, /resumen de mercado/i] },
  { command: "paper_trading_status", workflowId: "quant-daily", patterns: [/paper trading status/i, /estado (del )?paper/i, /paper status/i] },
  { command: "risk_report", workflowId: "quant-daily", patterns: [/risk report/i, /reporte de riesgo/i, /informe de riesgo/i] },
  { command: "certification_status", workflowId: "quant-monthly", patterns: [/certification status/i, /estado de certificaci[oó]n/i, /certificaci[oó]n/i] },
  { command: "start_paper_experiment", workflowId: "quant-daily", patterns: [/start (a )?paper experiment/i, /iniciar experimento paper/i, /experimento en papel/i] },
];

const REAL_MONEY = /\b(real money|live trading|go live|dinero real|en vivo|cuenta real|comprar|vender|buy|sell|order|orden de compra|orden de venta)\b/i;

/**
 * Maps plain-language commands to structured authorized workflows.
 * Ambiguous or real-money language requires owner approval and never
 * authorizes trades; pause is a safety action mapped to paper pause.
 */
export function mapNaturalLanguageCommand(text: string): MappedCommand {
  const trimmed = text.trim();
  if (!trimmed) {
    return { command: null, workflowId: null, mode: "paper", ownerApprovalRequired: true, authorizesTrades: false, reason: "empty command is ambiguous; owner clarification required" };
  }
  if (REAL_MONEY.test(trimmed) && !/paper|papel|simulad/i.test(trimmed)) {
    return { command: null, workflowId: null, mode: "paper", ownerApprovalRequired: true, authorizesTrades: false, reason: "real-money language detected; owner approval required and live trading remains disabled" };
  }
  const matches = COMMAND_PATTERNS.filter((c) => c.patterns.some((p) => p.test(trimmed)));
  if (matches.length !== 1) {
    return {
      command: null, workflowId: null, mode: "paper", ownerApprovalRequired: true, authorizesTrades: false,
      reason: matches.length === 0 ? "unrecognized command; owner clarification required" : "ambiguous command matching multiple workflows; owner clarification required",
    };
  }
  const m = matches[0]!;
  return {
    command: m.command, workflowId: m.workflowId, mode: "paper",
    ownerApprovalRequired: m.command === "pause_strategy" || m.command === "start_paper_experiment",
    authorizesTrades: false,
    reason: `mapped to ${m.workflowId} workflow in paper mode; no trade authorized`,
  };
}

// --- SENTINEL independent validation checklist ------------------------------------------------
export const SENTINEL_CHECKLIST = [
  "mathematics", "data_integrity", "look_ahead", "survivorship", "overfitting",
  "costs", "fills", "liquidity", "sizing", "exposure", "drawdown",
  "broker_compatibility", "resilience",
] as const;
export type SentinelCheck = (typeof SENTINEL_CHECKLIST)[number];

export interface SentinelValidation {
  strategyId: string;
  checks: Record<SentinelCheck, boolean>;
  /** Upstream/published performance is never trusted without reproduction. */
  independentlyReproduced: boolean;
  upstreamPerformanceTrusted: false;
}

export function evaluateSentinelValidation(v: SentinelValidation): {
  passed: boolean; failedChecks: SentinelCheck[]; bypassAllowed: false;
} {
  const failed = SENTINEL_CHECKLIST.filter((c) => v.checks[c] !== true);
  if (!v.independentlyReproduced) {
    return { passed: false, failedChecks: failed, bypassAllowed: false };
  }
  return { passed: failed.length === 0, failedChecks: failed, bypassAllowed: false };
}

export function assertSentinelPassed(v: SentinelValidation, actor: Actor): { ok: true } {
  const result = evaluateSentinelValidation(v);
  if (!result.passed) {
    const why = !v.independentlyReproduced
      ? "upstream performance is not trusted without independent reproduction"
      : `failed checks: ${result.failedChecks.join(", ")}`;
    throw new QuantError("SENTINEL_VALIDATION", `SENTINEL validation failed for ${v.strategyId} (${why}); no bypass for ${actor.kind}`);
  }
  return { ok: true };
}
