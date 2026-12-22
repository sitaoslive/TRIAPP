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
  assertLegitimateAcquisitionMethod,
  assertNoAbuseConfig,
  evaluateOutreachCompliance,
  isEmailAddress,
  normalizeContactKey,
  regimeForJurisdiction,
  type ComplianceDecision,
  type ConsentBasis,
  type Jurisdiction,
  type OutreachChannel,
  type SenderIdentity,
  type SoftOptInConditions,
  type SuppressionReason,
} from "../growth/compliance.js";
import {
  assertEvidenceFacts,
  validateProposalClaims,
  type EvidenceFact,
  type ProposalClaim,
} from "../growth/sales.js";
import {
  SELLBIRD_LICENSE_REVIEW_STATUS,
  SELLBIRD_OUTBOUND_ENABLED,
  validateSellbirdOutboundConfig,
} from "../growth/upstreams.js";

/**
 * TRINITY VENTURES partition C (§§25-31) — acquisition: ACA skills registry,
 * provider abstraction (ACA / Sellbird / GHL), outreach compliance gate,
 * buying signals, inbound funnel, ICP scoring, reply classification and
 * sales-enablement drafts.
 *
 * Deterministic sandbox logic only: no network, no sending, no hardcoded
 * provider endpoints. Reuses growth/compliance.ts (suppression, consent,
 * sender, anti-abuse) and growth/sales.ts (evidence facts, proposal claims)
 * instead of duplicating them. Sellbird posture is referenced from
 * growth/upstreams.ts (awaiting_license_review, outbound disabled) — its
 * registry is not duplicated here. GHL is the authoritative CRM; ACA and
 * Sellbird are execution/adapter providers at most, one per campaign.
 * Outbound is disabled by default and this module can never send: `sent`
 * is always false and any future send belongs to an authorized adapter
 * outside this module. Pipeline/funnel progress is not revenue.
 */

// ---------------------------------------------------------------------------
// §25 ACA skills registry: exactly 27 verified skills
// ---------------------------------------------------------------------------

export type AcaSkillTrack =
  | "strategy"
  | "audience"
  | "outreach"
  | "deliverability"
  | "content"
  | "operations";

export type VenturesOwner = "APEX" | "HERMES" | "NEXUS";

/**
 * Permission scope per skill. Nothing here grants sending: outreach skills
 * are draft/approval-gated with outbound disabled until every gate in
 * evaluateVenturesOutreachGate passes and an authorized adapter exists.
 */
export type AcaPermissionScope =
  | "read_only"
  | "draft_only"
  | "approval_gated"
  | "outbound_disabled";

export interface AcaSkill {
  id: string;
  track: AcaSkillTrack;
  owner: VenturesOwner;
  permissionScope: AcaPermissionScope;
  /** What the skill may produce in this sandbox (never a live send). */
  output: string;
}

function skill(
  id: string,
  track: AcaSkillTrack,
  owner: VenturesOwner,
  permissionScope: AcaPermissionScope,
  output: string,
): AcaSkill {
  return { id, track, owner, permissionScope, output };
}

/**
 * Exactly the 27 verified ACA skills, mapped Strategy 5 / Audience 6 /
 * Outreach 5 / Deliverability 5 / Content 1 / Operations 5. The ACA site
 * lists 30 commands; 3 are absent from the verified registry and are NOT
 * invented here (see ACA_SITE_COMMAND_COUNT / ACA_ABSENT_COMMAND_COUNT).
 */
export const ACA_SKILLS: readonly AcaSkill[] = [
  // Strategy (5)
  skill("kickoff", "strategy", "APEX", "draft_only", "campaign kickoff brief draft"),
  skill("icp-onboarding", "strategy", "APEX", "draft_only", "ICP definition draft from verified inputs"),
  skill("lead-magnet-brainstorm", "strategy", "HERMES", "draft_only", "lead-magnet concept drafts"),
  skill("campaign-strategy", "strategy", "APEX", "approval_gated", "campaign strategy draft requiring owner approval"),
  skill("campaign-copywriting", "strategy", "HERMES", "draft_only", "campaign copy drafts, truth-checked before use"),
  // Audience (6)
  skill("find-leads", "audience", "HERMES", "read_only", "authorized/first-party lead candidates with provenance"),
  skill("lead-quality", "audience", "HERMES", "read_only", "lead quality assessment from evidence"),
  skill("local-business-leads", "audience", "HERMES", "read_only", "public local-business listings as hypotheses"),
  skill("lookalike-leads", "audience", "HERMES", "read_only", "lookalike criteria from verified customer traits only"),
  skill("domain-list-builder", "audience", "NEXUS", "draft_only", "domain list draft; no harvested personal data"),
  skill("competitor-engagers", "audience", "HERMES", "read_only", "public engagement signals as hypotheses"),
  // Outreach (5) — drafting/planning only; sending stays disabled
  skill("launch-outreach", "outreach", "APEX", "outbound_disabled", "launch plan draft; cannot send while outbound is disabled"),
  skill("email-sequence-manager", "outreach", "NEXUS", "outbound_disabled", "sequence draft with duplicate-sequence prevention"),
  skill("personalization-pattern", "outreach", "HERMES", "draft_only", "personalization patterns from evidence-backed facts only"),
  skill("copy-variants", "outreach", "HERMES", "draft_only", "copy variant drafts"),
  skill("copy-spam-checker", "outreach", "HERMES", "read_only", "spam/deception check report on draft copy"),
  // Deliverability (5)
  skill("sender-health", "deliverability", "NEXUS", "read_only", "sender health report"),
  skill("email-deliverability-audit", "deliverability", "NEXUS", "read_only", "deliverability audit report"),
  skill("deliverability-test", "deliverability", "NEXUS", "approval_gated", "deliverability test plan requiring approval"),
  skill("deliverability-incident-response", "deliverability", "NEXUS", "approval_gated", "incident response plan; pausing is always allowed"),
  skill("email-infra-readiness", "deliverability", "NEXUS", "read_only", "email infrastructure readiness descriptor"),
  // Content (1)
  skill("content-week", "content", "HERMES", "draft_only", "weekly content plan drafts"),
  // Operations (5)
  skill("pipeline-status", "operations", "NEXUS", "read_only", "pipeline status report (pipeline is not revenue)"),
  skill("weekly-rhythm", "operations", "APEX", "draft_only", "weekly operating rhythm draft"),
  skill("positive-reply-scoring", "operations", "HERMES", "read_only", "reply classification and positive-reply score"),
  skill("experiment-design", "operations", "APEX", "approval_gated", "experiment design draft requiring approval"),
  skill("auto-research", "operations", "HERMES", "read_only", "public-source research brief with evidence refs"),
];

export const ACA_SITE_COMMAND_COUNT = 30;
export const ACA_ABSENT_COMMAND_COUNT = 3;
export const ACA_REGISTRY_NOTE =
  "ACA site lists 30 commands; exactly 27 skills are verified in ACA_SKILLS and 3 listed commands are absent from the verified registry. Absent commands are not invented, aliased or executed.";

export function acaSkill(id: string): AcaSkill {
  const found = ACA_SKILLS.find((s) => s.id === id.trim().toLowerCase());
  if (!found) {
    throw new ValidationError(
      `unknown ACA skill '${id}': only the 27 verified skills in ACA_SKILLS exist here (site lists ${ACA_SITE_COMMAND_COUNT} commands, ${ACA_ABSENT_COMMAND_COUNT} absent and not invented)`,
    );
  }
  return cloneRecord(found);
}

export function acaSkillsByTrack(track: AcaSkillTrack): AcaSkill[] {
  return cloneRecord(ACA_SKILLS.filter((s) => s.track === track));
}

// ---------------------------------------------------------------------------
// ACA platform posture (FSL) + disabled MCP adapter interface
// ---------------------------------------------------------------------------

export interface AcaPlatformPosture {
  license: "FSL-1.1-ALv2";
  internalUseAllowed: true;
  agencyClientWorkAllowed: true;
  competingResaleProhibited: true;
  vendoringProhibited: true;
  mcpSchemasPublic: false;
  adapterStatus: "disabled";
  note: string;
}

export const ACA_PLATFORM_POSTURE: AcaPlatformPosture = {
  license: "FSL-1.1-ALv2",
  internalUseAllowed: true,
  agencyClientWorkAllowed: true,
  competingResaleProhibited: true,
  vendoringProhibited: true,
  mcpSchemasPublic: false,
  adapterStatus: "disabled",
  note: "ACA platform is FSL-1.1-ALv2: internal and agency/client use allowed, competing resale and vendoring as a competing service prohibited. ACA skills are MIT; the platform is not. MCP schemas are not public, so the adapter interface below stays disabled with no hardcoded endpoints until schemas and authorization are verified.",
};

/**
 * Adapter interface only. MCP schemas are not public, so there is no
 * endpoint, credential or transport here and every call fails closed.
 * A future adapter must be supplied by an authorized integration layer
 * after schema verification; it must still pass the outreach gate.
 */
export interface AcaMcpAdapter {
  readonly status: "disabled";
  invoke(skillId: string, input: Record<string, unknown>): never;
}

export const DISABLED_ACA_MCP_ADAPTER: AcaMcpAdapter = {
  status: "disabled",
  invoke(skillId: string): never {
    acaSkill(skillId); // unknown/absent commands are rejected first
    throw new ValidationError(
      `ACA MCP adapter is disabled: MCP schemas are not public and no endpoint is hardcoded; skill '${skillId}' can only run as local sandbox logic`,
    );
  },
};

/** Reject any attempt to use ACA as a competing resale / vendored service. */
export function assertAcaUseAllowed(use: {
  purpose: "internal" | "agency_client" | "competing_resale" | "vendored_service";
}): { allowed: true; posture: AcaPlatformPosture } {
  if (use.purpose === "competing_resale" || use.purpose === "vendored_service") {
    throw new ValidationError(
      `ACA FSL-1.1-ALv2 prohibits '${use.purpose}': internal and agency/client use only, no competing resale or vendoring`,
    );
  }
  return { allowed: true, posture: cloneRecord(ACA_PLATFORM_POSTURE) };
}

// ---------------------------------------------------------------------------
// §26-28 Provider abstraction: ACA / Sellbird / GHL
// ---------------------------------------------------------------------------

export type AcquisitionProvider = "aca" | "sellbird" | "ghl";
export const ACQUISITION_PROVIDERS: readonly AcquisitionProvider[] = ["aca", "sellbird", "ghl"];

/** GHL is the authoritative CRM. ACA/Sellbird never own CRM records. */
export const AUTHORITATIVE_CRM = "ghl" as const satisfies AcquisitionProvider;

export interface ProviderPosture {
  provider: AcquisitionProvider;
  role: "authoritative_crm" | "execution_adapter";
  status: "authoritative" | "disabled" | typeof SELLBIRD_LICENSE_REVIEW_STATUS;
  outboundEnabled: false;
  detail: string;
}

export function providerPosture(provider: AcquisitionProvider): ProviderPosture {
  switch (provider) {
    case "ghl":
      return {
        provider, role: "authoritative_crm", status: "authoritative", outboundEnabled: false,
        detail: "GHL is the authoritative CRM for supported commercial records; outbound still requires the compliance gate and explicit authorization",
      };
    case "aca":
      return {
        provider, role: "execution_adapter", status: "disabled", outboundEnabled: false,
        detail: "ACA adapter disabled: FSL platform posture applies and MCP schemas are not public; no hardcoded endpoints",
      };
    case "sellbird":
      return {
        provider, role: "execution_adapter", status: SELLBIRD_LICENSE_REVIEW_STATUS, outboundEnabled: false,
        detail: `Sellbird is ${SELLBIRD_LICENSE_REVIEW_STATUS} (AGPL-3.0-only, see growth/upstreams.ts) with outbound disabled; it may only ever be an adapter feeding GHL, never a second CRM owner`,
      };
  }
}

/** Normalize an email for dedupe: trim, lowercase, strip +tag. */
export function normalizeAcquisitionEmail(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (!isEmailAddress(trimmed)) throw new ValidationError(`not a valid email address: ${value}`);
  const [local, domain] = trimmed.split("@") as [string, string];
  return `${local.split("+")[0]}@${domain}`;
}

export function emailDomain(value: string): string {
  return normalizeAcquisitionEmail(value).split("@")[1] as string;
}

export interface AcquisitionContact {
  id: string;
  businessId: string;
  email: string; // normalized
  domain: string;
  /** Stable external IDs per provider; once set they cannot be remapped. */
  externalIds: Partial<Record<AcquisitionProvider, string>>;
  suppressed: boolean;
  createdAt: string;
}

export interface CampaignRegistration {
  id: string;
  businessId: string;
  name: string;
  authoritativeCrm: "ghl";
  /** Exactly one execution provider per campaign, enforced. */
  executionProvider: AcquisitionProvider;
  status: "draft" | "blocked_provider_posture";
  outboundEnabled: false;
}

export interface SequenceEnrollment {
  id: string;
  businessId: string;
  campaignId: string;
  contactId: string;
  provider: AcquisitionProvider;
  status: "active" | "completed" | "stopped_opt_out";
  enrolledAt: string;
}

export interface SuppressionSyncRecord {
  contactKey: string;
  businessId: string;
  sourceProvider: AcquisitionProvider | "manual" | "reply";
  syncedTo: AcquisitionProvider[];
  reason: SuppressionReason;
  permanent: true;
  recordedAt: string;
}

export type ProviderEventType =
  | "reply" | "opt_out" | "unsubscribe" | "complaint" | "hard_bounce"
  | "delivered" | "appointment" | "stage_change";

export interface ProviderEvent {
  /** Provider event id; reconciliation is idempotent on this id. */
  id: string;
  businessId: string;
  provider: AcquisitionProvider;
  type: ProviderEventType;
  contactEmail: string;
  occurredAt: string;
  payload?: Record<string, unknown>;
}

export interface AcquisitionCoordinatorOptions {
  clock?: EngineClock;
  ids?: IdGenerator;
  suppressionList?: SuppressionList;
}

/**
 * Coordinates ACA/Sellbird/GHL without duplicating any provider registry:
 * one execution provider per campaign, stable external IDs, contact dedupe
 * by normalized email (domain tracked), duplicate-sequence prevention
 * across providers, suppression/opt-out sync across providers, and
 * idempotent event reconciliation. Nothing here sends or calls a network.
 */
export class AcquisitionProviderCoordinator {
  public readonly suppressionList: SuppressionList;
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;
  private readonly contacts = new Map<string, AcquisitionContact>();
  private readonly campaigns = new Map<string, CampaignRegistration>();
  private readonly enrollments: SequenceEnrollment[] = [];
  private readonly suppressionSyncs: SuppressionSyncRecord[] = [];
  private readonly reconciledEvents = new Map<string, string>(); // eventId -> payload hash
  private readonly permanentOptOuts = new Set<string>(); // businessId|normalizedEmail

  public constructor(options: AcquisitionCoordinatorOptions = {}) {
    this.clock = options.clock ?? systemClock;
    this.ids = options.ids ?? sequentialIdGenerator();
    this.suppressionList = options.suppressionList ?? new SuppressionList();
  }

  private nowIso(): string {
    return this.clock.now().toISOString();
  }

  private optOutKey(businessId: string, email: string): string {
    return `${businessId}|${normalizeAcquisitionEmail(email)}`;
  }

  /**
   * Register a campaign. GHL must be the authoritative CRM and exactly one
   * execution provider is bound; rebinding to a different provider (or a
   * second provider) is a conflict. ACA/Sellbird campaigns register as
   * blocked_provider_posture drafts — they cannot execute today.
   */
  public registerCampaign(input: {
    id: string;
    businessId: string;
    name: string;
    authoritativeCrm: AcquisitionProvider;
    executionProvider: AcquisitionProvider;
    campaignConfig?: Record<string, unknown>;
  }): { campaign: CampaignRegistration; duplicate: boolean } {
    if (input.campaignConfig) assertNoAbuseConfig(input.campaignConfig, "campaignConfig");
    assertNonEmpty(input.id, "campaign.id");
    assertNonEmpty(input.businessId, "businessId");
    assertNonEmpty(input.name, "campaign.name");
    if (input.authoritativeCrm !== AUTHORITATIVE_CRM) {
      throw new ValidationError(
        `GHL is the authoritative CRM; '${input.authoritativeCrm}' cannot be authoritative (ACA/Sellbird are execution adapters at most)`,
      );
    }
    if (!ACQUISITION_PROVIDERS.includes(input.executionProvider)) {
      throw new ValidationError(`unknown execution provider: ${String(input.executionProvider)}`);
    }
    if (input.executionProvider === "sellbird") {
      // Reference the existing posture; do not duplicate its registry.
      validateSellbirdOutboundConfig({
        outboundEnabled: SELLBIRD_OUTBOUND_ENABLED,
        licenseReviewCompleted: false,
        ownerApproved: false,
        consentAndSuppressionVerified: false,
      });
    }
    const existing = this.campaigns.get(input.id);
    if (existing) {
      if (existing.executionProvider !== input.executionProvider
        || existing.businessId !== input.businessId) {
        throw new ConflictError(
          `campaign '${input.id}' is already bound to execution provider '${existing.executionProvider}' for business '${existing.businessId}'; one execution provider per campaign is enforced`,
        );
      }
      return { campaign: cloneRecord(existing), duplicate: true };
    }
    const campaign: CampaignRegistration = {
      id: input.id,
      businessId: input.businessId,
      name: input.name.trim(),
      authoritativeCrm: "ghl",
      executionProvider: input.executionProvider,
      status: input.executionProvider === "ghl" ? "draft" : "blocked_provider_posture",
      outboundEnabled: false,
    };
    this.campaigns.set(campaign.id, campaign);
    return { campaign: cloneRecord(campaign), duplicate: false };
  }

  public campaign(id: string): CampaignRegistration {
    const found = this.campaigns.get(id);
    if (!found) throw new ValidationError(`unknown campaign: ${id}`);
    return cloneRecord(found);
  }

  /** Dedupe by normalized email within a business; domain is tracked. */
  public registerContact(input: {
    businessId: string;
    email: string;
    provider?: AcquisitionProvider;
    externalId?: string;
  }): { contact: AcquisitionContact; duplicate: boolean; sameDomainContactIds: string[] } {
    assertNonEmpty(input.businessId, "businessId");
    const email = normalizeAcquisitionEmail(input.email);
    const domain = emailDomain(email);
    let contact = [...this.contacts.values()].find(
      (c) => c.businessId === input.businessId && c.email === email,
    );
    const duplicate = Boolean(contact);
    if (!contact) {
      contact = {
        id: this.ids.next("acq_contact"),
        businessId: input.businessId,
        email,
        domain,
        externalIds: {},
        suppressed: this.permanentOptOuts.has(this.optOutKey(input.businessId, email))
          || this.suppressionList.isSuppressed(input.businessId, email, "email"),
        createdAt: this.nowIso(),
      };
      this.contacts.set(contact.id, contact);
    }
    if (input.provider && input.externalId?.trim()) {
      this.bindExternalId(contact, input.provider, input.externalId.trim());
    }
    const sameDomainContactIds = [...this.contacts.values()]
      .filter((c) => c.businessId === input.businessId && c.domain === domain && c.id !== contact.id)
      .map((c) => c.id);
    return { contact: cloneRecord(contact), duplicate, sameDomainContactIds };
  }

  private bindExternalId(
    contact: AcquisitionContact,
    provider: AcquisitionProvider,
    externalId: string,
  ): void {
    const clash = [...this.contacts.values()].find(
      (c) => c.businessId === contact.businessId && c.id !== contact.id
        && c.externalIds[provider] === externalId,
    );
    if (clash) {
      throw new ConflictError(
        `external ID '${externalId}' for provider '${provider}' already belongs to contact ${clash.id}; stable external IDs cannot be reassigned`,
      );
    }
    const current = contact.externalIds[provider];
    if (current && current !== externalId) {
      throw new ConflictError(
        `contact ${contact.id} already has stable ${provider} external ID '${current}'; refusing remap to '${externalId}'`,
      );
    }
    contact.externalIds[provider] = externalId;
  }

  /** Bind/verify a stable external ID for a known contact. */
  public bindExternalIdFor(input: {
    businessId: string;
    email: string;
    provider: AcquisitionProvider;
    externalId: string;
  }): AcquisitionContact {
    const { contact } = this.registerContact({ businessId: input.businessId, email: input.email });
    const stored = this.contacts.get(contact.id) as AcquisitionContact;
    this.bindExternalId(stored, input.provider, assertNonEmpty(input.externalId, "externalId"));
    return cloneRecord(stored);
  }

  public contactByEmail(businessId: string, email: string): AcquisitionContact | undefined {
    const normalized = normalizeAcquisitionEmail(email);
    const found = [...this.contacts.values()].find(
      (c) => c.businessId === businessId && c.email === normalized,
    );
    return found ? cloneRecord(found) : undefined;
  }

  public isSuppressed(businessId: string, email: string): boolean {
    const normalized = normalizeAcquisitionEmail(email);
    return this.permanentOptOuts.has(this.optOutKey(businessId, normalized))
      || this.suppressionList.isSuppressed(businessId, normalized, "email");
  }

  /**
   * Suppression/opt-out sync across providers: one opt-out anywhere
   * suppresses everywhere, permanently. There is no unsuppress path.
   */
  public syncSuppression(input: {
    businessId: string;
    email: string;
    reason: SuppressionReason;
    sourceProvider: AcquisitionProvider | "manual" | "reply";
    recordedAt?: string;
  }): SuppressionSyncRecord {
    const email = normalizeAcquisitionEmail(input.email);
    const recordedAt = input.recordedAt ?? this.nowIso();
    this.permanentOptOuts.add(this.optOutKey(input.businessId, email));
    this.suppressionList.add({
      businessId: input.businessId,
      contactKey: normalizeContactKey(email),
      channel: "all",
      reason: input.reason,
      source: `ventures_acquisition:${input.sourceProvider}`,
      recordedAt,
    });
    const contact = [...this.contacts.values()].find(
      (c) => c.businessId === input.businessId && c.email === email,
    );
    if (contact) contact.suppressed = true;
    for (const enrollment of this.enrollments) {
      if (enrollment.businessId === input.businessId
        && contact && enrollment.contactId === contact.id
        && enrollment.status === "active") {
        enrollment.status = "stopped_opt_out";
      }
    }
    const record: SuppressionSyncRecord = {
      contactKey: email,
      businessId: input.businessId,
      sourceProvider: input.sourceProvider,
      syncedTo: [...ACQUISITION_PROVIDERS],
      reason: input.reason,
      permanent: true,
      recordedAt,
    };
    this.suppressionSyncs.push(record);
    return cloneRecord(record);
  }

  /** Opt-outs are permanent: removal is always refused. */
  public removeSuppression(_businessId: string, _email: string): never {
    throw new ValidationError("opt-out is permanent and cannot be removed or overridden");
  }

  public listSuppressionSyncs(businessId?: string): SuppressionSyncRecord[] {
    return cloneRecord(this.suppressionSyncs.filter((s) => !businessId || s.businessId === businessId));
  }

  /**
   * Enroll a contact in a campaign sequence. Duplicate-sequence prevention
   * across providers: an active enrollment for the same contact in the
   * same business blocks enrollment via any other provider/campaign, and a
   * suppressed contact can never enroll. ACA/Sellbird campaigns cannot
   * enroll for execution while their posture blocks them.
   */
  public enrollInSequence(input: {
    campaignId: string;
    email: string;
  }): { enrollment: SequenceEnrollment; duplicate: boolean } {
    const campaign = this.campaigns.get(input.campaignId);
    if (!campaign) throw new ValidationError(`unknown campaign: ${input.campaignId}`);
    if (campaign.status === "blocked_provider_posture") {
      throw new ValidationError(
        `campaign '${campaign.id}' execution provider '${campaign.executionProvider}' is ${providerPosture(campaign.executionProvider).status}; enrollment for execution is blocked (draft only)`,
      );
    }
    const { contact } = this.registerContact({ businessId: campaign.businessId, email: input.email });
    if (this.isSuppressed(campaign.businessId, contact.email)) {
      throw new ValidationError(`contact ${contact.email} is suppressed (permanent opt-out); sequence enrollment is blocked`);
    }
    const active = this.enrollments.find(
      (e) => e.businessId === campaign.businessId && e.contactId === contact.id && e.status === "active",
    );
    if (active) {
      if (active.campaignId === campaign.id) {
        return { enrollment: cloneRecord(active), duplicate: true };
      }
      throw new ConflictError(
        `contact ${contact.email} already has an active sequence in campaign '${active.campaignId}' via '${active.provider}'; duplicate sequences across providers are prevented`,
      );
    }
    const enrollment: SequenceEnrollment = {
      id: this.ids.next("enrollment"),
      businessId: campaign.businessId,
      campaignId: campaign.id,
      contactId: contact.id,
      provider: campaign.executionProvider,
      status: "active",
      enrolledAt: this.nowIso(),
    };
    this.enrollments.push(enrollment);
    return { enrollment: cloneRecord(enrollment), duplicate: false };
  }

  public completeEnrollment(enrollmentId: string): SequenceEnrollment {
    const enrollment = this.enrollments.find((e) => e.id === enrollmentId);
    if (!enrollment) throw new ValidationError(`unknown enrollment: ${enrollmentId}`);
    if (enrollment.status === "stopped_opt_out") {
      throw new ConflictError("enrollment stopped by permanent opt-out cannot be completed or resumed");
    }
    enrollment.status = "completed";
    return cloneRecord(enrollment);
  }

  public listEnrollments(businessId?: string): SequenceEnrollment[] {
    return cloneRecord(this.enrollments.filter((e) => !businessId || e.businessId === businessId));
  }

  /**
   * Idempotent event reconciliation: same event id + same payload is a
   * duplicate no-op; same id + different payload is a conflict. Opt-out /
   * unsubscribe / complaint events sync suppression across providers.
   */
  public reconcileEvent(event: ProviderEvent): {
    processed: boolean;
    duplicate: boolean;
    suppressionSynced: boolean;
  } {
    assertNonEmpty(event.id, "event.id");
    assertNonEmpty(event.businessId, "businessId");
    if (!ACQUISITION_PROVIDERS.includes(event.provider)) {
      throw new ValidationError(`unknown provider: ${String(event.provider)}`);
    }
    const email = normalizeAcquisitionEmail(event.contactEmail);
    const hash = sha256Hex(JSON.stringify({
      businessId: event.businessId, provider: event.provider, type: event.type,
      email, occurredAt: event.occurredAt, payload: event.payload ?? null,
    }));
    const prior = this.reconciledEvents.get(event.id);
    if (prior) {
      if (prior !== hash) {
        throw new ConflictError(`event '${event.id}' was already reconciled with a different payload`);
      }
      return { processed: false, duplicate: true, suppressionSynced: false };
    }
    let suppressionSynced = false;
    if (event.type === "opt_out" || event.type === "unsubscribe" || event.type === "complaint") {
      this.registerContact({ businessId: event.businessId, email, provider: event.provider });
      this.syncSuppression({
        businessId: event.businessId,
        email,
        reason: event.type === "complaint" ? "complaint" : event.type === "opt_out" ? "opt_out" : "unsubscribe",
        sourceProvider: event.provider,
        recordedAt: event.occurredAt,
      });
      suppressionSynced = true;
    }
    this.reconciledEvents.set(event.id, hash);
    return { processed: true, duplicate: false, suppressionSynced };
  }
}

// ---------------------------------------------------------------------------
// §29 Outreach compliance gate
// ---------------------------------------------------------------------------

const FORBIDDEN_VENTURES_FLAGS: Readonly<Record<string, string>> = {
  linkedinbypass: "LinkedIn limit/terms bypass is prohibited",
  bypasslinkedinlimits: "LinkedIn limit/terms bypass is prohibited",
  linkedinaccountrotation: "LinkedIn account rotation is prohibited",
  accountrotation: "account rotation is prohibited",
  rotateaccounts: "account rotation is prohibited",
  connectionlimitbypass: "connection-limit bypass is prohibited",
  stealthautomation: "stealth automation evading platform controls is prohibited",
  fakeengagement: "fake engagement is prohibited",
};

function assertNoVenturesAbuseFlags(config: unknown, label: string): void {
  assertNoAbuseConfig(config, label); // growth anti-abuse: rotation, evasion, fake identity, lists…
  const found: string[] = [];
  const scan = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, i) => scan(item, `${path}[${i}]`));
      return;
    }
    if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
        const reason = FORBIDDEN_VENTURES_FLAGS[normalized];
        if (reason && child !== false && child !== 0 && child !== "" && child !== null && child !== undefined) {
          found.push(`${path}.${key}: ${reason}`);
        }
        scan(child, `${path}.${key}`);
      }
    }
  };
  scan(config, label);
  if (found.length > 0) {
    throw new ValidationError(`Prohibited outreach configuration rejected: ${found.join("; ")}`);
  }
}

export interface CampaignAuthorization {
  campaignId: string;
  approvedBy: string;
  approvedAt: string;
  scope: string;
  /** Optional expiry; an expired authorization never authorizes. */
  expiresAt?: string;
}

export interface VenturesOutreachGateInput {
  businessId: string;
  campaignId: string;
  provider: AcquisitionProvider;
  jurisdiction: Jurisdiction;
  channel: OutreachChannel;
  recipientEmail: string;
  /** Lawful basis / consent. "none" can never pass for commercial outreach. */
  consentBasis: ConsentBasis;
  consentEvidenceRef?: string;
  legitimateInterestAssessmentRef?: string;
  privacyNoticeRef?: string;
  softOptIn?: SoftOptInConditions;
  sender: SenderIdentity;
  subject?: string;
  body: string;
  hasUnsubscribeMechanism: boolean;
  suppressionList: SuppressionList;
  /** Permanent opt-outs known to the coordinator, if any. */
  permanentlyOptedOut?: boolean;
  frequency: {
    /** Messages already sent to this recipient in the window. */
    sentInWindow: number;
    /** Cap for the window; must be a positive integer. */
    maxPerWindow: number;
    windowDays: number;
  };
  campaignAuthorization?: CampaignAuthorization;
  /** Truthful-content evidence for any factual claims in the copy. */
  contentClaims?: ProposalClaim[];
  campaignConfig?: Record<string, unknown>;
  /**
   * Outbound master switch. Default false (disabled): the gate can then
   * never return canSend, whatever else passes. Even when true this
   * module does not send — an authorized adapter would.
   */
  outboundEnabled?: boolean;
  now?: string;
}

export interface VenturesOutreachDecision {
  status: "blocked" | "ready_for_authorized_adapter";
  canSend: boolean;
  /** This module never sends. */
  sent: false;
  outboundEnabled: boolean;
  reasons: string[];
  compliance: ComplianceDecision;
}

/**
 * The ventures outreach gate: lawful basis/consent, sender identity,
 * jurisdiction regime, suppression (permanent opt-out), frequency cap,
 * campaign authorization, truthful content, provider posture, and the
 * outbound master switch (disabled by default — cannot send). LinkedIn
 * bypass / account-rotation flags are hard rejections.
 */
export function evaluateVenturesOutreachGate(
  input: VenturesOutreachGateInput,
): VenturesOutreachDecision {
  if (input.campaignConfig) assertNoVenturesAbuseFlags(input.campaignConfig, "campaignConfig");
  assertNonEmpty(input.businessId, "businessId");
  assertNonEmpty(input.campaignId, "campaignId");
  assertNonEmpty(input.body, "body");
  const recipient = normalizeAcquisitionEmail(input.recipientEmail);

  const compliance = evaluateOutreachCompliance({
    businessId: input.businessId,
    jurisdiction: input.jurisdiction,
    channel: input.channel,
    recipientKey: recipient,
    consentBasis: input.consentBasis,
    ...(input.consentEvidenceRef ? { consentEvidenceRef: input.consentEvidenceRef } : {}),
    ...(input.legitimateInterestAssessmentRef
      ? { legitimateInterestAssessmentRef: input.legitimateInterestAssessmentRef } : {}),
    ...(input.privacyNoticeRef ? { privacyNoticeRef: input.privacyNoticeRef } : {}),
    ...(input.softOptIn ? { softOptIn: input.softOptIn } : {}),
    isCommercial: true,
    sender: input.sender,
    ...(input.subject ? { subject: input.subject } : {}),
    body: input.body,
    hasUnsubscribeMechanism: input.hasUnsubscribeMechanism,
    suppressionList: input.suppressionList,
  });

  const reasons: string[] = [...compliance.failures];

  if (input.permanentlyOptedOut) {
    reasons.push("recipient has a permanent opt-out; outreach is blocked forever and cannot be overridden");
  }

  // Provider posture: ACA disabled, Sellbird awaiting license review.
  if (input.provider === "aca") {
    reasons.push("ACA execution adapter is disabled (MCP schemas not public, FSL posture); draft only");
  } else if (input.provider === "sellbird") {
    reasons.push(`Sellbird is ${SELLBIRD_LICENSE_REVIEW_STATUS} with outbound disabled; draft only`);
  }

  // Frequency cap.
  const { sentInWindow, maxPerWindow, windowDays } = input.frequency;
  if (!Number.isInteger(maxPerWindow) || maxPerWindow <= 0
    || !Number.isInteger(sentInWindow) || sentInWindow < 0
    || !Number.isInteger(windowDays) || windowDays <= 0) {
    reasons.push("frequency cap must declare integer sentInWindow >= 0, maxPerWindow > 0 and windowDays > 0");
  } else if (sentInWindow >= maxPerWindow) {
    reasons.push(`frequency cap reached: ${sentInWindow}/${maxPerWindow} messages in ${windowDays} days`);
  }

  // Campaign authorization.
  const auth = input.campaignAuthorization;
  const now = input.now ? new Date(input.now) : new Date();
  if (!auth?.approvedBy?.trim() || !auth.scope?.trim()) {
    reasons.push("campaign authorization (approvedBy + scope) is required; no authorization, no outreach");
  } else if (auth.campaignId !== input.campaignId) {
    reasons.push(`campaign authorization covers '${auth.campaignId}', not '${input.campaignId}'`);
  } else if (auth.expiresAt && new Date(auth.expiresAt).getTime() <= now.getTime()) {
    reasons.push(`campaign authorization expired at ${auth.expiresAt}`);
  }

  // Truthful content: claims need evidence (growth/sales validator).
  if (input.contentClaims && input.contentClaims.length > 0) {
    try {
      validateProposalClaims(input.contentClaims);
    } catch (error) {
      reasons.push(`truthful content check failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (/\b(guaranteed|risk[- ]free|100%\s+(success|results?))\b/i.test(input.body)
    && !(input.contentClaims && input.contentClaims.length > 0)) {
    reasons.push("truthful content check failed: absolute/guaranteed claims in copy have no evidence-backed claim record");
  }

  const outboundEnabled = input.outboundEnabled ?? false;
  if (!outboundEnabled) {
    reasons.push("outbound is disabled by default; this gate cannot authorize sending (draft only)");
  }

  const canSend = reasons.length === 0;
  return {
    status: canSend ? "ready_for_authorized_adapter" : "blocked",
    canSend,
    sent: false,
    outboundEnabled,
    reasons,
    compliance,
  };
}

// ---------------------------------------------------------------------------
// Buying signals: public signals as hypotheses, never sensitive inference
// ---------------------------------------------------------------------------

export type BuyingSignalSourceType =
  | "public_company_website"
  | "public_registry"
  | "public_job_posting"
  | "public_press_release"
  | "first_party_interaction"
  | "event_registration";

const BUYING_SIGNAL_SOURCES = new Set<string>([
  "public_company_website", "public_registry", "public_job_posting",
  "public_press_release", "first_party_interaction", "event_registration",
]);

const SENSITIVE_TERMS = /\b(race|ethnicity|religion|religious|political|health|disability|sexual orientation|pregnan|genetic|biometric|criminal record|union membership)\b/i;

export interface BuyingSignal {
  id: string;
  businessId: string;
  companyDomain: string;
  signal: string;
  sourceType: BuyingSignalSourceType;
  sourceRef: string;
  observedAt: string;
  /** 0-100. A signal is a hypothesis to verify, never an established fact. */
  confidence: number;
  status: "hypothesis";
  isFact: false;
  requiresVerification: true;
}

export class BuyingSignalRegistry {
  private readonly signals: BuyingSignal[] = [];
  private readonly ids: IdGenerator;

  public constructor(ids: IdGenerator = sequentialIdGenerator()) {
    this.ids = ids;
  }

  public record(input: {
    businessId: string;
    companyDomain: string;
    signal: string;
    sourceType: BuyingSignalSourceType;
    sourceRef: string;
    observedAt: string;
    confidence: number;
    containsPrivatePersonalData?: boolean;
    sensitiveAttributes?: Record<string, unknown>;
    inferredAttributes?: Record<string, unknown>;
    [extra: string]: unknown;
  }): BuyingSignal {
    assertNoVenturesAbuseFlags(input, "buyingSignal");
    assertNonEmpty(input.businessId, "businessId");
    const domain = assertNonEmpty(input.companyDomain, "companyDomain").toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain) || domain.includes("@")) {
      throw new ValidationError(`companyDomain must be a bare domain, got: ${input.companyDomain}`);
    }
    assertNonEmpty(input.signal, "signal");
    if (SENSITIVE_TERMS.test(input.signal)) {
      throw new ValidationError(`sensitive-attribute inference is prohibited in buying signals ("${input.signal}")`);
    }
    if (input.sensitiveAttributes && Object.keys(input.sensitiveAttributes).length > 0) {
      throw new ValidationError("sensitive attributes must not be inferred or stored on buying signals");
    }
    if (input.inferredAttributes && Object.keys(input.inferredAttributes).length > 0) {
      throw new ValidationError("inferred attributes are prohibited; record the public observation as a hypothesis instead");
    }
    if (input.containsPrivatePersonalData) {
      throw new ValidationError("buying signals containing private personal data are prohibited");
    }
    if (!BUYING_SIGNAL_SOURCES.has(input.sourceType)) {
      assertLegitimateAcquisitionMethod(String(input.sourceType));
      throw new ValidationError(
        `buying signal sourceType must be public/first-party (${[...BUYING_SIGNAL_SOURCES].join(", ")}), got: ${String(input.sourceType)}`,
      );
    }
    assertNonEmpty(input.sourceRef, "sourceRef");
    if (Number.isNaN(new Date(input.observedAt).getTime())) {
      throw new ValidationError("observedAt must be a valid ISO timestamp");
    }
    if (!Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 100) {
      throw new ValidationError("confidence must be in [0, 100]");
    }
    const record: BuyingSignal = {
      id: this.ids.next("signal"),
      businessId: input.businessId,
      companyDomain: domain,
      signal: input.signal.trim(),
      sourceType: input.sourceType,
      sourceRef: input.sourceRef.trim(),
      observedAt: input.observedAt,
      confidence: input.confidence,
      status: "hypothesis",
      isFact: false,
      requiresVerification: true,
    };
    this.signals.push(record);
    return cloneRecord(record);
  }

  public list(businessId?: string): BuyingSignal[] {
    return cloneRecord(this.signals.filter((s) => !businessId || s.businessId === businessId));
  }
}

// ---------------------------------------------------------------------------
// §30 Inbound funnel state machine
// ---------------------------------------------------------------------------

export const INBOUND_FUNNEL_STAGES = [
  "content",
  "landing",
  "voluntary_submit",
  "consent_record",
  "qualification",
  "crm_opportunity",
  "authorized_follow_up",
  "appointment_or_checkout",
  "verified_sale",
  "onboarding",
] as const;

export type InboundFunnelStage = (typeof INBOUND_FUNNEL_STAGES)[number];

export interface AttributionIds {
  contentId: string;
  landingId: string;
  campaignId?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
}

export interface InboundJourney {
  id: string;
  businessId: string;
  stage: InboundFunnelStage;
  attribution: AttributionIds;
  email: string | undefined;
  consentEvidenceRef: string | undefined;
  qualificationScore: number | undefined;
  /** GHL opportunity external ID (authoritative CRM). */
  crmOpportunityExternalId: string | undefined;
  followUpAuthorizationRef: string | undefined;
  appointmentOrCheckoutRef: string | undefined;
  /** Payment/commerce evidence; funnel progress alone is never a sale. */
  verifiedSaleEvidenceRef: string | undefined;
  history: { stage: InboundFunnelStage; at: string; evidenceRef: string }[];
  createdAt: string;
}

export interface FunnelAdvanceEvidence {
  evidenceRef: string;
  email?: string;
  voluntary?: boolean;
  consentEvidenceRef?: string;
  qualificationScore?: number;
  crmOpportunityExternalId?: string;
  followUpAuthorizationRef?: string;
  appointmentOrCheckoutRef?: string;
  verifiedSaleEvidenceRef?: string;
}

/**
 * Inbound funnel: content → landing → voluntary submit → consent record →
 * qualification → CRM opportunity → authorized follow-up →
 * appointment/checkout → verified sale → onboarding. Forward-only, one
 * stage at a time, evidence-gated, attribution preserved, duplicates
 * prevented by idempotency key and by (business, email, landing).
 */
export class InboundFunnel {
  private readonly journeys = new Map<string, InboundJourney>();
  private readonly idempotency = new Map<string, string>(); // key -> journeyId
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;

  public constructor(options: { clock?: EngineClock; ids?: IdGenerator } = {}) {
    this.clock = options.clock ?? systemClock;
    this.ids = options.ids ?? sequentialIdGenerator();
  }

  private nowIso(): string {
    return this.clock.now().toISOString();
  }

  public start(input: {
    businessId: string;
    attribution: AttributionIds;
    idempotencyKey: string;
  }): { journey: InboundJourney; duplicate: boolean } {
    assertNonEmpty(input.businessId, "businessId");
    assertNonEmpty(input.attribution.contentId, "attribution.contentId");
    assertNonEmpty(input.attribution.landingId, "attribution.landingId");
    assertNonEmpty(input.idempotencyKey, "idempotencyKey");
    const priorId = this.idempotency.get(input.idempotencyKey);
    if (priorId) {
      const prior = this.journeys.get(priorId) as InboundJourney;
      if (prior.businessId !== input.businessId
        || prior.attribution.landingId !== input.attribution.landingId) {
        throw new ConflictError(`idempotency key '${input.idempotencyKey}' was already used for a different journey`);
      }
      return { journey: cloneRecord(prior), duplicate: true };
    }
    const journey: InboundJourney = {
      id: this.ids.next("journey"),
      businessId: input.businessId,
      stage: "content",
      attribution: cloneRecord(input.attribution),
      email: undefined,
      consentEvidenceRef: undefined,
      qualificationScore: undefined,
      crmOpportunityExternalId: undefined,
      followUpAuthorizationRef: undefined,
      appointmentOrCheckoutRef: undefined,
      verifiedSaleEvidenceRef: undefined,
      history: [{ stage: "content", at: this.nowIso(), evidenceRef: input.attribution.contentId }],
      createdAt: this.nowIso(),
    };
    this.journeys.set(journey.id, journey);
    this.idempotency.set(input.idempotencyKey, journey.id);
    return { journey: cloneRecord(journey), duplicate: false };
  }

  public journey(id: string): InboundJourney {
    const found = this.journeys.get(id);
    if (!found) throw new ValidationError(`unknown journey: ${id}`);
    return cloneRecord(found);
  }

  public advance(
    journeyId: string,
    to: InboundFunnelStage,
    evidence: FunnelAdvanceEvidence,
  ): InboundJourney {
    const journey = this.journeys.get(journeyId);
    if (!journey) throw new ValidationError(`unknown journey: ${journeyId}`);
    assertNonEmpty(evidence.evidenceRef, "evidenceRef");
    const currentIdx = INBOUND_FUNNEL_STAGES.indexOf(journey.stage);
    const toIdx = INBOUND_FUNNEL_STAGES.indexOf(to);
    if (toIdx !== currentIdx + 1) {
      throw new ValidationError(
        `inbound funnel is forward-only, one stage at a time: '${journey.stage}' cannot move to '${to}' (next is '${INBOUND_FUNNEL_STAGES[currentIdx + 1] ?? "none"}')`,
      );
    }
    switch (to) {
      case "landing":
        break;
      case "voluntary_submit": {
        if (!evidence.voluntary) {
          throw new ValidationError("voluntary_submit requires an explicitly voluntary submission; pre-checked or coerced submits are rejected");
        }
        if (!evidence.email) throw new ValidationError("voluntary_submit requires the submitted email");
        const email = normalizeAcquisitionEmail(evidence.email);
        const dupe = [...this.journeys.values()].find(
          (j) => j.id !== journey.id && j.businessId === journey.businessId
            && j.email === email && j.attribution.landingId === journey.attribution.landingId,
        );
        if (dupe) {
          throw new ConflictError(
            `duplicate inbound submit: ${email} already has journey ${dupe.id} for landing '${journey.attribution.landingId}'`,
          );
        }
        journey.email = email;
        break;
      }
      case "consent_record":
        if (!evidence.consentEvidenceRef?.trim()) {
          throw new ValidationError("consent_record requires a consent evidence reference");
        }
        journey.consentEvidenceRef = evidence.consentEvidenceRef.trim();
        break;
      case "qualification":
        if (evidence.qualificationScore === undefined
          || !Number.isFinite(evidence.qualificationScore)
          || evidence.qualificationScore < 0 || evidence.qualificationScore > 100) {
          throw new ValidationError("qualification requires a score in [0, 100] from evidence-based ICP scoring");
        }
        journey.qualificationScore = evidence.qualificationScore;
        break;
      case "crm_opportunity":
        if (!evidence.crmOpportunityExternalId?.trim()) {
          throw new ValidationError("crm_opportunity requires the GHL (authoritative CRM) opportunity external ID");
        }
        journey.crmOpportunityExternalId = evidence.crmOpportunityExternalId.trim();
        break;
      case "authorized_follow_up":
        if (!evidence.followUpAuthorizationRef?.trim()) {
          throw new ValidationError("authorized_follow_up requires an authorization reference; follow-up is never automatic");
        }
        journey.followUpAuthorizationRef = evidence.followUpAuthorizationRef.trim();
        break;
      case "appointment_or_checkout":
        if (!evidence.appointmentOrCheckoutRef?.trim()) {
          throw new ValidationError("appointment_or_checkout requires a confirmed appointment or checkout reference");
        }
        journey.appointmentOrCheckoutRef = evidence.appointmentOrCheckoutRef.trim();
        break;
      case "verified_sale":
        if (!evidence.verifiedSaleEvidenceRef?.trim()) {
          throw new ValidationError(
            "verified_sale requires payment/commerce evidence; funnel or pipeline progress is not revenue",
          );
        }
        journey.verifiedSaleEvidenceRef = evidence.verifiedSaleEvidenceRef.trim();
        break;
      case "onboarding":
        break;
      default:
        throw new ValidationError(`cannot advance to '${to}'`);
    }
    journey.stage = to;
    journey.history.push({ stage: to, at: this.nowIso(), evidenceRef: evidence.evidenceRef.trim() });
    return cloneRecord(journey);
  }
}

// ---------------------------------------------------------------------------
// §31 ICP / qualification scoring, reply classification, enablement drafts
// ---------------------------------------------------------------------------

export interface IcpCriterion {
  criterion: string;
  /** Weight in points; score is earned/total as 0-100. */
  points: number;
  met: boolean;
  evidenceRef: string;
}

export interface IcpScore {
  score: number;
  grade: "qualified" | "nurture" | "unqualified";
  earnedPoints: number;
  totalPoints: number;
  criteria: IcpCriterion[];
}

/** Evidence-weighted ICP scoring; sensitive-attribute criteria are rejected. */
export function scoreIcp(criteria: IcpCriterion[]): IcpScore {
  if (criteria.length === 0) throw new ValidationError("ICP scoring requires at least one criterion");
  let earned = 0;
  let total = 0;
  for (const criterion of criteria) {
    assertNonEmpty(criterion.criterion, "criterion");
    if (SENSITIVE_TERMS.test(criterion.criterion)) {
      throw new ValidationError(`ICP scoring on sensitive attributes is prohibited ("${criterion.criterion}")`);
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
  return {
    score,
    grade: score >= 60 ? "qualified" : score >= 30 ? "nurture" : "unqualified",
    earnedPoints: earned,
    totalPoints: total,
    criteria: cloneRecord(criteria),
  };
}

export type AcquisitionReplyClass =
  | "unsubscribe"
  | "complaint"
  | "legal"
  | "positive"
  | "question"
  | "objection"
  | "referral"
  | "wrong_person"
  | "not_interested"
  | "out_of_office"
  | "other";

export interface AcquisitionReplyOutcome {
  classification: AcquisitionReplyClass;
  /** 0-100 positive-reply score (positive-reply-scoring skill). */
  positiveScore: number;
  humanReviewRequired: boolean;
  suppressionApplied: boolean;
  action: string;
}

/**
 * Deterministic reply classification with positive-reply scoring. When a
 * coordinator + business/email are supplied, unsubscribe/complaint replies
 * sync permanent suppression across providers immediately. Automation
 * never answers legal/complaint/negotiation-style replies itself.
 */
export function classifyAcquisitionReply(input: {
  text: string;
  coordinator?: AcquisitionProviderCoordinator;
  businessId?: string;
  email?: string;
}): AcquisitionReplyOutcome {
  const text = assertNonEmpty(input.text, "text");
  const suppress = (reason: SuppressionReason): boolean => {
    if (input.coordinator && input.businessId && input.email) {
      input.coordinator.syncSuppression({
        businessId: input.businessId, email: input.email, reason, sourceProvider: "reply",
      });
      return true;
    }
    return false;
  };
  if (/\b(unsubscribe|opt[\s-]?out|remove me|do not (email|contact|message) me|darse de baja|darme de baja)\b/i.test(text)
    || /^\s*stop\s*[.!]?\s*$/i.test(text)) {
    return {
      classification: "unsubscribe", positiveScore: 0, humanReviewRequired: false,
      suppressionApplied: suppress("unsubscribe"),
      action: "permanent opt-out synced across providers; no further outreach",
    };
  }
  if (/\b(lawyer|attorney|legal action|lawsuit|gdpr|regulator|cease and desist|abogado|demanda)\b/i.test(text)) {
    return { classification: "legal", positiveScore: 0, humanReviewRequired: true, suppressionApplied: false, action: "route to human/legal review; do not auto-reply" };
  }
  if (/\b(complaint|complain|spam|reported|fraud|scam|queja|reclamo)\b/i.test(text)) {
    return {
      classification: "complaint", positiveScore: 0, humanReviewRequired: true,
      suppressionApplied: suppress("complaint"),
      action: "suppressed permanently and routed to human review",
    };
  }
  if (/\b(out of office|on vacation|away from|fuera de la oficina)\b/i.test(text)) {
    return { classification: "out_of_office", positiveScore: 10, humanReviewRequired: false, suppressionApplied: false, action: "pause sequence; resume only within consent and frequency caps" };
  }
  if (/\b(wrong person|no longer (work|at)|left the company|not the right person)\b/i.test(text)) {
    return { classification: "wrong_person", positiveScore: 5, humanReviewRequired: true, suppressionApplied: false, action: "route to human; do not ask for a replacement contact's private data" };
  }
  if (/\b(talk to|reach out to|contact my|refer you|cc'ing|ccing)\b/i.test(text)) {
    return { classification: "referral", positiveScore: 70, humanReviewRequired: true, suppressionApplied: false, action: "route to human; referred contact still needs a lawful basis before outreach" };
  }
  if (/\b(not interested|no thanks|no thank you|no me interesa)\b/i.test(text)) {
    return { classification: "not_interested", positiveScore: 0, humanReviewRequired: false, suppressionApplied: false, action: "close politely; suppress only if they opt out" };
  }
  if (/\b(too expensive|no budget|already have|not now|bad timing|precio|descuento|discount)\b/i.test(text)) {
    return { classification: "objection", positiveScore: 35, humanReviewRequired: true, suppressionApplied: false, action: "route to human; no automated price or contract commitments" };
  }
  const positiveSignals = [
    /\b(interested|me interesa)\b/i,
    /\b(book|schedule|calendar|call|demo|meeting)\b/i,
    /\b(send (me )?(details|info|pricing|a proposal))\b/i,
    /\b(tell me more|sounds good|let'?s talk)\b/i,
  ].filter((p) => p.test(text)).length;
  if (positiveSignals > 0) {
    return {
      classification: "positive",
      positiveScore: Math.min(100, 55 + positiveSignals * 15),
      humanReviewRequired: true,
      suppressionApplied: false,
      action: "route to human to continue; pricing/contract steps need their approval gate",
    };
  }
  if (text.includes("?")) {
    return { classification: "question", positiveScore: 40, humanReviewRequired: true, suppressionApplied: false, action: "route to human to answer from verified information only" };
  }
  return { classification: "other", positiveScore: 20, humanReviewRequired: true, suppressionApplied: false, action: "route to human review" };
}

// --- Sales enablement artifact generator ------------------------------------

export type EnablementArtifactType = "proposal" | "script" | "one_pager" | "case_study" | "testimonial_sheet";

export interface EnablementClaim extends Omit<ProposalClaim, "type"> {
  type: ProposalClaim["type"] | "case_study";
}

export interface EnablementArtifact {
  id: string;
  type: EnablementArtifactType;
  title: string;
  businessId: string;
  /** Verified facts only, each with its evidence reference. */
  facts: EvidenceFact[];
  claims: EnablementClaim[];
  pricing: { priceMinor: number; currency: string } | undefined;
  includesContractTerms: boolean;
  status: "draft" | "approved_draft";
  /** Drafts are never sent or finalized by this module. */
  sent: false;
  approvalRequired: boolean;
  blockedReasons: string[];
}

/**
 * Sales-enablement drafts from verified information only. Fabricated
 * testimonials/case studies are rejected (evidence + consent + attribution
 * required). Pricing or contract terms trigger an approval gate: without
 * an approval covering pricing/contract the artifact stays a blocked draft.
 */
export function generateSalesEnablementArtifact(
  input: {
    type: EnablementArtifactType;
    title: string;
    businessId: string;
    facts?: EvidenceFact[];
    claims?: EnablementClaim[];
    pricing?: { priceMinor: number; currency: string };
    includesContractTerms?: boolean;
    approval?: { approvedBy: string; scope: string; approvedAt: string };
  },
  ids: IdGenerator = sequentialIdGenerator(),
): EnablementArtifact {
  assertNonEmpty(input.title, "title");
  assertNonEmpty(input.businessId, "businessId");
  const facts = assertEvidenceFacts(input.facts, "facts");
  const claims = input.claims ?? [];
  for (const claim of claims) {
    assertNonEmpty(claim.text, "claim.text");
    if (claim.type === "case_study" || claim.type === "testimonial") {
      if (!claim.evidenceRef?.trim() || !claim.consentRef?.trim() || !claim.attribution?.trim()) {
        throw new ValidationError(
          `${claim.type} "${claim.text}" requires evidenceRef, consentRef and attribution — fabricated testimonials/case studies are prohibited`,
        );
      }
    }
  }
  // Reuse the growth/sales claim validator for testimonial/result/metric.
  validateProposalClaims(
    claims.filter((c): c is ProposalClaim => c.type !== "case_study"),
  );

  let pricing: EnablementArtifact["pricing"];
  if (input.pricing) {
    assertNonNegativeMinor(input.pricing.priceMinor, "pricing.priceMinor");
    pricing = { priceMinor: input.pricing.priceMinor, currency: assertCurrency(input.pricing.currency) };
  }
  const includesContractTerms = input.includesContractTerms ?? false;
  const approvalRequired = Boolean(pricing) || includesContractTerms;
  const blockedReasons: string[] = [];
  if (approvalRequired) {
    const scope = input.approval?.scope?.toLowerCase() ?? "";
    const coversPricing = !pricing || /\b(pricing|price|commercial)\b/.test(scope);
    const coversContract = !includesContractTerms || /\b(contract|terms|legal)\b/.test(scope);
    if (!input.approval?.approvedBy?.trim() || !coversPricing || !coversContract) {
      blockedReasons.push(
        "pricing/contract approval gate: an approval by a named approver whose scope covers "
        + [pricing ? "pricing" : "", includesContractTerms ? "contract" : ""].filter(Boolean).join(" and ")
        + " is required before this draft can be approved or used",
      );
    }
  }
  return {
    id: ids.next("enablement"),
    type: input.type,
    title: input.title.trim(),
    businessId: input.businessId,
    facts,
    claims: cloneRecord(claims),
    pricing,
    includesContractTerms,
    status: blockedReasons.length === 0 && approvalRequired ? "approved_draft" : "draft",
    sent: false,
    approvalRequired,
    blockedReasons,
  };
}

// ---------------------------------------------------------------------------
// Counts / posture summary
// ---------------------------------------------------------------------------

export interface VenturesAcquisitionCounts {
  acaSkills: number;
  acaTracks: Record<AcaSkillTrack, number>;
  acaSiteCommandsListed: number;
  acaAbsentCommands: number;
  providers: number;
  authoritativeCrm: "ghl";
  funnelStages: number;
  replyClasses: number;
  outboundEnabled: false;
  acaAdapterStatus: "disabled";
  sellbirdLicenseReview: typeof SELLBIRD_LICENSE_REVIEW_STATUS;
  sellbirdOutboundEnabled: typeof SELLBIRD_OUTBOUND_ENABLED;
  regimeExample: ReturnType<typeof regimeForJurisdiction>;
}

export function venturesAcquisitionCounts(): VenturesAcquisitionCounts {
  const tracks: Record<AcaSkillTrack, number> = {
    strategy: 0, audience: 0, outreach: 0, deliverability: 0, content: 0, operations: 0,
  };
  for (const entry of ACA_SKILLS) tracks[entry.track] += 1;
  return {
    acaSkills: ACA_SKILLS.length,
    acaTracks: tracks,
    acaSiteCommandsListed: ACA_SITE_COMMAND_COUNT,
    acaAbsentCommands: ACA_ABSENT_COMMAND_COUNT,
    providers: ACQUISITION_PROVIDERS.length,
    authoritativeCrm: AUTHORITATIVE_CRM,
    funnelStages: INBOUND_FUNNEL_STAGES.length,
    replyClasses: 11,
    outboundEnabled: false,
    acaAdapterStatus: ACA_PLATFORM_POSTURE.adapterStatus,
    sellbirdLicenseReview: SELLBIRD_LICENSE_REVIEW_STATUS,
    sellbirdOutboundEnabled: SELLBIRD_OUTBOUND_ENABLED,
    regimeExample: regimeForJurisdiction("OTHER"),
  };
}
