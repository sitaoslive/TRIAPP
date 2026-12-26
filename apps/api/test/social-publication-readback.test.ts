import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { buildNexusHandlers } from "../src/modules/nexus/worker-runtime.js";

describe("Social Planner — immutable publication readback", () => {
  it("rejects stale local content and binding changes without inventing media or analytics proof", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    try {
      await applyCoreSchema(db);
      const { services } = buildApiApplication({
        db, logger: createLogger("error", () => {}),
        config: loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error",
          TRINITY_AUTH_TOKEN_SECRET: randomBytes(32).toString("hex"), TRINITY_PREPAID_ONLY: "true" }),
      });
      const owner = "fixture-owner";
      const { workspace } = await services.workspaces.createWorkspace({
        slug: "publication-fixture", name: "Publication fixture", ownerUserId: owner,
      });
      const workspaceId = workspace.id;
      const campaign = await services.cinema.createCampaign({
        workspaceId, actorUserId: owner, title: "Fixture launch", commercialObjective: "Fixture", budgetCapCents: 0,
      });
      const asset = await services.assets.registerAsset({
        workspaceId, actorUserId: owner, assetType: "image", filename: "fixture.png",
        mimeType: "image/png", content: "fixture media",
      });
      const post = { id: "fixture-post", summary: "Fixture caption", status: "published",
        accountIds: ["fixture-account"], scheduleDate: "2026-12-20T15:00:00.000Z" };
      const schedule = await services.cinema.schedulePublication({
        workspaceId, actorUserId: owner, campaignId: campaign.id, channel: "instagram_reels",
        ghlAccountRef: post.accountIds[0]!, approvedAssetId: asset.id, approvedAssetVersion: asset.version,
        caption: post.summary, scheduledForIso: post.scheduleDate, idempotencyKey: "fixture-schedule",
      });
      await services.ghlSync.recordSyncMapping({
        workspaceId, locationId: "fixture-location", entityType: "social_post", internalEntityId: schedule.id,
        externalEntityId: post.id, sourceOfTruth: "ghl", verifiedReadAfterWrite: false,
      });
      vi.spyOn(services.integrations.ghlAdapter, "getConfiguredLocationId").mockReturnValue("fixture-location");
      const readback = vi.spyOn(services.integrations.ghlAdapter, "listSocialPosts");
      const confirm = { workspaceId, scheduleId: schedule.id, externalPostId: post.id };
      const handler = buildNexusHandlers(db)["social.distribution_reconcile"]!;
      const job = { id: "fixture-reconcile", workspaceId, jobType: "social.distribution_reconcile",
        payload: { postId: schedule.id, platformReceiptId: post.id }, attempt: 1, estimatedCostCents: 0 };
      const setCaption = (caption: string) => db.query("UPDATE publication_schedules SET caption=$1 WHERE id=$2", [caption, schedule.id]);
      const setMapping = (status: string) => db.query("UPDATE integration_sync_mappings SET sync_status=$1 WHERE internal_entity_id=$2", [status, schedule.id]);
      const evidenceCount = async () => Number((await db.query<{ n: number }>(
        "SELECT COUNT(*) AS n FROM audit_logs WHERE resource_id=$1 AND action='cinema.publication.readback'",
        [schedule.id])).rows[0]?.n);
      readback.mockImplementationOnce(async () => {
        await setCaption("Concurrent edit");
        return [post];
      });
      await expect(services.cinema.confirmPublished(confirm)).rejects.toThrow(/state changed during reconciliation/);
      expect(await evidenceCount()).toBe(0);
      expect((await handler(job)).result.status).toBe("scheduled_unverified");
      await setCaption(post.summary);
      readback.mockImplementationOnce(async () => {
        await setMapping("conflict");
        return [post];
      });
      await expect(services.cinema.confirmPublished(confirm)).rejects.toThrow(/binding changed during reconciliation/);
      expect(await evidenceCount()).toBe(0);
      await setMapping("pending_verification");
      readback.mockResolvedValueOnce([post]);
      await services.cinema.confirmPublished(confirm);
      expect(await evidenceCount()).toBe(1);
      expect((await handler(job)).result).toMatchObject({ status: "verified_published",
        verificationScope: "provider_status_account_caption_schedule", mediaVerified: false, analyticsVerified: false });

      await setCaption("Edited after verification");
      expect((await handler(job)).result.status).toBe("scheduled_unverified");
      readback.mockResolvedValueOnce([{ ...post, summary: "Edited after verification" }]);
      await expect(services.cinema.confirmPublished(confirm)).rejects.toThrow(/another publication or content version/);
      expect(await evidenceCount()).toBe(1);
      await setCaption(post.summary);
      await db.query("UPDATE publication_schedules SET scheduled_for=$1 WHERE id=$2", ["2026-12-20T16:00:00.000Z", schedule.id]);
      expect((await handler(job)).result.status).toBe("scheduled_unverified");
      await db.query("UPDATE publication_schedules SET scheduled_for=$1 WHERE id=$2", [post.scheduleDate, schedule.id]);
      await setMapping("conflict");
      expect((await handler(job)).result.status).toBe("scheduled_unverified");
      await setMapping("pending_verification");
      expect((await handler(job)).result.status).toBe("verified_published");
    } finally {
      vi.restoreAllMocks();
      await db.close();
    }
  });
});
