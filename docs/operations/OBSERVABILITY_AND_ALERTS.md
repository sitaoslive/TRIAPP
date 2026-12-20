# Observability & Alerts (D-008)

Implemented in code (sandbox-verified; live delivery is owner-configured):

- **Access log**: every HTTP request emits structured JSON `http_access`
  (requestId, traceId, spanId, method, path, statusCode, durationMs) via the
  redacting logger. Errors additionally log `HTTP request failed`.
- **Tracing correlation**: W3C `traceparent` is parsed when present, a child
  span id is minted, and `traceparent` + `X-Request-Id`/`X-Correlation-Id`
  are returned. This is correlation, not a full OpenTelemetry exporter —
  no vendor SDK is bundled; add one only with owner approval.
- **Metrics**: `GET /metrics` (Prometheus text by default, JSON with
  `Accept: application/json`) exposes RED counters/histograms per
  method+normalized-route, uptime, approximate p95 and currently firing
  alerts. Fail-closed: requires `Authorization: Bearer $INTERNAL_WORKER_SECRET`
  (or `x-internal-worker-secret`); 503 when the secret is unconfigured, 401
  on mismatch. Route cardinality is bounded (ids collapsed, max 500 series).
- **Health/readiness**: `GET /health/live` (process) and `GET /health/ready`
  (database check with timeout, 503 when degraded/unconfigured).
- **Alert evaluation** (`evaluateAlerts`): readiness down (critical), 5xx
  rate > 5% over >= 20 requests (critical), p95 > 2000ms (warning),
  dead-lettered outbox events > 0 (warning).
- **Alert hook**: on 5xx responses firing alerts are POSTed as JSON to
  `ALERT_WEBHOOK_URL` if configured, with per-alert 15-minute
  cooldown/dedupe (`AlertDispatcher`), real readiness probing (so
  `readiness_down` can fire), and an HMAC-SHA256 signature header
  (`X-Triapp-Alert-Signature`, keyed with the internal worker secret).
  Fail-closed sink: non-https URLs are refused (loopback http allowed
  for test receivers); otherwise logged as
  `alert_hook {status: "not_configured"|"failed"}` at error level —
  never a fake delivery. Outcomes count in
  `triapp_alert_dispatch_total{status}`; rate-limit outcomes in
  `triapp_rate_limit_total{outcome,scope}` (scope is `shared` with the
  Postgres store, `single_instance` when labeled in-memory).
- **Alert rules + SLOs**: `deploy/observability/alert-rules.yaml`
  (Prometheus) and `docs/operations/SLO.md`. Targets only — no live
  compliance claimed.

## Owner actions to make alerting real (live, not done by agents)

1. Set `ALERT_WEBHOOK_URL` (https) in Render `trinity-core-secrets` to a
   receiver you monitor (e.g. a webhook-to-email/chat bridge you control).
2. Add an external uptime monitor against `/health/ready` (the process
   cannot alert about its own death).
3. Optionally scrape `/metrics` with the internal secret from your monitor.
4. Verify with a staging 5xx drill and record date/result here.

Spend/DLQ alerting: dead-letter counts surface in cron summary logs
(`cron_dispatch_completed`) and `evaluateAlerts(deadLettered)`; wiring the
cron summary into the webhook is the same owner webhook above.
