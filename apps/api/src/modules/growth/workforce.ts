/**
 * GROWTH G2 (§§6-8,10-11): APEX executive orchestration workforce policy,
 * OmniRoute tiering policy, and controlled learning gates.
 *
 * This is a POLICY layer, not a competing commander or gateway:
 *  - APEX (apex/apex-executive-engine.ts) remains the executive authority;
 *  - NEXUS remains durable orchestration/leases/recovery;
 *  - HERMES remains governed specialist execution;
 *  - SENTINEL remains independent verification;
 *  - providers/model-routing.ts (OmniRoute free-first) remains the routing
 *    authority — the tier policy here only classifies a task into a tier and
 *    checks authorization/budget before any route is requested.
 * Roles reuse agents/agent-registry.ts manifests and agents/team-delegation.ts
 * specialist teams. Pure and deterministic: clock and ids are injected, no
 * network, no secrets, no spend. In-memory records only (persistence wiring
 * is a later integration step, not claimed here).
 */
import {
  AuthorizationError,
  BudgetPolicyError,
  ConflictError,
  NotFoundError,
  PolicyBlockedError,
  ValidationError,
} from "../../errors/app-error.js";
import { SPECIALIST_TEAMS, type SpecialistTeamId } from "../agents/team-delegation.js";
import { DEFAULT_ROUTING_POLICY, type TaskComplexity } from "../providers/model-routing.js";
import { QWEN4_MODEL_ID } from "../providers/qwen4.js";

/** USD 5/day prepaid-only ceiling (FINANCE governor policy), in cents. */
export const DAILY_SPEND_CAP_CENTS = 500;
/** Default authorized budget is zero: nothing paid runs by default. */
export const DEFAULT_BUDGET_CENTS = 0;
export const MAX_DELEGATION_DEPTH = 2;
export const MAX_WORKER_TTL_MS = 4 * 60 * 60 * 1000;

export type RoleFamily = "executive" | "research" | "production" | "commercial" | "verification";
export type CanonicalOwner =
  | "APEX" | "HERMES" | "NEXUS" | "SENTINEL" | "Creative Studio" | "Social Planner";

export interface WorkforceRole {
  roleId: string;
  family: RoleFamily;
  /** Canonical system that owns/supervises this role; never a new commander. */
  owner: CanonicalOwner;
  /** Existing agent-registry manifest this role is scoped by, when one exists. */
  manifestAgentId: string | null;
  specialistTeam: SpecialistTeamId | null;
  /** Scoped capabilities. Anything not listed is denied. */
  capabilities: readonly string[];
  /** Subset of capabilities that are consequential (need plan + authorization). */
  consequentialCapabilities: readonly string[];
  maxAutonomyLevel: number;
}

function role(r: WorkforceRole): WorkforceRole {
  for (const c of r.consequentialCapabilities) {
    if (!r.capabilities.includes(c)) throw new Error(`role ${r.roleId}: consequential ${c} not in capabilities`);
  }
  if (r.specialistTeam !== null && !SPECIALIST_TEAMS[r.specialistTeam]) {
    throw new Error(`role ${r.roleId}: unknown specialist team`);
  }
  return Object.freeze(r);
}

export const WORKFORCE_ROLES: readonly WorkforceRole[] = [
  role({ roleId: "growth-executive-planner", family: "executive", owner: "APEX",
    manifestAgentId: "agent-apex-omni", specialistTeam: null,
    capabilities: ["mission.propose", "project.plan", "workforce.plan", "memory.query"],
    consequentialCapabilities: [], maxAutonomyLevel: 3 }),
  role({ roleId: "growth-orchestration-coordinator", family: "executive", owner: "NEXUS",
    manifestAgentId: "agent-nexus-orchestrator", specialistTeam: null,
    capabilities: ["nexus.job.submit", "nexus.job.lease", "nexus.heartbeat.record", "workforce.supervise"],
    consequentialCapabilities: ["nexus.job.submit"], maxAutonomyLevel: 3 }),
  role({ roleId: "growth-market-researcher", family: "research", owner: "HERMES",
    manifestAgentId: "agent-market-research", specialistTeam: "research",
    capabilities: ["acquisition.markets", "memory.query", "knowledge.read", "knowledge.propose"],
    consequentialCapabilities: [], maxAutonomyLevel: 2 }),
  role({ roleId: "growth-competitor-analyst", family: "research", owner: "HERMES",
    manifestAgentId: "agent-brand-analyst", specialistTeam: "research",
    capabilities: ["acquisition.brand-pack", "knowledge.read", "knowledge.propose"],
    consequentialCapabilities: [], maxAutonomyLevel: 2 }),
  role({ roleId: "growth-creative-producer", family: "production", owner: "Creative Studio",
    manifestAgentId: "agent-creative-preview", specialistTeam: "creative",
    capabilities: ["cinema.campaign.plan", "acquisition.preview.create", "cinema.image.generate"],
    consequentialCapabilities: ["cinema.image.generate"], maxAutonomyLevel: 1 }),
  role({ roleId: "growth-content-producer", family: "production", owner: "Creative Studio",
    manifestAgentId: "agent-creative-strategist", specialistTeam: "creative",
    capabilities: ["cinema.campaign.plan", "acquisition.brand-pack", "content.draft"],
    consequentialCapabilities: [], maxAutonomyLevel: 2 }),
  role({ roleId: "growth-social-planner", family: "commercial", owner: "Social Planner",
    manifestAgentId: "agent-sales-copywriter", specialistTeam: "creative",
    capabilities: ["content.draft", "social.plan", "memory.query", "social.publish"],
    consequentialCapabilities: ["social.publish"], maxAutonomyLevel: 1 }),
  role({ roleId: "growth-commercial-strategist", family: "commercial", owner: "APEX",
    manifestAgentId: "agent-commercial-director", specialistTeam: "commercial",
    capabilities: ["acquisition.markets", "acquisition.pilot", "mission.propose", "knowledge.read", "memory.query"],
    consequentialCapabilities: ["acquisition.pilot"], maxAutonomyLevel: 2 }),
  role({ roleId: "growth-sales-specialist", family: "commercial", owner: "HERMES",
    manifestAgentId: "agent-sales-conversion", specialistTeam: "commercial",
    capabilities: ["acquisition.discovery.briefing", "acquisition.response.classify", "outreach.draft", "outreach.send"],
    consequentialCapabilities: ["outreach.send"], maxAutonomyLevel: 1 }),
  role({ roleId: "growth-crm-operator", family: "commercial", owner: "HERMES",
    manifestAgentId: "agent-crm-ghl", specialistTeam: "commercial",
    capabilities: ["ghl.sync.register", "acquisition.stage.transition"],
    consequentialCapabilities: ["acquisition.stage.transition"], maxAutonomyLevel: 2 }),
  role({ roleId: "growth-verifier", family: "verification", owner: "SENTINEL",
    manifestAgentId: "agent-sentinel-verifier", specialistTeam: null,
    capabilities: ["sentinel.inspect", "audit.read", "asset.verify", "learning.gate"],
    consequentialCapabilities: [], maxAutonomyLevel: 2 }),
  role({ roleId: "growth-quality-inspector", family: "verification", owner: "SENTINEL",
    manifestAgentId: "agent-quality-inspector", specialistTeam: null,
    capabilities: ["sentinel.inspect", "asset.verify"],
    consequentialCapabilities: [], maxAutonomyLevel: 2 }),
];
// social.publish / outreach.send are consequential capabilities: drafting is
// free within scope, but publishing/sending always needs plan + authorization.

export function getWorkforceRole(roleId: string): WorkforceRole {
  const found = WORKFORCE_ROLES.find((r) => r.roleId === roleId);
  if (!found) throw new NotFoundError(`Workforce role not found: ${roleId}`);
  return found;
}

/* ------------------------------------------------------------------ */
/* Structured plans + authorization records                            */
/* ------------------------------------------------------------------ */

export interface StructuredPlan {
  planId: string;
  businessId: string;
  objective: string;
  steps: readonly string[];
  acceptanceCriteria: readonly string[];
  /** Hard budget for the plan; 0 = free/deterministic only. */
  budgetCents: number;
  createdBy: string;
  createdAtMs: number;
}

export type AuthorizerKind = "human_owner" | "apex_executive";

export interface AuthorizationRecord {
  authorizationId: string;
  planId: string;
  businessId: string;
  /** Worker (or role) the authorization is scoped to. */
  subjectId: string;
  /** Exact consequential capabilities authorized; no wildcards. */
  capabilities: readonly string[];
  authorizedBy: string;
  authorizerKind: AuthorizerKind;
  maxCostCents: number;
  issuedAtMs: number;
  expiresAtMs: number;
  revoked: boolean;
}

function requireNonEmpty(value: string, field: string): void {
  if (!value.trim()) throw new ValidationError(`${field} is required`);
}
function requireBudgetWithinCap(cents: number, field: string): void {
  if (!Number.isInteger(cents) || cents < 0) throw new ValidationError(`${field} must be a non-negative integer (cents)`);
  if (cents > DAILY_SPEND_CAP_CENTS) {
    throw new BudgetPolicyError(`${field} ${cents}c exceeds USD 5/day prepaid-only ceiling`, "BUDGET_EXCEEDED");
  }
}

/* ------------------------------------------------------------------ */
/* Temporary workers                                                   */
/* ------------------------------------------------------------------ */

export type WorkerStatus = "active" | "degraded" | "failed" | "expired" | "completed" | "revoked";

export interface TemporaryWorker {
  workerId: string;
  roleId: string;
  businessId: string;
  parentWorkerId: string | null;
  delegationDepth: number;
  /** Granted subset of the role's capabilities; never self-granted. */
  grantedCapabilities: readonly string[];
  maxConcurrentTasks: number;
  activeTasks: number;
  maxTurns: number;
  turnsUsed: number;
  budgetCents: number;
  spentCents: number;
  spawnedAtMs: number;
  expiresAtMs: number;
  lastHeartbeatMs: number;
  status: WorkerStatus;
}

export interface SpawnWorkerInput {
  workerId: string;
  roleId: string;
  businessId: string;
  /** Who spawns: human owner or APEX executive. Workers spawn only via delegate(). */
  spawnedBy: string;
  spawnerKind: AuthorizerKind;
  grantedCapabilities?: readonly string[];
  maxConcurrentTasks?: number;
  maxTurns?: number;
  budgetCents?: number;
  ttlMs: number;
  nowMs: number;
}

export interface CheckpointRecord {
  checkpointId: string;
  workerId: string;
  stepRef: string;
  stateSummary: string;
  recordedAtMs: number;
}

export interface SupervisionReport {
  nowMs: number;
  active: string[];
  expired: string[];
  stalled: string[];
  overBudget: string[];
  failed: string[];
  /** Recovery/escalation actions for NEXUS/SENTINEL; this layer executes none. */
  recommendedActions: Array<{ workerId: string; action: "expire" | "recover_from_checkpoint" | "escalate_sentinel" | "halt_budget"; reason: string }>;
}

export class WorkforceRegistry {
  private readonly workers = new Map<string, TemporaryWorker>();
  private readonly plans = new Map<string, StructuredPlan>();
  private readonly authorizations = new Map<string, AuthorizationRecord>();
  private readonly checkpoints: CheckpointRecord[] = [];
  private readonly maxActiveWorkers: number;
  private readonly stallThresholdMs: number;

  public constructor(opts: { maxActiveWorkers?: number; stallThresholdMs?: number } = {}) {
    this.maxActiveWorkers = opts.maxActiveWorkers ?? 16;
    this.stallThresholdMs = opts.stallThresholdMs ?? 5 * 60 * 1000;
    if (this.maxActiveWorkers < 1) throw new ValidationError("maxActiveWorkers must be >= 1");
  }

  /* Plans & authorizations ------------------------------------------ */

  public registerPlan(plan: StructuredPlan): StructuredPlan {
    requireNonEmpty(plan.planId, "planId"); requireNonEmpty(plan.businessId, "businessId");
    requireNonEmpty(plan.objective, "objective");
    if (plan.steps.length === 0) throw new ValidationError("structured plan requires at least one step");
    if (plan.acceptanceCriteria.length === 0) throw new ValidationError("structured plan requires acceptanceCriteria");
    requireBudgetWithinCap(plan.budgetCents, "plan.budgetCents");
    if (this.plans.has(plan.planId)) throw new ConflictError(`Duplicate plan: ${plan.planId}`);
    this.plans.set(plan.planId, Object.freeze({ ...plan }));
    return plan;
  }

  public issueAuthorization(auth: AuthorizationRecord): AuthorizationRecord {
    requireNonEmpty(auth.authorizationId, "authorizationId");
    const plan = this.plans.get(auth.planId);
    if (!plan) throw new NotFoundError(`Authorization references unknown plan: ${auth.planId}`);
    if (plan.businessId !== auth.businessId) throw new AuthorizationError("authorization business does not match plan business");
    if (auth.authorizedBy === auth.subjectId) {
      throw new AuthorizationError("self-authorization is forbidden: authorizer cannot be the subject");
    }
    if (this.workers.has(auth.authorizedBy)) {
      throw new AuthorizationError("temporary workers cannot issue authorizations (no self/peer permission granting)");
    }
    if (auth.capabilities.length === 0 || auth.capabilities.includes("*")) {
      throw new ValidationError("authorization capabilities must be an explicit non-empty list (no wildcards)");
    }
    requireBudgetWithinCap(auth.maxCostCents, "authorization.maxCostCents");
    if (auth.maxCostCents > plan.budgetCents) throw new BudgetPolicyError("authorization exceeds plan budget", "BUDGET_EXCEEDED");
    if (auth.expiresAtMs <= auth.issuedAtMs) throw new ValidationError("authorization expiry must be after issuance");
    if (this.authorizations.has(auth.authorizationId)) throw new ConflictError(`Duplicate authorization: ${auth.authorizationId}`);
    this.authorizations.set(auth.authorizationId, Object.freeze({ ...auth }));
    return auth;
  }

  public revokeAuthorization(authorizationId: string, revokedBy: string): void {
    const auth = this.authorizations.get(authorizationId);
    if (!auth) throw new NotFoundError(`Authorization not found: ${authorizationId}`);
    if (this.workers.has(revokedBy)) throw new AuthorizationError("temporary workers cannot revoke authorizations");
    this.authorizations.set(authorizationId, Object.freeze({ ...auth, revoked: true }));
  }

  /* Workers ---------------------------------------------------------- */

  private activeCount(nowMs: number): number {
    let n = 0;
    for (const w of this.workers.values()) if (w.status === "active" && w.expiresAtMs > nowMs) n += 1;
    return n;
  }

  public spawnWorker(input: SpawnWorkerInput): TemporaryWorker {
    requireNonEmpty(input.workerId, "workerId"); requireNonEmpty(input.businessId, "businessId");
    if (this.workers.has(input.workerId)) throw new ConflictError(`Duplicate worker: ${input.workerId}`);
    if (this.workers.has(input.spawnedBy)) {
      throw new AuthorizationError("temporary workers cannot spawn peers directly; use bounded delegation");
    }
    const role = getWorkforceRole(input.roleId);
    const granted = input.grantedCapabilities ?? role.capabilities;
    for (const cap of granted) {
      if (!role.capabilities.includes(cap)) {
        throw new AuthorizationError(`capability ${cap} is outside role ${role.roleId} scope`);
      }
    }
    const budgetCents = input.budgetCents ?? DEFAULT_BUDGET_CENTS;
    requireBudgetWithinCap(budgetCents, "worker.budgetCents");
    if (input.ttlMs <= 0 || input.ttlMs > MAX_WORKER_TTL_MS) {
      throw new ValidationError(`worker ttlMs must be within 1..${MAX_WORKER_TTL_MS} (temporary workers always expire)`);
    }
    const maxConcurrentTasks = input.maxConcurrentTasks ?? 2;
    const maxTurns = input.maxTurns ?? 10;
    if (!Number.isInteger(maxConcurrentTasks) || maxConcurrentTasks < 1 || maxConcurrentTasks > 8) {
      throw new ValidationError("maxConcurrentTasks must be an integer in 1..8");
    }
    if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > 50) {
      throw new ValidationError("maxTurns must be an integer in 1..50");
    }
    if (this.activeCount(input.nowMs) >= this.maxActiveWorkers) {
      throw new PolicyBlockedError(`workforce concurrency limit reached (${this.maxActiveWorkers} active workers)`, "APPROVAL_REQUIRED");
    }
    const worker: TemporaryWorker = {
      workerId: input.workerId, roleId: role.roleId, businessId: input.businessId,
      parentWorkerId: null, delegationDepth: 0, grantedCapabilities: [...granted],
      maxConcurrentTasks, activeTasks: 0, maxTurns, turnsUsed: 0,
      budgetCents, spentCents: 0, spawnedAtMs: input.nowMs,
      expiresAtMs: input.nowMs + input.ttlMs, lastHeartbeatMs: input.nowMs, status: "active",
    };
    this.workers.set(worker.workerId, worker);
    return { ...worker };
  }

  public getWorker(workerId: string): TemporaryWorker {
    const w = this.workers.get(workerId);
    if (!w) throw new NotFoundError(`Worker not found: ${workerId}`);
    return { ...w };
  }

  /** Hierarchical delegation: child is strictly narrower than the parent. */
  public delegate(parentWorkerId: string, input: Omit<SpawnWorkerInput, "spawnedBy" | "spawnerKind"> & { maxDelegationDepth?: number }): TemporaryWorker {
    const parent = this.mustBeUsable(parentWorkerId, input.nowMs);
    const maxDepth = Math.min(input.maxDelegationDepth ?? MAX_DELEGATION_DEPTH, MAX_DELEGATION_DEPTH);
    const depth = parent.delegationDepth + 1;
    if (depth > maxDepth) throw new AuthorizationError(`delegation depth ${depth} exceeds maximum ${maxDepth}`);
    if (input.businessId !== parent.businessId) {
      throw new AuthorizationError("delegation cannot cross business isolation boundary");
    }
    const role = getWorkforceRole(input.roleId);
    const granted = input.grantedCapabilities ?? role.capabilities.filter((c) => parent.grantedCapabilities.includes(c));
    for (const cap of granted) {
      if (!parent.grantedCapabilities.includes(cap)) {
        throw new AuthorizationError(`delegated capability ${cap} exceeds parent grant (delegation never expands permissions)`);
      }
      if (!role.capabilities.includes(cap)) throw new AuthorizationError(`capability ${cap} is outside role ${role.roleId} scope`);
    }
    const budgetCents = input.budgetCents ?? 0;
    requireBudgetWithinCap(budgetCents, "worker.budgetCents");
    if (budgetCents > parent.budgetCents - parent.spentCents) {
      throw new BudgetPolicyError("delegated budget exceeds parent remaining budget", "BUDGET_EXCEEDED");
    }
    if (input.nowMs + input.ttlMs > parent.expiresAtMs) {
      throw new ValidationError("delegated worker cannot outlive its parent");
    }
    if (this.workers.has(input.workerId)) throw new ConflictError(`Duplicate worker: ${input.workerId}`);
    if (input.ttlMs <= 0 || input.ttlMs > MAX_WORKER_TTL_MS) throw new ValidationError("worker ttlMs out of bounds");
    const maxConcurrentTasks = input.maxConcurrentTasks ?? 1;
    const maxTurns = input.maxTurns ?? Math.min(10, parent.maxTurns);
    if (maxConcurrentTasks > parent.maxConcurrentTasks) throw new ValidationError("delegated concurrency exceeds parent limit");
    if (maxTurns > parent.maxTurns) throw new ValidationError("delegated maxTurns exceeds parent limit");
    if (this.activeCount(input.nowMs) >= this.maxActiveWorkers) {
      throw new PolicyBlockedError(`workforce concurrency limit reached (${this.maxActiveWorkers} active workers)`, "APPROVAL_REQUIRED");
    }
    const worker: TemporaryWorker = {
      workerId: input.workerId, roleId: role.roleId, businessId: input.businessId,
      parentWorkerId, delegationDepth: depth, grantedCapabilities: [...granted],
      maxConcurrentTasks, activeTasks: 0, maxTurns, turnsUsed: 0,
      budgetCents, spentCents: 0, spawnedAtMs: input.nowMs,
      expiresAtMs: input.nowMs + input.ttlMs, lastHeartbeatMs: input.nowMs, status: "active",
    };
    this.workers.set(worker.workerId, worker);
    return { ...worker };
  }

  /**
   * Permission granting. Only a human owner or APEX executive (never a
   * temporary worker, never the subject itself) may grant, and only within
   * the subject role's scoped capabilities.
   */
  public grantCapability(input: { granterId: string; granterKind: AuthorizerKind; workerId: string; capability: string; nowMs: number }): TemporaryWorker {
    if (this.workers.has(input.granterId)) {
      throw new AuthorizationError("temporary workers cannot grant or expand own or peer permissions");
    }
    if (input.granterId === input.workerId) throw new AuthorizationError("self-granting permissions is forbidden");
    const worker = this.mustBeUsable(input.workerId, input.nowMs);
    const role = getWorkforceRole(worker.roleId);
    if (!role.capabilities.includes(input.capability)) {
      throw new AuthorizationError(`capability ${input.capability} is outside role ${role.roleId} scope; expansion beyond role is forbidden`);
    }
    if (!worker.grantedCapabilities.includes(input.capability)) {
      worker.grantedCapabilities = [...worker.grantedCapabilities, input.capability];
    }
    return { ...worker };
  }

  private mustBeUsable(workerId: string, nowMs: number): TemporaryWorker {
    const w = this.workers.get(workerId);
    if (!w) throw new NotFoundError(`Worker not found: ${workerId}`);
    if (w.status === "revoked" || w.status === "completed" || w.status === "failed") {
      throw new AuthorizationError(`worker ${workerId} is ${w.status} and cannot act`);
    }
    if (w.expiresAtMs <= nowMs) {
      w.status = "expired";
      throw new AuthorizationError(`worker ${workerId} expired at ${new Date(w.expiresAtMs).toISOString()}`);
    }
    return w;
  }

  /**
   * Gate for one action. Non-consequential scoped actions need only a live
   * worker with the capability. Consequential actions additionally require a
   * structured plan + a matching, unexpired, unrevoked authorization record.
   */
  public authorizeAction(input: {
    workerId: string; capability: string; nowMs: number;
    planId?: string; authorizationId?: string; estimatedCostCents?: number;
  }): { allowed: true; consequential: boolean; authorizationId: string | null } {
    const worker = this.mustBeUsable(input.workerId, input.nowMs);
    const role = getWorkforceRole(worker.roleId);
    if (!worker.grantedCapabilities.includes(input.capability)) {
      throw new AuthorizationError(`worker ${input.workerId} lacks granted capability ${input.capability}`);
    }
    if (worker.activeTasks >= worker.maxConcurrentTasks) {
      throw new PolicyBlockedError(`worker ${input.workerId} at concurrency limit (${worker.maxConcurrentTasks})`, "APPROVAL_REQUIRED");
    }
    if (worker.turnsUsed >= worker.maxTurns) {
      throw new PolicyBlockedError(`worker ${input.workerId} exhausted maxTurns (${worker.maxTurns})`, "APPROVAL_REQUIRED");
    }
    const cost = input.estimatedCostCents ?? 0;
    requireBudgetWithinCap(cost, "estimatedCostCents");
    if (worker.spentCents + cost > worker.budgetCents) {
      throw new BudgetPolicyError(
        `action cost ${cost}c exceeds worker remaining budget ${worker.budgetCents - worker.spentCents}c (default budget is 0)`,
        "BUDGET_EXCEEDED");
    }
    const consequential = role.consequentialCapabilities.includes(input.capability);
    if (!consequential) return { allowed: true, consequential: false, authorizationId: null };

    if (!input.planId || !input.authorizationId) {
      throw new PolicyBlockedError(
        `consequential action ${input.capability} requires a structured plan and an authorization record`,
        "APPROVAL_REQUIRED");
    }
    const plan = this.plans.get(input.planId);
    if (!plan) throw new NotFoundError(`Plan not found: ${input.planId}`);
    const auth = this.authorizations.get(input.authorizationId);
    if (!auth) throw new NotFoundError(`Authorization not found: ${input.authorizationId}`);
    if (auth.revoked) throw new AuthorizationError(`authorization ${auth.authorizationId} is revoked`);
    if (auth.expiresAtMs <= input.nowMs) throw new AuthorizationError(`authorization ${auth.authorizationId} expired`);
    if (auth.planId !== plan.planId) throw new AuthorizationError("authorization does not belong to the presented plan");
    if (auth.businessId !== worker.businessId || plan.businessId !== worker.businessId) {
      throw new AuthorizationError("plan/authorization business does not match worker business (isolation)");
    }
    if (auth.subjectId !== input.workerId && auth.subjectId !== worker.roleId) {
      throw new AuthorizationError("authorization subject does not match this worker/role");
    }
    if (!auth.capabilities.includes(input.capability)) {
      throw new AuthorizationError(`authorization does not cover capability ${input.capability}`);
    }
    if (cost > auth.maxCostCents || cost > plan.budgetCents) {
      throw new BudgetPolicyError("action cost exceeds authorized/plan budget", "BUDGET_EXCEEDED");
    }
    return { allowed: true, consequential: true, authorizationId: auth.authorizationId };
  }

  /** Record usage after an authorized action; limits are hard stops. */
  public recordUsage(workerId: string, input: { turns?: number; costCents?: number; nowMs: number }): TemporaryWorker {
    const worker = this.mustBeUsable(workerId, input.nowMs);
    const turns = input.turns ?? 1;
    const cost = input.costCents ?? 0;
    if (worker.turnsUsed + turns > worker.maxTurns) throw new PolicyBlockedError(`worker ${workerId} would exceed maxTurns`, "APPROVAL_REQUIRED");
    if (worker.spentCents + cost > worker.budgetCents) throw new BudgetPolicyError(`worker ${workerId} would exceed its budget`, "BUDGET_EXCEEDED");
    worker.turnsUsed += turns; worker.spentCents += cost; worker.lastHeartbeatMs = input.nowMs;
    return { ...worker };
  }

  public beginTask(workerId: string, nowMs: number): TemporaryWorker {
    const worker = this.mustBeUsable(workerId, nowMs);
    if (worker.activeTasks >= worker.maxConcurrentTasks) {
      throw new PolicyBlockedError(`worker ${workerId} at concurrency limit (${worker.maxConcurrentTasks})`, "APPROVAL_REQUIRED");
    }
    worker.activeTasks += 1; worker.lastHeartbeatMs = nowMs;
    return { ...worker };
  }

  public endTask(workerId: string, nowMs: number): TemporaryWorker {
    const worker = this.mustBeUsable(workerId, nowMs);
    worker.activeTasks = Math.max(0, worker.activeTasks - 1); worker.lastHeartbeatMs = nowMs;
    return { ...worker };
  }

  /* Health, checkpoints, recovery, supervision ----------------------- */

  public heartbeat(workerId: string, nowMs: number, health: "healthy" | "degraded" = "healthy"): TemporaryWorker {
    const worker = this.mustBeUsable(workerId, nowMs);
    worker.lastHeartbeatMs = nowMs;
    worker.status = health === "degraded" ? "degraded" : "active";
    return { ...worker };
  }

  public recordCheckpoint(cp: CheckpointRecord): CheckpointRecord {
    this.mustBeUsable(cp.workerId, cp.recordedAtMs);
    requireNonEmpty(cp.checkpointId, "checkpointId"); requireNonEmpty(cp.stepRef, "stepRef");
    if (this.checkpoints.some((c) => c.checkpointId === cp.checkpointId)) {
      throw new ConflictError(`Duplicate checkpoint: ${cp.checkpointId}`);
    }
    this.checkpoints.push(Object.freeze({ ...cp }));
    return cp;
  }

  public latestCheckpoint(workerId: string): CheckpointRecord | null {
    const mine = this.checkpoints.filter((c) => c.workerId === workerId);
    return mine.length > 0 ? { ...mine[mine.length - 1]! } : null;
  }

  public markFailed(workerId: string, nowMs: number): TemporaryWorker {
    const w = this.workers.get(workerId);
    if (!w) throw new NotFoundError(`Worker not found: ${workerId}`);
    w.status = "failed"; w.lastHeartbeatMs = nowMs;
    return { ...w };
  }

  /**
   * Recovery plan for a failed/stalled worker: resume from the last
   * checkpoint under NEXUS with bounded retries, or escalate to SENTINEL.
   * Never resurrects an expired/revoked worker and never widens scope.
   */
  public recoveryPlan(workerId: string, input: { nowMs: number; attemptsUsed: number; maxAttempts?: number }): {
    action: "resume_from_checkpoint" | "restart_fresh" | "escalate_sentinel" | "do_not_recover";
    checkpointId: string | null; attemptsRemaining: number; reason: string;
  } {
    const w = this.workers.get(workerId);
    if (!w) throw new NotFoundError(`Worker not found: ${workerId}`);
    const maxAttempts = input.maxAttempts ?? 2;
    const remaining = Math.max(0, maxAttempts - input.attemptsUsed);
    if (w.status === "revoked" || w.status === "completed") {
      return { action: "do_not_recover", checkpointId: null, attemptsRemaining: remaining, reason: `worker is ${w.status}` };
    }
    if (w.expiresAtMs <= input.nowMs) {
      return { action: "do_not_recover", checkpointId: null, attemptsRemaining: remaining, reason: "worker expired; spawn a fresh bounded worker instead of resurrecting" };
    }
    if (remaining <= 0) {
      return { action: "escalate_sentinel", checkpointId: this.latestCheckpoint(workerId)?.checkpointId ?? null, attemptsRemaining: 0, reason: "bounded recovery attempts exhausted; SENTINEL review required" };
    }
    const cp = this.latestCheckpoint(workerId);
    return cp
      ? { action: "resume_from_checkpoint", checkpointId: cp.checkpointId, attemptsRemaining: remaining, reason: `resume under NEXUS from checkpoint ${cp.checkpointId} (${cp.stepRef}) with unchanged scope/budget` }
      : { action: "restart_fresh", checkpointId: null, attemptsRemaining: remaining, reason: "no checkpoint recorded; restart task from plan start with unchanged scope/budget" };
  }

  public supervise(nowMs: number): SupervisionReport {
    const report: SupervisionReport = { nowMs, active: [], expired: [], stalled: [], overBudget: [], failed: [], recommendedActions: [] };
    for (const w of this.workers.values()) {
      if (w.status === "revoked" || w.status === "completed") continue;
      if (w.expiresAtMs <= nowMs) {
        w.status = "expired"; report.expired.push(w.workerId);
        report.recommendedActions.push({ workerId: w.workerId, action: "expire", reason: "ttl elapsed; release leases via NEXUS" });
        continue;
      }
      if (w.status === "failed") {
        report.failed.push(w.workerId);
        report.recommendedActions.push({ workerId: w.workerId, action: "recover_from_checkpoint", reason: "failed worker; apply bounded recoveryPlan" });
        continue;
      }
      report.active.push(w.workerId);
      if (nowMs - w.lastHeartbeatMs > this.stallThresholdMs) {
        report.stalled.push(w.workerId);
        report.recommendedActions.push({ workerId: w.workerId, action: "escalate_sentinel", reason: `no heartbeat for ${nowMs - w.lastHeartbeatMs}ms` });
      }
      if (w.spentCents >= w.budgetCents && w.budgetCents > 0) {
        report.overBudget.push(w.workerId);
        report.recommendedActions.push({ workerId: w.workerId, action: "halt_budget", reason: "worker budget exhausted; no silent top-up" });
      }
    }
    return report;
  }
}

/* ------------------------------------------------------------------ */
/* Parallel execution plan (dependencies -> waves)                     */
/* ------------------------------------------------------------------ */

export interface ParallelTask {
  taskId: string;
  roleId: string;
  dependsOn: readonly string[];
  estimatedCostCents?: number;
}

export interface ParallelPlan {
  waves: string[][];
  totalEstimatedCostCents: number;
  maxParallelism: number;
}

/** Topological waves; cycles/unknown deps rejected; cost bounded by cap. */
export function buildParallelPlan(tasks: readonly ParallelTask[], opts: { maxParallelism?: number; budgetCents?: number } = {}): ParallelPlan {
  const maxParallelism = opts.maxParallelism ?? 4;
  const budgetCents = opts.budgetCents ?? DEFAULT_BUDGET_CENTS;
  requireBudgetWithinCap(budgetCents, "budgetCents");
  if (!Number.isInteger(maxParallelism) || maxParallelism < 1) throw new ValidationError("maxParallelism must be >= 1");
  const byId = new Map<string, ParallelTask>();
  let total = 0;
  for (const t of tasks) {
    requireNonEmpty(t.taskId, "taskId");
    getWorkforceRole(t.roleId);
    if (byId.has(t.taskId)) throw new ConflictError(`Duplicate task: ${t.taskId}`);
    byId.set(t.taskId, t);
    total += t.estimatedCostCents ?? 0;
  }
  for (const t of tasks) {
    for (const dep of t.dependsOn) {
      if (!byId.has(dep)) throw new ValidationError(`task ${t.taskId} depends on unknown task ${dep}`);
      if (dep === t.taskId) throw new ValidationError(`task ${t.taskId} depends on itself`);
    }
  }
  if (total > budgetCents) throw new BudgetPolicyError(`parallel plan cost ${total}c exceeds budget ${budgetCents}c`, "BUDGET_EXCEEDED");
  const done = new Set<string>();
  const waves: string[][] = [];
  while (done.size < tasks.length) {
    const ready = tasks.filter((t) => !done.has(t.taskId) && t.dependsOn.every((d) => done.has(d))).map((t) => t.taskId);
    if (ready.length === 0) throw new ValidationError("parallel plan has a dependency cycle");
    for (let i = 0; i < ready.length; i += maxParallelism) {
      waves.push(ready.slice(i, i + maxParallelism));
    }
    for (const id of ready) done.add(id);
  }
  return { waves, totalEstimatedCostCents: total, maxParallelism };
}

/* ------------------------------------------------------------------ */
/* OmniRoute tiering policy (classification only; routing stays in     */
/* providers/model-routing.ts)                                         */
/* ------------------------------------------------------------------ */

export type ModelTier = "A" | "B" | "C" | "D";

export interface TierDecision {
  tier: ModelTier;
  modelHint: string;
  rationale: string[];
  estimatedCostCents: number;
  /** Open weights do not imply free inference: hosting/quota still costs. */
  freeWeightsAreNotFreeInference: true;
  requiresExplicitAuthorization: boolean;
}

export interface TierRequest {
  complexity: TaskComplexity;
  /** A deterministic/lightweight path can do this without a large model. */
  deterministicPossible: boolean;
  /** A verified-free specialized model is available via OmniRoute. */
  specializedFreeAvailable: boolean;
  /** Qwen4 route is configured/healthy (free quota or self-hosted). */
  qwen4Available: boolean;
  requestedTier?: ModelTier;
  /** Required only for Tier D. */
  authorization?: { authorizationId: string; authorizedBy: string; subjectId: string; expiresAtMs: number } | undefined;
  subjectId: string;
  estimatedCostCents?: number;
  spentTodayCents?: number;
  /** Authorized daily budget; default 0. Hard ceiling USD 5/day. */
  budgetCents?: number;
  nowMs: number;
}

export function decideModelTier(req: TierRequest): TierDecision {
  const budgetCents = req.budgetCents ?? DEFAULT_BUDGET_CENTS;
  requireBudgetWithinCap(budgetCents, "budgetCents");
  const spent = req.spentTodayCents ?? 0;
  const cost = req.estimatedCostCents ?? 0;
  const base = { freeWeightsAreNotFreeInference: true as const };

  const natural: ModelTier =
    req.deterministicPossible || req.complexity === "trivial" ? "C"
    : (req.complexity === "complex" || req.complexity === "critical") && req.qwen4Available ? "A"
    : req.specializedFreeAvailable ? "B"
    : req.qwen4Available ? "A"
    : "C";
  const tier = req.requestedTier ?? natural;

  if (tier === "D") {
    // NeoKens/paid: only with explicit authorization, budget > 0, under cap.
    // DEFAULT_ROUTING_POLICY has paid fallback off and budget 0 — same stance.
    if (DEFAULT_ROUTING_POLICY.paidFallbackEnabled) throw new Error("routing policy drift: paid fallback must stay off by default");
    const auth = req.authorization;
    if (!auth) {
      throw new PolicyBlockedError("Tier D (NeoKens paid) requires explicit authorization; never silent paid consumption", "APPROVAL_REQUIRED");
    }
    if (auth.authorizedBy === req.subjectId || auth.subjectId !== req.subjectId) {
      throw new AuthorizationError("Tier D authorization must be issued by someone other than the subject, for this subject");
    }
    if (auth.expiresAtMs <= req.nowMs) throw new AuthorizationError("Tier D authorization expired");
    if (budgetCents <= 0) throw new BudgetPolicyError("Tier D requires an authorized budget > 0 (default budget is 0)", "BUDGET_EXCEEDED");
    if (cost <= 0) throw new ValidationError("Tier D requires a positive estimatedCostCents (unknown price is not zero)");
    if (spent + cost > Math.min(budgetCents, DAILY_SPEND_CAP_CENTS)) {
      throw new BudgetPolicyError(`Tier D cost would exceed authorized budget/USD 5-day cap (spent ${spent}c + ${cost}c > ${Math.min(budgetCents, DAILY_SPEND_CAP_CENTS)}c)`, "BUDGET_EXCEEDED");
    }
    return { ...base, tier, modelHint: "neokens-paid-route", estimatedCostCents: cost, requiresExplicitAuthorization: true,
      rationale: [`Tier D authorized by ${auth.authorizedBy} (${auth.authorizationId})`, "within authorized budget and USD 5/day cap", "no automatic top-up; exhaustion queues/notifies"] };
  }

  if (cost > 0 && spent + cost > budgetCents) {
    throw new BudgetPolicyError(`tier ${tier} estimated cost ${cost}c exceeds authorized budget ${budgetCents}c; free tiers must be verified-free or reclassified`, "BUDGET_EXCEEDED");
  }
  if (tier === "A") {
    if (req.complexity === "trivial" || req.deterministicPossible) {
      throw new ValidationError("Tier A (Qwen4) is for complex reasoning, not trivial/deterministic tasks; use Tier C");
    }
    if (!req.qwen4Available) {
      throw new PolicyBlockedError("Tier A requested but no Qwen4 route is available; fall back to Tier B/C or queue — never escalate silently to paid Tier D", "APPROVAL_REQUIRED");
    }
    return { ...base, tier, modelHint: QWEN4_MODEL_ID, estimatedCostCents: cost, requiresExplicitAuthorization: false,
      rationale: ["complex task: Qwen4 preferred within free-first policy", "free weights != free inference: route must be verified-free quota or self-hosted within budget"] };
  }
  if (tier === "B") {
    if (!req.specializedFreeAvailable) {
      throw new PolicyBlockedError("Tier B requested but no verified-free specialized route is available; queue or use Tier C — never escalate silently to paid Tier D", "APPROVAL_REQUIRED");
    }
    return { ...base, tier, modelHint: "specialized-verified-free", estimatedCostCents: cost, requiresExplicitAuthorization: false,
      rationale: ["specialized verified-free route via OmniRoute free-first"] };
  }
  return { ...base, tier: "C", modelHint: "lightweight-or-deterministic", estimatedCostCents: 0, requiresExplicitAuthorization: false,
    rationale: ["lightweight/deterministic path preferred; no large-model spend"] };
}

/* ------------------------------------------------------------------ */
/* Controlled learning: version registry + evaluation/regression gate  */
/* ------------------------------------------------------------------ */

export type LearnableArtifactKind = "prompt" | "skill" | "workflow";
/** Changes agents may never make through learning, in any form. */
export type ForbiddenChangeKind = "auth_policy" | "disable_security" | "unreviewed_deploy" | "permission_expansion" | "budget_increase";

export interface ArtifactVersion {
  artifactId: string;
  kind: LearnableArtifactKind;
  version: number;
  contentRef: string;
  proposedBy: string;
  proposedAtMs: number;
  status: "candidate" | "evaluated" | "active" | "superseded" | "rejected";
  evaluation: ArtifactEvaluation | null;
  humanApproval: { approvedBy: string; approvedAtMs: number } | null;
  sentinelGate: { verdict: "pass" | "fail"; reviewedBy: string; reviewedAtMs: number; notes: string } | null;
}

export interface ArtifactEvaluation {
  evalScore: number;
  baselineScore: number;
  /** Max allowed score drop vs baseline (regression gate). */
  maxRegression: number;
  testsPassed: number;
  testsFailed: number;
  sampleSize: number;
  evaluatedAtMs: number;
}

export class ControlledLearningRegistry {
  private readonly versions = new Map<string, ArtifactVersion>();

  private key(artifactId: string, version: number): string { return `${artifactId}@${version}`; }

  public propose(input: {
    artifactId: string; kind: LearnableArtifactKind | ForbiddenChangeKind;
    version: number; contentRef: string; proposedBy: string; nowMs: number;
    touchesAuthPolicy?: boolean; disablesSecurity?: boolean; unreviewedDeploy?: boolean;
  }): ArtifactVersion {
    const forbidden: ForbiddenChangeKind[] = ["auth_policy", "disable_security", "unreviewed_deploy", "permission_expansion", "budget_increase"];
    if (forbidden.includes(input.kind as ForbiddenChangeKind) || input.touchesAuthPolicy || input.disablesSecurity || input.unreviewedDeploy) {
      throw new AuthorizationError(
        "controlled learning forbids agents rewriting auth policies, disabling security, expanding permissions, raising budgets, or deploying unreviewed changes");
    }
    requireNonEmpty(input.artifactId, "artifactId"); requireNonEmpty(input.contentRef, "contentRef");
    if (!Number.isInteger(input.version) || input.version < 1) throw new ValidationError("version must be a positive integer");
    const key = this.key(input.artifactId, input.version);
    if (this.versions.has(key)) throw new ConflictError(`Duplicate artifact version: ${key}`);
    const existing = [...this.versions.values()].filter((v) => v.artifactId === input.artifactId);
    if (existing.some((v) => v.version >= input.version)) {
      throw new ValidationError("new version must be greater than all existing versions (monotonic registry)");
    }
    const record: ArtifactVersion = {
      artifactId: input.artifactId, kind: input.kind as LearnableArtifactKind, version: input.version,
      contentRef: input.contentRef, proposedBy: input.proposedBy, proposedAtMs: input.nowMs,
      status: "candidate", evaluation: null, humanApproval: null, sentinelGate: null,
    };
    this.versions.set(key, record);
    return { ...record };
  }

  private mustGet(artifactId: string, version: number): ArtifactVersion {
    const v = this.versions.get(this.key(artifactId, version));
    if (!v) throw new NotFoundError(`Artifact version not found: ${artifactId}@${version}`);
    return v;
  }

  public recordEvaluation(artifactId: string, version: number, evaluation: ArtifactEvaluation): ArtifactVersion {
    const v = this.mustGet(artifactId, version);
    if (v.status === "active" || v.status === "superseded") throw new ConflictError("cannot re-evaluate an active/superseded version; propose a new version");
    if (evaluation.testsFailed > 0) { v.evaluation = evaluation; v.status = "rejected"; return { ...v }; }
    if (evaluation.testsPassed <= 0 || evaluation.sampleSize < 1) throw new ValidationError("evaluation requires passing tests and a non-zero sample");
    v.evaluation = evaluation;
    v.status = "evaluated";
    return { ...v };
  }

  /** Regression gate: candidate must not drop below baseline - maxRegression. */
  public regressionGate(artifactId: string, version: number): { passed: boolean; reasons: string[] } {
    const v = this.mustGet(artifactId, version);
    const reasons: string[] = [];
    if (!v.evaluation) reasons.push("no evaluation recorded");
    else {
      if (v.evaluation.testsFailed > 0) reasons.push(`${v.evaluation.testsFailed} failing test(s)`);
      if (v.evaluation.evalScore < v.evaluation.baselineScore - v.evaluation.maxRegression) {
        reasons.push(`regression: score ${v.evaluation.evalScore} < baseline ${v.evaluation.baselineScore} - tolerance ${v.evaluation.maxRegression}`);
      }
    }
    return { passed: reasons.length === 0, reasons };
  }

  public recordHumanApproval(artifactId: string, version: number, approval: { approvedBy: string; approvedAtMs: number; approverIsHuman: boolean }): ArtifactVersion {
    const v = this.mustGet(artifactId, version);
    if (!approval.approverIsHuman) throw new AuthorizationError("learning activation requires human approval; agents cannot approve their own changes");
    if (approval.approvedBy === v.proposedBy) throw new AuthorizationError("proposer cannot approve their own learning change");
    v.humanApproval = { approvedBy: approval.approvedBy, approvedAtMs: approval.approvedAtMs };
    return { ...v };
  }

  public recordSentinelGate(artifactId: string, version: number, gate: NonNullable<ArtifactVersion["sentinelGate"]>): ArtifactVersion {
    const v = this.mustGet(artifactId, version);
    if (gate.reviewedBy === v.proposedBy) throw new AuthorizationError("SENTINEL gate reviewer must be independent of the proposer");
    v.sentinelGate = gate;
    return { ...v };
  }

  /**
   * Activation requires ALL of: evaluation + regression gate pass, human
   * approval, and SENTINEL gate pass. Missing any one rejects activation.
   */
  public activate(artifactId: string, version: number, nowMs: number): ArtifactVersion {
    const v = this.mustGet(artifactId, version);
    if (v.status === "active") throw new ConflictError("version already active");
    if (v.status === "rejected" || v.status === "superseded") throw new ConflictError(`cannot activate a ${v.status} version`);
    const gate = this.regressionGate(artifactId, version);
    if (!gate.passed) throw new PolicyBlockedError(`regression/evaluation gate failed: ${gate.reasons.join("; ")}`, "APPROVAL_REQUIRED");
    if (!v.humanApproval) throw new PolicyBlockedError("learning activation requires human approval", "APPROVAL_REQUIRED");
    if (!v.sentinelGate || v.sentinelGate.verdict !== "pass") {
      throw new PolicyBlockedError("learning activation requires a passing SENTINEL gate", "APPROVAL_REQUIRED");
    }
    void nowMs;
    for (const other of this.versions.values()) {
      if (other.artifactId === artifactId && other.status === "active") other.status = "superseded";
    }
    v.status = "active";
    return { ...v };
  }

  public activeVersion(artifactId: string): ArtifactVersion | null {
    const active = [...this.versions.values()].find((v) => v.artifactId === artifactId && v.status === "active");
    return active ? { ...active } : null;
  }

  public history(artifactId: string): ArtifactVersion[] {
    return [...this.versions.values()].filter((v) => v.artifactId === artifactId)
      .sort((a, b) => a.version - b.version).map((v) => ({ ...v }));
  }

  /** Rollback to the most recent superseded version (still gated records). */
  public rollback(artifactId: string): ArtifactVersion {
    const all = this.history(artifactId);
    const current = all.find((v) => v.status === "active");
    const previous = [...all].reverse().find((v) => v.status === "superseded");
    if (!current || !previous) throw new ConflictError("rollback requires an active version and a previous superseded version");
    const storedCurrent = this.mustGet(artifactId, current.version);
    const storedPrevious = this.mustGet(artifactId, previous.version);
    storedCurrent.status = "superseded";
    storedPrevious.status = "active";
    return { ...storedPrevious };
  }
}
