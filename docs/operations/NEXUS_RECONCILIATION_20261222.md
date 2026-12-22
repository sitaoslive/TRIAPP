# NEXUS reconciliation — PR #52 + PR #54 + unblock layer (2026-12-22)

Reconciled onto main `3930f31` (custom checkout #67, over Autonomous OS #65). Supersedes stale
PR #52 (`faf2017`, base `10e3a09`) and PR #54 (`cd9d96c`, base `712497c`);
both close as superseded once this lands. Enhance-only; canonical modules
reused (nexus-orchestrator, worker-runtime, customer-journey, commerce
ledger, registry-audit, workflow-executor) — no parallel copies vs
lifecycle/portfolio/excellence/autonomous-os/checkout layers.

- Capability-gated handlers: static `BLOCKED_JOB_TYPES` retired to `{}`
  (0 static-blocked; was 36). Every job type is executable, capability-gated
  (`job-gates.ts`: approval/transport/budget/consent gates, fail-closed
  naming the missing gate, transports unwired by default), or separate-path.
- Brain registry (25-brain governed map) + registry-audit capability states.
- Durable agent fabric: mission agent steps/dependencies, plan hash,
  dependency-gated execution, `POST|GET /v1/missions/agent-plan`.
- Durable GHL checkout: catalogue + customer journey + checkout bindings;
  entitlement only on verified payment (GHL/test/simulated refused).
- Migration `20261222180000` (+3 tables → 127, RLS workspace-scoped);
  406 routes (+9 over checkout 397). Manifest/OpenAPI/mobile/integrity/docs-truth regenerated.
- Workflow-file changes from PR #52 excluded (GitHub App lacks workflows
  permission; owner-pasted only).

Sandbox-verified only. Live-verified 0%, verified revenue USD 0,
production NO-GO. Hard stops unchanged: no spending/upgrades, Stripe live,
publishing batches, outbound to real people, deletions, production GO,
live trading. Owner gates: transport commissioning + readback, staging DB
apply/RLS proof, Samsung NC-02, first verified collected revenue.
