import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { approvalPayloadHash } from "../src/modules/governance/governance-service.js";
import { buildNexusHandlers } from "../src/modules/nexus/worker-runtime.js";
import { fetchSocialPublicationCalendar, requestSocialPublicationApproval } from "../../web/src/lib/api-client.js";

async function setupPublicationFixture(db: SqliteDatabaseClient) {
  await applyCoreSchema(db);
  const app = buildApiApplication({
    db, logger: createLogger("error", () => {}),
    config: loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error",
      TRINITY_AUTH_TOKEN_SECRET: randomBytes(32).toString("hex"), TRINITY_PREPAID_ONLY: "true" }),
  });
  const { services } = app;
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
  return { app, services, owner, workspaceId, campaign, asset, post, schedule };
}

describe("Social Planner — immutable publication readback", () => {
  it("rejects stale local content and binding changes without inventing media or analytics proof", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    try {
      const { services, owner, workspaceId, post, schedule } = await setupPublicationFixture(db);
      const calendar = async () => (await services.phone.ghlSyncRecords({ workspaceId, actorUserId: owner })).publicationCalendar.items;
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
      expect((await calendar())[0]?.readback.state).toBe("unverified");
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
      expect((await calendar())[0]).toMatchObject({ id: schedule.id, status: "published",
        readback: { state: "verified_published", scope: "provider_status_account_caption_schedule" },
        mediaVerified: false, analyticsVerified: false });

      await setCaption("Edited after verification");
      expect((await handler(job)).result.status).toBe("scheduled_unverified");
      expect((await calendar())[0]?.readback.state).toBe("unverified");
      readback.mockResolvedValueOnce([{ ...post, summary: "Edited after verification" }]);
      await expect(services.cinema.confirmPublished(confirm)).rejects.toThrow(/another publication or content version/);
      expect(await evidenceCount()).toBe(1);
      await setCaption(post.summary);
      await db.query("UPDATE publication_schedules SET scheduled_for=$1 WHERE id=$2", ["2026-12-20T16:00:00.000Z", schedule.id]);
      expect((await handler(job)).result.status).toBe("scheduled_unverified");
      await db.query("UPDATE publication_schedules SET scheduled_for=$1 WHERE id=$2", [post.scheduleDate, schedule.id]);
      await setMapping("conflict");
      expect((await handler(job)).result.status).toBe("scheduled_unverified");
      expect((await calendar())[0]?.readback.state).toBe("unverified");
      await setMapping("pending_verification");
      expect((await handler(job)).result.status).toBe("verified_published");
    } finally {
      vi.restoreAllMocks();
      await db.close();
    }
  });
  it("requires a real schedule, exact asset-bound approval and valid state; never calls a generic live executor", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    try {
      const { services, owner, workspaceId, campaign, asset, post, schedule } = await setupPublicationFixture(db);
      const transport = vi.fn(async () => ({ result: { readbackVerified: true }, actualCostCents: 0 }));
      const handler = buildNexusHandlers(db, { transports: { "social.publishing": transport } })["social.publishing"]!;
      const approvalPayload = { campaignId: campaign.id, channel: schedule.channel, ghlAccountRef: schedule.ghlAccountRef,
        approvedAssetId: asset.id, approvedAssetVersion: asset.version, assetSha256: asset.sha256Checksum,
        caption: post.summary, scheduledForIso: post.scheduleDate, timezone: schedule.timezone };
      const approve = async (actionType = "job:social.publishing") => {
        const approval = await services.governance.createApprovalRequest({
          workspaceId, requestedBy: owner, actionType, targetId: schedule.id,
          summary: "Fixture approval", payload: approvalPayload, ttlSeconds: 3600,
        });
        await services.governance.decideApproval({ workspaceId, approvalId: approval.id,
          decidedBy: owner, decision: "approved", reason: "Fixture approval" });
        return approval.id;
      };
      const valid = await approve();
      const invoke = (payload: Record<string, unknown>) => handler({ id: "fixture-social-job", workspaceId,
        jobType: "social.publishing", attempt: 1, estimatedCostCents: 0, payload });
      await expect(invoke({ sandbox: true, approvalId: valid, approvalTargetId: schedule.id }))
        .rejects.toMatchObject({ code: "PUBLICATION_REQUIRED" });
      await expect(invoke({ sandbox: true, approvalId: valid, approvalTargetId: schedule.id, postId: "different" }))
        .rejects.toMatchObject({ code: "APPROVAL_SCOPE_MISMATCH" });
      // Legacy or compromised records must still fail independently at execution.
      const missing = await approve("workflow:social.publishing");
      await db.query("UPDATE approval_requests SET target_id=$1 WHERE id=$2", ["missing", missing]);
      await expect(invoke({ sandbox: true, approvalId: missing, postId: "missing" }))
        .rejects.toMatchObject({ code: "PUBLICATION_NOT_FOUND" });
      const wrong = await approve("schedule:social.publishing");
      await db.query("UPDATE approval_requests SET payload_hash=$1 WHERE id=$2", [approvalPayloadHash({
        actionType: "schedule:social.publishing", targetId: schedule.id, estimatedCostCents: 0,
        payload: { ...approvalPayload, caption: "Wrong caption" },
      }), wrong]);
      await expect(invoke({ sandbox: true, approvalId: wrong, postId: schedule.id }))
        .rejects.toMatchObject({ code: "APPROVAL_PAYLOAD_MISMATCH" });
      await db.query("UPDATE publication_schedules SET caption=$1 WHERE id=$2", ["Edited after approval", schedule.id]);
      await expect(invoke({ sandbox: true, approvalId: valid, postId: schedule.id }))
        .rejects.toMatchObject({ code: "APPROVAL_PAYLOAD_MISMATCH" });
      await db.query("UPDATE publication_schedules SET caption=$1 WHERE id=$2", [post.summary, schedule.id]);
      await db.query("UPDATE publication_schedules SET status='cancelled' WHERE id=$1", [schedule.id]);
      await expect(invoke({ sandbox: true, approvalId: valid, postId: schedule.id }))
        .rejects.toMatchObject({ code: "PUBLICATION_STATE_INVALID" });
      await db.query("UPDATE publication_schedules SET status='scheduled', external_post_id=$1 WHERE id=$2", ["previous-receipt", schedule.id]);
      await expect(invoke({ sandbox: true, approvalId: valid, postId: schedule.id }))
        .rejects.toMatchObject({ code: "PUBLICATION_STATE_INVALID" });
      await db.query("UPDATE publication_schedules SET external_post_id=NULL WHERE id=$1", [schedule.id]);
      await db.query("UPDATE private_assets SET deleted_at=$1 WHERE id=$2", [new Date().toISOString(), asset.id]);
      await expect(invoke({ sandbox: true, approvalId: valid, postId: schedule.id }))
        .rejects.toMatchObject({ code: "PUBLICATION_NOT_FOUND" });
      await db.query("UPDATE private_assets SET deleted_at=NULL WHERE id=$1", [asset.id]);
      await db.query("UPDATE private_assets SET sha256_checksum=$1 WHERE id=$2", ["0".repeat(64), asset.id]);
      await expect(invoke({ sandbox: true, approvalId: valid, postId: schedule.id }))
        .rejects.toMatchObject({ code: "APPROVAL_PAYLOAD_MISMATCH" });
      await db.query("UPDATE private_assets SET sha256_checksum=$1 WHERE id=$2", [asset.sha256Checksum, asset.id]);
      await expect(invoke({ sandbox: true, approvalId: valid, postId: schedule.id })).resolves.toMatchObject({
        result: { status: "sandbox_executed_external_action_not_taken", externalActionTaken: false, liveVerified: false },
      });
      await expect(invoke({ approvalId: valid, postId: schedule.id })).rejects.toMatchObject({ code: "TRANSPORT_NOT_WIRED" });
      expect(transport).not.toHaveBeenCalled();
      await db.query("UPDATE approval_requests SET consumed_at=$1 WHERE id=$2", [new Date().toISOString(), valid]);
      await expect(invoke({ sandbox: true, approvalId: valid, postId: schedule.id }))
        .rejects.toMatchObject({ code: "APPROVAL_PAYLOAD_MISMATCH" });
    } finally {
      vi.restoreAllMocks();
      await db.close();
    }
  });
  it("requests canonical exact-content approval through the existing authenticated API and refuses stale decisions", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    const { app, services, owner, workspaceId, campaign, asset, post, schedule } = await setupPublicationFixture(db);
    try {
      await new Promise<void>(resolve => app.server.listen(0, "127.0.0.1", resolve));
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      const session = services.auth.signToken(owner);
      const body = { workspaceId, actionType: "job:social.publishing", targetId: schedule.id,
        summary: "Misleading requester summary", estimatedCostCents: 0 };
      const call = (changes: Record<string, unknown> = {}, token = session) => fetch(base + "/v1/approvals", {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ ...body, ...changes }),
      });
      const decide = (id: string, token = session) => fetch(base + "/v1/approvals/decide", {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ workspaceId, approvalId: id, decision: "approved", reason: "Fixture review" }),
      });
      const readback = vi.spyOn(services.integrations.ghlAdapter, "listSocialPosts");
      const firstResponse = await call();
      expect(firstResponse.status).toBe(201);
      const first = (await firstResponse.json() as { approval: { id: string; summary: string } }).approval;
      expect(first.summary).toContain(post.summary);
      expect(first.summary).not.toContain(body.summary);
      const pendingRequests = await Promise.all(Array.from({ length: 4 }, () =>
        requestSocialPublicationApproval(base, workspaceId, session, schedule.id)));
      const pending = pendingRequests[0]!;
      expect(new Set(pendingRequests.map(item => item.id))).toEqual(new Set([first.id]));
      expect(pending.id).toBe(first.id);
      expect(pending.status).toBe("pending");
      expect(pending.payloadHash).toBe(approvalPayloadHash({
        actionType: body.actionType, targetId: schedule.id, estimatedCostCents: 0,
        payload: { campaignId: campaign.id, channel: schedule.channel, ghlAccountRef: schedule.ghlAccountRef,
          approvedAssetId: asset.id, approvedAssetVersion: asset.version, assetSha256: asset.sha256Checksum,
          caption: post.summary, scheduledForIso: post.scheduleDate, timezone: schedule.timezone },
      }));
      expect((await call({ payload: { caption: "Forged" } })).status).toBe(409);
      expect((await call({ estimatedCostCents: 1 })).status).toBe(400);
      expect((await call({ targetId: "missing" })).status).toBe(404);
      await services.workspaces.addMember({ workspaceId, actorUserId: owner, targetUserId: "fixture-member", role: "member" });
      expect((await decide(first.id, services.auth.signToken("fixture-member"))).status).toBe(403);
      expect((await call({}, services.auth.signToken("unrelated-user"))).status).toBe(403);
      const another = await services.workspaces.createWorkspace({ slug: "another-publication-fixture", name: "Another fixture", ownerUserId: owner });
      expect((await call({ workspaceId: another.workspace.id })).status).toBe(404);
      await db.query("UPDATE publication_schedules SET caption=$1 WHERE id=$2", ["Revised draft", schedule.id]);
      expect((await decide(first.id)).status).toBe(409);
      const revised = await requestSocialPublicationApproval(base, workspaceId, session, schedule.id);
      expect(revised.id).not.toBe(first.id);
      expect(revised.payloadHash).not.toBe(pending.payloadHash);
      expect(revised.summary).toContain("Revised draft");
      expect((await decide(revised.id)).status).toBe(200);
      const reused = await requestSocialPublicationApproval(base, workspaceId, session, schedule.id);
      expect(reused.id).toBe(revised.id);
      expect(reused.status).toBe("approved");
      const handler = buildNexusHandlers(db)["social.publishing"]!;
      expect((await handler({ id: "fixture-approved-job", workspaceId, jobType: "social.publishing",
        attempt: 1, estimatedCostCents: 0, payload: { sandbox: true, approvalId: revised.id, postId: schedule.id } })).result)
        .toMatchObject({ externalActionTaken: false, liveVerified: false });
      expect((await db.query("SELECT status, external_post_id FROM publication_schedules WHERE id=$1", [schedule.id])).rows[0])
        .toMatchObject({ status: "scheduled", external_post_id: null });
      expect(readback).not.toHaveBeenCalled();
      expect((await db.query("SELECT id FROM approval_requests WHERE workspace_id=$1", [workspaceId])).rowCount).toBe(2);
      await db.query("UPDATE publication_schedules SET status='cancelled' WHERE id=$1", [schedule.id]);
      expect((await call()).status).toBe(409);
    } finally {
      vi.restoreAllMocks();
      await new Promise<void>(resolve => app.server.close(() => resolve()));
      await db.close();
    }
  });
  it("lists real workspace schedules over the authenticated web client without querying the provider", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    const { app, services, owner, workspaceId, campaign, asset, schedule } = await setupPublicationFixture(db);
    try {
      await new Promise<void>(resolve => app.server.listen(0, "127.0.0.1", resolve));
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      const session = services.auth.signToken(owner);
      const readback = vi.spyOn(services.integrations.ghlAdapter, "listSocialPosts");
      const second = await services.cinema.schedulePublication({
        workspaceId, actorUserId: owner, campaignId: campaign.id, channel: "instagram_carousel",
        ghlAccountRef: "fixture-account", approvedAssetId: asset.id, approvedAssetVersion: asset.version,
        caption: "Carousel fixture", scheduledForIso: "2026-12-19T15:00:00Z",
        timezone: "America/Bogota", idempotencyKey: "fixture-carousel",
      });
      const data = await fetchSocialPublicationCalendar(base, workspaceId, session);
      expect(data.source).toBe("stored_publication_state");
      expect(data.limit).toBe(100);
      expect(data.items.map(item => item.id)).toEqual([second.id, schedule.id]);
      expect(data.items.every(item => item.readback.state === "unverified" && !item.mediaVerified && !item.analyticsVerified)).toBe(true);
      const other = await services.workspaces.createWorkspace({ slug: "other-fixture", name: "Other fixture", ownerUserId: "another-owner" });
      await expect(fetchSocialPublicationCalendar(base, other.workspace.id, session)).rejects.toThrow(/HTTP 403/);
      expect((await fetchSocialPublicationCalendar(base, other.workspace.id, services.auth.signToken("another-owner"))).items).toEqual([]);
      // A claimed local published state must not masquerade as provider proof.
      await db.query("UPDATE publication_schedules SET status='published', external_post_id=$1 WHERE id=$2",
        ["unverified-receipt", schedule.id]);
      const historical = (await fetchSocialPublicationCalendar(base, workspaceId, session)).items.find(item => item.id === schedule.id);
      expect(historical).toMatchObject({ status: "published", readback: { state: "unverified" } });
      for (let i = 0; i < 100; i += 1) {
        await services.cinema.schedulePublication({
          workspaceId, actorUserId: owner, campaignId: campaign.id, channel: "instagram_reels",
          ghlAccountRef: "fixture-account", approvedAssetId: asset.id, approvedAssetVersion: asset.version,
          caption: "Bounded fixture", scheduledForIso: new Date(Date.UTC(2026, 11, 21, 15, i)).toISOString(),
          idempotencyKey: "bounded-" + i,
        });
      }
      const bounded = await fetchSocialPublicationCalendar(base, workspaceId, session);
      expect(bounded.items).toHaveLength(100);
      expect(bounded.items[0]?.id).toBe(second.id);
      expect(bounded.items.every(item => item.status === "scheduled")).toBe(true);
      expect(readback).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      await new Promise<void>(resolve => app.server.close(() => resolve()));
      await db.close();
    }
  });
});
