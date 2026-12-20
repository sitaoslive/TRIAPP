import { ConflictError, ValidationError } from "../../errors/app-error.js";
import {
  assertCurrency,
  assertNonEmpty,
  assertNonNegativeMinor,
  cloneRecord,
  sequentialIdGenerator,
  sha256Hex,
  systemClock,
  type EngineClock,
  type IdGenerator,
} from "../revenue-engine/types.js";
import {
  SuppressionList,
  assertCredentialReference,
  assertLegitimateAcquisitionMethod,
  assertNoAbuseConfig,
  describeEmailInfrastructure,
  evaluateOutreachCompliance,
  isEmailAddress,
  normalizeContactKey,
  type ComplianceDecision,
  type ConsentBasis,
  type EmailInfrastructureDescriptor,
  type EmailInfrastructureInput,
  type Jurisdiction,
  type OutreachChannel,
  type SenderIdentity,
  type SoftOptInConditions,
  type SuppressionReason,
} from "./compliance.js";

/**
 * Growth partition G5 (§§17-25) — Trinity Sales Engine + unified CRM.
 *
 * Invariants:
 * - Authorized/first-party leads only: every lead carries provenance,
 *   consent basis, jurisdiction and suppression status. No sensitive
 *   inference, no fabricated personalization (facts need evidence refs).
 * - Outreach is draft-only here. Sending is gated by compliance + explicit
 *   approval + the outbound env flag (default disabled) and is performed,
 *   if ever, by an authorized adapter outside this module — `sent` is
 *   never claimed by this code.
 * - Pipeline is not revenue: recognized revenue stays 0 in this module;
 *   the commerce/payment ledger is authoritative for money received.
 * - One authoritative CRM per business, stable external IDs, dedupe /
 *   conflict / reconciliation, idempotency + origin tags so syncs cannot
 *   loop or duplicate. Sellbird is an adapter where GHL is authoritative.
 * - Missing credentials => honest `not_configured` with setup steps.
 */

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

export type LeadSourceType =
  | "first_party_form"
  | "first_party_purchase"
  | "existing_customer"
  | "event_registration"
  | "referral_with_consent"
  | "partner_authorized"
  | "manual_with_consent";

const LEAD_SOURCES = new Set<string>([
  "first_party_form", "first_party_purchase", "existing_customer",
  "event_registration", "referral_with_consent", "partner_authorized",
  "manual_with_consent",
]);

export interface LeadProvenance {
  sourceType: LeadSourceType;
  /** Where the record came from, e.g. form id / order id / referral ref. */
  sourceRef: string;
  capturedAt: string;
  /** Required for partner_authorized: the authorization covering this use. */
  authorizationRef?: string;
}

export interface LeadConsent {
  basis: ConsentBasis;
  evidenceRef?: string;
  capturedAt?: string;
  /** Channels the consent covers. */
  channels: OutreachChannel[];
}

export interface EvidenceFact {
  claim: string;
  evidenceRef: string;
}

export interface LeadInput {
  businessId: string;
  displayName?: string;
  email?: string;
  phone?: string;
  company?: string;
  jurisdiction: Jurisdiction;
  provenance: LeadProvenance;
  consent: LeadConsent;
  personalizationFacts?: EvidenceFact[];
  /** Rejected if present: sensitive attributes must never be inferred/stored. */
  sensitiveAttributes?: Record<string, unknown>;
  inferredAttributes?: Record<string, unknown>;
  [extra: string]: unknown;
}

export interface LeadRecord {
  id: string;
  businessId: string;
  displayName: string | undefined;
  email: string | undefined;
  phone: string | undefined;
  company: string | undefined;
  jurisdiction: Jurisdiction;
  provenance: LeadProvenance;
  consent: LeadConsent;
  personalizationFacts: EvidenceFact[];
  suppressionStatus: "active" | "suppressed";
  createdAt: string;
}

const SENSITIVE_TERMS = /\b(race|ethnicity|religion|religious|political|health|disability|sexual orientation|pregnan|genetic|biometric|criminal record|union membership)\b/i;

export function assertEvidenceFacts(facts: EvidenceFact[] | undefined, field: string): EvidenceFact[] {
  const out: EvidenceFact[] = [];
  for (const fact of facts ?? []) {
    assertNonEmpty(fact.claim, `${field}.claim`);
    if (!fact.evidenceRef?.trim()) {
      throw new ValidationError(
        `${field}: personalization claim "${fact.claim}" has no evidence reference — fabricated personalization is prohibited`,
      );
    }
    if (SENSITIVE_TERMS.test(fact.claim)) {
      throw new ValidationError(`${field}: sensitive-attribute inference is prohibited ("${fact.claim}")`);
    }
    out.push({ claim: fact.claim.trim(), evidenceRef: fact.evidenceRef.trim() });
  }
  return out;
}

export function validateLeadInput(input: LeadInput): void {
  assertNoAbuseConfig(input, "lead");
  assertNonEmpty(input.businessId, "businessId");
  if (!input.email?.trim() && !input.phone?.trim()) {
    throw new ValidationError("lead requires at least an email or a phone number");
  }
  if (input.email?.trim() && !isEmailAddress(input.email)) {
    throw new ValidationError(`lead email is not a valid address: ${input.email}`);
  }
  if (input.sensitiveAttributes && Object.keys(input.sensitiveAttributes).length > 0) {
    throw new ValidationError("sensitive attributes must not be inferred or stored on leads");
  }
  if (input.inferredAttributes && Object.keys(input.inferredAttributes).length > 0) {
    throw new ValidationError("inferred attributes are prohibited on leads; use evidence-backed facts only");
  }
  const provenance = input.provenance;
  if (!provenance || !LEAD_SOURCES.has(provenance.sourceType)) {
    assertLegitimateAcquisitionMethod(String(provenance?.sourceType ?? ""));
    throw new ValidationError(
      `lead provenance.sourceType must be an authorized/first-party source (${[...LEAD_SOURCES].join(", ")}), got: ${String(provenance?.sourceType)}`,
    );
  }
  assertNonEmpty(provenance.sourceRef, "provenance.sourceRef");
  if (Number.isNaN(new Date(provenance.capturedAt).getTime())) {
    throw new ValidationError("provenance.capturedAt must be a valid ISO timestamp");
  }
  if (provenance.sourceType === "partner_authorized" && !provenance.authorizationRef?.trim()) {
    throw new ValidationError("partner_authorized leads require provenance.authorizationRef covering this use");
  }
  const consent = input.consent;
  if (!consent || consent.basis === "none") {
    throw new ValidationError("lead without a consent basis is rejected: authorized/first-party leads only");
  }
  if (consent.basis === "explicit_opt_in" && !consent.evidenceRef?.trim()) {
    throw new ValidationError("explicit_opt_in consent requires an evidence reference");
  }
  if (!consent.channels || consent.channels.length === 0) {
    throw new ValidationError("consent.channels must list at least one consented channel");
  }
  assertEvidenceFacts(input.personalizationFacts, "personalizationFacts");
}

// ---------------------------------------------------------------------------
// Research, qualification, pipeline, drafts, replies, appointments, proposals
// ---------------------------------------------------------------------------

export type ResearchSourceType =
  | "first_party_interaction"
  | "public_company_website"
  | "public_registry"
  | "referral_provided"
  | "existing_crm_record";

const RESEARCH_SOURCES = new Set<string>([
  "first_party_interaction", "public_company_website", "public_registry",
  "referral_provided", "existing_crm_record",
]);

export interface ResearchRecord {
  id: string;
  leadId: string;
  sourceType: ResearchSourceType;
  sourceRef: string;
  observedAt: string;
  facts: EvidenceFact[];
}

export interface QualificationCriterion {
  criterion: string;
  points: number;
  met: boolean;
  evidenceRef: string;
}

export interface QualificationRecord {
  id: string;
  leadId: string;
  score: number; // 0-100, evidence-weighted
  grade: "qualified" | "nurture" | "unqualified";
  criteria: QualificationCriterion[];
  scoredAt: string;
}

export type OpportunityStage = "discovery" | "qualified" | "proposal" | "negotiation" | "won" | "lost";

export interface OpportunityRecord {
  id: string;
  leadId: string;
  name: string;
  stage: OpportunityStage;
  estimatedValueMinor: number;
  currency: string;
  probabilityBps: number;
}

export interface OutreachDraft {
  id: string;
  leadId: string;
  channel: OutreachChannel;
  subject: string | undefined;
  body: string;
  sender: SenderIdentity;
  personalizationFacts: EvidenceFact[];
  status: "draft";
  createdAt: string;
}

export type ReplyClassification =
  | "unsubscribe"
  | "complaint"
  | "legal"
  | "contract"
  | "negotiation"
  | "interested"
  | "question"
  | "not_interested"
  | "out_of_office"
  | "other";

export interface ReplyOutcome {
  classification: ReplyClassification;
  /** True when a human must handle this reply; automation stops. */
  humanReviewRequired: boolean;
  suppressionApplied: boolean;
  action: string;
}

export interface AppointmentRecord {
  id: string;
  leadId: string;
  startsAt: string;
  endsAt: string;
  status: "proposed" | "confirmed" | "cancelled";
  confirmationEvidenceRef: string | undefined;
}

export type ProposalClaimType = "testimonial" | "result" | "metric" | "capability";

export interface ProposalClaim {
  type: ProposalClaimType;
  text: string;
  evidenceRef?: string;
  /** Testimonials: consent of the named person/company to be quoted. */
  consentRef?: string;
  attribution?: string;
  /** Results/metrics: the period/scope the number covers. */
  scope?: string;
}

const FABRICATED_CLAIM_PATTERNS: readonly RegExp[] = [
  /\bguaranteed\b[^.]*\b(results?|income|revenue|roi|returns?)\b/i,
  /\b\d+\s*x\s+(your|more)\s+(revenue|sales|income)\b/i,
  /#(1|one)\b[^.]*\b(in|for)\b/i,
  /\bbest[- ]in[- ]class\b/i,
  /\btrusted by (thousands|millions|fortune)/i,
];

/** No fabricated testimonials or results: every claim needs its evidence. */
export function validateProposalClaims(claims: ProposalClaim[]): ProposalClaim[] {
  for (const claim of claims) {
    assertNonEmpty(claim.text, "claim.text");
    if (claim.type === "testimonial") {
      if (!claim.evidenceRef?.trim() || !claim.consentRef?.trim() || !claim.attribution?.trim()) {
        throw new ValidationError(
          `testimonial "${claim.text}" requires evidenceRef, consentRef and attribution — fabricated testimonials are prohibited`,
        );
      }
    } else if (claim.type === "result" || claim.type === "metric") {
      if (!claim.evidenceRef?.trim() || !claim.scope?.trim()) {
        throw new ValidationError(
          `${claim.type} claim "${claim.text}" requires an evidenceRef and the period/scope it covers — fabricated results are prohibited`,
        );
      }
    }
    for (const pattern of FABRICATED_CLAIM_PATTERNS) {
      if (pattern.test(claim.text) && !claim.evidenceRef?.trim()) {
        throw new ValidationError(
          `claim "${claim.text}" matches an unsubstantiated marketing pattern and has no evidence reference`,
        );
      }
    }
  }
  return cloneRecord(claims);
}

export interface ProposalRecord {
  id: string;
  leadId: string;
  opportunityId: string | undefined;
  title: string;
  claims: ProposalClaim[];
  priceMinor: number;
  currency: string;
  status: "draft";
}

export interface SendGateInput {
  draftId: string;
  approval?: { approvedBy: string; approvedAt: string; scope: string } | undefined;
  softOptIn?: SoftOptInConditions;
  legitimateInterestAssessmentRef?: string;
  privacyNoticeRef?: string;
  emailInfrastructure?: EmailInfrastructureInput;
  campaignConfig?: Record<string, unknown>;
}

export interface SendGateDecision {
  status: "blocked" | "ready_to_send";
  /** This module never sends; an authorized adapter performs any send. */
  sent: false;
  reasons: string[];
  compliance: ComplianceDecision;
  emailInfrastructure: EmailInfrastructureDescriptor | undefined;
}

export interface SalesEngineOptions {
  businessId: string;
  clock?: EngineClock;
  ids?: IdGenerator;
  suppressionList?: SuppressionList;
  /**
   * Outbound sending gate. Default: the TRINITY_OUTBOUND_ENABLED env flag,
   * which is disabled unless explicitly set to "true".
   */
  outboundEnabled?: boolean;
}

const UNSUBSCRIBE_PATTERNS: readonly RegExp[] = [
  /\bunsubscribe\b/i,
  /\bopt[\s-]?out\b/i,
  /\bremove me\b/i,
  /\bstop (emailing|messaging|contacting|sending)\b/i,
  /^\s*stop\s*[.!]?\s*$/i,
  /\b(darse de baja|darme de baja|cancelar (mi )?suscripci)/i,
  /\bdo not (email|contact|message) me\b/i,
];

export class SalesEngine {
  public readonly businessId: string;
  public readonly suppressionList: SuppressionList;
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;
  private readonly outboundEnabled: boolean;
  private readonly leads = new Map<string, LeadRecord>();
  private readonly research: ResearchRecord[] = [];
  private readonly qualifications: QualificationRecord[] = [];
  private readonly opportunities = new Map<string, OpportunityRecord>();
  private readonly drafts = new Map<string, OutreachDraft>();
  private readonly appointments = new Map<string, AppointmentRecord>();
  private readonly proposals = new Map<string, ProposalRecord>();

  public constructor(options: SalesEngineOptions) {
    this.businessId = assertNonEmpty(options.businessId, "businessId");
    this.clock = options.clock ?? systemClock;
    this.ids = options.ids ?? sequentialIdGenerator();
    this.suppressionList = options.suppressionList ?? new SuppressionList();
    this.outboundEnabled = options.outboundEnabled ?? process.env.TRINITY_OUTBOUND_ENABLED === "true";
  }

  public isOutboundEnabled(): boolean {
    return this.outboundEnabled;
  }

  private nowIso(): string {
    return this.clock.now().toISOString();
  }

  private requireLead(leadId: string): LeadRecord {
    const lead = this.leads.get(leadId);
    if (!lead) throw new ValidationError(`unknown lead: ${leadId}`);
    return lead;
  }

  private contactKeyOf(lead: LeadRecord): string {
    return normalizeContactKey(lead.email ?? lead.phone ?? lead.id);
  }

  private refreshSuppression(lead: LeadRecord): void {
    const suppressed = (["email", "sms", "whatsapp", "voice", "social_dm"] as OutreachChannel[])
      .some((channel) => this.suppressionList.isSuppressed(this.businessId, this.contactKeyOf(lead), channel));
    lead.suppressionStatus = suppressed ? "suppressed" : "active";
  }

  /** Add a lead; duplicates (same normalized email/phone) return the existing record. */
  public addLead(input: LeadInput): { lead: LeadRecord; duplicate: boolean } {
    if (input.businessId !== this.businessId) {
      throw new ValidationError(
        `lead businessId '${input.businessId}' does not match this engine's business '${this.businessId}'; businesses stay isolated`,
      );
    }
    validateLeadInput(input);
    const key = normalizeContactKey(input.email ?? input.phone ?? "");
    for (const existing of this.leads.values()) {
      if (this.contactKeyOf(existing) === key) {
        return { lead: cloneRecord(existing), duplicate: true };
      }
    }
    const lead: LeadRecord = {
      id: this.ids.next("lead"),
      businessId: this.businessId,
      displayName: input.displayName?.trim() || undefined,
      email: input.email?.trim().toLowerCase() || undefined,
      phone: input.phone?.trim() || undefined,
      company: input.company?.trim() || undefined,
      jurisdiction: input.jurisdiction,
      provenance: cloneRecord(input.provenance),
      consent: cloneRecord(input.consent),
      personalizationFacts: assertEvidenceFacts(input.personalizationFacts, "personalizationFacts"),
      suppressionStatus: "active",
      createdAt: this.nowIso(),
    };
    this.refreshSuppression(lead);
    this.leads.set(lead.id, lead);
    return { lead: cloneRecord(lead), duplicate: false };
  }

  public getLead(leadId: string): LeadRecord {
    const lead = this.requireLead(leadId);
    this.refreshSuppression(lead);
    return cloneRecord(lead);
  }

  public suppressLead(leadId: string, reason: SuppressionReason, source: string): LeadRecord {
    const lead = this.requireLead(leadId);
    this.suppressionList.add({
      businessId: this.businessId,
      contactKey: this.contactKeyOf(lead),
      channel: "all",
      reason,
      source,
      recordedAt: this.nowIso(),
    });
    this.refreshSuppression(lead);
    return cloneRecord(lead);
  }

  /** Legitimate prospect research only: first-party or genuinely public sources, evidence-backed. */
  public recordResearch(input: {
    leadId: string;
    sourceType: ResearchSourceType;
    sourceRef: string;
    observedAt: string;
    facts: EvidenceFact[];
    containsPrivatePersonalData?: boolean;
    [extra: string]: unknown;
  }): ResearchRecord {
    assertNoAbuseConfig(input, "research");
    this.requireLead(input.leadId);
    if (!RESEARCH_SOURCES.has(input.sourceType)) {
      assertLegitimateAcquisitionMethod(String(input.sourceType));
      throw new ValidationError(`research sourceType must be legitimate (${[...RESEARCH_SOURCES].join(", ")}), got: ${String(input.sourceType)}`);
    }
    if (input.containsPrivatePersonalData) {
      throw new ValidationError("research containing private personal data is prohibited");
    }
    assertNonEmpty(input.sourceRef, "sourceRef");
    const record: ResearchRecord = {
      id: this.ids.next("research"),
      leadId: input.leadId,
      sourceType: input.sourceType,
      sourceRef: input.sourceRef.trim(),
      observedAt: input.observedAt,
      facts: assertEvidenceFacts(input.facts, "research.facts"),
    };
    this.research.push(record);
    return cloneRecord(record);
  }

  /** Evidence-weighted qualification; every criterion needs its evidence. */
  public qualifyLead(input: { leadId: string; criteria: QualificationCriterion[] }): QualificationRecord {
    this.requireLead(input.leadId);
    if (input.criteria.length === 0) throw new ValidationError("qualification requires at least one criterion");
    let earned = 0;
    let total = 0;
    for (const criterion of input.criteria) {
      assertNonEmpty(criterion.criterion, "criterion");
      if (SENSITIVE_TERMS.test(criterion.criterion)) {
        throw new ValidationError(`qualification on sensitive attributes is prohibited ("${criterion.criterion}")`);
      }
      if (!criterion.evidenceRef?.trim()) {
        throw new ValidationError(`criterion "${criterion.criterion}" has no evidence reference`);
      }
      if (!Number.isFinite(criterion.points) || criterion.points <= 0) {
        throw new ValidationError(`criterion "${criterion.criterion}" points must be > 0`);
      }
      total += criterion.points;
      if (criterion.met) earned += criterion.points;
    }
    const score = Math.round((earned / total) * 100);
    const record: QualificationRecord = {
      id: this.ids.next("qual"),
      leadId: input.leadId,
      score,
      grade: score >= 60 ? "qualified" : score >= 30 ? "nurture" : "unqualified",
      criteria: cloneRecord(input.criteria),
      scoredAt: this.nowIso(),
    };
    this.qualifications.push(record);
    return cloneRecord(record);
  }

  public createOpportunity(input: {
    leadId: string;
    name: string;
    stage?: OpportunityStage;
    estimatedValueMinor: number;
    currency: string;
    probabilityBps: number;
  }): OpportunityRecord {
    this.requireLead(input.leadId);
    assertNonEmpty(input.name, "name");
    assertNonNegativeMinor(input.estimatedValueMinor, "estimatedValueMinor");
    if (!Number.isInteger(input.probabilityBps) || input.probabilityBps < 0 || input.probabilityBps > 10_000) {
      throw new ValidationError("probabilityBps must be an integer in [0, 10000]");
    }
    const opportunity: OpportunityRecord = {
      id: this.ids.next("opp"),
      leadId: input.leadId,
      name: input.name.trim(),
      stage: input.stage ?? "discovery",
      estimatedValueMinor: input.estimatedValueMinor,
      currency: assertCurrency(input.currency),
      probabilityBps: input.probabilityBps,
    };
    this.opportunities.set(opportunity.id, opportunity);
    return cloneRecord(opportunity);
  }

  public setOpportunityStage(opportunityId: string, stage: OpportunityStage): OpportunityRecord {
    const opportunity = this.opportunities.get(opportunityId);
    if (!opportunity) throw new ValidationError(`unknown opportunity: ${opportunityId}`);
    opportunity.stage = stage;
    return cloneRecord(opportunity);
  }

  /**
   * Pipeline summary. Pipeline value — even "won" pipeline — is NOT
   * revenue. Recognized revenue is owned by the payment/commerce ledger
   * and is always reported as 0 here until real payments exist there.
   */
  public pipelineSummary(currency: string): {
    currency: string;
    openPipelineMinor: number;
    weightedPipelineMinor: number;
    wonPipelineMinor: number;
    recognizedRevenueMinor: 0;
    note: string;
  } {
    const code = assertCurrency(currency);
    let open = 0;
    let weighted = 0;
    let won = 0;
    for (const opp of this.opportunities.values()) {
      if (opp.currency !== code) continue;
      if (opp.stage === "won") won += opp.estimatedValueMinor;
      else if (opp.stage !== "lost") {
        open += opp.estimatedValueMinor;
        weighted += Math.round((opp.estimatedValueMinor * opp.probabilityBps) / 10_000);
      }
    }
    return {
      currency: code,
      openPipelineMinor: open,
      weightedPipelineMinor: weighted,
      wonPipelineMinor: won,
      recognizedRevenueMinor: 0,
      note: "pipeline (including won) is not revenue; recognized revenue comes only from the payment/commerce ledger",
    };
  }

  /** Draft-only outreach. A suppressed lead cannot even get a draft. */
  public createOutreachDraft(input: {
    leadId: string;
    channel: OutreachChannel;
    subject?: string;
    body: string;
    sender: SenderIdentity;
    personalizationFacts?: EvidenceFact[];
  }): OutreachDraft {
    const lead = this.requireLead(input.leadId);
    this.refreshSuppression(lead);
    if (lead.suppressionStatus === "suppressed"
      || this.suppressionList.isSuppressed(this.businessId, this.contactKeyOf(lead), input.channel)) {
      throw new ValidationError(`outreach to suppressed lead ${lead.id} is blocked`);
    }
    if (!lead.consent.channels.includes(input.channel)) {
      throw new ValidationError(`lead consent does not cover channel '${input.channel}'`);
    }
    assertNonEmpty(input.body, "body");
    const draft: OutreachDraft = {
      id: this.ids.next("draft"),
      leadId: lead.id,
      channel: input.channel,
      subject: input.subject?.trim() || undefined,
      body: input.body,
      sender: cloneRecord(input.sender),
      personalizationFacts: assertEvidenceFacts(input.personalizationFacts, "personalizationFacts"),
      status: "draft",
      createdAt: this.nowIso(),
    };
    this.drafts.set(draft.id, draft);
    return cloneRecord(draft);
  }

  /**
   * The send gate: compliance + explicit approval + outbound env flag
   * (default disabled) + ready email infrastructure for email. Returns a
   * decision only — this module never sends.
   */
  public evaluateSendGate(input: SendGateInput): SendGateDecision {
    const draft = this.drafts.get(input.draftId);
    if (!draft) throw new ValidationError(`unknown draft: ${input.draftId}`);
    const lead = this.requireLead(draft.leadId);
    this.refreshSuppression(lead);

    const compliance = evaluateOutreachCompliance({
      businessId: this.businessId,
      jurisdiction: lead.jurisdiction,
      channel: draft.channel,
      recipientKey: this.contactKeyOf(lead),
      consentBasis: lead.consent.basis,
      ...(lead.consent.evidenceRef ? { consentEvidenceRef: lead.consent.evidenceRef } : {}),
      ...(input.softOptIn ? { softOptIn: input.softOptIn } : {}),
      ...(input.legitimateInterestAssessmentRef
        ? { legitimateInterestAssessmentRef: input.legitimateInterestAssessmentRef } : {}),
      ...(input.privacyNoticeRef ? { privacyNoticeRef: input.privacyNoticeRef } : {}),
      isCommercial: true,
      sender: draft.sender,
      ...(draft.subject ? { subject: draft.subject } : {}),
      body: draft.body,
      hasUnsubscribeMechanism: /\b(unsubscribe|opt[\s-]?out|stop)\b/i.test(draft.body),
      suppressionList: this.suppressionList,
      ...(input.campaignConfig ? { campaignConfig: input.campaignConfig } : {}),
    });

    const reasons: string[] = [...compliance.failures];
    if (!this.outboundEnabled) {
      reasons.push("outbound sending is disabled (TRINITY_OUTBOUND_ENABLED is not 'true'); drafts only");
    }
    if (!input.approval?.approvedBy?.trim() || !input.approval.scope?.trim()) {
      reasons.push("explicit human approval (approvedBy + scope) is required before any send");
    }
    let emailInfrastructure: EmailInfrastructureDescriptor | undefined;
    if (draft.channel === "email") {
      if (!input.emailInfrastructure) {
        reasons.push("email infrastructure is not_configured: no descriptor supplied");
      } else {
        emailInfrastructure = describeEmailInfrastructure(input.emailInfrastructure);
        if (emailInfrastructure.status !== "ready") {
          reasons.push(`email infrastructure is ${emailInfrastructure.status}: ${emailInfrastructure.issues.join("; ")}`);
        }
      }
    }
    return {
      status: reasons.length === 0 ? "ready_to_send" : "blocked",
      sent: false,
      reasons,
      compliance,
      emailInfrastructure,
    };
  }

  /**
   * Deterministic reply classification. Unsubscribe/opt-out is honored
   * immediately (suppression written before returning). Complaints,
   * contracts, legal matters and negotiation go to a human; automation
   * does not answer them.
   */
  public classifyReply(input: { leadId: string; text: string; channel: OutreachChannel }): ReplyOutcome {
    const lead = this.requireLead(input.leadId);
    const text = input.text.trim();
    assertNonEmpty(text, "text");

    if (UNSUBSCRIBE_PATTERNS.some((p) => p.test(text))) {
      this.suppressLead(lead.id, "unsubscribe", `reply:${input.channel}`);
      return {
        classification: "unsubscribe",
        humanReviewRequired: false,
        suppressionApplied: true,
        action: "suppressed immediately across all channels; no further outreach",
      };
    }
    const human = (classification: ReplyClassification, action: string): ReplyOutcome => ({
      classification, humanReviewRequired: true, suppressionApplied: false, action,
    });
    if (/\b(lawyer|attorney|legal action|sue|lawsuit|gdpr|data protection|regulator|cease and desist|abogado|demanda)\b/i.test(text)) {
      return human("legal", "route to human/legal review; do not auto-reply");
    }
    if (/\b(contract|agreement|terms and conditions|sign(ed|ing)?|nda|contrato)\b/i.test(text)) {
      return human("contract", "route to human review for contract handling; do not auto-reply");
    }
    if (/\b(complaint|complain|spam|reported|fraud|scam|queja|reclamo)\b/i.test(text)) {
      // A spam complaint also suppresses: never contact this person again.
      this.suppressLead(lead.id, "complaint", `reply:${input.channel}`);
      return {
        classification: "complaint",
        humanReviewRequired: true,
        suppressionApplied: true,
        action: "suppressed and routed to human review",
      };
    }
    if (/\b(discount|lower price|too expensive|budget|negotiat|best price|precio|descuento)\b/i.test(text)) {
      return human("negotiation", "route to human for negotiation; no automated price commitments");
    }
    if (/\b(out of office|on vacation|away from|fuera de la oficina)\b/i.test(text)) {
      return { classification: "out_of_office", humanReviewRequired: false, suppressionApplied: false, action: "pause sequence until return date if known" };
    }
    if (/\b(not interested|no thanks|no thank you|no me interesa)\b/i.test(text)) {
      return { classification: "not_interested", humanReviewRequired: false, suppressionApplied: false, action: "close politely; no suppression unless they opt out" };
    }
    if (/\b(interested|tell me more|send (me )?(details|info)|book|schedule|me interesa)\b/i.test(text)) {
      return human("interested", "route to human to continue the conversation");
    }
    if (text.includes("?")) {
      return human("question", "route to human to answer");
    }
    return { classification: "other", humanReviewRequired: true, suppressionApplied: false, action: "route to human review" };
  }

  /** Appointments count only when the lead actually confirmed. */
  public scheduleAppointment(input: {
    leadId: string;
    startsAt: string;
    endsAt: string;
    confirmedByLead: boolean;
    confirmationEvidenceRef?: string;
  }): AppointmentRecord {
    this.requireLead(input.leadId);
    const start = new Date(input.startsAt);
    const end = new Date(input.endsAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      throw new ValidationError("appointment requires valid startsAt < endsAt");
    }
    if (input.confirmedByLead && !input.confirmationEvidenceRef?.trim()) {
      throw new ValidationError("a confirmed appointment requires confirmation evidence (booking ref / lead reply)");
    }
    const appointment: AppointmentRecord = {
      id: this.ids.next("appt"),
      leadId: input.leadId,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      status: input.confirmedByLead ? "confirmed" : "proposed",
      confirmationEvidenceRef: input.confirmationEvidenceRef?.trim() || undefined,
    };
    this.appointments.set(appointment.id, appointment);
    return cloneRecord(appointment);
  }

  public countConfirmedAppointments(): number {
    return [...this.appointments.values()].filter((a) => a.status === "confirmed").length;
  }

  public createProposal(input: {
    leadId: string;
    opportunityId?: string;
    title: string;
    claims: ProposalClaim[];
    priceMinor: number;
    currency: string;
  }): ProposalRecord {
    this.requireLead(input.leadId);
    assertNonEmpty(input.title, "title");
    assertNonNegativeMinor(input.priceMinor, "priceMinor");
    const proposal: ProposalRecord = {
      id: this.ids.next("proposal"),
      leadId: input.leadId,
      opportunityId: input.opportunityId,
      title: input.title.trim(),
      claims: validateProposalClaims(input.claims),
      priceMinor: input.priceMinor,
      currency: assertCurrency(input.currency),
      status: "draft",
    };
    this.proposals.set(proposal.id, proposal);
    return cloneRecord(proposal);
  }
}

// ---------------------------------------------------------------------------
// Unified CRM: one authoritative system per business, no loops/dupes
// ---------------------------------------------------------------------------

export type CrmSystem = "ghl" | "sellbird" | "triapp_native";

export interface BusinessCrmRegistration {
  businessId: string;
  authoritativeSystem: CrmSystem;
  externalAccountRef: string | undefined;
  /** Adapters that may feed the authoritative CRM but never own records. */
  adapterSystems: CrmSystem[];
}

export interface CrmContactInput {
  businessId: string;
  /** Stable ID in the authoritative CRM, when known. */
  externalId?: string;
  email?: string;
  phone?: string;
  displayName?: string;
  originSystem: CrmSystem;
  idempotencyKey: string;
}

export interface CrmContactRecord {
  id: string;
  businessId: string;
  externalId: string | undefined;
  email: string | undefined;
  phone: string | undefined;
  displayName: string | undefined;
  originSystem: CrmSystem;
  version: number;
}

export interface CrmConflict {
  id: string;
  businessId: string;
  reason: string;
  existingContactId: string;
  incoming: CrmContactInput;
  status: "pending" | "resolved_keep_existing" | "resolved_accept_incoming";
  resolvedBy: string | undefined;
}

export interface GhlIntegrationInput {
  businessId: string;
  /** Account label, e.g. the authorized GHL account for this business. */
  accountLabel?: string;
  /** Businesses/locations this integration is authorized to touch. */
  authorizedBusinessIds: string[];
  locationId?: string;
  credentialRef?: string;
  /** Business-specific field/stage mapping reference. */
  mappingRef?: string;
}

export interface GhlIntegrationDescriptor {
  businessId: string;
  status: "ready" | "not_configured" | "blocked";
  issues: string[];
  setupInstructions: string[];
  officialApi: {
    baseUrl: string;
    versionHeader: string;
    endpoints: string[];
    auth: string;
  };
  syncPolicy: string;
}

const GHL_OFFICIAL_API = {
  baseUrl: "https://services.leadconnectorhq.com",
  versionHeader: "2021-07-28",
  endpoints: [
    "POST /contacts/upsert",
    "GET /contacts/{id}",
    "GET /contacts/?locationId=&query=",
    "POST /opportunities/",
    "PUT /opportunities/{id}",
    "GET /opportunities/pipelines?locationId=",
  ],
  auth: "scoped credential by reference only; never a raw key in code or config",
} as const;

export class UnifiedCrmRegistry {
  private readonly registrations = new Map<string, BusinessCrmRegistration>();
  private readonly contacts = new Map<string, CrmContactRecord>();
  private readonly conflicts = new Map<string, CrmConflict>();
  private readonly idempotency = new Map<string, { payloadHash: string; contactId: string }>();
  private readonly syncKeys = new Set<string>();
  private readonly ids: IdGenerator;

  public constructor(ids: IdGenerator = sequentialIdGenerator()) {
    this.ids = ids;
  }

  /**
   * One authoritative CRM per business. Where GHL is authoritative,
   * Sellbird may only be an adapter feeding it — never a second owner.
   */
  public registerBusinessCrm(input: {
    businessId: string;
    authoritativeSystem: CrmSystem;
    externalAccountRef?: string;
    adapterSystems?: CrmSystem[];
  }): BusinessCrmRegistration {
    assertNonEmpty(input.businessId, "businessId");
    const adapters = input.adapterSystems ?? [];
    if (adapters.includes(input.authoritativeSystem)) {
      throw new ValidationError("the authoritative CRM cannot also be listed as an adapter");
    }
    const existing = this.registrations.get(input.businessId);
    if (existing) {
      if (existing.authoritativeSystem !== input.authoritativeSystem) {
        throw new ConflictError(
          `business '${input.businessId}' already has authoritative CRM '${existing.authoritativeSystem}'; '${input.authoritativeSystem}' may only be an adapter`,
        );
      }
      return cloneRecord(existing);
    }
    const registration: BusinessCrmRegistration = {
      businessId: input.businessId,
      authoritativeSystem: input.authoritativeSystem,
      externalAccountRef: input.externalAccountRef?.trim() || undefined,
      adapterSystems: [...adapters],
    };
    this.registrations.set(input.businessId, registration);
    return cloneRecord(registration);
  }

  public registrationFor(businessId: string): BusinessCrmRegistration | undefined {
    const registration = this.registrations.get(businessId);
    return registration ? cloneRecord(registration) : undefined;
  }

  /** Sellbird descriptor: adapter-only wherever another CRM is authoritative. */
  public describeSellbirdAdapter(businessId: string): {
    businessId: string;
    role: "adapter_only" | "authoritative" | "not_configured";
    detail: string;
  } {
    const registration = this.registrations.get(businessId);
    if (!registration) {
      return { businessId, role: "not_configured", detail: "no CRM registered for this business yet; register the authoritative CRM first" };
    }
    if (registration.authoritativeSystem === "sellbird") {
      return { businessId, role: "authoritative", detail: "Sellbird is the authoritative CRM for this business" };
    }
    return {
      businessId,
      role: "adapter_only",
      detail: `${registration.authoritativeSystem} is authoritative for this business; Sellbird may only feed it as an adapter (no second source of truth, outbound stays gated)`,
    };
  }

  /**
   * GHL descriptor for one business. The shared GHL account (Alpha Vision)
   * is touched only inside the authorized scope for that business, with
   * business-specific mappings. Missing pieces => not_configured.
   */
  public describeGhlIntegration(input: GhlIntegrationInput): GhlIntegrationDescriptor {
    const issues: string[] = [];
    const setup: string[] = [];
    let blocked = false;
    if (!input.authorizedBusinessIds.includes(input.businessId)) {
      blocked = true;
      issues.push(
        `business '${input.businessId}' is outside the authorized GHL scope [${input.authorizedBusinessIds.join(", ")}]${input.accountLabel ? ` for account '${input.accountLabel}'` : ""}; refusing to touch it`,
      );
    }
    if (input.credentialRef !== undefined) assertCredentialReference(input.credentialRef, "credentialRef");
    if (!input.locationId?.trim()) {
      issues.push("GHL locationId is not configured for this business");
      setup.push("Set the business-specific GHL locationId from the authorized account.");
    }
    if (!input.credentialRef) {
      issues.push("GHL credential reference is not configured");
      setup.push("Store a scoped GHL credential in the vault and pass its reference (vault:…).");
    }
    if (!input.mappingRef?.trim()) {
      issues.push("business-specific field/stage mapping is not configured");
      setup.push("Define this business's pipeline/stage/field mapping before syncing; never reuse another business's mapping.");
    }
    return {
      businessId: input.businessId,
      status: blocked ? "blocked" : issues.length > 0 ? "not_configured" : "ready",
      issues,
      setupInstructions: setup,
      officialApi: { ...GHL_OFFICIAL_API, endpoints: [...GHL_OFFICIAL_API.endpoints] },
      syncPolicy: "idempotency keys + origin tags on every write; echoes of our own writes are dropped, so syncs cannot loop or duplicate",
    };
  }

  private findContact(businessId: string, input: CrmContactInput): CrmContactRecord | undefined {
    const emailKey = input.email ? normalizeContactKey(input.email) : undefined;
    const phoneKey = input.phone ? normalizeContactKey(input.phone) : undefined;
    for (const contact of this.contacts.values()) {
      if (contact.businessId !== businessId) continue;
      if (input.externalId && contact.externalId === input.externalId) return contact;
      if (emailKey && contact.email && normalizeContactKey(contact.email) === emailKey) return contact;
      if (phoneKey && contact.phone && normalizeContactKey(contact.phone) === phoneKey) return contact;
    }
    return undefined;
  }

  /**
   * Upsert with dedupe + conflict detection. Same idempotency key + same
   * payload replays the original result; conflicting identities become a
   * reconciliation item instead of silently overwriting.
   */
  public upsertContact(input: CrmContactInput): {
    contact: CrmContactRecord | undefined;
    duplicate: boolean;
    conflict: CrmConflict | undefined;
  } {
    assertNonEmpty(input.businessId, "businessId");
    assertNonEmpty(input.idempotencyKey, "idempotencyKey");
    if (!input.email?.trim() && !input.phone?.trim() && !input.externalId?.trim()) {
      throw new ValidationError("CRM contact requires an externalId, email or phone");
    }
    const registration = this.registrations.get(input.businessId);
    if (!registration) {
      throw new ValidationError(`no authoritative CRM registered for business '${input.businessId}' (not_configured)`);
    }
    if (input.originSystem !== registration.authoritativeSystem
      && !registration.adapterSystems.includes(input.originSystem)) {
      throw new ValidationError(
        `origin system '${input.originSystem}' is neither the authoritative CRM ('${registration.authoritativeSystem}') nor a registered adapter for '${input.businessId}'`,
      );
    }
    const payloadHash = sha256Hex(JSON.stringify({
      businessId: input.businessId,
      externalId: input.externalId ?? null,
      email: input.email?.trim().toLowerCase() ?? null,
      phone: input.phone?.trim() ?? null,
      displayName: input.displayName?.trim() ?? null,
    }));
    const prior = this.idempotency.get(input.idempotencyKey);
    if (prior) {
      if (prior.payloadHash !== payloadHash) {
        throw new ConflictError(`idempotency key '${input.idempotencyKey}' was already used with a different payload`);
      }
      const contact = this.contacts.get(prior.contactId);
      return { contact: contact ? cloneRecord(contact) : undefined, duplicate: true, conflict: undefined };
    }

    const existing = this.findContact(input.businessId, input);
    if (existing) {
      const externalIdClash = Boolean(input.externalId && existing.externalId && input.externalId !== existing.externalId);
      const emailClash = Boolean(input.email && existing.email
        && normalizeContactKey(input.email) !== normalizeContactKey(existing.email)
        && input.externalId && existing.externalId === input.externalId);
      if (externalIdClash || emailClash) {
        const conflict: CrmConflict = {
          id: this.ids.next("conflict"),
          businessId: input.businessId,
          reason: externalIdClash
            ? `same person matches existing contact ${existing.id} but externalId differs (${existing.externalId} vs ${input.externalId})`
            : `externalId ${input.externalId} already belongs to ${existing.email}, incoming email is ${input.email}`,
          existingContactId: existing.id,
          incoming: cloneRecord(input),
          status: "pending",
          resolvedBy: undefined,
        };
        this.conflicts.set(conflict.id, conflict);
        return { contact: cloneRecord(existing), duplicate: false, conflict: cloneRecord(conflict) };
      }
      // Same identity: merge missing fields only, bump version on change.
      let changed = false;
      if (!existing.externalId && input.externalId) { existing.externalId = input.externalId; changed = true; }
      if (!existing.email && input.email) { existing.email = input.email.trim().toLowerCase(); changed = true; }
      if (!existing.phone && input.phone) { existing.phone = input.phone.trim(); changed = true; }
      if (!existing.displayName && input.displayName) { existing.displayName = input.displayName.trim(); changed = true; }
      if (changed) existing.version += 1;
      this.idempotency.set(input.idempotencyKey, { payloadHash, contactId: existing.id });
      return { contact: cloneRecord(existing), duplicate: !changed, conflict: undefined };
    }

    const contact: CrmContactRecord = {
      id: this.ids.next("crm"),
      businessId: input.businessId,
      externalId: input.externalId?.trim() || undefined,
      email: input.email?.trim().toLowerCase() || undefined,
      phone: input.phone?.trim() || undefined,
      displayName: input.displayName?.trim() || undefined,
      originSystem: input.originSystem,
      version: 1,
    };
    this.contacts.set(contact.id, contact);
    this.idempotency.set(input.idempotencyKey, { payloadHash, contactId: contact.id });
    return { contact: cloneRecord(contact), duplicate: false, conflict: undefined };
  }

  public reconcileConflict(
    conflictId: string,
    resolution: "keep_existing" | "accept_incoming",
    resolvedBy: string,
  ): CrmConflict {
    const conflict = this.conflicts.get(conflictId);
    if (!conflict) throw new ValidationError(`unknown conflict: ${conflictId}`);
    if (conflict.status !== "pending") throw new ConflictError(`conflict ${conflictId} is already ${conflict.status}`);
    assertNonEmpty(resolvedBy, "resolvedBy");
    if (resolution === "accept_incoming") {
      const existing = this.contacts.get(conflict.existingContactId);
      if (existing) {
        if (conflict.incoming.externalId) existing.externalId = conflict.incoming.externalId;
        if (conflict.incoming.email) existing.email = conflict.incoming.email.trim().toLowerCase();
        if (conflict.incoming.phone) existing.phone = conflict.incoming.phone.trim();
        if (conflict.incoming.displayName) existing.displayName = conflict.incoming.displayName.trim();
        existing.version += 1;
      }
    }
    conflict.status = resolution === "keep_existing" ? "resolved_keep_existing" : "resolved_accept_incoming";
    conflict.resolvedBy = resolvedBy;
    return cloneRecord(conflict);
  }

  public listConflicts(businessId?: string): CrmConflict[] {
    return cloneRecord([...this.conflicts.values()].filter((c) => !businessId || c.businessId === businessId));
  }

  /**
   * Plan one sync operation. Origin tags + idempotency keys prevent loops:
   * an event that originated from the target system (our own echo coming
   * back) is dropped, and a repeated key is a no-op duplicate.
   */
  public planSync(input: {
    businessId: string;
    direction: "to_authoritative" | "from_authoritative";
    /** System the change originally came from, e.g. "ghl", "sellbird", "triapp_sync". */
    originTag: string;
    idempotencyKey: string;
    entityExternalId: string;
  }): { action: "apply" | "duplicate_noop" | "loop_prevented"; reason: string } {
    assertNonEmpty(input.originTag, "originTag");
    assertNonEmpty(input.idempotencyKey, "idempotencyKey");
    assertNonEmpty(input.entityExternalId, "entityExternalId");
    const registration = this.registrations.get(input.businessId);
    if (!registration) {
      throw new ValidationError(`no authoritative CRM registered for business '${input.businessId}' (not_configured)`);
    }
    const authoritative = registration.authoritativeSystem;
    // Echo detection: writing TO the authoritative CRM a change that
    // originated there (or from our own sync tag) would loop forever.
    if (input.direction === "to_authoritative"
      && (input.originTag === authoritative || input.originTag === "triapp_sync")) {
      return {
        action: "loop_prevented",
        reason: `change originated from '${input.originTag}'; writing it back to authoritative '${authoritative}' would create a sync loop`,
      };
    }
    if (input.direction === "from_authoritative" && input.originTag === "triapp_sync") {
      return {
        action: "loop_prevented",
        reason: "event is the echo of our own sync write (origin triapp_sync); dropped",
      };
    }
    if (this.syncKeys.has(input.idempotencyKey)) {
      return { action: "duplicate_noop", reason: `idempotency key '${input.idempotencyKey}' already applied` };
    }
    this.syncKeys.add(input.idempotencyKey);
    return { action: "apply", reason: "new change with origin tag and idempotency key recorded" };
  }
}
