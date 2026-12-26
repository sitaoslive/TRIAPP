# Social automation — evidence-based reconciliation and backlog

Baseline audited: main ae779ce2e4bc125b96c54f1276a0a6ab77f0830d (PR #134).
131 remote branch refs (includes historical/superseded branches), six open PRs
(#135 and dependency upgrades #17, #18, #19, #21, #23). PR #135 is a draft
for reference-conditioned media and overlaps the cinema service's job submission,
not its publication scheduling; do not duplicate its local media/LTX work. Exact PR #135 head ce074f146e7575e03ec7686773d632cccfff01e0 had a successful System Integrity CI run, but the PR is intentionally draft and documents uncommissioned production media gates.
PR #134 provides story-first premium creative validation; #111, #130, #131,
#133 provide business DNA and governance foundations. Do not blindly merge
historical branches or major dependency upgrades.

Status legend: EXISTS = code found, not production certification; FIX = defect
addressed in this candidate; PARTIAL = some capability exists but missing
end-to-end wiring; BLOCKED = real provider/owner/device commissioning required.
This is a targeted file-level audit of the social lifecycle, not an exhaustive
certification of every function in the monorepo. No external actions, spending,
deployment, provider credentials or real social publications are part of this work.

Paths below are relative to the repository; API module paths are under
`apps/api/src/modules/` and API tests under `apps/api/test/`.

| Phase | Existing source / durable schema / routes | Classification and required next work | Verification |
|---|---|---|---|
| 0 Repository reconciliation | AGENTS.md; docs/REQUIREMENTS_TRACEABILITY_MATRIX.md; scripts/integrity-engine.mjs; .github/workflows/ci.yml | EXISTS; inspect exact-head CI and overlapping PR #135 before merging | integrity audit, build, typecheck, tests, backup |
| 1 Security & identity | cinema/cinema-service.ts; governance/governance-service.ts; integrations/ghl-sync-registry.ts; control/emergency-controls.ts; http/routes.ts; integration_sync_mappings and publication_schedules | FIX exact approval envelope, workspace campaign/asset scope, conflict-safe replay and provider evidence; PARTIAL explicit account ownership binding and media provenance against provider; remain disabled until commissioned | part04-cinema, audit-coverage |
| 2 Brand DNA | businesses/*/brand.yaml; business-dna/business-dna.ts; cinema/brand-tokens.ts; company-brain/brand-memory.ts | PARTIAL: eight current business lanes; no separate trinity-ai config observed. Reconcile canonical business/account against owner records without guessing aliases; approved reference audit and versioned brand memory | business-dna, jarvis-brand |
| 3 Editorial planning | growth/marketing.ts; growth/upstreams.ts; workflows/autonomous-scheduler.ts; apex/ | PARTIAL: content planning cadence exists; connect approved brand-scoped campaign research, provenance, editorial opportunities, rolling plan to NEXUS | growth-marketing, growth-routes |
| 4 Premium production | cinema/image-video-production.ts; cinema/creative-production.ts; cinema/creative-studio.ts; cinema/providers.ts; creative_campaigns, creative_scenes, media_generation_jobs, private_assets | EXISTS story, continuity, prompts and quality gates; PARTIAL actual artifact rendering/assembly, safe reference conditioning in PR #135, editable carousel and scene-level delivery; BLOCKED provider commissioning and brand-specific creative acceptance | creative-production, part04-cinema, PR #135 tests |
| 5 Independent QA | cinema/creative-qa.ts; excellence/creative-intelligence.ts; execution-readiness/priorities-6-15.ts; quality_inspections | EXISTS deterministic validators and exact-batch gates; PARTIAL durable independent inspection bound to final rendered media checksum, rights, actual visual review; do not turn plan score into asset approval | blueprint-creative-qa, priorities-6-15 |
| 6 Scheduling | cinema/cinema-service.ts; workflows/autonomous-scheduler.ts; nexus/worker-runtime.ts; event_outbox, publication_schedules (20261218000007_triapp_cinema_system.sql); POST /v1/cinema/schedules | FIX normalized time, IANA validation, atomic insert/outbox, retry equivalence; PARTIAL due-post dispatch, calendar UI, conflict policy, cancel/reschedule, exact approval invalidation | part04-cinema |
| 7 Publishing | integrations/ghl-adapter.ts; integrations/ghl-sync-registry.ts; nexus/job-gates.ts; nexus/worker-runtime.ts; POST /v1/cinema/schedules/confirm; audit_logs | FIX no caller-only publication proof; require authorized existing GHL post binding and exact readback status, destination, caption, schedule and unique receipt; historical DB-only rows remain unverified in reconciliation. PARTIAL provider media/checksum and independent permalinks, persistent ambiguous write/recovery, account binding and official format capability verification. BLOCKED transport is uncommissioned; do not activate or trust fixture as live | part04-cinema, audit-coverage, remediation-c-integrations |
| 8 Community | growth/sales.ts; growth/compliance.ts; integrations/ghl-adapter.ts; webhooks/webhook-gateway.ts; GHL capability registry | PARTIAL authorized conversation retrieval, consent-scoped response queue, escalation; GHL capability registry states conversations.send_message not implemented; no outbound | growth-sales-compliance, revenue-lifecycle-ghl |
| 9 Analytics & attribution | business-dna/business-dna.ts (dnaSocialIntelligence); growth/distribution.ts; financial/; learning/learning-engine.ts | PARTIAL scoring exists; verified account/post-scoped metric ingestion, freshness and normalized definitions, consented attribution, verified financial linkage missing/unverified; never synthesize metrics | growth-distribution/revenue-distribution, business-dna, financial tests |
| 10 Learning | company-brain/learning/outcome-recorder.ts; lesson-extractor.ts; knowledge-promotion.ts; learning-intelligence/improvement-engine.ts | PARTIAL durable knowledge and learning components exist; wire social evidence into governed experiments and versioned brand memory only after analytics readback | learning-intelligence, growth-workforce-knowledge |
| 11 Owner interface | apps/mobile-expo/app/ghl.tsx, growth.tsx, studio/[id].tsx; apps/web/src/lib/action-registry.ts; http/jarvis-pwa.ts; jarvis/ghl-read-model.ts | PARTIAL GHL capability/sync and studio views exist; add live scoped calendar and publication evidence, edit/approve/cancel operations, notifications and JARVIS typed action contracts; physical device acceptance blocked | jarvis-cinematic-v6, mobile checks |
| 12 Reliability | nexus/nexus-orchestrator.ts; nexus/worker-runtime.ts; events/outbox-service.ts; db/schema.ts; supabase/migrations; render.yaml; deploy/; .github/workflows/contabo-verify.yml | EXISTS durable queues/recovery infrastructure; BLOCKED real PostgreSQL/RLS concurrency, Contabo readiness, provider retry and backup/restore drill; no deployment | schema check, backup verify, CI |
| 13 Certification | apps/api/test; .github/workflows/ci.yml; scripts/commission-verify.mjs; docs/IMPLEMENTATION_LEDGER.md | PARTIAL automated checks and exact-head review; BLOCKED actual media generation, live readbacks, verified analytics, Samsung physical acceptance and owner release authorization | recorded exact-head CI only |

## Sequencing after this candidate
1. Review and test the scheduling integrity changes, then resolve the exact-head
   CI result. Do not merge on a failed or pending check.
2. Reconcile authorized social account registry and exact business identity; use
   existing GHL location mapping and sync registry, no second scheduler.
3. Complete existing NEXUS dispatch with transactional durable provider attempt
   state, immutable asset/version approvals and supported media exports. Preserve
   no automatic retry of uncertain writes.
4. Reconcile PR #135 and real provider capability/rights; render approved original
   TRINITY AI creative in a controlled sandbox. Do not incur provider charges.
5. Extend existing owner interface and social analytics from independently
   observed evidence, then integrate Company Brain learning.
6. Validate all required deployment, live publishing, account permissions,
   media and physical device gates separately with explicit owner authorization.

A provider post readback verifies only the fields checked. It is not proof of
asset bytes, platform reach, actual Instagram permalink or financial outcomes.
The production decision remains NO-GO.

## Incremental reconciliation — publication receipt integrity

- Baseline: `04fd838a0b6d5d38854b06af785c5a759b5959db` (main after PR #160).
- Phase 7 / 12: `cinema/cinema-service.ts` revalidates the authorized GHL
  binding inside the transaction (row lock on PostgreSQL), conditions the
  publication state transition on the exact observed account, caption and
  schedule, and refuses conflicting reuse of append-only receipt evidence.
- Phase 9 / 10: `nexus/worker-runtime.ts` reads the publication, current
  mapping and immutable receipt in a single query; only matching evidence
  is reported as verified, and the result explicitly excludes media and
  analytics verification. This is not social performance ingestion.
- Regression coverage: `social-publication-readback.test.ts` exercises schedule edits and
  revoked mappings during provider readback, stale historical receipts,
  schedule changes after verification, and correct repeat reconciliation.
- No schema, endpoint or external write added. Real account ownership,
  final asset checksums, publication dispatch, analytics ingestion and
  platform permalink verification remain separate uncommissioned gates.
- On the candidate with the above regression cases: guards, integrity audit,
  build and typecheck passed; Vitest reported 175 passing files, 1,754
  passing tests and 3 skipped tests after regenerating the test-count manifest.
  The existing credential-like test fixture file was left unchanged; the new test
  uses an ephemeral local signing value and the secret scan found zero violations.
  Exact-head GitHub CI still required before merge; no production certification implied.

## Incremental reconciliation — exact social publish authorization

- Baseline: `505cd5c8fc8f822e7575e20609edd98368b3ee15` (main after PR #161).
- Phase 6 / 7: NEXUS `social.publishing` requires a real workspace publication
  ID, an unexpired, unconsumed approval targeting that exact ID and the
  current scheduled state, rather than a caller-selected approval scope.
- The existing governance approval contract hashes the following payload:
  `campaignId`, `channel`, `ghlAccountRef`, `approvedAssetId`,
  `approvedAssetVersion`, `assetSha256`, `caption`, `scheduledForIso`
  (UTC ISO instant), `timezone`. Use the exact post ID as target, zero
  estimated cost, and a `job:social.publishing` approval action.
- Deleted or changed assets, changed caption, cancelled or previously
  submitted publications, mismatched scopes, and consumed approvals
  fail closed. Sandbox success explicitly means no external action taken.
- Generic transport execution remains blocked until a dedicated durable
  dispatch/approval-consumption and provider-readback path is commissioned.
  Neither asset checksums nor sandbox approval alone establish media QA,
  platform-account ownership, publication rights or live delivery.
- Evidence: existing `social-publication-readback.test.ts` adds exact-approval
  regressions; generic approval gate coverage in `nexus-unblock.test.ts`
  now uses a separate gated job without social-specific preconditions.
- Local gates: 175 files / 1,755 Vitest tests passed; 3 existing environment-
  dependent cases skipped. Build, strict typecheck, guards, secret scan and
  integrity audit passed. Exact-head GitHub CI is required before merge.

## Incremental reconciliation — owner social calendar and evidence view

- Baseline: `65cf987d6f7945ac1c8f770fc91ba1018e8f3685` (main after PR #162).
- Phase 6 / 11: existing `GET /v1/ghl/sync-records` now supplies an additive,
  workspace-authorized `publicationCalendar` from the canonical
  `publication_schedules` table. Up to 100 schedules, scheduled items first,
  chronological pending items and recent history. No new scheduler or route.
- Phase 7 / 9: current binding, immutable receipt, local status, exact
  account/caption/time and receipt identity must agree for historical
  provider-status proof; unverified and stale claims remain unverified.
  Media and analytics are explicitly not verified. No external query or write.
- `packages/contracts/src/phone-responses.ts` pins the calendar response;
  `apps/web/src/lib/api-client.ts`, `OwnerConsole.tsx` and
  `SocialPlannerCalendar.tsx` connect the read-only Creative Studio panel
  with refresh, selected-workspace isolation, timezone and evidence labels.
  Errors and missing response data are surfaced, not replaced with metrics.
- Regression: `social-publication-readback.test.ts` covers the authenticated
  HTTP/web client, workspace isolation, ordering, 100-item cap, unverified
  local claims, stale evidence, and absence of external provider calls.
- Local gates: 175 Vitest files, 1,756 passing tests, 3 existing
  environment-dependent skips; guards, secret scan, build, strict typecheck,
  and regenerated architecture integrity audit passed.
- Mobile client dependencies were unavailable in the offline cache; no
  native UI change is claimed. Durable send/cancel/reschedule, actual
  account commissioning, media rights and analytics ingestion remain open.

## Incremental reconciliation — exact-content review request

- Baseline: `59de19e889f0c05149d39db24acace64a837378a` (main after PR #163).
- Phases 1 / 6 / 7: `cinema/publication-approval-snapshot.ts` provides the canonical
  stored schedule + current asset-version snapshot shared by approval
  issuance and NEXUS execution; no separate approval engine or schema.
- `governance/governance-service.ts` uses the existing POST /v1/approvals
  service: a social approval is zero-cost, workspace scoped, and server
  fingerprinted. Caller-payload mismatches fail; the review summary exposes
  the exact destination, time, caption and immutable asset identity. Repeated
  same-action requests reuse a matching, unexpired, unconsumed approval
  under the existing transaction (PostgreSQL schedule-row lock; SQLite
  write transaction). Approval decisions revalidate current data; legacy
  pending approvals without the canonical review summary require re-request.
  Owner permission and separation of duties remain unchanged.
- `phone-responses.ts`, `api-client.ts`, `SocialPlannerCalendar.tsx`,
  and the web action registry wire a real request-only action into the
  calendar, using the existing approval list/decision flow. No new routes,
  no automatic approval, job dispatch, provider request or spending.
- Regression: `social-publication-readback.test.ts` checks exact payload
  hash, server-generated summary, repeat requests, forbidden cross-workspace
  and non-owner decisions, stale review rejection, revised approval,
  cancelled state, and successful sandbox gate with no external action.
- Live scheduling/dispatch and provider account/media commissioning remain
  disabled; the social approval is not proof of rights, visual QA or delivery.
- Local verification: 175 Vitest files, 1,757 passing tests and 3 existing
  environment-dependent skips; strict typecheck, production build, guard
  checks, secret scan and regenerated architecture integrity audit passed.
  Exact-head GitHub CI remains mandatory for merging.
- Public release evidence: `scripts/integrity-engine.mjs` now generates
  static certification counts and generic external blocker categories only.
  Deployment addresses and credential metadata are excluded from the report.
  A generated static integrity report does not claim sandbox or live success.
