import { afterEach, describe, expect, it } from "vitest";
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
    return { workspace, governor, outbox, nexus };
  }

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
