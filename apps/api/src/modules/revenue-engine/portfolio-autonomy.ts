import { dnaReadBusinessRegistry, dnaResolvePortfolioBusiness } from "../business-dna/business-dna.js";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import { sequentialIdGenerator, systemClock, type EngineClock, type IdGenerator } from "./types.js";

/**
 * TRINITY OMNI Portfolio Autonomy (owner directive 2026-12-22).
 * Multi-business autonomous OS contracts: independent business workspaces,
 * evidence-gated commercial lifecycle, creative acceptance >=92/100 with
 * zero critical defects, canonical tool-gateway/lease duplicate prevention,
 * finance honesty. USD 500k/month is aspirational only — never a forecast,
 * spend permission, or revenue claim. Verified revenue USD 0, NO-GO.
 * Atomé/LEX/client/owner-private scopes are isolated and never commercial
 * portfolio businesses.
 */
export const PORTFOLIO_BUSINESSES = dnaReadBusinessRegistry().filter(b => b.brandId !== undefined).map(b => b.businessId);
export const ISOLATED_SCOPES = ["atome_design", "lex_supreme", "client_projects", "owner_private"] as const;
export const LIFECYCLE_GATES = [
  "discovery", "validation", "economics", "authorization", "provisioning",
  "production", "quality", "funnel", "marketing", "leads", "sales",
  "verified_payment", "fulfillment", "support", "reconciliation",
  "learning", "scale_or_terminate",
] as const;
export type LifecycleGate = (typeof LIFECYCLE_GATES)[number];

export interface BusinessWorkspace {
  id: string; workspaceId: string; businessKey: string; identity: string;
  budgetCapMinor: number; spentMinor: number; emergencyStopped: boolean;
  permissions: string[]; queueDepth: number;
}
export interface GateRecord {
  id: string; businessWorkspaceId: string; gate: LifecycleGate;
  evidenceRef: string; evidenceKind: "real" | "sandbox" | "simulated";
  passed: boolean; at: string;
}
export interface CreativeAsset {
  id: string; businessWorkspaceId: string; campaignId: string; contentId: string;
  sourceId: string; score: number; criticalDefects: number;
  status: "accepted" | "rejected" | "published_approved";
}
export interface ToolLease { toolKey: string; holder: string; expiresAt: string; idempotencyKey: string }

function req(v: string, f: string): string { const x = v?.trim(); if (!x) throw new ValidationError(`${f} required`); return x; }

export class PortfolioAutonomyEngine {
  private readonly clock: EngineClock; private readonly ids: IdGenerator;
  private readonly businesses = new Map<string, BusinessWorkspace>();
  private readonly gates = new Map<string, GateRecord[]>();
  private readonly assets = new Map<string, CreativeAsset>();
  private readonly leases = new Map<string, ToolLease>();
  private readonly executedKeys = new Set<string>();
  public constructor(opts?: { clock?: EngineClock; ids?: IdGenerator }) {
    this.clock = opts?.clock ?? systemClock; this.ids = opts?.ids ?? sequentialIdGenerator();
  }
  public createBusinessWorkspace(i: { workspaceId: string; businessKey: string; identity: string; budgetCapMinor: number }): BusinessWorkspace {
    const key = req(i.businessKey, "businessKey").toLowerCase();
    if ([...ISOLATED_SCOPES, "personal", "atome", "atomé", "lex"].includes(key))
      throw new PolicyBlockedError(`Scope ${key} is isolated and never a portfolio business`, "APPROVAL_REQUIRED", 403);
    const registered = dnaResolvePortfolioBusiness(key);
    if (!registered) throw new ValidationError(`unknown businessKey ${key}; use a canonical registered portfolio business`);
    if (!Number.isSafeInteger(i.budgetCapMinor) || i.budgetCapMinor < 0 ||
        i.budgetCapMinor > registered.sandboxBudgetCapMinor) throw new ValidationError("budgetCapMinor exceeds configured sandbox cap");
    const workspaceId = req(i.workspaceId, "workspaceId");
    const identity = req(i.identity, "identity");
    const existing = [...this.businesses.values()].find(b => b.workspaceId === workspaceId && b.businessKey === registered.businessId);
    if (existing) {
      if (existing.identity !== identity || existing.budgetCapMinor !== i.budgetCapMinor)
        throw new ValidationError("business workspace already registered; cannot reset identity or budget through creation");
      return { ...existing, permissions: [...existing.permissions] };
    }
    const b: BusinessWorkspace = { id: this.ids.next("bizws"), workspaceId,
      businessKey: registered.businessId, identity, budgetCapMinor: i.budgetCapMinor,
      spentMinor: 0, emergencyStopped: false, permissions: ["read", "draft"], queueDepth: 0 };
    this.businesses.set(b.id, b); this.gates.set(b.id, []); return { ...b, permissions: [...b.permissions] };
  }
  private biz(id: string, ws: string): BusinessWorkspace {
    const b = this.businesses.get(id);
    if (!b || b.workspaceId !== ws) throw new ValidationError(`business workspace not found in scope: ${id}`);
    return b;
  }
  public emergencyStop(id: string, ws: string): BusinessWorkspace { const b = this.biz(id, ws); b.emergencyStopped = true; return { ...b, permissions: [...b.permissions] }; }
  /** Evidence gate: sequential, evidence required, simulated never passes payment/scale gates. */
  public passGate(id: string, ws: string, gate: LifecycleGate, evidenceRef: string,
    evidenceKind: GateRecord["evidenceKind"], approvalGranted = false): GateRecord {
    const b = this.biz(id, ws);
    if (b.emergencyStopped) throw new PolicyBlockedError("business emergency-stopped", "EMERGENCY_HALT_ACTIVE", 403);
    const records = this.gates.get(id)!;
    const expected = LIFECYCLE_GATES[records.filter((r) => r.passed).length];
    if (gate !== expected) throw new ValidationError(`lifecycle gate out of order: expected ${expected}, got ${gate}`);
    if (evidenceKind === "real") throw new PolicyBlockedError("legacy sandbox cannot attest real evidence; use authoritative persistent commercial workflow", "APPROVAL_REQUIRED", 403);
    if (!evidenceRef?.trim()) throw new ValidationError("no completion without execution evidence");
    if ((gate === "verified_payment" || gate === "scale_or_terminate" || gate === "authorization") && evidenceKind === "simulated")
      throw new PolicyBlockedError(`simulated evidence cannot pass ${gate}`, "APPROVAL_REQUIRED", 403);
    if ((gate === "authorization" || gate === "scale_or_terminate" || gate === "marketing") && !approvalGranted)
      throw new PolicyBlockedError(`${gate} gate requires approval`, "APPROVAL_REQUIRED", 403);
    const r: GateRecord = { id: this.ids.next("gate"), businessWorkspaceId: id, gate,
      evidenceRef, evidenceKind, passed: true, at: this.clock.now().toISOString() };
    records.push(r); return { ...r };
  }
  public gateProgress(id: string, ws: string): { passed: number; total: number; nextGate: string | null; honesty: string } {
    this.biz(id, ws);
    const passed = this.gates.get(id)!.filter((r) => r.passed).length;
    return { passed, total: LIFECYCLE_GATES.length, nextGate: LIFECYCLE_GATES[passed] ?? null,
      honesty: "sandbox rehearsal only; no real evidence or live authorization" };
  }
  /** Creative acceptance: actual inspection score >=92, zero critical defects. */
  public inspectCreative(i: { businessWorkspaceId: string; workspaceId: string; campaignId: string;
    contentId: string; sourceId: string; score: number; criticalDefects: number }): CreativeAsset {
    const business = this.biz(i.businessWorkspaceId, i.workspaceId);
    if (business.emergencyStopped) throw new PolicyBlockedError("business emergency-stopped", "EMERGENCY_HALT_ACTIVE", 403);
    if (!Number.isSafeInteger(i.criticalDefects) || i.criticalDefects < 0) throw new ValidationError("criticalDefects must be a non-negative integer");
    if (!(i.score >= 0 && i.score <= 100)) throw new ValidationError("score 0..100");
    const a: CreativeAsset = { id: this.ids.next("asset"), businessWorkspaceId: i.businessWorkspaceId,
      campaignId: req(i.campaignId, "campaignId"), contentId: req(i.contentId, "contentId"),
      sourceId: req(i.sourceId, "sourceId"), score: i.score, criticalDefects: i.criticalDefects,
      status: i.score >= 92 && i.criticalDefects === 0 ? "accepted" : "rejected" };
    this.assets.set(a.id, a); return { ...a };
  }
  public publishCreative(assetId: string, approvalGranted: boolean): CreativeAsset {
    const a = this.assets.get(assetId);
    if (!a) throw new ValidationError(`asset not found: ${assetId}`);
    if (this.businesses.get(a.businessWorkspaceId)?.emergencyStopped)
      throw new PolicyBlockedError("business emergency-stopped", "EMERGENCY_HALT_ACTIVE", 403);
    if (a.status !== "accepted") throw new PolicyBlockedError("never publish failed assets (<92 or critical defects)", "APPROVAL_REQUIRED", 403);
    if (!approvalGranted) throw new PolicyBlockedError("publication requires approval; outbound OFF by default", "APPROVAL_REQUIRED", 403);
    a.status = "published_approved"; return { ...a };
  }
  /** Canonical tool gateway lease + idempotency: no duplicate execution across providers. */
  public acquireToolLease(toolKey: string, holder: string, idempotencyKey: string, ttlSeconds = 300): ToolLease {
    req(toolKey, "toolKey"); req(holder, "holder"); req(idempotencyKey, "idempotencyKey");
    if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > 3600) throw new ValidationError("invalid lease TTL");
    if (this.executedKeys.has(idempotencyKey))
      throw new PolicyBlockedError(`duplicate execution prevented: idempotency key already executed`, "APPROVAL_REQUIRED", 409);
    const existing = this.leases.get(toolKey);
    if (existing && new Date(existing.expiresAt) > this.clock.now()) {
      if (existing.holder === holder && existing.idempotencyKey === idempotencyKey) return { ...existing };
      throw new PolicyBlockedError(`tool ${toolKey} leased by ${existing.holder} (single scheduler authority)`, "APPROVAL_REQUIRED", 409);
    }
    if ([...this.leases.values()].some(l => l.idempotencyKey === idempotencyKey && new Date(l.expiresAt) > this.clock.now()))
      throw new PolicyBlockedError("duplicate in-flight idempotency key", "APPROVAL_REQUIRED", 409);
    const lease: ToolLease = { toolKey, holder, idempotencyKey,
      expiresAt: new Date(this.clock.now().getTime() + ttlSeconds * 1000).toISOString() };
    this.leases.set(toolKey, lease); return { ...lease };
  }
  public completeToolExecution(toolKey: string, holder: string, idempotencyKey: string): { executed: true } {
    const lease = this.leases.get(toolKey);
    if (!lease || lease.holder !== holder || lease.idempotencyKey !== idempotencyKey || new Date(lease.expiresAt) <= this.clock.now() || this.executedKeys.has(idempotencyKey))
      throw new ValidationError("tool execution without matching lease");
    this.executedKeys.add(idempotencyKey); this.leases.delete(toolKey); return { executed: true };
  }
  /** Finance: prepaid cap enforcement, settled-only revenue. */
  public recordSpend(id: string, ws: string, amountMinor: number, prepaid: boolean): BusinessWorkspace {
    const b = this.biz(id, ws);
    if (b.emergencyStopped) throw new PolicyBlockedError("business emergency-stopped", "EMERGENCY_HALT_ACTIVE", 403);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new ValidationError("spend amount must be a positive integer");
    if (!prepaid) throw new PolicyBlockedError("paid spend prepaid-only with explicit limits; no top-ups/ads unauthorized", "APPROVAL_REQUIRED", 403);
    if (b.spentMinor + amountMinor > b.budgetCapMinor)
      throw new PolicyBlockedError(`budget cap exceeded: ${b.spentMinor}+${amountMinor} > ${b.budgetCapMinor}`, "APPROVAL_REQUIRED", 403);
    b.spentMinor += amountMinor; return { ...b, permissions: [...b.permissions] };
  }
  public certification(): Array<{ priority: string; item: string; status: string }> {
    return [
      ["P0", "security/secret rotation/release/DB parity/infra cert", "blocked-owner: e2e3b2b rotation, staging parity, GO"],
      ["P1", "live payment-to-delivery-to-reconciliation one digital product", "sandbox-verified journey; live Stripe commissioning owner-gated"],
      ["P2", "organic content-to-sale attribution", "sandbox attribution ids enforced; live channels owner-gated"],
      ["P3", "Trinity Ad + Agent Factory offers", "sandbox workspaces/gates; offers need owner approval"],
      ["P4", "media/digital businesses (PETWISE/comedy/YouTube)", "sandbox workspaces; publishing owner-gated"],
      ["P5", "controlled autonomous discovery/creation", "sandbox discovery fail-closed; provider commissioning owner-gated"],
      ["P6", "scale validated profitable businesses", "blocked: no validated profitable business yet, verified USD 0"],
    ].map(([priority, item, status]) => ({ priority: priority!, item: item!, status: status! }));
  }
}

/* Master Plan deltas (§20 portfolio): autonomy certification, venture
 * scoring with overrides, creative rubric, metrics provenance, milestones. */
export const AUTONOMY_STAGES = ["supervised", "assisted", "bounded_autonomous", "portfolio_autonomous", "certified_autonomous"] as const;
export const CREATIVE_AUTO_REJECT_DEFECTS = [
  "unreadable_text", "watermark", "rights_violation", "brand_mismatch",
  "broken_layout", "misleading_claim", "missing_disclosure",
] as const;
export interface VentureScoreInput {
  demand: number; margin: number; speedToRevenue: number; defensibility: number;
  automationFit: number; riskInverse: number;
  overrides: { legal: boolean; security: boolean; budget: boolean; licensing: boolean };
}
export function scoreVenture(i: VentureScoreInput): { score: number; verdict: string; overrideBlocked: boolean } {
  const blocked = Object.values(i.overrides).some(Boolean);
  const score = Math.round(0.25 * i.demand + 0.25 * i.margin + 0.15 * i.speedToRevenue
    + 0.15 * i.defensibility + 0.1 * i.automationFit + 0.1 * i.riskInverse);
  return { score, overrideBlocked: blocked,
    verdict: blocked ? "blocked_override_legal_security_budget_or_licensing"
      : score >= 70 ? "pursue_supervised" : score >= 50 ? "validate_further" : "reject" };
}
export function creativeRubric(i: { scores: Record<string, number>; defects: string[] }): { total: number; accepted: boolean; autoRejected: string[] } {
  const values = Object.values(i.scores);
  const total = values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0;
  const autoRejected = i.defects.filter((d) => (CREATIVE_AUTO_REJECT_DEFECTS as readonly string[]).includes(d));
  return { total, autoRejected, accepted: total >= 92 && autoRejected.length === 0 };
}
export interface MetricRecord { name: string; value: number; source: string; timestamp: string; businessKey: string; confidence: number; kind: "real" | "sandbox" | "simulated" }
export function validateMetric(m: MetricRecord): MetricRecord {
  if (!m.source?.trim() || !m.timestamp?.trim() || !m.businessKey?.trim() || !(m.confidence >= 0 && m.confidence <= 1))
    throw new ValidationError("metrics require source, timestamp, business and confidence 0..1");
  return m;
}
export const PROFIT_MILESTONES_MINOR = [100_00, 1000_00, 10000_00, 100000_00, 500000_00] as const;
export function milestoneStatus(realNetProfitMinor: number): { reachedMinor: number; nextMinor: number | null; honesty: string } {
  const reached = [...PROFIT_MILESTONES_MINOR].filter((m) => realNetProfitMinor >= m).pop() ?? 0;
  const next = PROFIT_MILESTONES_MINOR.find((m) => realNetProfitMinor < m) ?? null;
  return { reachedMinor: reached, nextMinor: next,
    honesty: "milestones count verified net profit only, never revenue/simulated; USD 500k aspirational" };
}
export const LEARNING_BRAINS = ["market", "product", "creative", "sales", "finance", "operations", "engineering", "customer", "portfolio"] as const;
