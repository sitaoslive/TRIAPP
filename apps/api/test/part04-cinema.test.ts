import { publicationApprovalTarget } from "../src/modules/cinema/cinema-service.js";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import {
  LtxDirectVideoAdapter,
  OpenAiImageAdapter,
  buildLtxMotionPrompt,
  buildStructuredImagePrompt,
} from "../src/modules/cinema/providers.js";

const TEST_SECRET = "part04-cinema-secret-minimum-32-chars-6666";

describe("Part 04: Trinity Cinema — OpenAI Images, Direct LTX Video & All 5 Vertical Slices", () => {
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

  it("enforces Provider Constitution: fail-closed adapters without keys and strictly forbids fal.ai", async () => {
    const openai = new OpenAiImageAdapter({ apiKey: "" });
    await expect(
      openai.generateImage({
        model: "gpt-image-1",
        prompt: "Luxury bronze sculpture on obsidian pedestal",
        size: "1024x1024",
        idempotencyKey: "img-fail-closed-1",
      }),
    ).rejects.toThrow(/OPENAI_API_KEY is not configured/i);

    const ltx = new LtxDirectVideoAdapter({ apiKey: "" });
    await expect(
      ltx.submitVideoJob({
        model: "ltx-video-pro",
        mode: "image_to_video",
        motionPrompt: "Slow dolly-in across matte bronze surface",
        durationSeconds: 5,
        aspectRatio: "9:16",
        idempotencyKey: "vid-fail-closed-1",
      }),
    ).rejects.toThrow(/LTX_API_KEY is not configured/i);

    // Explicitly forbids routing LTX through fal.ai
    expect(() => new LtxDirectVideoAdapter({ apiKey: "k", baseUrl: "https://fal.run/ltx" })).toThrow(
      /forbids routing LTX video generation through fal\.ai/i,
    );
  });

  it("certifies Vertical Slices 1–5: OpenAI image -> SENTINEL gate -> Direct LTX -> Timeline -> Carousel -> GHL Schedule", async () => {
    const { baseUrl, db, services } = await startApp();
    const owner = "owner-daniela";
    const token = services.auth.signToken(owner);
    const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "trinity-studio", name: "Trinity Studio" }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };
    const workspaceId = workspace.id;

    await services.financial.setPolicy({
      workspaceId,
      prepaidOnly: true,
      dailyCapCents: 500,
      weeklyCapCents: 2000,
      monthlyCapCents: 5000,
    });

    // Brand profile + Product Reference + Campaign
    const brandRes = await fetch(`${baseUrl}/v1/cinema/brands`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        brandName: "Trinity Studio",
        positioning: "Luxury minimalist AI creative direction",
        voiceTone: "Editorial, authoritative, concise",
        palette: { black: "#000000", graphite: "#161616", orange: "#FF6A00", white: "#F4F3EF" },
        typography: { display: "Editorial Serif", ui: "Inter" },
        prohibitedElements: ["generic neon cyberpunk"],
        approvedClaims: ["Built with deterministic financial controls"],
      }),
    });
    expect(brandRes.status).toBe(200);

    const campRes = await fetch(`${baseUrl}/v1/cinema/campaigns`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        title: "Trinity Launch Film",
        commercialObjective: "Drive qualified leads for TRINITY TO START",
        budgetCapCents: 300,
        visualBible: { lighting: "Chiaroscuro rim light", palette: "#000000 / #FF6A00" },
      }),
    });
    expect(campRes.status).toBe(201);
    const { campaign } = (await campRes.json()) as { campaign: { id: string } };

    // Slice 1: OpenAI Image Generation job + idempotent replay + private asset + SENTINEL inspection
    const imgPrompt = buildStructuredImagePrompt({
      objective: "Hero luxury product keyframe",
      subject: "Matte black monolithic box with subtle orange accent line",
      composition: "Rule of thirds, centered hero",
      camera: "85mm macro prime, f/2.0",
      lighting: "Soft directional rim light",
      environment: "Dark graphite studio table",
      materials: "Anodized aluminum and matte paper",
      brandConstraints: ["Use #000000 and #FF6A00"],
      preservationRules: ["Keep logo geometry exact"],
      avoidElements: ["watermarks", "blurry text"],
    });

    const imgJobRes = await fetch(`${baseUrl}/v1/cinema/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        campaignId: campaign.id,
        provider: "openai_images",
        model: "gpt-image-1",
        generationType: "text_to_image",
        idempotencyKey: "cinema-img-001",
        prompt: imgPrompt,
        estimatedCostCents: 10,
        prepaidWalletVerified: true,
      }),
    });
    expect(imgJobRes.status).toBe(201);
    const { job: imgJob } = (await imgJobRes.json()) as { job: { id: string; deduplicated: boolean } };
    expect(imgJob.deduplicated).toBe(false);

    // Duplicate submission must NOT reserve additional budget
    const imgJobDup = await fetch(`${baseUrl}/v1/cinema/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        campaignId: campaign.id,
        provider: "openai_images",
        model: "gpt-image-1",
        generationType: "text_to_image",
        idempotencyKey: "cinema-img-001",
        prompt: imgPrompt,
        estimatedCostCents: 10,
        prepaidWalletVerified: true,
      }),
    });
    expect(imgJobDup.status).toBe(200);
    expect(((await imgJobDup.json()) as { job: { deduplicated: boolean } }).job.deduplicated).toBe(true);

    const keyframeAsset = await services.assets.registerAsset({
      workspaceId,
      actorUserId: owner,
      assetType: "image",
      filename: "scene-1-keyframe.png",
      mimeType: "image/png",
      content: Buffer.from("PNG_BINARY_TEST_FRAME"),
      version: 1,
    });
    await services.cinema.completeMediaJob({
      workspaceId,
      jobId: imgJob.id,
      providerJobRef: "openai-ref-001",
      resultAssetId: keyframeAsset.id,
      actualCostCents: 8,
    });

    // Slice 2: Direct LTX Image-to-Video MUST FAIL before SENTINEL inspection, and MUST reject fal.ai
    const falBlocked = await fetch(`${baseUrl}/v1/cinema/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        campaignId: campaign.id,
        provider: "fal.ai",
        model: "ltx",
        generationType: "image_to_video",
        idempotencyKey: "cinema-fal-001",
        prompt: "Forbidden fal.ai route",
        estimatedCostCents: 20,
        prepaidWalletVerified: true,
        keyframeAssetId: keyframeAsset.id,
      }),
    });
    expect(falBlocked.status).toBe(400);

    const motionPrompt = buildLtxMotionPrompt({
      subjectMovement: "Subtle light sweep across anodized edge",
      cameraMovement: "Slow 5-degree orbital dolly-in",
      motionSpeed: "slow",
      lightingProgression: "Warm orange rim intensifies gradually",
      productPreservation: "Zero deformation of box edges or logo",
      audioDirection: "Deep minimalist ambient pulse",
    });

    const uninspectedVideo = await fetch(`${baseUrl}/v1/cinema/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        campaignId: campaign.id,
        provider: "ltx_direct",
        model: "ltx-video-pro",
        generationType: "image_to_video",
        idempotencyKey: "cinema-vid-001",
        prompt: motionPrompt,
        estimatedCostCents: 40,
        prepaidWalletVerified: true,
        keyframeAssetId: keyframeAsset.id,
      }),
    });
    expect(uninspectedVideo.status).toBe(409);

    // Pass SENTINEL inspection -> Direct LTX submission succeeds
    await services.missions.recordSentinelInspection({
      workspaceId,
      targetType: "creative_asset",
      targetId: keyframeAsset.id,
      criticalDefects: [],
      evidenceSummary: "Keyframe passed product fidelity & brand rubric (95/100)",
    });

    const approvedVideo = await fetch(`${baseUrl}/v1/cinema/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        campaignId: campaign.id,
        provider: "ltx_direct",
        model: "ltx-video-pro",
        generationType: "image_to_video",
        idempotencyKey: "cinema-vid-001",
        prompt: motionPrompt,
        estimatedCostCents: 40,
        prepaidWalletVerified: true,
        keyframeAssetId: keyframeAsset.id,
      }),
    });
    expect(approvedVideo.status).toBe(201);

    // Slice 3 & 4: Non-destructive Timeline & Editable Carousel
    const timeline = await services.cinema.saveTimeline({
      workspaceId,
      campaignId: campaign.id,
      actorUserId: owner,
      version: 1,
      tracks: [{ track: "video", clipAssetId: keyframeAsset.id, startSec: 0, endSec: 5 }],
    });
    expect(timeline.version).toBe(1);

    const carousel = await services.cinema.saveCarousel({
      workspaceId,
      campaignId: campaign.id,
      actorUserId: owner,
      title: "Why Financial Controls Matter in AI",
      version: 1,
      slides: [
        { index: 1, headline: "Stop Blind AI Spend", body: "Cap variable costs at $5/day prepaid." },
        { index: 2, headline: "Verify Before You Ship", body: "SENTINEL blocks broken frames." },
      ],
    });
    expect(carousel.slideCount).toBe(2);

    // Slice 5: Governed GHL Publication Schedule (rejects wrong version, schedules as 'scheduled', deduplicates)
    const wrongVersion = await fetch(`${baseUrl}/v1/cinema/schedules`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        campaignId: campaign.id,
        channel: "instagram_reels",
        ghlAccountRef: "ghl_ig_trinitystudio",
        approvedAssetId: keyframeAsset.id,
        approvedAssetVersion: 99,
        caption: "Launch film",
        scheduledForIso: "2026-12-20T15:00:00.000Z",
        idempotencyKey: "pub-001",
      }),
    });
    expect(wrongVersion.status).toBe(409);

    const proposal = {
      workspaceId, campaignId: campaign.id, channel: "instagram_reels" as const,
      ghlAccountRef: "ghl_ig_trinitystudio", approvedAssetId: keyframeAsset.id, approvedAssetVersion: 1,
      caption: "Launch film — verified export", scheduledForIso: "2026-12-20T15:00:00.000Z",
      idempotencyKey: "pub-001",
    };
    const submitSchedule = (payload: typeof proposal) => fetch(`${baseUrl}/v1/cinema/schedules`, {
      method: "POST", headers, body: JSON.stringify(payload),
    });
    expect((await submitSchedule(proposal)).status).toBe(403);
    const approval = await services.governance.createApprovalRequest({
      workspaceId, requestedBy: owner, actionType: "cinema.publish",
      targetId: publicationApprovalTarget(proposal), summary: "Approve exact publication",
    });
    await services.governance.decideApproval({
      workspaceId, approvalId: approval.id, decidedBy: owner, decision: "approved", reason: "Fixture approval",
    });
    expect((await submitSchedule({...proposal, caption: "Different caption"})).status).toBe(403);
    const schedRes = await submitSchedule(proposal);
    expect(schedRes.status).toBe(201);
    const { schedule } = (await schedRes.json()) as {
      schedule: { id: string; status: string; deduplicated: boolean };
    };
    expect(schedule.status).toBe("scheduled"); // NEVER 'published' on schedule!
    expect(schedule.deduplicated).toBe(false);
    expect((await submitSchedule(proposal)).status).toBe(200);
    expect((await submitSchedule({...proposal, caption: "Changed caption"})).status).toBe(409);
    for (const nextStatus of ["publishing", "published", "measuring_performance"] as const) {
      await expect(services.cinema.transitionCampaignStatus({
        workspaceId, campaignId: campaign.id, actorUserId: owner, nextStatus,
      })).rejects.toMatchObject({statusCode: 403});
    }

    // A persisted schedule altered after approval must not reach a provider.
    await db.query("UPDATE publication_schedules SET caption = $1 WHERE id = $2", ["Tampered caption", schedule.id]);
    await expect(services.cinema.submitPublication({
      workspaceId, actorUserId: owner, scheduleId: schedule.id, approvedSha256: "a".repeat(64),
    })).rejects.toMatchObject({ statusCode: 403, message: expect.stringContaining("exact publication payload") });
    const persisted = await db.query<{ status: string; external_post_id: string | null }>(
      "SELECT status, external_post_id FROM publication_schedules WHERE id = $1", [schedule.id],
    );
    expect(persisted.rows[0]).toMatchObject({status: "scheduled", external_post_id: null});

    // Confirm explicit live publication
    await expect(services.cinema.confirmPublished({
      workspaceId,
      scheduleId: schedule.id,
      externalPostId: "ghl_post_verified_123",
    })).rejects.toThrow("No matching server-dispatched GHL post");
  });
});
