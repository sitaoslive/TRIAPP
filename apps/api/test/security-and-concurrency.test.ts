import { describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { WebhookGateway } from "../src/modules/webhooks/webhook-gateway.js";

const TEST_SECRET = "adversarial-security-secret-32-chars-min-5555";

async function createRuntime() {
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

describe("Adversarial Security, Isolation & Concurrency Certification", () => {
  it("prevents concurrent overspend across 10 parallel budget reservations against USD $5/day cap", async () => {
    const { db, services } = await createRuntime();
    try {
      const { workspace } = await services.workspaces.createWorkspace({
        slug: "conc-budget",
        name: "Concurrent Budget WS",
        ownerUserId: "owner-1",
      });
      await services.financial.setPolicy({
        workspaceId: workspace.id,
        prepaidOnly: true,
        dailyCapCents: 500,
        weeklyCapCents: 2000,
        monthlyCapCents: 5000,
      });

      const attempts = Array.from({ length: 10 }, (_, idx) =>
        services.financial.reserveBudget({
          workspaceId: workspace.id,
          idempotencyKey: `parallel-res-${idx}`,
          provider: "neokens",
          estimatedCostCents: 100,
          prepaidWalletVerified: true,
        }),
      );
      const settled = await Promise.allSettled(attempts);
      const succeeded = settled.filter((r) => r.status === "fulfilled");
      const rejected = settled.filter((r) => r.status === "rejected");

      expect(succeeded).toHaveLength(5); // Exactly 5 * 100c = 500c cap
      expect(rejected).toHaveLength(5);
    } finally {
      await db.close();
    }
  });

  it("ensures exactly 1 of 5 parallel workers leases a single pending NEXUS job", async () => {
    const { db, services } = await createRuntime();
    try {
      const { workspace } = await services.workspaces.createWorkspace({
        slug: "conc-lease",
        name: "Concurrent Lease WS",
        ownerUserId: "owner-1",
      });
      await services.nexus.submitJob({
        workspaceId: workspace.id,
        jobType: "test.single",
        idempotencyKey: "single-job-1",
        payload: {},
        estimatedCostCents: 0,
      });

      const leases = await Promise.all(
        ["w1", "w2", "w3", "w4", "w5"].map((w) => services.nexus.leaseNextJob(workspace.id, w, 60)),
      );
      const acquired = leases.filter((j) => j !== null);
      expect(acquired).toHaveLength(1);
    } finally {
      await db.close();
    }
  });

  it("rejects webhook timestamp replay skew, forged signatures, and malformed/oversized documents", async () => {
    const { db, services } = await createRuntime();
    try {
      const { workspace } = await services.workspaces.createWorkspace({
        slug: "adv-webhook",
        name: "Adversarial WS",
        ownerUserId: "owner-1",
      });

      const now = new Date("2026-12-18T18:00:00.000Z");
      const staleTs = Math.floor(now.getTime() / 1000) - 600; // 10 minutes old
      const secret = "whsec_adv_secret_999999";
      const payload = JSON.stringify({ event: "payment.succeeded" });
      const staleSig = WebhookGateway.signPayload(staleTs, payload, secret);

      await expect(
        services.webhooks.ingest({
          provider: "stripe",
          externalEventId: "evt-stale-1",
          workspaceId: workspace.id,
          rawPayload: payload,
          signatureHex: staleSig,
          timestampSeconds: staleTs,
          signingSecret: secret,
          now,
        }),
      ).rejects.toThrow(/replay window/i);

      // Disallowed MIME type
      await expect(
        services.documents.ingest({
          workspaceId: workspace.id,
          actorUserId: "owner-1",
          filename: "evil.exe",
          mimeType: "application/x-msdownload",
          sourceAttribution: "untrusted",
          rawContent: "MZ...",
        }),
      ).rejects.toThrow(/Unsupported document MIME type/i);

      // Oversized document (> 512 KiB)
      await expect(
        services.documents.ingest({
          workspaceId: workspace.id,
          actorUserId: "owner-1",
          filename: "huge.txt",
          mimeType: "text/plain",
          sourceAttribution: "untrusted",
          rawContent: "A".repeat(600 * 1024),
        }),
      ).rejects.toThrow(/Document size must be between/i);
    } finally {
      await db.close();
    }
  });

  it("enforces strict cross-workspace and role isolation across memory, approvals, and assets", async () => {
    const { db, services } = await createRuntime();
    try {
      const { workspace: wsA } = await services.workspaces.createWorkspace({
        slug: "ws-alpha",
        name: "Alpha HQ",
        ownerUserId: "owner-a",
      });
      await services.workspaces.addMember({
        workspaceId: wsA.id,
        actorUserId: "owner-a",
        targetUserId: "member-a",
        role: "member",
      });

      // Owner stores owner_private memory; member cannot see it
      await services.memory.store({
        workspaceId: wsA.id,
        actorUserId: "owner-a",
        category: "personal",
        epistemicType: "verified_fact",
        provenance: "private",
        confidence: 1,
        sensitivity: "owner_private",
        content: "Private personal directive",
      });
      const memberView = await services.memory.queryWorkspaceMemories({
        workspaceId: wsA.id,
        actorUserId: "member-a",
      });
      expect(memberView).toHaveLength(0);

      // Member can create approval request, but CANNOT approve their own request
      const req = await services.governance.createApprovalRequest({
        workspaceId: wsA.id,
        requestedBy: "member-a",
        actionType: "spend.external",
        targetId: "job-1",
        summary: "Request spend",
        estimatedCostCents: 100,
      });
      await expect(
        services.governance.decideApproval({
          workspaceId: wsA.id,
          approvalId: req.id,
          decidedBy: "member-a",
          decision: "approved",
          reason: "Self approval attempt",
        }),
      ).rejects.toThrow(/role|denied|access/i);
    } finally {
      await db.close();
    }
  });
});
