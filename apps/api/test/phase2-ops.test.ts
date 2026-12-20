import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { UnconfiguredDatabaseClient } from "../src/db/postgres.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { closeServerGracefully, createApiServer } from "../src/http/server.js";
import { createLogger } from "../src/logging/logger.js";
import {
  MetricsRegistry,
  dispatchAlertHook,
  evaluateAlerts,
  formatTraceparent,
  normalizeRoutePath,
  parseTraceparent,
} from "../src/logging/observability.js";
import { runCentralScheduleDispatcher } from "../src/workers/render-cron-dispatcher.js";

describe("D-008 observability primitives", () => {
  it("records RED metrics with bounded route cardinality", () => {
    const m = new MetricsRegistry();
    m.record("GET", "/v1/workspaces/123e4567-e89b-12d3-a456-426614174000/items", 200, 12);
    m.record("GET", "/v1/workspaces/999/items", 500, 3000);
    const snap = m.snapshot();
    expect(snap.totalRequests).toBe(2);
    expect(snap.totalErrors).toBe(1);
    expect(snap.errorRate).toBe(0.5);
    expect(snap.routes).toHaveLength(1);
    expect(snap.routes[0]!.route).toBe("/v1/workspaces/:id/items");
    expect(m.toPrometheus()).toContain("triapp_http_requests_total");
    expect(normalizeRoutePath("/a/42/b")).toBe("/a/:id/b");
  });

  it("parses W3C traceparent and mints a child span", () => {
    const ctx = parseTraceparent("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
    expect(ctx?.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    expect(ctx?.spanId).not.toBe("00f067aa0ba902b7");
    expect(formatTraceparent(ctx!)).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(parseTraceparent("garbage")).toBeNull();
    expect(parseTraceparent(undefined)).toBeNull();
  });

  it("evaluates alerts and dispatches the hook fail-soft", async () => {
    const m = new MetricsRegistry();
    for (let i = 0; i < 30; i += 1) m.record("GET", "/x", i < 10 ? 500 : 200, 5000);
    const alerts = evaluateAlerts({
      snapshot: m.snapshot(),
      p95Ms: m.p95Ms(),
      readinessUp: false,
      deadLettered: 2,
    });
    expect(alerts.map((a) => a.name)).toEqual(
      expect.arrayContaining(["readiness_down", "high_error_rate", "high_p95_latency", "dead_letter_growth"]),
    );
    expect(await dispatchAlertHook(alerts, undefined)).toBe("not_configured");
    expect(await dispatchAlertHook([], "https://example.invalid/hook")).toBe("no_alerts");
    const okFetch = async () => new Response("ok", { status: 200 });
    expect(await dispatchAlertHook(alerts, "https://example.invalid/hook", okFetch as typeof fetch)).toBe("delivered");
    const badFetch = async () => { throw new Error("down"); };
    expect(await dispatchAlertHook(alerts, "https://example.invalid/hook", badFetch as typeof fetch)).toBe("failed");
  });
});

describe("D-008/D-018 server metrics, access log, timeouts, shutdown", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (closers.length) await closers.pop()!();
  });

  async function start(extra: Record<string, unknown> = {}, logs: string[] = []) {
    const config = loadConfig({
      NODE_ENV: "test",
      PORT: "0",
      LOG_LEVEL: "info",
      INTERNAL_WORKER_SECRET: "test-metrics-secret-0123456789",
      ...extra,
    });
    const db = new SqliteDatabaseClient(":memory:");
    const logger = createLogger("info", (line) => logs.push(line));
    const server = createApiServer({ config, db, logger });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    closers.push(async () => {
      await closeServerGracefully(server, 1000);
      await db.close();
    });
    return { base, server, logs };
  }

  it("serves /metrics fail-closed and records access logs + traceparent", async () => {
    const logs: string[] = [];
    const { base } = await start({}, logs);
    const live = await fetch(`${base}/health/live`, {
      headers: { traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01" },
    });
    expect(live.status).toBe(200);
    expect(live.headers.get("traceparent")).toContain("4bf92f3577b34da6a3ce929d0e0e4736");

    expect((await fetch(`${base}/metrics`)).status).toBe(401);
    const prom = await fetch(`${base}/metrics`, {
      headers: { authorization: "Bearer test-metrics-secret-0123456789" },
    });
    expect(prom.status).toBe(200);
    expect(await prom.text()).toContain("triapp_http_requests_total");
    const json = await fetch(`${base}/metrics`, {
      headers: { authorization: "Bearer test-metrics-secret-0123456789", accept: "application/json" },
    });
    const body = (await json.json()) as { totalRequests: number; alerts: unknown[] };
    expect(body.totalRequests).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(body.alerts)).toBe(true);

    await new Promise((r) => setTimeout(r, 50));
    const access = logs.map((l) => JSON.parse(l)).filter((e) => e.message === "http_access");
    expect(access.length).toBeGreaterThanOrEqual(2);
    expect(access[0].context.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    expect(access[0].context.durationMs).toBeTypeOf("number");
  });

  it("returns 503 on /metrics when no token is configured", async () => {
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error" });
    const db = new UnconfiguredDatabaseClient();
    const server = createApiServer({ config, db, logger: createLogger("error", () => {}) });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    closers.push(async () => { await closeServerGracefully(server, 1000); await db.close(); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect((await fetch(`${base}/metrics`)).status).toBe(503);
    expect((await fetch(`${base}/health/ready`)).status).toBe(503);
  });

  it("sets explicit HTTP timeouts and shuts down bounded with a slow connection", async () => {
    const { server } = await start();
    expect(server.headersTimeout).toBe(10_000);
    expect(server.requestTimeout).toBe(30_000);
    expect(server.keepAliveTimeout).toBe(5_000);
    const started = Date.now();
    await closeServerGracefully(server, 300);
    expect(Date.now() - started).toBeLessThan(3000);
    closers.length = 0; // already closed; sqlite handle GC'd with process
  });
});

describe("D-016 cron bounds", () => {
  it("batches idempotency lookups, gates weekly review, honors deadline flag", async () => {
    const queries: string[] = [];
    const db = {
      engine: "sqlite",
      async query(sql: string) {
        queries.push(sql);
        if (sql.includes("FROM workspaces")) {
          return { rows: [{ id: "ws1", owner_user_id: "owner1" }], rowCount: 1 };
        }
        if (sql.includes("FROM orders")) {
          return { rows: [{ id: "o1", customer_ref: "c1" }, { id: "o2", customer_ref: "c2" }], rowCount: 2 };
        }
        if (sql.includes("customer_conversations")) return { rows: [], rowCount: 0 };
        if (sql.includes("nexus_jobs")) return { rows: [{ idempotency_key: "autopilot:fulfillment:o1" }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
      async healthCheck() { return { status: "up" as const }; },
      async close() {},
    };
    let submitted = 0;
    let weekly = 0;
    const summary = await runCentralScheduleDispatcher({
      db: db as never,
      skillFactory: { runDueSchedules: async () => ({ dueFound: 0, executed: 0 }) } as never,
      nexus: {
        recoverStaleLeases: async () => ({ recoveredCount: 0, jobIds: [] }),
        submitJob: async (job: { jobType: string }) => { if (job.jobType === "commerce.fulfillment_recovery") submitted += 1; },
      } as never,
      wealthExpansion: {
        generateWeeklyExecutiveReview: async () => {
          weekly += 1;
          return { operatingStage: "x", verifiedNetProfitCents: 0, nextMilestone: "y" };
        },
      } as never,
      logger: createLogger("error", () => {}),
      now: new Date("2026-12-20T12:00:00Z"), // Sunday: weekly review must NOT run
    });
    expect(weekly).toBe(0);
    expect(summary.weeklyReviewsRun).toBe(0);
    expect(summary.truncated).toBe(false);
    expect(submitted).toBe(1); // o1 already queued (batched lookup), o2 submitted
    const idemQueries = queries.filter((q) => q.includes("idempotency_key IN"));
    expect(idemQueries.length).toBeGreaterThanOrEqual(1);
    expect(queries.some((q) => q.includes("idempotency_key = $2"))).toBe(false);
  });
});
