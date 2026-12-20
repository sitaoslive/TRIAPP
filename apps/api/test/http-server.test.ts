import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  PublicErrorEnvelopeSchema,
} from "@triapp/contracts";
import { loadConfig } from "../src/config/env.js";
import { UnconfiguredDatabaseClient } from "../src/db/postgres.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createApiServer } from "../src/http/server.js";
import { createLogger } from "../src/logging/logger.js";

describe("HTTP server foundation", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      const close = closers.pop();
      if (close) {
        await close();
      }
    }
  });

  async function startTestServer(db: SqliteDatabaseClient | UnconfiguredDatabaseClient) {
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error" });
    const logger = createLogger("error", () => {});
    const server = createApiServer({ config, db, logger });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;

    closers.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
    });

    return { baseUrl };
  }

  it("serves /health/live and /health/ready with 200 when database is healthy", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    const { baseUrl } = await startTestServer(db);

    const liveRes = await fetch(`${baseUrl}/health/live`, {
      headers: { "x-request-id": "req-live-1" },
    });
    expect(liveRes.status).toBe(200);
    expect(liveRes.headers.get("x-request-id")).toBe("req-live-1");
    expect(liveRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(liveRes.headers.get("x-frame-options")).toBe("DENY");
    const liveBody = HealthLiveResponseSchema.parse(await liveRes.json());
    expect(liveBody.status).toBe("ok");

    const readyRes = await fetch(`${baseUrl}/health/ready`);
    expect(readyRes.status).toBe(200);
    const readyBody = HealthReadyResponseSchema.parse(await readyRes.json());
    expect(readyBody.status).toBe("ready");
    expect(readyBody.checks.database.status).toBe("up");
  });

  it("returns 503 on /health/ready when database is unconfigured", async () => {
    const db = new UnconfiguredDatabaseClient();
    const { baseUrl } = await startTestServer(db);

    const readyRes = await fetch(`${baseUrl}/health/ready`);
    expect(readyRes.status).toBe(503);
    const readyBody = HealthReadyResponseSchema.parse(await readyRes.json());
    expect(readyBody.status).toBe("degraded");
    expect(readyBody.checks.database.status).toBe("unconfigured");
  });

  it("returns structured 404 error envelope for unknown routes", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    const { baseUrl } = await startTestServer(db);

    const res = await fetch(`${baseUrl}/does-not-exist`);
    expect(res.status).toBe(404);
    const body = PublicErrorEnvelopeSchema.parse(await res.json());
    expect(body.error.code).toBe("NOT_FOUND");
  });

  it("enforces sliding-window HTTP rate limiting with 429 and Retry-After", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error" });
    const logger = createLogger("error", () => {});
    const server = createApiServer({
      config,
      db,
      logger,
      rateLimitMaxRequests: 2,
      rateLimitWindowMs: 60_000,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;
    try {
      expect((await fetch(`${baseUrl}/health/ready`)).status).toBe(200);
      expect((await fetch(`${baseUrl}/health/ready`)).status).toBe(200);
      const limited = await fetch(`${baseUrl}/health/ready`);
      expect(limited.status).toBe(429);
      expect(limited.headers.get("retry-after")).toBeTruthy();
      const body = PublicErrorEnvelopeSchema.parse(await limited.json());
      expect(body.error.code).toBe("RATE_LIMITED");
      expect(body.error.retryable).toBe(true);
      expect(limited.headers.get("x-correlation-id")).toBeTruthy();
      expect(limited.headers.get("x-response-time-ms")).toBeTruthy();

      // A-007 remediation: CORS reflects only allowlisted origins.
      const preflight = await fetch(`${baseUrl}/v1/workspaces`, {
        method: "OPTIONS",
        headers: { origin: "http://localhost:3000" },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");
      const evilPreflight = await fetch(`${baseUrl}/v1/workspaces`, {
        method: "OPTIONS",
        headers: { origin: "https://evil.example.com" },
      });
      expect(evilPreflight.headers.get("access-control-allow-origin")).toBeNull();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
    }
  });
});
