import { createHash } from "node:crypto";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import { sequentialIdGenerator, systemClock, type EngineClock, type IdGenerator } from "./types.js";

/**
 * Autonomous Revenue Lifecycle + GHL completion + learning/self-healing/
 * provider-commissioning contracts (owner directive 2026-12-22 §§5,6,8,9,10).
 *
 * Honesty invariants:
 * - Money is integer minor units. Simulated/sandbox outcomes are labelled
 *   and NEVER counted as real revenue or real learning evidence.
 * - Outbound outreach and social publishing are OFF by default and require
 *   consent + suppression-clear + explicit approval; this module never
 *   sends anything itself — it gates and records.
 * - Live provider calls happen only through injected ports; without a
 *   commissioned port every live action fails closed with a named reason.
 * - Self-healing never modifies production, financial protections, or
 *   security policy without an owner authorization gate.
 * - Single GHL sub-account with strict logical separation: every record is
 *   keyed by workspaceId + businessId and cross-business access is denied.
 */

export type EvidenceKind = "real" | "sandbox" | "simulated";
export type LifecycleStage =
  | "discover" | "evaluate" | "validate" | "create" | "funnel" | "acquire"
  | "checkout" | "entitlement" | "deliver" | "reconcile" | "learn";

function req(value: string, field: string): string {
  const v = value?.trim();
  if (!v) throw new ValidationError(`${field} is required`);
  return v;
}
function minor(value: number, field: string, allowNegative = false): number {
  if (!Number.isInteger(value) || (!allowNegative && value < 0))
    throw new ValidationError(`${field} must be ${allowNegative ? "an" : "a non-negative"} integer minor-unit amount`);
  return value;
}
export function lifecycleIdempotencyKey(parts: string[]): string {
  return createHash("sha256").update(parts.join("|")).digest("hex");
}

/* ---------------- §5 Discover / Evaluate / Validate ---------------- */

export interface DiscoverySchedule {
  id: string; workspaceId: string; businessId: string; cadenceHours: number;
  provider: string; enabled: boolean; lastRunAt: string | null; nextRunAt: string;
}
export interface DiscoveryRun {
  id: string; scheduleId: string; status: "blocked_uncommissioned" | "completed";
  evidence: Array<{ source: string; observedAt: string; provenance: string; confidence: number }>;
  reason?: string;
}
export interface ProfitabilityEvaluation {
  priceMinor: number; providerCostMinor: number; acquisitionCostMinor: number;
  platformFeeMinor: number; refundReserveMinor: number; marginMinor: number;
  marginBps: number; verdict: "viable" | "marginal" | "unviable";
  feedback: { actualMarginMinor: number | null; varianceMinor: number | null; source: string };
}
export interface DemandExperiment {
  id: string; workspaceId: string; businessId: string; hypothesis: string;
  budgetCapMinor: number; spentMinor: number; stopLossMinor: number;
  minSample: number; conversions: number; visitors: number;
  status: "running" | "killed_stop_loss" | "killed_no_demand" | "scale_candidate" | "completed";
  decisionReason: string | null; evidenceKind: EvidenceKind;
}

/* ---------------- §5 Create / Funnel / Acquire ---------------- */

export type ProductionStage = "brief" | "draft" | "qa" | "rights_check" | "publish_ready" | "published_guided" | "archived";
export interface ProductionItem {
  id: string; workspaceId: string; businessId: string; title: string;
  stage: ProductionStage; version: number; history: Array<{ stage: ProductionStage; at: string; note: string }>;
}
export interface Prospect {
  id: string; workspaceId: string; businessId: string; source: string;
  consentBasis: "opt_in" | "existing_customer" | "none";
  suppressed: boolean; qualificationScore: number;
  status: "discovered" | "qualified" | "disqualified" | "outreach_blocked" | "outreach_authorized";
}

/* ---------------- §5 Checkout→Learn ledger ---------------- */

export interface CommercialJourney {
  id: string; workspaceId: string; businessId: string; orderRef: string;
  checkout: "created" | "verified_test" | "verified_live" | "failed";
  entitlement: "none" | "granted" | "revoked";
  delivery: "pending" | "delivered" | "support_open" | "resolved";
  grossMinor: number; feesMinor: number; refundsMinor: number; costsMinor: number;
  netMinor: number; evidenceKind: EvidenceKind; attribution: Record<string, string>;
}

/* ---------------- §6 GHL lifecycle ---------------- */

export interface GhlLifecyclePort {
  configured: boolean;
  upsertContact(input: { name: string; email?: string; phone?: string; tags?: string[]; idempotencyKey: string }): Promise<{ id: string }>;
  getContact(id: string): Promise<{ id: string }>;
  createOpportunity(input: { name: string; pipelineId: string; pipelineStageId: string; contactId: string; monetaryValue?: number; idempotencyKey: string }): Promise<{ id: string }>;
  getOpportunity(id: string): Promise<{ id: string; pipelineStageId?: string }>;
  updateOpportunityStage(id: string, stageId: string): Promise<{ id: string; pipelineStageId?: string }>;
  scheduleSocialPost(input: { accountIds: string[]; summary: string; scheduleDateIso: string; ownerApproved: boolean; idempotencyKey: string }): Promise<{ id: string }>;
}
export interface GhlEntityRecord {
  id: string; workspaceId: string; businessId: string; kind: "contact" | "opportunity" | "funnel" | "social_post" | "conversation";
  externalId: string | null; version: number; status: string;
  readAfterWriteVerified: boolean; audit: Array<{ at: string; action: string; detail: string }>;
}

/** Deterministic in-memory GHL port for sandbox proof only. Labelled sandbox. */
export class SandboxGhlPort implements GhlLifecyclePort {
  public readonly configured = true;
  private seq = 0; private readonly contacts = new Map<string, { id: string }>();
  private readonly opps = new Map<string, { id: string; pipelineStageId?: string }>();
  private readonly byKey = new Map<string, string>();
  public async upsertContact(i: { name: string; idempotencyKey: string }) {
    const existing = this.byKey.get(i.idempotencyKey);
    if (existing) return { id: existing };
    const id = `ghl_sandbox_contact_${++this.seq}`; this.byKey.set(i.idempotencyKey, id);
    this.contacts.set(id, { id }); return { id };
  }
  public async getContact(id: string) { const c = this.contacts.get(id); if (!c) throw new ValidationError(`sandbox contact not found: ${id}`); return c; }
  public async createOpportunity(i: { pipelineStageId: string; idempotencyKey: string }) {
    const existing = this.byKey.get(i.idempotencyKey);
    if (existing) return { id: existing };
    const id = `ghl_sandbox_opp_${++this.seq}`; this.byKey.set(i.idempotencyKey, id);
    this.opps.set(id, { id, pipelineStageId: i.pipelineStageId }); return { id };
  }
  public async getOpportunity(id: string) { const o = this.opps.get(id); if (!o) throw new ValidationError(`sandbox opportunity not found: ${id}`); return o; }
  public async updateOpportunityStage(id: string, stageId: string) {
    const o = await this.getOpportunity(id); o.pipelineStageId = stageId; return o;
  }
  public async scheduleSocialPost(i: { ownerApproved: boolean; idempotencyKey: string }) {
    if (!i.ownerApproved) throw new PolicyBlockedError("Social publishing requires owner approval", "APPROVAL_REQUIRED", 403);
    const existing = this.byKey.get(i.idempotencyKey);
    if (existing) return { id: existing };
    const id = `ghl_sandbox_post_${++this.seq}`; this.byKey.set(i.idempotencyKey, id); return { id };
  }
}

/* ---------------- §8 Learning loop ---------------- */

export type LearningStep = "decision_recorded" | "executed" | "evidence_collected" | "results_recorded" | "compared" | "attributed" | "experiment_designed" | "promoted";
export interface LearningDecision {
  id: string; workspaceId: string; businessId: string; decision: string; objective: string;
  expected: { metric: string; value: number }; actual: { metric: string; value: number } | null;
  variance: number | null; evidenceKind: EvidenceKind; independentEvidenceRef: string | null;
  attribution: { strategy?: string; model?: string; agent?: string; workflow?: string; channel?: string; provider?: string; product?: string };
  step: LearningStep; promotionAuthorized: boolean;
}
export interface ScorecardRow { key: string; decisions: number; realOutcomes: number; simulatedExcluded: number; meanVariance: number | null; wins: number; losses: number }

/* ---------------- §9 Self-healing ---------------- */

export type IncidentStage = "detected" | "evidence_collected" | "diagnosed" | "mission_isolated" | "patch_created" | "tests_passed" | "sentinel_verified" | "quarantined" | "draft_pr_contract" | "staging_contract" | "release_gate" | "monitoring" | "rolled_back";
export interface Incident {
  id: string; workspaceId: string; title: string; stage: IncidentStage;
  rootCause: string | null; patchSummary: string | null;
  regressionPassed: boolean; securityPassed: boolean; sentinelVerified: boolean;
  touchesProtectedPolicy: boolean; ownerAuthorized: boolean; audit: string[];
}

/* ---------------- §10 Providers / deployment ---------------- */

export const PROVIDER_REGISTRY = [
  { id: "omniroute", env: ["OMNIROUTE_BASE_URL"], paid: false, note: "free-first router; paid inference never silent" },
  { id: "neokens", env: ["NEOKENS_API_KEY"], paid: true, note: "no silent NeoKens consumption" },
  { id: "openai", env: ["OPENAI_API_KEY"], paid: true, note: "paid inference owner-gated" },
  { id: "claude", env: ["ANTHROPIC_API_KEY"], paid: true, note: "paid inference owner-gated" },
  { id: "ltx", env: ["LTX_API_KEY"], paid: true, note: "cinema generation" },
  { id: "elevenlabs", env: ["ELEVENLABS_API_KEY"], paid: true, note: "voice" },
  { id: "apify", env: ["APIFY_API_TOKEN"], paid: true, note: "allowlisted actors only" },
  { id: "ghl", env: ["GHL_API_KEY", "GHL_LOCATION_ID"], paid: false, note: "single sub-account, logical separation" },
  { id: "stripe", env: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"], paid: false, note: "test-mode until live commissioning" },
  { id: "supabase", env: ["DATABASE_URL", "SUPABASE_URL"], paid: false, note: "staging parity + RLS gate" },
  { id: "render", env: ["RENDER_API_KEY"], paid: true, note: "workflows-only in authoritative design" },
  { id: "contabo", env: ["CONTABO_HOST"], paid: true, note: "primary runtime in authoritative design" },
  { id: "firebase", env: ["FIREBASE_SERVICE_ACCOUNT_JSON"], paid: false, note: "push delivery unverified until Samsung" },
  { id: "youtube", env: ["YOUTUBE_CLIENT_ID", "YOUTUBE_REFRESH_TOKEN"], paid: false, note: "OAuth owner-gated" },
  { id: "telegram", env: ["TELEGRAM_BOT_TOKEN"], paid: false, note: "outbound off by default" },
] as const;

export interface DeploymentDesign {
  primaryRuntime: string; renderRole: string; renderPrimaryWorkspace: string;
  renderBackupWorkspace: string; schedulerAuthority: string; failover: string;
}
export const AUTHORITATIVE_DEPLOYMENT_DESIGN: DeploymentDesign = {
  primaryRuntime: "contabo", renderRole: "workflows_only",
  renderPrimaryWorkspace: "alpha", renderBackupWorkspace: "daniela",
  schedulerAuthority: "single_lease_holder", failover: "controlled_owner_gated",
};
export function validateDeploymentDesign(d: DeploymentDesign, renderYamlText: string): { ok: boolean; findings: string[] } {
  const findings: string[] = [];
  if (d.primaryRuntime !== "contabo") findings.push("primary runtime must be Contabo per authoritative design");
  if (d.renderRole !== "workflows_only") findings.push("Render role must be workflows-only; API/Web/worker on Render is legacy to reconcile");
  if (d.schedulerAuthority !== "single_lease_holder") findings.push("duplicate-execution prevention requires single scheduler authority with leases/idempotency");
  if (/autoDeploy:\s*true/.test(renderYamlText)) findings.push("render.yaml enables autoDeploy — must stay false until owner GO");
  if (/type:\s*web/.test(renderYamlText) && d.renderRole === "workflows_only")
    findings.push("render.yaml still declares web services (legacy API/Web) — owner account action to retire/move to Contabo; not changed by code");
  if (/type:\s*worker/.test(renderYamlText)) findings.push("render.yaml worker/scheduler present — ensure lease prevents duplicate execution vs Contabo");
  return { ok: findings.every((f) => f.includes("owner account action") || f.includes("ensure lease")), findings };
}

export class RevenueLifecycleEngine {
  private readonly clock: EngineClock; private readonly ids: IdGenerator;
  private readonly schedules = new Map<string, DiscoverySchedule>();
  private readonly experiments = new Map<string, DemandExperiment>();
  private readonly production = new Map<string, ProductionItem>();
  private readonly prospects = new Map<string, Prospect>();
  private readonly journeys = new Map<string, CommercialJourney>();
  private readonly ghlRecords = new Map<string, GhlEntityRecord>();
  private readonly decisions = new Map<string, LearningDecision>();
  private readonly incidents = new Map<string, Incident>();
  private readonly suppression = new Set<string>();
  private readonly funnelLocks = new Map<string, { version: number; holder: string }>();
  public constructor(opts?: { clock?: EngineClock; ids?: IdGenerator }) {
    this.clock = opts?.clock ?? systemClock; this.ids = opts?.ids ?? sequentialIdGenerator();
  }
  private now(): string { return this.clock.now().toISOString(); }
  private scoped<T extends { workspaceId: string; businessId: string }>(map: Map<string, T>, id: string, ws: string, biz: string): T {
    const r = map.get(id);
    if (!r || r.workspaceId !== ws || r.businessId !== biz)
      throw new ValidationError(`record not found in workspace/business scope: ${id}`);
    return r;
  }

  /* §5 Discover */
  public scheduleDiscovery(i: { workspaceId: string; businessId: string; cadenceHours: number; provider: string }): DiscoverySchedule {
    if (!(i.cadenceHours >= 1 && i.cadenceHours <= 24 * 30)) throw new ValidationError("cadenceHours out of bounds (no unbounded loops)");
    const s: DiscoverySchedule = { id: this.ids.next("disc"), workspaceId: req(i.workspaceId, "workspaceId"),
      businessId: req(i.businessId, "businessId"), cadenceHours: i.cadenceHours, provider: req(i.provider, "provider"),
      enabled: true, lastRunAt: null, nextRunAt: new Date(this.clock.now().getTime() + i.cadenceHours * 3600e3).toISOString() };
    this.schedules.set(s.id, s); return s;
  }
  public runDiscovery(scheduleId: string, commissionedProviders: string[],
    evidence: DiscoveryRun["evidence"] = []): DiscoveryRun {
    const s = this.schedules.get(scheduleId);
    if (!s) throw new ValidationError(`schedule not found: ${scheduleId}`);
    if (!commissionedProviders.includes(s.provider))
      return { id: this.ids.next("discrun"), scheduleId, status: "blocked_uncommissioned", evidence: [],
        reason: `provider ${s.provider} not commissioned (credentials/owner gate); no fabricated market data` };
    for (const e of evidence) if (!(e.confidence >= 0 && e.confidence <= 1) || !e.provenance)
      throw new ValidationError("evidence requires provenance and confidence 0..1");
    s.lastRunAt = this.now();
    s.nextRunAt = new Date(this.clock.now().getTime() + s.cadenceHours * 3600e3).toISOString();
    return { id: this.ids.next("discrun"), scheduleId, status: "completed", evidence };
  }

  /* §5 Evaluate */
  public evaluateProfitability(i: { priceMinor: number; providerCostMinor: number; acquisitionCostMinor: number;
    platformFeeBps: number; refundReserveBps: number; actualMarginMinor?: number }): ProfitabilityEvaluation {
    const price = minor(i.priceMinor, "priceMinor");
    const fee = Math.round((price * i.platformFeeBps) / 10000);
    const reserve = Math.round((price * i.refundReserveBps) / 10000);
    const margin = price - minor(i.providerCostMinor, "providerCostMinor") - minor(i.acquisitionCostMinor, "acquisitionCostMinor") - fee - reserve;
    const marginBps = price === 0 ? 0 : Math.round((margin * 10000) / price);
    return { priceMinor: price, providerCostMinor: i.providerCostMinor, acquisitionCostMinor: i.acquisitionCostMinor,
      platformFeeMinor: fee, refundReserveMinor: reserve, marginMinor: margin, marginBps,
      verdict: marginBps >= 3000 ? "viable" : marginBps >= 1000 ? "marginal" : "unviable",
      feedback: { actualMarginMinor: i.actualMarginMinor ?? null,
        varianceMinor: i.actualMarginMinor === undefined ? null : i.actualMarginMinor - margin,
        source: i.actualMarginMinor === undefined ? "no actuals yet — forecast only, never revenue" : "ledger actuals" } };
  }

  /* §5 Validate demand */
  public createExperiment(i: { workspaceId: string; businessId: string; hypothesis: string; budgetCapMinor: number;
    stopLossMinor: number; minSample: number; evidenceKind: EvidenceKind }): DemandExperiment {
    if (i.stopLossMinor > i.budgetCapMinor) throw new ValidationError("stopLoss cannot exceed budget cap");
    const e: DemandExperiment = { id: this.ids.next("exp"), workspaceId: req(i.workspaceId, "workspaceId"),
      businessId: req(i.businessId, "businessId"), hypothesis: req(i.hypothesis, "hypothesis"),
      budgetCapMinor: minor(i.budgetCapMinor, "budgetCapMinor"), spentMinor: 0,
      stopLossMinor: minor(i.stopLossMinor, "stopLossMinor"), minSample: Math.max(1, i.minSample),
      conversions: 0, visitors: 0, status: "running", decisionReason: null, evidenceKind: i.evidenceKind };
    this.experiments.set(e.id, e); return e;
  }
  public recordExperimentOutcome(id: string, ws: string, biz: string,
    o: { spendMinor: number; visitors: number; conversions: number; revenueMinor: number }): DemandExperiment {
    const e = this.scoped(this.experiments, id, ws, biz);
    if (e.status !== "running") throw new ValidationError(`experiment not running: ${e.status}`);
    e.spentMinor += minor(o.spendMinor, "spendMinor"); e.visitors += o.visitors; e.conversions += o.conversions;
    const netLoss = e.spentMinor - o.revenueMinor;
    if (netLoss >= e.stopLossMinor || e.spentMinor >= e.budgetCapMinor) {
      e.status = "killed_stop_loss"; e.decisionReason = `SENTINEL stop-loss: net loss ${netLoss} >= stopLoss ${e.stopLossMinor} or budget cap reached`;
    } else if (e.visitors >= e.minSample && e.conversions === 0) {
      e.status = "killed_no_demand"; e.decisionReason = `no conversions in ${e.visitors} visitors (min sample ${e.minSample})`;
    } else if (e.visitors >= e.minSample && o.revenueMinor > e.spentMinor * 2) {
      e.status = "scale_candidate"; e.decisionReason = "revenue > 2x spend at min sample; scale requires owner approval, never automatic spend";
    }
    return e;
  }

  /* §5 Create (persistent production) */
  public createProductionItem(i: { workspaceId: string; businessId: string; title: string }): ProductionItem {
    const p: ProductionItem = { id: this.ids.next("prod"), workspaceId: req(i.workspaceId, "workspaceId"),
      businessId: req(i.businessId, "businessId"), title: req(i.title, "title"), stage: "brief", version: 1,
      history: [{ stage: "brief", at: this.now(), note: "created" }] };
    this.production.set(p.id, p); return p;
  }
  public advanceProduction(id: string, ws: string, biz: string, to: ProductionStage, note: string, approvalGranted = false): ProductionItem {
    const p = this.scoped(this.production, id, ws, biz);
    const order: ProductionStage[] = ["brief", "draft", "qa", "rights_check", "publish_ready", "published_guided"];
    if (to === "published_guided" && !approvalGranted)
      throw new PolicyBlockedError("Publication requires approval (guided/manual where no public API)", "APPROVAL_REQUIRED", 403);
    if (to !== "archived" && order.indexOf(to) !== order.indexOf(p.stage) + 1)
      throw new ValidationError(`production stage must advance one step: ${p.stage} -> ${to} not allowed`);
    p.stage = to; p.version += 1; p.history.push({ stage: to, at: this.now(), note: req(note, "note") }); return p;
  }

  /* §5/§6 Acquire: prospect discovery/qualification, outreach OFF default */
  public addSuppression(contactKey: string): void { this.suppression.add(req(contactKey, "contactKey").toLowerCase()); }
  public discoverProspect(i: { workspaceId: string; businessId: string; source: string; contactKey: string;
    consentBasis: Prospect["consentBasis"]; signals: { intent: number; fit: number; recency: number } }): Prospect {
    const score = Math.round(0.5 * i.signals.intent + 0.3 * i.signals.fit + 0.2 * i.signals.recency);
    const suppressed = this.suppression.has(i.contactKey.toLowerCase());
    const p: Prospect = { id: this.ids.next("prospect"), workspaceId: req(i.workspaceId, "workspaceId"),
      businessId: req(i.businessId, "businessId"), source: req(i.source, "source"), consentBasis: i.consentBasis,
      suppressed, qualificationScore: score,
      status: suppressed || i.consentBasis === "none" ? "disqualified" : score >= 60 ? "qualified" : "discovered" };
    this.prospects.set(p.id, p); return p;
  }
  public authorizeOutreach(id: string, ws: string, biz: string, approvalGranted: boolean): Prospect {
    const p = this.scoped(this.prospects, id, ws, biz);
    if (p.suppressed || p.consentBasis === "none" || p.status !== "qualified" || !approvalGranted) {
      p.status = "outreach_blocked";
      throw new PolicyBlockedError("Outreach OFF by default: requires qualified + consent + suppression-clear + approval", "RECIPIENT_SUPPRESSED", 403);
    }
    p.status = "outreach_authorized"; return p; // authorization recorded; sending is a separate gated adapter, never here
  }

  /* §5 Checkout → entitlement → delivery → reconcile → learn */
  public recordJourney(i: { workspaceId: string; businessId: string; orderRef: string;
    checkout: CommercialJourney["checkout"]; grossMinor: number; feesMinor: number;
    refundsMinor: number; costsMinor: number; evidenceKind: EvidenceKind;
    attribution?: Record<string, string> }): CommercialJourney {
    const gross = minor(i.grossMinor, "grossMinor");
    const net = gross - minor(i.feesMinor, "feesMinor") - minor(i.refundsMinor, "refundsMinor") - minor(i.costsMinor, "costsMinor");
    const j: CommercialJourney = { id: this.ids.next("journey"), workspaceId: req(i.workspaceId, "workspaceId"),
      businessId: req(i.businessId, "businessId"), orderRef: req(i.orderRef, "orderRef"), checkout: i.checkout,
      entitlement: i.checkout.startsWith("verified") ? "granted" : "none",
      delivery: "pending", grossMinor: gross, feesMinor: i.feesMinor, refundsMinor: i.refundsMinor,
      costsMinor: i.costsMinor, netMinor: net, evidenceKind: i.evidenceKind, attribution: i.attribution ?? {} };
    if (j.entitlement === "granted" && i.evidenceKind === "simulated")
      throw new ValidationError("simulated checkout can never grant real entitlement");
    this.journeys.set(j.id, j); return j;
  }
  public advanceJourney(id: string, ws: string, biz: string, to: CommercialJourney["delivery"]): CommercialJourney {
    const j = this.scoped(this.journeys, id, ws, biz);
    if (to === "delivered" && j.entitlement !== "granted")
      throw new PolicyBlockedError("Delivery requires granted entitlement (payment-to-access)", "APPROVAL_REQUIRED", 403);
    j.delivery = to; return j;
  }
  public reconcileProfit(ws: string, biz: string): { realNetMinor: number; sandboxNetMinor: number; simulatedExcludedMinor: number; journeys: number; honesty: string } {
    let real = 0, sandbox = 0, sim = 0, n = 0;
    for (const j of this.journeys.values()) {
      if (j.workspaceId !== ws || j.businessId !== biz) continue; n++;
      if (j.evidenceKind === "real") real += j.netMinor;
      else if (j.evidenceKind === "sandbox") sandbox += j.netMinor;
      else sim += j.netMinor;
    }
    return { realNetMinor: real, sandboxNetMinor: sandbox, simulatedExcludedMinor: sim, journeys: n,
      honesty: "real net is USD 0 until real collected transactions exist; sandbox/simulated never counted as revenue" };
  }

  /* §6 GHL: creation with consent/suppression/idempotency/read-after-write */
  public async ghlCreateContact(port: GhlLifecyclePort, i: { workspaceId: string; businessId: string;
    name: string; email?: string; contactKey: string; consentBasis: Prospect["consentBasis"] }): Promise<GhlEntityRecord> {
    if (!port.configured) throw new PolicyBlockedError("GHL not commissioned (GHL_API_KEY/GHL_LOCATION_ID owner gate)", "TRANSPORT_UNCONFIGURED", 503);
    if (i.consentBasis === "none" || this.suppression.has(i.contactKey.toLowerCase()))
      throw new PolicyBlockedError("GHL contact creation blocked: consent/suppression", "RECIPIENT_SUPPRESSED", 403);
    const key = lifecycleIdempotencyKey([i.workspaceId, i.businessId, "contact", i.contactKey.toLowerCase()]);
    const created = await port.upsertContact({ name: req(i.name, "name"), ...(i.email ? { email: i.email } : {}),
      tags: [`business:${i.businessId}`], idempotencyKey: key });
    const readback = await port.getContact(created.id);
    const r: GhlEntityRecord = { id: this.ids.next("ghl"), workspaceId: i.workspaceId, businessId: i.businessId,
      kind: "contact", externalId: created.id, version: 1, status: "created",
      readAfterWriteVerified: readback.id === created.id,
      audit: [{ at: this.now(), action: "contact.create", detail: `idempotency ${key.slice(0, 12)} read-after-write ${readback.id === created.id}` }] };
    this.ghlRecords.set(r.id, r); return r;
  }
  public async ghlCreateOpportunity(port: GhlLifecyclePort, i: { workspaceId: string; businessId: string;
    contactRecordId: string; name: string; pipelineId: string; pipelineStageId: string; monetaryValueMinor?: number }): Promise<GhlEntityRecord> {
    if (!port.configured) throw new PolicyBlockedError("GHL not commissioned", "TRANSPORT_UNCONFIGURED", 503);
    const contact = this.scoped(this.ghlRecords, i.contactRecordId, i.workspaceId, i.businessId);
    if (!contact.externalId) throw new ValidationError("contact has no external id");
    const key = lifecycleIdempotencyKey([i.workspaceId, i.businessId, "opp", contact.externalId, i.pipelineId, i.name]);
    const created = await port.createOpportunity({ name: req(i.name, "name"), pipelineId: i.pipelineId,
      pipelineStageId: i.pipelineStageId, contactId: contact.externalId,
      ...(i.monetaryValueMinor !== undefined ? { monetaryValue: i.monetaryValueMinor / 100 } : {}), idempotencyKey: key });
    const readback = await port.getOpportunity(created.id);
    const r: GhlEntityRecord = { id: this.ids.next("ghl"), workspaceId: i.workspaceId, businessId: i.businessId,
      kind: "opportunity", externalId: created.id, version: 1, status: i.pipelineStageId,
      readAfterWriteVerified: readback.id === created.id,
      audit: [{ at: this.now(), action: "opportunity.create", detail: `stage ${i.pipelineStageId}` }] };
    this.ghlRecords.set(r.id, r); return r;
  }
  /** Autonomous pipeline transition: deterministic rule + version check + approval for terminal stages. */
  public async ghlTransitionOpportunity(port: GhlLifecyclePort, i: { recordId: string; workspaceId: string; businessId: string;
    toStage: string; expectedVersion: number; ruleEvidence: string; approvalGranted?: boolean }): Promise<GhlEntityRecord> {
    const r = this.scoped(this.ghlRecords, i.recordId, i.workspaceId, i.businessId);
    if (r.version !== i.expectedVersion)
      throw new ValidationError(`workflow conflict: version ${r.version} != expected ${i.expectedVersion} (optimistic lock)`);
    if (["won", "lost"].includes(i.toStage) && !i.approvalGranted)
      throw new PolicyBlockedError("Terminal pipeline transition requires approval", "APPROVAL_REQUIRED", 403);
    if (!r.externalId) throw new ValidationError("opportunity has no external id");
    const updated = await port.updateOpportunityStage(r.externalId, i.toStage);
    const readback = await port.getOpportunity(r.externalId);
    r.status = i.toStage; r.version += 1; r.readAfterWriteVerified = readback.pipelineStageId === i.toStage && updated.id === r.externalId;
    r.audit.push({ at: this.now(), action: "opportunity.transition", detail: `${req(i.ruleEvidence, "ruleEvidence")} -> ${i.toStage} v${r.version}` });
    return r;
  }
  /** Funnel sync with conflict prevention lock; publication approval-gated. */
  public ghlSyncFunnel(i: { workspaceId: string; businessId: string; funnelKey: string; holder: string;
    expectedVersion: number; publish: boolean; approvalGranted?: boolean }): GhlEntityRecord {
    const lockKey = `${i.workspaceId}|${i.businessId}|${i.funnelKey}`;
    const lock = this.funnelLocks.get(lockKey) ?? { version: 0, holder: "" };
    if (lock.version !== i.expectedVersion)
      throw new ValidationError(`funnel workflow conflict: version ${lock.version} != expected ${i.expectedVersion}`);
    if (i.publish && !i.approvalGranted)
      throw new PolicyBlockedError("Funnel publication requires approval", "APPROVAL_REQUIRED", 403);
    lock.version += 1; lock.holder = i.holder; this.funnelLocks.set(lockKey, lock);
    const r: GhlEntityRecord = { id: this.ids.next("ghl"), workspaceId: i.workspaceId, businessId: i.businessId,
      kind: "funnel", externalId: null, version: lock.version, status: i.publish ? "publish_approved" : "synced_draft",
      readAfterWriteVerified: false, audit: [{ at: this.now(), action: "funnel.sync", detail: `holder ${i.holder} v${lock.version}` }] };
    this.ghlRecords.set(r.id, r); return r;
  }
  public async ghlScheduleSocial(port: GhlLifecyclePort, i: { workspaceId: string; businessId: string;
    accountIds: string[]; summary: string; scheduleDateIso: string; approvalGranted: boolean }): Promise<GhlEntityRecord> {
    if (!i.approvalGranted) throw new PolicyBlockedError("Social Planner publishing OFF by default; approval required", "APPROVAL_REQUIRED", 403);
    if (!port.configured) throw new PolicyBlockedError("GHL not commissioned", "TRANSPORT_UNCONFIGURED", 503);
    const key = lifecycleIdempotencyKey([i.workspaceId, i.businessId, "social", i.summary, i.scheduleDateIso]);
    const post = await port.scheduleSocialPost({ accountIds: i.accountIds, summary: req(i.summary, "summary"),
      scheduleDateIso: i.scheduleDateIso, ownerApproved: true, idempotencyKey: key });
    const r: GhlEntityRecord = { id: this.ids.next("ghl"), workspaceId: i.workspaceId, businessId: i.businessId,
      kind: "social_post", externalId: post.id, version: 1, status: "scheduled",
      readAfterWriteVerified: false, audit: [{ at: this.now(), action: "social.schedule", detail: "approval-gated" }] };
    this.ghlRecords.set(r.id, r); return r;
  }
  public ghlAttribution(ws: string, biz: string): { records: number; verified: number; realNetMinor: number; honesty: string } {
    const recs = [...this.ghlRecords.values()].filter((r) => r.workspaceId === ws && r.businessId === biz);
    return { records: recs.length, verified: recs.filter((r) => r.readAfterWriteVerified).length,
      realNetMinor: this.reconcileProfit(ws, biz).realNetMinor,
      honesty: "attribution joins GHL records to ledger journeys by business; analytics never invent revenue" };
  }

  /* §8 Learning loop 1-8 */
  public recordDecision(i: { workspaceId: string; businessId: string; decision: string; objective: string;
    expected: { metric: string; value: number }; evidenceKind: EvidenceKind;
    attribution: LearningDecision["attribution"] }): LearningDecision {
    const d: LearningDecision = { id: this.ids.next("learn"), workspaceId: req(i.workspaceId, "workspaceId"),
      businessId: req(i.businessId, "businessId"), decision: req(i.decision, "decision"),
      objective: req(i.objective, "objective"), expected: i.expected, actual: null, variance: null,
      evidenceKind: i.evidenceKind, independentEvidenceRef: null, attribution: i.attribution,
      step: "decision_recorded", promotionAuthorized: false };
    this.decisions.set(d.id, d); return d;
  }
  public advanceLearning(id: string, ws: string, biz: string, step: LearningStep,
    payload?: { actual?: { metric: string; value: number }; independentEvidenceRef?: string; promotionAuthorized?: boolean }): LearningDecision {
    const d = this.scoped(this.decisions, id, ws, biz);
    const order: LearningStep[] = ["decision_recorded", "executed", "evidence_collected", "results_recorded", "compared", "attributed", "experiment_designed", "promoted"];
    if (order.indexOf(step) !== order.indexOf(d.step) + 1)
      throw new ValidationError(`learning loop must advance in order: ${d.step} -> ${step} not allowed`);
    if (step === "evidence_collected" && !payload?.independentEvidenceRef)
      throw new ValidationError("independent execution evidence reference required (step 3)");
    if (step === "results_recorded") {
      if (!payload?.actual || payload.actual.metric !== d.expected.metric)
        throw new ValidationError("actual result must match expected metric (step 4/5)");
      d.actual = payload.actual; d.variance = payload.actual.value - d.expected.value;
    }
    if (step === "promoted" && (!payload?.promotionAuthorized || d.evidenceKind !== "real"))
      throw new PolicyBlockedError("Promotion only after evaluation + authorization, and never on simulated outcomes", "APPROVAL_REQUIRED", 403);
    if (payload?.independentEvidenceRef) d.independentEvidenceRef = payload.independentEvidenceRef;
    if (step === "promoted") d.promotionAuthorized = true;
    d.step = step; return d;
  }
  public scorecard(ws: string, dimension: keyof LearningDecision["attribution"] | "business"): ScorecardRow[] {
    const rows = new Map<string, ScorecardRow & { varianceSum: number }>();
    for (const d of this.decisions.values()) {
      if (d.workspaceId !== ws) continue;
      const key = dimension === "business" ? d.businessId : (d.attribution[dimension] ?? "unattributed");
      const row = rows.get(key) ?? { key, decisions: 0, realOutcomes: 0, simulatedExcluded: 0, meanVariance: null, wins: 0, losses: 0, varianceSum: 0 };
      row.decisions++;
      if (d.evidenceKind !== "real") row.simulatedExcluded++;
      else if (d.variance !== null) { row.realOutcomes++; row.varianceSum += d.variance; if (d.variance > 0) row.wins++; else if (d.variance < 0) row.losses++; }
      rows.set(key, row);
    }
    return [...rows.values()].map(({ varianceSum, ...r }) => ({ ...r,
      meanVariance: r.realOutcomes ? varianceSum / r.realOutcomes : null }));
  }

  /* §9 Self-healing orchestration (contracts, hard boundary) */
  public openIncident(i: { workspaceId: string; title: string; touchesProtectedPolicy: boolean }): Incident {
    const inc: Incident = { id: this.ids.next("incident"), workspaceId: req(i.workspaceId, "workspaceId"),
      title: req(i.title, "title"), stage: "detected", rootCause: null, patchSummary: null,
      regressionPassed: false, securityPassed: false, sentinelVerified: false,
      touchesProtectedPolicy: i.touchesProtectedPolicy, ownerAuthorized: false, audit: [`detected ${this.now()}`] };
    this.incidents.set(inc.id, inc); return inc;
  }
  public advanceIncident(id: string, stage: IncidentStage,
    payload?: { rootCause?: string; patchSummary?: string; regressionPassed?: boolean;
      securityPassed?: boolean; sentinelVerified?: boolean; ownerAuthorized?: boolean }): Incident {
    const inc = this.incidents.get(id);
    if (!inc) throw new ValidationError(`incident not found: ${id}`);
    if (payload?.rootCause) inc.rootCause = payload.rootCause;
    if (payload?.patchSummary) inc.patchSummary = payload.patchSummary;
    if (payload?.regressionPassed !== undefined) inc.regressionPassed = payload.regressionPassed;
    if (payload?.securityPassed !== undefined) inc.securityPassed = payload.securityPassed;
    if (payload?.sentinelVerified !== undefined) inc.sentinelVerified = payload.sentinelVerified;
    if (payload?.ownerAuthorized !== undefined) inc.ownerAuthorized = payload.ownerAuthorized;
    if (stage === "tests_passed" && !(inc.regressionPassed && inc.securityPassed)) {
      inc.stage = "quarantined"; inc.audit.push("quarantined: regression/security not both passed");
      return inc;
    }
    if (stage === "sentinel_verified" && !inc.sentinelVerified)
      throw new PolicyBlockedError("Independent SENTINEL verification required", "APPROVAL_REQUIRED", 403);
    if ((stage === "draft_pr_contract" || stage === "staging_contract" || stage === "release_gate")
        && inc.touchesProtectedPolicy && !inc.ownerAuthorized)
      throw new PolicyBlockedError("Self-healing never modifies production/financial/security policy without owner authorization", "APPROVAL_REQUIRED", 403);
    if (stage === "release_gate" && !inc.ownerAuthorized)
      throw new PolicyBlockedError("Release gate requires owner authorization; no autonomous production deploy", "APPROVAL_REQUIRED", 403);
    inc.stage = stage; inc.audit.push(`${stage} ${this.now()}`); return inc;
  }

  /* §10 Commissioning status (names only, never values) */
  public providerStatus(envPresent: (name: string) => boolean): Array<{ id: string; status: string; missingEnv: string[]; paid: boolean; note: string }> {
    return PROVIDER_REGISTRY.map((p) => {
      const missing = p.env.filter((e) => !envPresent(e));
      return { id: p.id, paid: p.paid, note: p.note, missingEnv: missing,
        status: missing.length ? "blocked_uncommissioned" : "credentials_present_live_unverified" };
    });
  }

  public statusTable(): Array<{ section: string; row: string; status: string }> {
    return [
      ["5", "Discover opportunities", "sandbox-verified schedule+fail-closed provider; live research owner-gated"],
      ["5", "Evaluate profitability", "sandbox-verified cost/margin/feedback model"],
      ["5", "Validate demand", "sandbox-verified experiment+stop-loss SENTINEL decision"],
      ["5", "Create offers/products", "sandbox-verified persistent production stages, publish approval-gated"],
      ["5", "Build funnels", "sandbox-verified GHL funnel sync lock; publication approval-gated"],
      ["5", "Acquire customers", "sandbox-verified qualify/consent/suppression; outreach OFF default"],
      ["5", "Checkout", "sandbox journey; live commissioning owner-gated"],
      ["5", "Entitlement", "sandbox payment-to-access; simulated never grants"],
      ["5", "Deliver/support", "sandbox delivery state machine; external adapters owner-gated"],
      ["5", "Reconcile profit", "sandbox settlement/fees/refunds/costs; real USD 0"],
      ["5", "Learn/scale", "§8 loop; scale approval-gated"],
      ["6", "GHL contact/opportunity creation", "sandbox port verified read-after-write; live owner-gated"],
      ["6", "Pipeline transitions", "sandbox deterministic+version lock+terminal approval"],
      ["6", "Funnel sync / workflow conflict", "sandbox optimistic lock"],
      ["6", "Social Planner", "sandbox contract approval-gated OFF default"],
      ["6", "Conversations/support", "partial: journey support states; GHL conversation execution owner-gated"],
      ["6", "Attribution/analytics", "sandbox join to ledger; real USD 0"],
      ["8", "Continuous learning loop+scorecard", "sandbox-verified 8-step; simulated excluded"],
      ["9", "Self-healing orchestration", "sandbox contracts+quarantine+hard boundary; no prod modification"],
      ["10", "Provider commissioning+deployment design", "registry fail-closed; Contabo/Render reconciliation doc+validator"],
    ].map(([section, row, status]) => ({ section: section!, row: row!, status: status! }));
  }
}
