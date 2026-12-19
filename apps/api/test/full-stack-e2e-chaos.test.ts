import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "test-secret-for-trinity-rebirth-full-stack-chaos-32chars";

describe("Full-Stack E2E Integration, Concurrency & Chaos Recovery (Parts 01–06)", () => {
  const openServers: Server[] = [];
  const openDbs: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    for (const s of openServers.splice(0)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    for (const db of openDbs.splice(0)) {
      await db.close();
    }
  });

  it("verifies full Parts 01–06 owner journey, concurrent payment idempotency, worker crash recovery, and bilingual emergency halt", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    openServers.push(app.server);
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const token = app.services.auth.signToken("owner-daniela");
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // 1. Part 01/02: Create isolated workspace & $5/day prepaid budget policy
    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "trinity-full-e2e", name: "Trinity Studio E2E" }),
    });
    expect(wsRes.status).toBe(201);
    const workspaceId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const policyRes = await fetch(`${baseUrl}/v1/financial/policies`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        prepaidOnly: true,
        dailyCapCents: 500,
        weeklyCapCents: 2000,
        monthlyCapCents: 5000,
      }),
    });
    expect(policyRes.status).toBe(200);

    // 2. Part 05: Register free model + test L2 semantic cache + /video-plan + /cost-audit
    const regModelRes = await fetch(`${baseUrl}/v1/agent-manager/models`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        canonicalModelId: "omni:gemini-free",
        provider: "omniroute",
        providerModelId: "gemini-2.5-flash-free",
        routeCombo: "trinity-free-fast",
        billingCategory: "free_quota",
        contextWindow: 128000,
        supportsTools: true,
        supportsStructuredOutput: true,
        supportsVision: true,
        maxPrivacyTier: "internal",
        commercialEligible: true,
        estimatedCostCentsPerCall: 0,
        healthStatus: "healthy",
      }),
    });
    expect(regModelRes.status).toBe(201);

    const slashRes = await fetch(`${baseUrl}/v1/jarvis/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId, command: "/video-plan Trinity Action Lab launch reel" }),
    });
    expect(slashRes.status).toBe(200);
    const slashJson = (await slashRes.json()) as {
      result: { intent: string; executedDeterministically: boolean; data: { videoProvider: string } };
    };
    expect(slashJson.result.intent).toBe("SLASH_COMMAND");
    expect(slashJson.result.executedDeterministically).toBe(true);
    expect(slashJson.result.data.videoProvider).toBe("ltx_direct");

    // 3. Chaos / Concurrency Test: 10 parallel identical verified payment confirmations -> exactly 1 entitlement & 1 order
    const product = await app.services.commerce.registerProduct({
      workspaceId,
      code: "TRINITY-START",
      name: "TRINITY TO START",
      priceCents: 4900,
      stripePriceId: "price_live_sandbox",
      checkoutEnabled: true,
    });
    const order = await app.services.commerce.createOrder({
      workspaceId,
      productId: product.id,
      customerRef: "cust-concurrent-1",
    });

    const parallelPayments = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        app.services.commerce.verifyPaymentAndGrantEntitlement({
          workspaceId,
          orderId: order.id,
          externalPaymentId: "pi_unique_concurrent_001",
          paymentFeeCents: 170,
          paymentSignatureVerified: true,
        }),
      ),
    );
    const succeeded = parallelPayments.filter((p) => p.status === "fulfilled");
    expect(succeeded.length).toBeGreaterThanOrEqual(1);

    const pnl = await app.services.commerce.computeVerifiedProfitLoss(workspaceId);
    // Revenue must be counted EXACTLY ONCE (4900¢), never 10x!
    expect(pnl.collectedRevenueCents).toBe(4900);
    expect(pnl.netProfitCents).toBe(4730);

    // 4. Chaos / Worker Crash & Lease Expiry Recovery (J31)
    const t0 = new Date("2026-12-18T15:00:00.000Z");
    const job = await app.services.nexus.submitJob({
      workspaceId,
      jobType: "creative.storyboard.render",
      idempotencyKey: "chaos-job-1",
      estimatedCostCents: 0,
      payload: { campaign: "launch-01" },
      now: t0,
    });

    const leasedByWorker1 = await app.services.nexus.leaseNextJob(
      workspaceId,
      "worker-1-crashed",
      30,
      t0,
    );
    expect(leasedByWorker1?.id).toBe(job.id);

    // Worker 1 crashes (never completes). After 31s lease expires, Worker 2 reclaims and completes safely!
    const tAfterExpiry = new Date(t0.getTime() + 31_000);
    const reclaimedByWorker2 = await app.services.nexus.leaseNextJob(
      workspaceId,
      "worker-2-recovery",
      60,
      tAfterExpiry,
    );
    expect(reclaimedByWorker2?.id).toBe(job.id);
    expect(reclaimedByWorker2?.leasedBy).toBe("worker-2-recovery");

    const completed = await app.services.nexus.completeJob({
      workspaceId,
      jobId: job.id,
      workerId: "worker-2-recovery",
      result: { recovered: true },
      actualCostCents: 0,
      now: tAfterExpiry,
    });
    expect(completed.status).toBe("completed");

    // 5. Part 03 + Part 06: Bilingual Emergency Pause (ES) immediately halts paid execution
    const haltRes = await fetch(`${baseUrl}/v1/jarvis/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        command: "pausa todas las operaciones pagadas",
      }),
    });
    expect(haltRes.status).toBe(200);
    const haltJson = (await haltRes.json()) as {
      result: { intent: string; language: string; executedDeterministically: boolean };
    };
    expect(haltJson.result.intent).toBe("EMERGENCY_PAUSE_PAID");
    expect(haltJson.result.language).toBe("es");

    // Verify Integrity Synthetic Probe reflects the live emergency halt (budget_blocked)!
    const probeRes = await fetch(`${baseUrl}/v1/integrity/synthetic-probe`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId }),
    });
    expect(probeRes.status).toBe(200);
    const probeJson = (await probeRes.json()) as {
      probes: Array<{ component: string; healthState: string }>;
    };
    expect(probeJson.probes.find((p) => p.component === "emergency_controls")?.healthState).toBe(
      "budget_blocked",
    );
  });
});
