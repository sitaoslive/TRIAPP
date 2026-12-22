/**
 * TRINITY Agent Fabric — coordination protocol core (Layer 11, 2026-12-22).
 *
 * Enhance-only layer over existing modules (reused, not duplicated):
 *  - missions/mission-engine.ts (MissionAndSentinelEngine, DB-backed missions)
 *  - nexus/nexus-orchestrator.ts + worker-runtime.ts (durable orchestration)
 *  - agents/agent-registry|runtime|governed-tools|team-delegation
 *  - memory/memory-service.ts (sanitizeMemoryContent reused below)
 *  - providers/model-routing.ts (free-first policy) + qwen4.ts (exact id)
 *  - events/outbox-service.ts, control/emergency-controls.ts (kill switches)
 *  - learning/learning-engine.ts (#43 bounded repair runner / evidence)
 *  - proactive/proactive-evaluator.ts, voice/voice-session-service.ts,
 *    push/push-token-service.ts, integrity/integrity-engine.ts,
 *    governance/governance-service.ts, hermes/*, agent-manager/*,
 *    protocol/execution-protocol.ts
 *
 * This module is the deterministic, sandbox-only coordination contract those
 * agents share: one mission queue with leases, typed handoffs that cannot
 * widen authorization, SENTINEL fail-closed gates, scoped shared memory,
 * OmniRoute free-first scorecards, background/voice outbox, the software-
 * engineer sandbox profile, deployment validation/rollback state machine,
 * PR janitor reports, provider verification matrix and Samsung acceptance
 * evidence format. It performs NO external calls, NO network, NO sends,
 * NO spend, NO deployment and NO live inference. Outbound is off by
 * default: items queue, they are never sent from here.
 *
 * Owner/live gates stay blocked and are never claimed closed here: secret
 * rotation (e2e3b2b), credentials/OAuth, staging, physical Samsung
 * acceptance, live Contabo/provider roundtrips, production GO.
 * Production NO-GO, revenue USD 0, live-verified 0%.
 */
import { createHash, randomUUID } from "node:crypto";
import { sanitizeMemoryContent } from "../memory/memory-service.js";
import { QWEN4_MODEL_ID } from "../providers/qwen4.js";

export class AgentFabricError extends Error {
  public readonly code: string;
  public constructor(code: string, message: string) {
    super(message);
    this.name = "AgentFabricError";
    this.code = code;
  }
}
const fail = (code: string, msg: string): never => {
  throw new AgentFabricError(code, msg);
};
const nonEmpty = (v: string, field: string): string => {
  const t = v?.trim();
  if (!t) fail("validation", `${field} is required`);
  return t;
};
const iso = (d?: Date): string => (d ?? new Date()).toISOString();
const hash = (s: string): string => createHash("sha256").update(s).digest("hex");

/* ------------------------------------------------------------------ */
/* 1. Mission queue + leases                                           */
/* ------------------------------------------------------------------ */

export type MissionStatus =
  | "queued" | "leased" | "running" | "blocked_owner_gate"
  | "completed" | "failed" | "cancelled";

export interface MissionConstraints {
  /** Permissions granted by the authorization; handoffs may only narrow. */
  permissions: readonly string[];
  /** Budget ceiling in USD cents; 0 = no spend authorized. */
  budgetCapCents: number;
  outboundAllowed: boolean;
  deploymentAllowed: boolean;
  liveTradingAllowed: boolean;
  paidInferenceAllowed: boolean;
}

export interface EvidenceBundle {
  diffRef: string;
  testReportRef: string;
  ciRef: string;
  traceabilityRef: string;
  /** Exact test counts, e.g. { passed: 1114, skipped: 2, failed: 0 }. */
  testCounts: { passed: number; skipped: number; failed: number };
}

export interface MissionContract {
  id: string;
  workspaceId: string;
  intent: string;
  /** Verbatim owner authorization text/reference; never paraphrased wider. */
  authorizationRef: string;
  constraints: MissionConstraints;
  evidenceRequired: readonly string[];
  stopConditions: readonly string[];
  dependencies: readonly string[];
  /** Modules/files this mission needs to lease. */
  leaseTargets: readonly string[];
  status: MissionStatus;
  blockedGate?: string;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

export interface Lease {
  id: string;
  missionId: string;
  agentId: string;
  targets: readonly string[];
  acquiredAt: string;
  heartbeatAt: string;
  expiresAt: string;
}

export interface MissionQueueOptions {
  leaseTtlMs?: number;
  stallAfterMs?: number;
  maxRedispatch?: number;
}

export class MissionQueue {
  private readonly missions = new Map<string, MissionContract>();
  private readonly leases = new Map<string, Lease>();
  private readonly evidence = new Map<string, EvidenceBundle>();
  private readonly leaseTtlMs: number;
  private readonly stallAfterMs: number;
  private readonly maxRedispatch: number;

  public constructor(opts: MissionQueueOptions = {}) {
    this.leaseTtlMs = opts.leaseTtlMs ?? 15 * 60_000;
    this.stallAfterMs = opts.stallAfterMs ?? 5 * 60_000;
    this.maxRedispatch = opts.maxRedispatch ?? 3;
    if (this.leaseTtlMs <= 0 || this.stallAfterMs <= 0 || this.maxRedispatch < 0) {
      fail("validation", "queue timing/redispatch options must be positive");
    }
  }

  public enqueue(input: Omit<MissionContract, "status" | "attempts" | "createdAt" | "updatedAt" | "blockedGate"> & { now?: Date }): MissionContract {
    nonEmpty(input.id, "mission id");
    nonEmpty(input.workspaceId, "workspaceId");
    nonEmpty(input.intent, "intent");
    nonEmpty(input.authorizationRef, "authorizationRef (verbatim)");
    if (this.missions.has(input.id)) fail("conflict", `mission ${input.id} already queued`);
    if (input.constraints.budgetCapCents < 0 || !Number.isInteger(input.constraints.budgetCapCents)) {
      fail("validation", "budgetCapCents must be a non-negative integer");
    }
    if (input.evidenceRequired.length === 0) fail("validation", "evidenceRequired must name at least one artifact");
    if (input.stopConditions.length === 0) fail("validation", "stopConditions must name at least one condition");
    for (const dep of input.dependencies) {
      if (dep === input.id) fail("validation", "mission cannot depend on itself");
    }
    const now = iso(input.now);
    const mission: MissionContract = {
      ...input, status: "queued", attempts: 0, createdAt: now, updatedAt: now,
    };
    this.missions.set(mission.id, mission);
    return structuredClone(mission);
  }

  public get(id: string): MissionContract {
    const m = this.missions.get(id);
    if (!m) fail("not_found", `mission ${id} not found`);
    return structuredClone(m!);
  }

  private dependenciesMet(m: MissionContract): boolean {
    return m.dependencies.every((d) => this.missions.get(d)?.status === "completed");
  }

  /** Targets overlap if equal or one is a path-prefix of the other. */
  private static targetsOverlap(a: string, b: string): boolean {
    const na = a.replace(/\/+$/, "");
    const nb = b.replace(/\/+$/, "");
    return na === nb || na.startsWith(`${nb}/`) || nb.startsWith(`${na}/`);
  }

  public acquireLease(missionId: string, agentId: string, now = new Date()): Lease {
    nonEmpty(agentId, "agentId");
    const m = this.missions.get(missionId);
    if (!m) fail("not_found", `mission ${missionId} not found`);
    if (m!.status === "blocked_owner_gate") {
      fail("blocked_owner_gate", `mission parked on owner gate: ${m!.blockedGate ?? "unnamed"}`);
    }
    if (m!.status !== "queued") fail("conflict", `mission ${missionId} is ${m!.status}, not queued`);
    if (!this.dependenciesMet(m!)) fail("dependencies_unmet", `mission ${missionId} dependencies not completed`);
    for (const lease of this.leases.values()) {
      if (new Date(lease.expiresAt).getTime() <= now.getTime()) continue;
      const clash = lease.targets.some((t) => m!.leaseTargets.some((u) => MissionQueue.targetsOverlap(t, u)));
      if (clash) fail("lease_conflict", `targets overlap lease ${lease.id} held by ${lease.agentId} for mission ${lease.missionId}`);
    }
    const lease: Lease = {
      id: randomUUID(), missionId, agentId, targets: [...m!.leaseTargets],
      acquiredAt: iso(now), heartbeatAt: iso(now),
      expiresAt: new Date(now.getTime() + this.leaseTtlMs).toISOString(),
    };
    this.leases.set(lease.id, lease);
    m!.status = "leased";
    m!.attempts += 1;
    m!.updatedAt = iso(now);
    return structuredClone(lease);
  }

  public heartbeat(leaseId: string, now = new Date()): Lease {
    const lease = this.leases.get(leaseId);
    if (!lease) fail("not_found", `lease ${leaseId} not found`);
    lease!.heartbeatAt = iso(now);
    lease!.expiresAt = new Date(now.getTime() + this.leaseTtlMs).toISOString();
    const m = this.missions.get(lease!.missionId);
    if (m && m.status === "leased") m.status = "running";
    if (m) m.updatedAt = iso(now);
    return structuredClone(lease!);
  }

  public releaseLease(leaseId: string, now = new Date()): void {
    const lease = this.leases.get(leaseId);
    if (!lease) fail("not_found", `lease ${leaseId} not found`);
    this.leases.delete(leaseId);
    const m = this.missions.get(lease!.missionId);
    if (m && (m.status === "leased" || m.status === "running")) {
      m.status = "queued";
      m.updatedAt = iso(now);
    }
  }

  /**
   * Stall detection + re-dispatch: expired/stale leases are reclaimed and
   * their missions re-queued, bounded by maxRedispatch; beyond that the
   * mission parks as failed (never an unbounded retry loop).
   */
  public sweepStalled(now = new Date()): { redispatched: string[]; exhausted: string[] } {
    const redispatched: string[] = [];
    const exhausted: string[] = [];
    for (const lease of [...this.leases.values()]) {
      const stale = now.getTime() - new Date(lease.heartbeatAt).getTime() > this.stallAfterMs;
      const expired = new Date(lease.expiresAt).getTime() <= now.getTime();
      if (!stale && !expired) continue;
      this.leases.delete(lease.id);
      const m = this.missions.get(lease.missionId);
      if (!m || (m.status !== "leased" && m.status !== "running")) continue;
      if (m.attempts > this.maxRedispatch) {
        m.status = "failed";
        exhausted.push(m.id);
      } else {
        m.status = "queued";
        redispatched.push(m.id);
      }
      m.updatedAt = iso(now);
    }
    return { redispatched, exhausted };
  }

  /** Park on a named owner gate. Parked missions never retry-loop. */
  public parkBlocked(missionId: string, ownerGate: string, now = new Date()): MissionContract {
    nonEmpty(ownerGate, "ownerGate");
    const m = this.missions.get(missionId);
    if (!m) fail("not_found", `mission ${missionId} not found`);
    for (const lease of [...this.leases.values()]) {
      if (lease.missionId === missionId) this.leases.delete(lease.id);
    }
    m!.status = "blocked_owner_gate";
    m!.blockedGate = ownerGate.trim();
    m!.updatedAt = iso(now);
    return structuredClone(m!);
  }

  /** Owner-gate cleared externally (evidence recorded by owner) -> requeue. */
  public unpark(missionId: string, gateClearanceRef: string, now = new Date()): MissionContract {
    nonEmpty(gateClearanceRef, "gateClearanceRef");
    const m = this.missions.get(missionId);
    if (!m) fail("not_found", `mission ${missionId} not found`);
    if (m!.status !== "blocked_owner_gate") fail("conflict", `mission ${missionId} is not parked`);
    m!.status = "queued";
    delete m!.blockedGate;
    m!.updatedAt = iso(now);
    return structuredClone(m!);
  }

  /**
   * Completion requires a full evidence bundle. A status flag alone, a
   * bundle with failing tests, or missing refs are all rejected.
   */
  public complete(missionId: string, bundle: EvidenceBundle | undefined, now = new Date()): MissionContract {
    const m = this.missions.get(missionId);
    if (!m) fail("not_found", `mission ${missionId} not found`);
    if (m!.status === "blocked_owner_gate") fail("blocked_owner_gate", `mission parked on owner gate: ${m!.blockedGate ?? "unnamed"}`);
    if (m!.status !== "leased" && m!.status !== "running") {
      fail("conflict", `mission ${missionId} is ${m!.status}; only leased/running missions complete`);
    }
    if (!bundle) fail("evidence_required", "completion requires an evidence bundle; a status flag alone is rejected");
    for (const field of ["diffRef", "testReportRef", "ciRef", "traceabilityRef"] as const) {
      nonEmpty(bundle![field], `evidence.${field}`);
    }
    const c = bundle!.testCounts;
    if (!c || c.failed !== 0 || c.passed <= 0 || c.skipped < 0) {
      fail("evidence_required", "evidence testCounts must show passed>0 and failed=0");
    }
    for (const lease of [...this.leases.values()]) {
      if (lease.missionId === missionId) this.leases.delete(lease.id);
    }
    this.evidence.set(missionId, structuredClone(bundle!));
    m!.status = "completed";
    m!.updatedAt = iso(now);
    return structuredClone(m!);
  }

  public evidenceFor(missionId: string): EvidenceBundle | undefined {
    const e = this.evidence.get(missionId);
    return e ? structuredClone(e) : undefined;
  }

  public list(status?: MissionStatus): MissionContract[] {
    return [...this.missions.values()]
      .filter((m) => !status || m.status === status)
      .map((m) => structuredClone(m));
  }
}

/* ------------------------------------------------------------------ */
/* 2. Typed handoffs + SENTINEL gates (cannot widen authorization)     */
/* ------------------------------------------------------------------ */

export interface HandoffContract {
  fromAgent: string;
  toAgent: string;
  missionId: string;
  inputRef: string;
  authorizationRef: string;
  constraints: MissionConstraints;
  evidenceRequired: readonly string[];
  stopConditions: readonly string[];
}

export function validateHandoff(parent: MissionContract, handoff: HandoffContract): { ok: true } {
  if (handoff.missionId !== parent.id) fail("handoff_scope", "handoff mission does not match parent mission");
  nonEmpty(handoff.fromAgent, "fromAgent");
  nonEmpty(handoff.toAgent, "toAgent");
  nonEmpty(handoff.inputRef, "inputRef");
  if (handoff.authorizationRef !== parent.authorizationRef) {
    fail("handoff_scope", "handoff authorization must be the parent's verbatim reference, not a rewrite");
  }
  const parentPerms = new Set(parent.constraints.permissions);
  for (const p of handoff.constraints.permissions) {
    if (!parentPerms.has(p)) fail("handoff_widening", `permission "${p}" widens parent authorization`);
  }
  if (handoff.constraints.budgetCapCents > parent.constraints.budgetCapCents) {
    fail("handoff_widening", "budget cap widens parent authorization");
  }
  const flags = ["outboundAllowed", "deploymentAllowed", "liveTradingAllowed", "paidInferenceAllowed"] as const;
  for (const f of flags) {
    if (handoff.constraints[f] && !parent.constraints[f]) {
      fail("handoff_widening", `${f} widens parent authorization`);
    }
  }
  for (const e of parent.evidenceRequired) {
    if (!handoff.evidenceRequired.includes(e)) fail("handoff_scope", `handoff drops required evidence "${e}"`);
  }
  for (const s of parent.stopConditions) {
    if (!handoff.stopConditions.includes(s)) fail("handoff_scope", `handoff drops stop condition "${s}"`);
  }
  return { ok: true };
}

export interface SentinelGateInput {
  killSwitchEngaged: boolean;
  budgetCapCents: number;
  spentCents: number;
  /** null = consent unknown -> fail closed. */
  consentGranted: boolean | null;
  /** null = license unknown -> fail closed. */
  licenseCleared: boolean | null;
  outboundRequested: boolean;
  outboundEnabled: boolean;
}

export interface SentinelVerdict {
  allowed: boolean;
  reasons: string[];
}

/** Deterministic SENTINEL gate: fail-closed on every unknown. AI never overrides. */
export function sentinelGate(input: SentinelGateInput): SentinelVerdict {
  const reasons: string[] = [];
  if (input.killSwitchEngaged) reasons.push("kill switch engaged");
  if (input.spentCents > input.budgetCapCents) reasons.push("budget cap exceeded");
  if (input.budgetCapCents < 0 || input.spentCents < 0) reasons.push("invalid budget figures");
  if (input.consentGranted !== true) reasons.push("consent not granted (fail-closed)");
  if (input.licenseCleared !== true) reasons.push("license not cleared (fail-closed)");
  if (input.outboundRequested && !input.outboundEnabled) reasons.push("outbound disabled by default");
  return { allowed: reasons.length === 0, reasons };
}

/* ------------------------------------------------------------------ */
/* 3. Shared scoped memory contract                                    */
/* ------------------------------------------------------------------ */

export type MemoryKind = "episodic" | "semantic" | "procedural";

export interface ScopedMemoryRecord {
  id: string;
  workspaceId: string;
  kind: MemoryKind;
  key: string;
  content: string;
  provenance: string;
  evidenceRef: string;
  version: number;
  supersedesId?: string;
  supersededById?: string;
  forgotten: boolean;
  seq: number;
  createdAt: string;
}

export interface MemoryStore {
  put(record: ScopedMemoryRecord): void;
  get(id: string): ScopedMemoryRecord | undefined;
  all(): ScopedMemoryRecord[];
}

/** Sandbox in-memory store behind the interface (DB adapter = later layer). */
export class InMemoryMemoryStore implements MemoryStore {
  private readonly records = new Map<string, ScopedMemoryRecord>();
  public put(record: ScopedMemoryRecord): void { this.records.set(record.id, structuredClone(record)); }
  public get(id: string): ScopedMemoryRecord | undefined {
    const r = this.records.get(id);
    return r ? structuredClone(r) : undefined;
  }
  public all(): ScopedMemoryRecord[] { return [...this.records.values()].map((r) => structuredClone(r)); }
}

export class ScopedMemory {
  private seq = 0;
  private readonly cursors = new Map<string, number>();
  public constructor(private readonly store: MemoryStore = new InMemoryMemoryStore()) {}

  public write(input: {
    workspaceId: string; kind: MemoryKind; key: string; content: string;
    provenance: string; evidenceRef: string; now?: Date;
  }): ScopedMemoryRecord {
    nonEmpty(input.workspaceId, "workspaceId");
    nonEmpty(input.key, "key");
    nonEmpty(input.provenance, "provenance");
    nonEmpty(input.evidenceRef, "evidenceRef (last-writer-with-evidence)");
    const current = this.current(input.workspaceId, input.kind, input.key);
    const record: ScopedMemoryRecord = {
      id: randomUUID(), workspaceId: input.workspaceId, kind: input.kind,
      key: input.key, content: sanitizeMemoryContent(nonEmpty(input.content, "content")),
      provenance: input.provenance, evidenceRef: input.evidenceRef,
      version: (current?.version ?? 0) + 1,
      ...(current ? { supersedesId: current.id } : {}),
      forgotten: false, seq: ++this.seq, createdAt: iso(input.now),
    };
    if (current) this.store.put({ ...current, supersededById: record.id });
    this.store.put(record);
    return structuredClone(record);
  }

  private current(workspaceId: string, kind: MemoryKind, key: string): ScopedMemoryRecord | undefined {
    return this.store.all()
      .filter((r) => r.workspaceId === workspaceId && r.kind === kind && r.key === key && !r.supersededById && !r.forgotten)
      .sort((a, b) => b.seq - a.seq)[0];
  }

  /** Cross-scope reads are rejected, never silently empty. */
  public read(workspaceId: string, kind: MemoryKind, key: string): ScopedMemoryRecord | undefined {
    const found = this.store.all().some((r) => r.kind === kind && r.key === key && r.workspaceId !== workspaceId && !r.forgotten);
    const mine = this.current(workspaceId, kind, key);
    if (!mine && found) fail("scope_isolation", `memory ${kind}/${key} exists outside workspace scope; cross-scope read rejected`);
    return mine;
  }

  public history(workspaceId: string, kind: MemoryKind, key: string): ScopedMemoryRecord[] {
    return this.store.all()
      .filter((r) => r.workspaceId === workspaceId && r.kind === kind && r.key === key)
      .sort((a, b) => a.seq - b.seq);
  }

  /** Per-device sync cursor: returns records after cursor, advances cursor. */
  public sync(deviceId: string, workspaceId: string): { records: ScopedMemoryRecord[]; cursor: number } {
    nonEmpty(deviceId, "deviceId");
    const cursorKey = `${deviceId}:${workspaceId}`;
    const cursor = this.cursors.get(cursorKey) ?? 0;
    const records = this.store.all()
      .filter((r) => r.workspaceId === workspaceId && r.seq > cursor && !r.forgotten)
      .sort((a, b) => a.seq - b.seq);
    const next = records.length ? records[records.length - 1]!.seq : cursor;
    this.cursors.set(cursorKey, next);
    return { records, cursor: next };
  }

  public forget(workspaceId: string, kind: MemoryKind, key: string): number {
    let n = 0;
    for (const r of this.store.all()) {
      if (r.workspaceId === workspaceId && r.kind === kind && r.key === key && !r.forgotten) {
        this.store.put({ ...r, forgotten: true, content: "" });
        n += 1;
      }
    }
    return n;
  }

  public exportWorkspace(workspaceId: string): ScopedMemoryRecord[] {
    return this.store.all()
      .filter((r) => r.workspaceId === workspaceId && !r.forgotten)
      .sort((a, b) => a.seq - b.seq);
  }
}

/* ------------------------------------------------------------------ */
/* 4. OmniRoute free-first scorecards                                  */
/* ------------------------------------------------------------------ */

export interface RouteOutcome {
  routeId: string;
  modelId: string;
  taskClass: string;
  success: boolean;
  latencyMs: number;
  /** null = unknown price. Unknown is never 0 and blocks paid routing. */
  costCents: number | null;
  at: string;
}

export interface RouteScorecard {
  routeId: string;
  modelId: string;
  taskClass: string;
  attempts: number;
  successes: number;
  successRate: number;
  avgLatencyMs: number;
  totalCostCents: number | null;
  demoted: boolean;
  demotionReason?: string;
}

export class RouteScorecards {
  private readonly outcomes: RouteOutcome[] = [];
  public constructor(private readonly demoteBelowRate = 0.5, private readonly demoteMinAttempts = 4) {}

  public record(outcome: Omit<RouteOutcome, "at"> & { now?: Date }): RouteScorecard {
    nonEmpty(outcome.routeId, "routeId");
    nonEmpty(outcome.modelId, "modelId");
    if (outcome.latencyMs < 0) fail("validation", "latencyMs must be >= 0");
    if (outcome.costCents !== null && outcome.costCents < 0) fail("validation", "costCents must be >= 0 or null (unknown)");
    this.outcomes.push({ ...outcome, at: iso(outcome.now) });
    return this.scorecard(outcome.routeId, outcome.taskClass);
  }

  public scorecard(routeId: string, taskClass: string): RouteScorecard {
    const rows = this.outcomes.filter((o) => o.routeId === routeId && o.taskClass === taskClass);
    const attempts = rows.length;
    const successes = rows.filter((r) => r.success).length;
    const rate = attempts ? successes / attempts : 0;
    const demoted = attempts >= this.demoteMinAttempts && rate < this.demoteBelowRate;
    return {
      routeId, modelId: rows[rows.length - 1]?.modelId ?? "", taskClass,
      attempts, successes, successRate: rate,
      avgLatencyMs: attempts ? rows.reduce((s, r) => s + r.latencyMs, 0) / attempts : 0,
      totalCostCents: rows.some((r) => r.costCents === null)
        ? null
        : rows.reduce((s, r) => s + (r.costCents ?? 0), 0),
      demoted,
      ...(demoted ? { demotionReason: `success rate ${rate.toFixed(2)} < ${this.demoteBelowRate} over ${attempts} attempts` } : {}),
    };
  }

  /**
   * Decide whether a route may serve a task. Fail-closed:
   * unknown price blocks; paid needs an owner approval record; demoted
   * free routes are skipped; Qwen4 must be the exact registered model id.
   */
  public authorizeRoute(input: {
    routeId: string; taskClass: string; modelId: string;
    costCents: number | null; ownerApprovalRef?: string; claimsQwen4?: boolean;
  }): { allowed: boolean; reasons: string[] } {
    const reasons: string[] = [];
    if (input.claimsQwen4 && input.modelId !== QWEN4_MODEL_ID) {
      reasons.push(`Qwen4 substitute rejected: "${input.modelId}" is not exact ${QWEN4_MODEL_ID}`);
    }
    if (input.costCents === null) reasons.push("unknown price is not 0: route blocked until price verified");
    if (input.costCents !== null && input.costCents > 0 && !input.ownerApprovalRef?.trim()) {
      reasons.push("paid route requires an owner approval record");
    }
    const card = this.scorecard(input.routeId, input.taskClass);
    if (card.demoted) reasons.push(`route demoted: ${card.demotionReason ?? "failing"}`);
    return { allowed: reasons.length === 0, reasons };
  }
}

/* ------------------------------------------------------------------ */
/* 5. Background mission + voice notification outbox                   */
/* ------------------------------------------------------------------ */

export type OutboxState = "queued" | "dead_letter" | "digested";
export interface FabricOutboxItem {
  id: string;
  idempotencyKey: string;
  kind: "mission" | "voice";
  payloadRef: string;
  attempts: number;
  maxAttempts: number;
  state: OutboxState;
  createdAt: string;
}

export class FabricOutbox {
  private readonly items = new Map<string, FabricOutboxItem>();
  private readonly byKey = new Map<string, string>();
  /** Outbound off by default; this outbox never sends. */
  public readonly outboundEnabled = false;

  public enqueue(input: { idempotencyKey: string; kind: "mission" | "voice"; payloadRef: string; maxAttempts?: number; now?: Date }): { item: FabricOutboxItem; deduplicated: boolean } {
    nonEmpty(input.idempotencyKey, "idempotencyKey");
    nonEmpty(input.payloadRef, "payloadRef");
    const existingId = this.byKey.get(input.idempotencyKey);
    if (existingId) return { item: structuredClone(this.items.get(existingId)!), deduplicated: true };
    const maxAttempts = input.maxAttempts ?? 3;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
      fail("validation", "maxAttempts must be an integer 1..10 (retry budget)");
    }
    const item: FabricOutboxItem = {
      id: randomUUID(), idempotencyKey: input.idempotencyKey, kind: input.kind,
      payloadRef: input.payloadRef, attempts: 0, maxAttempts,
      state: "queued", createdAt: iso(input.now),
    };
    this.items.set(item.id, item);
    this.byKey.set(item.idempotencyKey, item.id);
    return { item: structuredClone(item), deduplicated: false };
  }

  /** Record a failed delivery attempt; exhausts into dead-letter, never loops. */
  public recordFailure(id: string): FabricOutboxItem {
    const item = this.items.get(id);
    if (!item) fail("not_found", `outbox item ${id} not found`);
    if (item!.state !== "queued") fail("conflict", `outbox item is ${item!.state}`);
    item!.attempts += 1;
    if (item!.attempts >= item!.maxAttempts) item!.state = "dead_letter";
    return structuredClone(item!);
  }

  /** Owner digest: dead-letter + queued summary. Marks digested, sends nothing. */
  public ownerDigest(): { queued: number; deadLetter: FabricOutboxItem[]; outboundEnabled: false } {
    const deadLetter = [...this.items.values()].filter((i) => i.state === "dead_letter");
    const queued = [...this.items.values()].filter((i) => i.state === "queued").length;
    for (const i of deadLetter) i.state = "digested";
    return { queued, deadLetter: deadLetter.map((i) => structuredClone(i)), outboundEnabled: false };
  }
}

export interface VoiceNotificationInput {
  eventId: string;
  decisionWorthy: boolean;
  consentGranted: boolean | null;
  /** Local hour 0-23 at the owner device. */
  localHour: number;
  quietHours: { start: number; end: number };
}

export class VoiceNotificationPolicy {
  private readonly spoken = new Set<string>();
  public evaluate(input: VoiceNotificationInput): { speak: boolean; queued: boolean; reasons: string[] } {
    const reasons: string[] = [];
    if (input.consentGranted !== true) reasons.push("voice consent not granted (fail-closed)");
    if (!input.decisionWorthy) reasons.push("not decision-worthy; digest only");
    if (this.spoken.has(input.eventId)) reasons.push("duplicate event (dedup)");
    const { start, end } = input.quietHours;
    const inQuiet = start <= end
      ? input.localHour >= start && input.localHour < end
      : input.localHour >= start || input.localHour < end;
    if (inQuiet) reasons.push("quiet hours");
    const speak = reasons.length === 0;
    if (speak) this.spoken.add(input.eventId);
    // Outbound off by default: even speakable items are queued, never sent here.
    return { speak, queued: true, reasons };
  }
}

/* ------------------------------------------------------------------ */
/* 6. Software-engineer sandbox profile + deployment pipeline          */
/* ------------------------------------------------------------------ */

export const SANDBOX_ALLOWLISTED_COMMANDS = [
  "npm run build", "npm run typecheck", "npm test", "npm run lint:guards",
  "npm run render:validate", "npm run integrity:audit", "git diff", "git status",
] as const;

export interface SandboxProfile {
  networkEgress: false;
  secretsAccess: false;
  cpuCapSeconds: number;
  wallClockCapSeconds: number;
  memoryCapMb: number;
  allowedCommands: readonly string[];
  outcome: "draft_pr_only";
}

export function validateSandboxProfile(p: SandboxProfile): { ok: true } {
  if (p.networkEgress !== false) fail("sandbox_profile", "network egress must be off");
  if (p.secretsAccess !== false) fail("sandbox_profile", "secrets access must be off");
  if (p.outcome !== "draft_pr_only") fail("sandbox_profile", "outcome must be draft_pr_only (no auto-merge/deploy)");
  if (!(p.cpuCapSeconds > 0 && p.cpuCapSeconds <= 3600)) fail("sandbox_profile", "cpuCapSeconds out of bounds");
  if (!(p.wallClockCapSeconds > 0 && p.wallClockCapSeconds <= 7200)) fail("sandbox_profile", "wallClockCapSeconds out of bounds");
  if (!(p.memoryCapMb > 0 && p.memoryCapMb <= 8192)) fail("sandbox_profile", "memoryCapMb out of bounds");
  for (const cmd of p.allowedCommands) {
    if (!(SANDBOX_ALLOWLISTED_COMMANDS as readonly string[]).includes(cmd)) {
      fail("sandbox_profile", `command not allowlisted: ${cmd}`);
    }
  }
  return { ok: true };
}

export const GATE_SUITE_CHECKLIST = [
  "render:validate", "lint:guards", "integrity:audit", "build",
  "typecheck", "vitest_full_counts", "secret_scan_diff",
] as const;

export interface EngineerTaskPlan {
  taskId: string;
  intent: string;
  steps: readonly string[];
  leaseTargets: readonly string[];
  gateChecklist: readonly string[];
  profile: SandboxProfile;
  contentHash: string;
}

/** Intake -> plan. Execution itself stays in the isolated runner (#43 line). */
export function planEngineerTask(input: {
  taskId: string; intent: string; leaseTargets: readonly string[]; profile: SandboxProfile;
}): EngineerTaskPlan {
  nonEmpty(input.taskId, "taskId");
  nonEmpty(input.intent, "intent");
  if (input.leaseTargets.length === 0) fail("validation", "leaseTargets required for isolated lease");
  validateSandboxProfile(input.profile);
  const steps = [
    "intake", "plan", "acquire_isolated_lease", "patch_proposal",
    "gate_suite", "draft_pr_only",
  ] as const;
  return {
    taskId: input.taskId, intent: input.intent, steps,
    leaseTargets: [...input.leaseTargets],
    gateChecklist: [...GATE_SUITE_CHECKLIST], profile: input.profile,
    contentHash: hash(JSON.stringify({ ...input, steps })),
  };
}

export type DeployStage =
  | "validate" | "migrate_dry_run" | "smoke" | "slo_gate"
  | "promoted_staging" | "rolled_back" | "failed";

const DEPLOY_ORDER: readonly DeployStage[] = ["validate", "migrate_dry_run", "smoke", "slo_gate"];

export class StagingDeployPipeline {
  private stage: DeployStage = "validate";
  private readonly history: { stage: DeployStage; ok: boolean; at: string }[] = [];
  public constructor(
    public readonly candidateRef: string,
    public readonly lastKnownGoodRef: string,
    public readonly environment: "sandbox" | "staging" | "production",
    productionAuthorizationRef?: string,
  ) {
    nonEmpty(candidateRef, "candidateRef");
    nonEmpty(lastKnownGoodRef, "lastKnownGoodRef");
    if (environment === "production" && !productionAuthorizationRef?.trim()) {
      fail("blocked_owner_gate", "production deploy requires a separate explicit authorization record");
    }
  }

  public get currentStage(): DeployStage { return this.stage; }
  public get log(): readonly { stage: DeployStage; ok: boolean; at: string }[] { return [...this.history]; }

  /** Advance one gate. Any failure auto-rolls-back to last known-good. */
  public advance(stage: DeployStage, ok: boolean, now = new Date()): DeployStage {
    if (this.stage === "promoted_staging" || this.stage === "rolled_back" || this.stage === "failed") {
      fail("conflict", `pipeline already terminal: ${this.stage}`);
    }
    if (stage !== this.stage) fail("conflict", `expected stage ${this.stage}, got ${stage} (no skipping gates)`);
    this.history.push({ stage, ok, at: iso(now) });
    if (!ok) {
      this.stage = "rolled_back";
      return this.stage;
    }
    const idx = DEPLOY_ORDER.indexOf(stage);
    this.stage = idx === DEPLOY_ORDER.length - 1 ? "promoted_staging" : DEPLOY_ORDER[idx + 1]!;
    return this.stage;
  }
}

/* ------------------------------------------------------------------ */
/* 7. PR janitor, provider verification matrix, Samsung acceptance     */
/* ------------------------------------------------------------------ */

export interface PrMetadata {
  number: number;
  title: string;
  baseRef: string;
  headSha: string;
  changedFiles: readonly string[];
  updatedAt: string;
  supersededBy?: number;
}

export interface PrJanitorFinding {
  number: number;
  kind: "semantic_overlap" | "stale_base" | "superseded" | "conflict_risk";
  detail: string;
  /** Janitor only reports; closing/merging is an owner decision. */
  action: "report_for_owner_decision";
}

export function prJanitorReport(
  prs: readonly PrMetadata[],
  mainHeadSha: string,
  now = new Date(),
  staleAfterDays = 14,
): PrJanitorFinding[] {
  const findings: PrJanitorFinding[] = [];
  for (const pr of prs) {
    if (pr.supersededBy !== undefined) {
      findings.push({ number: pr.number, kind: "superseded", detail: `superseded by #${pr.supersededBy}; close nothing without owner word`, action: "report_for_owner_decision" });
    }
    const ageDays = (now.getTime() - new Date(pr.updatedAt).getTime()) / 86_400_000;
    if (ageDays > staleAfterDays) {
      findings.push({ number: pr.number, kind: "stale_base", detail: `not updated in ${Math.floor(ageDays)}d; propose rebase onto ${mainHeadSha.slice(0, 7)} + re-verify`, action: "report_for_owner_decision" });
    }
    for (const other of prs) {
      if (other.number <= pr.number) continue;
      const overlap = pr.changedFiles.filter((f) => other.changedFiles.includes(f));
      if (overlap.length) {
        findings.push({ number: pr.number, kind: "semantic_overlap", detail: `shares ${overlap.length} file(s) with #${other.number}: ${overlap.slice(0, 3).join(", ")}`, action: "report_for_owner_decision" });
        findings.push({ number: other.number, kind: "conflict_risk", detail: `merge-train collision risk with #${pr.number} on ${overlap.slice(0, 3).join(", ")}`, action: "report_for_owner_decision" });
      }
    }
  }
  return findings;
}

export const PROVIDERS = [
  "contabo", "supabase_staging", "render", "ghl", "stripe_test",
  "aca", "dataforseo", "gsc",
] as const;
export type ProviderName = (typeof PROVIDERS)[number];
export type ProviderState = "unverified" | "blocked_owner" | "verified_signed_roundtrip";

export class ProviderVerificationMatrix {
  private readonly states = new Map<ProviderName, { state: ProviderState; evidenceRef?: string }>(
    PROVIDERS.map((p) => [p, { state: "unverified" as ProviderState }]),
  );

  public markBlockedOwner(provider: ProviderName, gate: string): void {
    nonEmpty(gate, "gate");
    this.states.set(provider, { state: "blocked_owner", evidenceRef: gate });
  }

  /** Flips to verified ONLY on a signed roundtrip evidence record. */
  public recordRoundtrip(provider: ProviderName, evidence: { signed: boolean; evidenceRef: string }): ProviderState {
    if (!evidence.signed || !evidence.evidenceRef?.trim()) {
      fail("evidence_required", `${provider} stays unverified: signed roundtrip evidence required`);
    }
    this.states.set(provider, { state: "verified_signed_roundtrip", evidenceRef: evidence.evidenceRef });
    return "verified_signed_roundtrip";
  }

  public snapshot(): Record<ProviderName, ProviderState> {
    return Object.fromEntries(PROVIDERS.map((p) => [p, this.states.get(p)!.state])) as Record<ProviderName, ProviderState>;
  }

  public liveVerifiedPercent(): number {
    const verified = PROVIDERS.filter((p) => this.states.get(p)!.state === "verified_signed_roundtrip").length;
    return (verified / PROVIDERS.length) * 100;
  }
}

export const SAMSUNG_ACCEPTANCE_CHECKLIST = [
  "signed_apk_install", "login", "voice_roundtrip", "offline_sync",
  "push_notification", "memory_sync_same_store",
] as const;

export interface SamsungEvidenceBundle {
  deviceModel: string;
  physicalDevice: boolean;
  checklist: Record<string, boolean>;
  evidenceRef: string;
}

/** Emulator results are never acceptance; physical run is an owner gate. */
export function validateSamsungEvidence(bundle: SamsungEvidenceBundle): { accepted: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!bundle.physicalDevice) reasons.push("emulator != acceptance: physical Samsung run is an owner gate");
  if (!bundle.deviceModel?.trim()) reasons.push("device model required");
  if (!bundle.evidenceRef?.trim()) reasons.push("evidence bundle reference required");
  for (const item of SAMSUNG_ACCEPTANCE_CHECKLIST) {
    if (bundle.checklist[item] !== true) reasons.push(`checklist incomplete: ${item}`);
  }
  return { accepted: reasons.length === 0, reasons };
}
