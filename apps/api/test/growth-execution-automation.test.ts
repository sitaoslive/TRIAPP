import { describe, expect, it } from "vitest";
import {
  GrowthExecutionEngine, GrowthExecutionError,
} from "../src/modules/growth/execution.js";
import {
  GrowthAutomationControls, GrowthAutomationError, GROWTH_TRADING_CONTROLS_INDEPENDENT,
  type GrowthActor,
} from "../src/modules/growth/automation.js";
import { QuantEmergencyControls } from "../src/modules/quant/emergency.js";

const T0 = "2026-12-20T10:00:00.000Z";
const at = (seconds: number) => new Date(Date.parse(T0) + seconds * 1000).toISOString();
const owner: GrowthActor = { kind: "owner", id: "owner-1" };
const ai: GrowthActor = { kind: "ai", id: "agent-1" };
const system: GrowthActor = { kind: "system", id: "nexus" };

function submit(engine: GrowthExecutionEngine, id: string, extra: Record<string, unknown> = {}) {
  return engine.submit({
    id, queue: "growth", type: "growth.task", idempotencyKey: `key-${id}`, now: T0, ...extra,
  } as Parameters<GrowthExecutionEngine["submit"]>[0]);
}

describe("G3 execution: queues, dependencies, priority, concurrency", () => {
  it("rejects dependency cycles (self, forward-reference, and addDependency)", () => {
    const e = new GrowthExecutionEngine();
    expect(() => submit(e, "self", { dependsOn: ["self"] }))
      .toThrowError(expect.objectContaining({ code: "DEPENDENCY_CYCLE" }));
    submit(e, "a", { dependsOn: ["b"] }); // forward reference allowed
    expect(() => submit(e, "b", { dependsOn: ["a"] }))
      .toThrowError(expect.objectContaining({ code: "DEPENDENCY_CYCLE" }));
    submit(e, "c");
    submit(e, "d", { dependsOn: ["c"] });
    expect(() => e.addDependency("c", "d", T0))
      .toThrowError(expect.objectContaining({ code: "DEPENDENCY_CYCLE" }));
  });

  it("leases only after dependencies complete, highest priority first", () => {
    const e = new GrowthExecutionEngine({ defaultConcurrency: 5 });
    submit(e, "low", { priority: 1 });
    submit(e, "high", { priority: 9 });
    submit(e, "child", { priority: 99, dependsOn: ["high"] });
    expect(e.leaseNext({ workerId: "w1", now: T0 })?.id).toBe("high");
    expect(e.leaseNext({ workerId: "w1", now: T0 })?.id).toBe("low"); // child still blocked
    e.complete("high", "w1", at(10));
    expect(e.leaseNext({ workerId: "w2", now: at(11) })?.id).toBe("child");
  });

  it("enforces per-queue concurrency limits", () => {
    const e = new GrowthExecutionEngine({ queues: { growth: 1 } });
    submit(e, "j1"); submit(e, "j2");
    expect(e.leaseNext({ workerId: "w1", now: T0 })?.id).toBe("j1");
    expect(e.leaseNext({ workerId: "w2", now: T0 })).toBeNull();
    expect(e.listQueues()).toEqual([{ name: "growth", concurrency: 1, pending: 1, leased: 1 }]);
    e.complete("j1", "w1", at(5));
    expect(e.leaseNext({ workerId: "w2", now: at(6) })?.id).toBe("j2");
  });

  it("duplicate idempotency submission returns the original job", () => {
    const e = new GrowthExecutionEngine();
    const first = submit(e, "j1", { payload: { n: 1 } });
    const dup = e.submit({
      id: "j-other", queue: "growth", type: "growth.task",
      idempotencyKey: "key-j1", now: at(1), payload: { n: 2 },
    });
    expect(first.deduplicated).toBe(false);
    expect(dup.deduplicated).toBe(true);
    expect(dup.job.id).toBe("j1");
    expect(e.listJobs()).toHaveLength(1);
  });
});

describe("G3 execution: leases, heartbeats, checkpoints, recovery", () => {
  it("heartbeat extends the lease; non-holder and expired holder are rejected", () => {
    const e = new GrowthExecutionEngine();
    submit(e, "j1");
    e.leaseNext({ workerId: "w1", now: T0, leaseMs: 60_000 });
    expect(() => e.heartbeat("j1", "w2", at(10)))
      .toThrowError(expect.objectContaining({ code: "LEASE_NOT_HELD" }));
    const beat = e.heartbeat("j1", "w1", at(50), 60_000);
    expect(beat.lease?.expiresAt).toBe(at(110));
    expect(() => e.complete("j1", "w1", at(111)))
      .toThrowError(expect.objectContaining({ code: "LEASE_EXPIRED" }));
  });

  it("checkpoint resume: interruption + lease-expiry recovery keeps the checkpoint", () => {
    const e = new GrowthExecutionEngine();
    submit(e, "j1", { maxAttempts: 3 });
    e.leaseNext({ workerId: "w1", now: T0, leaseMs: 60_000 });
    e.checkpoint("j1", "w1", 2, { cursor: "page-2" }, at(10));
    expect(() => e.checkpoint("j1", "w1", 2, {}, at(11)))
      .toThrowError(expect.objectContaining({ code: "CHECKPOINT_REGRESSION" }));
    // Worker dies; lease expires; recovery scan requeues with checkpoint intact.
    expect(e.recoveryScan(at(61))).toEqual({ requeued: ["j1"], deadLettered: [] });
    const resumed = e.leaseNext({ workerId: "w2", now: at(62) });
    expect(resumed?.attempts).toBe(2);
    expect(resumed?.checkpoint).toEqual({ step: 2, data: { cursor: "page-2" }, at: at(10) });
    expect(e.resumePoint("j1")?.step).toBe(2);
  });

  it("lease expiry on the final attempt dead-letters instead of requeueing forever", () => {
    const e = new GrowthExecutionEngine();
    submit(e, "j1", { maxAttempts: 1 });
    e.leaseNext({ workerId: "w1", now: T0, leaseMs: 1_000 });
    expect(e.recoveryScan(at(2))).toEqual({ requeued: [], deadLettered: ["j1"] });
    expect(e.listDeadLetter().map((j) => j.id)).toEqual(["j1"]);
  });
});

describe("G3 execution: retries, DLQ, cancellation, cost, logs", () => {
  it("bounded retries with backoff, then DLQ after exhaustion", () => {
    const e = new GrowthExecutionEngine();
    submit(e, "j1", { maxAttempts: 2 });
    e.leaseNext({ workerId: "w1", now: T0 });
    const first = e.fail("j1", "w1", at(1), { error: "boom" });
    expect(first.retryScheduled).toBe(true);
    expect(first.nextAttemptAt).toBe(at(6)); // 5s base backoff
    expect(e.leaseNext({ workerId: "w1", now: at(5) })).toBeNull(); // backoff not elapsed
    e.leaseNext({ workerId: "w1", now: at(6) });
    const second = e.fail("j1", "w1", at(7), { error: "boom again" });
    expect(second.retryScheduled).toBe(false);
    expect(second.job.status).toBe("dead_letter");
    expect(e.listDeadLetter()).toHaveLength(1);
    expect(() => submit(e, "j2", { maxAttempts: 99 }))
      .toThrowError(expect.objectContaining({ code: "VALIDATION" }));
  });

  it("non-retryable failure goes straight to DLQ; cancellation is terminal-safe", () => {
    const e = new GrowthExecutionEngine();
    submit(e, "j1"); submit(e, "j2"); submit(e, "j3");
    e.leaseNext({ workerId: "w1", now: T0 });
    expect(e.fail("j1", "w1", at(1), { error: "bad input", retryable: false }).job.status)
      .toBe("dead_letter");
    expect(e.cancel("j2", at(1), "owner stop").status).toBe("cancelled");
    e.leaseNext({ workerId: "w1", now: at(2) });
    e.complete("j3", "w1", at(3));
    expect(() => e.cancel("j3", at(4)))
      .toThrowError(expect.objectContaining({ code: "JOB_TERMINAL" }));
  });

  it("tracks cost per job and emits structured logs", () => {
    const e = new GrowthExecutionEngine();
    submit(e, "j1", { estimatedCostCents: 100 });
    e.leaseNext({ workerId: "w1", now: T0 });
    e.recordCost("j1", "model", 30, at(1));
    const done = e.complete("j1", "w1", at(2), { result: { ok: true }, actualCostCents: 12 });
    expect(done.actualCostCents).toBe(42);
    expect(done.costEntries.map((c) => c.label)).toEqual(["model", "completion"]);
    expect(e.totalCostCents()).toBe(42);
    expect(e.logs().map((l) => l.event)).toContain("job.completed");
    expect(e.logs()[0]).toMatchObject({ level: "info", event: "job.submitted", jobId: "j1" });
  });
});

describe("G3 execution: side-effect ledger", () => {
  it("duplicate side-effect is prevented across retries (email/purchase/publication/order)", async () => {
    const e = new GrowthExecutionEngine();
    submit(e, "j1");
    let sends = 0;
    const send = async () => { sends += 1; return { messageId: "m-1" }; };
    const first = await e.executeSideEffect(
      { key: "email:welcome:lead-1", jobId: "j1", kind: "email", now: T0 }, send);
    const retry = await e.executeSideEffect(
      { key: "email:welcome:lead-1", jobId: "j1", kind: "email", now: at(60) }, send);
    expect(first.executed).toBe(true);
    expect(retry.executed).toBe(false);
    expect(sends).toBe(1);
    for (const kind of ["purchase", "publication", "order"] as const) {
      expect(e.recordSideEffect({ key: `${kind}:1`, jobId: "j1", kind, now: T0 }).recorded).toBe(true);
      expect(e.recordSideEffect({ key: `${kind}:1`, jobId: "j1", kind, now: at(1) }).recorded).toBe(false);
    }
    expect(e.listSideEffects()).toHaveLength(4);
  });

  it("a throwing side effect records nothing, so a bounded retry may re-attempt", async () => {
    const e = new GrowthExecutionEngine();
    submit(e, "j1");
    await expect(e.executeSideEffect(
      { key: "order:9", jobId: "j1", kind: "order", now: T0 },
      async () => { throw new Error("provider down"); },
    )).rejects.toThrow("provider down");
    expect(e.hasSideEffect("order:9")).toBe(false);
  });
});

describe("G3 execution: watchdog + snapshot/restore", () => {
  it("watchdog detects stalls but permission expansion is rejected, set unchanged", () => {
    const e = new GrowthExecutionEngine();
    submit(e, "j1", { permissions: ["research"] });
    e.leaseNext({ workerId: "w1", now: T0, leaseMs: 600_000 });
    expect(e.watchdogScan({ now: at(120), stallMs: 60_000 }).stalled).toEqual(["j1"]);
    expect(e.getJob("j1").stalled).toBe(true);
    expect(() => e.watchdogScan({
      now: at(121), stallMs: 60_000, requestedPermissions: { j1: ["research", "publish"] },
    })).toThrowError(expect.objectContaining({ code: "WATCHDOG_PERMISSION_EXPANSION_FORBIDDEN" }));
    expect(() => e.watchdogAction("j1", "expand_permissions", { now: at(122), permissions: ["publish"] }))
      .toThrowError(GrowthExecutionError);
    expect(e.getJob("j1").permissions).toEqual(["research"]);
    expect(e.watchdogAction("j1", "requeue", { now: at(123) }).status).toBe("pending");
  });

  it("snapshot/restore preserves jobs, checkpoints, ledger and idempotency across restart", async () => {
    const e = new GrowthExecutionEngine({ queues: { growth: 3 } });
    submit(e, "j1");
    e.leaseNext({ workerId: "w1", now: T0, leaseMs: 60_000 });
    e.checkpoint("j1", "w1", 1, { done: ["a"] }, at(5));
    e.recordSideEffect({ key: "email:1", jobId: "j1", kind: "email", now: at(6) });
    const restored = GrowthExecutionEngine.restore(
      JSON.parse(JSON.stringify(e.snapshot())) as ReturnType<GrowthExecutionEngine["snapshot"]>);
    expect(restored.resumePoint("j1")?.step).toBe(1);
    expect(restored.hasSideEffect("email:1")).toBe(true);
    expect(submit(restored, "j1-copy", { idempotencyKey: "key-j1" }).deduplicated).toBe(true);
    expect(restored.recoveryScan(at(61)).requeued).toEqual(["j1"]);
    expect(() => GrowthExecutionEngine.restore({ version: 2 } as never))
      .toThrowError(expect.objectContaining({ code: "SNAPSHOT_VERSION" }));
  });
});

describe("G3 automation: modes and autonomy", () => {
  it("defaults to supervised; external needs approval; spend blocked at 0 limit", () => {
    const c = new GrowthAutomationControls();
    expect(c.effectiveMode()).toBe("supervised");
    expect(c.canPerform("research").allowed).toBe(true);
    expect(c.canPerform("prepare").allowed).toBe(true);
    expect(c.canPerform("external").allowed).toBe(false);
    expect(c.canPerform("external", { approved: true }).allowed).toBe(true);
    expect(c.canPerform("spend", { approved: true }).allowed).toBe(false);
    expect(c.getLimits()).toEqual({ dailyActionLimit: 0, dailySpendLimitCents: 0 });
  });

  it("autonomy increase by AI/system is rejected; owner may increase; AI may decrease", () => {
    const c = new GrowthAutomationControls();
    expect(() => c.setMode("controlled", ai, T0))
      .toThrowError(expect.objectContaining({ code: "AUTONOMY_INCREASE_FORBIDDEN" }));
    expect(() => c.setMode("controlled", system, T0)).toThrowError(GrowthAutomationError);
    expect(c.effectiveMode()).toBe("supervised");
    expect(c.setMode("controlled", owner, T0)).toBe("controlled");
    expect(c.setMode("research", ai, at(1))).toBe("research"); // fail-safe decrease
    expect(c.canPerform("external", { approved: true }).allowed).toBe(false);
    expect(c.auditLog().map((a) => a.event)).toContain("mode.increase_rejected");
  });

  it("controlled mode still requires a live, unrevoked permission grant", () => {
    const c = new GrowthAutomationControls();
    c.setMode("controlled", owner, T0);
    expect(c.canPerform("external", { now: T0 }).allowed).toBe(false);
    expect(() => c.grantPermission({ id: "p1", action: "external" }, ai, T0))
      .toThrowError(expect.objectContaining({ code: "PERMISSION_GRANT_FORBIDDEN" }));
    c.grantPermission({ id: "p1", action: "external", expiresAt: at(3600) }, owner, T0);
    expect(c.canPerform("external", { now: at(10) }).allowed).toBe(true);
    expect(c.canPerform("external", { now: at(7200) }).allowed).toBe(false); // expired
    c.revokePermission("p1", ai, at(20)); // revocation is fail-safe
    expect(c.hasPermission("external", at(21))).toBe(false);
  });
});

describe("G3 automation: pause, emergency, limits, worker cancel", () => {
  it("paused scope blocks jobs via the execution gate; other businesses still run", () => {
    const c = new GrowthAutomationControls();
    const e = new GrowthExecutionEngine({ defaultConcurrency: 5 });
    submit(e, "biz-a-job", { businessId: "biz-a" });
    submit(e, "biz-b-job", { businessId: "biz-b", priority: -1 });
    c.pause("business", "biz-a", "owner review", owner, T0);
    expect(e.leaseNext({ workerId: "w1", now: T0, gate: c.jobGate("w1") })?.id).toBe("biz-b-job");
    expect(() => c.assertNotPaused({ businessId: "biz-a" }))
      .toThrowError(expect.objectContaining({ code: "PAUSED" }));
    c.pause("campaign", "camp-1", "bad creative", ai, T0); // pausing is fail-safe
    expect(c.isPaused({ campaignId: "camp-1" })).toBe(true);
    expect(() => c.resume("campaign", "camp-1", ai, at(1)))
      .toThrowError(expect.objectContaining({ code: "PAUSE_OVERRIDE_FORBIDDEN" }));
    expect(c.resume("campaign", "camp-1", owner, at(2))).toBe(true);
  });

  it("cancelled worker gets no jobs; only owner reinstates", () => {
    const c = new GrowthAutomationControls();
    const e = new GrowthExecutionEngine();
    submit(e, "j1");
    c.cancelWorker("w-bad", system, T0);
    expect(e.leaseNext({ workerId: "w-bad", now: T0, gate: c.jobGate("w-bad") })).toBeNull();
    expect(() => c.reinstateWorker("w-bad", ai, at(1))).toThrowError(GrowthAutomationError);
    c.reinstateWorker("w-bad", owner, at(2));
    expect(e.leaseNext({ workerId: "w-bad", now: at(3), gate: c.jobGate("w-bad") })?.id).toBe("j1");
  });

  it("limits: 0 default blocks actions/spend; raising needs owner; daily counters enforce", () => {
    const c = new GrowthAutomationControls();
    expect(() => c.recordAction(T0))
      .toThrowError(expect.objectContaining({ code: "DAILY_ACTION_LIMIT" }));
    expect(() => c.setLimits({ dailyActionLimit: 2, dailySpendLimitCents: 100 }, ai, T0))
      .toThrowError(expect.objectContaining({ code: "LIMIT_RAISE_FORBIDDEN" }));
    c.setLimits({ dailyActionLimit: 2, dailySpendLimitCents: 100 }, owner, T0);
    expect(c.recordAction(T0, { spendCents: 60 })).toEqual({ actionsToday: 1, spendCentsToday: 60 });
    expect(() => c.recordAction(at(1), { spendCents: 41 }))
      .toThrowError(expect.objectContaining({ code: "DAILY_SPEND_LIMIT" }));
    c.recordAction(at(2), { spendCents: 40 });
    expect(() => c.recordAction(at(3)))
      .toThrowError(expect.objectContaining({ code: "DAILY_ACTION_LIMIT" }));
    // Next UTC day resets.
    expect(c.recordAction("2026-12-21T00:00:01.000Z").actionsToday).toBe(1);
  });

  it("emergency snapshot/restore: halt survives restart and AI resume is rejected", () => {
    const c = new GrowthAutomationControls();
    c.emergencyStop("incident", system, T0);
    const restored = GrowthAutomationControls.restore(
      JSON.parse(JSON.stringify(c.snapshot())) as ReturnType<GrowthAutomationControls["snapshot"]>);
    expect(restored.isEmergencyActive()).toBe(true);
    expect(restored.isPaused({ businessId: "any" })).toBe(true);
    expect(() => restored.resume("global", "*", ai, at(10)))
      .toThrowError(expect.objectContaining({ code: "PAUSE_OVERRIDE_FORBIDDEN" }));
    expect(() => restored.resume("global", "*", system, at(10))).toThrowError(GrowthAutomationError);
    expect(restored.isEmergencyActive()).toBe(true);
    expect(restored.resume("global", "*", owner, at(11))).toBe(true);
    expect(restored.isEmergencyActive()).toBe(false);
    expect(restored.auditLog().map((a) => a.event)).toContain("pause.resume_rejected");
  });

  it("trading controls are independent: growth pause != quant kill, and vice versa", () => {
    expect(GROWTH_TRADING_CONTROLS_INDEPENDENT).toBe(true);
    const growth = new GrowthAutomationControls();
    const quant = new QuantEmergencyControls();
    const record = growth.emergencyStop("growth incident", owner, T0);
    expect(record.affectsTradingControls).toBe(false);
    expect(quant.isHalted("acct-1", "strat-1")).toBe(false); // trading untouched
    growth.resume("global", "*", owner, at(1));
    quant.kill("global", "*", "trading incident", { kind: "owner", id: "owner-1" }, new Date(T0));
    expect(quant.isHalted("acct-1", "strat-1")).toBe(true);
    expect(growth.isPaused()).toBe(false); // growth untouched
    expect(growth.isEmergencyActive()).toBe(false);
  });
});

describe("G3 automation: schedules", () => {
  it("daily/weekly/monthly next-run computation (UTC, caller time)", () => {
    const c = new GrowthAutomationControls();
    const daily = c.defineSchedule({
      id: "d", cadence: "daily", timeUtc: "09:00",
      steps: [{ id: "s", kind: "deterministic", description: "scan" }],
    }, owner, T0);
    expect(c.nextRunAt(daily, "2026-12-20T08:00:00.000Z")).toBe("2026-12-20T09:00:00.000Z");
    expect(c.nextRunAt(daily, "2026-12-20T09:00:00.000Z")).toBe("2026-12-21T09:00:00.000Z");
    const weekly = c.defineSchedule({
      id: "w", cadence: "weekly", timeUtc: "09:00", weekday: 1, // Monday
      steps: [{ id: "s", kind: "deterministic", description: "review" }],
    }, owner, T0);
    // 2026-12-20 is a Sunday; next Monday 09:00 is 2026-12-21.
    expect(c.nextRunAt(weekly, T0)).toBe("2026-12-21T09:00:00.000Z");
    const monthly = c.defineSchedule({
      id: "m", cadence: "monthly", timeUtc: "09:00", dayOfMonth: 1,
      steps: [{ id: "s", kind: "deterministic", description: "report" }],
    }, owner, T0);
    expect(c.nextRunAt(monthly, T0)).toBe("2027-01-01T09:00:00.000Z");
    expect(() => c.defineSchedule({
      id: "bad", cadence: "monthly", timeUtc: "09:00", dayOfMonth: 31,
      steps: [{ id: "s", kind: "deterministic", description: "x" }],
    }, owner, T0)).toThrowError(expect.objectContaining({ code: "VALIDATION" }));
  });

  it("deterministic-first ordering, model steps flagged, external blocked without permission", () => {
    const c = new GrowthAutomationControls();
    const schedule = c.defineSchedule({
      id: "pipe", cadence: "daily", timeUtc: "09:00", businessId: "biz-a",
      steps: [
        { id: "publish", kind: "external", description: "post" },
        { id: "draft", kind: "model", description: "write draft" },
        { id: "collect", kind: "deterministic", description: "collect metrics" },
      ],
    }, owner, T0);
    expect(schedule.steps.map((s) => s.id)).toEqual(["collect", "draft", "publish"]);
    expect(schedule.steps[1]).toMatchObject({ modelCall: true, requiresPermission: false });
    expect(schedule.steps[2]).toMatchObject({ modelCall: false, requiresPermission: true });

    const due = c.dueSchedules("2026-12-20T08:00:00.000Z", "2026-12-20T09:30:00.000Z");
    expect(due).toHaveLength(1);
    expect(due[0]!.runnableSteps.map((s) => s.id)).toEqual(["collect", "draft"]);
    expect(due[0]!.blockedExternalSteps.map((s) => s.id)).toEqual(["publish"]);

    c.grantPermission({ id: "p-ext", action: "external", businessId: "biz-a" }, owner, T0);
    const permitted = c.dueSchedules("2026-12-20T08:00:00.000Z", "2026-12-20T09:30:00.000Z");
    expect(permitted[0]!.blockedExternalSteps).toEqual([]);
    expect(permitted[0]!.runnableSteps).toHaveLength(3);

    // Paused business yields no scheduled work; schedules persist via snapshot.
    c.pause("business", "biz-a", "hold", owner, T0);
    expect(c.dueSchedules("2026-12-20T08:00:00.000Z", "2026-12-20T09:30:00.000Z")).toEqual([]);
    const restored = GrowthAutomationControls.restore(
      JSON.parse(JSON.stringify(c.snapshot())) as ReturnType<GrowthAutomationControls["snapshot"]>);
    expect(restored.listSchedules().map((s) => s.id)).toEqual(["pipe"]);
    expect(restored.isPaused({ businessId: "biz-a" })).toBe(true);
  });
});
