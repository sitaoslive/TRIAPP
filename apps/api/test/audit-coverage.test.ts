import { publicationApprovalTarget } from "../src/modules/cinema/cinema-service.js";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { ProactiveTriggerEvaluator } from "../src/modules/proactive/proactive-evaluator.js";

const TEST_SECRET = "audit-coverage-secret-minimum-32-chars-4444";

describe("Full Audit Coverage: Restart-Safe Proactive Deduplication & All Wired Cinema/Hermes Routes", () => {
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
    return { baseUrl, db, services: app.services };
  }

  it("persists proactive trigger deduplication across service restarts via event_outbox", async () => {
    const { db, services } = await startApp();
    const { workspace } = await services.workspaces.createWorkspace({
      slug: "durable-proactive",
      name: "Durable Proactive",
      ownerUserId: "owner-1",
    });

    const first = await services.proactive.evaluate({
      workspaceId: workspace.id,
      actorUserId: "owner-1",
      eventId: "evt-restart-001",
      triggerType: "payment.verified",
      summary: "First verified sale",
      localHour: 12,
    });
    expect(first.action).toBe("notify_now");

    // Simulate process restart by instantiating a brand-new ProactiveTriggerEvaluator against the same DB
    const restartedEvaluator = new ProactiveTriggerEvaluator(
      db,
      services.workspaces,
      services.outbox,
    );
    const second = await restartedEvaluator.evaluate({
      workspaceId: workspace.id,
      actorUserId: "owner-1",
      eventId: "evt-restart-001",
      triggerType: "payment.verified",
      summary: "First verified sale",
      localHour: 12,
    });
    expect(second.action).toBe("deduplicated");
  });

  it("exercises all newly wired HTTP routes for Hermes session resume and Cinema lifecycle", async () => {
    const { baseUrl, services } = await startApp();
    const owner = "owner-daniela";
    const token = services.auth.signToken(owner);
    const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };

    const wsARes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "cinema-audit-a", name: "Cinema Audit A" }),
    });
    const wsBRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "cinema-audit-b", name: "Cinema Audit B" }),
    });
    const wsA = ((await wsARes.json()) as { workspace: { id: string } }).workspace.id;
    const wsB = ((await wsBRes.json()) as { workspace: { id: string } }).workspace.id;

    // 1. Hermes session create + resume + cross-workspace switch blocked (403)
    const sesCreate = await fetch(`${baseUrl}/v1/hermes/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: wsA, agentRole: "APEX" }),
    });
    expect(sesCreate.status).toBe(201);
    const { session } = (await sesCreate.json()) as { session: { id: string } };

    const sesResumeOk = await fetch(`${baseUrl}/v1/hermes/sessions/resume`, {
      method: "POST",
      headers,
      body: JSON.stringify({ sessionId: session.id, expectedWorkspaceId: wsA }),
    });
    expect(sesResumeOk.status).toBe(200);

    const sesResumeCross = await fetch(`${baseUrl}/v1/hermes/sessions/resume`, {
      method: "POST",
      headers,
      body: JSON.stringify({ sessionId: session.id, expectedWorkspaceId: wsB }),
    });
    expect(sesResumeCross.status).toBe(403);

    // 2. Cinema Product Ref -> Campaign -> Transition -> Scene -> Timeline -> Carousel -> Schedule -> Confirm
    const assetRes = await fetch(`${baseUrl}/v1/assets`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA,
        assetType: "image",
        filename: "hero.png",
        mimeType: "image/png",
        content: "PNG_HERO",
        version: 1,
      }),
    });
    const { asset } = (await assetRes.json()) as { asset: { id: string } };

    const prodRefRes = await fetch(`${baseUrl}/v1/cinema/products`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA,
        name: "Obsidian Sculpture",
        materialNotes: "Cast bronze with obsidian patina",
        preservationRules: ["Keep silhouette identical"],
        assetId: asset.id,
      }),
    });
    expect(prodRefRes.status).toBe(201);

    const campRes = await fetch(`${baseUrl}/v1/cinema/campaigns`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA,
        title: "Obsidian Film",
        commercialObjective: "Showcase bronze art collection",
        budgetCapCents: 200,
      }),
    });
    const { campaign } = (await campRes.json()) as { campaign: { id: string } };

    const transRes = await fetch(`${baseUrl}/v1/cinema/campaigns/transition`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA,
        campaignId: campaign.id,
        nextStatus: "storyboard_ready",
      }),
    });
    expect(transRes.status).toBe(200);

    const sceneRes = await fetch(`${baseUrl}/v1/cinema/scenes`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA,
        campaignId: campaign.id,
        sceneNumber: 1,
        durationSeconds: 5,
        imagePrompt: "Sculpture on matte black pedestal",
        motionPrompt: "Slow orbital push-in",
        keyframeAssetId: asset.id,
      }),
    });
    expect(sceneRes.status).toBe(201);

    const tlRes = await fetch(`${baseUrl}/v1/cinema/timelines`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA,
        campaignId: campaign.id,
        version: 1,
        tracks: [{ type: "video", assetId: asset.id, start: 0, end: 5 }],
      }),
    });
    expect(tlRes.status).toBe(201);

    const carRes = await fetch(`${baseUrl}/v1/cinema/carousels`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA,
        campaignId: campaign.id,
        title: "Craftsmanship Series",
        version: 1,
        slides: [{ index: 1, headline: "Cast Bronze", body: "Hand-finished matte obsidian patina" }],
      }),
    });
    expect(carRes.status).toBe(201);

    const payload = {
      campaignId: campaign.id, approvedAssetId: asset.id, approvedAssetVersion: 1,
      channel: "instagram_carousel" as const, ghlAccountRef: "ghl_atome_ig",
      caption: "Obsidian Series", scheduledForIso: "2026-12-21T16:00:00.000Z",
    };
    const unapprovedRes = await fetch(`${baseUrl}/v1/cinema/schedules`, {
      method: "POST", headers, body: JSON.stringify({ ...payload, workspaceId: wsA, idempotencyKey: "audit-sched-1" }),
    });
    expect(unapprovedRes.status).toBe(403);
    const approval = await services.governance.createApprovalRequest({
      workspaceId: wsA, requestedBy: owner, actionType: "cinema.publish",
      targetId: publicationApprovalTarget(payload), summary: "Fixture publication",
    });
    await services.governance.decideApproval({
      workspaceId: wsA, approvalId: approval.id, decidedBy: owner, decision: "approved", reason: "Fixture approval",
    });
    const schedRes = await fetch(`${baseUrl}/v1/cinema/schedules`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA,
        campaignId: campaign.id,
        channel: "instagram_carousel",
        ghlAccountRef: "ghl_atome_ig",
        approvedAssetId: asset.id,
        approvedAssetVersion: 1,
        caption: "Obsidian Series",
        scheduledForIso: "2026-12-21T16:00:00.000Z",
        idempotencyKey: "audit-sched-1",
      }),
    });
    expect(schedRes.status).toBe(201);
    const { schedule } = (await schedRes.json()) as { schedule: { id: string } };

    const confirmRes = await fetch(`${baseUrl}/v1/cinema/schedules/confirm`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsA,
        scheduleId: schedule.id,
        externalPostId: "ghl_live_post_999",
      }),
    });
    expect(confirmRes.status).toBe(503);

    // Completing campaign blocks further transitions (409)
    const doneRes = await fetch(`${baseUrl}/v1/cinema/campaigns/transition`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: wsA, campaignId: campaign.id, nextStatus: "completed" }),
    });
    expect(doneRes.status).toBe(200);

    const invalidTrans = await fetch(`${baseUrl}/v1/cinema/campaigns/transition`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: wsA, campaignId: campaign.id, nextStatus: "draft" }),
    });
    expect(invalidTrans.status).toBe(409);
  });
});
