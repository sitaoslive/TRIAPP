import { describe, expect, it } from "vitest";
import { fixedClock, sequentialIdGenerator } from "../src/modules/revenue-engine/types.js";
import {
  IdempotentEventProcessor,
  SuppressionList,
  assertNoAbuseConfig,
  describeEmailInfrastructure,
  evaluateOutreachCompliance,
  processEmailEvent,
  signWebhookPayload,
  verifySignedWebhook,
  type EmailInfrastructureInput,
  type SenderIdentity,
} from "../src/modules/growth/compliance.js";
import {
  SalesEngine,
  UnifiedCrmRegistry,
  validateProposalClaims,
  type LeadInput,
} from "../src/modules/growth/sales.js";

const sender: SenderIdentity = {
  legalName: "Trinity Studio LLC",
  fromName: "Trinity Studio",
  fromAddress: "hello@trinity.example",
  replyTo: "hello@trinity.example",
  physicalAddress: "100 Main St, Austin, TX 78701",
  identityVerified: true,
};

function leadInput(overrides: Partial<LeadInput> = {}): LeadInput {
  return {
    businessId: "trinity-studio",
    displayName: "Ana Example",
    email: "ana@example.com",
    jurisdiction: "US",
    provenance: { sourceType: "first_party_form", sourceRef: "form:contact-1", capturedAt: "2026-12-01T00:00:00Z" },
    consent: { basis: "explicit_opt_in", evidenceRef: "consent:ana-1", channels: ["email", "sms"] },
    ...overrides,
  };
}

function engine(outboundEnabled = false): SalesEngine {
  return new SalesEngine({
    businessId: "trinity-studio",
    clock: fixedClock("2026-12-20T00:00:00Z"),
    ids: sequentialIdGenerator(),
    outboundEnabled,
  });
}

function readyInfra(): EmailInfrastructureInput {
  const pass = { status: "pass" as const, checkedAt: "2026-12-19T00:00:00Z", evidenceRef: "dns-check:1" };
  return {
    businessId: "trinity-studio",
    provider: "dedicated-provider",
    sendingDomain: "trinity.example",
    credentialRef: "vault:trinity/email/provider",
    credentialScopes: ["send:email"],
    auth: { spf: pass, dkim: pass, dmarc: pass },
    bounceHandling: true,
    suppressionHandling: true,
    unsubscribeHandling: true,
    webhook: { signingSecretRef: "vault:trinity/email/webhook", algorithm: "hmac-sha256", replayWindowSeconds: 300 },
    accountType: "dedicated_marketing",
    unattendedUse: true,
  };
}

describe("G5 sales: leads, provenance, consent", () => {
  it("accepts a first-party lead and dedupes by normalized email", () => {
    const sales = engine();
    const first = sales.addLead(leadInput());
    expect(first.duplicate).toBe(false);
    expect(first.lead.suppressionStatus).toBe("active");
    const again = sales.addLead(leadInput({ email: " ANA@example.com " }));
    expect(again.duplicate).toBe(true);
    expect(again.lead.id).toBe(first.lead.id);
  });

  it("rejects leads without provenance/consent and purchased/scraped sources", () => {
    const sales = engine();
    expect(() => sales.addLead(leadInput({
      provenance: { sourceType: "purchased_list" as never, sourceRef: "x", capturedAt: "2026-12-01T00:00:00Z" },
    }))).toThrow(/prohibited/);
    expect(() => sales.addLead(leadInput({
      provenance: { sourceType: "scraped" as never, sourceRef: "x", capturedAt: "2026-12-01T00:00:00Z" },
    }))).toThrow(/prohibited/);
    expect(() => sales.addLead(leadInput({ consent: { basis: "none", channels: ["email"] } })))
      .toThrow(/consent basis/);
    expect(() => sales.addLead(leadInput({ consent: { basis: "explicit_opt_in", channels: ["email"] } })))
      .toThrow(/evidence/);
    expect(() => sales.addLead(leadInput({
      provenance: { sourceType: "partner_authorized", sourceRef: "partner:1", capturedAt: "2026-12-01T00:00:00Z" },
    }))).toThrow(/authorizationRef/);
    expect(() => sales.addLead(leadInput({ businessId: "other-business" }))).toThrow(/isolated/);
  });

  it("rejects sensitive inference and fabricated personalization", () => {
    const sales = engine();
    expect(() => sales.addLead(leadInput({ sensitiveAttributes: { health: "inferred" } })))
      .toThrow(/sensitive/);
    expect(() => sales.addLead(leadInput({ personalizationFacts: [{ claim: "loves our product", evidenceRef: "" }] })))
      .toThrow(/fabricated personalization/);
    expect(() => sales.addLead(leadInput({
      personalizationFacts: [{ claim: "political leaning is X", evidenceRef: "ev:1" }],
    }))).toThrow(/sensitive/);
  });

  it("records legitimate research and evidence-weighted qualification only", () => {
    const sales = engine();
    const { lead } = sales.addLead(leadInput());
    const research = sales.recordResearch({
      leadId: lead.id, sourceType: "public_company_website", sourceRef: "https://example.com/about",
      observedAt: "2026-12-19T00:00:00Z",
      facts: [{ claim: "company sells widgets", evidenceRef: "https://example.com/about" }],
    });
    expect(research.facts).toHaveLength(1);
    expect(() => sales.recordResearch({
      leadId: lead.id, sourceType: "unauthorized_scraping" as never, sourceRef: "x",
      observedAt: "2026-12-19T00:00:00Z", facts: [],
    })).toThrow(/prohibited/);
    expect(() => sales.recordResearch({
      leadId: lead.id, sourceType: "existing_crm_record", sourceRef: "crm:1",
      observedAt: "2026-12-19T00:00:00Z", facts: [], containsPrivatePersonalData: true,
    })).toThrow(/private personal data/);

    const qual = sales.qualifyLead({
      leadId: lead.id,
      criteria: [
        { criterion: "budget confirmed", points: 40, met: true, evidenceRef: "call:1" },
        { criterion: "decision maker", points: 40, met: true, evidenceRef: "form:1" },
        { criterion: "timeline this quarter", points: 20, met: false, evidenceRef: "call:1" },
      ],
    });
    expect(qual.score).toBe(80);
    expect(qual.grade).toBe("qualified");
    expect(() => sales.qualifyLead({
      leadId: lead.id,
      criteria: [{ criterion: "religion matches", points: 10, met: true, evidenceRef: "x" }],
    })).toThrow(/sensitive/);
    expect(() => sales.qualifyLead({
      leadId: lead.id,
      criteria: [{ criterion: "budget", points: 10, met: true, evidenceRef: "" }],
    })).toThrow(/evidence/);
  });
});

describe("G5 sales: pipeline, appointments, proposals", () => {
  it("pipeline (even won) is never reported as revenue", () => {
    const sales = engine();
    const { lead } = sales.addLead(leadInput());
    const opp = sales.createOpportunity({
      leadId: lead.id, name: "Studio package", estimatedValueMinor: 100_000, currency: "USD", probabilityBps: 5000,
    });
    sales.createOpportunity({
      leadId: lead.id, name: "Second", estimatedValueMinor: 50_000, currency: "USD", probabilityBps: 10_000,
    });
    let summary = sales.pipelineSummary("USD");
    expect(summary.openPipelineMinor).toBe(150_000);
    expect(summary.weightedPipelineMinor).toBe(100_000);
    expect(summary.recognizedRevenueMinor).toBe(0);
    sales.setOpportunityStage(opp.id, "won");
    summary = sales.pipelineSummary("USD");
    expect(summary.wonPipelineMinor).toBe(100_000);
    expect(summary.recognizedRevenueMinor).toBe(0);
    expect(summary.note).toMatch(/not revenue/);
  });

  it("only confirmed appointments count", () => {
    const sales = engine();
    const { lead } = sales.addLead(leadInput());
    const proposed = sales.scheduleAppointment({
      leadId: lead.id, startsAt: "2026-12-22T10:00:00Z", endsAt: "2026-12-22T10:30:00Z", confirmedByLead: false,
    });
    expect(proposed.status).toBe("proposed");
    expect(sales.countConfirmedAppointments()).toBe(0);
    expect(() => sales.scheduleAppointment({
      leadId: lead.id, startsAt: "2026-12-22T11:00:00Z", endsAt: "2026-12-22T11:30:00Z", confirmedByLead: true,
    })).toThrow(/confirmation evidence/);
    sales.scheduleAppointment({
      leadId: lead.id, startsAt: "2026-12-22T12:00:00Z", endsAt: "2026-12-22T12:30:00Z",
      confirmedByLead: true, confirmationEvidenceRef: "booking:123",
    });
    expect(sales.countConfirmedAppointments()).toBe(1);
  });

  it("rejects fabricated testimonials/results in proposals", () => {
    expect(() => validateProposalClaims([{ type: "testimonial", text: '"Amazing!" — Happy Client' }]))
      .toThrow(/fabricated testimonials/);
    expect(() => validateProposalClaims([{ type: "result", text: "Clients grew 300%" }]))
      .toThrow(/fabricated results/);
    expect(() => validateProposalClaims([{ type: "capability", text: "Guaranteed revenue results" }]))
      .toThrow(/unsubstantiated/);
    const ok = validateProposalClaims([
      { type: "testimonial", text: '"Great work"', evidenceRef: "review:1", consentRef: "consent:q1", attribution: "Ana, Example Co" },
      { type: "metric", text: "12 projects delivered", evidenceRef: "ledger:2026", scope: "calendar 2026" },
      { type: "capability", text: "We build brand identities" },
    ]);
    expect(ok).toHaveLength(3);
  });
});

describe("G5 sales: outreach drafts, send gate, replies", () => {
  it("suppressed lead outreach is blocked at draft and send gate", () => {
    const sales = engine(true);
    const { lead } = sales.addLead(leadInput());
    const draft = sales.createOutreachDraft({
      leadId: lead.id, channel: "email", subject: "Your studio inquiry", sender,
      body: "Thanks for your inquiry. Unsubscribe anytime.",
    });
    expect(draft.status).toBe("draft");
    sales.suppressLead(lead.id, "opt_out", "manual:request");
    expect(sales.getLead(lead.id).suppressionStatus).toBe("suppressed");
    expect(() => sales.createOutreachDraft({
      leadId: lead.id, channel: "sms", sender, body: "Hi. Reply STOP to opt out.",
    })).toThrow(/suppressed/);
    const gate = sales.evaluateSendGate({
      draftId: draft.id,
      approval: { approvedBy: "owner", approvedAt: "2026-12-20T00:00:00Z", scope: "single email" },
      emailInfrastructure: readyInfra(),
    });
    expect(gate.status).toBe("blocked");
    expect(gate.sent).toBe(false);
    expect(gate.reasons.join(" ")).toMatch(/suppressed/);
  });

  it("send gate requires outbound flag + approval + compliance + ready infra; never sends", () => {
    const body = "Thanks for your inquiry about a brand package. Unsubscribe anytime.";
    // Outbound disabled by default.
    const off = engine();
    expect(off.isOutboundEnabled()).toBe(false);
    const { lead: leadOff } = off.addLead(leadInput());
    const draftOff = off.createOutreachDraft({ leadId: leadOff.id, channel: "email", subject: "Hello", body, sender });
    const blocked = off.evaluateSendGate({
      draftId: draftOff.id,
      approval: { approvedBy: "owner", approvedAt: "2026-12-20T00:00:00Z", scope: "single" },
      emailInfrastructure: readyInfra(),
    });
    expect(blocked.status).toBe("blocked");
    expect(blocked.reasons.join(" ")).toMatch(/outbound sending is disabled/);

    const on = engine(true);
    const { lead } = on.addLead(leadInput());
    const draft = on.createOutreachDraft({ leadId: lead.id, channel: "email", subject: "Hello", body, sender });
    const noApproval = on.evaluateSendGate({ draftId: draft.id, emailInfrastructure: readyInfra() });
    expect(noApproval.status).toBe("blocked");
    expect(noApproval.reasons.join(" ")).toMatch(/approval/);
    const noInfra = on.evaluateSendGate({
      draftId: draft.id,
      approval: { approvedBy: "owner", approvedAt: "2026-12-20T00:00:00Z", scope: "single" },
    });
    expect(noInfra.status).toBe("blocked");
    expect(noInfra.reasons.join(" ")).toMatch(/not_configured/);
    const ready = on.evaluateSendGate({
      draftId: draft.id,
      approval: { approvedBy: "owner", approvedAt: "2026-12-20T00:00:00Z", scope: "single" },
      emailInfrastructure: readyInfra(),
    });
    expect(ready.status).toBe("ready_to_send");
    expect(ready.sent).toBe(false);
    expect(ready.compliance.allowed).toBe(true);
  });

  it("unsubscribe reply is deterministic and honored immediately across channels", () => {
    const sales = engine(true);
    const { lead } = sales.addLead(leadInput());
    const outcome = sales.classifyReply({ leadId: lead.id, text: "Please unsubscribe me", channel: "email" });
    expect(outcome.classification).toBe("unsubscribe");
    expect(outcome.suppressionApplied).toBe(true);
    expect(outcome.humanReviewRequired).toBe(false);
    // Cross-channel: sms is suppressed too, even though opt-out came by email.
    expect(sales.suppressionList.isSuppressed("trinity-studio", "ana@example.com", "sms")).toBe(true);
    expect(() => sales.createOutreachDraft({
      leadId: lead.id, channel: "sms", sender, body: "Hi. STOP to opt out.",
    })).toThrow(/suppressed/);
    const stop = sales.classifyReply({ leadId: lead.id, text: "STOP", channel: "sms" });
    expect(stop.classification).toBe("unsubscribe");
  });

  it("complaints, contracts, legal and negotiation go to human review", () => {
    const sales = engine();
    const { lead } = sales.addLead(leadInput());
    expect(sales.classifyReply({ leadId: lead.id, text: "My lawyer will review this", channel: "email" }))
      .toMatchObject({ classification: "legal", humanReviewRequired: true });
    expect(sales.classifyReply({ leadId: lead.id, text: "Send the contract terms", channel: "email" }))
      .toMatchObject({ classification: "contract", humanReviewRequired: true });
    expect(sales.classifyReply({ leadId: lead.id, text: "Can you offer a discount? Too expensive", channel: "email" }))
      .toMatchObject({ classification: "negotiation", humanReviewRequired: true });
    const complaint = sales.classifyReply({ leadId: lead.id, text: "This is spam, I have a complaint", channel: "email" });
    expect(complaint).toMatchObject({ classification: "complaint", humanReviewRequired: true, suppressionApplied: true });
    expect(sales.getLead(lead.id).suppressionStatus).toBe("suppressed");
  });
});

describe("G5 compliance engine", () => {
  function complianceInput(overrides: Record<string, unknown> = {}) {
    return {
      businessId: "trinity-studio",
      jurisdiction: "US" as const,
      channel: "email" as const,
      recipientKey: "ana@example.com",
      consentBasis: "explicit_opt_in" as const,
      consentEvidenceRef: "consent:ana-1",
      isCommercial: true,
      sender,
      subject: "Your inquiry",
      body: "Hello. Unsubscribe anytime.",
      hasUnsubscribeMechanism: true,
      suppressionList: new SuppressionList(),
      ...overrides,
    };
  }

  it("allows a compliant CAN-SPAM send and blocks each failure mode", () => {
    expect(evaluateOutreachCompliance(complianceInput()).allowed).toBe(true);
    const noConsent = evaluateOutreachCompliance(complianceInput({ consentBasis: "none", consentEvidenceRef: undefined }));
    expect(noConsent.allowed).toBe(false);
    expect(noConsent.failures.join(" ")).toMatch(/consent_basis/);
    const noAddress = evaluateOutreachCompliance(complianceInput({
      sender: { ...sender, physicalAddress: undefined },
    }));
    expect(noAddress.failures.join(" ")).toMatch(/physical_address/);
    const noUnsub = evaluateOutreachCompliance(complianceInput({ hasUnsubscribeMechanism: false }));
    expect(noUnsub.failures.join(" ")).toMatch(/unsubscribe_mechanism/);
    const fakeSender = evaluateOutreachCompliance(complianceInput({
      sender: { ...sender, identityVerified: false },
    }));
    expect(fakeSender.failures.join(" ")).toMatch(/sender_identity/);
    const deceptive = evaluateOutreachCompliance(complianceInput({ subject: "Re: your account — you have won" }));
    expect(deceptive.failures.join(" ")).toMatch(/subject_truth/);
  });

  it("GDPR/ePrivacy and CASL are stricter than CAN-SPAM", () => {
    const eu = evaluateOutreachCompliance(complianceInput({
      jurisdiction: "EU_EEA", consentBasis: "legitimate_interest_b2b",
      legitimateInterestAssessmentRef: "lia:1", privacyNoticeRef: "privacy:v1",
    }));
    expect(eu.regime).toBe("GDPR_EPRIVACY");
    expect(eu.allowed).toBe(false);
    const euSoft = evaluateOutreachCompliance(complianceInput({
      jurisdiction: "EU_EEA", consentBasis: "soft_opt_in_existing_customer", privacyNoticeRef: "privacy:v1",
      softOptIn: {
        existingCustomer: true, similarProductsOrServices: true,
        optOutOfferedAtCollection: true, optOutInEveryMessage: true,
      },
    }));
    expect(euSoft.allowed).toBe(true);
    const euSoftBroken = evaluateOutreachCompliance(complianceInput({
      jurisdiction: "EU_EEA", consentBasis: "soft_opt_in_existing_customer", privacyNoticeRef: "privacy:v1",
      softOptIn: {
        existingCustomer: true, similarProductsOrServices: false,
        optOutOfferedAtCollection: true, optOutInEveryMessage: true,
      },
    }));
    expect(euSoftBroken.allowed).toBe(false);
    const ca = evaluateOutreachCompliance(complianceInput({
      jurisdiction: "CA", consentBasis: "existing_business_relationship", consentEvidenceRef: "order:9",
    }));
    expect(ca.regime).toBe("CASL");
    expect(ca.allowed).toBe(true);
    const caNoConsent = evaluateOutreachCompliance(complianceInput({ jurisdiction: "CA", consentBasis: "none" }));
    expect(caNoConsent.allowed).toBe(false);
  });

  it("suppression blocks compliance across channels", () => {
    const list = new SuppressionList();
    list.add({
      businessId: "trinity-studio", contactKey: "ana@example.com", channel: "email",
      reason: "unsubscribe", source: "reply", recordedAt: "2026-12-20T00:00:00Z",
    });
    const decision = evaluateOutreachCompliance(complianceInput({ suppressionList: list, channel: "sms" }));
    expect(decision.allowed).toBe(false);
    expect(decision.failures.join(" ")).toMatch(/suppression/);
    // Hard bounce only suppresses its own channel.
    const bounces = new SuppressionList();
    bounces.add({
      businessId: "trinity-studio", contactKey: "ana@example.com", channel: "email",
      reason: "hard_bounce", source: "provider", recordedAt: "2026-12-20T00:00:00Z",
    });
    expect(bounces.isSuppressed("trinity-studio", "ana@example.com", "email")).toBe(true);
    expect(bounces.isSuppressed("trinity-studio", "ana@example.com", "sms")).toBe(false);
  });

  it("rejects rotation/evasion/fake-identity config anywhere", () => {
    expect(() => assertNoAbuseConfig({ domainRotation: true })).toThrow(/domain rotation/);
    expect(() => assertNoAbuseConfig({ campaign: { rotate_accounts: 5 } })).toThrow(/account rotation/);
    expect(() => assertNoAbuseConfig({ bypassSuppression: true })).toThrow(/suppression/);
    expect(() => assertNoAbuseConfig({ fakeIdentity: "someone-else" })).toThrow(/fake/);
    expect(() => assertNoAbuseConfig({ purchasedList: "list.csv" })).toThrow(/purchased/);
    expect(() => assertNoAbuseConfig({ domainRotation: false, sender: "real" })).not.toThrow();
    expect(() => evaluateOutreachCompliance(complianceInput({
      campaignConfig: { senderRotation: true },
    }))).toThrow(/rotation/);
  });
});

describe("G5 email infrastructure + webhooks", () => {
  it("honest not_configured, blocked on failed auth / consumer unattended / over-privileged scopes", () => {
    const missing = describeEmailInfrastructure({ businessId: "trinity-studio", provider: "p" });
    expect(missing.status).toBe("not_configured");
    expect(missing.setupInstructions.length).toBeGreaterThan(0);
    expect(describeEmailInfrastructure(readyInfra()).status).toBe("ready");

    const failedDkim = readyInfra();
    failedDkim.auth = { ...failedDkim.auth!, dkim: { status: "fail", checkedAt: "2026-12-19T00:00:00Z", evidenceRef: "dns:2" } };
    expect(describeEmailInfrastructure(failedDkim).status).toBe("blocked");

    expect(describeEmailInfrastructure({ ...readyInfra(), accountType: "consumer_subscription" }).status)
      .toBe("blocked");
    expect(describeEmailInfrastructure({ ...readyInfra(), credentialScopes: ["*"] }).status).toBe("blocked");
    expect(() => describeEmailInfrastructure({ ...readyInfra(), credentialRef: "sk-live-raw-secret" }))
      .toThrow(/never a raw secret/);
    expect(() => describeEmailInfrastructure({ ...readyInfra(), domainRotation: true } as EmailInfrastructureInput))
      .toThrow(/rotation/);
  });

  it("HMAC webhook verification rejects bad signatures and replays; events are idempotent", () => {
    const secret = "fixture-webhook-secret";
    const payload = JSON.stringify({ id: "evt_1", type: "unsubscribe" });
    const ts = 1_700_000_000;
    const signature = signWebhookPayload(secret, payload, ts);
    expect(verifySignedWebhook({
      secret, payload, signatureHeader: signature, timestampSeconds: ts, nowSeconds: ts + 10,
    })).toEqual({ valid: true, reason: "ok" });
    expect(verifySignedWebhook({
      secret, payload: `${payload} `, signatureHeader: signature, timestampSeconds: ts, nowSeconds: ts + 10,
    }).reason).toBe("bad_signature");
    expect(verifySignedWebhook({
      secret: "wrong", payload, signatureHeader: signature, timestampSeconds: ts, nowSeconds: ts + 10,
    }).valid).toBe(false);
    // Replay: same valid signature outside the window is rejected.
    expect(verifySignedWebhook({
      secret, payload, signatureHeader: signature, timestampSeconds: ts, nowSeconds: ts + 10_000,
    }).reason).toBe("stale_timestamp");
    expect(verifySignedWebhook({
      secret, payload, signatureHeader: undefined, timestampSeconds: ts, nowSeconds: ts,
    }).reason).toBe("missing_signature");

    const list = new SuppressionList();
    const processor = new IdempotentEventProcessor();
    const event = {
      id: "evt_1", businessId: "trinity-studio", type: "unsubscribe" as const,
      recipientKey: "ana@example.com", occurredAt: "2026-12-20T00:00:00Z",
    };
    expect(processEmailEvent(event, list, processor))
      .toEqual({ processed: true, duplicate: false, suppressionAdded: true });
    expect(processEmailEvent(event, list, processor))
      .toEqual({ processed: false, duplicate: true, suppressionAdded: false });
    expect(list.list("trinity-studio")).toHaveLength(1);
    expect(list.isSuppressed("trinity-studio", "ana@example.com", "whatsapp")).toBe(true);
  });
});

describe("G5 unified CRM + GHL", () => {
  function registry(): UnifiedCrmRegistry {
    const crm = new UnifiedCrmRegistry(sequentialIdGenerator());
    crm.registerBusinessCrm({
      businessId: "trinity-studio", authoritativeSystem: "ghl",
      externalAccountRef: "ghl-account:authorized", adapterSystems: ["sellbird"],
    });
    return crm;
  }

  it("one authoritative CRM per business; Sellbird is adapter-only where GHL owns records", () => {
    const crm = registry();
    expect(() => crm.registerBusinessCrm({ businessId: "trinity-studio", authoritativeSystem: "sellbird" }))
      .toThrow(/already has authoritative CRM 'ghl'/);
    expect(crm.registerBusinessCrm({ businessId: "trinity-studio", authoritativeSystem: "ghl" }).authoritativeSystem)
      .toBe("ghl");
    expect(crm.describeSellbirdAdapter("trinity-studio").role).toBe("adapter_only");
    expect(crm.describeSellbirdAdapter("unknown").role).toBe("not_configured");
  });

  it("dedupe by stable external ID/email, idempotent replay, conflict + reconciliation", () => {
    const crm = registry();
    const first = crm.upsertContact({
      businessId: "trinity-studio", externalId: "ghl_1", email: "ana@example.com",
      displayName: "Ana", originSystem: "ghl", idempotencyKey: "k1",
    });
    expect(first.duplicate).toBe(false);
    const replay = crm.upsertContact({
      businessId: "trinity-studio", externalId: "ghl_1", email: "ana@example.com",
      displayName: "Ana", originSystem: "ghl", idempotencyKey: "k1",
    });
    expect(replay.duplicate).toBe(true);
    expect(replay.contact?.id).toBe(first.contact?.id);
    expect(() => crm.upsertContact({
      businessId: "trinity-studio", externalId: "ghl_2", email: "other@example.com",
      originSystem: "ghl", idempotencyKey: "k1",
    })).toThrow(/different payload/);

    // Same person via Sellbird adapter, different external ID => conflict, no overwrite.
    const clash = crm.upsertContact({
      businessId: "trinity-studio", externalId: "sellbird_9", email: "ana@example.com",
      originSystem: "sellbird", idempotencyKey: "k2",
    });
    expect(clash.conflict?.status).toBe("pending");
    expect(clash.contact?.externalId).toBe("ghl_1");
    const resolved = crm.reconcileConflict(clash.conflict!.id, "keep_existing", "owner");
    expect(resolved.status).toBe("resolved_keep_existing");
    expect(() => crm.reconcileConflict(clash.conflict!.id, "keep_existing", "owner")).toThrow(/already/);

    // Unregistered origin system is rejected.
    expect(() => crm.upsertContact({
      businessId: "trinity-studio", email: "x@example.com", originSystem: "triapp_native", idempotencyKey: "k3",
    })).toThrow(/neither the authoritative/);
  });

  it("sync loop prevention via origin tags + idempotency", () => {
    const crm = registry();
    expect(crm.planSync({
      businessId: "trinity-studio", direction: "to_authoritative", originTag: "sellbird",
      idempotencyKey: "s1", entityExternalId: "ghl_1",
    }).action).toBe("apply");
    expect(crm.planSync({
      businessId: "trinity-studio", direction: "to_authoritative", originTag: "sellbird",
      idempotencyKey: "s1", entityExternalId: "ghl_1",
    }).action).toBe("duplicate_noop");
    // Echo of a GHL-originated change written back to GHL would loop.
    expect(crm.planSync({
      businessId: "trinity-studio", direction: "to_authoritative", originTag: "ghl",
      idempotencyKey: "s2", entityExternalId: "ghl_1",
    }).action).toBe("loop_prevented");
    expect(crm.planSync({
      businessId: "trinity-studio", direction: "from_authoritative", originTag: "triapp_sync",
      idempotencyKey: "s3", entityExternalId: "ghl_1",
    }).action).toBe("loop_prevented");
  });

  it("GHL descriptor: authorized scope only, honest not_configured, official API", () => {
    const crm = registry();
    const missing = crm.describeGhlIntegration({
      businessId: "trinity-studio", accountLabel: "Alpha Vision",
      authorizedBusinessIds: ["trinity-studio"],
    });
    expect(missing.status).toBe("not_configured");
    expect(missing.setupInstructions.join(" ")).toMatch(/locationId|credential|mapping/);
    expect(missing.officialApi.baseUrl).toBe("https://services.leadconnectorhq.com");
    expect(missing.officialApi.versionHeader).toBe("2021-07-28");

    const outOfScope = crm.describeGhlIntegration({
      businessId: "lex-colombia", accountLabel: "Alpha Vision",
      authorizedBusinessIds: ["trinity-studio"],
      locationId: "loc_1", credentialRef: "vault:ghl/key", mappingRef: "mapping:lex",
    });
    expect(outOfScope.status).toBe("blocked");
    expect(outOfScope.issues.join(" ")).toMatch(/outside the authorized GHL scope/);

    const ready = crm.describeGhlIntegration({
      businessId: "trinity-studio", accountLabel: "Alpha Vision",
      authorizedBusinessIds: ["trinity-studio"],
      locationId: "loc_1", credentialRef: "vault:ghl/key", mappingRef: "mapping:trinity-studio",
    });
    expect(ready.status).toBe("ready");
    expect(() => crm.describeGhlIntegration({
      businessId: "trinity-studio", authorizedBusinessIds: ["trinity-studio"],
      locationId: "loc_1", credentialRef: "raw-api-key-value", mappingRef: "m",
    })).toThrow(/never a raw secret/);
  });
});
