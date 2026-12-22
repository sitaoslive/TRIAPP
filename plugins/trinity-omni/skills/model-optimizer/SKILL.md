---
name: model-optimizer
description: "Optimize model routing, cache, context, budgets, provider failover and measured cost-per-success."
disable-model-invocation: true
---

# Model Optimizer

Read `${CLAUDE_PLUGIN_ROOT}/references/operating-protocol.md` and follow current repository instructions before acting. Use `${CLAUDE_PLUGIN_ROOT}/references/review-catalog.md`, `${CLAUDE_PLUGIN_ROOT}/references/evidence-and-gates.md` and `${CLAUDE_PLUGIN_ROOT}/references/sandbox-scenarios.md` as appropriate. These are supplemental checklists, not proof or new authoritative requirements.

Scope: $ARGUMENTS. Inspect the current exclusive routing authority and verified provider policies; do not introduce competing gateways or provider assumptions.

Decide if deterministic code or scoped fresh retrieval/cache solves task. Otherwise validate modality/context/output schema, privacy, deadline, quality evaluation, supported model/account and approved budget. Prefer eligible free/efficient models when sufficient; escalate strategically only on quality need and approval. Never assume consumer subscriptions provide API access. Use authorized providers only. Cache key includes project/permission, model/prompt version, parameters, policy/source freshness; correction/revocation invalidates. Dedup calls/assets, bound context/output, retrieve only relevant knowledge and avoid unbounded retries or agent loops.

Before billable work estimate upper bound, verify prepaid credits and current cap, atomically reserve against shared budget, authorize, execute, reconcile actual receipt and release unused reservation. Unknown result hold/reconcile before retry. No top-up, unauthorized spend or expensive fallback. Measure actual cost per verified successful outcome and quality/latency under comparable workloads; include compute/egress/storage. Tests: deterministic/no-model, free eligible, quality escalation denied by limit, cross-project cache miss, malformed result, duplicate calls, concurrent budget, provider outage/429/expired token, unknown charge, exhausted credits and alert. Record real vs simulated separately.
