import { afterEach, describe, expect, it, vi } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { BudgetPolicyError } from "../src/errors/app-error.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";
import { NexusOrchestrator } from "../src/modules/nexus/nexus-orchestrator.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("WP-2E: NexusOrchestrator", () => {
  const clients: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    while (clients.length > 0) {
      await clients.pop()?.close();
    }
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const { workspace } = await workspaces.createWorkspace({
      slug: "nexus-ws",
      name: "NEXUS WS",
      ownerUserId: "owner-1",
    });
    const governor = new FinancialGovernor(db, true);
    const outbox = new EventOutboxService(db);
    const nexus = new NexusOrchestrator(db, governor, outbox);
    return { db, workspace, governor, outbox, nexus };
  }

  it("reserves protocol jobs for their specific authorized execution lease", async () => {
    const { workspace, nexus } = await setup();
    const job = await nexus.submitJob({ workspaceId: workspace.id, jobType: "protocol:finance.daily-reconciliation", idempotencyKey: "protocol-only", payload: {}, estimatedCostCents: 0 });
    expect(await nexus.leaseNextJob(workspace.id, "generic-worker")).toBeNull();
    expect((await nexus.leaseSpecificJob(workspace.id, job.id, "protocol-worker"))?.id).toBe(job.id);
  });

  it("does not complete a cancelled lease or accept unreserved spend", async () => {
    const { workspace, nexus } = await setup();
    const job = await nexus.submitJob({workspaceId:workspace.id, jobType:"fixture", idempotencyKey:"cancel-race",payload:{},estimatedCostCents:0});
    await nexus.leaseSpecificJob(workspace.id,job.id,"worker-a");
    await expect(nexus.completeJob({workspaceId:workspace.id,jobId:job.id,workerId:"worker-a",result:{},actualCostCents:1})).rejects.toThrow(/held reservation/);
    const original = nexus.getJob.bind(nexus);
    vi.spyOn(nexus,"getJob").mockImplementationOnce(async (...args)=>{
      const snapshot = await original(...args);
      await nexus.cancelJob({workspaceId:workspace.id,jobId:job.id});
      return snapshot;
    });
    await expect(nexus.completeJob({workspaceId:workspace.id,jobId:job.id,workerId:"worker-a",result:{},actualCostCents:0})).rejects.toThrow(/lease changed/);
    expect((await nexus.getJob(workspace.id,job.id)).status).toBe("cancelled");
  });

  it("blocks paid jobs without budget policy and settles budget on complete/fail", async () => {
    const { workspace, governor, outbox, nexus } = await setup();

    // Paid job fails closed when no budget policy exists
    await expect(
      nexus.submitJob({
        workspaceId: workspace.id,
        jobType: "ai.briefing",
        idempotencyKey: "job-paid-1",
        payload: { prompt: "summary" },
        estimatedCostCents: 10,
        provider: "neokens",
        prepaidWalletVerified: true,
      }),
    ).rejects.toThrow(BudgetPolicyError);

    await governor.setPolicy({
      workspaceId: workspace.id,
      prepaidOnly: true,
      dailyCapCents: 50,
      weeklyCapCents: 300,
      monthlyCapCents: 1000,
    });

    const job = await nexus.submitJob({
      workspaceId: workspace.id,
      jobType: "ai.briefing",
      idempotencyKey: "job-paid-1",
      payload: { prompt: "summary" },
      estimatedCostCents: 10,
      provider: "neokens",
      prepaidWalletVerified: true,
    });
    expect(job.status).toBe("pending");
    expect(job.reservationId).toBeTruthy();

    const leased = await nexus.leaseNextJob(workspace.id, "worker-1");
    expect(leased?.id).toBe(job.id);
    expect(leased?.status).toBe("leased");

    const completed = await nexus.completeJob({
      workspaceId: workspace.id,
      jobId: job.id,
      workerId: "worker-1",
      result: { tokens: 120 },
      actualCostCents: 7,
    });
    expect(completed.status).toBe("completed");

    const events = await outbox.listDuePending(10);
    expect(events.map((e) => e.eventType)).toEqual([
      "nexus.job.submitted",
      "nexus.job.completed",
    ]);
  });

  it("rolls back job result and settlement together if the completion event cannot persist", async () => {
    const { db, workspace, governor, nexus, outbox } = await setup();
    await governor.setPolicy({workspaceId:workspace.id,prepaidOnly:true,dailyCapCents:50,weeklyCapCents:100,monthlyCapCents:200});
    const job = await nexus.submitJob({workspaceId:workspace.id,jobType:"paid.fixture",idempotencyKey:"atomic-settlement",payload:{},estimatedCostCents:10,provider:"neokens",prepaidWalletVerified:true});
    await nexus.leaseSpecificJob(workspace.id,job.id,"worker-a");
    const completion = {workspaceId:workspace.id,jobId:job.id,workerId:"worker-a",result:{verified:true},actualCostCents:7};
    vi.spyOn(outbox,"enqueue").mockRejectedValueOnce(new Error("outbox write failure"));
    await expect(nexus.completeJob(completion)).rejects.toThrow("outbox write failure");
    expect((await nexus.getJob(workspace.id,job.id)).status).toBe("leased");
    expect((await db.query("SELECT status, settled_cents FROM budget_reservations WHERE id=$1",[job.reservationId])).rows[0]).toMatchObject({status:"held",settled_cents:null});
    expect((await nexus.completeJob(completion)).status).toBe("completed");
    expect((await db.query("SELECT status, settled_cents FROM budget_reservations WHERE id=$1",[job.reservationId])).rows[0]).toMatchObject({status:"committed",settled_cents:7});
    const pending = await nexus.submitJob({workspaceId:workspace.id,jobType:"paid.fixture",idempotencyKey:"atomic-cancellation",payload:{},estimatedCostCents:10,provider:"neokens",prepaidWalletVerified:true});
    vi.spyOn(outbox,"enqueue").mockRejectedValueOnce(new Error("cancellation event write failure"));
    await expect(nexus.cancelJob({workspaceId:workspace.id,jobId:pending.id})).rejects.toThrow("cancellation event write failure");
    expect((await nexus.getJob(workspace.id,pending.id)).status).toBe("pending");
    expect((await db.query("SELECT status FROM budget_reservations WHERE id=$1",[pending.reservationId])).rows[0]).toMatchObject({status:"held"});
    expect((await nexus.cancelJob({workspaceId:workspace.id,jobId:pending.id}))?.status).toBe("cancelled");
    expect((await db.query("SELECT status FROM budget_reservations WHERE id=$1",[pending.reservationId])).rows[0]).toMatchObject({status:"released"});
  });

  it("retires crashed governed leases without replay or releasing linked financial holds", async () => {
    const { db, workspace, governor, nexus, outbox } = await setup();
    await governor.setPolicy({workspaceId:workspace.id,prepaidOnly:true,dailyCapCents:50,weeklyCapCents:100,monthlyCapCents:200});
    const now = new Date("2026-12-19T12:00:00Z");
    const free = await nexus.submitJob({workspaceId:workspace.id,jobType:"protocol:fixture",idempotencyKey:"crash-free",payload:{},estimatedCostCents:0,now});
    const paid = await nexus.submitJob({workspaceId:workspace.id,jobType:"protocol:fixture",idempotencyKey:"crash-paid",payload:{},estimatedCostCents:10,provider:"neokens",prepaidWalletVerified:true,now});
    for (const job of [free,paid]) await nexus.leaseSpecificJob(workspace.id,job.id,"crashed",30,now);
    const later = new Date(now.getTime()+901000);
    expect(await nexus.leaseSpecificJob(workspace.id,free.id,"replacement",60,later)).toBeNull();
    expect(await governor.recoverExpiredReservations(900,later)).toEqual({recoveredCount:0,releasedCents:0});
    const recovered = await nexus.recoverStaleLeases(later);
    expect(recovered.recoveredCount).toBe(0);
    expect(recovered.reconciliationRequiredJobIds.sort()).toEqual([free.id,paid.id].sort());
    for (const job of [free,paid]) {
      expect((await nexus.getJob(workspace.id,job.id))).toMatchObject({status:"failed",lastError:expect.stringMatching(/^RECONCILIATION_REQUIRED:/)});
      expect(await nexus.leaseSpecificJob(workspace.id,job.id,"replacement",60,later)).toBeNull();
      await expect(nexus.completeJob({workspaceId:workspace.id,jobId:job.id,workerId:"crashed",result:{},actualCostCents:0})).rejects.toThrow(/actively leased/);
    }
    expect((await db.query("SELECT status FROM budget_reservations WHERE id=$1",[paid.reservationId])).rows[0]).toMatchObject({status:"held"});
    expect((await nexus.recoverStaleLeases(later)).reconciliationRequiredJobIds).toEqual([]);
    expect((await outbox.listDuePending(10,later)).filter(e=>e.eventType==="nexus.lease.reconciliation_required")).toHaveLength(2);
  });

  it("retains uncertain paid reservations and prevents expired paid dispatch replay", async () => {
    const { db, workspace, governor, nexus } = await setup();
    await governor.setPolicy({workspaceId:workspace.id,prepaidOnly:true,dailyCapCents:50,weeklyCapCents:100,monthlyCapCents:200});
    const now = new Date();
    const paid = await nexus.submitJob({workspaceId:workspace.id,jobType:"paid.fixture",idempotencyKey:"uncertain",payload:{},estimatedCostCents:10,provider:"neokens",prepaidWalletVerified:true,now});
    await nexus.leaseSpecificJob(workspace.id,paid.id,"worker-a",5,now);
    const later = new Date(now.getTime()+10000);
    expect((await nexus.recoverStaleLeases(later)).recoveredCount).toBe(0);
    expect(await nexus.leaseNextJob(workspace.id,"worker-b",60,later)).toBeNull();
    expect(await nexus.leaseSpecificJob(workspace.id,paid.id,"worker-b",60,later)).toBeNull();
    await expect(nexus.cancelJob({workspaceId:workspace.id,jobId:paid.id})).rejects.toThrow(/reconciliation/);
    await expect(nexus.completeJob({workspaceId:workspace.id,jobId:paid.id,workerId:"worker-a",result:{}})).rejects.toThrow(/actual cost evidence/);
    await nexus.failJob({workspaceId:workspace.id,jobId:paid.id,workerId:"worker-a",errorMessage:"Provider timeout"});
    expect((await db.query("SELECT status FROM budget_reservations WHERE id=$1",[paid.reservationId])).rows[0]).toMatchObject({status:"held"});
    const pending = await nexus.submitJob({workspaceId:workspace.id,jobType:"paid.fixture",idempotencyKey:"never-dispatched",payload:{},estimatedCostCents:10,provider:"neokens",prepaidWalletVerified:true});
    expect((await nexus.cancelJob({workspaceId:workspace.id,jobId:pending.id}))?.status).toBe("cancelled");
    expect((await db.query("SELECT status FROM budget_reservations WHERE id=$1",[pending.reservationId])).rows[0]).toMatchObject({status:"released"});
  });

  it("tracks real worker heartbeats and filters stale workers", async () => {
    const { workspace, nexus } = await setup();
    const t0 = new Date("2026-12-18T12:00:00.000Z");
    const tFresh = new Date("2026-12-18T12:00:30.000Z");
    const tStale = new Date("2026-12-18T12:15:00.000Z");

    await nexus.recordHeartbeat({
      workerId: "worker-alpha",
      workspaceId: workspace.id,
      status: "healthy",
      now: t0,
    });

    expect(await nexus.listFreshHeartbeats(60, tFresh)).toHaveLength(1);
    expect(await nexus.listFreshHeartbeats(60, tStale)).toHaveLength(0);
  });
});
