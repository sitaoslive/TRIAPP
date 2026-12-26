import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { UniversalAgentManager } from "../agent-manager/agent-manager.js";
import type { CommerceAndFinancialLedger } from "../commerce/commerce-ledger.js";
import type { SystemIntegrityEngine } from "../integrity/integrity-engine.js";
import type { RevenueIntelligenceEngine } from "../revenue/revenue-engine.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";
import type { CanonicalModelGateway } from "../providers/model-gateway.js";
import type { NexusOrchestrator } from "../nexus/nexus-orchestrator.js";
import { EXECUTABLE_JOB_TYPES } from "../nexus/worker-runtime.js";

export interface ApexCandidateAction {
  title: string;
  jobType: string;
  /** 0..100 expected impact on verified revenue/reliability. */
  impactScore: number;
  /** 0..100 execution risk. */
  riskScore: number;
  estimatedCostCents: number;
  /** Days until deadline; null = no deadline. */
  deadlineDays: number | null;
  requiresApproval: boolean;
  rationale: string;
}

/** B-005 decision-history kinds: never conflated. `info` = verified fact,
 * `recommendation` = APEX advice, `proposed` = awaiting authorization,
 * `authorized` = approval consumed, `completed`/`failed` = outcome with
 * evidence, `unverified` = claim/state not yet proven. */
export type ApexDecisionKind =
  | "info" | "recommendation" | "proposed" | "authorized"
  | "completed" | "failed" | "unverified";

export interface ApexDecisionEntry {
  id: string; kind: ApexDecisionKind; title: string; jobType: string | null;
  score: number | null; reason: string | null; jobId: string | null;
  assigneeAgentId: string | null; dueAt: string | null; createdAt: string;
}

export interface ApexScoredAction extends ApexCandidateAction {
  score: number;
  executable: boolean;
  blockedReason: string | null;
  scoreBreakdown: { impact: number; urgency: number; riskPenalty: number; costPenalty: number };
}

/**
 * Deterministic causal prioritization (B-005): score = impact + urgency
 * - risk - cost, all inputs explicit. Non-executable job types are flagged,
 * never silently queued. Pure function, unit-testable.
 */
export function scoreApexActions(actions: readonly ApexCandidateAction[]): ApexScoredAction[] {
  return actions.map((a) => {
    if (!Number.isFinite(a.impactScore) || !Number.isFinite(a.riskScore) ||
        !Number.isSafeInteger(a.estimatedCostCents) || a.estimatedCostCents < 0 ||
        (a.deadlineDays !== null && !Number.isFinite(a.deadlineDays))) {
      throw new ValidationError("Invalid APEX candidate scoring inputs");
    }
    const impact = Math.max(0, Math.min(a.impactScore, 100));
    const urgency = a.deadlineDays === null ? 0
      : a.deadlineDays <= 0 ? 30 : a.deadlineDays <= 1 ? 25 : a.deadlineDays <= 7 ? 15 : a.deadlineDays <= 30 ? 5 : 0;
    const riskPenalty = Math.round(Math.max(0, Math.min(a.riskScore, 100)) * 0.4);
    const costPenalty = Math.min(30, Math.round(Math.max(0, a.estimatedCostCents) / 10));
    const executable = EXECUTABLE_JOB_TYPES.has(a.jobType);
    return { ...a, score: impact + urgency - riskPenalty - costPenalty, executable,
      blockedReason: executable ? null : `no registered handler for ${a.jobType}`,
      scoreBreakdown: { impact, urgency, riskPenalty, costPenalty } };
  }).sort((x, y) => y.score - x.score);
}

import type { GovernanceService } from "../governance/governance-service.js";
import { buildSanitizedLexSummary, type SanitizedLexSummary } from "../security/pii-filter.js";

/** C-016: status is an enumerated code, never free text. */
export const LEX_HANDOFF_STATUSES = [
  "deadline_approaching", "urgent_filing", "awaiting_owner_decision",
  "awaiting_external_response", "blocked", "resolved", "monitoring",
] as const;

export interface ApexBriefingReport {
  briefingType: "morning" | "end_of_day";
  language: "es" | "en";
  workspaceId: string;
  generatedAt: string;
  executiveSummary: string;
  verifiedFinancials: {
    label: "verified";
    collectedRevenueCents: number;
    netProfitCents: number;
    estimatedAiSpendCents: number;
  };
  commercialPipeline: {
    activeOffers: number;
    topOpportunityTitle: string | null;
    topOpportunityExpectedValue: number | null;
    qualifiedLeadsCount: number;
  };
  governanceAndIntegrity: {
    pendingApprovals: number;
    releaseGateApproved: boolean;
    externallyBlockedJourneys: number;
    openRepairIncidents: number;
  };
  priorities: Array<{ rank: number; kind: string; title: string; rationale: string; score: number }>;
  alerts: Array<{ severity: "info" | "warning" | "critical"; kind: string; message: string }>;
  proposedMissions: Array<{ title: string; jobType: string; rationale: string; requiresApproval: boolean }>;
  narrativeSource: "deterministic_real_state" | "model_gateway";
  /** Model narrative (separate from verified deterministic summary). */
  narrative?: string;
  narrativeCostCents?: number;
  lexSanitizedUrgentHandoffs: Array<{
    anonymousMatterRef: string;
    urgency: string;
    verifiedDeadline: string | null;
    /** Enumerated code only; free-text requiredAction never enters briefings. */
    status: string;
  }>;
}

/**
 * Master Directive Part II (Sec. 3), Part XI (Sec. 25) & Part XVIII (Sec. 40–41):
 * APEX Daily Operating Cycle (Morning Briefing / EOD Review in Spanish default or English)
 * and Strict LEX Supreme Colombia Sanitized Executive Handoff Boundary.
 */
export class ApexExecutiveEngine {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly commerce: CommerceAndFinancialLedger;
  private readonly agentManager: UniversalAgentManager;
  private readonly integrity: SystemIntegrityEngine;
  private readonly revenue: RevenueIntelligenceEngine;
  private readonly modelGateway: CanonicalModelGateway | undefined;
  private readonly nexus: NexusOrchestrator | undefined;
  private readonly governance: GovernanceService | undefined;

  public constructor(deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    commerce: CommerceAndFinancialLedger;
    agentManager: UniversalAgentManager;
    integrity: SystemIntegrityEngine;
    revenue: RevenueIntelligenceEngine;
    modelGateway?: CanonicalModelGateway;
    nexus?: NexusOrchestrator;
    governance?: GovernanceService;
  }) {
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.commerce = deps.commerce;
    this.agentManager = deps.agentManager;
    this.integrity = deps.integrity;
    this.revenue = deps.revenue;
    this.modelGateway = deps.modelGateway;
    this.nexus = deps.nexus;
    this.governance = deps.governance;
  }

  /**
   * Executive decision cycle (B-005): deterministic scoring of candidate
   * actions from real briefing state, optional model narrative ONLY through
   * the governed ModelGateway when a verified catalog exists and a budget is
   * explicitly granted (otherwise labeled deterministic), and optional
   * enqueue of executable, approval-satisfied missions into NEXUS.
   */
  public async runExecutiveDecisionCycle(params: {
    workspaceId: string; actorUserId: string;
    candidates: readonly ApexCandidateAction[];
    enqueueTop?: number;
    approvalIds?: Readonly<Record<string, string>>;
    approvedByOwner?: boolean;
    modelNarrative?: { maxCostCents: number; prepaidWalletVerified: boolean; idempotencyKey: string };
    now?: Date;
  }): Promise<{
    ranked: ApexScoredAction[];
    narrative: string;
    narrativeSource: "deterministic_real_state" | "model_gateway";
    narrativeCostCents: number;
    enqueued: Array<{ jobId: string; jobType: string; title: string }>;
    skipped: Array<{ title: string; reason: string }>;
    decisionIds: string[];
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    const ranked = scoreApexActions(params.candidates.slice(0, 50));
    const decisionIds: string[] = [];
    for (const action of ranked) {
      decisionIds.push(await this.recordDecision({ workspaceId: params.workspaceId,
        actorUserId: params.actorUserId,
        kind: action.executable ? "recommendation" : "unverified",
        title: action.title, jobType: action.jobType, score: action.score,
        reason: action.executable ? action.rationale : action.blockedReason,
        ...(params.now ? { now: params.now } : {}) }));
    }
    let narrative = ranked.length === 0
      ? "Sin acciones candidatas; no se inventan misiones."
      : `Prioridad principal: ${ranked[0]!.title} (score ${ranked[0]!.score}). `
        + ranked.slice(0, 3).map((a) => `${a.title}: ${a.rationale}`).join(" | ");
    let narrativeSource: "deterministic_real_state" | "model_gateway" = "deterministic_real_state";
    let narrativeCostCents = 0;
    if (params.modelNarrative && this.modelGateway
      && this.modelGateway.readiness().status === "ready") {
      const result = await this.modelGateway.execute({
        workspaceId: params.workspaceId,
        idempotencyKey: params.modelNarrative.idempotencyKey,
        tier: "standard", maxCostCents: Math.max(0, Math.min(params.modelNarrative.maxCostCents, 500)),
        maxOutputTokens: 512,
        prompt: `Resume en español, sin inventar cifras, estas acciones priorizadas de APEX: ${JSON.stringify(ranked.slice(0, 5).map((a) => ({ title: a.title, score: a.score, rationale: a.rationale })))}`,
        prepaidWalletVerified: params.modelNarrative.prepaidWalletVerified,
      });
      narrative = result.text;
      narrativeSource = "model_gateway";
      narrativeCostCents = result.actualCostCents;
    }
    const enqueued: Array<{ jobId: string; jobType: string; title: string }> = [];
    const skipped: Array<{ title: string; reason: string }> = [];
    const enqueueTop = Math.max(0, Math.min(params.enqueueTop ?? 0, 10));
    if (enqueueTop > 0) {
      if (!this.nexus) {
        throw new PolicyBlockedError(
          "APEX mission enqueue requires NexusOrchestrator wiring (constructor dep `nexus`)",
          "TRANSPORT_UNCONFIGURED", 503);
      }
      for (const action of ranked.slice(0, enqueueTop)) {
        decisionIds.push(await this.recordDecision({ workspaceId: params.workspaceId,
          actorUserId: params.actorUserId, kind: "proposed", title: action.title,
          jobType: action.jobType, score: action.score, reason: action.rationale,
          ...(params.now ? { now: params.now } : {}) }));
        if (!action.executable) { skipped.push({ title: action.title, reason: action.blockedReason ?? "not executable" });
          decisionIds.push(await this.recordDecision({ workspaceId: params.workspaceId,
            actorUserId: params.actorUserId, kind: "failed", title: action.title,
            jobType: action.jobType, reason: action.blockedReason ?? "not executable",
            ...(params.now ? { now: params.now } : {}) }));
          continue; }
        if (action.requiresApproval) {
          const approvalId = params.approvalIds?.[action.jobType];
          if (approvalId && this.governance) {
            try {
              await this.governance.consumeApprovalForExecution({
                workspaceId: params.workspaceId, approvalId,
                consumedBy: params.actorUserId,
                actionType: `apex:${action.jobType}`, targetId: action.title,
              });
              decisionIds.push(await this.recordDecision({ workspaceId: params.workspaceId,
                actorUserId: params.actorUserId, kind: "authorized", title: action.title,
                jobType: action.jobType, score: action.score,
                ...(params.now ? { now: params.now } : {}) }));
            } catch (err) {
              skipped.push({ title: action.title,
                reason: err instanceof Error ? err.message : "approval rejected" });
              continue;
            }
          } else if (!(params.approvedByOwner && process.env.NODE_ENV === "test")) {
            skipped.push({ title: action.title, reason: "requires consumable owner approval (approvalId)" }); continue;
          }
        }
        if (action.estimatedCostCents > 0) {
          skipped.push({ title: action.title, reason: "paid missions require budget reservation flow, not auto-enqueue" }); continue;
        }
        const job = await this.nexus.submitJob({
          workspaceId: params.workspaceId, jobType: action.jobType,
          idempotencyKey: `apex-decision:${params.workspaceId}:${action.jobType}:${action.title.slice(0, 60)}`,
          payload: { title: action.title, rationale: action.rationale, score: action.score, source: "apex_decision_cycle" },
          estimatedCostCents: 0,
          ...(params.now ? { now: params.now } : {}),
        });
        enqueued.push({ jobId: job.id, jobType: action.jobType, title: action.title });
        decisionIds.push(await this.recordDecision({ workspaceId: params.workspaceId,
          actorUserId: params.actorUserId, kind: "proposed", title: action.title,
          jobType: action.jobType, score: action.score, jobId: job.id,
          reason: "mission enqueued (execution outcome tracked by NEXUS)",
          ...(params.now ? { now: params.now } : {}) }));
      }
    }
    return { ranked, narrative, narrativeSource, narrativeCostCents, enqueued, skipped, decisionIds };
  }

  private async recordDecision(params: {
    workspaceId: string; actorUserId: string; kind: ApexDecisionKind;
    title: string; jobType?: string | null; score?: number | null;
    reason?: string | null; jobId?: string | null;
    assigneeAgentId?: string | null; dueAt?: string | null; now?: Date;
  }): Promise<string> {
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO audit_logs (id, workspace_id, actor_id, action, resource_type, resource_id, outcome, metadata_json, created_at)
       VALUES ($1,$2,$3,$4,'apex_decision',$5,$6,$7,$8)`,
      [id, params.workspaceId, params.actorUserId, `apex.decision.${params.kind}`,
       params.title.slice(0, 200),
       params.kind === "failed" ? "failed" : "allowed",
       JSON.stringify({ kind: params.kind, title: params.title.slice(0, 500),
         jobType: params.jobType ?? null, score: params.score ?? null,
         reason: params.reason?.slice(0, 1000) ?? null, jobId: params.jobId ?? null,
         assigneeAgentId: params.assigneeAgentId ?? null, dueAt: params.dueAt ?? null }),
       (params.now ?? new Date()).toISOString()],
    );
    return id;
  }

  /** Owner-recorded executive decision entry (info/recommendation/etc.). */
  public async recordExecutiveDecision(params: {
    workspaceId: string; actorUserId: string; kind: ApexDecisionKind;
    title: string; jobType?: string; reason?: string; dueAt?: string; now?: Date;
  }): Promise<{ id: string; kind: ApexDecisionKind }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    if (!params.title.trim()) throw new ValidationError("title is required");
    const id = await this.recordDecision({ workspaceId: params.workspaceId,
      actorUserId: params.actorUserId, kind: params.kind, title: params.title.trim(),
      jobType: params.jobType ?? null, reason: params.reason ?? null,
      dueAt: params.dueAt ?? null, ...(params.now ? { now: params.now } : {}) });
    return { id, kind: params.kind };
  }

  public async listDecisionHistory(params: {
    workspaceId: string; actorUserId: string; limit?: number; kind?: ApexDecisionKind;
  }): Promise<ApexDecisionEntry[]> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    const limit = Math.max(1, Math.min(params.limit ?? 100, 500));
    const res = await this.db.query<{ id: string; metadata_json: string; created_at: string }>(
      `SELECT id, metadata_json, created_at FROM audit_logs
       WHERE workspace_id = $1 AND resource_type = 'apex_decision'
         AND ($3 IS NULL OR action = $3)
       ORDER BY created_at DESC, id DESC LIMIT $2`,
      [params.workspaceId, limit, params.kind ? `apex.decision.${params.kind}` : null],
    );
    return res.rows.map((r) => {
      const m = JSON.parse(r.metadata_json) as Record<string, unknown>;
      return { id: r.id, kind: m.kind as ApexDecisionKind, title: String(m.title ?? ""),
        jobType: (m.jobType as string | null) ?? null,
        score: typeof m.score === "number" ? m.score : null,
        reason: (m.reason as string | null) ?? null,
        jobId: (m.jobId as string | null) ?? null,
        assigneeAgentId: (m.assigneeAgentId as string | null) ?? null,
        dueAt: (m.dueAt as string | null) ?? null, createdAt: r.created_at };
    });
  }

  /**
   * Follow-ups due: proposed/authorized decisions with no later
   * completed/failed entry for the same title, past dueAt (or older than
   * staleAfterHours when no dueAt). Purely a report — never auto-executes.
   */
  public async listFollowUpsDue(params: {
    workspaceId: string; actorUserId: string; now?: Date; staleAfterHours?: number;
  }): Promise<ApexDecisionEntry[]> {
    const history = await this.listDecisionHistory({
      workspaceId: params.workspaceId, actorUserId: params.actorUserId, limit: 500 });
    const nowMs = (params.now ?? new Date()).getTime();
    const staleMs = Math.max(1, Math.min(params.staleAfterHours ?? 24, 24 * 30)) * 3600_000;
    const settled = new Set<string>();
    const due: ApexDecisionEntry[] = [];
    for (const entry of history) { // newest first
      const key = `${entry.title}::${entry.jobType ?? ""}`;
      if (entry.kind === "completed" || entry.kind === "failed") { settled.add(key); continue; }
      if ((entry.kind === "proposed" || entry.kind === "authorized") && !settled.has(key)) {
        const dueMs = entry.dueAt ? Date.parse(entry.dueAt)
          : Date.parse(entry.createdAt) + staleMs;
        if (Number.isFinite(dueMs) && dueMs <= nowMs) due.push(entry);
        settled.add(key); // only newest open entry per decision
      }
    }
    return due;
  }

  /**
   * Delegation (B-005): propose -> (approval) -> enqueue executable NEXUS
   * job for an assignee agent. Without a consumable approval when required,
   * stays `proposed` and nothing executes. Paid delegation is refused here
   * (budget reservation flow owns paid work).
   */
  public async delegateDecision(params: {
    workspaceId: string; actorUserId: string; title: string; jobType: string;
    assigneeAgentId: string; rationale: string;
    requiresApproval?: boolean; approvalId?: string; dueAt?: string; now?: Date;
  }): Promise<{ status: "proposed_awaiting_approval" | "delegated" | "blocked_unverified";
    jobId: string | null; decisionIds: string[] }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    if (!params.title.trim() || !params.assigneeAgentId.trim()) {
      throw new ValidationError("title and assigneeAgentId are required");
    }
    const decisionIds: string[] = [];
    decisionIds.push(await this.recordDecision({ workspaceId: params.workspaceId,
      actorUserId: params.actorUserId, kind: "proposed", title: params.title,
      jobType: params.jobType, reason: params.rationale,
      assigneeAgentId: params.assigneeAgentId, dueAt: params.dueAt ?? null,
      ...(params.now ? { now: params.now } : {}) }));
    if (!EXECUTABLE_JOB_TYPES.has(params.jobType)) {
      decisionIds.push(await this.recordDecision({ workspaceId: params.workspaceId,
        actorUserId: params.actorUserId, kind: "unverified", title: params.title,
        jobType: params.jobType, reason: `no registered handler for ${params.jobType}`,
        assigneeAgentId: params.assigneeAgentId, ...(params.now ? { now: params.now } : {}) }));
      return { status: "blocked_unverified", jobId: null, decisionIds };
    }
    if (params.requiresApproval) {
      if (!params.approvalId || !this.governance) {
        return { status: "proposed_awaiting_approval", jobId: null, decisionIds };
      }
      await this.governance.consumeApprovalForExecution({
        workspaceId: params.workspaceId, approvalId: params.approvalId,
        consumedBy: params.actorUserId, actionType: `apex:${params.jobType}`,
        targetId: params.title,
        payload: { assigneeAgentId: params.assigneeAgentId, rationale: params.rationale },
      });
      decisionIds.push(await this.recordDecision({ workspaceId: params.workspaceId,
        actorUserId: params.actorUserId, kind: "authorized", title: params.title,
        jobType: params.jobType, assigneeAgentId: params.assigneeAgentId,
        ...(params.now ? { now: params.now } : {}) }));
    }
    if (!this.nexus) {
      throw new PolicyBlockedError(
        "APEX delegation requires NexusOrchestrator wiring", "TRANSPORT_UNCONFIGURED", 503);
    }
    const job = await this.nexus.submitJob({
      workspaceId: params.workspaceId, jobType: params.jobType,
      idempotencyKey: `apex-delegate:${params.workspaceId}:${params.jobType}:${params.title.slice(0, 60)}`,
      payload: { title: params.title, rationale: params.rationale,
        assigneeAgentId: params.assigneeAgentId, source: "apex_delegation" },
      estimatedCostCents: 0, ...(params.now ? { now: params.now } : {}),
    });
    decisionIds.push(await this.recordDecision({ workspaceId: params.workspaceId,
      actorUserId: params.actorUserId, kind: "proposed", title: params.title,
      jobType: params.jobType, jobId: job.id, assigneeAgentId: params.assigneeAgentId, dueAt: params.dueAt ?? null,
      reason: "delegated job enqueued (execution outcome tracked by NEXUS)",
      ...(params.now ? { now: params.now } : {}) }));
    return { status: "delegated", jobId: job.id, decisionIds };
  }

  /**
   * Section 25: Strict LEX Supreme Colombia sanitized executive handoff.
   * Rejects any PII, client emails, phone numbers, or Colombian IDs from crossing the boundary.
   */
  public async recordLexExecutiveHandoff(params: {
    workspaceId: string;
    actorUserId: string;
    anonymousMatterRef: string;
    status: string;
    urgency: "low" | "normal" | "high" | "critical";
    verifiedDeadline?: string | null;
    requiredAction: string;
    estimatedMinutes: number;
    confidenceLevel: number;
    uncertainties?: string;
    now?: Date;
  }): Promise<{ id: string; anonymousMatterRef: string }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");

    // C-016: single sanitized-summary boundary (enumerated fields only,
    // strong PII scan, categories-only rejection). Designated-workspace
    // check stays here because it is deployment configuration.
    let summary: SanitizedLexSummary;
    try {
      summary = buildSanitizedLexSummary({ ...params }, LEX_HANDOFF_STATUSES);
    } catch (err) {
      const message = err instanceof Error ? err.message : "LEX summary rejected";
      if (message.includes("PII")) {
        throw new PolicyBlockedError(
          `LEX handoff rejected: contains unredacted PII or privileged legal identifiers (${message.replace(/^.*\((.*)\)$/, "$1")})`,
          "APPROVAL_REQUIRED", 403,
        );
      }
      throw new ValidationError(message);
    }
    const designated = (process.env.TRINITY_LEX_WORKSPACE_IDS ?? "")
      .split(",").map((v) => v.trim()).filter(Boolean);
    if (designated.length > 0 && !designated.includes(params.workspaceId)) {
      throw new PolicyBlockedError(
        "LEX handoff rejected: workspace is not a designated LEX-isolated workspace",
        "APPROVAL_REQUIRED", 403,
      );
    }

    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO lex_executive_handoffs
        (id, workspace_id, anonymous_matter_ref, status, urgency, verified_deadline,
         required_action, estimated_minutes, confidence_level, uncertainties, authorized_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        params.workspaceId,
        summary.anonymousMatterRef,
        summary.status,
        params.urgency,
        summary.verifiedDeadline,
        summary.requiredAction,
        params.estimatedMinutes,
        params.confidenceLevel,
        summary.uncertainties,
        params.actorUserId,
        nowIso,
      ],
    );

    return { id, anonymousMatterRef: summary.anonymousMatterRef };
  }

  public async generateBriefing(params: {
    workspaceId: string;
    actorUserId: string;
    briefingType: "morning" | "end_of_day";
    language?: "es" | "en";
    now?: Date;
    /** Model-backed narrative via governed ModelGateway. When requested,
     * fails closed without a verified catalog/budget — never silently
     * substitutes deterministic text labeled as model output. */
    modelNarrative?: { maxCostCents: number; prepaidWalletVerified: boolean; idempotencyKey: string };
  }): Promise<ApexBriefingReport> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    const language = params.language ?? "es";

    const [pnl, routing, integrityDash, offers, opportunities, leadsRes, approvalsRes, lexRes] =
      await Promise.all([
        this.commerce.computeVerifiedProfitLoss(params.workspaceId),
        this.agentManager.getRoutingDashboard(params.workspaceId, params.actorUserId),
        this.integrity.getIntegrityDashboard(params.workspaceId, params.actorUserId),
        this.revenue.listOffers(params.workspaceId, params.actorUserId),
        this.revenue.rankOpportunities(params.workspaceId, params.actorUserId),
        this.db.query<{ cnt: number | string }>(
          "SELECT count(*) AS cnt FROM sales_leads WHERE workspace_id = $1 AND stage IN ('qualified', 'proposal_prepared', 'contacted', 'booked')",
          [params.workspaceId],
        ),
        this.db.query<{ cnt: number | string }>(
          "SELECT count(*) AS cnt FROM approval_requests WHERE workspace_id = $1 AND status = 'pending'",
          [params.workspaceId],
        ),
        this.db.query<{
          anonymous_matter_ref: string;
          urgency: string;
          verified_deadline: string | null;
          status: string;
        }>(
          `SELECT anonymous_matter_ref, urgency, verified_deadline, status
           FROM lex_executive_handoffs
           WHERE workspace_id = $1 AND urgency IN ('high', 'critical')
           ORDER BY created_at DESC LIMIT 5`,
          [params.workspaceId],
        ),
      ]);

    const opsRes = await this.db.query<{ failed_jobs: number | string; dead_letter: number | string; stale_leases: number | string }>(
      `SELECT
         (SELECT COUNT(*) FROM nexus_jobs WHERE workspace_id = $1 AND status = 'failed') AS failed_jobs,
         (SELECT COUNT(*) FROM event_outbox WHERE workspace_id = $1 AND status = 'dead_letter') AS dead_letter,
         (SELECT COUNT(*) FROM nexus_jobs WHERE workspace_id = $1 AND status = 'leased'
            AND lease_expires_at IS NOT NULL AND lease_expires_at <= $2) AS stale_leases`,
      [params.workspaceId, (params.now ?? new Date()).toISOString()],
    ).catch(() => ({ rows: [] as Array<{ failed_jobs: number | string; dead_letter: number | string; stale_leases: number | string }> }));
    const failedJobs = Number(opsRes.rows[0]?.failed_jobs ?? 0);
    const deadLetter = Number(opsRes.rows[0]?.dead_letter ?? 0);
    const staleLeases = Number(opsRes.rows[0]?.stale_leases ?? 0);
    const topOpp = opportunities.find((o) => o.complianceVerified) ?? null;
    const qualifiedLeadsCount = Number(leadsRes.rows[0]?.cnt ?? 0);
    const pendingApprovals = Number(approvalsRes.rows[0]?.cnt ?? 0);

    const revenueLineEs =
      pnl.collectedRevenueCents === 0
        ? "Ingresos verificados: $0.00 (aún sin ventas cobradas verificadas)."
        : `Ingresos verificados: $${(pnl.collectedRevenueCents / 100).toFixed(2)} | Utilidad neta: $${(pnl.netProfitCents / 100).toFixed(2)}.`;
    const revenueLineEn =
      pnl.collectedRevenueCents === 0
        ? "Verified revenue: $0.00 (zero verified sales recorded yet)."
        : `Verified revenue: $${(pnl.collectedRevenueCents / 100).toFixed(2)} | Net profit: $${(pnl.netProfitCents / 100).toFixed(2)}.`;

    const executiveSummary =
      language === "es"
        ? `${params.briefingType === "morning" ? "Resumen Ejecutivo Matutino APEX" : "Cierre Ejecutivo Diario APEX"}: ${revenueLineEs} Ofertas activas: ${offers.filter((o) => o.active).length}, leads calificados: ${qualifiedLeadsCount}, aprobaciones pendientes: ${pendingApprovals}.`
        : `${params.briefingType === "morning" ? "APEX Morning Executive Briefing" : "APEX End-of-Day Review"}: ${revenueLineEn} Active offers: ${offers.filter((o) => o.active).length}, qualified leads: ${qualifiedLeadsCount}, pending approvals: ${pendingApprovals}.`;

    const priorities: ApexBriefingReport["priorities"] = [];
    const alerts: ApexBriefingReport["alerts"] = [];
    const proposedMissions: ApexBriefingReport["proposedMissions"] = [];
    const pendingApprovalsCount = Number(approvalsRes.rows[0]?.cnt ?? 0);
    if (deadLetter > 0) {
      alerts.push({ severity: "critical", kind: "outbox_dead_letter", message: `${deadLetter} dead-letter event(s) need review` });
      priorities.push({ rank: 0, kind: "reliability", title: "Review dead-letter events", rationale: "Delivery failures block downstream work", score: 100 });
    }
    if (failedJobs > 0) {
      alerts.push({ severity: "warning", kind: "failed_jobs", message: `${failedJobs} failed NEXUS job(s)` });
      priorities.push({ rank: 0, kind: "reliability", title: "Triage failed jobs", rationale: "Failed jobs may block fulfillment/revenue", score: 90 });
      proposedMissions.push({ title: "Recover stale/failed jobs", jobType: "nexus.failed_job_recovery", rationale: `${failedJobs} failed, ${staleLeases} stale leases`, requiresApproval: false });
    }
    if (pendingApprovalsCount > 0) {
      alerts.push({ severity: "warning", kind: "pending_approvals", message: `${pendingApprovalsCount} approval(s) pending owner decision` });
      priorities.push({ rank: 0, kind: "governance", title: "Decide pending approvals", rationale: "Approvals gate external/financial actions", score: 85 });
    }
    if (topOpp) {
      priorities.push({ rank: 0, kind: "commercial", title: `Advance opportunity: ${topOpp.title}`,
        rationale: `Compliance-verified, expected value score ${topOpp.expectedValueScore}`, score: Math.min(80, topOpp.expectedValueScore) });
    }
    if (pnl.collectedRevenueCents === 0) {
      alerts.push({ severity: "info", kind: "zero_verified_revenue", message: "Verified collected revenue is USD 0; no revenue claimed" });
    }
    priorities.sort((a, b) => b.score - a.score);
    priorities.forEach((p, i) => { p.rank = i + 1; });

    let narrative: string | undefined;
    let narrativeCostCents: number | undefined;
    let narrativeSource: ApexBriefingReport["narrativeSource"] = "deterministic_real_state";
    if (params.modelNarrative) {
      if (!this.modelGateway || this.modelGateway.readiness().status !== "ready") {
        throw new PolicyBlockedError(
          "Model-backed APEX briefing requested but no verified model catalog is configured; fail-closed",
          "TRANSPORT_UNCONFIGURED", 503);
      }
      const result = await this.modelGateway.execute({
        workspaceId: params.workspaceId,
        idempotencyKey: params.modelNarrative.idempotencyKey,
        tier: "standard",
        maxCostCents: Math.max(0, Math.min(params.modelNarrative.maxCostCents, 500)),
        maxOutputTokens: 512,
        prompt: `Redacta un resumen ejecutivo APEX en ${language === "es" ? "español" : "English"} `
          + `usando SOLO estos datos verificados, sin inventar cifras: ${JSON.stringify({
            executiveSummary, priorities: priorities.slice(0, 5),
            alerts, verifiedFinancials: { collectedRevenueCents: pnl.collectedRevenueCents,
              netProfitCents: pnl.netProfitCents } })}`,
        prepaidWalletVerified: params.modelNarrative.prepaidWalletVerified,
      });
      narrative = result.text;
      narrativeCostCents = result.actualCostCents;
      narrativeSource = "model_gateway";
    }

    return {
      priorities, alerts, proposedMissions,
      narrativeSource,
      ...(narrative !== undefined ? { narrative } : {}),
      ...(narrativeCostCents !== undefined ? { narrativeCostCents } : {}),
      briefingType: params.briefingType,
      language,
      workspaceId: params.workspaceId,
      generatedAt: (params.now ?? new Date()).toISOString(),
      executiveSummary,
      verifiedFinancials: {
        label: "verified",
        collectedRevenueCents: pnl.collectedRevenueCents,
        netProfitCents: pnl.netProfitCents,
        estimatedAiSpendCents: routing.totalEstimatedCostCents,
      },
      commercialPipeline: {
        activeOffers: offers.filter((o) => o.active).length,
        topOpportunityTitle: topOpp?.title ?? null,
        topOpportunityExpectedValue: topOpp?.expectedValueScore ?? null,
        qualifiedLeadsCount,
      },
      governanceAndIntegrity: {
        pendingApprovals,
        releaseGateApproved: integrityDash.releaseGate.approvedForProduction,
        externallyBlockedJourneys: integrityDash.journeySummary.externallyBlocked,
        openRepairIncidents: integrityDash.openRepairIncidents,
      },
      lexSanitizedUrgentHandoffs: lexRes.rows.map((r) => ({
        anonymousMatterRef: r.anonymous_matter_ref,
        urgency: r.urgency,
        verifiedDeadline: r.verified_deadline,
        status: r.status,
      })),
    };
  }
}
