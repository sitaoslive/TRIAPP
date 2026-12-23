import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createApiServer } from "../src/http/server.js";
import { createLogger } from "../src/logging/logger.js";

// Staging 2026-12-23: /health/ready returned 503
// RATE_LIMIT_STORE_UNAVAILABLE because the shared store/DB was down, so
// readiness could not report the very outage it exists to diagnose.
describe("health readiness during shared-store outage", () => {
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

  it("ready reports checks via in-memory fallback, never RATE_LIMIT_STORE_UNAVAILABLE", async () => {
    const down = { scope: "shared", hit: async () => { throw new Error("store down"); } };
    const base = await start(down);
    const res = await fetch(`${base}/health/ready`);
    expect(res.headers.get("x-ratelimit-scope")).toBe("single_instance");
    const body = (await res.json()) as {
      status: string;
      checks: {
        database: { status: string; configured: boolean };
        owner: { provisioned: boolean };
        rateLimit: { scope: string };
      };
      error?: { code: string };
    };
    expect(body.error?.code).not.toBe("RATE_LIMIT_STORE_UNAVAILABLE");
    expect(["ready", "degraded"]).toContain(body.status);
    expect(typeof body.checks.database.configured).toBe("boolean");
    expect(typeof body.checks.owner.provisioned).toBe("boolean");
    expect(body.checks.rateLimit.scope).toBe("single_instance");
    // Presence booleans only: no connection string or identity leaks.
    expect(JSON.stringify(body)).not.toContain("postgres://");
    expect(JSON.stringify(body)).not.toContain("@");
  });

  it("non-health api routes stay fail-closed when shared store is down", async () => {
    const down = { scope: "shared", hit: async () => { throw new Error("store down"); } };
    const base = await start(down);
    const res = await fetch(`${base}/v1/anything`);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code)
      .toBe("RATE_LIMIT_STORE_UNAVAILABLE");
  });

  it("health fallback is still capped (429 after limit)", async () => {
    const down = { scope: "shared", hit: async () => { throw new Error("store down"); } };
    const db = new SqliteDatabaseClient(":memory:");
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error" });
    const server = createApiServer({
      config, db, logger: createLogger("error", () => {}),
      rateLimitStore: down, rateLimitMaxRequests: 3,
    } as never);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address() as AddressInfo;
    closers.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
    });
    const base = `http://127.0.0.1:${address.port}`;
    let last = 0;
    for (let i = 0; i < 4; i += 1) {
      last = (await fetch(`${base}/health/ready`)).status;
    }
    expect(last).toBe(429);
  });
});
