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
import { detectPii } from "../security/pii-filter.js";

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
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    const ranked = scoreApexActions(params.candidates.slice(0, 50));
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
        if (!action.executable) { skipped.push({ title: action.title, reason: action.blockedReason ?? "not executable" }); continue; }
        if (action.requiresApproval) {
          const approvalId = params.approvalIds?.[action.jobType];
          if (approvalId && this.governance) {
            try {
              await this.governance.consumeApprovalForExecution({
                workspaceId: params.workspaceId, approvalId,
                consumedBy: params.actorUserId,
                actionType: `apex:${action.jobType}`, targetId: action.title,
              });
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
      }
    }
    return { ranked, narrative, narrativeSource, narrativeCostCents, enqueued, skipped };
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

    if (!/^LEX-[A-Z0-9]{2,}(?:-[A-Z0-9]{2,})*$/.test(params.anonymousMatterRef.trim())) {
      throw new ValidationError(
        "anonymousMatterRef must use anonymized format LEX-<CODE> (no client names)",
      );
    }

    if (!(LEX_HANDOFF_STATUSES as readonly string[]).includes(params.status.trim())) {
      throw new ValidationError(
        `status must be an enumerated LEX handoff code (${LEX_HANDOFF_STATUSES.join(", ")}); free text is rejected`,
      );
    }
    if (params.requiredAction.trim().length > 140 || (params.uncertainties ?? "").length > 140) {
      throw new ValidationError("requiredAction/uncertainties must be <= 140 chars (sanitized summary only)");
    }
    // C-016 designated-workspace boundary: when the owner designates LEX
    // workspace ids, handoffs are accepted only there. Unset = designation
    // pending (owner action); PII/name filters below still apply.
    const designated = (process.env.TRINITY_LEX_WORKSPACE_IDS ?? "")
      .split(",").map((v) => v.trim()).filter(Boolean);
    if (designated.length > 0 && !designated.includes(params.workspaceId)) {
      throw new PolicyBlockedError(
        "LEX handoff rejected: workspace is not a designated LEX-isolated workspace",
        "APPROVAL_REQUIRED", 403,
      );
    }
    const combinedText = `${params.requiredAction} ${params.uncertainties ?? ""}`;
    const pii = detectPii(combinedText);
    // Name-like sequences (two+ consecutive Capitalized words) are rejected:
    // a sanitized action never needs a person's name.
    const nameLike = /(?:^|\s)[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}(\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,})+/.test(combinedText);
    if (pii.length > 0 || nameLike) {
      throw new PolicyBlockedError(
        `LEX handoff rejected: contains unredacted PII or privileged legal identifiers (${[...pii, ...(nameLike ? ["person_name"] : [])].join(", ")})`,
        "APPROVAL_REQUIRED",
        403,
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
        params.anonymousMatterRef.trim(),
        params.status.trim(),
        params.urgency,
        params.verifiedDeadline ?? null,
        params.requiredAction.trim(),
        params.estimatedMinutes,
        params.confidenceLevel,
        params.uncertainties?.trim() ?? "",
        params.actorUserId,
        nowIso,
      ],
    );

    return { id, anonymousMatterRef: params.anonymousMatterRef.trim() };
  }

  public async generateBriefing(params: {
    workspaceId: string;
    actorUserId: string;
    briefingType: "morning" | "end_of_day";
    language?: "es" | "en";
    now?: Date;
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

    return {
      priorities, alerts, proposedMissions,
      narrativeSource: "deterministic_real_state" as const,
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
