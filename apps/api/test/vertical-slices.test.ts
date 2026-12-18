import { describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { WebhookGateway } from "../src/modules/webhooks/webhook-gateway.js";

const TEST_SECRET = "vertical-slice-secret-32-chars-minimum-0001";

async function createTestRuntime() {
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
  return { db, services: app.services };
}

describe("Prompt 02 Sections 57–60: Four Complete Vertical Slices", () => {
  it("Vertical Slice 1 (Section 57): Personal HQ APEX mission -> budget -> SENTINEL -> asset evidence -> completed", async () => {
    const { db, services } = await createTestRuntime();
    try {
      const ownerId = "owner-daniela";
      const { workspace: personalHq } = await services.workspaces.createWorkspace({
        slug: "personal-hq",
        name: "Personal HQ",
        ownerUserId: ownerId,
      });

      await services.financial.setPolicy({
        workspaceId: personalHq.id,
        prepaidOnly: true,
        dailyCapCents: 500,
        weeklyCapCents: 2000,
        monthlyCapCents: 5000,
      });

      await services.memory.store({
        workspaceId: personalHq.id,
        actorUserId: ownerId,
        category: "executive",
        epistemicType: "verified_fact",
        provenance: "owner-directive",
        confidence: 1,
        sensitivity: "owner_private",
        content: "Q1 objective: launch verified digital product line under USD $5/day spend",
      });

      const project = await services.missions.createProject({
        workspaceId: personalHq.id,
        actorUserId: ownerId,
        name: "Q1 Executive Plan",
        objective: "Prepare structured project plan",
      });

      const apexManifest = services.agents.get("agent-apex-omni");
      expect(apexManifest.name).toBe("APEX");

      const mission = await services.missions.createMission({
        workspaceId: personalHq.id,
        projectId: project.id,
        actorUserId: ownerId,
        objective: "Generate structured Q1 execution plan",
        priority: "high",
        autonomyLevel: 2,
        budgetCapCents: 100,
        stopConditions: ["budget_cap_reached", "sentinel_critical_defect"],
      });

      const job = await services.nexus.submitJob({
        workspaceId: personalHq.id,
        jobType: "apex.plan.generate",
        idempotencyKey: `mission:${mission.id}`,
        payload: { missionId: mission.id, agentId: apexManifest.agentId },
        estimatedCostCents: 25,
        provider: "neokens",
        prepaidWalletVerified: true,
      });

      const leased = await services.nexus.leaseNextJob(personalHq.id, "worker-slice-1", 60);
      expect(leased?.id).toBe(job.id);

      const evidenceAsset = await services.assets.registerAsset({
        workspaceId: personalHq.id,
        actorUserId: ownerId,
        assetType: "agent_evidence",
        filename: "q1-plan.md",
        mimeType: "text/markdown",
        content: "# Structured Q1 Plan\n1. Verify foundation\n2. Launch digital product",
      });

      await services.nexus.completeJob({
        workspaceId: personalHq.id,
        jobId: job.id,
        workerId: "worker-slice-1",
        result: { assetId: evidenceAsset.id, checksum: evidenceAsset.sha256Checksum },
        actualCostCents: 20,
      });

      const inspection = await services.missions.recordSentinelInspection({
        workspaceId: personalHq.id,
        targetType: "mission_output",
        targetId: mission.id,
        criticalDefects: [],
        evidenceSummary: `Verified asset ${evidenceAsset.id} (${evidenceAsset.sha256Checksum})`,
      });
      expect(inspection.passed).toBe(true);

      const completed = await services.missions.completeMissionWithSentinelEvidence({
        workspaceId: personalHq.id,
        missionId: mission.id,
        actorUserId: ownerId,
      });
      expect(completed.status).toBe("completed");
    } finally {
      await db.close();
    }
  });

  it("Vertical Slice 2 (Section 58): Independent Art workspace & sculpture project leaves Personal HQ untouched", async () => {
    const { db, services } = await createTestRuntime();
    try {
      const ownerId = "owner-daniela";
      const { workspace: personalHq } = await services.workspaces.createWorkspace({
        slug: "personal-hq",
        name: "Personal HQ",
        ownerUserId: ownerId,
      });
      const { workspace: artWs } = await services.workspaces.createWorkspace({
        slug: "atome-sculpture",
        name: "Atomé Sculpture Studio",
        ownerUserId: ownerId,
      });

      await services.financial.setPolicy({
        workspaceId: artWs.id,
        prepaidOnly: true,
        dailyCapCents: 300,
        weeklyCapCents: 1500,
        monthlyCapCents: 4000,
      });

      const artProject = await services.missions.createProject({
        workspaceId: artWs.id,
        actorUserId: ownerId,
        name: "Bronze Horizon Series",
        objective: "Sculpture concept development and fabrication planning",
      });

      await services.memory.store({
        workspaceId: artWs.id,
        actorUserId: ownerId,
        category: "creative",
        epistemicType: "decision",
        provenance: "studio-brief",
        confidence: 0.95,
        sensitivity: "internal",
        content: "Primary material study: cast bronze with matte obsidian patina",
      });

      const artAsset = await services.assets.registerAsset({
        workspaceId: artWs.id,
        actorUserId: ownerId,
        assetType: "art_design",
        filename: "horizon-spec.md",
        mimeType: "text/markdown",
        content: "# Sculpture Concept Specification",
      });

      // Verify strict isolation: Personal HQ has zero memories and cannot fetch Art workspace asset
      const personalMemories = await services.memory.queryWorkspaceMemories({
        workspaceId: personalHq.id,
        actorUserId: ownerId,
      });
      expect(personalMemories).toHaveLength(0);

      await expect(
        services.assets.getAsset({
          workspaceId: personalHq.id,
          actorUserId: ownerId,
          assetId: artAsset.id,
        }),
      ).rejects.toThrow(/not found/i);

      expect(artProject.workspaceId).toBe(artWs.id);
    } finally {
      await db.close();
    }
  });

  it("Vertical Slice 3 (Section 59): Commercial sandbox webhook -> order -> payment -> entitlement with replay safety", async () => {
    const { db, services } = await createTestRuntime();
    try {
      const ownerId = "owner-daniela";
      const { workspace } = await services.workspaces.createWorkspace({
        slug: "trinity-store",
        name: "Trinity Store",
        ownerUserId: ownerId,
      });

      const product = await services.commerce.registerProduct({
        workspaceId: workspace.id,
        code: "TTS-SANDBOX",
        name: "TRINITY TO START (Sandbox)",
        priceCents: 1300,
        stripePriceId: "price_sandbox_tts13",
        checkoutEnabled: true,
      });

      const order = await services.commerce.createOrder({
        workspaceId: workspace.id,
        productId: product.id,
        customerRef: "synthetic_cust_1",
      });

      const signingSecret = "whsec_sandbox_test_secret_123456";
      const now = new Date("2026-12-18T18:00:00.000Z");
      const ts = Math.floor(now.getTime() / 1000);
      const rawPayload = JSON.stringify({ event: "checkout.session.completed", orderId: order.id });
      const sig = WebhookGateway.signPayload(ts, rawPayload, signingSecret);

      // Forged signature rejected
      await expect(
        services.webhooks.ingest({
          provider: "stripe",
          externalEventId: "evt_sandbox_001",
          workspaceId: workspace.id,
          rawPayload,
          signatureHex: "0".repeat(64),
          timestampSeconds: ts,
          signingSecret,
          now,
        }),
      ).rejects.toThrow(/signature verification failed/i);

      // Valid webhook accepted once, replay returns duplicate
      const firstWebhook = await services.webhooks.ingest({
        provider: "stripe",
        externalEventId: "evt_sandbox_001",
        workspaceId: workspace.id,
        rawPayload,
        signatureHex: sig,
        timestampSeconds: ts,
        signingSecret,
        now,
      });
      expect(firstWebhook.status).toBe("accepted");

      const replayWebhook = await services.webhooks.ingest({
        provider: "stripe",
        externalEventId: "evt_sandbox_001",
        workspaceId: workspace.id,
        rawPayload,
        signatureHex: sig,
        timestampSeconds: ts,
        signingSecret,
        now,
      });
      expect(replayWebhook.status).toBe("duplicate");
      expect(replayWebhook.receiptId).toBe(firstWebhook.receiptId);

      // Payment verification & entitlement grant + idempotent replay
      const firstGrant = await services.commerce.verifyPaymentAndGrantEntitlement({
        workspaceId: workspace.id,
        orderId: order.id,
        externalPaymentId: "pi_sandbox_001",
        paymentFeeCents: 68,
        paymentSignatureVerified: true,
        now,
      });
      expect(firstGrant.deduplicated).toBe(false);
      expect(firstGrant.entitlement.status).toBe("active");

      const replayGrant = await services.commerce.verifyPaymentAndGrantEntitlement({
        workspaceId: workspace.id,
        orderId: order.id,
        externalPaymentId: "pi_sandbox_001",
        paymentFeeCents: 68,
        paymentSignatureVerified: true,
        now,
      });
      expect(replayGrant.deduplicated).toBe(true);

      const pnl = await services.commerce.computeVerifiedProfitLoss(workspace.id);
      expect(pnl.collectedRevenueCents).toBe(1300);
      expect(pnl.netProfitCents).toBe(1232);
    } finally {
      await db.close();
    }
  });

  it("Vertical Slice 4 (Section 60): Worker crash -> expired lease recovery -> idempotent completion", async () => {
    const { db, services } = await createTestRuntime();
    try {
      const ownerId = "owner-daniela";
      const { workspace } = await services.workspaces.createWorkspace({
        slug: "recovery-hq",
        name: "Recovery HQ",
        ownerUserId: ownerId,
      });

      const t0 = new Date("2026-12-18T18:00:00.000Z");
      const job = await services.nexus.submitJob({
        workspaceId: workspace.id,
        jobType: "recovery.test",
        idempotencyKey: "recovery-idem-1",
        payload: { step: "process" },
        estimatedCostCents: 0,
        now: t0,
      });

      // Worker 1 leases the job for 30s and crashes without completing
      const lease1 = await services.nexus.leaseNextJob(workspace.id, "worker-crashed", 30, t0);
      expect(lease1?.leasedBy).toBe("worker-crashed");

      // At t0 + 10s, lease is still active so Worker 2 gets null
      const tooEarly = await services.nexus.leaseNextJob(
        workspace.id,
        "worker-recovery",
        60,
        new Date(t0.getTime() + 10_000),
      );
      expect(tooEarly).toBeNull();

      // At t0 + 45s, lease expired -> Worker 2 recovers and completes the job
      const tRecover = new Date(t0.getTime() + 45_000);
      const lease2 = await services.nexus.leaseNextJob(workspace.id, "worker-recovery", 60, tRecover);
      expect(lease2?.id).toBe(job.id);
      expect(lease2?.leasedBy).toBe("worker-recovery");

      // Crashed worker attempting late completion must be rejected
      await expect(
        services.nexus.completeJob({
          workspaceId: workspace.id,
          jobId: job.id,
          workerId: "worker-crashed",
          result: { stale: true },
          now: tRecover,
        }),
      ).rejects.toThrow(/not actively leased/i);

      const completed = await services.nexus.completeJob({
        workspaceId: workspace.id,
        jobId: job.id,
        workerId: "worker-recovery",
        result: { recovered: true },
        now: tRecover,
      });
      expect(completed.status).toBe("completed");
    } finally {
      await db.close();
    }
  });

  it("Feature Flags (Section 12): defaults disabled and honors global emergency disablement", async () => {
    const { db, services } = await createTestRuntime();
    try {
      expect(await services.flags.isEnabled("commercial.auto_publish", "workspace", "ws-1")).toBe(false);

      await services.flags.setFlag({
        flagKey: "commercial.auto_publish",
        scopeType: "workspace",
        scopeId: "ws-1",
        enabled: true,
        owner: "owner-daniela",
        purpose: "Enable verified publishing for ws-1",
        rollbackBehavior: "Set enabled=false",
      });
      expect(await services.flags.isEnabled("commercial.auto_publish", "workspace", "ws-1")).toBe(true);

      // Global disablement overrides workspace flag
      await services.flags.setFlag({
        flagKey: "commercial.auto_publish",
        scopeType: "global",
        scopeId: "global",
        enabled: false,
        owner: "owner-daniela",
        purpose: "Emergency global pause",
        rollbackBehavior: "Re-enable after review",
      });
      expect(await services.flags.isEnabled("commercial.auto_publish", "workspace", "ws-1")).toBe(false);
    } finally {
      await db.close();
    }
  });
});
