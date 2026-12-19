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
        taskName: "system.diagnostic.ping",
        artifactRefs: [],
      }),
    ).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });

    // 2. Real local HTTP server verifying all 5 transports
    let renderRequest: Record<string, unknown> = {};
    let renderAuthorization = "";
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
        if (req.method === "POST" && req.url === "/task-runs") {
          renderAuthorization = String(req.headers.authorization ?? "");
          renderRequest = JSON.parse(Buffer.concat(chunks).toString("utf8"));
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
      workflowSlug: "trinity-workflows",
    });
    const run = await render.dispatchTask({
      missionId: "m-1",
      taskId: "t-1",
      workspaceId: "ws-1",
      idempotencyKey: "idem-rnd-1",
      taskName: "system.diagnostic.ping",
      artifactRefs: [],
    });
    expect(run.renderRunId).toBe("rnd_run_42");
    expect(run.status).toBe("queued");
    expect(renderAuthorization).toBe("Bearer rnd-secret-key");
    expect(renderRequest).toMatchObject({ task: "trinity-workflows/triapp_dispatch", input: [{taskName:"system.diagnostic.ping",artifactRefs:[]}] });
    expect(renderRequest.idempotencyKey).toMatch(/^[0-9a-f]{64}$/);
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

  it("Render rejects ambiguous 503 without replay and only calls authenticated emergency backup before submission", async () => {
    let renderCalls = 0;
    let backupCalls = 0;
    const { server, baseUrl } = await startLocalServer((req, res) => {
      if (req.url === "/task-runs") {
        renderCalls += 1;
        res.writeHead(503, {"Content-Type":"application/json"});
        res.end(JSON.stringify({error:"render_service_unavailable"}));
        return;
      }
      res.writeHead(404); res.end();
    });
    openServers.push(server);
    const diagnostic = { missionId:"m-fail", taskId:"t-fail", workspaceId:"ws-1",
      idempotencyKey:"idem-fail", taskName:"system.diagnostic.ping", artifactRefs:[] };
    const secret = "backup-test-hmac-secret-32-characters";
    const backupUrl = "https://backup.example.test/hook";
    const guardedFetch: typeof fetch = async (input, init) => {
      if (String(input) !== backupUrl) return fetch(input, init);
      backupCalls += 1;
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer " + secret);
      expect(headers.get("idempotency-key")).toBe(diagnostic.idempotencyKey);
      expect(headers.get("x-trinity-signature")).toBe(createHmac("sha256", secret).update(String(init?.body)).digest("hex"));
      return new Response(JSON.stringify({jobId:"nexus-job-77",status:"submitted"}),{status:200});
    };
    const armed = { backupEnabled:true, backupWebhookUrl:backupUrl, backupSigningSecret:secret, fetchImpl:guardedFetch };
    const primary = new RenderWorkflowsAdapter({ ...armed, baseUrl, apiKey:"rnd-secret-key", workflowSlug:"trinity-workflows" });
    expect(primary.isBackupConfigured()).toBe(true);
    await expect(primary.dispatchTask(diagnostic)).rejects.toThrow(/503/);
    expect(renderCalls).toBe(1);
    expect(backupCalls).toBe(0);
    const backup = new RenderWorkflowsAdapter(armed);
    await expect(backup.dispatchTask(diagnostic)).resolves.toMatchObject({executionBackend:"n8n_emergency_backup",renderRunId:"nexus-job-77",status:"submitted"});
    expect(backupCalls).toBe(1);
    const insecure = new RenderWorkflowsAdapter({...armed,backupWebhookUrl:baseUrl});
    expect(insecure.isBackupConfigured()).toBe(false);
    await expect(insecure.dispatchTask(diagnostic)).rejects.toMatchObject({code:"TRANSPORT_UNCONFIGURED"});
    const failed = new RenderWorkflowsAdapter({...armed,fetchImpl:async()=>new Response("",{status:500})});
    await expect(failed.dispatchTask(diagnostic)).rejects.toThrow(/n8n backup dispatch failed/);
  });
});
