import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { FinancialGovernor } from "../src/modules/financial/financial-governor.js";

describe("APEX OMNI 12.0 — P0 Financial Security Remediation, 100x Concurrency & Voice-to-NEXUS Cancellation", () => {
  const closeables: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const close of closeables.splice(0)) {
      await close();
    }
  });

  it("enforces strict server-side prepaid wallet verification (rejects caller boolean & expired wallets) and blocks 100 simultaneous requests from exceeding $5/day cap", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    closeables.push(() => db.close());

    const now = new Date("2026-12-19T12:00:00.000Z");
    await db.query(
      `INSERT INTO workspaces (id, slug, name, created_at) VALUES ($1, $2, $3, $4)`,
      ["ws-p0", "p0-finance", "P0 Finance", now.toISOString()],
    );

    // Production-mode FinancialGovernor: requireServerSideWalletVerification = true
    const governor = new FinancialGovernor(db, true, 500, true);
    await governor.setPolicy({
      workspaceId: "ws-p0",
      prepaidOnly: true,
      dailyCapCents: 500,
      weeklyCapCents: 2000,
      monthlyCapCents: 5000,
    });

    // 1. Caller-supplied prepaidWalletVerified: true MUST fail closed when no server-side wallet is registered
    await expect(
      governor.reserveBudget({
        workspaceId: "ws-p0",
        idempotencyKey: "caller-spoof-1",
        provider: "openai",
        estimatedCostCents: 10,
        prepaidWalletVerified: true,
        now,
      }),
    ).rejects.toThrow(/prepaid/i);

    // 2. Expired server-side wallet MUST fail closed
    governor.registerVerifiedPrepaidWallet("openai", 5000, 1, now);
    const expiredNow = new Date(now.getTime() + 5000);
    await expect(
      governor.reserveBudget({
        workspaceId: "ws-p0",
        idempotencyKey: "expired-wallet-1",
        provider: "openai",
        estimatedCostCents: 10,
        prepaidWalletVerified: true,
        now: expiredNow,
      }),
    ).rejects.toThrow(/prepaid/i);

    // 3. Fresh server-side wallet + 100 simultaneous 10-cent requests against $5.00 (500c) global cap
    governor.registerVerifiedPrepaidWallet("openai", 5000, 3600, now);
    const results = await Promise.allSettled(
      Array.from({ length: 100 }, (_, i) =>
        governor.reserveBudget({
          workspaceId: "ws-p0",
          idempotencyKey: `concurrent-100-${i}`,
          provider: "openai",
          estimatedCostCents: 10,
          prepaidWalletVerified: false, // Server-side wallet is authoritative
          now,
        }),
      ),
    );

    const succeeded = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(succeeded).toHaveLength(50);
    expect(rejected).toHaveLength(50);

    const sumRow = await db.query<{ total: number | string }>(
      `SELECT COALESCE(SUM(reserved_cents), 0) AS total FROM budget_reservations WHERE workspace_id = 'ws-p0' AND status = 'held'`,
    );
    expect(Number(sumRow.rows[0]?.total ?? 0)).toBe(500);
  });

  it("propagates VoiceSessionService.cancelOperation() to the underlying NEXUS job while leaving interruptAudioPlayback() non-destructive", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    closeables.push(() => db.close());

    const app = buildApiApplication({
      config: loadConfig({
        NODE_ENV: "test",
        TRINITY_AUTH_TOKEN_SECRET: "test-secret-for-p0-voice-nexus-cancel-32chars",
      }),
      db,
      logger: createLogger("error"),
    });

    const ws = (
      await app.services.workspaces.createWorkspace({
        slug: "voice-cancel-ws",
        name: "Voice Cancel WS",
        ownerUserId: "daniela-owner",
      })
    ).workspace;

    const job = await app.services.nexus.submitJob({
      workspaceId: ws.id,
      jobType: "wealth.weekly_review",
      idempotencyKey: "voice-cancel-job-1",
      payload: { trigger: "voice" },
      estimatedCostCents: 0,
    });

    const session = await app.services.voice.startSession({
      workspaceId: ws.id,
      ownerUserId: "daniela-owner",
      language: "en",
    });

    await app.services.voice.submitUtterance({
      sessionId: session.sessionId,
      actorUserId: "daniela-owner",
      transcript: "Show wealth center",
      backgroundOperationId: job.id,
    });

    // Interrupting audio playback must NOT cancel the running NEXUS job
    const interrupted = await app.services.voice.interruptAudioPlayback({
      sessionId: session.sessionId,
      actorUserId: "daniela-owner",
    });
    expect(interrupted.audioState).toBe("interrupted");
    expect(interrupted.operationState).toBe("running");
    expect((await app.services.nexus.getJob(ws.id, job.id)).status).toBe("pending");

    // Explicit cancelOperation MUST cancel the underlying NEXUS job in DB
    const cancelled = await app.services.voice.cancelOperation({
      sessionId: session.sessionId,
      actorUserId: "daniela-owner",
    });
    expect(cancelled.operationState).toBe("cancelled");
    expect(cancelled.activeOperationId).toBeNull();
    expect((await app.services.nexus.getJob(ws.id, job.id)).status).toBe("cancelled");
  });
});
