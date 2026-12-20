import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

/**
 * Full-spec integration routes: upstream/brokers/desk/division/command-map
 * + Qwen4 control center. Sandbox only: paper, live disabled, USD 0.
 */
const TEST_SECRET = "growth-test-secret-at-least-32-chars!!";

describe("TRINITY Growth routes", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (closers.length > 0) await closers.pop()?.();
  });

  async function startApp() {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const app = buildApiApplication({
      config: loadConfig({
        NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error",
        TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET,
      }),
      db, logger: createLogger("error", () => {}),
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;
    closers.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });
    const req = async (
      method: string, path: string, token?: string, body?: unknown,
    ): Promise<{ status: number; json: Record<string, unknown> }> => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: res.status, json: (await res.json()) as Record<string, unknown> };
    };
    const owner = app.services.auth.signToken("owner-growth");
    const created = await req("POST", "/v1/workspaces", owner, {
      slug: "growth-workspace", name: "Growth Workspace",
    });
    expect(created.status).toBe(201);
    const workspaceId = (created.json.workspace as { id: string }).id;
    return { req, workspaceId, owner, outsider: app.services.auth.signToken("outsider-growth") };
  }

  it("serves growth status/upstreams/pilots honestly with isolation", async () => {
    const { req, workspaceId, owner, outsider } = await startApp();
    expect((await req("GET", `/v1/growth/status?workspaceId=${workspaceId}`)).status).toBe(401);
    expect((await req("GET", `/v1/growth/status?workspaceId=${workspaceId}`, outsider)).status).toBe(403);
    const status = await req("GET", `/v1/growth/status?workspaceId=${workspaceId}`, owner);
    expect(status.status).toBe(200);
    expect(status.json.automationMode).toBe("supervised");
    expect(status.json.outboundEnabled).toBe(false);
    expect(status.json.externalPublicationEnabled).toBe(false);
    expect(status.json.sellbirdOutboundEnabled).toBe(false);
    expect(status.json.sellbirdLicenseReview).toBe("awaiting_license_review");
    expect(status.json.verifiedRevenueUsd).toBe(0);
    const upstreams = await req("GET", `/v1/growth/upstreams?workspaceId=${workspaceId}`, owner);
    expect(upstreams.json.upstreams as unknown[]).toHaveLength(3);
    const pilots = await req("GET", `/v1/growth/pilots?workspaceId=${workspaceId}`, owner);
    expect(pilots.json.pilots as unknown[]).toHaveLength(6);
  });

  it("maps NL commands without executing; spend/publish needs approval", async () => {
    const { req, workspaceId, owner } = await startApp();
    const mapped = await req("POST", "/v1/growth/command/map", owner, {
      workspaceId, command: "show growth dashboard",
    });
    expect(mapped.status).toBe(200);
    expect(mapped.json.executed).toBe(false);
    const spend = await req("POST", "/v1/growth/command/map", owner, {
      workspaceId, command: "publish the campaign and spend budget now",
    });
    expect(spend.json.executed).toBe(false);
    expect(JSON.stringify(spend.json)).toMatch(/approval/i);
  });
});
