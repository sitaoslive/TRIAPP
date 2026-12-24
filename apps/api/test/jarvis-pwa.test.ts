import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import {
  JARVIS_MANIFEST,
  JARVIS_PWA_HTML,
  JARVIS_SERVICE_WORKER,
  jarvisIconPng,
} from "../src/http/jarvis-pwa.js";
import { createApiServer } from "../src/http/server.js";
import { createLogger } from "../src/logging/logger.js";

describe("Jarvis installable PWA front app", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      const close = closers.pop();
      if (close) await close();
    }
  });

  async function startTestServer(rateLimitStore?: unknown) {
    const db = new SqliteDatabaseClient(":memory:");
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error" });
    const server = createApiServer({
      config, db, logger: createLogger("error", () => {}),
      ...(rateLimitStore ? { rateLimitStore } : {}),
    } as never);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address() as AddressInfo;
    closers.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
    });
    return `http://127.0.0.1:${address.port}`;
  }

  it("manifest is installable: standalone, scoped, 192+512 png icons", () => {
    expect(JARVIS_MANIFEST.display).toBe("standalone");
    expect(JARVIS_MANIFEST.start_url).toBe("/jarvis/");
    expect(JARVIS_MANIFEST.scope).toBe("/jarvis/");
    const pngs = JARVIS_MANIFEST.icons.filter((i) => i.type === "image/png");
    expect(pngs.map((i) => i.sizes)).toContain("192x192");
    expect(pngs.map((i) => i.sizes)).toContain("512x512");
    expect(jarvisIconPng(192).subarray(1, 4).toString()).toBe("PNG");
    expect(jarvisIconPng(512).length).toBeGreaterThan(1000);
  });

  it("shell wires Today/Money/Approvals/Talk to real authenticated routes, no token storage", () => {
    for (const label of ["Today", "Money", "Approvals", "Talk to Muse"]) {
      expect(JARVIS_PWA_HTML).toContain(label);
    }
    for (const route of [
      "/health/ready", "/v1/auth/login", "/v1/auth/session", "/v1/auth/refresh",
      "/v1/workspaces", "/v1/jarvis/briefing", "/v1/jarvis/dashboard",
      "/v1/commerce/pnl", "/v1/approvals", "/v1/approvals/decide", "/v1/jarvis/command",
    ]) {
      expect(JARVIS_PWA_HTML).toContain(route);
    }
    expect(JARVIS_PWA_HTML).toContain("beforeinstallprompt");
    expect(JARVIS_PWA_HTML).toContain("safe-area-inset-bottom");
    expect(JARVIS_PWA_HTML).not.toContain("localStorage");
    expect(JARVIS_PWA_HTML).not.toContain("sessionStorage");
    // Exact error surfacing, never silent.
    expect(JARVIS_PWA_HTML).toContain("plainError");
    expect(JARVIS_SERVICE_WORKER).toContain('startsWith("/v1/")');
  });

  it("serves shell, manifest, service worker and icons same-origin", async () => {
    const base = await startTestServer();
    const shell = await fetch(`${base}/jarvis/`);
    expect(shell.status).toBe(200);
    expect(shell.headers.get("content-type")).toContain("text/html");
    expect(shell.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(await shell.text()).toContain("Talk to Muse");

    const manifest = await fetch(`${base}/jarvis/manifest.webmanifest`);
    expect(manifest.status).toBe(200);
    expect((await manifest.json()).short_name).toBe("Trinity");

    const sw = await fetch(`${base}/jarvis/sw.js`);
    expect(sw.status).toBe(200);
    expect(sw.headers.get("service-worker-allowed")).toBe("/jarvis/");

    const icon = await fetch(`${base}/jarvis/icon-512.png`);
    expect(icon.status).toBe(200);
    expect(icon.headers.get("content-type")).toBe("image/png");

    expect((await fetch(`${base}/jarvis/nope`)).status).toBe(404);
  });

  it("shell and /healthz survive a dead shared rate-limit store", async () => {
    const deadStore = {
      scope: "shared",
      hit: async () => { throw new Error("store down"); },
    };
    const base = await startTestServer(deadStore);
    expect((await fetch(`${base}/jarvis/`)).status).toBe(200);
    const healthz = await fetch(`${base}/healthz`);
    expect(healthz.status).toBe(200);
    expect((await healthz.json()).status).toBe("ok");
    // Plain /health keep-warm alias must also survive a dead store.
    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
    expect((await health.json()).status).toBe("ok");
  });
});
