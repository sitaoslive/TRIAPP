import { randomUUID } from "node:crypto";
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

const MAX_JSON_BODY_BYTES = 1024 * 1024; // 1 MiB

export interface RequestContext {
  requestId: string;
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

export function createApiServer(deps: ApiServerDependencies): Server {
  const startedAtMs = Date.now();
  const extraRoutes = deps.routes ?? [];
  const rateLimitMax = deps.rateLimitMaxRequests ?? 120;
  const rateLimitWindowMs = deps.rateLimitWindowMs ?? 60_000;
  const requestWindows = new Map<string, { count: number; resetAtMs: number }>();
  const allowedOrigins = corsAllowedOrigins(
    deps.corsAllowedOrigins ?? deps.config.TRINITY_CORS_ALLOWED_ORIGINS,
  );
  const MAX_RATE_LIMIT_KEYS = 10_000;

  const server = createServer((req, res) => {
    const incomingId = req.headers["x-request-id"];
    const requestId =
      typeof incomingId === "string" && incomingId.trim().length > 0 && incomingId.length <= 128
        ? incomingId.trim()
        : randomUUID();

    const reqStartedMs = performance.now();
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
      if (method === "OPTIONS") {
        res.statusCode = 204;
        res.end();
        return;
      }
      const host = req.headers.host ?? `${deps.config.HOST}:${deps.config.PORT}`;
      const url = new URL(req.url ?? "/", `http://${host}`);
      const path = url.pathname;

      if (path !== "/health/live") {
        const clientKey = req.socket.remoteAddress ?? "unknown";
        const nowMs = Date.now();
        // A-019/D-018: prune expired windows and bound map size (no leak).
        if (requestWindows.size > MAX_RATE_LIMIT_KEYS) {
          for (const [key, win] of requestWindows) {
            if (nowMs >= win.resetAtMs) requestWindows.delete(key);
            if (requestWindows.size <= MAX_RATE_LIMIT_KEYS) break;
          }
          if (requestWindows.size > MAX_RATE_LIMIT_KEYS) {
            // Still full of live windows: evict oldest-inserted entries.
            for (const key of requestWindows.keys()) {
              requestWindows.delete(key);
              if (requestWindows.size <= MAX_RATE_LIMIT_KEYS) break;
            }
          }
        }
        const existing = requestWindows.get(clientKey);
        if (!existing || nowMs >= existing.resetAtMs) {
          requestWindows.set(clientKey, { count: 1, resetAtMs: nowMs + rateLimitWindowMs });
        } else {
          existing.count += 1;
          if (existing.count > rateLimitMax) {
            const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
            res.setHeader("Retry-After", String(retryAfterSeconds));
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

      const matched = extraRoutes.find((r) => r.method === method && r.path === path);
      if (matched) {
        await matched.handler({ requestId, method, path, url, req, res });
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
