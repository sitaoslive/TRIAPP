import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { hashOwnerPassword } from "../src/modules/auth/platform.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

const OWNER_ENV = ["TRINITY_OWNER_EMAIL", "TRINITY_OWNER_USER_ID", "TRINITY_OWNER_PASSWORD_HASH"] as const;

describe("workspace session bootstrap (login discovery)", () => {
  const closers: Array<() => Promise<void>> = [];
  const saved = new Map<string, string | undefined>();

  afterEach(async () => {
    for (const key of OWNER_ENV) {
      const value = saved.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    saved.clear();
    while (closers.length > 0) {
      const close = closers.pop();
      if (close) await close();
    }
  });

  function setOwnerEnv() {
    for (const key of OWNER_ENV) saved.set(key, process.env[key]);
    process.env.TRINITY_OWNER_EMAIL = "owner@example.test";
    process.env.TRINITY_OWNER_USER_ID = "owner";
    process.env.TRINITY_OWNER_PASSWORD_HASH = hashOwnerPassword("test-owner-password-123");
  }

  async function startApp(rateLimitStore?: unknown) {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error", TRINITY_AUTH_TOKEN_SECRET: "test-auth-secret-at-least-32-chars-long" });
    const app = buildApiApplication({
      config, db, logger: createLogger("error", () => {}),
      ...(rateLimitStore ? { rateLimitStore } : {}),
    } as never);
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    const address = app.server.address() as AddressInfo;
    closers.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });
    return `http://127.0.0.1:${address.port}`;
  }

  async function login(baseUrl: string): Promise<string> {
    const res = await fetch(`${baseUrl}/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "owner@example.test", password: "test-owner-password-123" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { token: string };
    return body.token;
  }

  it("workspaces 200 with store down + valid token; owner workspace bootstrapped once", async () => {
    setOwnerEnv();
    const down = { scope: "shared", hit: async () => { throw new Error("store down"); } };
    const baseUrl = await startApp(down);
    const token = await login(baseUrl);
    const headers = { authorization: `Bearer ${token}` };

    const first = await fetch(`${baseUrl}/v1/workspaces`, { headers });
    expect(first.status).toBe(200);
    expect(first.headers.get("x-ratelimit-limit")).toBe("20");
    expect(first.headers.get("x-ratelimit-scope")).toBe("single_instance");
    const firstBody = (await first.json()) as {
      workspaces: Array<{ workspace: { id: string; name: string }; role: string }>;
      degraded: boolean;
    };
    expect(firstBody.degraded).toBe(false);
    expect(firstBody.workspaces).toHaveLength(1);
    expect(firstBody.workspaces[0]?.role).toBe("owner");
    expect(firstBody.workspaces[0]?.workspace.name).toBe("Trinity Owner");

    // Idempotent: second discovery returns the same single workspace.
    const second = await fetch(`${baseUrl}/v1/workspaces`, { headers });
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as typeof firstBody;
    expect(secondBody.workspaces).toHaveLength(1);
    expect(secondBody.workspaces[0]?.workspace.id).toBe(firstBody.workspaces[0]?.workspace.id);
  });

  it("401 without token even when store is down (not 503)", async () => {
    setOwnerEnv();
    const down = { scope: "shared", hit: async () => { throw new Error("store down"); } };
    const baseUrl = await startApp(down);
    const res = await fetch(`${baseUrl}/v1/workspaces`);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).not.toBe("RATE_LIMIT_STORE_UNAVAILABLE");
  });

  it("non-bootstrap api routes stay fail-closed 503 when store is down", async () => {
    setOwnerEnv();
    const down = { scope: "shared", hit: async () => { throw new Error("store down"); } };
    const baseUrl = await startApp(down);
    const token = await login(baseUrl);
    const res = await fetch(`${baseUrl}/v1/anything`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code)
      .toBe("RATE_LIMIT_STORE_UNAVAILABLE");
    // POST /v1/workspaces is not session bootstrap: also fail-closed.
    const post = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ slug: "another-workspace", name: "Another" }),
    });
    expect(post.status).toBe(503);
  });

  it("fallback limiter returns 429 after 20 workspace-discovery hits in a minute", async () => {
    setOwnerEnv();
    const down = { scope: "shared", hit: async () => { throw new Error("store down"); } };
    const baseUrl = await startApp(down);
    const token = await login(baseUrl);
    let last = 0;
    for (let i = 0; i < 21; i += 1) {
      last = (await fetch(`${baseUrl}/v1/workspaces`, {
        headers: { authorization: `Bearer ${token}` },
      })).status;
    }
    expect(last).toBe(429);
  });

  it("degraded owner workspace shape when DB is unreachable; non-owner errors propagate", async () => {
    const failingDb = {
      engine: "postgres",
      query: async () => { throw new Error("db unreachable"); },
      withTransaction: async () => { throw new Error("db unreachable"); },
    };
    const service = new WorkspaceService(failingDb as never);
    const result = await service.listForSessionBootstrap("owner", "owner");
    expect(result.degraded).toBe(true);
    expect(result.workspaces).toHaveLength(1);
    expect(result.workspaces[0]?.role).toBe("owner");
    expect(result.workspaces[0]?.degraded).toBe(true);
    // App-parseable: entry.role === "owner", workspace.id/name non-blank.
    expect(result.workspaces[0]?.workspace.id).toBe("owner-bootstrap");
    expect(result.workspaces[0]?.workspace.name).toBe("Trinity Owner (staging degraded)");
    await expect(service.listForSessionBootstrap("someone-else", "owner"))
      .rejects.toThrow("db unreachable");
  });
});
