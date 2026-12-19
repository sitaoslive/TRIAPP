import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { UniversalAgentManager } from "../agent-manager/agent-manager.js";
import type { CommerceAndFinancialLedger } from "../commerce/commerce-ledger.js";
import type { SystemIntegrityEngine } from "../integrity/integrity-engine.js";
import type { RevenueIntelligenceEngine } from "../revenue/revenue-engine.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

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

  public constructor(deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    commerce: CommerceAndFinancialLedger;
    agentManager: UniversalAgentManager;
    integrity: SystemIntegrityEngine;
    revenue: RevenueIntelligenceEngine;
  }) {
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.commerce = deps.commerce;
    this.agentManager = deps.agentManager;
    this.integrity = deps.integrity;
    this.revenue = deps.revenue;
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

    return {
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
