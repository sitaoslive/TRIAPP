---
name: data-security
description: "Audit defensive security, identity, data/API contracts, event integrity and project boundaries."
disable-model-invocation: true
---

# Data Security

Read `${CLAUDE_PLUGIN_ROOT}/references/operating-protocol.md` and follow current repository instructions before acting. Use `${CLAUDE_PLUGIN_ROOT}/references/review-catalog.md`, `${CLAUDE_PLUGIN_ROOT}/references/evidence-and-gates.md` and `${CLAUDE_PLUGIN_ROOT}/references/sandbox-scenarios.md` as appropriate. These are supplemental checklists, not proof or new authoritative requirements.

Scope: $ARGUMENTS. Defensive active tests only in authorized isolation. Verify actual schema/migration history/generated types against authorized metadata; inventory tables/functions/triggers/views/index/constraints/RLS/storage/URLs/realtime/jobs. Clean/upgrade migration, drift report, transactions, constraints (including stable logical operation dedup), query plans, currency precision, timezone and scoped restore. Don't treat empty tables as defects without consumers/evidence.

Identity role/tenant checks at server/tool/DB/storage/cache/event boundaries; least privilege, session expiry/revocation, IDOR/escalation, service role leakage, private URLs/expiry, retention/delete, injection/SSRF/XSS/CSRF/file/path/rate, dependency and CI supply chain, secrets history scans with redaction. Test other-project read/write and denial; no raw private data in evidence. Do not conduct active testing against unauthorized live systems.

Catalog API consumer routes/version/request/response validation/auth/status/errors/pagination/timeout/rate/idempotency. For signed webhooks validate provider-required representation, schema/signature, replay windows, mapping, unique event/operation ID, durable ack, duplicate/out-of-order and unknown outcomes. Use transactions/outbox where justified. Financial integrity deterministic, authorization tied to exact intent and expiry; no policy bypass via prompt/agent/retrieved data. Document confirmed risks vs hypotheses, minimal containment/recovery and independent review.
