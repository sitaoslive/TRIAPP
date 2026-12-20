---
name: master-audit
description: "Audit repository architecture, code, integration wiring, security, quality, missing implementation and readiness with reproducible evidence."
disable-model-invocation: true
---

# Master Audit

Read `${CLAUDE_PLUGIN_ROOT}/references/operating-protocol.md` and follow current repository instructions before acting. Use `${CLAUDE_PLUGIN_ROOT}/references/review-catalog.md`, `${CLAUDE_PLUGIN_ROOT}/references/evidence-and-gates.md` and `${CLAUDE_PLUGIN_ROOT}/references/sandbox-scenarios.md` as appropriate. These are supplemental checklists, not proof or new authoritative requirements.

Scope: $ARGUMENTS. If no scope is given, audit the entire accessible repository in deterministic batches. Begin read-only; do not deploy or consume paid services. Read the review catalog and evidence/gates reference.

1. Record remote, branch/SHA, dirty state, instructions, authorized environments, accessible specs/PRs/issues, lockfiles, submodules, LFS and known blockers. Inventory files, modules, symbols, routes, migrations, storage, workflows, queues, tools, jobs, env variable names, external adapters, tests and deployments. Record reviewed/excluded/blocked counts; do not expose credentials.
2. Reconcile actual code with canonical requirements and compare intended vs actual architecture, data ownership, dependency graph, tool permissions, scheduler ownership, financial flow and trust boundaries. Find duplicates, dead/disconnected routes, orphaned events/queues, missing interfaces/consumers, conflicting schedulers, false health/success, stubs, feature flags and unsupported assumptions. Verify reachability before removal.
3. Run authorized isolated baseline checks for compile/type/lint/build/tests/dependencies/security, API contracts, migration drift, RLS, transaction integrity and actual UI/agent paths. Inspect async errors, race/deadlock, unbounded work, memory/resource leaks, date/currency/serialization/pagination, retry and concurrency, authorization, input validation, provider failure and unknown effects. Distinguish baseline vs regression.
4. Audit all relevant domains: owner/mobile, agents/Hermes, memory/evals, routing/cost, commercial/CRM/fulfillment, media/distribution, personal office, workflow/infrastructure, privacy/security, financial integrity, project isolation, backup/restore, monitoring and release. Read specialized skill guidance as needed; do not execute a different skill without applicable authorization.
5. Trace every critical execution path from interface/trigger to identity/policy, API, business logic, agent/tool/worker, provider, durable state/events, result, notification and evidence. Check actual supported external operations, authentication and sandbox status; do not invent endpoint or account capabilities.
6. Discover missing necessary implementations beyond known requirements; propose only justified changes that remove blockers, reduce risk or unlock measured outcomes. Classify priority P0–P4, root cause vs hypothesis, affected dependencies, smallest fix, acceptance/test, cost and rollback. Compare reuse vs adding complexity.
7. Produce actual inventory, as-is architecture, requirement/wiring/integration mappings, findings, test evidence, risk and scorecard, reviewed/unreviewed scope, dependency-ordered remediation plan and explicit GO/NO-GO. Separate implemented/wired/unit/integration/sandbox/staging/live counts using approved denominator; no unverified credit or averaged-over blockers. Preserve exact next batch for resumability. No merge or production change.
