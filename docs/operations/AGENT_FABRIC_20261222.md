# TRINITY Agent Fabric — coordination protocol core (2026-12-22)

Layer 11. Owner directive 2026-12-22 12:04 America/Bogota ("do this fully
advanced … enhance all AI agents so they work 100% together, integrated,
fully autonomous and automatic"); authorization 12:06 checkout-as-is,
push + PR + merge only if CI green. Branch
`trinity-omni/auto-agent-fabric-20261222` from main `8856a58`.

**Honest boundary:** "100% autonomous" = 100% inside the authorized gates.
Secret rotation (`e2e3b2b`), credentials/OAuth, staging, physical Samsung
acceptance, live Contabo/provider roundtrips and production GO remain
owner/live gates — blocked, never claimed. Production NO-GO, revenue
USD 0, live-verified 0%. No deployment/publishing/spend/outbound/live
trading/paid inference in this layer. Outbound off by default (queued,
never sent).

## Reused (enhance-only, no duplication)

`missions/mission-engine.ts`, `nexus/nexus-orchestrator.ts` +
`worker-runtime.ts`, `agents/*` (registry/runtime/governed-tools/
team-delegation), `memory/memory-service.ts` (`sanitizeMemoryContent`
imported), `providers/model-routing.ts` + `qwen4.ts` (exact
`Qwen/Qwen4-35B-A3B` id imported), `events/outbox-service.ts`,
`control/emergency-controls.ts`, `learning/learning-engine.ts` (#43
bounded repair runner), `proactive/*`, `voice/*`, `push/*`,
`integrity/*`, `governance/*`, `hermes/*`, `agent-manager/*`,
`protocol/execution-protocol.ts`. New code is one module:
`apps/api/src/modules/agent-fabric/agent-fabric.ts` (+ tests). No new
routes; `routes.ts` untouched; #45/#46 files untouched.

## Capability map 1–9: exists / built (sandbox) / blocked-owner

| # | Capability | State |
|---|---|---|
| 1 | AI software engineer, isolated execution | Exists: #43 bounded repair runner. **Built sandbox:** intake→plan→isolated lease→patch proposal→gate-suite checklist→draft-PR-only (`planEngineerTask`, content-addressed); sandbox profile validation (allowlisted commands, no network/secrets, CPU/time/memory caps, arbitrary execution rejected). Blocked-owner: none for sandbox; merge stays CI-green + owner rule. |
| 2 | Continuous autonomous development | **Built sandbox:** `MissionQueue` — typed mission contract (id, workspace, intent, verbatim authorization ref, constraints, evidence required, stop conditions, dependencies), module/file leases with prefix-overlap conflict detection, heartbeat/stall sweep + bounded re-dispatch, blocked-park with named owner gate (no retry loops), completion only with evidence bundle (diff/tests/CI/traceability + counts, failed=0); status flag alone rejected. |
| 3 | OmniRoute free-first optimization | Exists: free-first routing policy. **Built sandbox:** `RouteScorecards` — per-task outcome recording (success/latency/cost), unknown price ≠ 0 blocks, automatic demotion of failing free routes, paid route requires owner approval record, Qwen4 exact-name guard (substitute rejected). No live inference. Blocked-owner: Qwen4 enablement/verified free inference. |
| 4 | Persistent memory across devices/sessions | Exists: memory-service durable store. **Built sandbox:** `ScopedMemory` contract — episodic/semantic/procedural, workspace scope isolation (cross-scope read rejected), provenance + supersession (correction replaces, history retained), per-device sync cursor, last-writer-with-evidence (evidenceRef required), forget/export. In-memory store behind `MemoryStore` interface. Blocked-owner: live cross-device sync on Samsung/Web HQ. |
| 5 | Background missions + proactive voice | **Built sandbox:** `FabricOutbox` (idempotency keys, retry budgets, dead-letter, owner digest; outbound off, never sent) + `VoiceNotificationPolicy` (consent fail-closed, quiet hours, dedup, decision-worthy filter; speakable items still only queued). Blocked-owner: actual voice/push delivery consent + device. |
| 6 | Deployment validation + rollback | Exists: preflight, render validation, autoDeploy false. **Built sandbox:** `StagingDeployPipeline` state machine validate→migrate dry-run→smoke→SLO gate→promoted_staging, auto-rollback to last known-good on any gate failure, no gate skipping; production requires separate authorization record. Blocked-owner: staging environment + production GO. |
| 7 | Physical Samsung acceptance | **Built sandbox:** checklist + evidence-bundle validator; emulator ≠ acceptance. Blocked-owner: physical Samsung run (owner/device gate), waits Android line #46. |
| 8 | Live Contabo + provider verification | **Built sandbox:** `ProviderVerificationMatrix` — Contabo, Supabase staging, Render, GHL, Stripe test, ACA, DataForSEO, GSC all `unverified`/`blocked_owner` until a signed roundtrip evidence record; unsigned evidence rejected. Live-verified 0%. Blocked-owner: credentials + live roundtrips. |
| 9 | PR reconciliation | **Built sandbox:** `prJanitorReport` from supplied PR metadata — semantic overlap, stale-base rebase proposals, superseded reports, conflict-risk; report-for-owner-decision only, closes nothing, no GitHub writes. Blocked-owner: closure decisions. |

## Coordination protocol (as implemented)

One queue, leases not collisions, typed handoffs that cannot widen
authorization (`validateHandoff`: permissions/budget/flags may only
narrow; verbatim authorization ref; evidence/stop conditions cannot be
dropped), SENTINEL deterministic fail-closed gates (`sentinelGate`: kill
switch, budget cap, consent, license, outbound-off), shared scoped
memory, evidence-bundle completion, scorecard-driven demotion, and
escalation only via named owner gates.

## Verification

See `docs/IMPLEMENTATION_LEDGER.md` entry 2026-12-22 (Agent Fabric) for
exact commands/counts. Tests: `apps/api/test/agent-fabric.test.ts`
(17 tests incl. negative cases per capability).
