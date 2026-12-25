import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { EnvSchema, loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { runCentralScheduleDispatcher } from "../src/workers/render-cron-dispatcher.js";

async function createTestDb(): Promise<SqliteDatabaseClient> {
  const db = new SqliteDatabaseClient(":memory:");
  await applyCoreSchema(db);
  return db;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..", "..", "..");

describe("Render-Native Blueprint Parity, Stale Lease Recovery & Idempotent Cron Dispatch", () => {
  it("declares every render.yaml trinity-core-secrets key in EnvSchema with zero n8n/FAL references", () => {
    const renderYaml = readFileSync(resolve(repoRoot, "render.yaml"), "utf8");

    // Zero n8n or FAL runtime dependencies in Render Blueprint
    expect(renderYaml.toLowerCase()).not.toContain("n8n_");
    expect(renderYaml.toLowerCase()).not.toContain("fal_key");
    expect(renderYaml.toLowerCase()).not.toContain("fal.ai");

    // Minimal staging blueprint: one free API service only (2026-12-22)
    expect(renderYaml).toContain("name: trinity-api-staging");
    expect(renderYaml).toContain("plan: free");
    expect(renderYaml).not.toContain("name: trinity-web");
    expect(renderYaml).not.toContain("plan: starter");

    // Extract keys under envVarGroups -> trinity-core-secrets
    const envGroupSection = renderYaml.split("services:")[0] ?? "";
    const keys: string[] = [];
    const keyRegex = /- key:\s*([A-Z0-9_]+)/g;
    let match = keyRegex.exec(envGroupSection);
    while (match !== null) {
      if (match[1]) keys.push(match[1]);
      match = keyRegex.exec(envGroupSection);
    }

    const envShapeKeys = new Set(Object.keys(EnvSchema._def.schema.shape));
    const missingFromEnvSchema = keys.filter((k) => !envShapeKeys.has(k));
    expect(missingFromEnvSchema).toEqual([]);
  });

  it("recovers stale NEXUS leases and allows a healthy worker to re-lease and complete the job", async () => {
    const db = await createTestDb();
    try {
      const config = loadConfig({ NODE_ENV: "test" });
      const logger = createLogger("error");
      const app = buildApiApplication({ config, db, logger });

      const ws = (
        await app.services.workspaces.createWorkspace({
          slug: "render-resilience-ws",
          name: "Render Resilience WS",
          ownerUserId: "owner-render-1",
        })
      ).workspace;

      const t0 = new Date("2026-12-19T10:00:00.000Z");
      const job = await app.services.nexus.submitJob({
        workspaceId: ws.id,
        jobType: "render.health.audit",
        idempotencyKey: "resilience-job-1",
        payload: { target: "trinity-api" },
        estimatedCostCents: 0,
        now: t0,
      });

      const leased = await app.services.nexus.leaseNextJob(ws.id, "worker-crashed-1", 30, t0);
      expect(leased?.id).toBe(job.id);
      expect(leased?.status).toBe("leased");

      // Before expiry: nothing to recover
      const earlyRecovery = await app.services.nexus.recoverStaleLeases(
        new Date("2026-12-19T10:00:15.000Z"),
      );
      expect(earlyRecovery.recoveredCount).toBe(0);

      // After lease expiry (60s later): stale lease is recovered to pending
      const tLater = new Date("2026-12-19T10:01:00.000Z");
      const recovered = await app.services.nexus.recoverStaleLeases(tLater);
      expect(recovered.recoveredCount).toBe(1);
      expect(recovered.jobIds).toContain(job.id);

      const reloaded = await app.services.nexus.getJob(ws.id, job.id);
      expect(reloaded.status).toBe("pending");
      expect(reloaded.leasedBy).toBeNull();
      expect(reloaded.leaseExpiresAt).toBeNull();

      // Healthy worker can now lease and complete it
      const reLeased = await app.services.nexus.leaseNextJob(ws.id, "worker-healthy-2", 60, tLater);
      expect(reLeased?.id).toBe(job.id);
      const completed = await app.services.nexus.completeJob({
        workspaceId: ws.id,
        jobId: job.id,
        workerId: "worker-healthy-2",
        result: { status: "recovered_and_completed" },
        now: tLater,
      });
      expect(completed.status).toBe("completed");
    } finally {
      await db.close();
    }
  });

  it("runs runCentralScheduleDispatcher idempotently: recovers expired budget reservations, stale leases, and due schedules once", async () => {
    const db = await createTestDb();
    try {
      const config = loadConfig({ NODE_ENV: "test" });
      const logger = createLogger("error");
      const app = buildApiApplication({ config, db, logger });

      const ws = (
        await app.services.workspaces.createWorkspace({
          slug: "cron-dispatch-ws",
          name: "Cron Dispatch WS",
          ownerUserId: "owner-cron-1",
        })
      ).workspace;

      const tStart = new Date("2026-12-19T12:00:00.000Z");

      // 1. Create an abandoned held budget reservation at tStart
      await app.services.financial.setPolicy({
        workspaceId: ws.id,
        prepaidOnly: true,
        dailyCapCents: 500,
        weeklyCapCents: 2000,
        monthlyCapCents: 5000,
      });
      app.services.financial.registerVerifiedPrepaidWallet("openai", 1000);
      await app.services.financial.reserveBudget({
        workspaceId: ws.id,
        idempotencyKey: "abandoned-res-1",
        provider: "openai",
        estimatedCostCents: 120,
        prepaidWalletVerified: true,
        now: tStart,
      });

      // 2. Create a stale leased NEXUS job at tStart (30s lease)
      await app.services.nexus.submitJob({
        workspaceId: ws.id,
        jobType: "cron.stale.check",
        idempotencyKey: "cron-stale-job-1",
        payload: { check: true },
        estimatedCostCents: 0,
        now: tStart,
      });
      await app.services.nexus.leaseNextJob(ws.id, "worker-stale-cron", 30, tStart);

      // 3. Register a due autonomous schedule for a certified skill
      await app.services.skillFactory.registerSchedule({
        workspaceId: ws.id,
        actorUserId: "owner-cron-1",
        skillId: "daily-executive-briefing",
        cronExpression: "*/15 * * * *",
        timezone: "America/Bogota",
        missedRunPolicy: "run_once",
        nextRunAt: new Date("2026-12-19T12:15:00.000Z"),
        now: tStart,
      });

      // Dispatch 20 minutes after tStart (reservation expired > 900s, lease expired > 30s, schedule due)
      const tDispatch = new Date("2026-12-19T12:20:00.000Z");
      const firstRun = await runCentralScheduleDispatcher({
        db,
        skillFactory: app.services.skillFactory,
        financial: app.services.financial,
        nexus: app.services.nexus,
        logger,
        now: tDispatch,
      });

      expect(firstRun.workspacesScanned).toBe(1);
      expect(firstRun.recoveredReservations).toBe(0);
      expect(firstRun.releasedReservationCents).toBe(0);
      expect(firstRun.pendingReservationReconciliations).toBe(1);
      expect(firstRun.pendingReservationReconciliationCents).toBe(120);
      expect(firstRun.recoveredStaleLeases).toBe(1);
      expect(firstRun.totalDueFound).toBe(1);
      expect(firstRun.totalExecuted).toBe(1);
      expect(firstRun.errors).toEqual([]);

      // Immediate second dispatch at same timestamp must be a complete no-op (idempotent)
      const secondRun = await runCentralScheduleDispatcher({
        db,
        skillFactory: app.services.skillFactory,
        financial: app.services.financial,
        nexus: app.services.nexus,
        logger,
        now: tDispatch,
      });

      expect(secondRun.recoveredReservations).toBe(0);
      expect(secondRun.releasedReservationCents).toBe(0);
      expect(secondRun.recoveredStaleLeases).toBe(0);
      expect(secondRun.totalDueFound).toBe(0);
      expect(secondRun.totalExecuted).toBe(0);
      expect(secondRun.errors).toEqual([]);
    } finally {
      await db.close();
    }
  });

  it("autonomously queues idempotent fulfillment recovery and urgent inbox triage jobs, emits wealth pulse, and respects global emergency halt", async () => {
    const db = await createTestDb();
    try {
      const config = loadConfig({ NODE_ENV: "test" });
      const logger = createLogger("error");
      const app = buildApiApplication({ config, db, logger });

      const ws = (
        await app.services.workspaces.createWorkspace({
          slug: "autopilot-ws",
          name: "Autopilot Commercial WS",
          ownerUserId: "owner-autopilot",
        })
      ).workspace;

      // 1. Seed a verified PAID order with no delivery manifest yet
      const prod = await app.services.commerce.registerProduct({
        workspaceId: ws.id,
        code: "AUTO-REEL",
        name: "Autonomous WOW Reel",
        priceCents: 49700,
        stripePriceId: "price_auto_reel",
        checkoutEnabled: true,
      });
      const order = await app.services.commerce.createOrder({
        workspaceId: ws.id,
        productId: prod.id,
        customerRef: "vip@brand.co",
      });
      await app.services.commerce.verifyPaymentAndGrantEntitlement({
        workspaceId: ws.id,
        orderId: order.id,
        externalPaymentId: "pi_autopilot_001",
        paymentFeeCents: 1500,
        paymentSignatureVerified: true,
      });

      // 2. Seed an urgent unread inbox conversation (refund request)
      const cust = await app.services.unifiedCommercial.upsertCustomerProfile({
        workspaceId: ws.id,
        actorUserId: "owner-autopilot",
        email: "vip@brand.co",
        fullName: "VIP Client",
      });
      await app.services.unifiedCommercial.ingestConversationMessage({
        workspaceId: ws.id,
        actorUserId: "owner-autopilot",
        customerId: cust.customerId,
        channel: "ghl_email",
        messageText: "Urgent: please confirm delivery link or process refund",
      });

      // 3. First autopilot sweep queues exactly 1 fulfillment recovery + 1 urgent inbox triage + reports PROFITABLE wealth pulse
      const run1 = await runCentralScheduleDispatcher({
        db,
        skillFactory: app.services.skillFactory,
        financial: app.services.financial,
        nexus: app.services.nexus,
        emergency: app.services.emergency,
        wealthExpansion: app.services.wealthExpansion,
        forceWeeklyReview: true, // D-016: weekly pulse is Monday-gated
        logger,
      });
      expect(run1.autopilotHalted).toBe(false);
      expect(run1.autopilotFulfillmentRecoveriesQueued).toBe(1);
      expect(run1.autopilotInboxTriagesQueued).toBe(1);
      expect(run1.wealthSnapshots[0]?.operatingStage).toBe("PROFITABLE");
      expect(run1.wealthSnapshots[0]?.verifiedNetProfitCents).toBe(48200);

      // 4. Immediate second sweep must be idempotent (0 duplicate jobs queued)
      const run2 = await runCentralScheduleDispatcher({
        db,
        skillFactory: app.services.skillFactory,
        financial: app.services.financial,
        nexus: app.services.nexus,
        emergency: app.services.emergency,
        wealthExpansion: app.services.wealthExpansion,
        forceWeeklyReview: true, // D-016: weekly pulse is Monday-gated
        logger,
      });
      expect(run2.autopilotFulfillmentRecoveriesQueued).toBe(0);
      expect(run2.autopilotInboxTriagesQueued).toBe(0);

      // 5. Global emergency halt stops autonomous job queuing immediately
      await app.services.emergency.setControl({
        scopeType: "global_autonomous_missions",
        scopeId: "global",
        halted: true,
        reason: "Owner emergency pause test",
        updatedBy: "owner-autopilot",
      });
      const runHalted = await runCentralScheduleDispatcher({
        db,
        skillFactory: app.services.skillFactory,
        financial: app.services.financial,
        nexus: app.services.nexus,
        emergency: app.services.emergency,
        wealthExpansion: app.services.wealthExpansion,
        forceWeeklyReview: true, // D-016: weekly pulse is Monday-gated
        logger,
      });
      expect(runHalted.autopilotHalted).toBe(true);
      expect(runHalted.autopilotFulfillmentRecoveriesQueued).toBe(0);
      expect(runHalted.autopilotInboxTriagesQueued).toBe(0);
    } finally {
      await db.close();
    }
  });
});
