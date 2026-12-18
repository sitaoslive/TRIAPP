import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { PublicErrorEnvelopeSchema } from "@triapp/contracts";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "e2e-test-secret-minimum-32-chars-long-9999";

describe("WP-3A: Authenticated Workspace-Scoped REST API E2E", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      await closers.pop()?.();
    }
  });

  async function startApp() {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const config = loadConfig({
      NODE_ENV: "test",
      PORT: "0",
      LOG_LEVEL: "error",
      TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET,
      TRINITY_PREPAID_ONLY: "true",
    });
    const logger = createLogger("error", () => {});
    const app = buildApiApplication({ config, db, logger });

    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    const address = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;

    closers.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });

    return { baseUrl, auth: app.services.auth };
  }

  it("enforces auth, workspace isolation, budget policy, emergency halt, and fail-closed Hermes over HTTP", async () => {
    const { baseUrl, auth } = await startApp();
    const ownerToken = auth.signToken("owner-daniela");
    const outsiderToken = auth.signToken("outsider-user");

    // 1. Unauthenticated request rejected with 401
    const unauth = await fetch(`${baseUrl}/v1/workspaces`);
    expect(unauth.status).toBe(401);
    expect(PublicErrorEnvelopeSchema.parse(await unauth.json()).error.code).toBe(
      "AUTHENTICATION_REQUIRED",
    );

    // 2. Owner creates workspace
    const createWs = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ slug: "personal-hq", name: "Personal HQ" }),
    });
    expect(createWs.status).toBe(201);
    const wsData = (await createWs.json()) as { workspace: { id: string } };
    const workspaceId = wsData.workspace.id;

    // 3. Outsider cannot configure budget policy for owner's workspace (403)
    const outsiderBudget = await fetch(`${baseUrl}/v1/financial/policies`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${outsiderToken}`,
      },
      body: JSON.stringify({
        workspaceId,
        prepaidOnly: true,
        dailyCapCents: 500,
        weeklyCapCents: 3500,
        monthlyCapCents: 15000,
      }),
    });
    expect(outsiderBudget.status).toBe(403);

    // 4. Owner sets USD $5/day prepaid policy
    const ownerBudget = await fetch(`${baseUrl}/v1/financial/policies`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        workspaceId,
        prepaidOnly: true,
        dailyCapCents: 500,
        weeklyCapCents: 3500,
        monthlyCapCents: 15000,
      }),
    });
    expect(ownerBudget.status).toBe(200);

    // 5. Owner submits and leases a paid NEXUS job
    const submitJob = await fetch(`${baseUrl}/v1/nexus/jobs`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        workspaceId,
        jobType: "apex.briefing",
        idempotencyKey: "http-job-1",
        estimatedCostCents: 20,
        provider: "neokens",
        prepaidWalletVerified: true,
      }),
    });
    expect(submitJob.status).toBe(201);

    const leaseJob = await fetch(`${baseUrl}/v1/nexus/jobs/lease`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ workspaceId, workerId: "worker-e2e" }),
    });
    expect(leaseJob.status).toBe(200);
    const leased = (await leaseJob.json()) as { job: { status: string; leasedBy: string } };
    expect(leased.job.status).toBe("leased");
    expect(leased.job.leasedBy).toBe("worker-e2e");

    // 6. Owner activates emergency halt -> subsequent paid NEXUS job fails with 423
    const haltRes = await fetch(`${baseUrl}/v1/controls/emergency`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        workspaceId,
        scopeType: "global_paid_execution",
        scopeId: "global",
        halted: true,
        reason: "E2E emergency stop verification",
      }),
    });
    expect(haltRes.status).toBe(200);

    const blockedJob = await fetch(`${baseUrl}/v1/nexus/jobs`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        workspaceId,
        jobType: "apex.briefing",
        idempotencyKey: "http-job-2",
        estimatedCostCents: 20,
        provider: "neokens",
        prepaidWalletVerified: true,
      }),
    });
    expect(blockedJob.status).toBe(423);

    // 7. Hermes dispatch with unconfigured transport fails closed (503)
    const hermesRes = await fetch(`${baseUrl}/v1/hermes/dispatches`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        workspaceId,
        idempotencyKey: "http-msg-1",
        channel: "email",
        recipient: "test@example.com",
        body: "Hello",
        respectQuietHours: false,
      }),
    });
    expect(hermesRes.status).toBe(503);
    expect(PublicErrorEnvelopeSchema.parse(await hermesRes.json()).error.code).toBe(
      "TRANSPORT_UNCONFIGURED",
    );
  });
});
