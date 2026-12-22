import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { generateKeyPairSync, createSign } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { GhlAdapter } from "../src/modules/integrations/ghl-adapter.js";
import { StripeCheckoutAdapter } from "../src/modules/integrations/stripe-checkout.js";
import { SupabaseStorageAdapter, BlockedStorageAdapter } from "../src/modules/integrations/storage-adapter.js";
import { buildIntegrationRegistry, legacyN8nEnvPresent, DECLARED_NOT_CONSUMED_ENV } from "../src/modules/integrations/registry.js";
import { RenderWorkflowsAdapter } from "../src/modules/integrations/external-adapters.js";
import { YouTubeApiAdapter } from "../src/modules/youtube/youtube-api-adapter.js";
import type { CostAttributionEvent } from "../src/modules/integrations/http-client.js";

/**
 * D-004 contract tests: recorded provider response shapes served by a local
 * HTTP fixture server. Fakes exist ONLY here in tests; production adapters
 * fail closed without credentials and never fabricate results.
 */
const servers: Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise<void>((r) => s.close(() => r()));
});

async function fixtureServer(
  handler: (req: { method: string; url: string; headers: Record<string, string | string[] | undefined>; body: string },
    res: { json: (status: number, payload: unknown, headers?: Record<string, string>) => void }) => void,
): Promise<string> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      handler(
        { method: req.method ?? "GET", url: req.url ?? "/", headers: req.headers, body: Buffer.concat(chunks).toString("utf8") },
        {
          json: (status, payload, headers) => {
            res.writeHead(status, { "Content-Type": "application/json", ...(headers ?? {}) });
            res.end(JSON.stringify(payload));
          },
        },
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("B-010 GHL adapter (fail-closed, recorded shapes)", () => {
  it("blocks every operation without credentials, never fakes a record", async () => {
    const ghl = new GhlAdapter({});
    expect(ghl.isConfigured()).toBe(false);
    await expect(ghl.upsertContact({ name: "Ana", email: "ana@example.com" })).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
    await expect(ghl.listPipelines()).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
    await expect(ghl.createOpportunity({ name: "Deal", pipelineId: "p1", pipelineStageId: "s1", contactId: "c1" }))
      .rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
    await expect(ghl.listSocialAccounts()).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
  });

  it("contacts/opportunities/pipelines/workflows/social read+write with idempotency + cost hook", async () => {
    const seen: Array<{ method: string; url: string; idempotency: string | undefined; version: string | undefined }> = [];
    const baseUrl = await fixtureServer((req, res) => {
      seen.push({
        method: req.method, url: req.url,
        idempotency: req.headers["idempotency-key"] as string | undefined,
        version: req.headers["version"] as string | undefined,
      });
      if (req.url === "/contacts/upsert") return res.json(200, { contact: { id: "ct_1", locationId: "loc_1", name: "Ana", email: "ana@example.com", tags: ["lead"] }, new: true });
      if (req.url.startsWith("/contacts/?")) return res.json(200, { contacts: [{ id: "ct_1", email: "ana@example.com" }], meta: { total: 1 } });
      if (req.url === "/contacts/ct_1") return res.json(200, { contact: { id: "ct_1", email: "ana@example.com" } });
      if (req.url.startsWith("/opportunities/pipelines")) return res.json(200, { pipelines: [{ id: "pipe_1", name: "Sales", stages: [{ id: "stage_1", name: "New", position: 0 }] }] });
      if (req.url === "/opportunities/" && req.method === "POST") return res.json(200, { opportunity: { id: "opp_1", name: "Deal", pipelineId: "pipe_1", pipelineStageId: "stage_1", status: "open", monetaryValue: 500, contactId: "ct_1" } });
      if (req.url === "/opportunities/opp_1" && req.method === "PUT") return res.json(200, { opportunity: { id: "opp_1", status: "won" } });
      if (req.url === "/opportunities/opp_1") return res.json(200, { opportunity: { id: "opp_1", status: "open" } });
      if (req.url.startsWith("/workflows/?")) return res.json(200, { workflows: [{ id: "wf_1", name: "Welcome", status: "published" }] });
      if (req.url === "/contacts/ct_1/workflow/wf_1") return res.json(200, { succeded: true });
      if (req.url === "/social-media-posting/loc_1/accounts") return res.json(200, { results: { accounts: [{ _id: "acc_1", name: "IG", platform: "instagram" }] } });
      if (req.url === "/social-media-posting/loc_1/posts" && req.method === "POST") return res.json(200, { results: { post: { _id: "post_1", status: "scheduled" } } });
      if (req.url === "/social-media-posting/loc_1/posts") return res.json(200, { results: { posts: [{ _id: "post_1", status: "scheduled" }] } });
      return res.json(404, { message: "not found" });
    });
    const costs: CostAttributionEvent[] = [];
    const ghl = new GhlAdapter({
      baseUrl, apiKey: "ghl-fixture-key", locationId: "loc_1",
      backoffBaseMs: 1, onCostAttribution: (e) => costs.push(e),
    });
    const upsert = await ghl.upsertContact({ name: "Ana", email: "ana@example.com", workspaceId: "ws_1" });
    expect(upsert.contact.id).toBe("ct_1");
    expect(upsert.isNew).toBe(true);
    expect((await ghl.searchContacts({ query: "ana" }))[0]?.id).toBe("ct_1");
    expect((await ghl.getContact("ct_1")).email).toBe("ana@example.com");
    const pipelines = await ghl.listPipelines();
    expect(pipelines[0]?.stages[0]?.id).toBe("stage_1");
    const opp = await ghl.createOpportunity({ name: "Deal", pipelineId: "pipe_1", pipelineStageId: "stage_1", contactId: "ct_1", monetaryValue: 500 });
    expect(opp.opportunity.id).toBe("opp_1");
    expect((await ghl.getOpportunity("opp_1")).id).toBe("opp_1");
    expect((await ghl.updateOpportunity({ opportunityId: "opp_1", status: "won" })).status).toBe("won");
    expect((await ghl.listWorkflows())[0]?.id).toBe("wf_1");
    await expect(ghl.addContactToWorkflow({ contactId: "ct_1", workflowId: "wf_1", ownerApproved: false }))
      .rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    await expect(ghl.addContactToWorkflow({ contactId: "ct_1", workflowId: "wf_1", ownerApproved: true }))
      .resolves.toEqual({ enrolled: true });
    expect((await ghl.listSocialAccounts())[0]?.id).toBe("acc_1");
    await expect(ghl.scheduleSocialPost({
      accountIds: ["acc_1"], summary: "Hola", scheduleDateIso: "2026-12-21T15:00:00Z", ownerApproved: false,
    })).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    const post = await ghl.scheduleSocialPost({
      accountIds: ["acc_1"], summary: "Hola", scheduleDateIso: "2026-12-21T15:00:00Z", ownerApproved: true,
    });
    expect(post.post.id).toBe("post_1");
    expect((await ghl.listSocialPosts())[0]?.id).toBe("post_1");
    expect(seen.every((r) => r.version === "2021-07-28")).toBe(true);
    expect(seen.some((r) => r.idempotency && r.idempotency.length === 64)).toBe(true);
    expect(costs.length).toBeGreaterThan(0);
    expect(costs.every((c) => c.provider === "ghl")).toBe(true);
    expect(JSON.stringify(costs)).not.toContain("ghl-fixture-key");
  });

  it("retries 429 with bounded attempts then succeeds; persistent 429 surfaces as 429", async () => {
    let calls = 0;
    const baseUrl = await fixtureServer((_req, res) => {
      calls += 1;
      if (calls < 3) return res.json(429, { message: "rate limited" }, { "Retry-After": "0" });
      return res.json(200, { pipelines: [] });
    });
    const ghl = new GhlAdapter({ baseUrl, apiKey: "k", locationId: "loc_1", backoffBaseMs: 1, sleepImpl: async () => undefined });
    await expect(ghl.listPipelines()).resolves.toEqual([]);
    expect(calls).toBe(3);

    const baseUrl2 = await fixtureServer((_req, res) => res.json(429, {}, { "Retry-After": "0" }));
    const ghl2 = new GhlAdapter({ baseUrl: baseUrl2, apiKey: "secret-value", locationId: "loc_1", maxAttempts: 2, sleepImpl: async () => undefined });
    const err = await ghl2.listPipelines().catch((e: unknown) => e as Error & { statusCode?: number });
    expect(err.statusCode).toBe(429);
    expect(err.message).not.toContain("secret-value");
  });

  it("never automatically retries ambiguous writes or resubmits the same local claim", async () => {
    let calls = 0;
    const baseUrl = await fixtureServer((_req,res) => { calls += 1; res.json(503, {}); });
    const ghl = new GhlAdapter({ baseUrl, apiKey: "fixture", locationId: "loc_1", maxAttempts: 4 });
    const input = { name:"Deal", pipelineId:"p1", pipelineStageId:"s1", contactId:"c1" };
    await expect(ghl.createOpportunity(input)).rejects.toThrow();
    expect(calls).toBe(1);
    await expect(ghl.createOpportunity(input)).rejects.toMatchObject({code:"IDEMPOTENCY_CONFLICT"});
    expect(calls).toBe(1);
  });

  it("verifies webhook RSA signature and dedupes replays; bad signature fails closed", () => {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const ghl = new GhlAdapter({
      webhookPublicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
    });
    const rawBody = JSON.stringify({ type: "ContactCreate", id: "evt_1" });
    const signer = createSign("RSA-SHA256");
    signer.update(rawBody);
    signer.end();
    const signature = signer.sign(privateKey, "base64");
    expect(ghl.verifyWebhook({ rawBody, signatureBase64: signature, eventId: "evt_1" }))
      .toEqual({ verified: true, duplicate: false });
    expect(ghl.verifyWebhook({ rawBody, signatureBase64: signature, eventId: "evt_1" }))
      .toEqual({ verified: true, duplicate: true });
    expect(() => ghl.verifyWebhook({ rawBody: "{}", signatureBase64: signature }))
      .toThrow(/Invalid GHL webhook signature/);
    expect(() => new GhlAdapter({}).verifyWebhook({ rawBody, signatureBase64: signature }))
      .toThrow(/GHL_WEBHOOK_PUBLIC_KEY/);
  });
});

describe("B-011 Stripe checkout initiation", () => {
  it("blocked without key; live key blocked without allowLive + approval (no network)", async () => {
    await expect(new StripeCheckoutAdapter({}).createCheckoutSession({
      clientReferenceId: "ord_1", lineItems: [{ stripePriceId: "price_1" }],
      successUrl: "https://example.com/ok", cancelUrl: "https://example.com/no",
    })).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
    const live = new StripeCheckoutAdapter({
      secretKey: "sk_live_fixture", successUrl: "https://example.com/ok", cancelUrl: "https://example.com/no",
      fetchImpl: async () => { throw new Error("must not be called"); },
    });
    expect(live.mode()).toBe("live");
    await expect(live.createCheckoutSession({
      clientReferenceId: "ord_1", lineItems: [{ stripePriceId: "price_1" }],
    })).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
  });

  it("test-mode session with idempotency key, env URLs and read-back", async () => {
    let idempotency = "";
    let formBody = "";
    const baseUrl = await fixtureServer((req, res) => {
      if (req.url === "/checkout/sessions" && req.method === "POST") {
        idempotency = String(req.headers["idempotency-key"] ?? "");
        formBody = req.body;
        return res.json(200, { id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1", livemode: false, expires_at: 123 });
      }
      if (req.url === "/checkout/sessions/cs_test_1") {
        return res.json(200, { id: "cs_test_1", status: "complete", payment_status: "paid", client_reference_id: "ord_1", amount_total: 4900, currency: "usd" });
      }
      return res.json(404, {});
    });
    const stripe = new StripeCheckoutAdapter({
      baseUrl, secretKey: "sk_test_fixture",
      successUrl: "https://example.com/ok", cancelUrl: "https://example.com/no", backoffBaseMs: 1,
    });
    const session = await stripe.createCheckoutSession({
      clientReferenceId: "ord_1",
      lineItems: [{ productName: "Audit", unitAmountCents: 4900, currency: "USD" }],
      customerEmail: "ana@example.com",
    });
    expect(session).toMatchObject({ sessionId: "cs_test_1", mode: "test" });
    expect(idempotency).toHaveLength(64);
    expect(formBody).toContain("success_url=https%3A%2F%2Fexample.com%2Fok");
    expect(formBody).toContain("line_items%5B0%5D%5Bprice_data%5D%5Bunit_amount%5D=4900");
    const readBack = await stripe.retrieveCheckoutSession("cs_test_1");
    expect(readBack.paymentStatus).toBe("paid");
    expect(readBack.amountTotalCents).toBe(4900);
  });
});

describe("B-013 YouTube adapter (OAuth-ready, approval-gated)", () => {
  it("blocked without OAuth token even with API key; publish needs approval", async () => {
    const yt = new YouTubeApiAdapter({ apiKey: "yt-api-key" });
    await expect(yt.getMyChannel()).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
    await expect(yt.uploadVideo({
      metadata: { title: "T", description: "D" }, bytes: new Uint8Array([1]), contentType: "video/mp4",
      ownerApproved: true, idempotencyKey: "k1",
    })).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
    const yt2 = new YouTubeApiAdapter({ accessToken: "oauth-fixture" });
    await expect(yt2.setVideoVisibility({ videoId: "v1", privacyStatus: "public", ownerApproved: false }))
      .rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
  });

  it("resumable upload (private), schedule, channel and analytics with recorded shapes", async () => {
    const baseUrl = await fixtureServer((req, res) => {
      if (req.url.startsWith("/upload/videos")) {
        return res.json(200, {}, { Location: `${baseUrl}/upload/session_1` });
      }
      if (req.url === "/upload/session_1" && req.method === "PUT") {
        return res.json(200, { id: "vid_1", status: { privacyStatus: "private", uploadStatus: "uploaded" } });
      }
      if (req.url.startsWith("/data/videos?part=status")) {
        return res.json(200, { id: "vid_1", status: { privacyStatus: "private", publishAt: "2026-12-25T15:00:00Z" } });
      }
      if (req.url.startsWith("/data/channels")) {
        return res.json(200, { items: [{ id: "chan_1", snippet: { title: "Trinity" }, statistics: { subscriberCount: "10", videoCount: "3" } }] });
      }
      if (req.url.startsWith("/analytics/reports")) {
        return res.json(200, { columnHeaders: [{ name: "views" }], rows: [[123]] });
      }
      return res.json(404, {});
    });
    const yt = new YouTubeApiAdapter({
      accessToken: "oauth-fixture",
      dataBaseUrl: `${baseUrl}/data`, uploadBaseUrl: `${baseUrl}/upload`, analyticsBaseUrl: `${baseUrl}/analytics`,
      backoffBaseMs: 1,
    });
    const uploaded = await yt.uploadVideo({
      metadata: { title: "Video", description: "Desc" }, bytes: new Uint8Array([1, 2, 3]),
      contentType: "video/mp4", ownerApproved: true, idempotencyKey: "up_1",
    });
    expect(uploaded).toMatchObject({ videoId: "vid_1", privacyStatus: "private" });
    const scheduled = await yt.setVideoVisibility({
      videoId: "vid_1", privacyStatus: "private", publishAtIso: "2026-12-25T15:00:00Z", ownerApproved: true,
    });
    expect(scheduled.publishAt).toBe("2026-12-25T15:00:00Z");
    expect((await yt.getMyChannel()).channelId).toBe("chan_1");
    const analytics = await yt.queryAnalytics({
      channelId: "chan_1", startDate: "2026-12-01", endDate: "2026-12-20", metrics: ["views"],
    });
    expect(analytics.rows).toEqual([[123]]);
  });
});

describe("A-020 storage adapter + B-017/018/019 registry truthfulness", () => {
  it("signed URL only from provider; blocked adapter never fabricates", async () => {
    await expect(new BlockedStorageAdapter().createSignedUrl({ bucket: "b", path: "a.txt", expiresInSeconds: 3600 }))
      .rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
    const baseUrl = await fixtureServer((req, res) => {
      if (req.url === "/storage/v1/object/sign/assets/a.txt") {
        return res.json(200, { signedURL: "/object/sign/assets/a.txt?token=fixture" });
      }
      return res.json(404, {});
    });
    const storage = new SupabaseStorageAdapter({ supabaseUrl: baseUrl, serviceRoleKey: "svc-fixture", backoffBaseMs: 1 });
    const signed = await storage.createSignedUrl({ bucket: "assets", path: "a.txt", expiresInSeconds: 3600 });
    expect(signed.signedUrl).toContain("/storage/v1/object/sign/assets/a.txt?token=fixture");
  });

  it("registry never claims live without evidence; n8n zero-runtime; unused env listed", () => {
    const empty = buildIntegrationRegistry({});
    expect(empty.find((e) => e.id === "INT-GHL")?.status).toBe("blocked_unconfigured");
    expect(empty.find((e) => e.id === "INT-N8N")?.status).toBe("zero_runtime_disabled");
    const configured = buildIntegrationRegistry({ GHL_API_KEY: "k", GHL_LOCATION_ID: "loc" });
    expect(configured.find((e) => e.id === "INT-GHL")?.status).toBe("configured_unverified");
    const evidenced = buildIntegrationRegistry(
      { GHL_API_KEY: "k", GHL_LOCATION_ID: "loc" },
      { "INT-GHL": { verifiedAtIso: "2026-12-20T00:00:00Z", operation: "contacts.search", environment: "sandbox" } },
    );
    expect(evidenced.find((e) => e.id === "INT-GHL")?.status).toBe("sandbox_verified");
    expect(DECLARED_NOT_CONSUMED_ENV.length).toBeGreaterThan(20);
    expect(legacyN8nEnvPresent({ N8N_BACKUP_ENABLED: "true" })).toBe(true);
    expect(legacyN8nEnvPresent({})).toBe(false);
  });

  it("Render adapter has no n8n path even when legacy backup env is armed (B-019)", async () => {
    let backupCalled = 0;
    const baseUrl = await fixtureServer((req, res) => {
      if (req.url === "/n8n-backup-hook") { backupCalled += 1; return res.json(200, { executionId: "x" }); }
      return res.json(503, { error: "down" });
    });
    const render = new RenderWorkflowsAdapter({
      baseUrl, apiKey: "render-fixture", serviceId: "srv_down",
      backupEnabled: true, backupWebhookUrl: `${baseUrl}/n8n-backup-hook`, backupSigningSecret: "s",
    });
    expect(render.isBackupConfigured()).toBe(false);
    await expect(render.dispatchTask({
      missionId: "m1", taskId: "t1", workspaceId: "ws1", idempotencyKey: "k1", taskName: "x", artifactRefs: [],
    })).rejects.toThrow(/503/);
    expect(backupCalled).toBe(0);
    const unconfigured = new RenderWorkflowsAdapter({
      backupEnabled: true, backupWebhookUrl: `${baseUrl}/n8n-backup-hook`,
    });
    await expect(unconfigured.dispatchTask({
      missionId: "m1", taskId: "t2", workspaceId: "ws1", idempotencyKey: "k2", taskName: "x", artifactRefs: [],
    })).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
    expect(backupCalled).toBe(0);
  });
});
