import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { UniversalAgentManager } from "../agent-manager/agent-manager.js";
import type { CommerceAndFinancialLedger } from "../commerce/commerce-ledger.js";
import type { SystemIntegrityEngine } from "../integrity/integrity-engine.js";
import type { RevenueIntelligenceEngine } from "../revenue/revenue-engine.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";
import type { CanonicalModelGateway } from "../providers/model-gateway.js";

const PII_LEAK_PATTERN =
  /([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})|(\+?\d[\d\s-]{8,}\d)|(\bcedula\b|\bcédula\b|\bnit\b|\bpasaporte\b)/i;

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
    requiredAction: string;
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

  public constructor(deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    commerce: CommerceAndFinancialLedger;
    agentManager: UniversalAgentManager;
    integrity: SystemIntegrityEngine;
    revenue: RevenueIntelligenceEngine;
    modelGateway?: CanonicalModelGateway;
  }) {
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.commerce = deps.commerce;
    this.agentManager = deps.agentManager;
    this.integrity = deps.integrity;
    this.revenue = deps.revenue;
    this.modelGateway = deps.modelGateway;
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

    if (!/^LEX-[A-Z0-9-]+$/.test(params.anonymousMatterRef.trim())) {
      throw new ValidationError(
        "anonymousMatterRef must use anonymized format LEX-<CODE> (no client names)",
      );
    }

    const combinedText = `${params.status} ${params.requiredAction} ${params.uncertainties ?? ""}`;
    if (PII_LEAK_PATTERN.test(combinedText)) {
      throw new PolicyBlockedError(
        "LEX handoff rejected: contains unredacted PII or privileged legal identifiers (Section 25)",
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
          required_action: string;
        }>(
          `SELECT anonymous_matter_ref, urgency, verified_deadline, required_action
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
        requiredAction: r.required_action,
      })),
    };
  }
}
