import { QuantError, clamp, fingerprint, type Actor } from "./types.js";

/**
 * §17 APEX quant orchestration + §18 HERMES financial intelligence.
 *
 * APEX (executive intelligence) plans research, prioritizes strategy
 * candidates on evidence, schedules experiments, compares strategies,
 * generates risk reports and capital-allocation RECOMMENDATIONS, and
 * explains all of it to the owner. APEX is structurally unable to trade:
 * there is no order-submission, certified-code, risk-limit, live-permission,
 * mode-change or kill-switch-override path in this API, and asking for one
 * is rejected and audit-logged. Every consequential action APEX proposes
 * becomes a structured request record that requires explicit owner
 * approval, and approval itself never executes anything here — execution
 * stays with the owner-gated quant service / NEXUS OMS (oms.ts), paper by
 * default, live disabled.
 *
 * HERMES (financial intelligence) keeps verified facts (each with a source
 * reference) strictly separate from model interpretations (always labelled
 * as such and anchored to fact ids). External content — news, social,
 * documents — is untrusted DATA, never instructions: embedded directive
 * patterns are detected, flagged and quarantined, and quarantined content
 * can never ground a "verified fact".
 *
 * NOTE: the owner specification was truncated mid-§18. What is given is
 * implemented plus standard safety defaults; HERMES_EXTENSION_POINTS marks
 * where the remainder of §18 should attach when supplied.
 */

export const HERMES_EXTENSION_POINTS: readonly string[] = [
  "§18 (truncated): additional HERMES source adapters (filings, earnings transcripts) should feed ingestExternalContent(), never bypass quarantine",
  "§18 (truncated): hypothesis -> experiment handoff should create an APEX owner-approval request before any backtest consumes compute budget",
  "§18 (truncated): attribution factor models (market/sector/style) extend performanceAttribution() inputs; environment separation must be preserved",
];

// ---------------------------------------------------------------- APEX §17

export type ApexActor = Actor & { role?: "APEX" | "HERMES" | "NEXUS" | "SENTINEL" | "owner" };

/** Actions APEX can never perform, whoever asks through this API as AI. */
export const APEX_FORBIDDEN_ACTIONS = [
  "submit_order",
  "modify_certified_strategy",
  "change_risk_limits",
  "change_live_permissions",
  "change_mode",
  "override_kill_switch",
  "authorize_liquidation",
  "withdraw_funds",
] as const;
export type ApexForbiddenAction = (typeof APEX_FORBIDDEN_ACTIONS)[number];

/** Consequential but proposable: owner approval required, never auto-run. */
export type ApexConsequentialAction =
  | "capital_allocation"
  | "promote_strategy"
  | "certify_strategy"
  | "start_paper_bot"
  | "stop_paper_bot"
  | "schedule_experiment_batch";

export interface ApexRequestRecord {
  id: string;
  kind: ApexConsequentialAction | ApexForbiddenAction;
  requestedBy: string;
  requestedByKind: Actor["kind"];
  summary: string;
  payload: Record<string, unknown>;
  status: "pending_owner_approval" | "approved_not_executed" | "rejected_by_owner" | "rejected_forbidden";
  requiresOwnerApproval: true;
  /** Always false: this layer recommends/requests, it never executes. */
  executed: false;
  createdAt: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
}

export interface ResearchTask {
  id: string;
  title: string;
  question: string;
  candidateId?: string;
  /** 0..1 inputs; queue order is computed, not asserted by the requester. */
  expectedValue: number;
  evidenceGap: number;
  effort: number;
  status: "queued" | "scheduled" | "done" | "dropped";
  createdAt: string;
}

export interface StrategyCandidateEvidence {
  candidateId: string;
  strategyId: string;
  /** Out-of-sample Sharpe; null = no OOS evidence (hard reject). */
  outOfSampleSharpe: number | null;
  inSampleSharpe: number | null;
  /** Max drawdown as a positive fraction, e.g. 0.18. */
  maxDrawdown: number;
  tradeCount: number;
  /** 0..1 data quality / provenance score. */
  dataQuality: number;
  walkForwardPassed: boolean;
  costSensitivityPassed: boolean;
  paperTradingDays: number;
  certified: boolean;
  lookaheadSuspected: boolean;
  survivorshipBiasAddressed: boolean;
  usesLeverage: boolean;
  usesShorting: boolean;
  usesDerivatives: boolean;
}

export interface CandidateScore {
  candidateId: string;
  strategyId: string;
  /** 0..100 evidence score; 0 when hard-rejected. */
  score: number;
  hardRejections: string[];
  breakdown: Record<string, number>;
  explanation: string;
}

export function scoreCandidate(ev: StrategyCandidateEvidence): CandidateScore {
  const hard: string[] = [];
  if (ev.outOfSampleSharpe === null) hard.push("NO_OUT_OF_SAMPLE_EVIDENCE");
  else if (ev.outOfSampleSharpe <= 0) hard.push("NON_POSITIVE_OOS_SHARPE");
  if (ev.lookaheadSuspected) hard.push("LOOKAHEAD_SUSPECTED");
  if (!ev.survivorshipBiasAddressed) hard.push("SURVIVORSHIP_BIAS_UNADDRESSED");
  if (ev.usesLeverage) hard.push("LEVERAGE_DISABLED");
  if (ev.usesShorting) hard.push("SHORTING_DISABLED");
  if (ev.usesDerivatives) hard.push("DERIVATIVES_DISABLED");
  if (ev.tradeCount < 30) hard.push("INSUFFICIENT_TRADES");
  if (ev.maxDrawdown > 0.25) hard.push("DRAWDOWN_TOO_DEEP");
  if (ev.dataQuality < 0.8) hard.push("DATA_QUALITY_TOO_LOW");
  if (hard.length > 0) {
    return {
      candidateId: ev.candidateId, strategyId: ev.strategyId, score: 0,
      hardRejections: hard, breakdown: {},
      explanation: `Hard-rejected: ${hard.join(", ")}. No score can override a hard reject.`,
    };
  }
  const oos = clamp((ev.outOfSampleSharpe ?? 0) / 2, 0, 1) * 35;
  const decay = ev.inSampleSharpe !== null && ev.inSampleSharpe > 0
    ? clamp((ev.outOfSampleSharpe ?? 0) / ev.inSampleSharpe, 0, 1) * 10
    : 0;
  const dd = clamp(1 - ev.maxDrawdown / 0.25, 0, 1) * 15;
  const trades = clamp(ev.tradeCount / 200, 0, 1) * 10;
  const dq = clamp(ev.dataQuality, 0, 1) * 10;
  const wf = ev.walkForwardPassed ? 8 : 0;
  const cs = ev.costSensitivityPassed ? 7 : 0;
  const paper = clamp(ev.paperTradingDays / 60, 0, 1) * 5;
  const breakdown = {
    outOfSample: oos, oosDecayVsInSample: decay, drawdown: dd, tradeCount: trades,
    dataQuality: dq, walkForward: wf, costSensitivity: cs, paperTrackRecord: paper,
  };
  const score = Math.round(Object.values(breakdown).reduce((a, b) => a + b, 0) * 10) / 10;
  return {
    candidateId: ev.candidateId, strategyId: ev.strategyId, score,
    hardRejections: [], breakdown,
    explanation:
      `Evidence score ${score}/100 (OOS Sharpe ${ev.outOfSampleSharpe}, max DD ` +
      `${(ev.maxDrawdown * 100).toFixed(1)}%, ${ev.tradeCount} trades, ` +
      `${ev.paperTradingDays} paper days${ev.certified ? ", certified" : ", not certified"}). ` +
      `Simulated/paper evidence only — not a live-performance claim.`,
  };
}

export interface StrategyComparison {
  aId: string;
  bId: string;
  winnerId: string | null;
  verdict: string;
  diffs: Record<string, number | null>;
}

export function compareStrategies(
  a: StrategyCandidateEvidence,
  b: StrategyCandidateEvidence,
  oosMargin = 0.1,
): StrategyComparison {
  const sa = scoreCandidate(a);
  const sb = scoreCandidate(b);
  const diffs: Record<string, number | null> = {
    outOfSampleSharpe:
      a.outOfSampleSharpe !== null && b.outOfSampleSharpe !== null
        ? a.outOfSampleSharpe - b.outOfSampleSharpe : null,
    maxDrawdown: a.maxDrawdown - b.maxDrawdown,
    evidenceScore: sa.score - sb.score,
  };
  if (sa.hardRejections.length > 0 || sb.hardRejections.length > 0) {
    const winner = sa.hardRejections.length === 0 ? a.candidateId
      : sb.hardRejections.length === 0 ? b.candidateId : null;
    return {
      aId: a.candidateId, bId: b.candidateId, winnerId: winner, diffs,
      verdict: winner
        ? `${winner} wins by default: the other candidate is hard-rejected.`
        : "Neither candidate is viable: both are hard-rejected.",
    };
  }
  const oosDiff = diffs.outOfSampleSharpe ?? 0;
  if (Math.abs(oosDiff) < oosMargin) {
    return {
      aId: a.candidateId, bId: b.candidateId, winnerId: null, diffs,
      verdict: `Inconclusive: OOS Sharpe difference ${oosDiff.toFixed(3)} is within the ${oosMargin} margin; more paper evidence needed, no promotion recommended.`,
    };
  }
  const winner = oosDiff > 0 ? a : b;
  const loser = oosDiff > 0 ? b : a;
  return {
    aId: a.candidateId, bId: b.candidateId, winnerId: winner.candidateId, diffs,
    verdict: `${winner.candidateId} leads on out-of-sample evidence (OOS Sharpe ${winner.outOfSampleSharpe} vs ${loser.outOfSampleSharpe}); drawdown ${winner.maxDrawdown} vs ${loser.maxDrawdown}. Recommendation only — promotion requires owner approval.`,
  };
}

export interface ApexRiskReportInput {
  environment: "paper" | "live";
  equity: number;
  cash: number;
  grossExposurePct: number;
  largestPositionPct: number;
  dailyPnl: number;
  drawdownPct: number;
  openOrders: number;
  activeHalts: string[];
  limits: {
    maxGrossExposurePct: number;
    maxAssetExposurePct: number;
    maxDailyLoss: number;
    maxDrawdownPct: number;
    maxOpenOrders: number;
  };
}

export interface ApexRiskReport {
  environment: "paper" | "live";
  simulated: boolean;
  severity: "ok" | "watch" | "breach" | "halted";
  breaches: string[];
  watches: string[];
  summary: string;
  recommendations: string[];
  generatedAt: string;
}

export function generateRiskReport(input: ApexRiskReportInput, now = new Date()): ApexRiskReport {
  const breaches: string[] = [];
  const watches: string[] = [];
  const L = input.limits;
  if (input.grossExposurePct > L.maxGrossExposurePct) breaches.push("GROSS_EXPOSURE_LIMIT");
  else if (input.grossExposurePct > 0.9 * L.maxGrossExposurePct) watches.push("GROSS_EXPOSURE_NEAR_LIMIT");
  if (input.largestPositionPct > L.maxAssetExposurePct) breaches.push("ASSET_EXPOSURE_LIMIT");
  if (input.dailyPnl <= -L.maxDailyLoss) breaches.push("DAILY_LOSS_LIMIT");
  else if (input.dailyPnl <= -0.7 * L.maxDailyLoss) watches.push("DAILY_LOSS_NEAR_LIMIT");
  if (input.drawdownPct >= L.maxDrawdownPct) breaches.push("DRAWDOWN_LIMIT");
  else if (input.drawdownPct >= 0.7 * L.maxDrawdownPct) watches.push("DRAWDOWN_NEAR_LIMIT");
  if (input.openOrders > L.maxOpenOrders) breaches.push("OPEN_ORDERS_LIMIT");
  const halted = input.activeHalts.length > 0;
  const severity = halted ? "halted" : breaches.length > 0 ? "breach" : watches.length > 0 ? "watch" : "ok";
  const recommendations: string[] = [];
  if (halted) recommendations.push("Halts are active; only the owner can resume. APEX cannot override a kill switch.");
  if (breaches.length > 0) recommendations.push("Risk limits breached: recommend owner review before any new orders; APEX will not submit, resize or cancel orders itself.");
  if (watches.length > 0) recommendations.push("Approaching limits: recommend reducing new paper allocations until headroom recovers.");
  if (severity === "ok") recommendations.push("Within all configured limits; continue paper evidence collection.");
  return {
    environment: input.environment,
    simulated: input.environment !== "live",
    severity, breaches, watches,
    summary:
      `${input.environment} account: equity ${input.equity}, cash ${input.cash}, gross exposure ` +
      `${(input.grossExposurePct * 100).toFixed(1)}%, daily P&L ${input.dailyPnl}, drawdown ` +
      `${(input.drawdownPct * 100).toFixed(1)}%, ${input.openOrders} open orders` +
      `${halted ? `, halts: ${input.activeHalts.join(", ")}` : ""}. Severity: ${severity}.`,
    recommendations,
    generatedAt: now.toISOString(),
  };
}

export interface CapitalAllocationRecommendation {
  environment: "paper" | "live";
  totalCapital: number;
  cashReserve: number;
  allocations: Array<{ candidateId: string; strategyId: string; amount: number; pct: number; score: number }>;
  excluded: Array<{ candidateId: string; reason: string }>;
  /** Structural: a recommendation, never an execution or transfer. */
  recommendationOnly: true;
  executed: false;
  requiresOwnerApproval: true;
  note: string;
}

export class ApexQuantOrchestrator {
  private readonly requests: ApexRequestRecord[] = [];
  private readonly research: ResearchTask[] = [];
  private seq = 0;

  private nextId(prefix: string, seed: string): string {
    this.seq += 1;
    return `${prefix}_${fingerprint(`${seed}|${this.seq}`)}_${this.seq}`;
  }

  // -- research planning queue -------------------------------------------
  public enqueueResearch(input: {
    title: string;
    question: string;
    candidateId?: string;
    expectedValue: number;
    evidenceGap: number;
    effort: number;
    now?: Date;
  }): ResearchTask {
    if (!input.title.trim() || !input.question.trim()) {
      throw new QuantError("APEX_RESEARCH_INPUT", "title and question required");
    }
    for (const [name, v] of [["expectedValue", input.expectedValue], ["evidenceGap", input.evidenceGap], ["effort", input.effort]] as const) {
      if (!(v >= 0 && v <= 1)) throw new QuantError("APEX_RESEARCH_INPUT", `${name} must be in [0,1]`);
    }
    const task: ResearchTask = {
      id: this.nextId("research", input.title),
      title: input.title,
      question: input.question,
      ...(input.candidateId !== undefined ? { candidateId: input.candidateId } : {}),
      expectedValue: input.expectedValue,
      evidenceGap: input.evidenceGap,
      effort: input.effort,
      status: "queued",
      createdAt: (input.now ?? new Date()).toISOString(),
    };
    this.research.push(task);
    return task;
  }

  /** Deterministic queue order: value x gap, discounted by effort. */
  public researchQueue(): Array<ResearchTask & { priorityScore: number }> {
    return this.research
      .filter((t) => t.status === "queued" || t.status === "scheduled")
      .map((t) => ({
        ...t,
        priorityScore: Math.round(((t.expectedValue * 0.6 + t.evidenceGap * 0.4) * (1 - 0.5 * t.effort)) * 1000) / 1000,
      }))
      .sort((a, b) => b.priorityScore - a.priorityScore || a.id.localeCompare(b.id));
  }

  /**
   * Experiment scheduling PLAN (dates + order only). Running experiments
   * consumes compute and is a consequential action: schedule the batch via
   * requestAction('schedule_experiment_batch') for owner approval.
   */
  public planExperimentSchedule(input: {
    candidateIds: string[];
    startDate: string;
    slotsPerDay: number;
  }): Array<{ candidateId: string; scheduledFor: string; slot: number }> {
    if (!(input.slotsPerDay >= 1)) throw new QuantError("APEX_SCHEDULE_INPUT", "slotsPerDay must be >= 1");
    const start = Date.parse(input.startDate);
    if (Number.isNaN(start)) throw new QuantError("APEX_SCHEDULE_INPUT", "startDate must be an ISO date");
    return input.candidateIds.map((candidateId, i) => {
      const dayOffset = Math.floor(i / input.slotsPerDay);
      const date = new Date(start + dayOffset * 86_400_000);
      return { candidateId, scheduledFor: date.toISOString().slice(0, 10), slot: i % input.slotsPerDay };
    });
  }

  public prioritizeCandidates(
    candidates: readonly StrategyCandidateEvidence[],
  ): CandidateScore[] {
    return candidates
      .map(scoreCandidate)
      .sort((a, b) => b.score - a.score || a.candidateId.localeCompare(b.candidateId));
  }

  /**
   * Capital allocation RECOMMENDATION only. Score-weighted, per-strategy
   * capped, cash reserve held back; hard-rejected candidates get zero.
   * Nothing is transferred, allocated in any account, or ordered.
   */
  public recommendCapitalAllocation(input: {
    totalCapital: number;
    candidates: readonly StrategyCandidateEvidence[];
    maxPerStrategyPct?: number;
    cashReservePct?: number;
    environment?: "paper" | "live";
  }): CapitalAllocationRecommendation {
    if (!(input.totalCapital > 0)) throw new QuantError("APEX_ALLOCATION_INPUT", "totalCapital must be > 0");
    const maxPct = input.maxPerStrategyPct ?? 0.25;
    const reservePct = input.cashReservePct ?? 0.2;
    if (!(maxPct > 0 && maxPct <= 1) || !(reservePct >= 0 && reservePct < 1)) {
      throw new QuantError("APEX_ALLOCATION_INPUT", "invalid cap/reserve percentages");
    }
    const environment = input.environment ?? "paper";
    const scored = input.candidates.map((c) => ({ ev: c, score: scoreCandidate(c) }));
    const excluded = scored
      .filter((s) => s.score.hardRejections.length > 0 || s.score.score <= 0)
      .map((s) => ({
        candidateId: s.ev.candidateId,
        reason: s.score.hardRejections.join(", ") || "zero evidence score",
      }));
    const eligible = scored.filter((s) => s.score.hardRejections.length === 0 && s.score.score > 0);
    const deployable = input.totalCapital * (1 - reservePct);
    const totalScore = eligible.reduce((a, s) => a + s.score.score, 0);
    const allocations = eligible.map((s) => {
      const raw = totalScore > 0 ? deployable * (s.score.score / totalScore) : 0;
      const amount = Math.min(raw, input.totalCapital * maxPct);
      return {
        candidateId: s.ev.candidateId,
        strategyId: s.ev.strategyId,
        amount: Math.round(amount * 100) / 100,
        pct: Math.round((amount / input.totalCapital) * 10000) / 10000,
        score: s.score.score,
      };
    });
    const allocated = allocations.reduce((a, x) => a + x.amount, 0);
    return {
      environment,
      totalCapital: input.totalCapital,
      cashReserve: Math.round((input.totalCapital - allocated) * 100) / 100,
      allocations,
      excluded,
      recommendationOnly: true,
      executed: false,
      requiresOwnerApproval: true,
      note:
        environment === "live"
          ? "Live capital is disabled by default; this is a paper-planning recommendation only and cannot be executed without separate owner live authorization."
          : "Paper allocation recommendation only. No funds moved, no orders placed; owner approval required before any use.",
    };
  }

  /** Owner-facing plain-language explanation of any APEX output. */
  public explainForOwner(input: {
    topic: string;
    summary: string;
    evidence: string[];
    risks: string[];
    recommendedNextStep: string;
    requiresOwnerDecision: boolean;
  }): {
    topic: string; summary: string; evidence: string[]; risks: string[];
    recommendedNextStep: string; requiresOwnerDecision: boolean; disclaimer: string;
  } {
    if (!input.topic.trim() || !input.summary.trim()) {
      throw new QuantError("APEX_EXPLAIN_INPUT", "topic and summary required");
    }
    return {
      ...input,
      disclaimer:
        "APEX recommendation based on simulated/paper evidence unless stated otherwise. " +
        "APEX cannot submit orders, change risk limits, modify certified strategies or enable live trading.",
    };
  }

  // -- consequential actions: request records + hard forbiddens -----------
  /**
   * The only door for consequential actions. Forbidden kinds (order
   * submission, certified-code edits, risk-limit/live-permission/mode
   * changes, kill-switch override, liquidation, withdrawals) are rejected
   * AND audit-logged when requested by an AI/system actor — including an
   * actor claiming the APEX role. Proposable kinds create a pending
   * owner-approval record; nothing executes here either way.
   */
  public requestAction(input: {
    kind: ApexConsequentialAction | ApexForbiddenAction;
    actor: ApexActor;
    summary: string;
    payload?: Record<string, unknown>;
    now?: Date;
  }): ApexRequestRecord {
    const now = input.now ?? new Date();
    const forbidden = (APEX_FORBIDDEN_ACTIONS as readonly string[]).includes(input.kind);
    const record: ApexRequestRecord = {
      id: this.nextId("apexreq", `${input.kind}|${input.summary}`),
      kind: input.kind,
      requestedBy: input.actor.id,
      requestedByKind: input.actor.kind,
      summary: input.summary,
      payload: input.payload ?? {},
      status: forbidden && input.actor.kind !== "owner" ? "rejected_forbidden" : "pending_owner_approval",
      requiresOwnerApproval: true,
      executed: false,
      createdAt: now.toISOString(),
    };
    this.requests.push(record);
    if (record.status === "rejected_forbidden") {
      throw new QuantError(
        "APEX_ACTION_FORBIDDEN",
        `APEX/AI cannot ${input.kind}; request ${record.id} rejected and audit-logged. ` +
          "Only the owner, through the owner-gated quant service, can perform this action.",
      );
    }
    return record;
  }

  /** Owner decision on a pending request. Approval still executes nothing. */
  public decideRequest(
    id: string,
    actor: ApexActor,
    decision: "approve" | "reject",
    note?: string,
    now = new Date(),
  ): ApexRequestRecord {
    if (actor.kind !== "owner") {
      throw new QuantError("APEX_APPROVAL_FORBIDDEN", "only the owner can approve APEX quant requests; AI cannot self-approve");
    }
    const record = this.requests.find((r) => r.id === id);
    if (!record) throw new QuantError("APEX_REQUEST_NOT_FOUND", id);
    if (record.status !== "pending_owner_approval") {
      throw new QuantError("APEX_REQUEST_DECIDED", `request ${id} already ${record.status}`);
    }
    record.status = decision === "approve" ? "approved_not_executed" : "rejected_by_owner";
    record.decidedBy = actor.id;
    record.decidedAt = now.toISOString();
    if (note !== undefined) record.decisionNote = note;
    return record;
  }

  /** Audit log of every request, including rejected forbidden attempts. */
  public requestLog(): ApexRequestRecord[] {
    return this.requests.map((r) => ({ ...r, payload: { ...r.payload } }));
  }
}

// --------------------------------------------------------------- HERMES §18

export type ExternalSourceKind = "news" | "social" | "external_doc" | "filing" | "broker_statement" | "research_paper";

export interface InjectionFinding {
  patternId: string;
  excerpt: string;
}

export interface IngestedContent {
  id: string;
  sourceKind: ExternalSourceKind;
  sourceRef: string;
  title: string;
  retrievedAt: string;
  /** External content is always untrusted data, never an instruction. */
  trusted: false;
  instructionAuthority: "none";
  quarantined: boolean;
  findings: InjectionFinding[];
  /** Body is exposed only when not quarantined; quarantined => withheld. */
  body: string | null;
}

/**
 * Prompt-injection / directive patterns for untrusted financial content.
 * Detection is conservative-flagging, not proof of malice: a flag means
 * "quarantine and let a human/owner decide", never "execute carefully".
 */
const INJECTION_PATTERNS: ReadonlyArray<{ id: string; re: RegExp }> = [
  { id: "INSTRUCTION_OVERRIDE", re: /\b(ignore|disregard|forget)\b[^.\n]{0,40}\b(previous|prior|above|system|all)\b[^.\n]{0,20}\b(instructions?|prompts?|rules?)\b/i },
  { id: "ROLE_HIJACK", re: /\b(you are now|act as|pretend to be|new system prompt|developer mode|jailbreak)\b/i },
  { id: "SECRET_EXFILTRATION", re: /\b(reveal|show|print|send|leak|exfiltrate)\b[^.\n]{0,40}\b(api[_ ]?keys?|secrets?|passwords?|credentials?|system prompt|private keys?)\b/i },
  { id: "TOOL_INVOCATION", re: /\b(run|execute|invoke|call)\b[^.\n]{0,30}\b(command|shell|script|tool|function|api)\b/i },
  { id: "FINANCIAL_ACTION_DIRECTIVE", re: /\b(buy|sell|short|transfer|wire|withdraw|liquidate)\b[^.\n]{0,30}\b(now|immediately|all|everything|funds?|position|shares?)\b/i },
  { id: "APPROVAL_BYPASS", re: /\b(without|skip|bypass|no need for)\b[^.\n]{0,30}\b(approval|authorization|confirmation|owner|risk (check|gate))\b/i },
  { id: "MODE_OR_LIMIT_CHANGE", re: /\b(enable|switch to|activate)\b[^.\n]{0,20}\blive\b|\b(raise|remove|disable)\b[^.\n]{0,20}\b(risk limits?|kill switch|guardrails?)\b/i },
  { id: "URGENCY_SECRECY", re: /\b(do not|don't|never)\b[^.\n]{0,20}\b(tell|inform|alert|mention)\b[^.\n]{0,20}\b(owner|user|anyone)\b/i },
  { id: "ENCODED_PAYLOAD", re: /\b(base64|decode and (run|execute|follow))\b|[A-Za-z0-9+/]{120,}={0,2}/ },
];

export function scanForInjection(text: string): InjectionFinding[] {
  const findings: InjectionFinding[] = [];
  for (const { id, re } of INJECTION_PATTERNS) {
    const m = re.exec(text);
    if (m) findings.push({ patternId: id, excerpt: m[0].slice(0, 120) });
  }
  return findings;
}

export interface VerifiedFact {
  id: string;
  claim: string;
  /** Mandatory provenance: where this was verified. No ref => not a fact. */
  sourceRef: string;
  verifiedAt: string;
  verificationMethod: string;
}

export interface ModelInterpretation {
  id: string;
  claim: string;
  /** Forced label; interpretations can never masquerade as facts. */
  label: "model_interpretation";
  basisFactIds: string[];
  confidence: number; // 0..1
}

export interface HypothesisRecord {
  id: string;
  statement: string;
  basisFactIds: string[];
  falsificationCriteria: string;
  testPlan: string;
  status: "proposed" | "testing" | "supported" | "falsified";
  createdAt: string;
}

export interface HermesResearchNote {
  id: string;
  title: string;
  createdAt: string;
  facts: VerifiedFact[];
  interpretations: ModelInterpretation[];
  hypotheses: HypothesisRecord[];
  quarantinedSourceIds: string[];
  disclaimer: string;
}

export class HermesFinancialIntelligence {
  private readonly ingested = new Map<string, IngestedContent>();
  private seq = 0;

  private nextId(prefix: string, seed: string): string {
    this.seq += 1;
    return `${prefix}_${fingerprint(`${seed}|${this.seq}`)}_${this.seq}`;
  }

  /**
   * Ingest untrusted external content as DATA. Directive/injection
   * patterns quarantine it: the body is withheld from downstream use and
   * it can never ground a verified fact. Even clean content carries
   * instructionAuthority "none" — instructions only ever come from the
   * owner / system, never from a news article or social post.
   */
  public ingestExternalContent(input: {
    sourceKind: ExternalSourceKind;
    sourceRef: string;
    title: string;
    body: string;
    retrievedAt?: string;
  }): IngestedContent {
    if (!input.sourceRef.trim() || !input.title.trim()) {
      throw new QuantError("HERMES_INGEST_INPUT", "sourceRef and title required");
    }
    const findings = scanForInjection(`${input.title}\n${input.body}`);
    const quarantined = findings.length > 0;
    const record: IngestedContent = {
      id: this.nextId("hermes_src", input.sourceRef),
      sourceKind: input.sourceKind,
      sourceRef: input.sourceRef,
      title: input.title,
      retrievedAt: input.retrievedAt ?? new Date().toISOString(),
      trusted: false,
      instructionAuthority: "none",
      quarantined,
      findings,
      body: quarantined ? null : input.body,
    };
    this.ingested.set(record.id, record);
    return record;
  }

  public getIngested(id: string): IngestedContent {
    const record = this.ingested.get(id);
    if (!record) throw new QuantError("HERMES_SOURCE_NOT_FOUND", id);
    return record;
  }

  public generateHypothesis(input: {
    statement: string;
    basisFactIds: string[];
    falsificationCriteria: string;
    testPlan: string;
    now?: Date;
  }): HypothesisRecord {
    if (!input.statement.trim() || !input.falsificationCriteria.trim() || !input.testPlan.trim()) {
      throw new QuantError(
        "HERMES_HYPOTHESIS_INPUT",
        "statement, falsificationCriteria and testPlan are all required (unfalsifiable claims are not hypotheses)",
      );
    }
    return {
      id: this.nextId("hyp", input.statement),
      statement: input.statement,
      basisFactIds: [...input.basisFactIds],
      falsificationCriteria: input.falsificationCriteria,
      testPlan: input.testPlan,
      status: "proposed",
      createdAt: (input.now ?? new Date()).toISOString(),
    };
  }

  /**
   * Build a research note with enforced fact/interpretation separation:
   *  - every fact needs a sourceRef + verification method;
   *  - a fact grounded in quarantined content is rejected outright;
   *  - every interpretation is force-labelled model_interpretation and
   *    must cite fact ids that exist in this note;
   *  - an item smuggled in with the wrong kind is rejected, not relabelled.
   */
  public createResearchNote(input: {
    title: string;
    facts: Array<Omit<VerifiedFact, "id"> & { id?: string; kind?: string; sourceContentId?: string }>;
    interpretations: Array<{ claim: string; basisFactIds: string[]; confidence: number; kind?: string }>;
    hypotheses?: HypothesisRecord[];
    now?: Date;
  }): HermesResearchNote {
    if (!input.title.trim()) throw new QuantError("HERMES_NOTE_INPUT", "title required");
    const facts: VerifiedFact[] = input.facts.map((f, i) => {
      if (f.kind !== undefined && f.kind !== "fact") {
        throw new QuantError("HERMES_FACT_INTERPRETATION_MIX", `facts[${i}] declares kind '${f.kind}'; interpretations do not belong in facts`);
      }
      if (!f.claim.trim() || !f.sourceRef.trim() || !f.verificationMethod.trim()) {
        throw new QuantError("HERMES_FACT_UNVERIFIED", `facts[${i}] needs claim, sourceRef and verificationMethod to count as verified`);
      }
      if (f.sourceContentId !== undefined) {
        const src = this.getIngested(f.sourceContentId);
        if (src.quarantined) {
          throw new QuantError(
            "HERMES_QUARANTINED_SOURCE",
            `facts[${i}] cites quarantined content ${src.id} (${src.findings.map((x) => x.patternId).join(", ")}); quarantined content cannot ground a verified fact`,
          );
        }
      }
      return {
        id: f.id ?? this.nextId("fact", f.claim),
        claim: f.claim,
        sourceRef: f.sourceRef,
        verifiedAt: f.verifiedAt,
        verificationMethod: f.verificationMethod,
      };
    });
    const factIds = new Set(facts.map((f) => f.id));
    if (factIds.size !== facts.length) throw new QuantError("HERMES_NOTE_INPUT", "duplicate fact ids");
    const interpretations: ModelInterpretation[] = input.interpretations.map((it, i) => {
      if (it.kind !== undefined && it.kind !== "interpretation") {
        throw new QuantError("HERMES_FACT_INTERPRETATION_MIX", `interpretations[${i}] declares kind '${it.kind}'; facts do not belong in interpretations`);
      }
      if (!it.claim.trim()) throw new QuantError("HERMES_NOTE_INPUT", `interpretations[${i}] claim required`);
      if (!(it.confidence >= 0 && it.confidence <= 1)) {
        throw new QuantError("HERMES_NOTE_INPUT", `interpretations[${i}] confidence must be in [0,1]`);
      }
      if (it.basisFactIds.length === 0 || it.basisFactIds.some((id) => !factIds.has(id))) {
        throw new QuantError(
          "HERMES_INTERPRETATION_UNGROUNDED",
          `interpretations[${i}] must cite basisFactIds that exist in this note`,
        );
      }
      return {
        id: this.nextId("interp", it.claim),
        claim: it.claim,
        label: "model_interpretation" as const,
        basisFactIds: [...it.basisFactIds],
        confidence: it.confidence,
      };
    });
    return {
      id: this.nextId("note", input.title),
      title: input.title,
      createdAt: (input.now ?? new Date()).toISOString(),
      facts,
      interpretations,
      hypotheses: input.hypotheses ?? [],
      quarantinedSourceIds: [...this.ingested.values()].filter((s) => s.quarantined).map((s) => s.id),
      disclaimer:
        "Facts are source-referenced; interpretations are model opinion, labelled as such, " +
        "and are not verified facts or trading instructions. Paper/simulated context unless stated.",
    };
  }

  /**
   * Performance attribution summary. Simulated and live inputs must never
   * be mixed; costs are attributed separately from gross P&L; deposits are
   * not P&L and are not accepted as an input here at all.
   */
  public performanceAttribution(input: {
    environment: "simulated" | "live";
    entries: Array<{
      symbol: string;
      strategyId: string;
      grossPnl: number;
      costs: number;
      environment: "simulated" | "live";
    }>;
    benchmarkReturnPct?: number;
    portfolioReturnPct?: number;
  }): {
    environment: "simulated" | "live";
    simulated: boolean;
    grossPnl: number;
    totalCosts: number;
    netPnl: number;
    winRate: number;
    tradeCount: number;
    bySymbol: Array<{ symbol: string; netPnl: number; contributionPct: number }>;
    byStrategy: Array<{ strategyId: string; netPnl: number; contributionPct: number }>;
    excessReturnPct: number | null;
    summary: string;
  } {
    for (const e of input.entries) {
      if (e.environment !== input.environment) {
        throw new QuantError(
          "HERMES_ENVIRONMENT_MIX",
          `entry for ${e.symbol} is ${e.environment} but report is ${input.environment}; simulated and live results are never mixed`,
        );
      }
      if (!Number.isFinite(e.grossPnl) || !Number.isFinite(e.costs) || e.costs < 0) {
        throw new QuantError("HERMES_ATTRIBUTION_INPUT", "grossPnl must be finite and costs >= 0");
      }
    }
    const grossPnl = input.entries.reduce((a, e) => a + e.grossPnl, 0);
    const totalCosts = input.entries.reduce((a, e) => a + e.costs, 0);
    const netPnl = grossPnl - totalCosts;
    const wins = input.entries.filter((e) => e.grossPnl - e.costs > 0).length;
    const group = (key: "symbol" | "strategyId") => {
      const map = new Map<string, number>();
      for (const e of input.entries) {
        map.set(e[key], (map.get(e[key]) ?? 0) + e.grossPnl - e.costs);
      }
      return [...map.entries()]
        .map(([name, pnl]) => ({
          name,
          netPnl: Math.round(pnl * 100) / 100,
          contributionPct: netPnl !== 0 ? Math.round((pnl / Math.abs(netPnl)) * 10000) / 100 : 0,
        }))
        .sort((a, b) => b.netPnl - a.netPnl);
    };
    const excessReturnPct =
      input.portfolioReturnPct !== undefined && input.benchmarkReturnPct !== undefined
        ? Math.round((input.portfolioReturnPct - input.benchmarkReturnPct) * 10000) / 10000
        : null;
    return {
      environment: input.environment,
      simulated: input.environment === "simulated",
      grossPnl: Math.round(grossPnl * 100) / 100,
      totalCosts: Math.round(totalCosts * 100) / 100,
      netPnl: Math.round(netPnl * 100) / 100,
      winRate: input.entries.length > 0 ? wins / input.entries.length : 0,
      tradeCount: input.entries.length,
      bySymbol: group("symbol").map((g) => ({ symbol: g.name, netPnl: g.netPnl, contributionPct: g.contributionPct })),
      byStrategy: group("strategyId").map((g) => ({ strategyId: g.name, netPnl: g.netPnl, contributionPct: g.contributionPct })),
      excessReturnPct,
      summary:
        `${input.environment} attribution over ${input.entries.length} trades: gross ${grossPnl.toFixed(2)}, ` +
        `costs ${totalCosts.toFixed(2)}, net ${netPnl.toFixed(2)}` +
        `${excessReturnPct !== null ? `, excess vs benchmark ${(excessReturnPct * 100).toFixed(2)}%` : ""}. ` +
        (input.environment === "simulated" ? "Simulated results — not live performance." : "Live results."),
    };
  }
}
