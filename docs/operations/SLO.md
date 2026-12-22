# Service-Level Objectives (D-008)

Status: targets defined in code/docs; **not yet measured live**. No SLO
compliance is claimed until the owner wires external monitoring
(`deploy/observability/alert-rules.yaml`) and a measurement window exists.

| SLI | Source | Target (30d) | Alert |
| --- | --- | --- | --- |
| Availability (non-5xx / total, `/health/live` excluded) | `triapp_http_requests_total`, `triapp_http_errors_total` | >= 99.5% | TriappHighErrorRate, TriappApiDown |
| Latency p95 | `triapp_http_request_duration_ms_bucket` | <= 2000 ms | TriappHighP95Latency |
| Readiness | external probe of `/health/ready` | >= 99.5% probes 200 | TriappApiDown + readiness_down |
| Rate-limit integrity | `triapp_rate_limit_total{outcome="store_unavailable"}` | 0 sustained | TriappRateLimitStoreUnavailable |
| Alert delivery | `triapp_alert_dispatch_total` | delivered or suppressed, never failed/not_configured | TriappAlertDispatchFailing |
| Queue health | outbox dead-letter count in cron summary + `dead_letter_growth` alert | 0 dead-lettered | dead_letter_growth |
| Spend guardrail | FINANCE ledger (prepaid-only, USD 5/day ceiling) | 0 unauthorized spend | owner review; no automated spend |

Error budget: 0.5% of requests per 30 days. Burning >2% of budget in
1 hour pages (critical); >5% in 6 hours warns. Freeze non-essential
deploys when the budget is exhausted until the window recovers.

Correlation: every request carries `X-Request-Id`/`X-Correlation-Id` and
W3C `traceparent` (child span minted when inbound is valid); access logs
join on requestId+traceId. This is correlation, not a full tracing
exporter — adding OpenTelemetry/Sentry needs owner approval (cost/vendor).

Owner live gates: configure `ALERT_WEBHOOK_URL` (https; HMAC-SHA256
signature header `X-Triapp-Alert-Signature` keyed with the internal
worker secret), external uptime probe, Prometheus scrape of `/metrics`
with the internal secret, then a staging 5xx drill recorded in
OBSERVABILITY_AND_ALERTS.md.

Implementation note (2026-12-22, Layer 10): error-budget/burn logic is
now deterministic code — `evaluateSlo` in
`apps/api/src/logging/observability.ts` (99.5% target, >2% of budget in
1h = critical, >5% in 6h = warning, exhausted = freeze non-essential
deploys, insufficient-data guard) with tests in
`apps/api/test/infra-prep-10.test.ts`. Live measurement remains owner
monitoring; no compliance claimed.
