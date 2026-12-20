---
name: integration-wiring
description: "Verify actual feature execution edges, provider contracts, configuration and integration status end to end."
disable-model-invocation: true
---

# Integration Wiring

Read `${CLAUDE_PLUGIN_ROOT}/references/operating-protocol.md` and follow current repository instructions before acting. Use `${CLAUDE_PLUGIN_ROOT}/references/review-catalog.md`, `${CLAUDE_PLUGIN_ROOT}/references/evidence-and-gates.md` and `${CLAUDE_PLUGIN_ROOT}/references/sandbox-scenarios.md` as appropriate. These are supplemental checklists, not proof or new authoritative requirements.

Scope: $ARGUMENTS. Start from real interface actions or triggers; do not assume existence from documentation.

For each critical journey trace caller→callee path and registration, request/response schema/version, actor/project propagation, authorization, route/tool/event/worker, provider result, persistence/transaction, downstream state and evidence/notifications. Record exact symbols and tests. Search for buttons without handlers, APIs without consumers, tools without implementations, triggers without consumers, queues without workers, orphaned subscribers, schema drift, unused env names, credentials without consumers, workflows with no triggers and duplicate schedulers. Confirm dynamic/external consumers before deprecation.

For every external integration: inspect actual current docs and supported API/auth/scopes/rate/quota; safe reachability and authorized read; isolated sandbox write if authorized; read-back, signature-validated event, business state and evidence. Test invalid scope/schema, expiration, rate limiting, timeout, duplicate/out-of-order event and partial success. Unknown effect must be reconciled before retry. No invented API or unsupported automation. Record configured/reachable/authenticated/read/write/E2E/staging/live separately; exact manual or unsupported limitation. Repair existing adapters and state mapping; avoid shadow providers or CRM. Update canonical integration and wiring evidence.
