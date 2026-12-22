import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import {
  ApifyHttpAdapter,
  ElevenLabsHttpAdapter,
  GhlRestV2Adapter,
  RenderWorkflowsAdapter,
  StripeHttpAdapter,
} from "../src/modules/integrations/external-adapters.js";

const TEST_SECRET = "test-secret-for-trinity-rebirth-external-adapters-32chars";

async function startLocalServer(
  handler: Parameters<typeof createServer>[0],
): Promise<{ server: Server; baseUrl: string }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

describe("External Provider HTTP Adapters — GHL v2, Stripe, ElevenLabs, Apify & Render Workflows", () => {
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

  it("all 5 external adapters fail closed when unconfigured and execute real HTTP cleanly when configured", async () => {
    // 1. Fail-closed checks when unconfigured
    await expect(new GhlRestV2Adapter({}).upsertContact({ name: "Test" })).rejects.toMatchObject({
      code: "TRANSPORT_UNCONFIGURED",
    });
    await expect(
      new StripeHttpAdapter({}).createCheckoutSession({
        stripePriceId: "price_1",
        successUrl: "https://trinityai.studio/ok",
        cancelUrl: "https://trinityai.studio/cancel",
        clientReferenceId: "ord-1",
        idempotencyKey: "k-stripe-1",
      }),
    ).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
    await expect(new ElevenLabsHttpAdapter({}).synthesizeSpeech({ text: "Hola" })).rejects.toMatchObject({
      code: "TRANSPORT_UNCONFIGURED",
    });
    await expect(
      new ApifyHttpAdapter({}).runActorAndFetchDataset({ actorId: "apify~test", actorInput: {} }),
    ).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
    await expect(
      new RenderWorkflowsAdapter({}).dispatchTask({
        missionId: "m-1",
        taskId: "t-1",
        workspaceId: "ws-1",
        idempotencyKey: "k-rnd-1",
        taskName: "batch.research",
        artifactRefs: [],
      }),
    ).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });

    // 2. Real local HTTP server verifying all 5 transports
    let renderSignatureHeader = "";
    const { server, baseUrl } = await startLocalServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        if (req.method === "POST" && req.url === "/contacts/upsert") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ contact: { id: "ghl_cnt_123" } }));
          return;
        }
        if (req.method === "POST" && req.url === "/social-media-posting/loc_1/posts") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ results: { post: { _id: "ghl_post_99", status: "scheduled" } } }));
          return;
        }
        if (req.method === "POST" && req.url === "/checkout/sessions") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }));
          return;
        }
        if (req.method === "POST" && req.url === "/text-to-speech/voice_trinity") {
          res.writeHead(200, { "Content-Type": "audio/mpeg" });
          res.end(Buffer.from("FAKE_MP3_BYTES_FOR_TRANSPORT_TEST"));
          return;
        }
        if (req.method === "POST" && req.url?.startsWith("/acts/apify~google-search-scraper/runs")) {
          res.writeHead(201, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ data: { id: "run_001", defaultDatasetId: "ds_001" } }));
          return;
        }
        if (req.method === "GET" && req.url?.startsWith("/datasets/ds_001/items")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify([{ handle: "@brand1", followers: 12000 }]));
          return;
        }
        if (req.method === "POST" && req.url === "/workflows/srv_render_1/runs") {
          renderSignatureHeader = String(req.headers["x-trinity-signature"] ?? "");
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ id: "rnd_run_42", status: "queued" }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });
    openServers.push(server);

    const ghl = new GhlRestV2Adapter({ baseUrl, apiKey: "ghl-key", locationId: "loc_1" });
    expect((await ghl.upsertContact({ name: "Camila", email: "c@example.com" })).contactId).toBe(
      "ghl_cnt_123",
    );
    expect(
      (
        await ghl.scheduleSocialPost({
          accountIds: ["ig_1"],
          summary: "Launch reel",
          mediaUrls: ["https://cdn.example.com/reel.mp4"],
          scheduleDateIso: "2026-12-20T15:00:00Z",
        })
      ).postId,
    ).toBe("ghl_post_99");

    const stripe = new StripeHttpAdapter({
      baseUrl,
      secretKey: "sk_test_123",
      webhookSecret: "whsec_test_secret_123",
    });
    const session = await stripe.createCheckoutSession({
      stripePriceId: "price_123",
      successUrl: "https://trinityai.studio/success",
      cancelUrl: "https://trinityai.studio/cancel",
      clientReferenceId: "ord-99",
      idempotencyKey: "idem-stripe-99",
    });
    expect(session.sessionId).toBe("cs_test_1");

    // Verify cryptographic Stripe HMAC-SHA256 signature + replay protection
    const nowSec = 1766000000;
    const rawWebhook = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
    const validSig = createHmac("sha256", "whsec_test_secret_123")
      .update(`${nowSec}.${rawWebhook}`)
      .digest("hex");
    expect(stripe.verifyWebhookSignature(rawWebhook, `t=${nowSec},v1=${validSig}`, 300, nowSec)).toBe(true);
    expect(() =>
      stripe.verifyWebhookSignature(rawWebhook, `t=${nowSec - 600},v1=${validSig}`, 300, nowSec),
    ).toThrow(/tolerance/i);
    expect(() =>
      stripe.verifyWebhookSignature(rawWebhook, `t=${nowSec},v1=${"0".repeat(64)}`, 300, nowSec),
    ).toThrow(/signature/i);
    // Secret rotation: multiple v1 signatures, any one matching is valid
    // (in either position); none matching still rejects.
    const wrongSig = "0".repeat(64);
    expect(stripe.verifyWebhookSignature(
      rawWebhook, `t=${nowSec},v1=${wrongSig},v1=${validSig}`, 300, nowSec,
    )).toBe(true);
    expect(stripe.verifyWebhookSignature(
      rawWebhook, `t=${nowSec},v1=${validSig},v1=${wrongSig}`, 300, nowSec,
    )).toBe(true);
    expect(() => stripe.verifyWebhookSignature(
      rawWebhook, `t=${nowSec},v1=${wrongSig},v1=${"1".repeat(64)}`, 300, nowSec,
    )).toThrow(/signature/i);
    // Malformed headers reject: non-integer/duplicate/missing timestamp,
    // missing or malformed v1, structurally broken segments.
    for (const header of [
      "",
      `v1=${validSig}`,
      `t=${nowSec}`,
      `t=${nowSec}.5,v1=${validSig}`,
      `t=1e9,v1=${validSig}`,
      `t=-${nowSec},v1=${validSig}`,
      `t=abc,v1=${validSig}`,
      `t=,v1=${validSig}`,
      `t=${nowSec},t=${nowSec},v1=${validSig}`,
      `t=${nowSec},v1=not-hex`,
      `t=${nowSec},v1=${validSig.slice(0, 63)}`,
      `t=${nowSec},v1=${validSig}zz`,
      `t=${nowSec},garbage,v1=${validSig}`,
      `t=${nowSec},v1=`,
      `t=${nowSec},v0=${validSig}`,
    ]) {
      expect(
        () => stripe.verifyWebhookSignature(rawWebhook, header, 300, nowSec),
        header,
      ).toThrow(/malformed|signature/i);
    }

    const eleven = new ElevenLabsHttpAdapter({
      baseUrl,
      apiKey: "el-key",
      defaultVoiceId: "voice_trinity",
    });
    const audio = await eleven.synthesizeSpeech({ text: "Hola Daniela" });
    expect(audio.audioByteLength).toBeGreaterThan(0);
    expect(audio.contentType).toBe("audio/mpeg");

    const apify = new ApifyHttpAdapter({ baseUrl, token: "apify-tok" });
    await expect(
      apify.runActorAndFetchDataset({
        actorId: "apify~ig-scraper",
        actorInput: { query: "luxury" },
      }),
    ).rejects.toThrow(/allowlist/i);
    const ds = await apify.runActorAndFetchDataset({
      actorId: "apify~google-search-scraper",
      actorInput: { query: "luxury" },
    });
    expect(ds.runId).toBe("run_001");
    expect(ds.items).toHaveLength(1);

    const render = new RenderWorkflowsAdapter({
      baseUrl,
      apiKey: "rnd-secret-key",
      serviceId: "srv_render_1",
    });
    const run = await render.dispatchTask({
      missionId: "m-1",
      taskId: "t-1",
      workspaceId: "ws-1",
      idempotencyKey: "idem-rnd-1",
      taskName: "batch.research",
      artifactRefs: ["asset-1"],
    });
    expect(run.renderRunId).toBe("rnd_run_42");
    expect(run.status).toBe("queued");
    expect(renderSignatureHeader).toMatch(/^[0-9a-f]{64}$/);
  });

  it("GET /v1/integrations/health reports all 7 external integrations honestly as authentication_required when unconfigured", async () => {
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

    const token = app.services.auth.signToken("owner-1");
    const res = await fetch(`http://127.0.0.1:${port}/v1/integrations/health`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      integrations: Array<{ id: string; configured: boolean; healthState: string }>;
      summary: {
        configuredCount: number;
        totalCount: number;
        renderPrimaryConfigured: boolean;
        renderFailoverBackupArmed: boolean;
        zeroFalProviderAllowed: boolean;
        prepaidOnly: boolean;
        maxDailyBudgetCents: number;
      };
    };
    expect(json.integrations).toHaveLength(7);
    expect(json.integrations.every((i) => i.configured === false && i.healthState === "authentication_required")).toBe(
      true,
    );
    expect(json.summary).toEqual({
      configuredCount: 0,
      totalCount: 7,
      renderPrimaryConfigured: false,
      renderFailoverBackupArmed: false,
      zeroFalProviderAllowed: true,
      prepaidOnly: true,
      maxDailyBudgetCents: 500,
    });
  });

  it("RenderWorkflowsAdapter is Render-only: n8n backup config is ignored and outages fail closed (B-019)", async () => {
    let backupCalled = 0;
    let backupOriginHeader = "";
    let backupSignatureHeader = "";

    const failoverServer = createServer((req, res) => {
      if (req.url === "/workflows/srv_down/runs") {
        res.statusCode = 503;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ error: "render_service_unavailable" }));
        return;
      }
      if (req.url === "/n8n-backup-hook") {
        backupCalled += 1;
        backupOriginHeader = String(req.headers["x-trinity-backup-origin"] ?? "");
        backupSignatureHeader = String(req.headers["x-trinity-signature"] ?? "");
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ executionId: "bkp_exec_77", status: "queued_via_emergency_backup" }));
        return;
      }
      res.statusCode = 404;
      res.end();
    });

    await new Promise<void>((resolve) => failoverServer.listen(0, "127.0.0.1", () => resolve()));
    openServers.push(failoverServer);
    const { port } = failoverServer.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Default (backupEnabled=false): Render 503 fails closed and NEVER calls n8n
    const renderOnly = new RenderWorkflowsAdapter({
      baseUrl,
      apiKey: "rnd-secret-key",
      serviceId: "srv_down",
      backupEnabled: false,
      backupWebhookUrl: `${baseUrl}/n8n-backup-hook`,
    });
    expect(renderOnly.isBackupConfigured()).toBe(false);
    await expect(
      renderOnly.dispatchTask({
        missionId: "m-fail",
        taskId: "t-fail-1",
        workspaceId: "ws-1",
        idempotencyKey: "idem-fail-1",
        taskName: "batch.research",
        artifactRefs: [],
      }),
    ).rejects.toThrow(/503/);
    expect(backupCalled).toBe(0);

    // 2. B-019 zero-n8n-runtime: even an "armed" legacy backup config is ignored;
    // Render 503 fails closed and the backup webhook is NEVER called.
    const renderWithBackup = new RenderWorkflowsAdapter({
      baseUrl,
      apiKey: "render-key",
      serviceId: "srv_down",
      backupEnabled: true,
      backupWebhookUrl: `${baseUrl}/n8n-backup-hook`,
      backupSigningSecret: "backup-hmac-secret",
    });
    expect(renderWithBackup.isBackupConfigured()).toBe(false);
    await expect(
      renderWithBackup.dispatchTask({
        missionId: "m-fail",
        taskId: "t-fail-2",
        workspaceId: "ws-1",
        idempotencyKey: "idem-fail-2",
        taskName: "batch.research",
        artifactRefs: ["doc-1"],
      }),
    ).rejects.toThrow(/503/);
    expect(backupCalled).toBe(0);
    expect(backupOriginHeader).toBe("");
    expect(backupSignatureHeader).toBe("");

    // 3. Unconfigured Render also fails closed (no backup cover).
    const unconfiguredWithBackup = new RenderWorkflowsAdapter({
      backupEnabled: true,
      backupWebhookUrl: `${baseUrl}/n8n-backup-hook`,
      backupSigningSecret: "backup-hmac-secret",
    });
    expect(unconfiguredWithBackup.isBackupConfigured()).toBe(false);
    await expect(
      unconfiguredWithBackup.dispatchTask({
        missionId: "m-unconf",
        taskId: "t-unconf-1",
        workspaceId: "ws-1",
        idempotencyKey: "idem-unconf-1",
        taskName: "batch.research",
        artifactRefs: [],
      }),
    ).rejects.toThrow();
    expect(backupCalled).toBe(0);
  });
});
