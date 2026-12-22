import { describe, expect, it } from "vitest";
import { GhlSandbox } from "../src/modules/capability-brain/ghl-sandbox.js";
import { ghlAttributionState } from "../src/modules/revenue-engine/attribution-core.js";

/** Layer 13 full GHL sandbox surface. Mock only; outbound off; USD 0. */

const seed = () => {
  const ghl = new GhlSandbox();
  const contact = ghl.upsertContact({
    businessId: "biz-a", email: "Lead@Example.test", name: "Lead A", consent: true,
    tags: ["campaign-1"], customFields: { source: "sandbox" },
  });
  const pipeline = ghl.createPipeline({ businessId: "biz-a", name: "Sales", stages: ["new", "qualified", "won"] });
  const opp = ghl.createOpportunity({
    businessId: "biz-a", contactId: contact.id, pipelineId: pipeline.id, stageId: "new",
    name: "Offer A", monetaryValueMinor: 5000, campaign: "launch-1",
  });
  return { ghl, contact, pipeline, opp };
};

describe("GHL sandbox contacts/opportunities", () => {
  it("upsert dedups by business+email, merges tags/custom fields, readback version", () => {
    const { ghl, contact } = seed();
    const again = ghl.upsertContact({
      businessId: "biz-a", email: "lead@example.test", name: "Lead A2", consent: true,
      tags: ["vip"], customFields: { tier: "a" },
    });
    expect(again.id).toBe(contact.id);
    expect(again.version).toBe(2);
    expect(again.tags).toEqual(expect.arrayContaining(["campaign-1", "vip"]));
    expect(again.customFields).toMatchObject({ source: "sandbox", tier: "a" });
    expect(ghl.listContacts("biz-a")).toHaveLength(1);
  });

  it("cross-business leak refused everywhere", () => {
    const { ghl, contact, opp } = seed();
    expect(() => ghl.getContact("biz-b", contact.id)).toThrow(/cross-business/);
    expect(ghl.listContacts("biz-b")).toHaveLength(0);
    expect(() => ghl.moveOpportunityStage("biz-b", opp.id, "qualified")).toThrow(/cross-business/);
    expect(() => ghl.invoiceShape({ businessId: "biz-b", opportunityId: opp.id, amountMinor: 100, currency: "USD" }))
      .toThrow(/cross-business/);
    // Same email in another business is a separate isolated record.
    const other = ghl.upsertContact({ businessId: "biz-b", email: "lead@example.test", name: "Other", consent: true });
    expect(other.id).not.toBe(contact.id);
  });

  it("pipeline stage validation + move with readback", () => {
    const { ghl, opp } = seed();
    expect(() => ghl.moveOpportunityStage("biz-a", opp.id, "nope")).toThrow(/not in pipeline/);
    const moved = ghl.moveOpportunityStage("biz-a", opp.id, "qualified");
    expect(moved.stageId).toBe("qualified");
    expect(moved.version).toBe(2);
  });

  it("calendars, tasks, notes, invoice shapes", () => {
    const { ghl, contact, opp } = seed();
    const ev = ghl.bookCalendarEvent({ businessId: "biz-a", contactId: contact.id, title: "Call", startsAt: "2026-12-23T15:00:00.000Z" });
    expect(ev.state).toBe("booked_sandbox");
    expect(ghl.createTask({ businessId: "biz-a", contactId: contact.id, title: "Follow up" }).state).toBe("open");
    expect(ghl.addNote({ businessId: "biz-a", contactId: contact.id, body: "sandbox note" }).body).toBe("sandbox note");
    const inv = ghl.invoiceShape({ businessId: "biz-a", opportunityId: opp.id, amountMinor: 5000, currency: "usd" });
    expect(inv.state).toBe("shape_only_not_sent");
    expect(inv.paymentLinkShape).toContain("not-a-live-url");
  });
});

describe("GHL sandbox outbound-off drafts + workflows", () => {
  it("conversation/social drafts only; send always refused", () => {
    const { ghl, contact } = seed();
    const draft = ghl.draftConversation({ businessId: "biz-a", contactId: contact.id, channel: "email", body: "hello" });
    expect(draft.state).toBe("draft_only_outbound_off");
    expect(() => ghl.sendDraft("biz-a", draft.id)).toThrow(/outbound is off/);
    const social = ghl.draftSocialPost({ businessId: "biz-a", channel: "instagram", body: "promo" });
    expect(() => ghl.sendDraft("biz-a", social.id)).toThrow(/approval-gated/);
  });

  it("no-consent and suppressed contacts refused for drafts/triggers", () => {
    const ghl = new GhlSandbox();
    const noConsent = ghl.upsertContact({ businessId: "biz-a", email: "nc@example.test", name: "NC", consent: false });
    expect(() => ghl.draftConversation({ businessId: "biz-a", contactId: noConsent.id, channel: "email", body: "hi" }))
      .toThrow(/no consent/);
    const ok = ghl.upsertContact({ businessId: "biz-a", email: "ok@example.test", name: "OK", consent: true });
    ghl.suppressContact("biz-a", ok.id);
    expect(() => ghl.draftConversation({ businessId: "biz-a", contactId: ok.id, channel: "email", body: "hi" }))
      .toThrow(/suppressed/);
    expect(() => ghl.prepareWorkflowTrigger({ businessId: "biz-a", contactId: ok.id, workflowId: "wf-1" }))
      .toThrow(/consent\/suppression/);
  });

  it("workflow analyze flags outbound steps; trigger prepared not enrolled", () => {
    const { ghl, contact } = seed();
    const analysis = ghl.analyzeWorkflow({ businessId: "biz-a", workflowId: "wf-1", steps: ["tag", "send_email", "wait"] });
    expect(analysis.outboundSteps).toEqual(["send_email"]);
    expect(ghl.prepareWorkflowTrigger({ businessId: "biz-a", contactId: contact.id, workflowId: "wf-1" }).state)
      .toBe("trigger_prepared_not_enrolled");
  });
});

describe("GHL sandbox sync bindings + ambiguous POST", () => {
  it("unique bindings: reassignment and cross-business binding refused", () => {
    const { ghl, contact } = seed();
    expect(ghl.listBindings("biz-a").length).toBeGreaterThan(0);
    expect(() => ghl.bind("biz-a", "contact", contact.id, "ghl:different", 5, "ghl", true))
      .toThrow(/cannot be reassigned/);
    expect(() => ghl.bind("biz-b", "contact", "other-id", `ghl:${contact.id}`, 1, "ghl", true))
      .toThrow(/already bound/);
    expect(() => ghl.bind("biz-a", "contact", contact.id, `ghl:${contact.id}`, 0, "ghl", true))
      .toThrow(/stale_version_conflict/);
  });

  it("ambiguous POST: reconciliation required, zero retries", () => {
    const ghl = new GhlSandbox();
    ghl.simulateAmbiguousNextPost = true;
    const before = ghl.postAttempts;
    expect(() => ghl.upsertContact({ businessId: "biz-a", email: "x@example.test", name: "X", consent: true }))
      .toThrow(/ambiguous_post_outcome.*reconciliation_required/);
    expect(ghl.postAttempts).toBe(before + 1);
    expect(ghl.listContacts("biz-a")).toHaveLength(0);
  });
});

describe("campaign attribution wiring into Layer 12 core", () => {
  it("campaign -> contact -> opportunity -> payment, sandbox labeled, USD 0", () => {
    const { ghl, contact, opp } = seed();
    const out = ghl.attributeCampaignPayment({
      businessId: "biz-a", contactId: contact.id, opportunityId: opp.id,
      orderId: "order-sandbox-1", amountMinor: 5000, currency: "USD",
      utm: { source: "ghl", medium: "campaign", campaign: "launch-1" },
    });
    expect(out.chain).toHaveLength(4);
    expect(out.campaign).toBe("launch-1");
    expect(out.kind).toBe("personal_touch");
    expect(out.revenueKind).toBe("sandbox_simulated_never_real");
    expect(out.realRevenueBaselineMinor).toBe(0);
    expect(out.ghlState).toBe("sandbox_wired_live_blocked");
    expect(ghlAttributionState().state).toBe("sandbox_wired_live_blocked");
    expect(ghlAttributionState().outboundEnabled).toBe(false);
  });

  it("no-consent payment is never personally attributed", () => {
    const ghl = new GhlSandbox();
    const contact = ghl.upsertContact({ businessId: "biz-a", email: "nc@example.test", name: "NC", consent: false });
    const pipeline = ghl.createPipeline({ businessId: "biz-a", name: "Sales", stages: ["new"] });
    const opp = ghl.createOpportunity({
      businessId: "biz-a", contactId: contact.id, pipelineId: pipeline.id, stageId: "new",
      name: "Offer", monetaryValueMinor: 100, campaign: "c1",
    });
    const out = ghl.attributeCampaignPayment({
      businessId: "biz-a", contactId: contact.id, opportunityId: opp.id,
      orderId: "order-sandbox-2", amountMinor: 100, currency: "USD",
      utm: { source: "ghl", medium: "campaign", campaign: "c1" },
    });
    expect(out.kind).toBe("unattributed_no_consent");
    expect(out.campaign).toBeNull();
  });
});
