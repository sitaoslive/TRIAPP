import { randomBytes } from "node:crypto";

/**
 * D-008 observability: in-process RED metrics (Rate/Errors/Duration),
 * W3C traceparent correlation, and pure alert evaluation with an optional
 * webhook hook. No external vendor dependency; `/metrics` exposes both
 * Prometheus text and JSON so any scraper/alertmanager can consume it.
 * Alert *delivery* in production still requires the owner to configure
 * ALERT_WEBHOOK_URL (or an external uptime monitor) — see
 * docs/operations/OBSERVABILITY_AND_ALERTS.md.
 */

export const DURATION_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000] as const;

export interface RouteMetrics {
  method: string;
  route: string;
  requests: number;
  errors: number;
  durationMsTotal: number;
  buckets: number[]; // cumulative counts per DURATION_BUCKETS_MS + overflow
}

export interface MetricsSnapshot {
  startedAt: string;
  uptimeSeconds: number;
  totalRequests: number;
  totalErrors: number;
  errorRate: number;
  routes: RouteMetrics[];
}

/** Collapse ids/uuids/numbers in a path so metric cardinality stays bounded. */
export function normalizeRoutePath(path: string): string {
  return path
    .split("/")
    .map((seg) => {
      if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(seg)) return ":id";
      if (/^\d+$/.test(seg)) return ":id";
      if (seg.length >= 24 && /^[A-Za-z0-9_-]+$/.test(seg)) return ":id";
      return seg;
    })
    .join("/");
}

const MAX_ROUTE_SERIES = 500;

export class MetricsRegistry {
  private readonly startedAtMs = Date.now();
  private readonly series = new Map<string, RouteMetrics>();

  record(method: string, path: string, statusCode: number, durationMs: number): void {
    const route = normalizeRoutePath(path);
    const key = `${method} ${route}`;
    let entry = this.series.get(key);
    if (!entry) {
      if (this.series.size >= MAX_ROUTE_SERIES) return; // bounded cardinality
      entry = {
        method,
        route,
        requests: 0,
        errors: 0,
        durationMsTotal: 0,
        buckets: new Array(DURATION_BUCKETS_MS.length + 1).fill(0) as number[],
      };
      this.series.set(key, entry);
    }
    entry.requests += 1;
    if (statusCode >= 500) entry.errors += 1;
    entry.durationMsTotal += durationMs;
    const idx = DURATION_BUCKETS_MS.findIndex((b) => durationMs <= b);
    entry.buckets[idx === -1 ? DURATION_BUCKETS_MS.length : idx]! += 1;
  }

  snapshot(nowMs = Date.now()): MetricsSnapshot {
    const routes = [...this.series.values()].sort((a, b) =>
      `${a.method} ${a.route}`.localeCompare(`${b.method} ${b.route}`),
    );
    const totalRequests = routes.reduce((s, r) => s + r.requests, 0);
    const totalErrors = routes.reduce((s, r) => s + r.errors, 0);
    return {
      startedAt: new Date(this.startedAtMs).toISOString(),
      uptimeSeconds: Math.round((nowMs - this.startedAtMs) / 100) / 10,
      totalRequests,
      totalErrors,
      errorRate: totalRequests === 0 ? 0 : totalErrors / totalRequests,
      routes,
    };
  }

  /** Approximate p95 from histogram buckets (upper bound of the p95 bucket). */
  p95Ms(): number | null {
    const snap = this.snapshot();
    if (snap.totalRequests === 0) return null;
    const target = snap.totalRequests * 0.95;
    let cumulative = 0;
    for (let i = 0; i <= DURATION_BUCKETS_MS.length; i += 1) {
      cumulative += snap.routes.reduce((s, r) => s + (r.buckets[i] ?? 0), 0);
      if (cumulative >= target) {
        return i < DURATION_BUCKETS_MS.length ? DURATION_BUCKETS_MS[i]! : Number.POSITIVE_INFINITY;
      }
    }
    return null;
  }

  toPrometheus(): string {
    const snap = this.snapshot();
    const lines: string[] = [
      "# HELP triapp_http_requests_total HTTP requests by method/route",
      "# TYPE triapp_http_requests_total counter",
    ];
    for (const r of snap.routes) {
      const labels = `method="${r.method}",route="${r.route}"`;
      lines.push(`triapp_http_requests_total{${labels}} ${r.requests}`);
      lines.push(`triapp_http_errors_total{${labels}} ${r.errors}`);
      lines.push(
        `triapp_http_request_duration_ms_sum{${labels}} ${Math.round(r.durationMsTotal * 100) / 100}`,
      );
      let cumulative = 0;
      DURATION_BUCKETS_MS.forEach((bound, i) => {
        cumulative += r.buckets[i] ?? 0;
        lines.push(
          `triapp_http_request_duration_ms_bucket{${labels},le="${bound}"} ${cumulative}`,
        );
      });
      cumulative += r.buckets[DURATION_BUCKETS_MS.length] ?? 0;
      lines.push(`triapp_http_request_duration_ms_bucket{${labels},le="+Inf"} ${cumulative}`);
    }
    lines.push("# HELP triapp_uptime_seconds Process uptime");
    lines.push("# TYPE triapp_uptime_seconds gauge");
    lines.push(`triapp_uptime_seconds ${snap.uptimeSeconds}`);
    return `${lines.join("\n")}\n`;
  }
}

/* ---------------- W3C trace context ---------------- */

export interface TraceContext {
  traceId: string;
  spanId: string;
  sampled: boolean;
}

const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;

export function parseTraceparent(header: string | undefined): TraceContext | null {
  if (!header) return null;
  const m = TRACEPARENT_RE.exec(header.trim());
  if (!m || /^0+$/.test(m[1]!) || /^0+$/.test(m[2]!)) return null;
  return {
    traceId: m[1]!.toLowerCase(),
    spanId: randomBytes(8).toString("hex"), // new child span
    sampled: (parseInt(m[3]!, 16) & 1) === 1,
  };
}

export function newTraceContext(): TraceContext {
  return {
    traceId: randomBytes(16).toString("hex"),
    spanId: randomBytes(8).toString("hex"),
    sampled: true,
  };
}

export function formatTraceparent(ctx: TraceContext): string {
  return `00-${ctx.traceId}-${ctx.spanId}-${ctx.sampled ? "01" : "00"}`;
}

/* ---------------- Alert evaluation + hook ---------------- */

export interface AlertThresholds {
  /** Fire when 5xx rate exceeds this fraction (needs minRequests samples). */
  maxErrorRate: number;
  minRequests: number;
  /** Fire when approximate p95 exceeds this many ms. */
  maxP95Ms: number;
}

export const DEFAULT_ALERT_THRESHOLDS: AlertThresholds = {
  maxErrorRate: 0.05,
  minRequests: 20,
  maxP95Ms: 2000,
};

export interface Alert {
  name: "high_error_rate" | "high_p95_latency" | "readiness_down" | "dead_letter_growth";
  severity: "warning" | "critical";
  detail: string;
  value: number;
  threshold: number;
}

export function evaluateAlerts(input: {
  snapshot: MetricsSnapshot;
  p95Ms: number | null;
  readinessUp: boolean;
  deadLettered?: number;
  thresholds?: AlertThresholds;
}): Alert[] {
  const t = input.thresholds ?? DEFAULT_ALERT_THRESHOLDS;
  const alerts: Alert[] = [];
  if (!input.readinessUp) {
    alerts.push({
      name: "readiness_down",
      severity: "critical",
      detail: "Database readiness check is failing (/health/ready degraded)",
      value: 0,
      threshold: 1,
    });
  }
  if (input.snapshot.totalRequests >= t.minRequests && input.snapshot.errorRate > t.maxErrorRate) {
    alerts.push({
      name: "high_error_rate",
      severity: "critical",
      detail: `5xx error rate ${(input.snapshot.errorRate * 100).toFixed(1)}% over ${input.snapshot.totalRequests} requests`,
      value: input.snapshot.errorRate,
      threshold: t.maxErrorRate,
    });
  }
  if (input.p95Ms !== null && input.p95Ms > t.maxP95Ms) {
    alerts.push({
      name: "high_p95_latency",
      severity: "warning",
      detail: `Approximate p95 latency ${input.p95Ms}ms exceeds ${t.maxP95Ms}ms`,
      value: input.p95Ms,
      threshold: t.maxP95Ms,
    });
  }
  if ((input.deadLettered ?? 0) > 0) {
    alerts.push({
      name: "dead_letter_growth",
      severity: "warning",
      detail: `${input.deadLettered} outbox event(s) dead-lettered in the last drain`,
      value: input.deadLettered!,
      threshold: 0,
    });
  }
  return alerts;
}

/**
 * POST alerts to the owner-configured webhook. Fail-soft by design: alerting
 * must never break request handling. Returns delivery status for logging.
 * No webhook configured => "not_configured" (never a fake success).
 */
export async function dispatchAlertHook(
  alerts: readonly Alert[],
  webhookUrl: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<"delivered" | "not_configured" | "failed" | "no_alerts"> {
  if (alerts.length === 0) return "no_alerts";
  if (!webhookUrl?.trim()) return "not_configured";
  try {
    const res = await fetchImpl(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "triapp-api", alerts, firedAt: new Date().toISOString() }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok ? "delivered" : "failed";
  } catch {
    return "failed";
  }
}
