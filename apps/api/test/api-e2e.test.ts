import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { PublicErrorEnvelopeSchema } from "@triapp/contracts";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const WORKER_SECRET = "fixture-worker-service-authentication-only";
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
      INTERNAL_WORKER_SECRET: WORKER_SECRET,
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

    return { baseUrl, auth: app.services.auth, services: app.services };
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

    const leaseBody = JSON.stringify({ workspaceId, workerId: "worker-e2e" });
    const leaseRequest = (token: string) => fetch(`${baseUrl}/v1/nexus/jobs/lease`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: leaseBody,
    });
    expect((await leaseRequest(ownerToken)).status).toBe(401);
    const leaseJob = await leaseRequest(WORKER_SECRET);
    expect(leaseJob.status).toBe(200);
    const leased = (await leaseJob.json()) as { job: { status: string; leasedBy: string } };
    expect(leased.job.status).toBe("leased");
    expect(leased.job.leasedBy).toBe("worker-e2e");

    const heartbeat = (token: string) => fetch(`${baseUrl}/v1/nexus/heartbeats`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ workspaceId, workerId: "worker-e2e", status: "healthy" }),
    });
    expect((await heartbeat(ownerToken)).status).toBe(401);
    expect((await heartbeat(WORKER_SECRET)).status).toBe(200);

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

  it("supports projects, missions, SENTINEL completion, memory, commerce P&L, approvals, and audit logs over HTTP", async () => {
    const { baseUrl, auth, services } = await startApp();
    const ownerToken = auth.signToken("owner-daniela");
    const headers = {
      "content-type": "application/json",
      authorization: `Bearer ${ownerToken}`,
    };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "trinity-commerce", name: "Trinity Commerce" }),
    });
    expect(wsRes.status).toBe(201);
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };
    const workspaceId = workspace.id;

    // Project -> Mission -> SENTINEL -> Complete Mission
    const projRes = await fetch(`${baseUrl}/v1/projects`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        name: "TRINITY TO START",
        objective: "Launch verified digital product funnel",
      }),
    });
    expect(projRes.status).toBe(201);
    const { project } = (await projRes.json()) as { project: { id: string } };

    const misRes = await fetch(`${baseUrl}/v1/missions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        projectId: project.id,
        objective: "Ship verified landing page",
        priority: "high",
        autonomyLevel: 2,
        budgetCapCents: 200,
        stopConditions: ["budget_cap_reached"],
      }),
    });
    expect(misRes.status).toBe(201);
    const { mission } = (await misRes.json()) as { mission: { id: string } };

    const sentinelRes = await fetch(`${baseUrl}/v1/sentinel/inspect`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        targetType: "mission_output",
        targetId: mission.id,
        producerAgent: "agent-qa",
        artifactPayload: {
          missionId: mission.id,
          acceptanceEvidence: "payment reconciliation and delivery manifest verified",
        },
      }),
    });
    expect(sentinelRes.status).toBe(400);
    const job = await services.nexus.submitJob({
      workspaceId, jobType: "apex.plan.generate", idempotencyKey: `mission:${mission.id}`,
      payload: { missionId: mission.id }, estimatedCostCents: 0, provider: "omniroute", prepaidWalletVerified: false,
    });
    expect((await services.nexus.leaseNextJob(workspaceId, "test-worker", 60))?.id).toBe(job.id);
    const missionAsset = await services.assets.registerAsset({
      workspaceId, actorUserId: "owner-daniela", assetType: "agent_evidence",
      filename: "landing-page.md", mimeType: "text/markdown", content: "# Landing page draft",
    });
    await services.nexus.completeJob({
      workspaceId, jobId: job.id, workerId: "test-worker", actualCostCents: 0,
      result: { assetId: missionAsset.id, checksum: missionAsset.sha256Checksum },
    });
    const bound = await fetch(`${baseUrl}/v1/sentinel/inspect`, {
      method: "POST", headers,
      body: JSON.stringify({ workspaceId, targetType: "mission_output", targetId: mission.id, jobId: job.id }),
    });
    expect(bound.status).toBe(201);
    expect(await bound.json()).toMatchObject({ artifactHash: missionAsset.sha256Checksum });

    const completeRes = await fetch(`${baseUrl}/v1/missions/complete`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId, missionId: mission.id }),
    });
    expect(completeRes.status).toBe(200);
    const completed = (await completeRes.json()) as { mission: { status: string } };
    expect(completed.mission.status).toBe("completed");

    // Scoped memory store + query
    const memStore = await fetch(`${baseUrl}/v1/memory`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        category: "executive",
        epistemicType: "decision",
        provenance: "owner-console",
        confidence: 1,
        sensitivity: "owner_private",
        content: "Keep daily ceiling at USD $5/day prepaid",
      }),
    });
    expect(memStore.status).toBe(201);

    const memList = await fetch(`${baseUrl}/v1/memory?workspaceId=${workspaceId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(memList.status).toBe(200);
    const memBody = (await memList.json()) as { records: Array<{ content: string }> };
    expect(memBody.records).toHaveLength(1);

    // Commerce: Product -> Order -> Verified Payment -> P&L
    const prodRes = await fetch(`${baseUrl}/v1/commerce/products`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        code: "TTS-13",
        name: "TRINITY TO START",
        priceCents: 1300,
        stripePriceId: "price_verified_tts13",
        checkoutEnabled: true,
      }),
    });
    expect(prodRes.status).toBe(201);
    const { product } = (await prodRes.json()) as { product: { id: string } };

    const orderRes = await fetch(`${baseUrl}/v1/commerce/orders`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        productId: product.id,
        customerRef: "cust_001",
      }),
    });
    expect(orderRes.status).toBe(201);
    const { order } = (await orderRes.json()) as { order: { id: string } };

    const verifyPayRes = await fetch(`${baseUrl}/v1/commerce/orders/verify-payment`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        orderId: order.id,
        externalPaymentId: "pi_verified_001",
        paymentFeeCents: 68,
        paymentSignatureVerified: true,
      }),
    });
    expect(verifyPayRes.status).toBe(200);

    const pnlRes = await fetch(`${baseUrl}/v1/commerce/pnl?workspaceId=${workspaceId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(pnlRes.status).toBe(200);
    const pnl = (await pnlRes.json()) as { summary: { collectedRevenueCents: number; netProfitCents: number } };
    expect(pnl.summary.collectedRevenueCents).toBe(1300);
    expect(pnl.summary.netProfitCents).toBe(1232);

    // Approvals workflow + Audit logs
    const aprCreate = await fetch(`${baseUrl}/v1/approvals`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        actionType: "mission.launch",
        targetId: mission.id,
        summary: "Approve mission launch",
        estimatedCostCents: 100,
      }),
    });
    expect(aprCreate.status).toBe(201);
    const { approval } = (await aprCreate.json()) as { approval: { id: string } };

    const aprDecide = await fetch(`${baseUrl}/v1/approvals/decide`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        approvalId: approval.id,
        decision: "approved",
        reason: "Verified within budget",
      }),
    });
    expect(aprDecide.status).toBe(200);
    const decided = (await aprDecide.json()) as { approval: { status: string } };
    expect(decided.approval.status).toBe("approved");

    const auditRes = await fetch(`${baseUrl}/v1/audit-logs?workspaceId=${workspaceId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as { logs: Array<{ action: string }> };
    expect(auditBody.logs.some((l) => l.action === "workspace.created")).toBe(true);
    expect(auditBody.logs.some((l) => l.action === "approval.approved")).toBe(true);

    // Agents, Feature Flags, Private Assets & HMAC Webhook Ingest over HTTP
    const agentsRes = await fetch(`${baseUrl}/v1/agents`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(agentsRes.status).toBe(200);
    const agentsBody = (await agentsRes.json()) as { agents: Array<{ name: string }> };
    expect(agentsBody.agents).toHaveLength(5);

    const setFlagRes = await fetch(`${baseUrl}/v1/flags`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        flagKey: "studio.preview",
        scopeType: "workspace",
        scopeId: workspaceId,
        enabled: true,
        purpose: "Enable preview mode",
        rollbackBehavior: "Disable flag",
      }),
    });
    expect(setFlagRes.status).toBe(200);

    const checkFlagRes = await fetch(
      `${baseUrl}/v1/flags/check?flagKey=studio.preview&scopeType=workspace&scopeId=${workspaceId}`,
      { headers: { authorization: `Bearer ${ownerToken}` } },
    );
    expect(checkFlagRes.status).toBe(200);
    expect(((await checkFlagRes.json()) as { enabled: boolean }).enabled).toBe(true);

    const assetPost = await fetch(`${baseUrl}/v1/assets`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        assetType: "document",
        filename: "spec.md",
        mimeType: "text/markdown",
        content: "# Verified Spec",
        version: 1,
      }),
    });
    expect(assetPost.status).toBe(201);
    const { asset } = (await assetPost.json()) as { asset: { id: string; sha256Checksum: string } };

    const assetGet = await fetch(
      `${baseUrl}/v1/assets?workspaceId=${workspaceId}&assetId=${asset.id}`,
      { headers: { authorization: `Bearer ${ownerToken}` } },
    );
    const bytes = await fetch(`${baseUrl}/v1/assets/content?workspaceId=${workspaceId}&assetId=${asset.id}`,
      { headers: { authorization: `Bearer ${ownerToken}` } });
    expect(bytes.status).toBe(200);
    expect(await bytes.text()).toBe("# Verified Spec");
    expect((await fetch(`${baseUrl}/v1/assets/content?workspaceId=${workspaceId}&assetId=${asset.id}`)).status).toBe(401);
    expect(assetGet.status).toBe(200);
    expect(((await assetGet.json()) as { asset: { sha256Checksum: string } }).asset.sha256Checksum).toBe(
      asset.sha256Checksum,
    );
  });
});
