import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createApiServer } from "../src/http/server.js";
import { createLogger } from "../src/logging/logger.js";

// Staging 2026-12-25: GET / , bogus routes and HEAD /jarvis/ returned 503
// RATE_LIMIT_STORE_UNAVAILABLE during a shared-store outage, so uptime
// probes reported a false down while /health/ready and /jarvis/ were up.
describe("root + public reads during shared-store outage", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (closers.length > 0) {
      const close = closers.pop();
      if (close) await close();
    }
  });

  async function start(rateLimitStore?: unknown) {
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

  const down = { scope: "shared", hit: async () => { throw new Error("store down"); } };

  it("GET / returns 200 identity + pointers via fallback, never 503", async () => {
    const base = await start(down);
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ratelimit-scope")).toBe("single_instance");
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("ok");
    expect(body.jarvis).toBe("/jarvis/");
    expect(body.health).toBe("/health/ready");
    expect(JSON.stringify(body)).not.toContain("@");
  });

  it("HEAD / and HEAD /jarvis/ return 200 with no body", async () => {
    const base = await start(down);
    const root = await fetch(`${base}/`, { method: "HEAD" });
    expect(root.status).toBe(200);
    expect(await root.text()).toBe("");
    const jarvis = await fetch(`${base}/jarvis/`, { method: "HEAD" });
    expect(jarvis.status).toBe(200);
    expect(await jarvis.text()).toBe("");
  });

  it("bogus public path returns honest 404, not 503", async () => {
    const base = await start(down);
    const res = await fetch(`${base}/no-such-page`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("NOT_FOUND");
  });

  it("mutations, /v1, webhooks, /metrics stay fail-closed 503", async () => {
    const base = await start(down);
    for (const [method, path] of [
      ["POST", "/"],
      ["GET", "/v1/anything"],
      ["POST", "/v1/anything"],
      ["GET", "/metrics"],
      ["POST", "/v1/payments/webhooks/stripe"],
    ] as const) {
      const res = await fetch(`${base}${path}`, { method });
      expect(res.status, `${method} ${path}`).toBe(503);
      expect(((await res.json()) as { error: { code: string } }).error.code)
        .toBe("RATE_LIMIT_STORE_UNAVAILABLE");
    }
  });

  it("public-read fallback is still capped (429 after limit)", async () => {
    const base = await start(down);
    let last = 0;
    for (let i = 0; i < 121; i += 1) {
      last = (await fetch(`${base}/`)).status;
    }
    expect(last).toBe(429);
  });

  it("root works normally when the shared store is healthy", async () => {
    const base = await start();
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("ok");
  });
});
