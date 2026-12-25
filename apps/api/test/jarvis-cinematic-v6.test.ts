import type { AddressInfo } from "node:net";
import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import {
  JARVIS_ICON_SVG, JARVIS_PWA_HTML, JARVIS_PWA_VERSION, JARVIS_SERVICE_WORKER,
} from "../src/http/jarvis-pwa.js";
import { createApiServer } from "../src/http/server.js";
import { createLogger } from "../src/logging/logger.js";
import { DurableBridgeQueue } from "../src/modules/jarvis/bridge-queue.js";
import { frontAppPayload, pushConfig } from "../src/modules/jarvis/front-app.js";
import { ghlReadModel } from "../src/modules/jarvis/ghl-read-model.js";

/** Dani-approved cinematic Jarvis V6 (2026-12-24): eclipse/route-thread
 *  hero, durable bridge, enterprise 503-before-auth fix, VAPID gate,
 *  GHL read model with labeled $0 placeholder, offline shell. */
describe("Jarvis cinematic V6", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => { while (closers.length) await closers.pop()?.(); });

  async function startDeadStoreServer() {
    const db = new SqliteDatabaseClient(":memory:");
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error" });
    const dead = { scope: "shared", hit: async () => { throw new Error("store down"); } };
    const server = createApiServer({
      config, db, logger: createLogger("error", () => {}), rateLimitStore: dead,
      routes: [
        { method: "GET", path: "/v1/enterprise/jarvis/today",
          handler: async (ctx) => { ctx.res.statusCode = 401; ctx.res.end("{}"); } },
        { method: "POST", path: "/v1/enterprise/missions",
          handler: async (ctx) => { ctx.res.statusCode = 200; ctx.res.end("{}"); } },
      ],
    } as never);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    closers.push(async () => {
      await new Promise<void>((r) => server.close(() => r()));
      await db.close();
    });
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it("enterprise GET reads reach auth (401) instead of 503-before-auth; POST stays fail-closed", async () => {
    const base = await startDeadStoreServer();
    const read = await fetch(`${base}/v1/enterprise/jarvis/today`);
    expect(read.status).toBe(401); // auth ran; not RATE_LIMIT_STORE_UNAVAILABLE
    expect(read.headers.get("x-ratelimit-scope")).toBe("single_instance");
    const mutation = await fetch(`${base}/v1/enterprise/missions`, { method: "POST", body: "{}" });
    expect(mutation.status).toBe(503);
    expect((await mutation.json()).error.code).toBe("RATE_LIMIT_STORE_UNAVAILABLE");
  });

  it("durable bridge queue persists across instances, atomic claim, governed approval gate", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    closers.push(async () => { await db.close(); });
    const first = new DurableBridgeQueue(db);
    const { message, deduplicated } = await first.enqueue({
      workspaceId: "ws1", text: "Research partner ideas", idempotencyKey: "v6-k1",
    });
    expect(deduplicated).toBe(false);
    expect(message.status).toBe("queued");
    // New instance (deploy restart) sees the same persisted queue.
    const restarted = new DurableBridgeQueue(db);
    expect((await restarted.poll("ws1")).map((m) => m.id)).toContain(message.id);
    expect((await restarted.status()).durableStore).toBe(true);
    expect((await restarted.status()).store).toContain("durable_db");
    const dup = await restarted.enqueue({
      workspaceId: "ws1", text: "Research partner ideas", idempotencyKey: "v6-k1",
    });
    expect(dup.deduplicated).toBe(true);
    expect(dup.message.id).toBe(message.id);
    expect((await restarted.claim(message.id)).status).toBe("claimed");
    expect((await restarted.claim(message.id)).status).toBe("claimed"); // idempotent
    const done = await restarted.writeBack({
      id: message.id, result: "Drafted.", evidence: "v6_test",
    });
    expect(done.status).toBe("completed");
    expect((await first.get(message.id)).result).toBe("Drafted.");
    await expect(restarted.writeBack({ id: message.id, result: "changed" }))
      .rejects.toThrow(/already finalized/);
    const gated = await restarted.enqueue({
      workspaceId: "ws1", text: "Publish this and spend $50",
    });
    expect(gated.message.status).toBe("approval_required");
    expect(await restarted.poll("ws1")).toHaveLength(0);
    await expect(restarted.claim(gated.message.id)).rejects.toThrow(/not claimable/);
    await expect(restarted.enqueue({ workspaceId: "ws1", text: "  " }))
      .rejects.toThrow(/text is required/);
  });

  it("VAPID gate: valid pair subscribes, missing/invalid stays honestly blocked, sender off", () => {
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
    const raw = Buffer.concat([
      Buffer.from([0x04]),
      Buffer.from(jwk.x, "base64url"),
      Buffer.from(jwk.y, "base64url"),
    ]);
    const vapidPublic = raw.toString("base64url");
    const ready = pushConfig({ publicKey: vapidPublic, privateKey: "test-private" });
    expect(ready.configured).toBe(true);
    expect(ready.subscribe).toBe("ready");
    expect(ready.publicKey).toBe(vapidPublic);
    expect(ready.senderCommissioned).toBe(false);
    const missing = pushConfig({});
    expect(missing.configured).toBe(false);
    expect(missing.publicKey).toBeNull();
    expect(missing.blocker).toBe("owner_vapid_keys");
    const invalid = pushConfig({ publicKey: "not-a-key", privateKey: "x" });
    expect(invalid.configured).toBe(false);
    expect(invalid.blocker).toBe("invalid_vapid_public_key");
    const noPrivate = pushConfig({ publicKey: vapidPublic });
    expect(noPrivate.configured).toBe(false);
    expect(noPrivate.publicKey).toBeNull(); // never serve half a pair
  });

  it("GHL read model: live sections labeled, failures unavailable, revenue $0 placeholder", async () => {
    const live = await ghlReadModel({
      adapter: {
        isConfigured: () => true,
        searchContacts: async () => [{}, {}],
        listPipelines: async () => [{ id: "p1", name: "Sales" }],
        listSocialAccounts: async () => { throw new Error("GHL social failed (HTTP 403)"); },
        listWorkflows: async () => [{}],
      },
      syncRecordCount: 3,
    });
    expect(live.source).toBe("ghl_live_reads");
    expect(live.contacts).toMatchObject({ state: "live", count: 2 });
    expect(live.pipelines.names).toEqual(["Sales"]);
    expect(live.socialAccounts.state).toBe("unavailable");
    expect(live.socialAccounts.detail).toContain("403");
    expect(live.revenue.verifiedRevenueUsd).toBe(0);
    expect(live.revenue.state).toBe("placeholder_labeled");
    const placeholder = await ghlReadModel({ syncRecordCount: 0 });
    expect(placeholder.source).toBe("ghl_not_configured_placeholder");
    expect(placeholder.contacts.state).toBe("not_configured");
    expect(placeholder.contacts.count).toBeNull();
    expect(placeholder.productionGo).toBe(false);
  });

  it("front-app V6 payload carries durable bridge + push gate honestly", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    closers.push(async () => { await db.close(); });
    const bridge = await new DurableBridgeQueue(db).status();
    const fa = frontAppPayload("morning", { bridge });
    expect(fa.version).toBe("2.2.0");
    expect(fa.bridge.durableStore).toBe(true);
    expect(fa.bridge.liveOperatorPoll).toBe(false);
    expect(fa.push.configured).toBe(false);
    expect(fa.push.senderCommissioned).toBe(false);
    expect(fa.score.proven).toBe(75);
    expect(fa.score.spec).toBe(100);
  });

  it("cinematic shell V7: funnel tokens, ambient eclipse hero, glass dock, offline shell, no token storage", () => {
    expect(JARVIS_PWA_VERSION).toBe("7.1.0");
    expect(JARVIS_PWA_HTML).toContain("#FF6A00"); // funnel orange hook
    expect(JARVIS_PWA_HTML).not.toContain("#E86A17");
    expect(JARVIS_ICON_SVG).toContain("#FF6A00");
    for (const marker of [
      "hero-eclipse", "route-thread", "livechips", "heroChips",
      "/v1/jarvis/ghl-read-model", "/v1/jarvis/push-config",
      "GoHighLevel — live read model", "placeholder $0 labeled",
      "pushManager.subscribe", "applicationServerKey",
      "IntersectionObserver", "prefers-reduced-motion", "offlineBar",
      "SpeechRecognition", "speechSynthesis", // voice existing, kept
      // V7 visual layer: ambient hero, corona, sequenced nodes, tilt,
      // glass dock, staggered reveal, every-edge safe areas, perf guards
      "heroScene", "ambient a1", "corona", "node n3", "nodePulse",
      "ambientDrift", "pointermove", "requestAnimationFrame",
      "backdrop-filter:blur(18px)", "safe-area-inset-left",
      "safe-area-inset-right", "content-visibility:auto",
      "prefers-reduced-transparency", "prefers-contrast",
      "Samsung verdict on V7.1 is yours",
    ]) {
      expect(JARVIS_PWA_HTML, marker).toContain(marker);
    }
    expect(JARVIS_PWA_HTML).not.toContain("localStorage");
    expect(JARVIS_SERVICE_WORKER).toContain('startsWith("/v1/")'); // API never cached
    expect(JARVIS_SERVICE_WORKER).toContain("Stale-while-revalidate");
  });
});
