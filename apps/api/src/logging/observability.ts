import { createHmac, randomBytes } from "node:crypto";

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
  counters: Record<string, number>;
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
  private readonly counters = new Map<string, number>();

  /** Bounded-cardinality named counter (rate-limit/alert outcomes, D-008). */
  recordCounter(name: string, labels: Record<string, string> = {}, by = 1): void {
    const labelText = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}="${v.replace(/[^A-Za-z0-9_.-]/g, "_")}"`).join(",");
    const key = labelText ? `${name}{${labelText}}` : name;
    if (!this.counters.has(key) && this.counters.size >= 200) return;
    this.counters.set(key, (this.counters.get(key) ?? 0) + by);
  }

  counterValue(name: string, labels: Record<string, string> = {}): number {
    const labelText = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}="${v.replace(/[^A-Za-z0-9_.-]/g, "_")}"`).join(",");
    return this.counters.get(labelText ? `${name}{${labelText}}` : name) ?? 0;
  }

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
      counters: Object.fromEntries([...this.counters.entries()].sort(([a], [b]) => a.localeCompare(b))),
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
    for (const [key, value] of [...this.counters.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(`${key} ${value}`);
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
 * POST alerts to the owner-configured webhook. Fail-closed sink (D-008):
 * only https URLs are accepted (http allowed solely for loopback test
 * receivers), an optional HMAC-SHA256 signature header is sent when a
 * signing secret is configured, and every non-delivery is reported as
 * "not_configured"/"failed" — never a fake success. Alerting must still
 * never break request handling, so transport errors return "failed".
 */
export function isAllowedAlertWebhookUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  } catch {
    return false;
  }
}

export async function dispatchAlertHook(
  alerts: readonly Alert[],
  webhookUrl: string | undefined,
  fetchImpl: typeof fetch = fetch,
  signingSecret?: string,
): Promise<"delivered" | "not_configured" | "failed" | "no_alerts"> {
  if (alerts.length === 0) return "no_alerts";
  if (!webhookUrl?.trim()) return "not_configured";
  if (!isAllowedAlertWebhookUrl(webhookUrl.trim())) return "failed";
  const body = JSON.stringify({ source: "triapp-api", alerts, firedAt: new Date().toISOString() });
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (signingSecret?.trim()) {
    headers["X-Triapp-Alert-Signature"] =
      `sha256=${createHmac("sha256", signingSecret.trim()).update(body).digest("hex")}`;
  }
  try {
    const res = await fetchImpl(webhookUrl, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(5000),
    });
    return res.ok ? "delivered" : "failed";
  } catch {
    return "failed";
  }
}

/**
 * Cooldown/dedupe wrapper: the same alert name is dispatched at most once
 * per cooldown window, so a sustained incident pages once per window
 * instead of once per 5xx. State is intentionally in-process (alerting
 * dedupe, not a correctness boundary) and labeled as such.
 */
export class AlertDispatcher {
  private readonly lastSentMs = new Map<string, number>();
  public constructor(
    private readonly webhookUrl: string | undefined,
    private readonly cooldownMs = 15 * 60_000,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly signingSecret?: string,
  ) {}

  async dispatch(
    alerts: readonly Alert[], nowMs: number = Date.now(),
  ): Promise<"delivered" | "not_configured" | "failed" | "no_alerts" | "suppressed"> {
    const fresh = alerts.filter(
      (a) => nowMs - (this.lastSentMs.get(a.name) ?? -Infinity) >= this.cooldownMs,
    );
    if (fresh.length === 0) return alerts.length === 0 ? "no_alerts" : "suppressed";
    const status = await dispatchAlertHook(fresh, this.webhookUrl, this.fetchImpl, this.signingSecret);
    if (status === "delivered") {
      for (const a of fresh) this.lastSentMs.set(a.name, nowMs);
    }
    return status;
  }
}

/* ---------------- SLO / error-budget evaluation (Layer 10) ----------------
 * Deterministic implementation of docs/operations/SLO.md: availability
 * target 99.5% over 30 days => 0.5% error budget; burning >2% of the
 * 30-day budget in 1 hour pages (critical), >5% in 6 hours warns;
 * exhausted budget freezes non-essential deploys. Pure function over
 * synthetic/measured samples — measuring live traffic remains an owner
 * monitoring task; no SLO compliance is claimed by this code existing. */

export interface SloBurnWindow {
  /** Window length in hours (SLO.md defines 1h page / 6h warn). */
  hours: number;
  /** 5xx errors observed inside the window. */
  errors: number;
}

export interface SloEvaluation {
  status: "ok" | "warning" | "critical" | "exhausted" | "insufficient_data";
  availability: number | null;
  target: number;
  /** Allowed errors over the full window at observed volume. */
  errorBudget: number;
  budgetConsumedFraction: number | null;
  budgetRemainingFraction: number | null;
  burnAlerts: Array<{ hours: number; consumedFraction: number; severity: "warning" | "critical" }>;
  freezeNonEssentialDeploys: boolean;
  detail: string;
}

export const SLO_AVAILABILITY_TARGET = 0.995;
export const SLO_BURN_THRESHOLDS = [
  { hours: 1, maxConsumedFraction: 0.02, severity: "critical" as const },
  { hours: 6, maxConsumedFraction: 0.05, severity: "warning" as const },
];

export function evaluateSlo(input: {
  totalRequests: number;
  totalErrors: number;
  target?: number;
  burnWindows?: readonly SloBurnWindow[];
  minRequests?: number;
}): SloEvaluation {
  const target = input.target ?? SLO_AVAILABILITY_TARGET;
  const minRequests = input.minRequests ?? 20;
  const errorBudget = Math.round(input.totalRequests * (1 - target) * 1e6) / 1e6;
  if (input.totalRequests < minRequests || errorBudget <= 0) {
    return {
      status: "insufficient_data", availability: null, target, errorBudget,
      budgetConsumedFraction: null, budgetRemainingFraction: null,
      burnAlerts: [], freezeNonEssentialDeploys: false,
      detail: `Only ${input.totalRequests} requests (< ${minRequests}); no SLO verdict`,
    };
  }
  const availability = 1 - input.totalErrors / input.totalRequests;
  const consumed = input.totalErrors / errorBudget;
  const burnAlerts: SloEvaluation["burnAlerts"] = [];
  for (const w of input.burnWindows ?? []) {
    const rule = SLO_BURN_THRESHOLDS.find((t) => t.hours === w.hours);
    if (!rule) continue;
    const frac = w.errors / errorBudget;
    if (frac > rule.maxConsumedFraction + 1e-9) {
      burnAlerts.push({ hours: w.hours, consumedFraction: frac, severity: rule.severity });
    }
  }
  const exhausted = consumed >= 1 - 1e-9;
  const status = exhausted ? "exhausted"
    : burnAlerts.some((a) => a.severity === "critical") ? "critical"
    : burnAlerts.length > 0 ? "warning" : "ok";
  return {
    status, availability, target, errorBudget,
    budgetConsumedFraction: consumed,
    budgetRemainingFraction: Math.max(0, 1 - consumed),
    burnAlerts,
    freezeNonEssentialDeploys: exhausted,
    detail: exhausted
      ? "Error budget exhausted; freeze non-essential deploys until window recovers"
      : `Availability ${(availability * 100).toFixed(3)}% vs ${(target * 100).toFixed(1)}% target; ` +
        `${(consumed * 100).toFixed(1)}% of error budget consumed`,
  };
}
