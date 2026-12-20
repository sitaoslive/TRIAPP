/**
 * GROWTH G3 (§§9,35,36,41) — NEXUS persistent execution model for growth jobs.
 *
 * Extends, does not duplicate, modules/nexus/{nexus-orchestrator,worker-runtime}:
 * those own the DB-backed nexus_jobs lease/heartbeat/retry path. This module is
 * the deterministic, dependency-free growth-layer job model (queues, dependency
 * graph, checkpoints, side-effect ledger, watchdog, DLQ, cost, snapshot/restore)
 * that a persistence adapter can store verbatim via snapshot()/restore().
 * No network, no secrets, no wall clock: every timestamp is caller-supplied.
 */

export class GrowthExecutionError extends Error {
  public readonly code: string;
  public constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "GrowthExecutionError";
  }
}

export type GrowthJobStatus =
  | "pending" | "leased" | "completed" | "cancelled" | "dead_letter";
export type SideEffectKind = "email" | "purchase" | "publication" | "order" | "external";

export interface GrowthJobLease { workerId: string; leasedAt: string; heartbeatAt: string; expiresAt: string }
export interface GrowthCheckpoint { step: number; data: unknown; at: string }
export interface CostEntry { label: string; cents: number; at: string }

export interface GrowthJob {
  id: string;
  queue: string;
  type: string;
  businessId: string | null;
  campaignId: string | null;
  payload: unknown;
  priority: number;
  dependsOn: string[];
  idempotencyKey: string;
  status: GrowthJobStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string | null;
  lease: GrowthJobLease | null;
  checkpoint: GrowthCheckpoint | null;
  /** Permissions granted at submission. The watchdog can never widen this set. */
  permissions: string[];
  estimatedCostCents: number;
  actualCostCents: number;
  costEntries: CostEntry[];
  result: unknown;
  lastError: string | null;
  stalled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SideEffectRecord {
  key: string; jobId: string; kind: SideEffectKind; at: string; detail: unknown;
}
export interface StructuredLog {
  at: string; level: "info" | "warn" | "error"; event: string;
  jobId: string | null; workerId: string | null; detail: Record<string, unknown>;
}
export interface SubmitJobInput {
  id: string; queue: string; type: string; idempotencyKey: string; now: string;
  businessId?: string; campaignId?: string; payload?: unknown; priority?: number;
  dependsOn?: string[]; maxAttempts?: number; estimatedCostCents?: number;
  permissions?: string[];
}
export interface ExecutionSnapshot {
  version: 1;
  queues: Record<string, number>;
  defaultConcurrency: number;
  jobs: GrowthJob[];
  sideEffects: SideEffectRecord[];
  logs: StructuredLog[];
}

const MAX_ATTEMPTS_CAP = 10;
const BACKOFF_BASE_MS = 5_000;
const BACKOFF_CAP_MS = 3_600_000;

function parseTime(now: string, field = "now"): number {
  const ms = Date.parse(now);
  if (!now || Number.isNaN(ms)) throw new GrowthExecutionError("INVALID_TIME", `${field} must be an ISO timestamp`);
  return ms;
}
function iso(ms: number): string { return new Date(ms).toISOString(); }
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value ?? null)) as T; }
function req(value: string, field: string): string {
  if (!value?.trim()) throw new GrowthExecutionError("VALIDATION", `${field} is required`);
  return value.trim();
}
function nonNegInt(value: number, field: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new GrowthExecutionError("VALIDATION", `${field} must be a non-negative integer`);
  }
  return value;
}

export class GrowthExecutionEngine {
  private jobs = new Map<string, GrowthJob>();
  private byIdempotency = new Map<string, string>();
  private sideEffects = new Map<string, SideEffectRecord>();
  private queueConcurrency = new Map<string, number>();
  private defaultConcurrency: number;
  private logEntries: StructuredLog[] = [];

  public constructor(opts: { defaultConcurrency?: number; queues?: Record<string, number> } = {}) {
    this.defaultConcurrency = Math.max(1, Math.floor(opts.defaultConcurrency ?? 2));
    for (const [name, limit] of Object.entries(opts.queues ?? {})) this.registerQueue(name, limit);
  }

  // ---- queues -------------------------------------------------------------
  public registerQueue(name: string, concurrency: number): void {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new GrowthExecutionError("VALIDATION", "queue concurrency must be an integer >= 1");
    }
    this.queueConcurrency.set(req(name, "queue"), concurrency);
  }
  public listQueues(): { name: string; concurrency: number; pending: number; leased: number }[] {
    const names = new Set([...this.queueConcurrency.keys(), ...[...this.jobs.values()].map((j) => j.queue)]);
    return [...names].sort().map((name) => ({
      name,
      concurrency: this.queueConcurrency.get(name) ?? this.defaultConcurrency,
      pending: [...this.jobs.values()].filter((j) => j.queue === name && j.status === "pending").length,
      leased: [...this.jobs.values()].filter((j) => j.queue === name && j.status === "leased").length,
    }));
  }

  // ---- submission / dependency graph ---------------------------------------
  /** Duplicate idempotencyKey returns the original job, never a second job. */
  public submit(input: SubmitJobInput): { job: GrowthJob; deduplicated: boolean } {
    const id = req(input.id, "id");
    const key = req(input.idempotencyKey, "idempotencyKey");
    parseTime(input.now);
    const existingId = this.byIdempotency.get(key);
    if (existingId) {
      const original = this.jobs.get(existingId)!;
      this.log(input.now, "info", "job.submission_deduplicated", original.id, null, { idempotencyKey: key });
      return { job: clone(original), deduplicated: true };
    }
    if (this.jobs.has(id)) throw new GrowthExecutionError("JOB_ID_CONFLICT", `job id already exists: ${id}`);
    const dependsOn = [...new Set((input.dependsOn ?? []).map((d) => req(d, "dependsOn")))];
    if (dependsOn.includes(id)) throw new GrowthExecutionError("DEPENDENCY_CYCLE", `job ${id} depends on itself`);
    this.assertAcyclic(id, dependsOn);
    const maxAttempts = input.maxAttempts ?? 3;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > MAX_ATTEMPTS_CAP) {
      throw new GrowthExecutionError("VALIDATION", `maxAttempts must be 1..${MAX_ATTEMPTS_CAP} (bounded retries)`);
    }
    const job: GrowthJob = {
      id, queue: req(input.queue, "queue"), type: req(input.type, "type"),
      businessId: input.businessId?.trim() || null,
      campaignId: input.campaignId?.trim() || null,
      payload: clone(input.payload ?? null),
      priority: Number.isFinite(input.priority) ? Math.floor(input.priority!) : 0,
      dependsOn, idempotencyKey: key, status: "pending", attempts: 0, maxAttempts,
      nextAttemptAt: null, lease: null, checkpoint: null,
      permissions: [...new Set(input.permissions ?? [])].sort(),
      estimatedCostCents: nonNegInt(input.estimatedCostCents ?? 0, "estimatedCostCents"),
      actualCostCents: 0, costEntries: [], result: null, lastError: null, stalled: false,
      createdAt: iso(parseTime(input.now)), updatedAt: iso(parseTime(input.now)),
    };
    this.jobs.set(id, job);
    this.byIdempotency.set(key, id);
    this.log(input.now, "info", "job.submitted", id, null, { queue: job.queue, type: job.type, dependsOn });
    return { job: clone(job), deduplicated: false };
  }

  public addDependency(jobId: string, dependsOnId: string, now: string): GrowthJob {
    const job = this.mustGet(jobId);
    parseTime(now);
    if (job.status !== "pending") throw new GrowthExecutionError("JOB_NOT_PENDING", "dependencies only change while pending");
    if (jobId === dependsOnId) throw new GrowthExecutionError("DEPENDENCY_CYCLE", `job ${jobId} depends on itself`);
    this.assertAcyclic(jobId, [...job.dependsOn, dependsOnId]);
    if (!job.dependsOn.includes(dependsOnId)) job.dependsOn.push(dependsOnId);
    job.updatedAt = iso(parseTime(now));
    return clone(job);
  }

  /** DFS over the graph including not-yet-submitted (forward) references. */
  private assertAcyclic(startId: string, startDeps: string[]): void {
    const depsOf = (id: string): string[] =>
      id === startId ? startDeps : (this.jobs.get(id)?.dependsOn ?? []);
    const visiting = new Set<string>();
    const done = new Set<string>();
    const visit = (id: string, path: string[]): void => {
      if (done.has(id)) return;
      if (visiting.has(id)) {
        throw new GrowthExecutionError("DEPENDENCY_CYCLE", `dependency cycle: ${[...path, id].join(" -> ")}`);
      }
      visiting.add(id);
      for (const dep of depsOf(id)) visit(dep, [...path, id]);
      visiting.delete(id);
      done.add(id);
    };
    visit(startId, []);
  }

  private dependenciesMet(job: GrowthJob): boolean {
    return job.dependsOn.every((d) => this.jobs.get(d)?.status === "completed");
  }

  // ---- leasing / heartbeat / checkpoint ------------------------------------
  /**
   * Lease the highest-priority runnable job (deps completed, backoff elapsed,
   * queue concurrency not exhausted). `gate` returns a block reason (e.g. an
   * automation pause) or null; blocked jobs are skipped, never leased.
   */
  public leaseNext(opts: {
    workerId: string; now: string; queue?: string; leaseMs?: number;
    gate?: (job: GrowthJob) => string | null;
  }): GrowthJob | null {
    const workerId = req(opts.workerId, "workerId");
    const nowMs = parseTime(opts.now);
    const candidates = [...this.jobs.values()]
      .filter((j) => j.status === "pending"
        && (opts.queue === undefined || j.queue === opts.queue)
        && (j.nextAttemptAt === null || parseTime(j.nextAttemptAt) <= nowMs)
        && this.dependenciesMet(j))
      .sort((a, b) => b.priority - a.priority
        || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    for (const job of candidates) {
      const limit = this.queueConcurrency.get(job.queue) ?? this.defaultConcurrency;
      const leasedInQueue = [...this.jobs.values()]
        .filter((j) => j.queue === job.queue && j.status === "leased").length;
      if (leasedInQueue >= limit) continue;
      const blocked = opts.gate?.(clone(job)) ?? null;
      if (blocked) {
        this.log(opts.now, "warn", "job.lease_blocked", job.id, workerId, { reason: blocked });
        continue;
      }
      return this.grantLease(job, workerId, nowMs, opts.leaseMs ?? 60_000);
    }
    return null;
  }

  private grantLease(job: GrowthJob, workerId: string, nowMs: number, leaseMs: number): GrowthJob {
    if (!Number.isFinite(leaseMs) || leaseMs <= 0) {
      throw new GrowthExecutionError("VALIDATION", "leaseMs must be positive");
    }
    job.status = "leased";
    job.attempts += 1;
    job.stalled = false;
    job.lease = {
      workerId, leasedAt: iso(nowMs), heartbeatAt: iso(nowMs), expiresAt: iso(nowMs + leaseMs),
    };
    job.updatedAt = iso(nowMs);
    this.log(iso(nowMs), "info", "job.leased", job.id, workerId, {
      attempt: job.attempts, resumeFromStep: job.checkpoint?.step ?? null,
    });
    return clone(job);
  }

  private mustHoldLease(jobId: string, workerId: string, now: string): GrowthJob {
    const job = this.mustGet(jobId);
    if (job.status !== "leased" || job.lease?.workerId !== workerId) {
      throw new GrowthExecutionError("LEASE_NOT_HELD", `job ${jobId} is not leased by ${workerId}`);
    }
    if (parseTime(job.lease.expiresAt) <= parseTime(now)) {
      throw new GrowthExecutionError("LEASE_EXPIRED", `lease for job ${jobId} expired at ${job.lease.expiresAt}`);
    }
    return job;
  }

  public heartbeat(jobId: string, workerId: string, now: string, leaseMs = 60_000): GrowthJob {
    const job = this.mustHoldLease(jobId, workerId, now);
    job.lease!.heartbeatAt = iso(parseTime(now));
    job.lease!.expiresAt = iso(parseTime(now) + leaseMs);
    job.stalled = false;
    job.updatedAt = iso(parseTime(now));
    return clone(job);
  }

  /** Monotonic checkpoints: a resumed worker continues after `step`, not from 0. */
  public checkpoint(jobId: string, workerId: string, step: number, data: unknown, now: string): GrowthJob {
    const job = this.mustHoldLease(jobId, workerId, now);
    if (!Number.isInteger(step) || step < 0) throw new GrowthExecutionError("VALIDATION", "step must be an integer >= 0");
    if (job.checkpoint && step <= job.checkpoint.step) {
      throw new GrowthExecutionError("CHECKPOINT_REGRESSION", `checkpoint step ${step} <= current ${job.checkpoint.step}`);
    }
    job.checkpoint = { step, data: clone(data ?? null), at: iso(parseTime(now)) };
    job.lease!.heartbeatAt = iso(parseTime(now));
    job.updatedAt = iso(parseTime(now));
    this.log(now, "info", "job.checkpoint", jobId, workerId, { step });
    return clone(job);
  }

  public resumePoint(jobId: string): GrowthCheckpoint | null {
    return clone(this.mustGet(jobId).checkpoint);
  }

  // ---- completion / failure / DLQ / cancellation ---------------------------
  public complete(jobId: string, workerId: string, now: string,
    opts: { result?: unknown; actualCostCents?: number } = {}): GrowthJob {
    const job = this.mustHoldLease(jobId, workerId, now);
    if (opts.actualCostCents !== undefined) {
      this.addCost(job, "completion", nonNegInt(opts.actualCostCents, "actualCostCents"), now);
    }
    job.status = "completed";
    job.result = clone(opts.result ?? null);
    job.lease = null;
    job.updatedAt = iso(parseTime(now));
    this.log(now, "info", "job.completed", jobId, workerId, { actualCostCents: job.actualCostCents });
    return clone(job);
  }

  /** Bounded retries with exponential backoff; exhaustion/non-retryable -> DLQ. */
  public fail(jobId: string, workerId: string, now: string,
    opts: { error: string; retryable?: boolean } = { error: "failed" }):
    { job: GrowthJob; retryScheduled: boolean; nextAttemptAt: string | null } {
    const job = this.mustHoldLease(jobId, workerId, now);
    job.lastError = String(opts.error).slice(0, 1000);
    job.lease = null;
    job.updatedAt = iso(parseTime(now));
    const willRetry = (opts.retryable ?? true) && job.attempts < job.maxAttempts;
    if (willRetry) {
      const backoff = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** (job.attempts - 1));
      job.status = "pending";
      job.nextAttemptAt = iso(parseTime(now) + backoff);
      this.log(now, "warn", "job.retry_scheduled", jobId, workerId,
        { attempt: job.attempts, maxAttempts: job.maxAttempts, nextAttemptAt: job.nextAttemptAt });
      return { job: clone(job), retryScheduled: true, nextAttemptAt: job.nextAttemptAt };
    }
    job.status = "dead_letter";
    job.nextAttemptAt = null;
    this.log(now, "error", "job.dead_letter", jobId, workerId,
      { attempt: job.attempts, maxAttempts: job.maxAttempts, error: job.lastError });
    return { job: clone(job), retryScheduled: false, nextAttemptAt: null };
  }

  public listDeadLetter(): GrowthJob[] {
    return [...this.jobs.values()].filter((j) => j.status === "dead_letter").map((j) => clone(j));
  }

  public cancel(jobId: string, now: string, reason = "cancelled"): GrowthJob {
    const job = this.mustGet(jobId);
    parseTime(now);
    if (job.status === "completed" || job.status === "dead_letter") {
      throw new GrowthExecutionError("JOB_TERMINAL", `cannot cancel ${job.status} job ${jobId}`);
    }
    job.status = "cancelled";
    job.lease = null;
    job.lastError = reason.slice(0, 500);
    job.updatedAt = iso(parseTime(now));
    this.log(now, "warn", "job.cancelled", jobId, null, { reason: job.lastError });
    return clone(job);
  }

  // ---- side-effect ledger (exactly-once guard on retry) --------------------
  /**
   * Record a side effect (email/purchase/publication/order) under a stable key.
   * A retry that replays the same key gets `recorded:false` and must not repeat
   * the effect. Keys survive snapshot/restore, so restarts cannot re-send.
   */
  public recordSideEffect(input: {
    key: string; jobId: string; kind: SideEffectKind; now: string; detail?: unknown;
  }): { recorded: boolean; record: SideEffectRecord } {
    const key = req(input.key, "key");
    this.mustGet(input.jobId);
    parseTime(input.now);
    const existing = this.sideEffects.get(key);
    if (existing) {
      this.log(input.now, "warn", "side_effect.duplicate_prevented", input.jobId, null,
        { key, kind: existing.kind });
      return { recorded: false, record: clone(existing) };
    }
    const record: SideEffectRecord = {
      key, jobId: input.jobId, kind: input.kind,
      at: iso(parseTime(input.now)), detail: clone(input.detail ?? null),
    };
    this.sideEffects.set(key, record);
    this.log(input.now, "info", "side_effect.recorded", input.jobId, null, { key, kind: input.kind });
    return { recorded: true, record: clone(record) };
  }

  public hasSideEffect(key: string): boolean { return this.sideEffects.has(key); }
  public listSideEffects(): SideEffectRecord[] { return [...this.sideEffects.values()].map((r) => clone(r)); }

  /**
   * Run `fn` only if `key` is unrecorded; a duplicate returns the prior record
   * without invoking `fn`. If `fn` throws nothing is recorded, so a bounded
   * retry may re-attempt (true exactly-once across a crash mid-effect still
   * requires the downstream provider's own idempotency key — pass `key` to it).
   */
  public async executeSideEffect<T>(input: {
    key: string; jobId: string; kind: SideEffectKind; now: string;
  }, fn: () => Promise<T>): Promise<{ executed: boolean; value: T | null; record: SideEffectRecord }> {
    const existing = this.sideEffects.get(req(input.key, "key"));
    if (existing) {
      this.log(input.now, "warn", "side_effect.duplicate_prevented", input.jobId, null, { key: input.key });
      return { executed: false, value: null, record: clone(existing) };
    }
    const value = await fn();
    const { record } = this.recordSideEffect({ ...input, detail: value ?? null });
    return { executed: true, value, record };
  }

  // ---- cost tracking ---------------------------------------------------------
  private addCost(job: GrowthJob, label: string, cents: number, now: string): void {
    job.costEntries.push({ label, cents, at: iso(parseTime(now)) });
    job.actualCostCents += cents;
  }
  public recordCost(jobId: string, label: string, cents: number, now: string): GrowthJob {
    const job = this.mustGet(jobId);
    this.addCost(job, req(label, "label"), nonNegInt(cents, "cents"), now);
    job.updatedAt = iso(parseTime(now));
    return clone(job);
  }
  public totalCostCents(): number {
    return [...this.jobs.values()].reduce((sum, j) => sum + j.actualCostCents, 0);
  }

  // ---- recovery + watchdog ---------------------------------------------------
  /** Expired leases are requeued (checkpoint/attempts kept) or DLQ'd if exhausted. */
  public recoveryScan(now: string): { requeued: string[]; deadLettered: string[] } {
    const nowMs = parseTime(now);
    const requeued: string[] = [];
    const deadLettered: string[] = [];
    for (const job of this.jobs.values()) {
      if (job.status !== "leased" || !job.lease || parseTime(job.lease.expiresAt) > nowMs) continue;
      const previousWorker = job.lease.workerId;
      job.lease = null;
      job.updatedAt = iso(nowMs);
      if (job.attempts >= job.maxAttempts) {
        job.status = "dead_letter";
        job.lastError = "lease expired on final attempt";
        deadLettered.push(job.id);
        this.log(now, "error", "job.dead_letter", job.id, previousWorker, { reason: "lease_expired_final_attempt" });
      } else {
        job.status = "pending";
        job.nextAttemptAt = null;
        requeued.push(job.id);
        this.log(now, "warn", "job.lease_recovered", job.id, previousWorker,
          { resumeFromStep: job.checkpoint?.step ?? null });
      }
    }
    return { requeued, deadLettered };
  }

  /**
   * Watchdog: detects stalls (no heartbeat within stallMs, or expired lease).
   * It may flag/requeue/cancel — it NEVER expands a job's permissions. Any
   * request to widen permissions is rejected and the set is left unchanged.
   */
  public watchdogScan(opts: {
    now: string; stallMs: number; requestedPermissions?: Record<string, string[]>;
  }): { stalled: string[] } {
    const nowMs = parseTime(opts.now);
    for (const [jobId, requested] of Object.entries(opts.requestedPermissions ?? {})) {
      this.assertNoPermissionExpansion(this.mustGet(jobId), requested, opts.now);
    }
    const stalled: string[] = [];
    for (const job of this.jobs.values()) {
      if (job.status !== "leased" || !job.lease) continue;
      const silentMs = nowMs - parseTime(job.lease.heartbeatAt);
      if (silentMs > opts.stallMs || parseTime(job.lease.expiresAt) <= nowMs) {
        job.stalled = true;
        stalled.push(job.id);
        this.log(opts.now, "warn", "watchdog.stall_detected", job.id, job.lease.workerId, { silentMs });
      }
    }
    return { stalled };
  }

  public watchdogAction(jobId: string, action: "requeue" | "cancel" | "expand_permissions",
    opts: { now: string; permissions?: string[] }): GrowthJob {
    const job = this.mustGet(jobId);
    parseTime(opts.now);
    if (action === "expand_permissions") {
      this.assertNoPermissionExpansion(job, opts.permissions ?? [], opts.now);
      // Even a no-op expansion request is outside watchdog authority.
      throw new GrowthExecutionError("WATCHDOG_PERMISSION_EXPANSION_FORBIDDEN",
        "watchdog cannot grant or expand permissions");
    }
    if (action === "requeue") {
      if (job.status !== "leased") throw new GrowthExecutionError("JOB_NOT_LEASED", `job ${jobId} is not leased`);
      job.status = "pending";
      job.lease = null;
      job.nextAttemptAt = null;
      job.updatedAt = iso(parseTime(opts.now));
      this.log(opts.now, "warn", "watchdog.requeued", jobId, null, {});
      return clone(job);
    }
    return this.cancel(jobId, opts.now, "cancelled by watchdog");
  }

  private assertNoPermissionExpansion(job: GrowthJob, requested: string[], now: string): void {
    const extra = requested.filter((p) => !job.permissions.includes(p));
    if (extra.length > 0) {
      this.log(now, "error", "watchdog.permission_expansion_rejected", job.id, null, { extra });
      throw new GrowthExecutionError("WATCHDOG_PERMISSION_EXPANSION_FORBIDDEN",
        `watchdog cannot expand permissions of ${job.id}: ${extra.join(", ")}`);
    }
  }

  // ---- accessors / logs / snapshot -------------------------------------------
  public getJob(jobId: string): GrowthJob { return clone(this.mustGet(jobId)); }
  public listJobs(filter: { queue?: string; status?: GrowthJobStatus } = {}): GrowthJob[] {
    return [...this.jobs.values()]
      .filter((j) => (filter.queue === undefined || j.queue === filter.queue)
        && (filter.status === undefined || j.status === filter.status))
      .map((j) => clone(j));
  }
  public logs(): StructuredLog[] { return clone(this.logEntries); }

  private mustGet(jobId: string): GrowthJob {
    const job = this.jobs.get(jobId);
    if (!job) throw new GrowthExecutionError("JOB_NOT_FOUND", `job not found: ${jobId}`);
    return job;
  }
  private log(at: string, level: StructuredLog["level"], event: string,
    jobId: string | null, workerId: string | null, detail: Record<string, unknown>): void {
    this.logEntries.push({ at: iso(parseTime(at)), level, event, jobId, workerId, detail: clone(detail) });
  }

  /** JSON-serializable snapshot; restore() rebuilds identical state after restart. */
  public snapshot(): ExecutionSnapshot {
    return clone({
      version: 1,
      queues: Object.fromEntries(this.queueConcurrency),
      defaultConcurrency: this.defaultConcurrency,
      jobs: [...this.jobs.values()],
      sideEffects: [...this.sideEffects.values()],
      logs: this.logEntries,
    });
  }
  public static restore(snapshot: ExecutionSnapshot): GrowthExecutionEngine {
    if (snapshot?.version !== 1) {
      throw new GrowthExecutionError("SNAPSHOT_VERSION", "unsupported execution snapshot version");
    }
    const engine = new GrowthExecutionEngine({
      defaultConcurrency: snapshot.defaultConcurrency, queues: snapshot.queues,
    });
    for (const job of clone(snapshot.jobs)) {
      engine.jobs.set(job.id, job);
      engine.byIdempotency.set(job.idempotencyKey, job.id);
    }
    for (const record of clone(snapshot.sideEffects)) engine.sideEffects.set(record.key, record);
    engine.logEntries = clone(snapshot.logs);
    return engine;
  }
}
