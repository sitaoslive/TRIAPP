import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { StripeHttpAdapter } from "../src/modules/integrations/external-adapters.js";
import { runCentralScheduleDispatcher } from "../src/workers/render-cron-dispatcher.js";

describe("V5 profit engine safety regression", () => {
  const clients: SqliteDatabaseClient[] = [];
  afterEach(async () => {
    for (const db of clients.splice(0)) await db.close();
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const logger = createLogger("error");
    const app = buildApiApplication({ db, logger, config: loadConfig({ NODE_ENV: "test" }) });
    const makeWorkspace = async (slug: string) => (await app.services.workspaces.createWorkspace({
      slug, name: slug, ownerUserId: "owner",
    })).workspace;
    return { db, logger, app, makeWorkspace };
  }

  it("rejects signed unpaid, foreign-currency and overpaid sessions; accepts paid async completion and deduplicates", async () => {
    const { app, makeWorkspace } = await setup();
    const ws = await makeWorkspace("v5-payments");
    const commerce = app.services.commerce;
    const product = await commerce.registerProduct({ workspaceId: ws.id, code: "SKU-A", name: "Test product",
      priceCents: 1300, stripePriceId: "price_sandbox", checkoutEnabled: true });
    const order = await commerce.createOrder({ workspaceId: ws.id, productId: product.id, customerRef: "sandbox-buyer" });
    const secret = "whsec_sandbox_v5_test";
    const stripeAdapter = new StripeHttpAdapter({ webhookSecret: secret });
    vi.spyOn(stripeAdapter, "getCapturedPayment").mockResolvedValue({
      workspaceId: ws.id, orderId: order.id, amountCents: 1300, currency: "usd", feeCents: 0,
    });
    const now = new Date("2026-12-19T12:00:00Z");
    const timestamp = Math.floor(now.getTime() / 1000);
    const send = (payment_status: string, currency: string, amount_total: number, type = "checkout.session.completed") => {
      const rawBody = JSON.stringify({ type, data: { object: { id: "cs_sandbox", payment_status, currency, amount_total, payment_intent: "pi_sandbox", client_reference_id: order.id,
        metadata: { workspaceId: ws.id, orderId: order.id } } } });
      const signature = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
      return commerce.ingestSignedStripePaymentWebhook({ rawBody, stripeSignatureHeader: `t=${timestamp},v1=${signature}`, stripeAdapter, now });
    };
    await expect(send("unpaid", "usd", 1300)).rejects.toThrow(/not a paid/);
    await expect(send("paid", "cop", 1300)).rejects.toThrow(/USD/);
    await expect(send("paid", "usd", 1400)).rejects.toThrow(/amount mismatch/);
    expect((await commerce.computeVerifiedProfitLoss(ws.id)).collectedRevenueCents).toBe(0);
    const event = await send("paid", "usd", 1300, "checkout.session.async_payment_succeeded");
    expect(event).toMatchObject({ deduplicated: false, orderId: order.id });
    expect(await send("paid", "usd", 1300)).toMatchObject({ deduplicated: true });
    expect((await commerce.computeVerifiedProfitLoss(ws.id)).collectedRevenueCents).toBe(1300);
  });

  it("scopes stale reservation recovery to the requested business", async () => {
    const { app, db, makeWorkspace } = await setup();
    const a = await makeWorkspace("v5-budget-a");
    const b = await makeWorkspace("v5-budget-b");
    const now = new Date("2026-12-19T12:00:00Z");
    for (const ws of [a, b]) {
      await app.services.financial.setPolicy({ workspaceId: ws.id, prepaidOnly: true,
        dailyCapCents: 500, weeklyCapCents: 500, monthlyCapCents: 500 });
      await app.services.financial.reserveBudget({ workspaceId: ws.id, idempotencyKey: "held", provider: "sandbox",
        estimatedCostCents: 100, prepaidWalletVerified: true, now });
    }
    expect(await app.services.financial.recoverExpiredReservations(900, new Date(now.getTime() + 901000), a.id))
      .toEqual({ recoveredCount: 1, releasedCents: 100 });
    const result = await db.query<{ status: string }>("SELECT status FROM budget_reservations WHERE workspace_id = $1", [b.id]);
    expect(result.rows[0]?.status).toBe("held");
  });

  it("does not execute due skills under global or workspace emergency pause", async () => {
    const { app, db, logger, makeWorkspace } = await setup();
    const ws = await makeWorkspace("v5-scheduler");
    const now = new Date("2026-12-19T12:00:00Z");
    const runner = vi.spyOn(app.services.skillFactory, "runDueSchedules");
    for (const scopeType of ["global_autonomous_missions", "workspace"] as const) {
      const scopeId = scopeType === "workspace" ? ws.id : "global";
      await app.services.emergency.setControl({ scopeType, scopeId, halted: true, reason: "sandbox pause", updatedBy: "owner" });
      const summary = await runCentralScheduleDispatcher({ db, logger, skillFactory: app.services.skillFactory,
        emergency: app.services.emergency, now });
      expect(summary.totalExecuted).toBe(0);
      expect(runner).not.toHaveBeenCalled();
      await app.services.emergency.setControl({ scopeType, scopeId, halted: false, reason: "sandbox resume", updatedBy: "owner" });
    }
    await runCentralScheduleDispatcher({ db, logger, skillFactory: app.services.skillFactory, emergency: app.services.emergency, now });
    expect(runner).toHaveBeenCalledOnce();
  });

  it("defers competing schedule runners and consumes only one verified terminal occurrence", async () => {
    const { app, db, makeWorkspace } = await setup();
    const ws = await makeWorkspace("v5-scheduler-race");
    const now = new Date("2026-12-19T12:00:00Z");
    const schedule=await app.services.skillFactory.registerSchedule({workspaceId:ws.id,actorUserId:"owner",skillId:"finance.daily-reconciliation",cronExpression:"*/15 * * * *",nextRunAt:now,maxExecutions:2,now});
    const original = app.services.commerce.computeVerifiedProfitLoss.bind(app.services.commerce);
    let entered!: () => void;
    let release!: () => void;
    const running = new Promise<void>(resolve=>{entered=resolve;});
    const gate = new Promise<void>(resolve=>{release=resolve;});
    const spy = vi.spyOn(app.services.commerce,"computeVerifiedProfitLoss").mockImplementationOnce(async (...args)=>{entered(); await gate; return original(...args);});
    const run=()=>app.services.skillFactory.runDueSchedules({workspaceId:ws.id,actorUserId:"owner",now});
    const first=run();
    await running;
    try {
      const second=await run();
      expect(second.executed).toBe(0);
      expect(second.results[0]?.status).toBe("deferred_active_lease");
      const persisted=await db.query<{executions_count:number}>("SELECT executions_count FROM skill_schedules WHERE id=$1",[schedule.scheduleId]);
      expect(persisted.rows[0]?.executions_count).toBe(0);
    } finally { release(); }
    expect((await first).executed).toBe(1);
    expect(spy).toHaveBeenCalledTimes(1);
    // Simulate a crash after verified job completion but before consuming the occurrence.
    await db.query("UPDATE skill_schedules SET executions_count=0,next_run_at=$1 WHERE id=$2",[now.toISOString(),schedule.scheduleId]);
    expect((await run()).executed).toBe(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await run()).dueFound).toBe(0);
    spy.mockRestore();
  });

  it("does not skip or consume a crashed scheduled occurrence with uncertain effects", async () => {
    const { app, db, makeWorkspace } = await setup();
    const ws = await makeWorkspace("v5-scheduler-crash");
    const now = new Date("2026-12-19T12:00:00Z");
    const schedule = await app.services.skillFactory.registerSchedule({workspaceId:ws.id,actorUserId:"owner",skillId:"finance.daily-reconciliation",cronExpression:"*/15 * * * *",nextRunAt:now,missedRunPolicy:"skip",now});
    const key = `sched:${schedule.scheduleId}:${now.toISOString()}`;
    const job = await app.services.nexus.submitJob({workspaceId:ws.id,jobType:"protocol:finance.daily-reconciliation",idempotencyKey:key,estimatedCostCents:0,payload:{},now});
    await app.services.nexus.leaseSpecificJob(ws.id,job.id,"crashed",30,now);
    const later = new Date(now.getTime()+3600000);
    await app.services.nexus.recoverStaleLeases(later);
    const result = await app.services.skillFactory.runDueSchedules({workspaceId:ws.id,actorUserId:"owner",now:later});
    expect(result.executed).toBe(0);
    expect(result.results[0]?.status).toBe("blocked_reconciliation_required");
    expect((await db.query("SELECT executions_count,next_run_at FROM skill_schedules WHERE id=$1",[schedule.scheduleId])).rows[0]).toMatchObject({executions_count:0,next_run_at:now.toISOString()});
  });

  it("uses Colombia month-to-date rather than lifetime profit for monthly goals", async () => {
    const { app, db, makeWorkspace } = await setup();
    const ws = await makeWorkspace("v5-monthly");
    const add = async (ref: string, cents: number, timestamp: string) => {
      await db.query(
        "INSERT INTO financial_transactions (id, workspace_id, category, amount_cents, currency, external_ref, verified, occurred_at) VALUES ($1, $2, 'collected_revenue', $3, 'USD', $4, TRUE, $5)",
        [ref, ws.id, cents, ref, timestamp],
      );
    };
    await add("prior", 200000, "2026-12-01T04:59:59.000Z");
    await add("current", 3000, "2026-12-01T05:00:00.000Z");
    await add("future", 500000, "2026-12-25T00:00:00.000Z");
    const report = await app.services.wealthExpansion.getWealthCenterReport({ workspaceId: ws.id, actorUserId: "owner",
      now: new Date("2026-12-20T12:00:00Z") });
    expect(report.verifiedFinancials.netProfitCents).toBe(203000);
    expect(report.monthlyVerifiedProfitCents).toBe(3000);
    expect(report.monthlyPeriod.fromUtc).toBe("2026-12-01T05:00:00.000Z");
    expect(report.milestones[0]?.achieved).toBe(true);
    expect(report.milestones[1]).toMatchObject({ achieved: false, remainingGapCents: 97000 });
  });
});

describe("autonomous cadence", () => {
  it("honors 15-minute and weekly cron cadences in the Colombia timezone", async () => {
    const { nextAutonomousOccurrence } = await import("../src/modules/workflows/autonomous-scheduler.js");
    expect(nextAutonomousOccurrence("*/15 * * * *", "America/Bogota", new Date("2026-12-19T12:20:00Z")).toISOString())
      .toBe("2026-12-19T12:30:00.000Z");
    expect(nextAutonomousOccurrence("0 9 * * 0", "America/Bogota", new Date("2026-12-19T12:20:00Z")).toISOString())
      .toBe("2026-12-20T14:00:00.000Z");
    expect(() => nextAutonomousOccurrence("*/0 * * * *", "America/Bogota", new Date())).toThrow();
  });
});
