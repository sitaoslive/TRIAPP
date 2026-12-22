import { describe, expect, it } from "vitest";
import { fixedClock, sequentialIdGenerator } from "../src/modules/revenue-engine/types.js";
import { SuppressionList, type SenderIdentity } from "../src/modules/growth/compliance.js";
import {
  ACA_ABSENT_COMMAND_COUNT,
  ACA_PLATFORM_POSTURE,
  ACA_SITE_COMMAND_COUNT,
  ACA_SKILLS,
  AcquisitionProviderCoordinator,
  BuyingSignalRegistry,
  DISABLED_ACA_MCP_ADAPTER,
  INBOUND_FUNNEL_STAGES,
  InboundFunnel,
  acaSkill,
  acaSkillsByTrack,
  assertAcaUseAllowed,
  classifyAcquisitionReply,
  emailDomain,
  evaluateVenturesOutreachGate,
  generateSalesEnablementArtifact,
  normalizeAcquisitionEmail,
  providerPosture,
  scoreIcp,
  venturesAcquisitionCounts,
  type VenturesOutreachGateInput,
} from "../src/modules/ventures/acquisition.js";

const sender: SenderIdentity = {
  legalName: "Trinity Studio LLC",
  fromName: "Trinity Studio",
  fromAddress: "hello@trinity.example",
  replyTo: "hello@trinity.example",
  physicalAddress: "100 Main St, Austin, TX 78701",
  identityVerified: true,
};

function coordinator(): AcquisitionProviderCoordinator {
  return new AcquisitionProviderCoordinator({
    clock: fixedClock("2026-12-22T00:00:00Z"),
    ids: sequentialIdGenerator(),
  });
}

function gateInput(overrides: Partial<VenturesOutreachGateInput> = {}): VenturesOutreachGateInput {
  return {
    businessId: "trinity-studio",
    campaignId: "camp-1",
    provider: "ghl",
    jurisdiction: "US",
    channel: "email",
    recipientEmail: "ana@example.com",
    consentBasis: "explicit_opt_in",
    consentEvidenceRef: "consent:ana-1",
    sender,
    subject: "Your requested overview",
    body: "Hello Ana, here is the overview you requested. Unsubscribe anytime.",
    hasUnsubscribeMechanism: true,
    suppressionList: new SuppressionList(),
    frequency: { sentInWindow: 0, maxPerWindow: 3, windowDays: 30 },
    campaignAuthorization: {
      campaignId: "camp-1", approvedBy: "owner", approvedAt: "2026-12-22T00:00:00Z",
      scope: "campaign camp-1 email to consented contacts",
    },
    now: "2026-12-22T00:00:00Z",
    ...overrides,
  };
}

describe("ventures acquisition: ACA registry (§25)", () => {
  it("has exactly 27 verified skills with unique ids", () => {
    expect(ACA_SKILLS).toHaveLength(27);
    expect(new Set(ACA_SKILLS.map((s) => s.id)).size).toBe(27);
  });

  it("maps tracks Strategy5 Audience6 Outreach5 Deliverability5 Content1 Operations5", () => {
    expect(acaSkillsByTrack("strategy")).toHaveLength(5);
    expect(acaSkillsByTrack("audience")).toHaveLength(6);
    expect(acaSkillsByTrack("outreach")).toHaveLength(5);
    expect(acaSkillsByTrack("deliverability")).toHaveLength(5);
    expect(acaSkillsByTrack("content")).toHaveLength(1);
    expect(acaSkillsByTrack("operations")).toHaveLength(5);
  });

  it("contains exactly the 27 named skills", () => {
    expect(ACA_SKILLS.map((s) => s.id).sort()).toEqual([
      "auto-research", "campaign-copywriting", "campaign-strategy", "competitor-engagers",
      "content-week", "copy-spam-checker", "copy-variants", "deliverability-incident-response",
      "deliverability-test", "domain-list-builder", "email-deliverability-audit",
      "email-infra-readiness", "email-sequence-manager", "experiment-design", "find-leads",
      "icp-onboarding", "kickoff", "launch-outreach", "lead-magnet-brainstorm", "lead-quality",
      "local-business-leads", "lookalike-leads", "personalization-pattern", "pipeline-status",
      "positive-reply-scoring", "sender-health", "weekly-rhythm",
    ]);
  });

  it("every skill has an APEX/HERMES/NEXUS owner and a permission scope", () => {
    for (const s of ACA_SKILLS) {
      expect(["APEX", "HERMES", "NEXUS"]).toContain(s.owner);
      expect(["read_only", "draft_only", "approval_gated", "outbound_disabled"]).toContain(s.permissionScope);
      expect(s.output.length).toBeGreaterThan(0);
    }
  });

  it("outreach execution skills are outbound_disabled", () => {
    expect(acaSkill("launch-outreach").permissionScope).toBe("outbound_disabled");
    expect(acaSkill("email-sequence-manager").permissionScope).toBe("outbound_disabled");
  });

  it("notes site lists 30 commands with 3 absent, and rejects unknown skills", () => {
    expect(ACA_SITE_COMMAND_COUNT).toBe(30);
    expect(ACA_ABSENT_COMMAND_COUNT).toBe(3);
    expect(() => acaSkill("some-absent-command")).toThrow(/27 verified/);
  });

  it("ACA FSL posture: internal/agency allowed, competing resale prohibited", () => {
    expect(ACA_PLATFORM_POSTURE.license).toBe("FSL-1.1-ALv2");
    expect(ACA_PLATFORM_POSTURE.competingResaleProhibited).toBe(true);
    expect(ACA_PLATFORM_POSTURE.mcpSchemasPublic).toBe(false);
    expect(assertAcaUseAllowed({ purpose: "internal" }).allowed).toBe(true);
    expect(assertAcaUseAllowed({ purpose: "agency_client" }).allowed).toBe(true);
    expect(() => assertAcaUseAllowed({ purpose: "competing_resale" })).toThrow(/FSL/);
    expect(() => assertAcaUseAllowed({ purpose: "vendored_service" })).toThrow(/FSL/);
  });

  it("MCP adapter interface is disabled with no endpoint behavior", () => {
    expect(DISABLED_ACA_MCP_ADAPTER.status).toBe("disabled");
    expect(() => DISABLED_ACA_MCP_ADAPTER.invoke("kickoff", {})).toThrow(/disabled/);
    expect(() => DISABLED_ACA_MCP_ADAPTER.invoke("absent-cmd", {})).toThrow(/unknown ACA skill/);
  });
});

describe("ventures acquisition: provider abstraction", () => {
  it("provider postures: GHL authoritative, ACA disabled, Sellbird awaiting license review", () => {
    expect(providerPosture("ghl")).toMatchObject({ role: "authoritative_crm", outboundEnabled: false });
    expect(providerPosture("aca")).toMatchObject({ status: "disabled", outboundEnabled: false });
    expect(providerPosture("sellbird")).toMatchObject({
      status: "awaiting_license_review", outboundEnabled: false, role: "execution_adapter",
    });
  });

  it("normalizes email and domain for dedupe", () => {
    expect(normalizeAcquisitionEmail(" Ana+promo@Example.COM ")).toBe("ana@example.com");
    expect(emailDomain("ana@example.com")).toBe("example.com");
    expect(() => normalizeAcquisitionEmail("not-an-email")).toThrow();
  });

  it("GHL must be authoritative CRM; ACA/Sellbird cannot own records", () => {
    const c = coordinator();
    expect(() => c.registerCampaign({
      id: "c1", businessId: "b1", name: "X", authoritativeCrm: "sellbird", executionProvider: "sellbird",
    })).toThrow(/authoritative CRM/);
    expect(() => c.registerCampaign({
      id: "c2", businessId: "b1", name: "X", authoritativeCrm: "aca", executionProvider: "aca",
    })).toThrow(/authoritative CRM/);
  });

  it("one execution provider per campaign is enforced", () => {
    const c = coordinator();
    const first = c.registerCampaign({
      id: "camp-1", businessId: "b1", name: "Launch", authoritativeCrm: "ghl", executionProvider: "ghl",
    });
    expect(first.duplicate).toBe(false);
    expect(first.campaign.outboundEnabled).toBe(false);
    const again = c.registerCampaign({
      id: "camp-1", businessId: "b1", name: "Launch", authoritativeCrm: "ghl", executionProvider: "ghl",
    });
    expect(again.duplicate).toBe(true);
    expect(() => c.registerCampaign({
      id: "camp-1", businessId: "b1", name: "Launch", authoritativeCrm: "ghl", executionProvider: "aca",
    })).toThrow(/one execution provider/);
  });

  it("ACA/Sellbird campaigns register blocked by posture, draft only", () => {
    const c = coordinator();
    expect(c.registerCampaign({
      id: "camp-aca", businessId: "b1", name: "A", authoritativeCrm: "ghl", executionProvider: "aca",
    }).campaign.status).toBe("blocked_provider_posture");
    expect(c.registerCampaign({
      id: "camp-sb", businessId: "b1", name: "S", authoritativeCrm: "ghl", executionProvider: "sellbird",
    }).campaign.status).toBe("blocked_provider_posture");
    expect(() => c.enrollInSequence({ campaignId: "camp-sb", email: "ana@example.com" }))
      .toThrow(/awaiting_license_review/);
    expect(() => c.enrollInSequence({ campaignId: "camp-aca", email: "ana@example.com" }))
      .toThrow(/disabled/);
  });

  it("contact dedup by normalized email, same-domain contacts reported", () => {
    const c = coordinator();
    const first = c.registerContact({ businessId: "b1", email: "Ana+news@Example.com" });
    expect(first.duplicate).toBe(false);
    expect(first.contact.email).toBe("ana@example.com");
    const dupe = c.registerContact({ businessId: "b1", email: "ana@example.com" });
    expect(dupe.duplicate).toBe(true);
    expect(dupe.contact.id).toBe(first.contact.id);
    const colleague = c.registerContact({ businessId: "b1", email: "bob@example.com" });
    expect(colleague.sameDomainContactIds).toContain(first.contact.id);
    // Businesses stay isolated.
    expect(c.registerContact({ businessId: "b2", email: "ana@example.com" }).duplicate).toBe(false);
  });

  it("stable external IDs cannot be remapped or reassigned", () => {
    const c = coordinator();
    const bound = c.bindExternalIdFor({ businessId: "b1", email: "ana@example.com", provider: "ghl", externalId: "ghl-1" });
    expect(bound.externalIds.ghl).toBe("ghl-1");
    expect(c.bindExternalIdFor({ businessId: "b1", email: "ana@example.com", provider: "ghl", externalId: "ghl-1" }).id).toBe(bound.id);
    expect(() => c.bindExternalIdFor({ businessId: "b1", email: "ana@example.com", provider: "ghl", externalId: "ghl-2" }))
      .toThrow(/stable/);
    expect(() => c.bindExternalIdFor({ businessId: "b1", email: "bob@example.com", provider: "ghl", externalId: "ghl-1" }))
      .toThrow(/already belongs/);
  });

  it("duplicate sequences across providers/campaigns are prevented", () => {
    const c = coordinator();
    c.registerCampaign({ id: "camp-1", businessId: "b1", name: "One", authoritativeCrm: "ghl", executionProvider: "ghl" });
    c.registerCampaign({ id: "camp-2", businessId: "b1", name: "Two", authoritativeCrm: "ghl", executionProvider: "ghl" });
    const enrolled = c.enrollInSequence({ campaignId: "camp-1", email: "ana@example.com" });
    expect(enrolled.duplicate).toBe(false);
    expect(c.enrollInSequence({ campaignId: "camp-1", email: "ANA@example.com" }).duplicate).toBe(true);
    expect(() => c.enrollInSequence({ campaignId: "camp-2", email: "ana@example.com" }))
      .toThrow(/duplicate sequences across providers/);
    c.completeEnrollment(enrolled.enrollment.id);
    expect(c.enrollInSequence({ campaignId: "camp-2", email: "ana@example.com" }).duplicate).toBe(false);
  });

  it("suppression syncs across all providers and is permanent", () => {
    const c = coordinator();
    c.registerCampaign({ id: "camp-1", businessId: "b1", name: "One", authoritativeCrm: "ghl", executionProvider: "ghl" });
    c.enrollInSequence({ campaignId: "camp-1", email: "ana@example.com" });
    const sync = c.syncSuppression({ businessId: "b1", email: "ana@example.com", reason: "opt_out", sourceProvider: "sellbird" });
    expect(sync.syncedTo).toEqual(["aca", "sellbird", "ghl"]);
    expect(sync.permanent).toBe(true);
    expect(c.isSuppressed("b1", "ana+tag@example.com")).toBe(true);
    expect(c.listEnrollments("b1")[0]?.status).toBe("stopped_opt_out");
    expect(() => c.enrollInSequence({ campaignId: "camp-1", email: "ana@example.com" })).toThrow(/suppressed/);
    expect(() => c.removeSuppression("b1", "ana@example.com")).toThrow(/permanent/);
  });

  it("event reconciliation is idempotent and opt-out events sync suppression", () => {
    const c = coordinator();
    const event = {
      id: "evt-1", businessId: "b1", provider: "ghl" as const, type: "opt_out" as const,
      contactEmail: "ana@example.com", occurredAt: "2026-12-22T00:00:00Z",
    };
    expect(c.reconcileEvent(event)).toEqual({ processed: true, duplicate: false, suppressionSynced: true });
    expect(c.reconcileEvent(event)).toEqual({ processed: false, duplicate: true, suppressionSynced: false });
    expect(c.isSuppressed("b1", "ana@example.com")).toBe(true);
    expect(() => c.reconcileEvent({ ...event, type: "reply" })).toThrow(/different payload/);
    expect(c.reconcileEvent({
      id: "evt-2", businessId: "b1", provider: "aca", type: "reply",
      contactEmail: "bob@example.com", occurredAt: "2026-12-22T00:00:00Z",
    }).suppressionSynced).toBe(false);
  });
});

describe("ventures acquisition: outreach compliance gate", () => {
  it("outbound disabled by default: cannot send even when everything else passes", () => {
    const decision = evaluateVenturesOutreachGate(gateInput());
    expect(decision.status).toBe("blocked");
    expect(decision.canSend).toBe(false);
    expect(decision.sent).toBe(false);
    expect(decision.reasons.join(" ")).toMatch(/outbound is disabled by default/);
  });

  it("fully gated + outbound enabled is ready for an authorized adapter, still not sent", () => {
    const decision = evaluateVenturesOutreachGate(gateInput({ outboundEnabled: true }));
    expect(decision).toMatchObject({ status: "ready_for_authorized_adapter", canSend: true, sent: false });
    expect(decision.reasons).toEqual([]);
  });

  it("no lawful basis / consent blocks", () => {
    const decision = evaluateVenturesOutreachGate(gateInput({
      outboundEnabled: true, consentBasis: "none", consentEvidenceRef: undefined,
    }));
    expect(decision.canSend).toBe(false);
    expect(decision.reasons.join(" ")).toMatch(/consent_basis/);
  });

  it("explicit opt-in without evidence blocks; EU requires privacy notice", () => {
    expect(evaluateVenturesOutreachGate(gateInput({
      outboundEnabled: true, consentEvidenceRef: undefined,
    })).canSend).toBe(false);
    const eu = evaluateVenturesOutreachGate(gateInput({ outboundEnabled: true, jurisdiction: "EU_EEA" }));
    expect(eu.canSend).toBe(false);
    expect(eu.reasons.join(" ")).toMatch(/privacy_notice/);
    expect(evaluateVenturesOutreachGate(gateInput({
      outboundEnabled: true, jurisdiction: "EU_EEA", privacyNoticeRef: "privacy:v1",
    })).canSend).toBe(true);
  });

  it("unverified sender identity and missing physical address block", () => {
    const decision = evaluateVenturesOutreachGate(gateInput({
      outboundEnabled: true,
      sender: { ...sender, identityVerified: false, physicalAddress: undefined },
    }));
    expect(decision.canSend).toBe(false);
    expect(decision.reasons.join(" ")).toMatch(/sender_identity/);
    expect(decision.reasons.join(" ")).toMatch(/physical_address/);
  });

  it("suppressed recipient and permanent opt-out block", () => {
    const suppressionList = new SuppressionList();
    suppressionList.add({
      businessId: "trinity-studio", contactKey: "ana@example.com", channel: "all",
      reason: "unsubscribe", source: "reply", recordedAt: "2026-12-01T00:00:00Z",
    });
    expect(evaluateVenturesOutreachGate(gateInput({ outboundEnabled: true, suppressionList })).canSend).toBe(false);
    const permanent = evaluateVenturesOutreachGate(gateInput({ outboundEnabled: true, permanentlyOptedOut: true }));
    expect(permanent.reasons.join(" ")).toMatch(/permanent opt-out/);
  });

  it("frequency cap blocks at and above the cap", () => {
    const decision = evaluateVenturesOutreachGate(gateInput({
      outboundEnabled: true, frequency: { sentInWindow: 3, maxPerWindow: 3, windowDays: 30 },
    }));
    expect(decision.canSend).toBe(false);
    expect(decision.reasons.join(" ")).toMatch(/frequency cap/);
  });

  it("missing, mismatched or expired campaign authorization blocks", () => {
    expect(evaluateVenturesOutreachGate(gateInput({
      outboundEnabled: true, campaignAuthorization: undefined,
    })).reasons.join(" ")).toMatch(/campaign authorization/);
    expect(evaluateVenturesOutreachGate(gateInput({
      outboundEnabled: true,
      campaignAuthorization: { campaignId: "other", approvedBy: "owner", approvedAt: "2026-12-22T00:00:00Z", scope: "x" },
    })).reasons.join(" ")).toMatch(/covers 'other'/);
    expect(evaluateVenturesOutreachGate(gateInput({
      outboundEnabled: true,
      campaignAuthorization: {
        campaignId: "camp-1", approvedBy: "owner", approvedAt: "2026-12-01T00:00:00Z",
        scope: "x", expiresAt: "2026-12-10T00:00:00Z",
      },
    })).reasons.join(" ")).toMatch(/expired/);
  });

  it("untruthful content blocks: deceptive subject, guaranteed claims, unevidenced claims", () => {
    expect(evaluateVenturesOutreachGate(gateInput({
      outboundEnabled: true, subject: "Re: your account",
    })).canSend).toBe(false);
    expect(evaluateVenturesOutreachGate(gateInput({
      outboundEnabled: true, body: "Guaranteed results for everyone. Unsubscribe anytime.",
    })).reasons.join(" ")).toMatch(/truthful content/);
    expect(evaluateVenturesOutreachGate(gateInput({
      outboundEnabled: true,
      contentClaims: [{ type: "testimonial", text: "They loved it" }],
    })).reasons.join(" ")).toMatch(/truthful content/);
  });

  it("ACA and Sellbird execution providers block the gate by posture", () => {
    expect(evaluateVenturesOutreachGate(gateInput({ outboundEnabled: true, provider: "aca" }))
      .reasons.join(" ")).toMatch(/ACA execution adapter is disabled/);
    expect(evaluateVenturesOutreachGate(gateInput({ outboundEnabled: true, provider: "sellbird" }))
      .reasons.join(" ")).toMatch(/awaiting_license_review/);
  });

  it("LinkedIn bypass and account rotation flags are hard rejections", () => {
    expect(() => evaluateVenturesOutreachGate(gateInput({ campaignConfig: { linkedinBypass: true } })))
      .toThrow(/LinkedIn/);
    expect(() => evaluateVenturesOutreachGate(gateInput({ campaignConfig: { accountRotation: true } })))
      .toThrow(/rotation/);
    expect(() => evaluateVenturesOutreachGate(gateInput({
      campaignConfig: { nested: { rotateAccounts: true } },
    }))).toThrow(/rotation/);
    // Explicitly disabled flags are not a request for the behavior.
    expect(evaluateVenturesOutreachGate(gateInput({
      outboundEnabled: true, campaignConfig: { linkedinBypass: false, accountRotation: false },
    })).canSend).toBe(true);
  });
});

describe("ventures acquisition: buying signals", () => {
  function signalInput(overrides: Record<string, unknown> = {}) {
    return {
      businessId: "b1", companyDomain: "example.com",
      signal: "public job posting for a growth role",
      sourceType: "public_job_posting" as const, sourceRef: "posting:123",
      observedAt: "2026-12-22T00:00:00Z", confidence: 60, ...overrides,
    };
  }

  it("records public signals as hypotheses, never facts", () => {
    const registry = new BuyingSignalRegistry(sequentialIdGenerator());
    const signal = registry.record(signalInput());
    expect(signal).toMatchObject({ status: "hypothesis", isFact: false, requiresVerification: true });
    expect(registry.list("b1")).toHaveLength(1);
  });

  it("rejects sensitive inference and private data", () => {
    const registry = new BuyingSignalRegistry();
    expect(() => registry.record(signalInput({ signal: "owner political leaning inferred" })))
      .toThrow(/sensitive/);
    expect(() => registry.record(signalInput({ sensitiveAttributes: { health: "x" } }))).toThrow(/sensitive/);
    expect(() => registry.record(signalInput({ inferredAttributes: { budget: "high" } }))).toThrow(/inferred/);
    expect(() => registry.record(signalInput({ containsPrivatePersonalData: true }))).toThrow(/private/);
  });

  it("rejects scraped/purchased sources and bad confidence/domain", () => {
    const registry = new BuyingSignalRegistry();
    expect(() => registry.record(signalInput({ sourceType: "scraped" }))).toThrow(/prohibited/);
    expect(() => registry.record(signalInput({ confidence: 101 }))).toThrow(/confidence/);
    expect(() => registry.record(signalInput({ companyDomain: "ana@example.com" }))).toThrow(/bare domain/);
  });
});

describe("ventures acquisition: inbound funnel", () => {
  function funnel(): InboundFunnel {
    return new InboundFunnel({ clock: fixedClock("2026-12-22T00:00:00Z"), ids: sequentialIdGenerator() });
  }
  function started(f: InboundFunnel) {
    return f.start({
      businessId: "b1",
      attribution: { contentId: "content-1", landingId: "landing-1", campaignId: "camp-1", utmSource: "newsletter" },
      idempotencyKey: "journey-key-1",
    });
  }

  it("has the 10-stage funnel in order", () => {
    expect([...INBOUND_FUNNEL_STAGES]).toEqual([
      "content", "landing", "voluntary_submit", "consent_record", "qualification",
      "crm_opportunity", "authorized_follow_up", "appointment_or_checkout",
      "verified_sale", "onboarding",
    ]);
  });

  it("start is idempotent and attribution is preserved", () => {
    const f = funnel();
    const first = started(f);
    expect(first.journey.stage).toBe("content");
    const dupe = started(f);
    expect(dupe.duplicate).toBe(true);
    expect(dupe.journey.id).toBe(first.journey.id);
    expect(dupe.journey.attribution).toMatchObject({ contentId: "content-1", landingId: "landing-1", utmSource: "newsletter" });
  });

  it("walks the full funnel with evidence at every gate", () => {
    const f = funnel();
    const { journey } = started(f);
    const id = journey.id;
    f.advance(id, "landing", { evidenceRef: "view:1" });
    f.advance(id, "voluntary_submit", { evidenceRef: "submit:1", voluntary: true, email: "Ana@Example.com" });
    f.advance(id, "consent_record", { evidenceRef: "consent:1", consentEvidenceRef: "consent:1" });
    f.advance(id, "qualification", { evidenceRef: "icp:1", qualificationScore: 80 });
    f.advance(id, "crm_opportunity", { evidenceRef: "ghl:opp-1", crmOpportunityExternalId: "ghl-opp-1" });
    f.advance(id, "authorized_follow_up", { evidenceRef: "auth:1", followUpAuthorizationRef: "auth:1" });
    f.advance(id, "appointment_or_checkout", { evidenceRef: "appt:1", appointmentOrCheckoutRef: "appt-1" });
    f.advance(id, "verified_sale", { evidenceRef: "pay:1", verifiedSaleEvidenceRef: "payment:1" });
    const done = f.advance(id, "onboarding", { evidenceRef: "onboard:1" });
    expect(done.stage).toBe("onboarding");
    expect(done.email).toBe("ana@example.com");
    expect(done.history).toHaveLength(10);
  });

  it("rejects skipping, going backwards and missing evidence", () => {
    const f = funnel();
    const { journey } = started(f);
    expect(() => f.advance(journey.id, "qualification", { evidenceRef: "x", qualificationScore: 50 }))
      .toThrow(/forward-only/);
    f.advance(journey.id, "landing", { evidenceRef: "view:1" });
    expect(() => f.advance(journey.id, "content", { evidenceRef: "x" })).toThrow(/forward-only/);
    expect(() => f.advance(journey.id, "voluntary_submit", { evidenceRef: "x", email: "ana@example.com" }))
      .toThrow(/voluntary/);
    f.advance(journey.id, "voluntary_submit", { evidenceRef: "s:1", voluntary: true, email: "ana@example.com" });
    expect(() => f.advance(journey.id, "consent_record", { evidenceRef: "x" })).toThrow(/consent evidence/);
  });

  it("duplicate submit for same email+landing is prevented", () => {
    const f = funnel();
    const first = started(f).journey;
    f.advance(first.id, "landing", { evidenceRef: "view:1" });
    f.advance(first.id, "voluntary_submit", { evidenceRef: "s:1", voluntary: true, email: "ana@example.com" });
    const second = f.start({
      businessId: "b1",
      attribution: { contentId: "content-2", landingId: "landing-1" },
      idempotencyKey: "journey-key-2",
    }).journey;
    f.advance(second.id, "landing", { evidenceRef: "view:2" });
    expect(() => f.advance(second.id, "voluntary_submit", {
      evidenceRef: "s:2", voluntary: true, email: "ANA@example.com",
    })).toThrow(/duplicate inbound submit/);
  });

  it("verified sale requires payment evidence, follow-up requires authorization", () => {
    const f = funnel();
    const { journey } = started(f);
    const id = journey.id;
    f.advance(id, "landing", { evidenceRef: "view:1" });
    f.advance(id, "voluntary_submit", { evidenceRef: "s:1", voluntary: true, email: "ana@example.com" });
    f.advance(id, "consent_record", { evidenceRef: "c:1", consentEvidenceRef: "c:1" });
    f.advance(id, "qualification", { evidenceRef: "q:1", qualificationScore: 70 });
    expect(() => f.advance(id, "crm_opportunity", { evidenceRef: "x" })).toThrow(/GHL/);
    f.advance(id, "crm_opportunity", { evidenceRef: "g:1", crmOpportunityExternalId: "ghl-1" });
    expect(() => f.advance(id, "authorized_follow_up", { evidenceRef: "x" })).toThrow(/authorization/);
    f.advance(id, "authorized_follow_up", { evidenceRef: "a:1", followUpAuthorizationRef: "a:1" });
    f.advance(id, "appointment_or_checkout", { evidenceRef: "appt:1", appointmentOrCheckoutRef: "appt-1" });
    expect(() => f.advance(id, "verified_sale", { evidenceRef: "x" })).toThrow(/not revenue/);
  });
});

describe("ventures acquisition: ICP, replies, enablement", () => {
  it("ICP scoring is evidence-weighted with grades", () => {
    const score = scoreIcp([
      { criterion: "team size 10-50", points: 40, met: true, evidenceRef: "site:about" },
      { criterion: "uses a CRM", points: 30, met: true, evidenceRef: "form:answer" },
      { criterion: "budget confirmed", points: 30, met: false, evidenceRef: "call:notes" },
    ]);
    expect(score).toMatchObject({ score: 70, grade: "qualified", earnedPoints: 70, totalPoints: 100 });
    expect(scoreIcp([{ criterion: "x", points: 10, met: false, evidenceRef: "e:1" }]).grade).toBe("unqualified");
  });

  it("ICP scoring rejects sensitive criteria and missing evidence", () => {
    expect(() => scoreIcp([{ criterion: "religion of owner", points: 10, met: true, evidenceRef: "e:1" }]))
      .toThrow(/sensitive/);
    expect(() => scoreIcp([{ criterion: "team size", points: 10, met: true, evidenceRef: "" }]))
      .toThrow(/evidence/);
    expect(() => scoreIcp([])).toThrow(/at least one/);
  });

  it("reply classification: positive scoring and human routing", () => {
    const positive = classifyAcquisitionReply({ text: "Interested — can we book a demo call?" });
    expect(positive.classification).toBe("positive");
    expect(positive.positiveScore).toBeGreaterThanOrEqual(70);
    expect(positive.humanReviewRequired).toBe(true);
    expect(classifyAcquisitionReply({ text: "Not interested, thanks" }).classification).toBe("not_interested");
    expect(classifyAcquisitionReply({ text: "Too expensive for our budget" }).classification).toBe("objection");
    expect(classifyAcquisitionReply({ text: "What does onboarding include?" }).classification).toBe("question");
    expect(classifyAcquisitionReply({ text: "Out of office until Monday" }).classification).toBe("out_of_office");
    expect(classifyAcquisitionReply({ text: "Wrong person, I left the company" }).classification).toBe("wrong_person");
    expect(classifyAcquisitionReply({ text: "Please talk to our ops lead" }).classification).toBe("referral");
    expect(classifyAcquisitionReply({ text: "Our lawyer will review this" }).classification).toBe("legal");
  });

  it("unsubscribe/complaint replies sync permanent suppression via coordinator", () => {
    const c = coordinator();
    const outcome = classifyAcquisitionReply({
      text: "Unsubscribe me", coordinator: c, businessId: "b1", email: "ana@example.com",
    });
    expect(outcome).toMatchObject({ classification: "unsubscribe", suppressionApplied: true, positiveScore: 0 });
    expect(c.isSuppressed("b1", "ana@example.com")).toBe(true);
    const complaint = classifyAcquisitionReply({
      text: "This is spam, reported", coordinator: c, businessId: "b1", email: "bob@example.com",
    });
    expect(complaint).toMatchObject({ classification: "complaint", suppressionApplied: true, humanReviewRequired: true });
    expect(c.isSuppressed("b1", "bob@example.com")).toBe(true);
  });

  it("enablement drafts come from verified facts only", () => {
    const artifact = generateSalesEnablementArtifact({
      type: "one_pager", title: "Overview", businessId: "b1",
      facts: [{ claim: "Founded in 2024", evidenceRef: "registry:1" }],
    }, sequentialIdGenerator());
    expect(artifact).toMatchObject({ status: "draft", sent: false, approvalRequired: false });
    expect(() => generateSalesEnablementArtifact({
      type: "script", title: "Script", businessId: "b1",
      facts: [{ claim: "Market leader", evidenceRef: "" }],
    })).toThrow(/evidence/);
  });

  it("fabricated testimonial/case-study claims are rejected", () => {
    expect(() => generateSalesEnablementArtifact({
      type: "testimonial_sheet", title: "Quotes", businessId: "b1",
      claims: [{ type: "testimonial", text: "Best ever — a happy client" }],
    })).toThrow(/fabricated/);
    expect(() => generateSalesEnablementArtifact({
      type: "case_study", title: "Case", businessId: "b1",
      claims: [{ type: "case_study", text: "Client X doubled sales" }],
    })).toThrow(/fabricated/);
    const ok = generateSalesEnablementArtifact({
      type: "case_study", title: "Case", businessId: "b1",
      claims: [{
        type: "case_study", text: "Client X pilot outcome",
        evidenceRef: "case:1", consentRef: "consent:case-1", attribution: "Client X",
      }],
    });
    expect(ok.status).toBe("draft");
  });

  it("pricing/contract approval gate blocks unapproved drafts", () => {
    const blocked = generateSalesEnablementArtifact({
      type: "proposal", title: "Proposal", businessId: "b1",
      pricing: { priceMinor: 100_00, currency: "usd" }, includesContractTerms: true,
    });
    expect(blocked.approvalRequired).toBe(true);
    expect(blocked.status).toBe("draft");
    expect(blocked.blockedReasons.join(" ")).toMatch(/approval gate/);
    expect(blocked.pricing).toEqual({ priceMinor: 100_00, currency: "USD" });

    const pricingOnlyApproval = generateSalesEnablementArtifact({
      type: "proposal", title: "Proposal", businessId: "b1",
      pricing: { priceMinor: 100_00, currency: "USD" }, includesContractTerms: true,
      approval: { approvedBy: "owner", scope: "pricing approved", approvedAt: "2026-12-22T00:00:00Z" },
    });
    expect(pricingOnlyApproval.status).toBe("draft"); // contract not covered

    const approved = generateSalesEnablementArtifact({
      type: "proposal", title: "Proposal", businessId: "b1",
      pricing: { priceMinor: 100_00, currency: "USD" }, includesContractTerms: true,
      approval: { approvedBy: "owner", scope: "pricing and contract approved", approvedAt: "2026-12-22T00:00:00Z" },
    });
    expect(approved).toMatchObject({ status: "approved_draft", sent: false, blockedReasons: [] });
  });

  it("counts summarize the partition honestly", () => {
    expect(venturesAcquisitionCounts()).toEqual({
      acaSkills: 27,
      acaTracks: { strategy: 5, audience: 6, outreach: 5, deliverability: 5, content: 1, operations: 5 },
      acaSiteCommandsListed: 30,
      acaAbsentCommands: 3,
      providers: 3,
      authoritativeCrm: "ghl",
      funnelStages: 10,
      replyClasses: 11,
      outboundEnabled: false,
      acaAdapterStatus: "disabled",
      sellbirdLicenseReview: "awaiting_license_review",
      sellbirdOutboundEnabled: false,
      regimeExample: "STRICTEST_DEFAULT",
    });
  });
});
