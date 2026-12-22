# NEXUS Unblock + Brain Unification (2026-12-22)

Owner authorization: "Launch NEXUS unblock layer queued after Expo + P0,
checkout as-is, push + PR + merge only if CI green" (2026-12-22 13:55
Bogotá). Built locally on branch `trinity-omni/nexus-unblock-20261222` from
main `616c7cb`; push/PR/merge sequenced after the Expo frontend merge and
P0 GHL layer land, merge only if CI green. No deployment, publishing,
spend, outbound, live trading, or paid inference. Production NO-GO,
revenue USD 0, live-verified 0%.

## Problem

The NEXUS registry was static: 69 executable job types and 36 explicitly
blocked job types (`BLOCKED_JOB_TYPES`). A blocked job blocked forever,
even after owner approval or transport commissioning, because no handler
existed to check. Several executable handlers only inspected DB records or
emitted reports without a durable record of the review.

## What changed

- `apps/api/src/modules/nexus/job-gates.ts` (new): capability-gate
  registry. The 36 formerly blocked types resolve to 33 capability-gated
  handlers (14 transport-only, 14 approval+transport, 5 approval-only) and
  3 separate-path entries (`outbox.dispatch` via scheduler sink,
  `nexus.due_missions` via scheduler submit, `payment.webhook-intake` via
  HTTP ingress). Zero static-blocked entries remain
  (`BLOCKED_JOB_TYPES` is a deprecated empty export).
- `apps/api/src/modules/nexus/worker-runtime.ts`: gated handlers enforce,
  in order, (1) recorded owner approval bound to job type + workspace +
  scope target + future expiry (plus customer-consent / independent
  SENTINEL evidence where required), (2) budget reservation where cost can
  occur (prepaid, USD 5/day ceiling; live paid execution without a held
  reservation blocks), (3) commissioned transport: credential presence by
  name only (values never read out) plus a wired executor with readback.
  Failures end `blocked` with a machine-readable reason naming the exact
  missing gate and commissioning action (`APPROVAL_REQUIRED`,
  `APPROVAL_EXPIRED`, `APPROVAL_SCOPE_MISMATCH`, `CONSENT_REQUIRED`,
  `SENTINEL_EVIDENCE_REQUIRED`, `BUDGET_RESERVATION_REQUIRED`,
  `TRANSPORT_NOT_COMMISSIONED`, `TRANSPORT_NOT_WIRED`, `SEPARATE_PATH`).
  `payload.sandbox=true` executes the real internal action (evidence audit
  record + outbox event, precondition checks) labeled
  `sandbox_executed_external_action_not_taken`, `externalActionTaken:
  false`, `liveVerified: false`. Live transport execution requires an
  executor injected via `NexusHandlerOptions.transports`; the default app
  wiring injects none, so live gated execution stays fail-closed until a
  transport is commissioned (Layer 13 tool-use/GHL scope).
- Handler depth: all 69 executable handlers audited in
  `HANDLER_DEPTH_AUDIT` — 26 `completes_action`, 43 `durable_review`.
  Snapshot/review handlers now persist a durable evidence record
  (`audit_logs`) so the review is a completed traceable internal action;
  `externalActionTaken` stays false. `finance.unknown-cost-recovery` now
  really releases stale held reservations (bounded, workspace-scoped,
  min age 900s); `knowledge.freshness` escalates to owner review via
  outbox when stale. No handler claims an external action it did not take.
- `apps/api/src/modules/capabilities/brain-registry.ts` (new): governed
  map of the 25 intelligence departments to existing modules, governed
  tools, and NEXUS job types; required approvals/transports and state are
  derived from the gate registry. Summary: 25 total, 9 executable,
  15 mixed-gated, 1 gated, 0 live-verified, 0 unregistered jobs,
  0 unapproved tools. No 25 new agents, no second fabric. Exposed through
  the existing capability registry-audit surface
  (`buildDefaultRegistryAudit().brains` / `.brainSummary`); no new route,
  so the route manifest is unchanged.
- `registry-audit.ts`: handler statuses now include `capability_gated`
  and `separate_path`; summary counts both; `blockedExplicit` is 0 for
  the default registries.
- `workflow-executor.ts`: `handlerClassFor` truth for every workflow and
  schedule. Workflow catalog (70): 44 executable, 25 capability-gated,
  1 separate-path. Canonical schedules (21): 11 executable,
  8 capability-gated, 2 separate-path. Gated schedules/workflows enqueue
  and their handlers enforce gates fail-closed; separate-path entries are
  reported, never enqueued as worker jobs.

## Evidence

`apps/api/test/nexus-unblock.test.ts` (10 tests): registry counts/classes,
depth-audit coverage of exactly the 69, scheduler truth, brain registry
(25, derived states, nothing live-verified), approval gate
(missing/expired/scope-mismatch/sandbox success with evidence),
transport gate (missing credential names, sandbox label, not-wired,
injected executor executes), budget gate, consent/SENTINEL gates,
separate-path refusal, durable evidence + stale-reservation recovery.
Existing `phase2-agents` expectations updated to the new truth (gated
`ghl.sync` enqueues and blocks `TRANSPORT_NOT_COMMISSIONED`).

## Owner/live gates unchanged

Secret rotation for `e2e3b2b`; credential commissioning (GHL, YouTube,
ACA, DataForSEO, GSC, social/Meta, LTX, Stripe) with readback roundtrips;
wiring commissioned transport executors into the worker (Layer 13);
staging Supabase/Render + RLS parity + soak/restore; Samsung physical
acceptance; per-channel publishing/outbound/spend authorization;
production GO. Until those pass: production NO-GO, live-verified 0%,
revenue USD 0.
