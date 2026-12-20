# Requirements Traceability Matrix (RTM)

| Req ID | Phase / WP | Requirement | Architectural Artifact / Code Path | Verification Evidence | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `RTM-001` | Phase 0 | Read-only audit of existing authorized infrastructure without overwriting resources | `docs/INFRASTRUCTURE_PRESERVATION_INVENTORY.md` | Live GitHub & Cloudflare MCP reads + read-only local artifact catalog | `VERIFIED` |
| `RTM-002` | Phase 0 | Private Git repository with independent verified backup procedure | `sitaoslive/TRIAPP`, `scripts/backup-repo.mjs`, `docs/BACKUP_AND_RECOVERY.md` | `npm run backup:verify` + `git bundle verify`; sibling backup paths sharing the repository-name prefix are permitted while in-worktree paths remain blocked | `VERIFIED` |
| `RTM-003` | Phase 0 | Project constitution, architecture, engineering rules, threat model, dependency & contract policies | `AGENTS.md`, `docs/*.md` | Files authored and reviewed | `VERIFIED` |
| `RTM-004` | Phase 1 | Shared schema-first contract package | `packages/contracts/` | `npm run build` & `npm run typecheck` | `VERIFIED` |
| `RTM-005` | Phase 1 | Strict Zod-validated environment configuration with fail-closed defaults | `apps/api/src/config/env.ts` | `apps/api/test/config.test.ts` (5 passed) | `VERIFIED` |
| `RTM-006` | Phase 1 | Structured error hierarchy and safe HTTP serialization | `apps/api/src/errors/app-error.ts` | `apps/api/test/errors-and-logger.test.ts` (5 passed) | `VERIFIED` |
| `RTM-007` | Phase 1 | Structured JSON logger with automatic secret redaction | `apps/api/src/logging/logger.ts` | `apps/api/test/errors-and-logger.test.ts` (5 passed) | `VERIFIED` |
| `RTM-008` | Phase 1 | Real database connectivity (`pg` pool + `SELECT 1` health check) | `apps/api/src/db/` | `apps/api/test/db.test.ts` (3 passed) | `VERIFIED` |
| `RTM-009` | Phase 1 | Minimal real HTTP backend (`/health/live`, `/health/ready`) | `apps/api/src/http/server.ts` | `apps/api/test/http-server.test.ts` (3 passed) | `VERIFIED` |
| `RTM-010` | Phase 1 | Mandatory CI checks (typecheck, test, build, backup verification) | `.github/workflows/ci.yml` | Local parity run of build, typecheck, test, backup | `VERIFIED` |
| `RTM-011` | WP-2A | Fail-closed authentication & signed token/session verification | `apps/api/src/modules/auth/token-service.ts` | `apps/api/test/auth.test.ts` (3 passed) | `VERIFIED` |
| `RTM-012` | WP-2B | Workspace isolation, RBAC, and PostgreSQL RLS migration | `apps/api/src/modules/workspaces/workspace-service.ts`, `supabase/migrations/20261218000001_trinity_rebirth_core.sql` | `apps/api/test/workspaces.test.ts` (2 passed) | `VERIFIED` |
| `RTM-013` | WP-2C | Financial governor: prepaid-only enforcement & atomic budget reservations | `apps/api/src/modules/financial/financial-governor.ts`, `supabase/migrations/20261218000001_trinity_rebirth_core.sql` | `apps/api/test/financial.test.ts` (2 passed) | `VERIFIED` |
| `RTM-014` | WP-2D | Transactional event outbox with deduplication & dead-letter state machine | `apps/api/src/modules/events/outbox-service.ts`, `supabase/migrations/20261218000001_trinity_rebirth_core.sql` | `apps/api/test/events.test.ts` (1 passed) | `VERIFIED` |
| `RTM-015` | WP-2E | NEXUS core: worker heartbeats, bounded job leases & budget-gated execution | `apps/api/src/modules/nexus/nexus-orchestrator.ts`, `supabase/migrations/20261218000001_trinity_rebirth_core.sql` | `apps/api/test/nexus.test.ts` (2 passed) | `VERIFIED` |
| `RTM-016` | WP-2F | Hermes core: quiet-hours, suppression checks & fail-closed dispatch router | `apps/api/src/modules/hermes/hermes-router.ts`, `supabase/migrations/20261218000001_trinity_rebirth_core.sql` | `apps/api/test/hermes.test.ts` (3 passed) | `VERIFIED` |
| `RTM-017` | WP-2G | All 21 Section 10 versioned shared contracts | `packages/contracts/src/domain.ts`, `packages/contracts/src/index.ts` | `packages/contracts/test/contracts.test.ts` (2 passed) | `VERIFIED` |
| `RTM-018` | WP-2H | Deterministic Tool Gateway (Section 20) & Owner Emergency Controls (Section 84) | `apps/api/src/modules/tools/tool-gateway.ts`, `apps/api/src/modules/control/emergency-controls.ts` | `apps/api/test/tool-gateway-and-controls.test.ts` (1 passed) | `VERIFIED` |
| `RTM-019` | WP-2I | Automated static CI guards (secrets, placeholders, strict typing) & financial concurrency tests | `scripts/ci-guards.mjs`, `.github/workflows/ci.yml`, `apps/api/test/financial.test.ts` | `npm run lint:guards` PASS + concurrency test PASS | `VERIFIED` |
| `RTM-020` | WP-3A | Authenticated workspace-scoped `/v1/...` REST API (workspaces, finance, NEXUS, Hermes, projects, missions, SENTINEL, memory, commerce, approvals, audit logs) & E2E HTTP tests | `apps/api/src/http/routes.ts`, `apps/api/src/app.ts`, `apps/api/src/modules/governance/governance-service.ts` | `apps/api/test/api-e2e.test.ts` (2 passed) | `VERIFIED` |
| `RTM-021` | WP-4A | Scoped Organizational Memory, Universal Project & APEX Mission Engine, SENTINEL verifier | `apps/api/src/modules/memory/memory-service.ts`, `apps/api/src/modules/missions/mission-engine.ts`, `/v1/sentinel/inspect` in `apps/api/src/http/routes.ts`, `supabase/migrations/20261219000101_triapp_mission_artifact_binding.sql` | Mission completion requires an owner-requested independent inspection of the persisted NEXUS receipt and private artifact bytes; full digest, version and evaluator policy are revalidated under transaction locks. Legacy unbound passes cannot complete missions; remote PostgreSQL evidence certification remains required. Verified by `api-e2e.test.ts`, `memory-and-missions.test.ts`, and `part18-production-integrity.test.ts` | `TESTED` |
| `RTM-022` | WP-4B | Commercial Order-to-Entitlement & Verified Financial P&L Ledger | `apps/api/src/modules/commerce/commerce-ledger.ts`, `supabase/migrations/20261218000002_projects_missions_memory_commerce.sql` | `apps/api/test/commerce-ledger.test.ts` (2 passed) | `VERIFIED` |
| `RTM-023` | WP-4C | Canonical Provider Adapter Framework & Model Gateway routing policy | `apps/api/src/modules/providers/model-gateway.ts` | `apps/api/test/model-gateway.test.ts` (1 passed) | `VERIFIED` |
| `RTM-024` | WP-5A | Next.js Owner Web Application (`apps/web`) with Trinity design system & 5 destinations | `apps/web/src/components/OwnerConsole.tsx`, `apps/web/src/lib/api-client.ts` | `next build` PASS + `tsc --noEmit` PASS | `VERIFIED` |
| `RTM-025` | WP-5B | TRI Native Android Application (`apps/android`, Kotlin + Jetpack Compose) | `apps/android/app/src/main/java/studio/trinityai/tri/` | Source implemented; APK build requires JDK 17 + Android SDK | `IMPLEMENTED_SDK_PENDING` |
| `RTM-026` | WP-5C | Python 3.12 / FastAPI Persistent Worker, PostgreSQL/Supabase Pool, NEXUS Runtime, Outbox Drain, Audit Logger & Governed Hermes Adapter | `services/python-worker/src/triapp_worker/`, `services/python-worker/tests/test_worker.py` | `pytest -q` (12/12 passed) | `VERIFIED` |
| `RTM-027` | WP-3B | Live Supabase `triapp` isolated schema (22 tables, 22 RLS policies, `updated_at` triggers, 0 security advisor findings) | `supabase/migrations/20261218000003_triapp_isolated_schema.sql`, `20261218000004_triapp_governance_and_rls.sql` | Live Supabase MCP `list_tables`, `get_advisors`, and role-impersonation RLS SQL test | `LIVE_VERIFIED` |
| `RTM-028` | CI | Root test command builds the shared contracts workspace before Vitest, so a clean checkout does not depend on prior build artifacts | `package.json` | `npm test -- --reporter=dot`: 56 suites / 166 tests after fresh dependency install | `LOCAL_VERIFIED` |
| `RTM-029` | Part IV | A completed optimizer execution remains observable when optional cache persistence fails | `apps/api/src/http/optimizer-routes.ts`, `apps/api/src/app.ts` | `master-directive-revenue-apex.test.ts` asserts successful result, warning code, and one provider execution | `LOCAL_VERIFIED` |

## Independent audit remediation candidate (2026-12-19)

This supplemental register supersedes earlier completion assertions where the independent audit found defects. Detailed finding-to-source mapping and outstanding acceptance criteria are in [Audit remediation status](AUDIT_REMEDIATION_STATUS.md).

| Finding | Implemented source or regression evidence | Verification status |
|---|---|---|
| F01/F02/F12 | Commerce ledger, Stripe HTTP adapter, checkout route, signed webhook tests | Local synthetic provider regression; live payment/settlement/refund commissioning required |
| F03/F04 | Android API client, native server session check and biometric prompt, Android CI job | Source correction; Android build/device verification outstanding |
| F05/F06/F07/F14 | Worker service authorization, NEXUS APEX lease, free-only model gateway, SENTINEL plan validation | Local regression; actual reasoning provider and end-to-end execution commissioning outstanding |
| F08 | Asset payload migration, bounded binary persistence, authenticated content endpoint | Local regression; creative generation and video pipeline outstanding |
| F11 | Monthly UTC financial period and historical-profit regression | Local regression |
| F09/F10/F13/F15 | Original audit acceptance criteria | Open |
| F16/F17 | Added tests/CI/config; actual build, restore and external integration evidence required | Partial; no release certification |

| GHL follow-on F01/F08/F09/F13 | Existing REST adapter, bound discovery, explicit owner media dispatch, read-after-write evidence, false-claim rejection | Synthetic provider regression; actual account credential, format/channel testing, reconciliation, more inventory types and GHL UI funnel activation outstanding |

### Launch remediation candidate (2026-12-19)
| Requirement | Implementation / verification | State |
|---|---|---|
| Global prepaid ceiling under PostgreSQL concurrency | financial-governor; deploy/sandbox/finance-smoke.ts | PARTIAL; sandbox CI pending |
| No false Hermes completion | Python worker /v1/hermes/execute; regression test | PARTIAL; real upstream BLOCKED |
| Worker endpoint protection | WorkerConfig and authentication middleware; regression test | PARTIAL; live service commissioning pending |
| Production configuration vs live evidence | scripts/commission-verify.mjs exits nonzero if missing | PARTIAL; live adapters not verified |
| Isolated acceptance environment | npm run sandbox:certify; no provider credentials | PARTIAL; CI pending |

| CI 84 regression remediation | Explicit exit-code and configuration checks, internal Docker health checks, wallet exposure and duplicate dispatch regressions | PARTIAL; new CI pending |

| Verified actual provider charges | HTTP adapters require valid nonnegative integer cost headers; regression fixtures cover missing and invalid values | PARTIAL; live provider evidence pending |

### Part IV reconciliation checkpoint
- Sections 3, 13, 14, 17, 19, 27, 28, 31: combined PR #1 and #5 candidate, 151 local TypeScript and 25 Python tests passed; verified Git bundle on genuine history. Isolated PostgreSQL Docker run, Android device and live provider commissioning still required.


## Neokens V2 optimizer — 2026-12-19
Implemented candidate: authenticated catalogue, reviewed tariff gates, deterministic tier selection, budget-aware output limits, scoped exact cache, owner-only API, reservation/replay controls and synthetic regression tests. Status PARTIAL: CI, backup verification, authenticated wallet/receipt contract, agent/UI integration and production commissioning are not verified.


## OmniRoute free-first candidate — 2026-12-19
Implemented dedicated container installation, authenticated model discovery, reviewed hard-zero-overage policy, free-first canonical selection, owner API, durable admission/replay quotas, explicit paid fallback and regression tests. CI / live container / upstream quota and billing / production migration verification pending. No spend or deployment.

### Part IV integrated review candidate
| Sections | Evidence | Readiness |
|---|---|---|
| 2, 6, 8, 13, 15 | `part4-governed-discovery.test.ts` (scoped MCP, verified NEXUS/SENTINEL receipts, role denial, trace project scope); additive MCP scope migration 000100 | Implemented/tested; external MCP invocation & live RLS pending |
| 3, 5, 19 | `omniroute-free-first.test.ts`, `master-directive-revenue-apex.test.ts`, `financial.test.ts`, `model-gateway.test.ts` | Reviewed-model admission, explicit private workspace opt-in, zero-cost APEX receipt; live commissioning blocked |
| 14, 27, 28, 30, 31 | `nexus.test.ts`, Python worker suite, isolated Docker sandbox definition, real local git bundle restore | Paid stale lease blocked, ambiguous cost held; Docker/mobile/database recovery gates pending |
| 1–34 | `docs/operations/PART_IV_RECONCILIATION_AUDIT_20261219.md` | 166 TypeScript tests, 25 Python worker tests, static 88-table parity, no verified live commercial journey; section and journey-specific gaps disclosed |

## Part 20 — Operational intelligence increment (2026-12-19)
| Requirement | Canonical implementation | Evidence | Status |
|---|---|---|---|
| P20-02/03 graph and capability discovery | CapabilityStoreService, operational-graph.ts | Scoped HTTP regression, graph relation integrity, explicit unverified catalogue/tool states | LOCAL_TESTED_PARTIAL |
| P20-04/06 dependency compiler | POST /v1/capabilities/plan-preview | Admin scope, registered identity, missing/duplicate/cyclic dependencies, cost validation, zero job creation | LOCAL_TESTED_ADVISORY_ONLY |
| P20-42/44 capability explanation | JARVIS command router, Owner Console | Spanish query HTTP regression; web production build | LOCAL_TESTED_PARTIAL |
| P20-01/52–55 operational truth & closure | PART20_OPERATIONAL_INTELLIGENCE.md | Section-level gap register; integrity scan; no live certification | PENDING_EXTERNAL_AND_IMPLEMENTATION |

### Part 20 continuation — 2026-12-20
| Requirement | Canonical implementation | Evidence | Status |
|---|---|---|---|
| P20-04/06/16/20 scoped operational missions | GovernedExecutionProtocol.runOperationalChecks, NEXUS verification receipts, plan-preview | Owner/tenant denial, dependency halt, independent execution, replay, tampered evidence regression | LOCAL_TESTED_PARTIAL |
| P20-03/36/42/43/44 | Immutable registry metadata, temporal context compiler, JARVIS diagnostic command, existing Owner Console | Override denial, context budget and invalid timestamp regression, bilingual and web-client acceptance | LOCAL_TESTED_PARTIAL |

| `RTM-030` | Part VI follow-up | Independent SENTINEL artifact inspection and current-inspection mission release gate | `apps/api/src/http/routes.ts`, `apps/api/src/modules/missions/mission-engine.ts` | Producer-asserted pass rejected; independent artifact hash and prohibited-claim detection verified; failed latest reinspection blocks completion | `SANDBOX_VERIFIED` |

| P0-02 | PR #7 integrated into Part 20 | 56 local suites / 174 tests; producer-asserted result rejected; latest inspection checked under mission transaction | LOCAL_TESTED_PARTIAL |


### Milestone 56 — commercial hardening verification

| Requirement | Existing implementation enhanced | Test evidence | Status |
|---|---|---|---|
| Signed settled-payment boundary | `commerce/commerce-ledger.ts` | `v5-profit-hardening.test.ts`: unpaid, wrong currency, mismatched amount, async success and replay | LOCAL_TESTED; live processor commissioning pending |
| Aggregate budget and workspace recovery | `financial/financial-governor.ts`, `http/routes.ts` | scoped stale recovery + existing SQLite concurrency tests | LOCAL_TESTED; multi-connection PostgreSQL verification pending |
| Emergency halt and recurring cadence | `workflows/autonomous-scheduler.ts`, `skills/skill-factory.ts`, `workers/render-cron-dispatcher.ts` | global/workspace pause, 15-minute and weekly timezone cadence | LOCAL_TESTED |
| Accurate monthly milestones | `wealth/wealth-expansion-service.ts`, owner console | prior month/current month/future ledger boundary regression | LOCAL_TESTED; provider settlement/cost completeness pending |

| P0-01/03/07, P1-19 | PR #11 reconciled; capture readback, scoped recovery, halt and monthly profit regressions | 57 suites / 179 tests, build, typecheck, guards; production concurrency and live settlement pending | LOCAL_TESTED_PARTIAL |


| `RTM-GHL-01` | Commercial | Read-only live inventory and explicit account/drift guard | `apps/api/src/modules/integrations/ghl-commercial-audit.ts`, `scripts/ghl-commercial-audit.ts` | Four fixture tests; connector inventory independently read | `SANDBOX_VERIFIED` |
| `RTM-GHL-02` | Commercial | Paid access binds order to same customer and workspace | `unified-commercial-os.ts`, `part2-unified-commercial-journeys.test.ts` | HTTP regression: another customer's verified order rejected with 403 | `SANDBOX_VERIFIED` |
| `RTM-GHL-03` | Commercial | Repeatable no-network commercial suite | `npm run sandbox:commercial` | 3 files, 7 tests passed; no live payment or delivery | `SANDBOX_VERIFIED` |
| `RTM-GHL-04` | Commercial | Signed mapped CRM intake, receipt/outbox replay and version guards | `webhook-gateway.ts`, `ghl-sync-registry.ts`, `ghl-webhook-reconciliation.test.ts` | Synthetic signature, replay, location and mapping tests | `SANDBOX_VERIFIED` |
| `RTM-GHL-05` | Commercial | Trusted credentialed CRM readback, negative consent, no payment authorization | `ghl-reconciliation.ts`, `scripts/ghl-reconcile.ts` | Mocked provider readback; live operator binding pending | `SANDBOX_VERIFIED` |
| `RTM-GHL-06` | Commercial | Owner-defined core catalog price reconciliation | `ghl-commercial-audit.ts`, `ghl-commercial-inventory.test.ts` | Exact amount, duplicate, incomplete and foreign account checks | `SANDBOX_VERIFIED` |

| P0-06/P1-14 | PR #9 merged with existing GHL publishing/readback; binding checks, signed receipts, identity/version, customer payment isolation | 59 suites / 188 tests; actual GHL account, event consumer and live settlement remain uncommissioned | LOCAL_TESTED_PARTIAL |
| P0-09 | Android setup-android package override | Upstream v3 action metadata identifies obsolete default "tools"; CI must re-run actual Android compilation/lint/tests | SOURCE_FIXED_UNVERIFIED |

| `RTM-APEX-PLAN-01` | P0-05 | Mission-bound zero-cost advisory planning and verified owner review | `POST /v1/missions/plan`, `GET /v1/apex/plans`, `mission-engine.ts`, existing NEXUS worker, web console and Android TRI | `apex-mission-wiring.test.ts`, worker receipt test; remote Android and production provider commissioning pending | `TESTED` |

| P1 social publication / PR #4 | Canonical Cinema approval restored alongside GHL transport | Exact-payload owner approval, modified replay denial, persisted caption tamper rejection, campaign status spoofing denial in Cinema HTTP/service regressions | LOCAL_TESTED; live publication not commissioned |
| P0 release/commissioning | Separate credential-free PR CI and restricted manual main-only configuration verifier | Commissioning boundary test plus existing 25-setting success/failure and prepaid-ceiling fixtures; Render auto-deploy off validation | LOCAL_TESTED; protected environment setup and live acceptance pending |
| F13 / PR #4/#5 GHL discovery | Canonical owner-bound resource pages and first-page aggregate summary | GHL live-evidence + commercial inventory suite: selected pages, workspace denial, invalid pagination, missing counts, duplicate/foreign/failure receipts; no live calls | LOCAL_TESTED; provider scope and live readback require commissioning |
| P0 governed execution / NEXUS | Persisted execution identity, reserved queue ownership and current independent receipts | `execution-protocol.test.ts`, `nexus.test.ts`: altered replay denial, queue exclusion, cancelled lease protection, unreserved spend and inspection invalidation | LOCAL_TESTED; legacy pending jobs need reconciliation |
| P0 autonomous scheduling / Python cost evidence | Verified success accounting, competing-runner deferral and bounded replay; actual-cost and same-worker lease checks | `v5-profit-hardening.test.ts`, `render-native-resilience.test.ts`, `test_worker.py` | LOCAL_TESTED; live concurrency and provider reconciliation pending |
| P0 FINANCE / NEXUS atomic terminal state | Job CAS, reservation settlement/release and completion/cancellation outbox share a transaction; caught executor exception retains uncertain hold | `nexus.test.ts`, `execution-protocol.test.ts`: injected outbox errors roll back job and finance together, successful retry, caught execution failure replay denied | LOCAL_TESTED; fresh PostgreSQL CI and hard crash/side-effect reconciliation pending |
| P0 hard-crash governed execution | Expired protocol leases retire with reconciliation event; linked reserves retained; ambiguous scheduled occurrence not skipped or consumed | `nexus.test.ts`, `v5-profit-hardening.test.ts`: stale worker/replay denied, two independent events, repeated recovery no-op, missed-run preservation | LOCAL_TESTED; generic replay safety and operator reconciliation remain open |
| P0 FINANCE / PR #2 optimizer | Atomic paid dispatch/reserve and complete/settle, ambiguity on failed provider or settlement, linked hold protection | `omniroute-free-first.test.ts`: no orphan admission, over-reserve/timeout denial, retained hold, retry protection | LOCAL_TESTED; live provider and missing operator reconciliation pending |
