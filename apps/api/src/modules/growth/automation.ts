/**
 * GROWTH G3 (§§9,35,36,41) — automation modes, limits, emergency controls,
 * and schedules for growth work.
 *
 * Safety shape mirrors modules/quant/emergency.ts (owner-only resume, AI/system
 * cannot override a halt) but is a SEPARATE domain: growth pause/emergency
 * state lives only here and has no reference to quant controls, so pausing
 * growth never touches the trading kill switch and vice versa.
 * Deterministic and dependency-free: caller-supplied timestamps, snapshot/
 * restore for persistence across restarts, no network, no secrets.
 */

export class GrowthAutomationError extends Error {
  public readonly code: string;
  public constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "GrowthAutomationError";
  }
}

export interface GrowthActor { kind: "owner" | "ai" | "system"; id: string }

export type AutomationMode = "research" | "preparation" | "supervised" | "controlled";
export const AUTOMATION_MODES: readonly AutomationMode[] = [
  "research", "preparation", "supervised", "controlled",
];
/** Default is supervised: external actions need approval until owner says otherwise. */
export const DEFAULT_AUTOMATION_MODE: AutomationMode = "supervised";
const MODE_RANK: Record<AutomationMode, number> = {
  research: 0, preparation: 1, supervised: 2, controlled: 3,
};

/** Encoded separation: growth controls and trading controls are independent. */
export const GROWTH_TRADING_CONTROLS_INDEPENDENT = true as const;

export type PauseScope = "global" | "business" | "campaign";
export interface PauseRecord {
  scope: PauseScope; scopeId: string; reason: string;
  setBy: string; setAt: string; emergency: boolean;
  /** Always false: a growth pause never affects the quant kill switch. */
  affectsTradingControls: false;
}
export interface AutomationLimits { dailyActionLimit: number; dailySpendLimitCents: number }
export interface PermissionGrant {
  id: string; action: string; businessId: string | null;
  grantedBy: string; grantedAt: string; expiresAt: string | null; revoked: boolean;
}
export interface AuditEntry {
  at: string; actorKind: GrowthActor["kind"]; actorId: string;
  event: string; detail: Record<string, unknown>;
}
export type ScheduleCadence = "daily" | "weekly" | "monthly";
export type ScheduleStepKind = "deterministic" | "model" | "external";
export interface ScheduleStep {
  id: string; kind: ScheduleStepKind; description: string;
  /** Deterministic-first: model steps are flagged so callers minimise calls. */
  modelCall: boolean;
  /** External steps never run without a live permission grant. */
  requiresPermission: boolean;
}
export interface GrowthSchedule {
  id: string; cadence: ScheduleCadence; timeUtc: string;
  weekday: number | null; dayOfMonth: number | null;
  businessId: string | null; steps: ScheduleStep[]; enabled: boolean;
  createdBy: string; createdAt: string;
}
export interface AutomationSnapshot {
  version: 1;
  domain: "growth";
  mode: AutomationMode;
  businessModes: Record<string, AutomationMode>;
  pauses: PauseRecord[];
  emergencyActive: boolean;
  limits: AutomationLimits;
  usageByDay: Record<string, { actions: number; spendCents: number }>;
  permissions: PermissionGrant[];
  cancelledWorkers: string[];
  schedules: GrowthSchedule[];
  audit: AuditEntry[];
}

function parseTime(now: string): number {
  const ms = Date.parse(now);
  if (!now || Number.isNaN(ms)) throw new GrowthAutomationError("INVALID_TIME", "now must be an ISO timestamp");
  return ms;
}
function iso(ms: number): string { return new Date(ms).toISOString(); }
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value ?? null)) as T; }
function req(value: string, field: string): string {
  if (!value?.trim()) throw new GrowthAutomationError("VALIDATION", `${field} is required`);
  return value.trim();
}

export class GrowthAutomationControls {
  private mode: AutomationMode = DEFAULT_AUTOMATION_MODE;
  private businessModes = new Map<string, AutomationMode>();
  private pauses = new Map<string, PauseRecord>();
  private emergencyActive = false;
  /** Spend defaults to 0 and daily actions to 0: nothing external until owner sets limits. */
  private limits: AutomationLimits = { dailyActionLimit: 0, dailySpendLimitCents: 0 };
  private usageByDay = new Map<string, { actions: number; spendCents: number }>();
  private permissions = new Map<string, PermissionGrant>();
  private cancelledWorkers = new Set<string>();
  private schedules = new Map<string, GrowthSchedule>();
  private auditEntries: AuditEntry[] = [];

  private audit(now: string, actor: GrowthActor, event: string, detail: Record<string, unknown>): void {
    this.auditEntries.push({
      at: iso(parseTime(now)), actorKind: actor.kind, actorId: actor.id, event, detail: clone(detail),
    });
  }
  public auditLog(): AuditEntry[] { return clone(this.auditEntries); }

  // ---- modes / autonomy ------------------------------------------------------
  public effectiveMode(businessId?: string): AutomationMode {
    return (businessId ? this.businessModes.get(businessId) : undefined) ?? this.mode;
  }

  /**
   * Increasing autonomy (higher-ranked mode) requires owner authorization.
   * AI/system actors may only decrease autonomy (fail-safe direction).
   */
  public setMode(mode: AutomationMode, actor: GrowthActor, now: string,
    opts: { businessId?: string } = {}): AutomationMode {
    if (!AUTOMATION_MODES.includes(mode)) {
      throw new GrowthAutomationError("VALIDATION", `unknown mode: ${mode}`);
    }
    parseTime(now);
    const current = this.effectiveMode(opts.businessId);
    if (MODE_RANK[mode] > MODE_RANK[current] && actor.kind !== "owner") {
      this.audit(now, actor, "mode.increase_rejected", { from: current, to: mode, businessId: opts.businessId ?? null });
      throw new GrowthAutomationError("AUTONOMY_INCREASE_FORBIDDEN",
        `actor kind '${actor.kind}' cannot increase autonomy ${current} -> ${mode}; owner authorization required`);
    }
    if (opts.businessId) this.businessModes.set(opts.businessId, mode);
    else this.mode = mode;
    this.audit(now, actor, "mode.set", { from: current, to: mode, businessId: opts.businessId ?? null });
    return mode;
  }

  /**
   * What the current mode permits. research: read-only. preparation: + drafts.
   * supervised: external only with approval. controlled: external within
   * limits + a live permission grant. Spend always needs a non-zero limit.
   */
  public canPerform(action: "research" | "prepare" | "external" | "spend",
    opts: { businessId?: string; approved?: boolean; permissionAction?: string; now?: string } = {}):
    { allowed: boolean; reason: string } {
    const mode = this.effectiveMode(opts.businessId);
    if (action === "research") return { allowed: true, reason: `mode ${mode} permits research` };
    if (action === "prepare") {
      return MODE_RANK[mode] >= MODE_RANK.preparation
        ? { allowed: true, reason: `mode ${mode} permits preparation` }
        : { allowed: false, reason: `mode ${mode} is research-only` };
    }
    if (action === "spend" && this.limits.dailySpendLimitCents <= 0) {
      return { allowed: false, reason: "daily spend limit is 0 (default); owner must set a limit" };
    }
    if (mode === "research" || mode === "preparation") {
      return { allowed: false, reason: `mode ${mode} forbids external actions` };
    }
    if (mode === "supervised" && !opts.approved) {
      return { allowed: false, reason: "supervised mode requires approval for external actions" };
    }
    if (mode === "controlled") {
      const actionName = opts.permissionAction ?? "external";
      if (!this.hasPermission(actionName, opts.now ?? iso(0), opts.businessId)) {
        return { allowed: false, reason: `controlled mode requires a live permission grant for '${actionName}'` };
      }
    }
    return { allowed: true, reason: `mode ${mode} permits ${action}` };
  }

  // ---- pause / emergency / worker cancel --------------------------------------
  private pauseKey(scope: PauseScope, scopeId: string): string { return `${scope}:${scopeId}`; }

  public pause(scope: PauseScope, scopeId: string, reason: string,
    actor: GrowthActor, now: string): PauseRecord {
    const record: PauseRecord = {
      scope, scopeId: scope === "global" ? "*" : req(scopeId, "scopeId"),
      reason: req(reason, "reason"), setBy: actor.id, setAt: iso(parseTime(now)),
      emergency: false, affectsTradingControls: false,
    };
    const existing = this.pauses.get(this.pauseKey(scope, record.scopeId));
    if (existing?.emergency) return clone(existing); // never downgrade emergency
    this.pauses.set(this.pauseKey(scope, record.scopeId), record);
    this.audit(now, actor, "pause.set", { scope, scopeId: record.scopeId, reason: record.reason });
    return clone(record);
  }

  /** Global emergency stop. Persistent via snapshot; only the owner can resume. */
  public emergencyStop(reason: string, actor: GrowthActor, now: string): PauseRecord {
    const record: PauseRecord = {
      scope: "global", scopeId: "*", reason: req(reason, "reason"),
      setBy: actor.id, setAt: iso(parseTime(now)), emergency: true, affectsTradingControls: false,
    };
    this.pauses.set(this.pauseKey("global", "*"), record);
    this.emergencyActive = true;
    this.audit(now, actor, "emergency.stop", { reason: record.reason });
    return clone(record);
  }

  /** Agents (ai/system) can never override or resume a pause/emergency. */
  public resume(scope: PauseScope, scopeId: string, actor: GrowthActor, now: string): boolean {
    parseTime(now);
    if (actor.kind !== "owner") {
      this.audit(now, actor, "pause.resume_rejected", { scope, scopeId });
      throw new GrowthAutomationError("PAUSE_OVERRIDE_FORBIDDEN",
        `actor kind '${actor.kind}' cannot resume a growth pause; owner only`);
    }
    const id = scope === "global" ? "*" : scopeId;
    const removed = this.pauses.delete(this.pauseKey(scope, id));
    if (scope === "global") this.emergencyActive = false;
    if (removed) this.audit(now, actor, "pause.resumed", { scope, scopeId: id });
    return removed;
  }

  public isEmergencyActive(): boolean { return this.emergencyActive; }

  public activePauses(opts: { businessId?: string; campaignId?: string } = {}): PauseRecord[] {
    const out: PauseRecord[] = [];
    const checks: [PauseScope, string][] = [["global", "*"]];
    if (opts.businessId) checks.push(["business", opts.businessId]);
    if (opts.campaignId) checks.push(["campaign", opts.campaignId]);
    for (const [scope, id] of checks) {
      const record = this.pauses.get(this.pauseKey(scope, id));
      if (record) out.push(clone(record));
    }
    return out;
  }
  public isPaused(opts: { businessId?: string; campaignId?: string } = {}): boolean {
    return this.activePauses(opts).length > 0;
  }
  public assertNotPaused(opts: { businessId?: string; campaignId?: string } = {}): void {
    const active = this.activePauses(opts);
    if (active.length > 0) {
      throw new GrowthAutomationError("PAUSED",
        `growth work paused (${active.map((p) => `${p.scope}:${p.scopeId}`).join(", ")}): ${active[0]!.reason}`);
    }
  }

  public cancelWorker(workerId: string, actor: GrowthActor, now: string): void {
    parseTime(now);
    this.cancelledWorkers.add(req(workerId, "workerId"));
    this.audit(now, actor, "worker.cancelled", { workerId });
  }
  public reinstateWorker(workerId: string, actor: GrowthActor, now: string): void {
    parseTime(now);
    if (actor.kind !== "owner") {
      throw new GrowthAutomationError("PAUSE_OVERRIDE_FORBIDDEN", "only the owner can reinstate a cancelled worker");
    }
    this.cancelledWorkers.delete(workerId);
    this.audit(now, actor, "worker.reinstated", { workerId });
  }
  public isWorkerCancelled(workerId: string): boolean { return this.cancelledWorkers.has(workerId); }

  /**
   * Gate for GrowthExecutionEngine.leaseNext: returns a block reason when the
   * job's scope is paused or the worker is cancelled, else null.
   */
  public jobGate(workerId: string): (job: { businessId: string | null; campaignId: string | null }) => string | null {
    return (job) => {
      if (this.isWorkerCancelled(workerId)) return `worker ${workerId} cancelled`;
      const active = this.activePauses({
        ...(job.businessId ? { businessId: job.businessId } : {}),
        ...(job.campaignId ? { campaignId: job.campaignId } : {}),
      });
      return active.length > 0
        ? `paused ${active.map((p) => `${p.scope}:${p.scopeId}`).join(",")}` : null;
    };
  }

  // ---- limits ------------------------------------------------------------------
  public getLimits(): AutomationLimits { return { ...this.limits }; }

  /** Raising any limit requires the owner; lowering is allowed fail-safe. */
  public setLimits(limits: Partial<AutomationLimits>, actor: GrowthActor, now: string): AutomationLimits {
    parseTime(now);
    const next: AutomationLimits = {
      dailyActionLimit: limits.dailyActionLimit ?? this.limits.dailyActionLimit,
      dailySpendLimitCents: limits.dailySpendLimitCents ?? this.limits.dailySpendLimitCents,
    };
    for (const [field, value] of Object.entries(next)) {
      if (!Number.isInteger(value) || value < 0) {
        throw new GrowthAutomationError("VALIDATION", `${field} must be a non-negative integer`);
      }
    }
    const raised = next.dailyActionLimit > this.limits.dailyActionLimit
      || next.dailySpendLimitCents > this.limits.dailySpendLimitCents;
    if (raised && actor.kind !== "owner") {
      this.audit(now, actor, "limits.raise_rejected", { ...next });
      throw new GrowthAutomationError("LIMIT_RAISE_FORBIDDEN",
        "only the owner can raise daily action/spend limits");
    }
    this.limits = next;
    this.audit(now, actor, "limits.set", { ...next });
    return { ...next };
  }

  /** Check-and-record one day's action/spend against limits (UTC day of `now`). */
  public recordAction(now: string, opts: { spendCents?: number } = {}):
    { actionsToday: number; spendCentsToday: number } {
    const day = iso(parseTime(now)).slice(0, 10);
    const spend = opts.spendCents ?? 0;
    if (!Number.isInteger(spend) || spend < 0) {
      throw new GrowthAutomationError("VALIDATION", "spendCents must be a non-negative integer");
    }
    const usage = this.usageByDay.get(day) ?? { actions: 0, spendCents: 0 };
    if (usage.actions + 1 > this.limits.dailyActionLimit) {
      throw new GrowthAutomationError("DAILY_ACTION_LIMIT",
        `daily action limit ${this.limits.dailyActionLimit} reached for ${day}`);
    }
    if (usage.spendCents + spend > this.limits.dailySpendLimitCents) {
      throw new GrowthAutomationError("DAILY_SPEND_LIMIT",
        `daily spend limit ${this.limits.dailySpendLimitCents}c would be exceeded for ${day}`);
    }
    usage.actions += 1;
    usage.spendCents += spend;
    this.usageByDay.set(day, usage);
    return { actionsToday: usage.actions, spendCentsToday: usage.spendCents };
  }
  public usageOn(now: string): { actions: number; spendCents: number } {
    return { ...(this.usageByDay.get(iso(parseTime(now)).slice(0, 10)) ?? { actions: 0, spendCents: 0 }) };
  }

  // ---- revocable permissions -----------------------------------------------------
  public grantPermission(input: {
    id: string; action: string; businessId?: string; expiresAt?: string;
  }, actor: GrowthActor, now: string): PermissionGrant {
    parseTime(now);
    if (actor.kind !== "owner") {
      this.audit(now, actor, "permission.grant_rejected", { action: input.action });
      throw new GrowthAutomationError("PERMISSION_GRANT_FORBIDDEN", "only the owner can grant permissions");
    }
    if (input.expiresAt !== undefined) parseTime(input.expiresAt);
    const grant: PermissionGrant = {
      id: req(input.id, "id"), action: req(input.action, "action"),
      businessId: input.businessId?.trim() || null,
      grantedBy: actor.id, grantedAt: iso(parseTime(now)),
      expiresAt: input.expiresAt ? iso(parseTime(input.expiresAt)) : null, revoked: false,
    };
    this.permissions.set(grant.id, grant);
    this.audit(now, actor, "permission.granted", { id: grant.id, action: grant.action });
    return clone(grant);
  }
  /** Revocation is fail-safe: each actor may revoke; grants stay owner-only. */
  public revokePermission(id: string, actor: GrowthActor, now: string): boolean {
    parseTime(now);
    const grant = this.permissions.get(id);
    if (!grant || grant.revoked) return false;
    grant.revoked = true;
    this.audit(now, actor, "permission.revoked", { id, action: grant.action });
    return true;
  }
  public hasPermission(action: string, now: string, businessId?: string): boolean {
    const nowMs = parseTime(now);
    return [...this.permissions.values()].some((g) => !g.revoked
      && g.action === action
      && (g.businessId === null || g.businessId === (businessId ?? null))
      && (g.expiresAt === null || parseTime(g.expiresAt) > nowMs));
  }

  // ---- schedules -------------------------------------------------------------------
  /**
   * Persistent schedule definition. Steps are stored deterministic-first
   * (deterministic, then model, then external) to minimise model calls;
   * external steps are flagged requiresPermission and never run unpermitted.
   */
  public defineSchedule(input: {
    id: string; cadence: ScheduleCadence; timeUtc: string;
    weekday?: number; dayOfMonth?: number; businessId?: string;
    steps: { id: string; kind: ScheduleStepKind; description: string }[];
  }, actor: GrowthActor, now: string): GrowthSchedule {
    parseTime(now);
    if (!["daily", "weekly", "monthly"].includes(input.cadence)) {
      throw new GrowthAutomationError("VALIDATION", `unknown cadence: ${input.cadence}`);
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.timeUtc)) {
      throw new GrowthAutomationError("VALIDATION", "timeUtc must be HH:MM (24h UTC)");
    }
    if (input.cadence === "weekly"
      && (!Number.isInteger(input.weekday) || input.weekday! < 0 || input.weekday! > 6)) {
      throw new GrowthAutomationError("VALIDATION", "weekly schedule requires weekday 0..6 (0=Sunday UTC)");
    }
    if (input.cadence === "monthly"
      && (!Number.isInteger(input.dayOfMonth) || input.dayOfMonth! < 1 || input.dayOfMonth! > 28)) {
      throw new GrowthAutomationError("VALIDATION", "monthly schedule requires dayOfMonth 1..28");
    }
    if (input.steps.length === 0) throw new GrowthAutomationError("VALIDATION", "schedule needs at least one step");
    const rank: Record<ScheduleStepKind, number> = { deterministic: 0, model: 1, external: 2 };
    const steps: ScheduleStep[] = input.steps
      .map((s) => {
        if (!(s.kind in rank)) throw new GrowthAutomationError("VALIDATION", `unknown step kind: ${s.kind}`);
        return {
          id: req(s.id, "step.id"), kind: s.kind, description: req(s.description, "step.description"),
          modelCall: s.kind === "model", requiresPermission: s.kind === "external",
        };
      })
      .sort((a, b) => rank[a.kind] - rank[b.kind]); // stable: deterministic-first
    const schedule: GrowthSchedule = {
      id: req(input.id, "id"), cadence: input.cadence, timeUtc: input.timeUtc,
      weekday: input.cadence === "weekly" ? input.weekday! : null,
      dayOfMonth: input.cadence === "monthly" ? input.dayOfMonth! : null,
      businessId: input.businessId?.trim() || null,
      steps, enabled: true, createdBy: actor.id, createdAt: iso(parseTime(now)),
    };
    this.schedules.set(schedule.id, schedule);
    this.audit(now, actor, "schedule.defined", {
      id: schedule.id, cadence: schedule.cadence,
      modelSteps: steps.filter((s) => s.modelCall).length,
      externalSteps: steps.filter((s) => s.requiresPermission).length,
    });
    return clone(schedule);
  }

  public setScheduleEnabled(id: string, enabled: boolean, actor: GrowthActor, now: string): GrowthSchedule {
    parseTime(now);
    const schedule = this.schedules.get(id);
    if (!schedule) throw new GrowthAutomationError("SCHEDULE_NOT_FOUND", `schedule not found: ${id}`);
    if (enabled && actor.kind !== "owner") {
      throw new GrowthAutomationError("AUTONOMY_INCREASE_FORBIDDEN", "only the owner can enable a schedule");
    }
    schedule.enabled = enabled;
    this.audit(now, actor, enabled ? "schedule.enabled" : "schedule.disabled", { id });
    return clone(schedule);
  }
  public listSchedules(): GrowthSchedule[] { return [...this.schedules.values()].map((s) => clone(s)); }

  /** Next UTC run strictly after `from`. */
  public nextRunAt(schedule: GrowthSchedule, from: string): string {
    const fromMs = parseTime(from);
    const [hh, mm] = schedule.timeUtc.split(":").map(Number) as [number, number];
    const candidate = (base: Date): number =>
      Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hh, mm);
    if (schedule.cadence === "daily") {
      let t = candidate(new Date(fromMs));
      if (t <= fromMs) t += 86_400_000;
      return iso(t);
    }
    if (schedule.cadence === "weekly") {
      const base = new Date(fromMs);
      let t = candidate(base);
      const deltaDays = (schedule.weekday! - base.getUTCDay() + 7) % 7;
      t += deltaDays * 86_400_000;
      if (t <= fromMs) t += 7 * 86_400_000;
      return iso(t);
    }
    const base = new Date(fromMs);
    let t = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), schedule.dayOfMonth!, hh, mm);
    if (t <= fromMs) t = Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, schedule.dayOfMonth!, hh, mm);
    return iso(t);
  }

  /**
   * Schedules due in (since, now], with external steps split out as blocked
   * unless a live 'external' permission exists. Paused scopes yield no work.
   */
  public dueSchedules(since: string, now: string): {
    schedule: GrowthSchedule; runnableSteps: ScheduleStep[]; blockedExternalSteps: ScheduleStep[];
  }[] {
    const sinceMs = parseTime(since);
    parseTime(now);
    const out: {
      schedule: GrowthSchedule; runnableSteps: ScheduleStep[]; blockedExternalSteps: ScheduleStep[];
    }[] = [];
    for (const schedule of this.schedules.values()) {
      if (!schedule.enabled) continue;
      if (this.isPaused(schedule.businessId ? { businessId: schedule.businessId } : {})) continue;
      if (parseTime(this.nextRunAt(schedule, since)) > parseTime(now)) continue;
      if (sinceMs >= parseTime(now)) continue;
      const permitted = this.hasPermission("external", now, schedule.businessId ?? undefined);
      out.push({
        schedule: clone(schedule),
        runnableSteps: schedule.steps.filter((s) => !s.requiresPermission || permitted),
        blockedExternalSteps: permitted ? [] : schedule.steps.filter((s) => s.requiresPermission),
      });
    }
    return out;
  }

  // ---- snapshot / restore ------------------------------------------------------------
  public snapshot(): AutomationSnapshot {
    return clone({
      version: 1, domain: "growth", mode: this.mode,
      businessModes: Object.fromEntries(this.businessModes),
      pauses: [...this.pauses.values()], emergencyActive: this.emergencyActive,
      limits: this.limits, usageByDay: Object.fromEntries(this.usageByDay),
      permissions: [...this.permissions.values()],
      cancelledWorkers: [...this.cancelledWorkers],
      schedules: [...this.schedules.values()], audit: this.auditEntries,
    });
  }
  public static restore(snapshot: AutomationSnapshot): GrowthAutomationControls {
    if (snapshot?.version !== 1 || snapshot.domain !== "growth") {
      throw new GrowthAutomationError("SNAPSHOT_VERSION", "unsupported automation snapshot");
    }
    const controls = new GrowthAutomationControls();
    const data = clone(snapshot);
    controls.mode = data.mode;
    controls.businessModes = new Map(Object.entries(data.businessModes));
    controls.pauses = new Map(data.pauses.map((p) => [`${p.scope}:${p.scopeId}`, p]));
    controls.emergencyActive = data.emergencyActive;
    controls.limits = data.limits;
    controls.usageByDay = new Map(Object.entries(data.usageByDay));
    controls.permissions = new Map(data.permissions.map((p) => [p.id, p]));
    controls.cancelledWorkers = new Set(data.cancelledWorkers);
    controls.schedules = new Map(data.schedules.map((s) => [s.id, s]));
    controls.auditEntries = data.audit;
    return controls;
  }
}
