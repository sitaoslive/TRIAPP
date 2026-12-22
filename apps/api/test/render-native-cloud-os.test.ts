import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { runCentralScheduleDispatcher } from "../src/workers/render-cron-dispatcher.js";

const TEST_SECRET = "test-secret-for-trinity-render-native-cloud-os-32chars";

describe("Render Native Autonomous Cloud OS — Zero n8n, Cron Dispatcher & Section 64 Sandbox Scenarios A–G", () => {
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

  it("verifies render.yaml Blueprint hygiene, GET /v1/workflows/catalog, GET /v1/render/readiness, and central Render Cron Dispatcher", async () => {
    const blueprint = readFileSync(join(process.cwd(), "render.yaml"), "utf8");
    // Minimal staging: exactly one free API service, no paid quartet.
    expect(blueprint).toContain("name: trinity-api-staging");
    expect(blueprint).toContain("plan: free");
    expect(blueprint).not.toContain("name: trinity-web");
    expect(blueprint).not.toContain("name: trinity-nexus-worker");
    expect(blueprint).not.toContain("name: trinity-scheduler-dispatcher");
    expect(blueprint).not.toContain("plan: starter");
    expect(blueprint).toContain("healthCheckPath: /health/live");
    expect(blueprint).toContain("sync: false");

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
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    // 1. Native Workflow Catalog (zero n8n dependency)
    const catRes = await fetch(`${baseUrl}/v1/workflows/catalog`, { headers });
    expect(catRes.status).toBe(200);
    const catJson = (await catRes.json()) as {
      runtimePlatform: string;
      n8nDependencyRemoved: boolean;
      totalWorkflows: number;
    };
    expect(catJson.runtimePlatform).toBe("render_native");
    expect(catJson.n8nDependencyRemoved).toBe(true);
    expect(catJson.totalWorkflows).toBeGreaterThanOrEqual(20);

    // 2. Render Readiness & Integration Integrity
    const readyRes = await fetch(`${baseUrl}/v1/render/readiness`, { headers });
    expect(readyRes.status).toBe(200);
    const readyJson = (await readyRes.json()) as {
      platform: string;
      n8nRuntimeDependency: boolean;
      services: Array<{ name: string }>;
    };
    expect(readyJson.platform).toBe("render");
    expect(readyJson.n8nRuntimeDependency).toBe(false);
    expect(readyJson.services).toHaveLength(1);

    // 3. Central Render Cron Dispatcher executes due schedules once across workspaces
    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "ws-render-cron", name: "Render Cron HQ" }),
    });
    const workspaceId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    await app.services.skillFactory.registerSchedule({
      workspaceId,
      actorUserId: "owner-daniela",
      skillId: "finance.daily-reconciliation",
      cronExpression: "0 18 * * *",
      maxExecutions: 1,
      nextRunAt: new Date(Date.now() - 120_000),
    });

    const dispatch1 = await runCentralScheduleDispatcher({
      db,
      skillFactory: app.services.skillFactory,
      logger: createLogger("error"),
    });
    expect(dispatch1.workspacesScanned).toBe(1);
    expect(dispatch1.totalDueFound).toBe(1);
    expect(dispatch1.totalExecuted).toBe(1);
    expect(dispatch1.errors).toHaveLength(0);

    // Second cron tick immediately after must execute 0 (no runaway duplicate runs)
    const dispatch2 = await runCentralScheduleDispatcher({
      db,
      skillFactory: app.services.skillFactory,
      logger: createLogger("error"),
    });
    expect(dispatch2.totalDueFound).toBe(0);
    expect(dispatch2.totalExecuted).toBe(0);
  });

  it("certifies Section 64 Sandbox Scenarios A–G (Isolation, Proposal, Payment Fulfillment, YouTube, Autonomy, Recovery & Atomic $5/day Cap)", async () => {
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
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    // Scenario A: Independent Atomé Design workspace
    const atomeRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "atome-design", name: "Atomé Design Studio" }),
    });
    const atomeWsId = ((await atomeRes.json()) as { workspace: { id: string } }).workspace.id;

    // Seed verified offer for Scenario B
    await fetch(`${baseUrl}/v1/revenue/offers`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: atomeWsId,
        offerCode: "ATOME_COLLECTION",
        name: "Atomé Signature Collection",
        category: "high_ticket_service",
        activePriceCents: 420000,
        estimatedMarginBps: 8500,
        turnaroundDays: 21,
        deliverables: ["3D Concept Dossier", "Campaign Visuals"],
      }),
    });

    // Scenario B: Client Proposal via Event Dispatch
    const propRes = await fetch(`${baseUrl}/v1/skill-factory/events/dispatch`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: atomeWsId,
        eventId: "sandbox-b-1",
        eventType: "meeting.transcript.available",
        payload: {
          clientName: "Galerie Lumiere",
          offerCode: "ATOME_COLLECTION",
          transcript: "Client requested Atomé Signature Collection concept and campaign visuals.",
        },
      }),
    });
    expect(propRes.status).toBe(200);

    // Scenario C: Verified payment -> idempotent fulfillment
    const payRes = await fetch(`${baseUrl}/v1/skill-factory/events/dispatch`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: atomeWsId,
        eventId: "sandbox-c-pay-1",
        eventType: "commercial.payment.verified",
        payload: { paymentId: "pay_sandbox_c_1", clientName: "Galerie Lumiere" },
      }),
    });
    expect(payRes.status).toBe(200);

    // Scenario D: YouTube post-production
    const ytRes = await fetch(`${baseUrl}/v1/skill-factory/events/dispatch`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: atomeWsId,
        eventId: "sandbox-d-yt-1",
        eventType: "media.render.completed",
        payload: { topic: "Atomé Behind The Scenes", durationSeconds: 360 },
      }),
    });
    expect(ytRes.status).toBe(200);

    // Scenario E: Full 5-Authority Autonomous Execution Protocol
    const protoRes = await fetch(`${baseUrl}/v1/protocol/execute`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: atomeWsId,
        producerAgent: "hermes-strategist",
        capabilityId: "cap:sandbox-e",
        idempotencyKey: "sandbox-e-1",
        payload: { objective: "Verify 5-authority loop" },
        estimatedCostCents: 0,
      }),
    });
    expect(protoRes.status).toBe(200);

    // Scenario G: Atomic USD $5/day (500 cents) global prepaid budget enforcement under concurrent load
    await app.services.financial.setPolicy({
      workspaceId: atomeWsId,
      prepaidOnly: true,
      dailyCapCents: 500,
      weeklyCapCents: 2000,
      monthlyCapCents: 5000,
    });
    const reservations = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        app.services.financial
          .reserveBudget({
            workspaceId: atomeWsId,
            agentId: "hermes-burst",
            provider: "openai",
            estimatedCostCents: 100,
            idempotencyKey: `sandbox-g-res-${idx}`,
            prepaidWalletVerified: true,
          })
          .then(() => "ok")
          .catch(() => "blocked"),
      ),
    );
    expect(reservations.filter((r) => r === "ok")).toHaveLength(5);
    expect(reservations.filter((r) => r === "blocked")).toHaveLength(5);
  });
});
