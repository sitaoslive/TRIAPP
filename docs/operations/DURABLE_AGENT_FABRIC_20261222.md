# Unified agent mission execution — 2026-12-22

Status: implemented and sandbox verified on base 616c7cba135990a4ae3f90a63db6b62194fb59a1. Not deployed.

## Canonical ownership
APEX/owner authorizes a bounded mission plan; the existing Mission and Goal engines own intent/goals. DurableAgentFabric is a validation and adapter layer, not another queue: it reuses validateHandoff from the sandbox contract and writes only immutable graph metadata. NEXUS owns pending/leased/completed/failed execution state in nexus_jobs. The API composition and central Render dispatcher share the same NexusWorkerRuntime. The Python and legacy generic lease paths cannot claim agent.fabric.step. Hermes stores checkpoints, GovernedAgentRuntime invokes manifest-scoped tools and the model gateway, existing ScopedMemoryService retrieves only public records in the initial profile, SENTINEL independently detects deterministic integrity defects, and the canonical outbox feeds learning and proactive consumers. FINANCE remains authoritative (this profile has a strict zero-cost ceiling). No alternate in-memory mission or memory store is instantiated in production.

## Owner API
- Create an approved mission with POST /v1/missions (L2+; active project; stop conditions).
- POST /v1/missions/agent-plan with workspaceId, missionId, authorizationExpiresAt (ISO datetime, maximum 24 hours), modelDataConsent set to mission_objective_and_explicit_tool_results, optional goalId, and 1–12 steps. Each step has key, agentId, objective, dependsOn, allowedTools, maxTurns (1–4).
- GET /v1/missions/agent-plan?workspaceId=...&missionId=... shows status, step/job bindings, inspection and trace references and failure reason; owner-only.
- Same-plan replay is idempotent; conflicting plan rejected. Dependencies must form a DAG. Model and tool actions recheck owner access, active project, expiry, immutable mission binding, goal status, feature flag, emergency controls and a fenced active lease. Failed/cancelled mission stops dependent work. A lost lease does not permit stale settlement; after a run claim, retry cannot repeat inference.
- First commissioned profile is solely internal draft preparation. The permitted tools are the existing public-only memory query, market profile catalog and budget-policy read, subject to manifest narrowing. Verified-free model required. No provider writes, outbound marketing, paid inference, financial transactions, deployment, personal/LEX access or self-certification. Private personal/LEX execution remains separate.
- A passing SENTINEL check denotes scoped deterministic draft integrity, not proof of usefulness, market demand, revenue, external publication, or production release. Stop-condition prose constrains the prompt; it is not a generalized policy language. APEX may draft plans, but automatic goal-to-graph generation and external side-effect commissioning are separate work.
- Rollback: halt autonomous missions, revert API/cron to previous release; retain additive graph evidence for reconciliation. No destructive migration.

## Evidence (disposable/synthetic only)
- 9 new durable graph tests; full Vitest suite: 1,222 passed, 2 existing skips (S24 physical device and S25 live providers), 118 files.
- Python: 31 passed.
- Local PostgreSQL 19.0 ephemeral: 30 migrations plus migration replay; 57/57 role, schema and RLS checks; 121/121 RLS tables.
- Actual PostgreSQL runtime: 3 dependent/parallel steps, 2 concurrent distinct leases, same-plan replay, 3 persisted execution traces, completed mission, 0 paid reservations, no verified revenue. Re-run the two guarded commands with a disposable local database:
  ```sh
  PHASE2_DB_EPHEMERAL=1 PHASE2_DB_ADMIN_URL=postgres://postgres@127.0.0.1:54329/triapp_fabric_ephemeral node scripts/phase2-db-pg-verify.mjs
  PHASE2_DB_EPHEMERAL=1 PHASE2_DB_ADMIN_URL=postgres://postgres@127.0.0.1:54329/triapp_fabric_ephemeral node --import tsx scripts/verify-durable-fabric-pg.ts
  ```
- Static integrity: 328 routes, 121 tables, 0 circular dependencies, 0 fitness violations. No live providers, publication, deployment or payment execution; owner gates remain.

## Reconciled main (GHL consolidation #51)
Combined revision includes the newer GHL safeguards and unique-binding index. Verification supersedes the base-only counts: 1,223 TypeScript passed, 2 existing skips (118 files); 31 migrations and 58/58 disposable PostgreSQL checks. The three-step PostgreSQL runtime acceptance passed again with zero paid reservations. Counts remain 328 routes and 121 tables.
