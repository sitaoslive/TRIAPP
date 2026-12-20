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
const TEST_SECRET = "quant-full-spec-test-secret-at-least-32-chars!!";

describe("TRINITY QUANT full-spec routes", () => {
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
    const owner = app.services.auth.signToken("owner-quant-full");
    const created = await req("POST", "/v1/workspaces", owner, {
      slug: "quant-full-workspace", name: "Quant Full Workspace",
    });
    expect(created.status).toBe(201);
    const workspaceId = (created.json.workspace as { id: string }).id;
    return { req, workspaceId, owner, outsider: app.services.auth.signToken("outsider-quant-full") };
  }

  it("serves upstream/brokers/desk/division honestly with auth + isolation", async () => {
    const { req, workspaceId, owner, outsider } = await startApp();
    expect((await req("GET", `/v1/quant/upstream?workspaceId=${workspaceId}`)).status).toBe(401);
    expect((await req("GET", `/v1/quant/upstream?workspaceId=${workspaceId}`, outsider)).status).toBe(403);

    const upstream = await req("GET", `/v1/quant/upstream?workspaceId=${workspaceId}`, owner);
    expect(upstream.status).toBe(200);
    expect(upstream.json.pinnedSha).toBe("0338f66b88e6244a773ae98d2e17332cb0e8c92e");
    expect(upstream.json.strategies as unknown[]).toHaveLength(14);
    expect(upstream.json.bots as unknown[]).toHaveLength(10);
    expect(upstream.json.desks as unknown[]).toHaveLength(10);

    const brokers = await req("GET", `/v1/quant/brokers?workspaceId=${workspaceId}`, owner);
    expect(brokers.status).toBe(200);
    expect(brokers.json.liveEnabled).toBe(false);
    expect(brokers.json.brokers as unknown[]).toHaveLength(4);

    const desk = await req("GET", `/v1/quant/desk?workspaceId=${workspaceId}`, owner);
    expect(desk.status).toBe(200);
    expect(desk.json.liveEnabled).toBe(false);
    expect(desk.json.workflows as unknown[]).toHaveLength(3);

    const division = await req("GET", `/v1/quant/division?workspaceId=${workspaceId}`, owner);
    expect(division.status).toBe(200);
    expect(JSON.stringify(division.json)).toContain("deposits are not revenue");
  });

  it("maps NL commands without executing; real-money language needs approval", async () => {
    const { req, workspaceId, owner } = await startApp();
    const mapped = await req("POST", "/v1/quant/command/map", owner, {
      workspaceId, command: "show quant dashboard",
    });
    expect(mapped.status).toBe(200);
    expect(mapped.json.executed).toBe(false);
    const realMoney = await req("POST", "/v1/quant/command/map", owner, {
      workspaceId, command: "buy 100 shares of AAPL with real money now",
    });
    expect(realMoney.status).toBe(200);
    expect(realMoney.json.executed).toBe(false);
    expect(JSON.stringify(realMoney.json)).toMatch(/approval/i);
  });

  it("Qwen4 control center: not_configured, never connected, paid fallback off", async () => {
    const { req, workspaceId, owner, outsider } = await startApp();
    expect((await req("GET", `/v1/model-gateway/qwen4?workspaceId=${workspaceId}`, outsider)).status).toBe(403);
    const res = await req("GET", `/v1/model-gateway/qwen4?workspaceId=${workspaceId}`, owner);
    expect(res.status).toBe(200);
    const config = res.json.config as Record<string, unknown>;
    expect(config.enabled).toBe(false);
    expect(config.aiPaidFallbackEnabled).toBe(false);
    expect(config.aiDailyBudgetUsd).toBe(0);
    const cc = res.json.controlCenter as { qwen4: Record<string, unknown> };
    expect(cc.qwen4.modelId).toBe("Qwen/Qwen4-35B-A3B");
    expect(cc.qwen4.connected).toBe(false);
    expect(cc.qwen4.freeQuotaVerified).toBe(false);
    expect(JSON.stringify(res.json)).not.toContain(TEST_SECRET);
  });
});
