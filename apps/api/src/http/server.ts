import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { HealthLiveResponse, HealthReadyResponse } from "@triapp/contracts";
import type { AppConfig } from "../config/env.js";
import type { DatabaseClient } from "../db/types.js";
import {
  NotFoundError,
  ValidationError,
  normalizeUnknownError,
} from "../errors/app-error.js";
import type { Logger } from "../logging/logger.js";
import {
  InMemoryRateLimitStore,
  type RateLimitStore,
} from "../modules/security/rate-limit-store.js";
import {
  MetricsRegistry,
  dispatchAlertHook,
  evaluateAlerts,
  formatTraceparent,
  newTraceContext,
  parseTraceparent,
} from "../logging/observability.js";

const MAX_JSON_BODY_BYTES = 1024 * 1024; // 1 MiB

export interface RequestContext {
  requestId: string;
  traceId: string;
  method: string;
  path: string;
  url: URL;
  req: IncomingMessage;
  res: ServerResponse;
}

export type RouteHandler = (ctx: RequestContext) => Promise<void>;

export interface RouteDefinition {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  handler: RouteHandler;
}

export interface ApiServerDependencies {
  config: AppConfig;
  db: DatabaseClient;
  logger: Logger;
  routes?: readonly RouteDefinition[];
  rateLimitMaxRequests?: number;
  rateLimitWindowMs?: number;
  corsAllowedOrigins?: string;
  /** A-019: inject a shared store for multi-instance limits; default is
   *  single-instance in-memory and is labeled as such. */
  rateLimitStore?: RateLimitStore;
  /** C-023: trusted proxy hops for X-Forwarded-For (0 = ignore header). */
  trustProxyHops?: number;
  /** D-008: injectable for tests; defaults to a fresh registry. */
  metrics?: MetricsRegistry;
  /** D-008: bearer token for /metrics; defaults to INTERNAL_WORKER_SECRET. */
  metricsToken?: string;
  /** D-008: owner alert webhook; defaults to ALERT_WEBHOOK_URL. */
  alertWebhookUrl?: string;
}

/**
 * A-007/C-023: CORS origins come from TRINITY_CORS_ALLOWED_ORIGINS
 * (comma-separated exact origins). Default keeps local dev working only;
 * production must configure its real origins. Wildcards never reflect.
 */
export function corsAllowedOrigins(
  configured?: string,
  env: Record<string, string | undefined> = process.env,
): ReadonlySet<string> {
  const raw = configured ?? env.TRINITY_CORS_ALLOWED_ORIGINS;
  if (!raw?.trim()) {
    // C-023: localhost defaults are dev/test only; staging/production must
    // configure exact origins or CORS stays closed (fail-closed).
    if (env.NODE_ENV === "production" || env.NODE_ENV === "staging") return new Set();
    return new Set(["http://localhost:3000", "http://127.0.0.1:3000"]);
  }
  return new Set(
    raw
      .split(",")
      .map((o) => o.trim().replace(/\/$/, ""))
      .filter((o) => o.length > 0 && o !== "*"),
  );
}

export function setSecurityHeaders(
  res: ServerResponse,
  requestId: string,
  requestOrigin?: string,
  allowedOrigins: ReadonlySet<string> = corsAllowedOrigins(),
): void {
  res.setHeader("X-Request-Id", requestId);
  res.setHeader("X-Correlation-Id", requestId);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Vary", "Origin");
  if (requestOrigin && allowedOrigins.has(requestOrigin.replace(/\/$/, ""))) {
    res.setHeader("Access-Control-Allow-Origin", requestOrigin);
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Request-Id");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Max-Age", "600");
  }
}

/** D-018: bounded graceful shutdown; forces close after the deadline. */
export async function closeServerGracefully(
  server: Server,
  timeoutMs = 10_000,
): Promise<void> {
  const bounded = Math.max(100, Math.min(timeoutMs, 60_000));
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      server.closeAllConnections?.();
      resolve();
    }, bounded);
    timer.unref?.();
    server.close(() => {
      clearTimeout(timer);
      resolve();
    });
    server.closeIdleConnections?.();
  });
}

export function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Length", Buffer.byteLength(payload));
  res.end(payload);
}

export async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      throw new ValidationError("Request payload exceeds maximum allowed size");
    }
    chunks.push(buf);
  }

  return totalBytes === 0 ? "" : Buffer.concat(chunks).toString("utf8");
}

export async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const raw = await readRawBody(req);
  if (!raw) {
    return {};
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new ValidationError("Malformed JSON request body");
  }
}

/** C-023 rate-limit identity: principal hash when authenticated, else IP.
 *  X-Forwarded-For is honored only with an explicit trusted-hop count. */
export function rateLimitClientKey(
  req: IncomingMessage, trustProxyHops: number,
): string {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.trim()) {
    return `principal:${createHash("sha256").update(auth.trim()).digest("hex").slice(0, 24)}`;
  }
  if (trustProxyHops > 0) {
    const xff = req.headers["x-forwarded-for"];
    const parts = (Array.isArray(xff) ? xff.join(",") : xff ?? "")
      .split(",").map((v) => v.trim()).filter(Boolean);
    const idx = parts.length - trustProxyHops;
    if (idx >= 0 && parts[idx]) return `ip:${parts[idx]}`;
  }
  return `ip:${req.socket.remoteAddress ?? "unknown"}`;
}

export function createApiServer(deps: ApiServerDependencies): Server {
  const startedAtMs = Date.now();
  const extraRoutes = deps.routes ?? [];
  const rateLimitMax = deps.rateLimitMaxRequests ?? 120;
  const rateLimitWindowMs = deps.rateLimitWindowMs ?? 60_000;
  const rateLimitStore: RateLimitStore = deps.rateLimitStore ?? new InMemoryRateLimitStore();
  const trustProxyHops = deps.trustProxyHops ??
    (deps.config as unknown as Record<string, unknown>).TRINITY_TRUST_PROXY_HOPS as number ?? 0;
  const allowedOrigins = corsAllowedOrigins(
    deps.corsAllowedOrigins ?? deps.config.TRINITY_CORS_ALLOWED_ORIGINS,
  );
  const metrics = deps.metrics ?? new MetricsRegistry();
  const metricsToken = deps.metricsToken ?? deps.config.INTERNAL_WORKER_SECRET;
  const alertWebhookUrl = deps.alertWebhookUrl ?? deps.config.ALERT_WEBHOOK_URL;
  let lastAlertDispatchMs = 0;

  const server = createServer((req, res) => {
    const incomingId = req.headers["x-request-id"];
    const requestId =
      typeof incomingId === "string" && incomingId.trim().length > 0 && incomingId.length <= 128
        ? incomingId.trim()
        : randomUUID();

    const trace =
      parseTraceparent(
        typeof req.headers.traceparent === "string" ? req.headers.traceparent : undefined,
      ) ?? newTraceContext();
    res.setHeader("traceparent", formatTraceparent(trace));
    const reqStartedMs = performance.now();
    res.on("finish", () => {
      const durationMs = Math.round((performance.now() - reqStartedMs) * 100) / 100;
      const path = (req.url ?? "/").split("?")[0]!;
      metrics.record((req.method ?? "GET").toUpperCase(), path, res.statusCode, durationMs);
      // D-008: structured access log for every request (success included).
      deps.logger.info("http_access", {
        requestId,
        traceId: trace.traceId,
        spanId: trace.spanId,
        method: req.method,
        path,
        statusCode: res.statusCode,
        durationMs,
      });
      // Alert hook, throttled to once per minute, fail-soft.
      const nowMs = Date.now();
      if (res.statusCode >= 500 && nowMs - lastAlertDispatchMs > 60_000) {
        lastAlertDispatchMs = nowMs;
        const alerts = evaluateAlerts({
          snapshot: metrics.snapshot(),
          p95Ms: metrics.p95Ms(),
          readinessUp: true,
        });
        if (alerts.length > 0) {
          void dispatchAlertHook(alerts, alertWebhookUrl).then((status) =>
            deps.logger.warn("alert_hook", { status, alerts: alerts.map((a) => a.name) }),
          );
        }
      }
    });
    const originHeader = req.headers.origin;
    setSecurityHeaders(
      res,
      requestId,
      typeof originHeader === "string" ? originHeader : undefined,
      allowedOrigins,
    );

    const origEnd = res.end.bind(res);
    res.end = ((...args: Parameters<ServerResponse["end"]>) => {
      if (!res.headersSent) {
        const elapsedMs = Math.round((performance.now() - reqStartedMs) * 100) / 100;
        res.setHeader("X-Response-Time-Ms", String(elapsedMs));
      }
      return origEnd(...args);
    }) as ServerResponse["end"];

    const handle = async (): Promise<void> => {
      const method = (req.method ?? "GET").toUpperCase();
      const host = req.headers.host ?? `${deps.config.HOST}:${deps.config.PORT}`;
      const url = new URL(req.url ?? "/", `http://${host}`);
      const path = url.pathname;

      if (path !== "/health/live") {
        // C-023/A-019: separate buckets so one client, preflights, or UI
        // traffic cannot starve signed webhooks (and vice versa).
        const bucket = method === "OPTIONS" ? "preflight"
          : path.includes("/webhooks/") ? "webhook"
          : path === "/v1/auth/login" ? "auth" : "api";
        const limit = bucket === "webhook" ? rateLimitMax * 5
          : bucket === "auth" ? Math.min(rateLimitMax, 20)
          : rateLimitMax;
        const key = `${bucket}:${rateLimitClientKey(req, trustProxyHops)}`;
        let decision;
        try {
          decision = await rateLimitStore.hit(key, limit, rateLimitWindowMs);
        } catch {
          // Shared-store failure fails closed, never silently unlimited.
          sendJson(res, 503, { error: { code: "RATE_LIMIT_STORE_UNAVAILABLE",
            message: "Rate-limit store unavailable; request blocked (fail-closed).",
            requestId, retryable: true } });
          return;
        }
        res.setHeader("X-RateLimit-Limit", String(decision.limit));
        res.setHeader("X-RateLimit-Remaining", String(Math.max(0, decision.limit - decision.count)));
        res.setHeader("X-RateLimit-Scope", rateLimitStore.scope);
        if (!decision.allowed) {
          res.setHeader("Retry-After", String(decision.retryAfterSeconds));
          sendJson(res, 429, {
            error: {
              code: "RATE_LIMITED",
              message: "Too many requests; retry after the indicated window.",
              requestId,
              retryable: true,
            },
          });
          return;
        }
      }
      if (method === "OPTIONS") {
        res.statusCode = 204;
        res.end();
        return;
      }

      if (method === "GET" && path === "/health/live") {
        const payload: HealthLiveResponse = {
          status: "ok",
          service: "triapp-api",
          version: deps.config.APP_VERSION,
          uptimeSeconds: Math.round(((Date.now() - startedAtMs) / 1000) * 100) / 100,
          timestamp: new Date().toISOString(),
        };
        sendJson(res, 200, payload);
        return;
      }

      if (method === "GET" && path === "/health/ready") {
        const dbHealth = await deps.db.healthCheck(deps.config.DATABASE_HEALTH_TIMEOUT_MS);
        const isReady = dbHealth.status === "up";
        const payload: HealthReadyResponse = {
          status: isReady ? "ready" : "degraded",
          service: "triapp-api",
          version: deps.config.APP_VERSION,
          timestamp: new Date().toISOString(),
          checks: {
            database: dbHealth,
          },
        };
        sendJson(res, isReady ? 200 : 503, payload);
        return;
      }

      if (method === "GET" && path === "/metrics") {
        // D-008: fail-closed — no token configured, no metrics exposed.
        if (!metricsToken) {
          sendJson(res, 503, {
            error: { code: "METRICS_NOT_CONFIGURED", message: "Metrics token not configured", requestId, retryable: false },
          });
          return;
        }
        const auth = req.headers.authorization ?? "";
        const presented =
          auth.startsWith("Bearer ") ? auth.slice(7) : (req.headers["x-internal-worker-secret"] as string | undefined);
        if (presented !== metricsToken) {
          sendJson(res, 401, {
            error: { code: "UNAUTHORIZED", message: "Metrics require the internal worker secret", requestId, retryable: false },
          });
          return;
        }
        if ((req.headers.accept ?? "").includes("application/json")) {
          const snapshot = metrics.snapshot();
          sendJson(res, 200, {
            ...snapshot,
            p95Ms: metrics.p95Ms(),
            alerts: evaluateAlerts({ snapshot, p95Ms: metrics.p95Ms(), readinessUp: true }),
          });
          return;
        }
        const body = metrics.toPrometheus();
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
        res.setHeader("Content-Length", Buffer.byteLength(body));
        res.end(body);
        return;
      }

      const matched = extraRoutes.find((r) => r.method === method && r.path === path);
      if (matched) {
        await matched.handler({ requestId, traceId: trace.traceId, method, path, url, req, res });
        return;
      }

      throw new NotFoundError(`Route not found: ${method} ${path}`);
    };

    void handle().catch((error: unknown) => {
      const appError = normalizeUnknownError(error);
      deps.logger.error("HTTP request failed", {
        requestId,
        method: req.method,
        url: req.url,
        statusCode: appError.statusCode,
        code: appError.code,
        error: appError.cause ?? appError,
      });
      if (!res.headersSent) {
        sendJson(res, appError.statusCode, appError.toPublicEnvelope(requestId));
      } else {
        res.end();
      }
    });
  });
  // D-018: explicit timeouts so slow clients cannot hold sockets forever.
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  server.timeout = 35_000;
  return server;
}
