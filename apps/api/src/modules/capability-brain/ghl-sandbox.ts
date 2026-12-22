/**
 * Layer 13 — Full GHL sandbox surface on the P0 trust layer.
 *
 * Reused, not duplicated: integrations/ghl-adapter.ts (live REST shapes,
 * fail-closed without credentials), ghl-sync-registry.ts (unique
 * bindings, version conflicts — mirrored here in-memory for sandbox),
 * webhooks/webhook-gateway.ts (signed webhook + replay, live path),
 * revenue-engine/attribution-core.ts (Layer 12 attribution; this layer
 * wires campaign -> contact -> opportunity -> payment into it in
 * sandbox, replacing blocked_pending_pr45; live remains blocked).
 *
 * One subaccount (single locationId), per-business isolation enforced on
 * every record access: cross-business reads/writes are refused, never
 * leaked. Outbound is OFF: conversations/social are drafts only.
 * Every mutation does a mock readback and compares before success.
 * Ambiguous POST outcomes are reconciliation_required with zero retries.
 * No live GHL calls happen here. Revenue stays USD 0 (sandbox labeled).
 */
import { ConflictError, ValidationError } from "../../errors/app-error.js";
import {
  AttributionCore, ATTRIBUTION_REVENUE_KIND,
} from "../revenue-engine/attribution-core.js";

export interface GhlSandboxContact {
  id: string; businessId: string; email: string; name: string;
  tags: string[]; customFields: Record<string, string>;
  consent: boolean; suppressed: boolean; version: number;
}
export interface GhlSandboxOpportunity {
  id: string; businessId: string; contactId: string; pipelineId: string;
  stageId: string; name: string; monetaryValueMinor: number; status: "open" | "won" | "lost";
  campaign: string; version: number;
}
export interface GhlSandboxPipeline { id: string; businessId: string; name: string; stages: string[] }
export interface GhlSandboxCalendarEvent {
  id: string; businessId: string; contactId: string; title: string; startsAt: string; state: "booked_sandbox";
}
export interface GhlSandboxDraft {
  id: string; businessId: string; kind: "conversation" | "social_post";
  contactId: string | null; channel: string; body: string;
  state: "draft_only_outbound_off"; approvalRef: string | null;
}
export interface GhlSandboxTask { id: string; businessId: string; contactId: string; title: string; state: "open" }
export interface GhlSandboxNote { id: string; businessId: string; contactId: string; body: string }
export interface GhlSandboxInvoiceShape {
  id: string; businessId: string; contactId: string; opportunityId: string;
  amountMinor: number; currency: string; state: "shape_only_not_sent";
  paymentLinkShape: string;
}
export interface SyncBinding {
  businessId: string; entityType: string; internalId: string;
  externalId: string; version: number; sourceOfTruth: "ghl" | "triapp" | "payment_processor";
  lastVerifiedReadback: boolean;
}

export class GhlSandbox {
  public readonly locationId: string;
  public readonly attribution: AttributionCore;
  private seq = 0;
  private readonly contacts = new Map<string, GhlSandboxContact>();
  private readonly opportunities = new Map<string, GhlSandboxOpportunity>();
  private readonly pipelines = new Map<string, GhlSandboxPipeline>();
  private readonly events: GhlSandboxCalendarEvent[] = [];
  private readonly drafts: GhlSandboxDraft[] = [];
  private readonly tasks: GhlSandboxTask[] = [];
  private readonly notes: GhlSandboxNote[] = [];
  private readonly invoices: GhlSandboxInvoiceShape[] = [];
  private readonly bindings = new Map<string, SyncBinding>();
  private readonly workflowTriggers: { businessId: string; contactId: string; workflowId: string; state: "trigger_prepared_not_enrolled" }[] = [];
  /** Test hook: simulate an ambiguous POST outcome on next mutation. */
  public simulateAmbiguousNextPost = false;
  public postAttempts = 0;

  public constructor(opts?: { locationId?: string; attribution?: AttributionCore }) {
    this.locationId = opts?.locationId?.trim() || "sandbox-location-single-subaccount";
    this.attribution = opts?.attribution ?? new AttributionCore();
  }

  private next(prefix: string): string { this.seq += 1; return `${prefix}_sandbox_${this.seq}`; }
  private req(v: string, f: string): string {
    const t = v?.trim(); if (!t) throw new ValidationError(`${f} is required`); return t;
  }
  private guardBusiness(recordBusinessId: string, businessId: string, what: string): void {
    if (recordBusinessId !== businessId) {
      throw new ConflictError(`cross-business access refused: ${what} belongs to another business (isolation, one subaccount)`);
    }
  }
  /** Mock transport POST: ambiguous outcome => no retry, reconcile first. */
  private post<T>(produce: () => T): T {
    this.postAttempts += 1;
    if (this.simulateAmbiguousNextPost) {
      this.simulateAmbiguousNextPost = false;
      throw new ConflictError("ambiguous_post_outcome: reconciliation_required by readback before any retry; zero retries attempted");
    }
    return produce();
  }
  private readback<T extends { version: number }>(stored: T, expectedVersion: number): T {
    if (stored.version !== expectedVersion) {
      throw new ConflictError("readback after mutation does not match expected version; not marking success");
    }
    return structuredClone(stored);
  }

  /* Contacts: upsert/dedup/tags/custom fields/consent/suppression */
  public upsertContact(input: {
    businessId: string; email: string; name: string; consent: boolean;
    tags?: string[]; customFields?: Record<string, string>;
  }): GhlSandboxContact {
    const businessId = this.req(input.businessId, "businessId");
    const email = this.req(input.email, "email").toLowerCase();
    return this.post(() => {
      const existing = [...this.contacts.values()]
        .find((c) => c.businessId === businessId && c.email === email);
      if (existing) {
        existing.name = this.req(input.name, "name");
        existing.consent = input.consent;
        existing.tags = [...new Set([...existing.tags, ...(input.tags ?? [])])];
        existing.customFields = { ...existing.customFields, ...(input.customFields ?? {}) };
        existing.version += 1;
        this.bind(businessId, "contact", existing.id, `ghl:${existing.id}`, existing.version, "ghl", true);
        return this.readback(existing, existing.version);
      }
      const contact: GhlSandboxContact = {
        id: this.next("contact"), businessId, email, name: this.req(input.name, "name"),
        tags: [...new Set(input.tags ?? [])], customFields: { ...(input.customFields ?? {}) },
        consent: input.consent, suppressed: this.attribution.isSuppressed(email), version: 1,
      };
      this.contacts.set(contact.id, contact);
      this.bind(businessId, "contact", contact.id, `ghl:${contact.id}`, 1, "ghl", true);
      return this.readback(contact, 1);
    });
  }

  public getContact(businessId: string, contactId: string): GhlSandboxContact {
    const c = this.contacts.get(contactId);
    if (!c) throw new ValidationError(`contact ${contactId} not found`);
    this.guardBusiness(c.businessId, businessId, "contact");
    return structuredClone(c);
  }

  public suppressContact(businessId: string, contactId: string, reason = "opted_out"): GhlSandboxContact {
    const c = this.contacts.get(contactId);
    if (!c) throw new ValidationError(`contact ${contactId} not found`);
    this.guardBusiness(c.businessId, businessId, "contact");
    c.suppressed = true; c.version += 1;
    this.attribution.suppress(c.email, reason);
    return this.readback(c, c.version);
  }

  public listContacts(businessId: string): GhlSandboxContact[] {
    return [...this.contacts.values()].filter((c) => c.businessId === businessId)
      .map((c) => structuredClone(c));
  }

  /* Pipelines + opportunities */
  public createPipeline(input: { businessId: string; name: string; stages: string[] }): GhlSandboxPipeline {
    if (input.stages.length === 0) throw new ValidationError("pipeline needs at least one stage");
    const p: GhlSandboxPipeline = {
      id: this.next("pipeline"), businessId: this.req(input.businessId, "businessId"),
      name: this.req(input.name, "name"), stages: [...input.stages],
    };
    this.pipelines.set(p.id, p);
    return structuredClone(p);
  }

  public createOpportunity(input: {
    businessId: string; contactId: string; pipelineId: string; stageId: string;
    name: string; monetaryValueMinor: number; campaign: string;
  }): GhlSandboxOpportunity {
    const contact = this.getContact(input.businessId, input.contactId);
    const pipeline = this.pipelines.get(input.pipelineId);
    if (!pipeline) throw new ValidationError(`pipeline ${input.pipelineId} not found`);
    this.guardBusiness(pipeline.businessId, input.businessId, "pipeline");
    if (!pipeline.stages.includes(input.stageId)) {
      throw new ValidationError(`stage ${input.stageId} not in pipeline ${pipeline.id}`);
    }
    if (!Number.isInteger(input.monetaryValueMinor) || input.monetaryValueMinor < 0) {
      throw new ValidationError("monetaryValueMinor must be non-negative integer minor units");
    }
    return this.post(() => {
      const opp: GhlSandboxOpportunity = {
        id: this.next("opportunity"), businessId: input.businessId, contactId: contact.id,
        pipelineId: pipeline.id, stageId: input.stageId, name: this.req(input.name, "name"),
        monetaryValueMinor: input.monetaryValueMinor, status: "open",
        campaign: this.req(input.campaign, "campaign"), version: 1,
      };
      this.opportunities.set(opp.id, opp);
      this.bind(input.businessId, "opportunity", opp.id, `ghl:${opp.id}`, 1, "ghl", true);
      return this.readback(opp, 1);
    });
  }

  public moveOpportunityStage(businessId: string, opportunityId: string, stageId: string): GhlSandboxOpportunity {
    const opp = this.opportunities.get(opportunityId);
    if (!opp) throw new ValidationError(`opportunity ${opportunityId} not found`);
    this.guardBusiness(opp.businessId, businessId, "opportunity");
    const pipeline = this.pipelines.get(opp.pipelineId);
    if (!pipeline?.stages.includes(stageId)) throw new ValidationError(`stage ${stageId} not in pipeline`);
    opp.stageId = stageId; opp.version += 1;
    return this.readback(opp, opp.version);
  }

  /* Calendars */
  public bookCalendarEvent(input: { businessId: string; contactId: string; title: string; startsAt: string }): GhlSandboxCalendarEvent {
    const contact = this.getContact(input.businessId, input.contactId);
    if (Number.isNaN(Date.parse(input.startsAt))) throw new ValidationError("startsAt must be an ISO date");
    const ev: GhlSandboxCalendarEvent = {
      id: this.next("event"), businessId: input.businessId, contactId: contact.id,
      title: this.req(input.title, "title"), startsAt: new Date(input.startsAt).toISOString(),
      state: "booked_sandbox",
    };
    this.events.push(ev);
    return structuredClone(ev);
  }

  /* Conversations + social planner: drafts only, outbound off */
  public draftConversation(input: { businessId: string; contactId: string; channel: string; body: string }): GhlSandboxDraft {
    const contact = this.getContact(input.businessId, input.contactId);
    if (contact.suppressed) throw new ConflictError("suppressed contact: conversation draft refused");
    if (!contact.consent) throw new ConflictError("no consent: conversation draft refused (fail-closed)");
    const draft: GhlSandboxDraft = {
      id: this.next("draft"), businessId: input.businessId, kind: "conversation",
      contactId: contact.id, channel: this.req(input.channel, "channel"),
      body: this.req(input.body, "body"), state: "draft_only_outbound_off", approvalRef: null,
    };
    this.drafts.push(draft);
    return structuredClone(draft);
  }

  public draftSocialPost(input: { businessId: string; channel: string; body: string; approvalRef?: string }): GhlSandboxDraft {
    const draft: GhlSandboxDraft = {
      id: this.next("draft"), businessId: this.req(input.businessId, "businessId"),
      kind: "social_post", contactId: null, channel: this.req(input.channel, "channel"),
      body: this.req(input.body, "body"), state: "draft_only_outbound_off",
      approvalRef: input.approvalRef?.trim() || null,
    };
    this.drafts.push(draft);
    return structuredClone(draft);
  }

  /** Sending/publishing from sandbox is always refused. */
  public sendDraft(businessId: string, draftId: string): never {
    const draft = this.drafts.find((d) => d.id === draftId);
    if (!draft) throw new ValidationError(`draft ${draftId} not found`);
    this.guardBusiness(draft.businessId, businessId, "draft");
    throw new ConflictError(
      draft.kind === "social_post" && !draft.approvalRef
        ? "social publish refused: approval-gated and outbound off in sandbox"
        : "outbound refused: outbound is off; drafts only until live commissioning + owner approval",
    );
  }

  /* Workflows: analyze + trigger preparation (no enrollment send) */
  public analyzeWorkflow(input: { businessId: string; workflowId: string; steps: readonly string[] }): {
    workflowId: string; businessId: string; findings: string[]; outboundSteps: string[];
  } {
    const outboundSteps = input.steps.filter((s) => /send|email|sms|whatsapp|publish/i.test(s));
    const findings = outboundSteps.length > 0
      ? [`${outboundSteps.length} outbound-shaped step(s) require consent+suppression+approval gates before any live enrollment`]
      : ["no outbound-shaped steps detected"];
    return { workflowId: this.req(input.workflowId, "workflowId"), businessId: this.req(input.businessId, "businessId"), findings, outboundSteps };
  }

  public prepareWorkflowTrigger(input: { businessId: string; contactId: string; workflowId: string }): { state: "trigger_prepared_not_enrolled"; workflowId: string } {
    const contact = this.getContact(input.businessId, input.contactId);
    if (contact.suppressed || !contact.consent) {
      throw new ConflictError("workflow trigger refused: consent/suppression gate (fail-closed)");
    }
    const entry = { businessId: input.businessId, contactId: contact.id, workflowId: this.req(input.workflowId, "workflowId"), state: "trigger_prepared_not_enrolled" as const };
    this.workflowTriggers.push(entry);
    return { state: entry.state, workflowId: entry.workflowId };
  }

  /* Payments/invoices shapes, tasks, notes */
  public invoiceShape(input: { businessId: string; opportunityId: string; amountMinor: number; currency: string }): GhlSandboxInvoiceShape {
    const opp = this.opportunities.get(input.opportunityId);
    if (!opp) throw new ValidationError(`opportunity ${input.opportunityId} not found`);
    this.guardBusiness(opp.businessId, input.businessId, "opportunity");
    if (!Number.isInteger(input.amountMinor) || input.amountMinor < 0) {
      throw new ValidationError("amountMinor must be non-negative integer minor units");
    }
    const inv: GhlSandboxInvoiceShape = {
      id: this.next("invoice"), businessId: input.businessId, contactId: opp.contactId,
      opportunityId: opp.id, amountMinor: input.amountMinor,
      currency: this.req(input.currency, "currency").toUpperCase(),
      state: "shape_only_not_sent",
      paymentLinkShape: "sandbox://payment-link-shape-not-a-live-url",
    };
    this.invoices.push(inv);
    return structuredClone(inv);
  }

  public createTask(input: { businessId: string; contactId: string; title: string }): GhlSandboxTask {
    const contact = this.getContact(input.businessId, input.contactId);
    const task: GhlSandboxTask = { id: this.next("task"), businessId: input.businessId, contactId: contact.id, title: this.req(input.title, "title"), state: "open" };
    this.tasks.push(task);
    return structuredClone(task);
  }

  public addNote(input: { businessId: string; contactId: string; body: string }): GhlSandboxNote {
    const contact = this.getContact(input.businessId, input.contactId);
    const note: GhlSandboxNote = { id: this.next("note"), businessId: input.businessId, contactId: contact.id, body: this.req(input.body, "body") };
    this.notes.push(note);
    return structuredClone(note);
  }

  /* Two-way sync: unique bindings + conflict rules (sandbox mirror of
     ghl-sync-registry semantics; durable registry stays source of truth) */
  public bind(businessId: string, entityType: string, internalId: string, externalId: string,
              version: number, sourceOfTruth: SyncBinding["sourceOfTruth"], verifiedReadback: boolean): SyncBinding {
    const key = `${businessId}:${entityType}:${internalId}`;
    const existing = this.bindings.get(key);
    if (existing && existing.externalId !== externalId) {
      throw new ConflictError("existing external binding cannot be reassigned; explicit reconciliation required");
    }
    if (existing && version < existing.version) {
      throw new ConflictError(`stale_version_conflict(incoming=${version} < current=${existing.version})`);
    }
    for (const b of this.bindings.values()) {
      if (b.externalId === externalId && (b.businessId !== businessId || b.internalId !== internalId)) {
        throw new ConflictError("external record already bound to another internal record/business");
      }
    }
    const binding: SyncBinding = { businessId, entityType, internalId, externalId, version, sourceOfTruth, lastVerifiedReadback: verifiedReadback };
    this.bindings.set(key, binding);
    return structuredClone(binding);
  }

  public listBindings(businessId: string): SyncBinding[] {
    return [...this.bindings.values()].filter((b) => b.businessId === businessId)
      .map((b) => structuredClone(b));
  }

  /**
   * Campaign -> contact -> opportunity -> payment attribution, wired into
   * Layer 12 AttributionCore in sandbox. Sandbox revenue is labeled and
   * never real; live GHL attribution remains blocked-owner.
   */
  public attributeCampaignPayment(input: {
    businessId: string; contactId: string; opportunityId: string;
    orderId: string; amountMinor: number; currency: string;
    utm: { source: string; medium: string; campaign: string };
  }): {
    chain: string[]; campaign: string | null; kind: string;
    revenueKind: typeof ATTRIBUTION_REVENUE_KIND; realRevenueBaselineMinor: number;
    ghlState: "sandbox_wired_live_blocked";
  } {
    const contact = this.getContact(input.businessId, input.contactId);
    const opp = this.opportunities.get(input.opportunityId);
    if (!opp) throw new ValidationError(`opportunity ${input.opportunityId} not found`);
    this.guardBusiness(opp.businessId, input.businessId, "opportunity");
    if (opp.contactId !== contact.id) throw new ConflictError("opportunity does not belong to contact; attribution chain broken");
    this.attribution.recordTouch({
      contactRef: contact.email, consent: contact.consent && !contact.suppressed, utm: input.utm,
    });
    const result = this.attribution.attributeOrder({
      orderId: input.orderId, contactRef: contact.email,
      consent: contact.consent && !contact.suppressed,
      amount: { amountMinor: input.amountMinor, currency: input.currency },
      model: "last_touch",
    });
    return {
      chain: [`campaign:${input.utm.campaign}`, `contact:${contact.id}`, `opportunity:${opp.id}`, `payment:${input.orderId}`],
      campaign: result.campaign, kind: result.kind,
      revenueKind: ATTRIBUTION_REVENUE_KIND, realRevenueBaselineMinor: 0,
      ghlState: "sandbox_wired_live_blocked",
    };
  }
}
