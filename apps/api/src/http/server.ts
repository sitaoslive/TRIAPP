import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { HealthLiveResponse, HealthReadyResponse } from "@triapp/contracts";
import { resolveBuildCommitSha, type AppConfig } from "../config/env.js";
import type { DatabaseClient } from "../db/types.js";
import {
  NotFoundError,
  ValidationError,
  normalizeUnknownError,
} from "../errors/app-error.js";
import type { Logger } from "../logging/logger.js";
import { OWNER_HASH_SETUP_HTML } from "./owner-hash-setup.js";
import {
  JARVIS_CSP,
  JARVIS_ICON_SVG,
  JARVIS_MANIFEST,
  JARVIS_PWA_HTML,
  JARVIS_SERVICE_WORKER,
  jarvisIconPng,
} from "./jarvis-pwa.js";
import {
  InMemoryRateLimitStore,
  rateLimitStoreForEngine,
  type RateLimitStore,
} from "../modules/security/rate-limit-store.js";
import {
  AlertDispatcher,
  MetricsRegistry,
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
  /** A-019: inject a store to override; default is the shared Postgres
   *  store when db.engine is postgres, else in-memory labeled
   *  single_instance (never claimed consistent across instances). */
  rateLimitStore?: RateLimitStore;
  /** C-023: trusted proxy hops for X-Forwarded-For (0 = ignore header). */
  trustProxyHops?: number;
  /** D-008: injectable for tests; defaults to a fresh registry. */
  metrics?: MetricsRegistry;
  /** D-008: bearer token for /metrics; defaults to INTERNAL_WORKER_SECRET. */
  metricsToken?: string;
  /** D-008: owner alert webhook; defaults to ALERT_WEBHOOK_URL. */
  alertWebhookUrl?: string;
  buildCommitSha?: string;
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
    return new Set([
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      // Expo web preview (apps/mobile-expo) dev origins; staging/production
      // still require exact TRINITY_CORS_ALLOWED_ORIGINS (fail-closed above).
      "http://localhost:8081",
      "http://127.0.0.1:8081",
    ]);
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
    // C-021: allow the HttpOnly session cookie on exact allowlisted origins.
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Request-Id, Idempotency-Key");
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

export async function readRawBody(
  req: IncomingMessage, maxBytes: number = MAX_JSON_BODY_BYTES,
): Promise<string> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      throw new ValidationError("Request payload exceeds maximum allowed size");
    }
    chunks.push(buf);
  }

  return totalBytes === 0 ? "" : Buffer.concat(chunks).toString("utf8");
}

export async function readJsonBody(
  req: IncomingMessage, maxBytes: number = MAX_JSON_BODY_BYTES,
): Promise<unknown> {
  const raw = await readRawBody(req, maxBytes);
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
  const commitSha = deps.buildCommitSha && /^[0-9a-f]{7,40}$/.test(deps.buildCommitSha.trim().toLowerCase())
    ? deps.buildCommitSha.trim().toLowerCase() : resolveBuildCommitSha();
  const extraRoutes = deps.routes ?? [];
  const rateLimitMax = deps.rateLimitMaxRequests ?? 120;
  const rateLimitWindowMs = deps.rateLimitWindowMs ?? 60_000;
  const rateLimitStore: RateLimitStore = deps.rateLimitStore ?? rateLimitStoreForEngine(deps.db.engine, deps.db);
  // Auth-bucket-only fallback: owner provisioning/login must not deadlock
  // on the shared store/DB outage they exist to bootstrap/recover from.
  // Single-instance, 20/min/IP, brute-force still capped; every non-auth
  // route stays fail-closed when the shared store is down.
  const authFallbackStore = new InMemoryRateLimitStore();
  // Readiness must report the truth during the outage it diagnoses:
  // /health/ready gets its own in-memory fallback instead of dying at
  // the shared rate-limit store with a misleading 503 (observed live
  // on staging 2026-12-23). Still capped, never unlimited.
  const healthFallbackStore = new InMemoryRateLimitStore();
  // Jarvis PWA shell: static, public, no data — capped in-memory so a
  // shared-store outage never blocks installing/opening the front app.
  const jarvisStaticStore = new InMemoryRateLimitStore();
  // Jarvis + enterprise owner reads/advisory: bounded fallback so a
  // shared-store outage does not 503 the whole front app (observed on
  // Dani's Samsung 2026-12-24). Mutations/webhooks stay fail-closed.
  const jarvisReadFallbackStore = new InMemoryRateLimitStore();
  // Enterprise reads: same bounded fallback so a shared-store outage
  // cannot 503 enterprise GET routes before authentication runs (an
  // unauthenticated caller must see 401, an authenticated reader must
  // reach the handler). Enterprise POST dispatch/missions are
  // mutations and stay fail-closed like every other mutation.
  const enterpriseReadFallbackStore = new InMemoryRateLimitStore();
  // Public reads outside /v1/ (root, bogus paths, HEAD probes): no data,
  // no auth surface — bounded fallback so a shared-store outage cannot
  // 503 `/` and make uptime checkers report a false down (observed live
  // on staging 2026-12-25). Mutations, /v1/*, webhooks, /metrics and
  // /setup/* stay fail-closed.
  const publicReadFallbackStore = new InMemoryRateLimitStore();
  const trustProxyHops = deps.trustProxyHops ??
    (deps.config as unknown as Record<string, unknown>).TRINITY_TRUST_PROXY_HOPS as number ?? 0;
  const allowedOrigins = corsAllowedOrigins(
    deps.corsAllowedOrigins ?? deps.config.TRINITY_CORS_ALLOWED_ORIGINS,
  );
  const metrics = deps.metrics ?? new MetricsRegistry();
  const metricsToken = deps.metricsToken ?? deps.config.INTERNAL_WORKER_SECRET;
  const alertWebhookUrl = deps.alertWebhookUrl ?? deps.config.ALERT_WEBHOOK_URL;
  const alertDispatcher = new AlertDispatcher(alertWebhookUrl, 15 * 60_000, fetch, metricsToken);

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
      // Alert hook with per-alert cooldown/dedupe (D-008). Readiness is
      // probed for real so readiness_down can actually fire.
      if (res.statusCode >= 500) {
        void (async () => {
          const dbHealth = await deps.db.healthCheck(deps.config.DATABASE_HEALTH_TIMEOUT_MS)
            .catch(() => ({ status: "down" as const }));
          const alerts = evaluateAlerts({
            snapshot: metrics.snapshot(),
            p95Ms: metrics.p95Ms(),
            readinessUp: dbHealth.status === "up",
          });
          if (alerts.length === 0) return;
          const status = await alertDispatcher.dispatch(alerts);
          metrics.recordCounter("triapp_alert_dispatch_total", { status });
          const log = status === "delivered" || status === "suppressed"
            ? deps.logger.warn : deps.logger.error;
          log("alert_hook", { status, alerts: alerts.map((a) => a.name) });
        })();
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
      // HEAD responses carry headers only (uptime probes); Node does not
      // strip the body for us, and a body on HEAD corrupts keep-alive.
      if ((req.method ?? "GET").toUpperCase() === "HEAD") {
        args = [] as unknown as Parameters<ServerResponse["end"]>;
      }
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

      let rateLimitScope: string = rateLimitStore.scope;
      const jarvisStatic = (method === "GET" || method === "HEAD") &&
        (path === "/jarvis" || path.startsWith("/jarvis/"));
      if (path !== "/health" && path !== "/health/live" && path !== "/healthz" && !jarvisStatic) {
        // C-023/A-019: separate buckets so one client, preflights, or UI
        // traffic cannot starve signed webhooks (and vice versa).
        // GET /v1/workspaces is session bootstrap: the app fetches it
        // immediately after login and discards the session if it fails,
        // so it shares the auth bucket's in-memory fallback (20/min)
        // instead of deadlocking on the shared store/DB outage.
        // POST /v1/workspaces and every other api route stay fail-closed.
        const sessionBootstrap = method === "GET" && path === "/v1/workspaces";
        const jarvisOwnerLane =
          (method === "GET" && (path.startsWith("/v1/jarvis/") ||
            path.startsWith("/v1/enterprise/") ||
            path === "/v1/commerce/pnl" || path === "/v1/approvals")) ||
          (method === "POST" && (path === "/v1/jarvis/advisory" ||
            path === "/v1/jarvis/command"));
        const enterpriseReadLane =
          method === "GET" && path.startsWith("/v1/enterprise/");
        const publicReadLane =
          (method === "GET" || method === "HEAD") &&
          !path.startsWith("/v1/") && !path.includes("/webhooks/") &&
          path !== "/metrics" && !path.startsWith("/setup/");
        const healthProbe = method === "GET" && path === "/health/ready";
        const bucket = method === "OPTIONS" ? "preflight"
          : path.includes("/webhooks/") ? "webhook"
          : healthProbe ? "health"
          : path.startsWith("/v1/auth/") || path.startsWith("/setup/") || sessionBootstrap ? "auth" : "api";
        const limit = bucket === "webhook" ? rateLimitMax * 5
          : bucket === "auth" ? Math.min(rateLimitMax, 20)
          : rateLimitMax;
        const key = `${bucket}:${rateLimitClientKey(req, trustProxyHops)}`;
        let decision;
        let scope: string = rateLimitStore.scope;
        try {
          decision = await rateLimitStore.hit(key, limit, rateLimitWindowMs);
        } catch {
          if (bucket === "auth") {
            decision = await authFallbackStore.hit(key, 20, 60_000);
            scope = authFallbackStore.scope;
          } else if (bucket === "health") {
            decision = await healthFallbackStore.hit(key, rateLimitMax, rateLimitWindowMs);
            scope = healthFallbackStore.scope;
          } else if (jarvisOwnerLane) {
            decision = await jarvisReadFallbackStore.hit(key, 60, 60_000);
            scope = jarvisReadFallbackStore.scope;
            metrics.recordCounter("triapp_rate_limit_total", { outcome: "fallback_jarvis_read", scope });
          } else if (enterpriseReadLane) {
            decision = await enterpriseReadFallbackStore.hit(key, 60, 60_000);
            scope = enterpriseReadFallbackStore.scope;
            metrics.recordCounter("triapp_rate_limit_total", { outcome: "fallback_enterprise_read", scope });
          } else if (publicReadLane) {
            decision = await publicReadFallbackStore.hit(key, 120, 60_000);
            scope = publicReadFallbackStore.scope;
            metrics.recordCounter("triapp_rate_limit_total", { outcome: "fallback_public_read", scope });
          } else {
            metrics.recordCounter("triapp_rate_limit_total", { outcome: "store_unavailable", scope: rateLimitStore.scope });
            // Shared-store failure fails closed, never silently unlimited.
            sendJson(res, 503, { error: { code: "RATE_LIMIT_STORE_UNAVAILABLE",
              message: "Rate-limit store unavailable; request blocked (fail-closed).",
              requestId, retryable: true } });
            return;
          }
        }
        rateLimitScope = scope;
        res.setHeader("X-RateLimit-Limit", String(decision.limit));
        res.setHeader("X-RateLimit-Remaining", String(Math.max(0, decision.limit - decision.count)));
        res.setHeader("X-RateLimit-Scope", scope);
        metrics.recordCounter("triapp_rate_limit_total", {
          outcome: decision.allowed ? "allowed" : "denied", scope,
        });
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

      if ((method === "GET" || method === "HEAD") && path === "/") {
        // Explicit root: service identity + pointers only, no data.
        // Previously `/` fell into the generic api rate-limit bucket and
        // 503'd during shared-store outages (false-down for probes).
        sendJson(res, 200, {
          status: "ok",
          service: "triapp-api",
          version: deps.config.APP_VERSION,
          jarvis: "/jarvis/",
          health: "/health/ready",
        });
        return;
      }

      if (method === "GET" && path === "/health/live") {
        const payload: HealthLiveResponse = {
          status: "ok",
          service: "triapp-api",
          version: deps.config.APP_VERSION,
          uptimeSeconds: Math.round(((Date.now() - startedAtMs) / 1000) * 100) / 100,
          timestamp: new Date().toISOString(),
          commitSha,
        };
        sendJson(res, 200, payload);
        return;
      }

      if (method === "GET" && (path === "/healthz" || path === "/health")) {
        // Alias of /health/live for platform probes; bypasses the shared
        // rate-limit store so a store outage cannot mask liveness.
        sendJson(res, 200, {
          status: "ok", service: "triapp-api", version: deps.config.APP_VERSION,
          uptimeSeconds: Math.round(((Date.now() - startedAtMs) / 1000) * 100) / 100,
          timestamp: new Date().toISOString(), commitSha,
        });
        return;
      }

      if (jarvisStatic) {
        const decision = await jarvisStaticStore.hit(
          `jarvis:${rateLimitClientKey(req, trustProxyHops)}`, 240, 60_000);
        if (!decision.allowed) {
          res.setHeader("Retry-After", String(decision.retryAfterSeconds));
          sendJson(res, 429, { error: { code: "RATE_LIMITED",
            message: "Too many requests; retry after the indicated window.",
            requestId, retryable: true } });
          return;
        }
        // Installable Jarvis PWA (front app, not an APK), same-origin so
        // the HttpOnly session cookie works with zero CORS. Shell only;
        // every data call still goes through authenticated /v1 routes.
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        if (path === "/jarvis" || path === "/jarvis/" || path === "/jarvis/index.html") {
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache");
          res.setHeader("Content-Security-Policy", JARVIS_CSP);
          res.end(JARVIS_PWA_HTML);
          return;
        }
        if (path === "/jarvis/manifest.webmanifest") {
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
          res.setHeader("Cache-Control", "public, max-age=3600");
          res.end(JSON.stringify(JARVIS_MANIFEST));
          return;
        }
        if (path === "/jarvis/sw.js") {
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/javascript; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache");
          res.setHeader("Service-Worker-Allowed", "/jarvis/");
          res.end(JARVIS_SERVICE_WORKER);
          return;
        }
        if (path === "/jarvis/icon.svg") {
          res.statusCode = 200;
          res.setHeader("Content-Type", "image/svg+xml");
          res.setHeader("Cache-Control", "public, max-age=86400");
          res.end(JARVIS_ICON_SVG);
          return;
        }
        if (path === "/jarvis/icon-192.png" || path === "/jarvis/icon-512.png") {
          const png = jarvisIconPng(path.includes("192") ? 192 : 512);
          res.statusCode = 200;
          res.setHeader("Content-Type", "image/png");
          res.setHeader("Content-Length", png.length);
          res.setHeader("Cache-Control", "public, max-age=86400");
          res.end(png);
          return;
        }
        sendJson(res, 404, { error: { code: "NOT_FOUND", message: "Not found", requestId, retryable: false } });
        return;
      }

      if (method === "GET" && path === "/setup/owner-password-hash") {
        // Staging provisioning aid only while owner login is unprovisioned;
        // disappears (404) once the hash is set. Password is hashed
        // client-side only and never reaches this server. Rate-limited via
        // the auth bucket above; noindex + strict CSP + no-store.
        if (process.env.TRINITY_OWNER_PASSWORD_HASH?.trim()) {
          sendJson(res, 404, { error: { code: "NOT_FOUND", message: "Not found", requestId, retryable: false } });
          return;
        }
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        res.end(OWNER_HASH_SETUP_HTML);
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
          commitSha,
          checks: {
            database: { ...dbHealth, configured: Boolean(deps.config.DATABASE_URL) },
            owner: {
              provisioned: Boolean(
                process.env.TRINITY_OWNER_EMAIL?.trim() &&
                process.env.TRINITY_OWNER_USER_ID?.trim() &&
                process.env.TRINITY_OWNER_PASSWORD_HASH?.trim(),
              ),
            },
            rateLimit: { scope: rateLimitScope },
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
          const dbHealth = await deps.db.healthCheck(deps.config.DATABASE_HEALTH_TIMEOUT_MS)
            .catch(() => ({ status: "down" as const }));
          sendJson(res, 200, {
            ...snapshot,
            p95Ms: metrics.p95Ms(),
            rateLimitScope: rateLimitStore.scope,
            readinessUp: dbHealth.status === "up",
            alerts: evaluateAlerts({
              snapshot, p95Ms: metrics.p95Ms(), readinessUp: dbHealth.status === "up",
            }),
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

      // C-021 CSRF guard: cookie-authenticated mutations (no Bearer) must
      // come from an allowlisted Origin when one is presented. SameSite=
      // Strict on the cookie is the first line; this is the second.
      const hasBearer = typeof req.headers.authorization === "string" &&
        req.headers.authorization.startsWith("Bearer ");
      const hasSessionCookie = typeof req.headers.cookie === "string" &&
        /(?:^|;\s*)tri_session=/.test(req.headers.cookie);
      if (!hasBearer && hasSessionCookie && method !== "GET" && method !== "OPTIONS") {
        const origin = typeof req.headers.origin === "string" ? req.headers.origin.replace(/\/$/, "") : null;
        if (origin !== null && !allowedOrigins.has(origin)) {
          sendJson(res, 403, { error: { code: "CSRF_ORIGIN_REJECTED",
            message: "Cookie-authenticated request from a non-allowlisted origin",
            requestId, retryable: false } });
          return;
        }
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
