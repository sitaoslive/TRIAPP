import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { clampPagination } from "../../db/pagination.js";
import { NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type OfferCategory =
  | "high_ticket_service"
  | "digital_product"
  | "subscription"
  | "custom_automation";

export type LeadStage =
  | "discovered"
  | "qualified"
  | "proposal_prepared"
  | "contacted"
  | "booked"
  | "closed_won"
  | "closed_lost";

export interface CommercialOfferRecord {
  id: string;
  workspaceId: string;
  offerCode: string;
  name: string;
  category: OfferCategory;
  activePriceCents: number;
  estimatedMarginBps: number;
  turnaroundDays: number;
  deliverables: string[];
  active: boolean;
}

export interface OpportunityRecord {
  id: string;
  workspaceId: string;
  title: string;
  category: string;
  estimatedRevenueCents: number;
  expectedMarginBps: number;
  startupCostCents: number;
  timeToFirstSaleDays: number;
  riskScore: number;
  complianceVerified: boolean;
  expectedValueScore: number;
  evidenceSummary: string;
  status: "evaluated" | "experimenting" | "approved" | "rejected";
}

export interface SalesLeadRecord {
  id: string;
  workspaceId: string;
  companyName: string;
  contactName: string;
  contactChannel: "email" | "instagram" | "linkedin" | "whatsapp" | "ghl_form";
  contactHandle: string;
  qualificationScore: number;
  consentVerified: boolean;
  optedOut: boolean;
  stage: LeadStage;
  notes: string;
}

/**
 * Master Directive Part VI (Sections 10–12): Revenue Intelligence, Verified Offer Registry,
 * Opportunity Discovery Scoring & Consent-Aware High-Ticket Autonomous Sales Pipeline.
 */
export class RevenueIntelligenceEngine {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly outbox: EventOutboxService;

  public constructor(deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    outbox: EventOutboxService;
  }) {
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.outbox = deps.outbox;
  }

  public async registerOffer(params: {
    workspaceId: string;
    actorUserId: string;
    offerCode: string;
    name: string;
    category: OfferCategory;
    activePriceCents: number;
    estimatedMarginBps: number;
    turnaroundDays: number;
    deliverables: string[];
    active?: boolean;
    now?: Date;
  }): Promise<CommercialOfferRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    if (!params.offerCode.trim() || !params.name.trim() || params.deliverables.length === 0) {
      throw new ValidationError("offerCode, name, and at least one deliverable are required");
    }
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    const active = params.active ?? true;

    await this.db.query(
      `INSERT INTO commercial_offers
        (id, workspace_id, offer_code, name, category, active_price_cents, estimated_margin_bps,
         turnaround_days, deliverables_json, active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (workspace_id, offer_code) DO UPDATE SET
         name = EXCLUDED.name,
         category = EXCLUDED.category,
         active_price_cents = EXCLUDED.active_price_cents,
         estimated_margin_bps = EXCLUDED.estimated_margin_bps,
         turnaround_days = EXCLUDED.turnaround_days,
         deliverables_json = EXCLUDED.deliverables_json,
         active = EXCLUDED.active,
         updated_at = EXCLUDED.updated_at`,
      [
        id,
        params.workspaceId,
        params.offerCode.trim().toUpperCase(),
        params.name.trim(),
        params.category,
        params.activePriceCents,
        params.estimatedMarginBps,
        params.turnaroundDays,
        JSON.stringify(params.deliverables),
        active,
        nowIso,
        nowIso,
      ],
    );

    const row = await this.db.query<{ id: string }>(
      "SELECT id FROM commercial_offers WHERE workspace_id = $1 AND offer_code = $2",
      [params.workspaceId, params.offerCode.trim().toUpperCase()],
    );

    return {
      id: row.rows[0]?.id ?? id,
      workspaceId: params.workspaceId,
      offerCode: params.offerCode.trim().toUpperCase(),
      name: params.name.trim(),
      category: params.category,
      activePriceCents: params.activePriceCents,
      estimatedMarginBps: params.estimatedMarginBps,
      turnaroundDays: params.turnaroundDays,
      deliverables: params.deliverables,
      active,
    };
  }

  public async listOffers(
    workspaceId: string,
    actorUserId: string,
    limit?: number,
    offset?: number,
  ): Promise<CommercialOfferRecord[]> {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const page = clampPagination(limit, offset);
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      offer_code: string;
      name: string;
      category: OfferCategory;
      active_price_cents: number | string;
      estimated_margin_bps: number | string;
      turnaround_days: number | string;
      deliverables_json: string;
      active: boolean | number;
    }>("SELECT id, workspace_id, offer_code, name, category, active_price_cents, estimated_margin_bps, turnaround_days, deliverables_json, active FROM commercial_offers WHERE workspace_id = $1 ORDER BY active_price_cents DESC LIMIT $2 OFFSET $3", [
      workspaceId, page.limit, page.offset,
    ]);

    return res.rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      offerCode: r.offer_code,
      name: r.name,
      category: r.category,
      activePriceCents: Number(r.active_price_cents),
      estimatedMarginBps: Number(r.estimated_margin_bps),
      turnaroundDays: Number(r.turnaround_days),
      deliverables: JSON.parse(r.deliverables_json) as string[],
      active: Boolean(r.active),
    }));
  }

  /**
   * Section 11: Deterministic Expected-Value Opportunity Scoring.
   * Non-compliant opportunities are automatically marked `rejected`.
   */
  public async evaluateOpportunity(params: {
    workspaceId: string;
    actorUserId: string;
    title: string;
    category: string;
    estimatedRevenueCents: number;
    expectedMarginBps: number;
    startupCostCents: number;
    timeToFirstSaleDays: number;
    riskScore: number;
    complianceVerified: boolean;
    evidenceSummary: string;
    now?: Date;
  }): Promise<OpportunityRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    if (params.riskScore < 1 || params.riskScore > 10 || params.timeToFirstSaleDays < 1) {
      throw new ValidationError("riskScore must be 1..10 and timeToFirstSaleDays >= 1");
    }

    const expectedGrossProfit = Math.floor(
      (params.estimatedRevenueCents * params.expectedMarginBps) / 10_000,
    );
    const netExpected = expectedGrossProfit - params.startupCostCents;
    const expectedValueScore = params.complianceVerified
      ? Math.round(netExpected / (params.riskScore * params.timeToFirstSaleDays))
      : -1;
    const status = params.complianceVerified ? "evaluated" : "rejected";

    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO commercial_opportunities
        (id, workspace_id, title, category, estimated_revenue_cents, expected_margin_bps,
         startup_cost_cents, time_to_first_sale_days, risk_score, compliance_verified,
         expected_value_score, evidence_summary, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        id,
        params.workspaceId,
        params.title.trim(),
        params.category.trim(),
        params.estimatedRevenueCents,
        params.expectedMarginBps,
        params.startupCostCents,
        params.timeToFirstSaleDays,
        params.riskScore,
        params.complianceVerified,
        expectedValueScore,
        params.evidenceSummary.trim(),
        status,
        nowIso,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      title: params.title.trim(),
      category: params.category.trim(),
      estimatedRevenueCents: params.estimatedRevenueCents,
      expectedMarginBps: params.expectedMarginBps,
      startupCostCents: params.startupCostCents,
      timeToFirstSaleDays: params.timeToFirstSaleDays,
      riskScore: params.riskScore,
      complianceVerified: params.complianceVerified,
      expectedValueScore,
      evidenceSummary: params.evidenceSummary.trim(),
      status,
    };
  }

  public async rankOpportunities(
    workspaceId: string,
    actorUserId: string,
    limit?: number,
    offset?: number,
  ): Promise<OpportunityRecord[]> {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
    const page = clampPagination(limit, offset);
    const res = await this.db.query<{
      id: string;
      workspace_id: string;
      title: string;
      category: string;
      estimated_revenue_cents: number | string;
      expected_margin_bps: number | string;
      startup_cost_cents: number | string;
      time_to_first_sale_days: number | string;
      risk_score: number | string;
      compliance_verified: boolean | number;
      expected_value_score: number | string;
      evidence_summary: string;
      status: "evaluated" | "experimenting" | "approved" | "rejected";
    }>(
      `SELECT id, workspace_id, title, category, estimated_revenue_cents, expected_margin_bps, startup_cost_cents, time_to_first_sale_days, risk_score, compliance_verified, expected_value_score, evidence_summary, status FROM commercial_opportunities
       WHERE workspace_id = $1
       ORDER BY expected_value_score DESC, created_at DESC LIMIT $2 OFFSET $3`,
      [workspaceId, page.limit, page.offset],
    );

    return res.rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      title: r.title,
      category: r.category,
      estimatedRevenueCents: Number(r.estimated_revenue_cents),
      expectedMarginBps: Number(r.expected_margin_bps),
      startupCostCents: Number(r.startup_cost_cents),
      timeToFirstSaleDays: Number(r.time_to_first_sale_days),
      riskScore: Number(r.risk_score),
      complianceVerified: Boolean(r.compliance_verified),
      expectedValueScore: Number(r.expected_value_score),
      evidenceSummary: r.evidence_summary,
      status: r.status,
    }));
  }

  public async createLead(params: {
    workspaceId: string;
    actorUserId: string;
    companyName: string;
    contactName: string;
    contactChannel: "email" | "instagram" | "linkedin" | "whatsapp" | "ghl_form";
    contactHandle: string;
    qualificationScore: number;
    consentVerified: boolean;
    notes?: string;
    now?: Date;
  }): Promise<SalesLeadRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    const initialStage: LeadStage = params.qualificationScore >= 60 ? "qualified" : "discovered";

    await this.db.query(
      `INSERT INTO sales_leads
        (id, workspace_id, company_name, contact_name, contact_channel, contact_handle,
         qualification_score, consent_verified, opted_out, stage, notes, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false, $9, $10, $11, $12)`,
      [
        id,
        params.workspaceId,
        params.companyName.trim(),
        params.contactName.trim(),
        params.contactChannel,
        params.contactHandle.trim(),
        params.qualificationScore,
        params.consentVerified,
        initialStage,
        params.notes?.trim() ?? "",
        nowIso,
        nowIso,
      ],
    );

    return {
      id,
      workspaceId: params.workspaceId,
      companyName: params.companyName.trim(),
      contactName: params.contactName.trim(),
      contactChannel: params.contactChannel,
      contactHandle: params.contactHandle.trim(),
      qualificationScore: params.qualificationScore,
      consentVerified: params.consentVerified,
      optedOut: false,
      stage: initialStage,
      notes: params.notes?.trim() ?? "",
    };
  }

  /**
   * Section 12: Prepares a personalized proposal anchored strictly to an active verified offer.
   */
  public async prepareProposal(params: {
    workspaceId: string;
    actorUserId: string;
    leadId: string;
    offerId: string;
    proposalSummary: string;
    now?: Date;
  }): Promise<{ id: string; quotedPriceCents: number; status: "draft" }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");

    const leadRes = await this.db.query<{ id: string; opted_out: boolean | number }>(
      "SELECT id, opted_out FROM sales_leads WHERE id = $1 AND workspace_id = $2",
      [params.leadId, params.workspaceId],
    );
    const lead = leadRes.rows[0];
    if (!lead) throw new NotFoundError(`Lead ${params.leadId} not found`);
    if (Boolean(lead.opted_out)) {
      throw new PolicyBlockedError(
        "Cannot prepare commercial proposal for an opted-out contact",
        "RECIPIENT_SUPPRESSED",
        403,
      );
    }

    const offerRes = await this.db.query<{
      id: string;
      active_price_cents: number | string;
      active: boolean | number;
    }>(
      "SELECT id, active_price_cents, active FROM commercial_offers WHERE id = $1 AND workspace_id = $2",
      [params.offerId, params.workspaceId],
    );
    const offer = offerRes.rows[0];
    if (!offer || !Boolean(offer.active)) {
      throw new NotFoundError(`Active verified offer ${params.offerId} not found`);
    }

    const id = randomUUID();
    const quotedPriceCents = Number(offer.active_price_cents);
    const nowIso = (params.now ?? new Date()).toISOString();

    await this.db.query(
      `INSERT INTO sales_proposals
        (id, workspace_id, lead_id, offer_id, quoted_price_cents, proposal_summary, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'draft', $7, $8)`,
      [
        id,
        params.workspaceId,
        params.leadId,
        params.offerId,
        quotedPriceCents,
        params.proposalSummary.trim(),
        nowIso,
        nowIso,
      ],
    );

    await this.db.query(
      "UPDATE sales_leads SET stage = 'proposal_prepared', updated_at = $1 WHERE id = $2 AND workspace_id = $3",
      [nowIso, params.leadId, params.workspaceId],
    );

    await this.outbox.enqueue({
      workspaceId: params.workspaceId,
      eventType: "sales.proposal.prepared",
      payload: { proposalId: id, leadId: params.leadId, offerId: params.offerId, quotedPriceCents },
    });

    return { id, quotedPriceCents, status: "draft" };
  }

  /**
   * Section 12: Consent-aware lead stage transition (blocks unsolicited outreach without verified consent).
   */
  public async advanceLeadStage(params: {
    workspaceId: string;
    actorUserId: string;
    leadId: string;
    nextStage: LeadStage;
    now?: Date;
  }): Promise<{ leadId: string; stage: LeadStage }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const res = await this.db.query<{
      id: string;
      consent_verified: boolean | number;
      opted_out: boolean | number;
    }>("SELECT id, consent_verified, opted_out FROM sales_leads WHERE id = $1 AND workspace_id = $2", [
      params.leadId,
      params.workspaceId,
    ]);
    const lead = res.rows[0];
    if (!lead) throw new NotFoundError(`Lead ${params.leadId} not found`);

    if (params.nextStage === "contacted") {
      if (Boolean(lead.opted_out)) {
        throw new PolicyBlockedError(
          "Contact has opted out; outreach strictly blocked",
          "RECIPIENT_SUPPRESSED",
          403,
        );
      }
      if (!Boolean(lead.consent_verified)) {
        throw new PolicyBlockedError(
          "Verified communication consent is required before outreach (no unsolicited spam)",
          "APPROVAL_REQUIRED",
          403,
        );
      }
    }

    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      "UPDATE sales_leads SET stage = $1, updated_at = $2 WHERE id = $3 AND workspace_id = $4",
      [params.nextStage, nowIso, params.leadId, params.workspaceId],
    );
    return { leadId: params.leadId, stage: params.nextStage };
  }
}
