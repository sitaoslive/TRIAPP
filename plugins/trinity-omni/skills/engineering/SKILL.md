---
name: engineering
description: "Implement scoped fixes without duplication; enforce acceptance, wiring, optimization, tests and careful change management."
disable-model-invocation: true
---

# Engineering

Read `${CLAUDE_PLUGIN_ROOT}/references/operating-protocol.md` and follow current repository instructions before acting. Use `${CLAUDE_PLUGIN_ROOT}/references/review-catalog.md`, `${CLAUDE_PLUGIN_ROOT}/references/evidence-and-gates.md` and `${CLAUDE_PLUGIN_ROOT}/references/sandbox-scenarios.md` as appropriate. These are supplemental checklists, not proof or new authoritative requirements.

Scope: $ARGUMENTS. Inspect the latest canonical ledger and actual branch. If the requested issue is ambiguous, identify objective and precise dependency first.

- Find existing equivalents, call sites, schemas, tests and behavior. Reuse or repair rather than introducing parallel components. Document meaningful alternatives including no-change: business impact, completeness, complexity, measured cost/latency/quality, security, maintainability and rollback.
- Reproduce defect and baseline before editing; write acceptance including denied and recovery cases. Plan compatible small changes. Respect local instructions and preserve unrelated work.
- Implement strict contracts and deterministic policy/finance/state. Wire real consumers, error semantics, retries/timeout/cancellation, idempotency, concurrency, evidence and monitoring. For schema change test clean and upgrade and rollback or forward recovery.
- Run relevant targeted tests/type/lint/build and fix root causes, not symptoms. Full applicable repository-mandated checks before release; record actual results; no hidden skips. Inspect diff/secret scan and request independent review where required.
- Measure cost per successful outcome, p50/p95, error rates, quality, calls/tokens, query/resource use and owner steps against comparable baseline. Prefer deterministic operations, approved reuse/caching and quality-gated routing. Don't optimize by weakening tests or reducing correctness.
- Update canonical requirement/implementation/evidence ledger, risks and next action. Stop before unapproved merge/deploy; continue related authorized unblocked work. Report exact files, SHA and verification tiers.
