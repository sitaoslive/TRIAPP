# Requirements Traceability Matrix (RTM)

| Req ID | Phase / WP | Requirement | Architectural Artifact / Code Path | Verification Evidence | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `RTM-001` | Phase 0 | Read-only audit of existing authorized infrastructure without overwriting resources | `docs/INFRASTRUCTURE_PRESERVATION_INVENTORY.md` | Live GitHub & Cloudflare MCP reads + read-only local artifact catalog | `VERIFIED` |
| `RTM-002` | Phase 0 | Private Git repository with independent verified backup procedure | `sitaoslive/TRIAPP`, `scripts/backup-repo.mjs`, `docs/BACKUP_AND_RECOVERY.md` | `npm run backup:verify` + `git bundle verify` | `VERIFIED` |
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
| `RTM-021` | WP-4A | Scoped Organizational Memory, Universal Project & APEX Mission Engine, SENTINEL verifier | `apps/api/src/modules/memory/memory-service.ts`, `apps/api/src/modules/missions/mission-engine.ts`, `supabase/migrations/20261218000002_projects_missions_memory_commerce.sql` | `apps/api/test/memory-and-missions.test.ts` (2 passed) | `VERIFIED` |
| `RTM-022` | WP-4B | Commercial Order-to-Entitlement & Verified Financial P&L Ledger | `apps/api/src/modules/commerce/commerce-ledger.ts`, `supabase/migrations/20261218000002_projects_missions_memory_commerce.sql` | `apps/api/test/commerce-ledger.test.ts` (2 passed) | `VERIFIED` |
| `RTM-023` | WP-4C | Canonical Provider Adapter Framework & Model Gateway routing policy | `apps/api/src/modules/providers/model-gateway.ts` | `apps/api/test/model-gateway.test.ts` (1 passed) | `VERIFIED` |
| `RTM-024` | WP-5A | Next.js Owner Web Application (`apps/web`) with Trinity design system & 5 destinations | `apps/web/src/components/OwnerConsole.tsx`, `apps/web/src/lib/api-client.ts` | `next build` PASS + `tsc --noEmit` PASS | `VERIFIED` |
| `RTM-025` | WP-5B | TRI Native Android Application (`apps/android`, Kotlin + Jetpack Compose) | `apps/android/app/src/main/java/studio/trinityai/tri/` | Source implemented; APK build requires JDK 17 + Android SDK | `IMPLEMENTED_SDK_PENDING` |
| `RTM-026` | WP-5C | Python 3.12 / FastAPI Persistent Worker, PostgreSQL/Supabase Pool, NEXUS Runtime, Outbox Drain, Audit Logger & Governed Hermes Adapter | `services/python-worker/src/triapp_worker/`, `services/python-worker/tests/test_worker.py` | `pytest -q` (12/12 passed) | `VERIFIED` |
| `RTM-027` | WP-3B | Live Supabase `triapp` isolated schema (22 tables, 22 RLS policies, `updated_at` triggers, 0 security advisor findings) | `supabase/migrations/20261218000003_triapp_isolated_schema.sql`, `20261218000004_triapp_governance_and_rls.sql` | Live Supabase MCP `list_tables`, `get_advisors`, and role-impersonation RLS SQL test | `LIVE_VERIFIED` |
| `RTM-028` | REM-20261220 | TRINITY OMNI audit remediation: 6 P0 + P1/P2/P3 code-side, fail-closed external adapters | branch `trinity-omni/full-remediation-20261220` (see Milestone 56) | Vitest + pytest + guards/build/typecheck/coverage in sandbox | `SANDBOX_VERIFIED_CODE_ONLY` |

Phase-2 evidence: phase2-agents/security/ops/db/e2e/android-static tests; scripts/env-manifest.json + check-env-manifest.mjs; scripts/phase2-db-schema-check.mjs --strict; docs/DEPLOYMENT_RUNBOOK.md; supabase/PHASE2_DB_RUNBOOK.md.
| `RTM-029` | PHASE3-A | Agent runtime/APEX/Hermes/ModelGateway/approvals residual closure (A-005,B-001,B-002,B-004,B-005,C-008) | `apps/api/src/modules/agents/`, `apex/`, `hermes/`, `providers/`, `tools/`, `apps/api/src/http/routes.ts`, `apps/api/src/app.ts` | `apps/api/test/phase3-a-agents-apex-hermes.test.ts` (6 synthetic tests) + full Vitest | `SANDBOX_VERIFIED_CODE_ONLY` |

| Revenue Engine + QUANT (2026-12-20) | modules/revenue-engine, modules/quant, /v1/revenue/*, /v1/quant/*, migration 20261222000000 | Sandbox verified (381 Vitest, 30 Python, PG19 RLS) | Live: awaiting credentials/owner; production NO-GO |
| QUANT full spec + Carm1ne6 + Qwen4 (2026-12-20) | modules/quant/{division,data-layer,brokers,strategy-spec,research,strategy-lab,certification,performance,portfolio,sentinel-controls,oms,orchestration,persistence,upstream,quant-desk}, modules/providers/{qwen4,model-routing}, /v1/quant/{upstream,brokers,desk,division,command/map}, /v1/model-gateway/qwen4, docs/operations/{QUANT_OSS_EVALUATION,QUANT_SBOM,QUANT_CARM1NE6_INTEGRATION,QWEN4_OMNIROUTE}.md | Sandbox verified (new quant/qwen4/route tests + full suite; see QUANT_FULL_SPEC_REPORT.md) | Live: awaiting credentials/owner; Qwen4 awaiting pinned revision + authorized endpoint + capability tests; production NO-GO |
| Business Growth §§1-46 (2026-12-20) | modules/growth/*, /v1/growth/{status,upstreams,pilots,command/map}, docs/operations/GROWTH_UPSTREAM_AUDIT.md | Sandbox verified (growth tests + pilots A-F + full suite) | Sellbird awaiting license review; outbound/publication/spend awaiting owner; production NO-GO |
| TRINITY VENTURES §§1-55 (2026-12-22) | modules/ventures/*, /v1/ventures/{status,upstreams,services,schedules,pilots,command/map}, docs/operations/VENTURES.md | Sandbox verified (ventures tests + pilots A-F + full suite) | AltoRank/Sellbird awaiting license review; ACA/DataForSEO/GSC awaiting credentials; outbound/publication/spend awaiting owner; production NO-GO |
| License decisions + credential commissioning (2026-12-22) | modules/ventures/{license-decisions,commissioning}.ts, /v1/ventures/{license-decisions,commissioning}, docs/operations/{LICENSE_DECISIONS,CREDENTIAL_COMMISSIONING}.md | Sandbox verified (ventures-license-credentials tests + full suite) | Owner signed 2026-12-22 AltoRank/Sellbird approved_independent, ACA subscriber/FSL-internal (counsel review still required); ACA/DataForSEO/GSC credentials not yet stored; counsel review before commercial launch; production NO-GO |

| Contabo staging SSH verification (2026-12-22) | `.github/workflows/contabo-verify.yml` | YAML and Bash syntax; isolated repository guards; five simulated SSH success/failure checks | Sandbox verified workflow only; full PR CI, backup evidence and remote GitHub-to-VPS verification pending; production NO-GO |

| Contabo automated verification trigger (2026-12-22) | `.github/workflows/contabo-verify.yml` | PR #38 CI passed; narrow main push path trigger checked in isolation | Follow-up CI and live verification pending; no deployment |
| TRI executive intelligence (2026-12-22) | `TriIntelligence.tsx`, `tri-intelligence.ts`, canonical Jarvis route, internal outbox consumer, persistent goal/memory/approval APIs | Targeted local API/client regressions and static integrity checks; see `docs/operations/TRI_EXECUTIVE_INTELLIGENCE.md` | First integration increment only; live model/voice/device, worker and autonomous engineering commissioning pending; production NO-GO |

---

## Blueprint closure extension (2026-12-22, Partition D)

Source: `TRIAPP_OMNI_Master_Audit_and_Autonomous_Revenue_Blueprint.md` rev. 2026-12-22
(§2 truth states, §5 P0-01..P1-15, §6, §15, §19, §22 49 rows, §23), mapped against
this checkout at base `9d577e9` (branch `trinity-omni/blueprint-closure-20261222`).
This section extends RTM-001..029 above; it does not replace them. Historical
`VERIFIED` labels above predate the §2 state vocabulary and must be read as
sandbox/code evidence unless a row explicitly says `LIVE_VERIFIED` (only RTM-027,
for the then-current 22-table schema — not today's 119-table source schema).

### Measured counts at 9d577e9 (reproduce, do not quote from memory)

| Metric | Value | How measured |
|---|---:|---|
| Tracked files | 500 | `git ls-files \| wc -l` |
| HTTP routes | 325 | `node scripts/integrity-engine.mjs` → `routes:325` |
| DB tables in source | 119 | same → `dbTables:119` (source, **not** live DB size) |
| Graph nodes / edges / cycles / fitness violations | 174 / 634 / 0 / 0 | same |
| Env variables (integrity-scanner scope) | 147 | same → `envVariables:147` |
| Env manifest variables (manifest scope) | 171 | `docs/operations/COUNTS.generated.json` (stamp `dd2a9d1`; numbers re-verified equal at `9d577e9`, stamp itself is stale) |
| Migrations | 29 | `ls supabase/migrations/*.sql \| wc -l` |
| TS test files | 99 (94 api + 4 web + 1 contracts) | `git ls-files \| grep -E '\.test\.tsx?$'` |
| Python test files | 3 | `services/python-worker/tests/test_*.py` |
| Android tracked files / JVM test files | 24 / 3 | `git ls-files apps/android` |

The 147 vs 171 env counts are different counting scopes (scanner-discovered vs
manifest-declared), reconciling blueprint §1's 141-vs-165 note; neither is a count
of connected providers. Live/revenue state for every row below: **production
NO-GO, `autoDeploy: false`, verified revenue USD 0** unless a row says otherwise.
No row below is `REVENUE_VERIFIED`; none is `LIVE_VERIFIED` at this SHA.

Status vocabulary (§2): `IDEA` / `SPECIFIED` / `CODE_OBSERVED` / `INTEGRATED` /
`SANDBOX_VERIFIED` / `LIVE_VERIFIED` / `REVENUE_VERIFIED` / `BLOCKED` / `UNKNOWN`.
Where code is sandbox-verified but live commissioning is blocked, status is
`SANDBOX_VERIFIED` and the owner-action column carries the live blocker.

### §22 traceability — 49 rows

Paths are relative to `apps/api/src/modules/` unless stated. Test files are under
`apps/api/test/` unless stated. "Owner action" = the next human/owner gate; `—`
means no owner action is the current blocker (engineering work remains).

| # | Requirement (§22) | Module / API / UI | Test evidence | Status | Owner action |
|---:|---|---|---|---|---|
| 1 | Constitution, goals, budget | `AGENTS.md`; `financial/financial-governor.ts`; `control/emergency-controls.ts`; `governance/` | `financial.test.ts`, `tool-gateway-and-controls.test.ts` | SANDBOX_VERIFIED | Confirm USD 5/day prepaid-only remains the ceiling (not spend permission) |
| 2 | Repository reconciliation | This matrix; `docs/OLD_PR_SEMANTIC_REVIEW_20261222.md`; `scripts/integrity-engine.mjs` | `architecture-fitness.test.ts`, `cross-layer-wiring-audit.test.ts` | CODE_OBSERVED | Approve closing superseded PRs after review (none closed by this partition) |
| 3 | Core API and contracts | `apps/api/src/http/routes.ts` (325 routes); `packages/contracts/` | `contract-compatibility.test.ts`, `api-e2e.test.ts`, `packages/contracts/test/contracts.test.ts` | SANDBOX_VERIFIED | — (generated OpenAPI/client still SPECIFIED, see row 47) |
| 4 | Supabase data and RLS | `supabase/migrations/` (29); `apps/api/src/db/` | `database-schema-parity.test.ts`, `phase2-db-schema-check.test.ts` | SANDBOX_VERIFIED | Authorize isolated staging project; live schema parity at 119 tables unverified |
| 5 | APEX executive intelligence | `apex/apex-executive-engine.ts`; `intelligence/goal-and-autonomy-engine.ts`; `/v1/apex/*` | `phase3-a-agents-apex-hermes.test.ts`, `apex-omni-12-acceptance.test.ts` | SANDBOX_VERIFIED | — |
| 6 | TRINITY personal intelligence / Jarvis | `jarvis/command-router.ts`; `voice/`; `proactive/` | `prompt03-voice-proactive-capabilities.test.ts` | CODE_OBSERVED | Consent + scoped OAuth before any personal calendar/email/files access |
| 7 | HERMES multi-turn | `hermes/hermes-session-service.ts`, `hermes-router.ts`; `/v1/hermes/*` | `hermes.test.ts`, `phase3-a-agents-apex-hermes.test.ts` | SANDBOX_VERIFIED | — (upstream Hermes parity UNKNOWN, P1-13) |
| 8 | NEXUS execution | `nexus/nexus-orchestrator.ts`, `worker-runtime.ts`; `events/outbox-service.ts`; `workflows/` | `nexus.test.ts`, `events.test.ts`, `remediation-b-runtime.test.ts` | SANDBOX_VERIFIED | — |
| 9 | SENTINEL independent QA | `missions/mission-engine.ts`; `protocol/`; `integrity/`; `growth/sentinel-qa.ts`; `/v1/sentinel/*` | `memory-and-missions.test.ts`, `part06-integrity-engine.test.ts` | SANDBOX_VERIFIED | Human taste calibration for creative QA (P0-07) |
| 10 | Agent Workforce / Sapper/Ruflo/Agency | `agents/`; `agent-manager/`; `growth/workforce.ts`, `upstreams.ts` | `phase2-agents.test.ts`, `growth-workforce-knowledge.test.ts`, `part05-agent-manager.test.ts` | SANDBOX_VERIFIED | — (no duplicate swarm runtime; Ruflo/Agency parity UNKNOWN) |
| 11 | Skill discovery / Seed Skill / Vercel | `skills/skill-factory.ts`, `skill-registry.ts`; `skills/` (9 packs); `/v1/skill-factory/*` | `skill-factory-e2e.test.ts` | SANDBOX_VERIFIED | Approve any upstream skill import (pin + rights audit first) |
| 12 | Memory / knowledge / founder intelligence | `memory/memory-service.ts`; `knowledge/document-ingestion.ts`; `intelligence/context-compiler.ts` | `memory-and-missions.test.ts`, `prompt03-intelligence.test.ts` | SANDBOX_VERIFIED | Consent/deletion policy for personal scopes |
| 13 | OmniRoute, NeoKens, Qwen, token optimizer/Ponytail | `providers/model-gateway.ts`, `model-routing.ts`, `qwen4.ts`, `http-adapters.ts`; `agent-manager/semantic-cache.ts` | `model-gateway.test.ts`, `qwen4-omniroute.test.ts`, `provider-http-adapters-resilience.test.ts` | SANDBOX_VERIFIED | Credentials + pinned Qwen4 revision + capability probes (P0-11); PR #13 Trinity OMNI marketplace/governed engineering skills merged upstream 2026-12-22 (`23807a6`), actual Claude CLI validation still outstanding |
| 14 | Agent Reach and tool/MCP integration | `tools/tool-gateway.ts`; `mcp/mcp-registry.ts`; `security/untrusted-content.ts`, `outbound-url.ts` | `tool-gateway-and-controls.test.ts`, `phase2-security.test.ts` | CODE_OBSERVED | Approve each external source/adapter scope |
| 15 | Creative Studio / Cinema / media router | `cinema/cinema-service.ts`, `creative-studio.ts`, `providers.ts`, `brand-tokens.ts`; `/v1/cinema/*` | `part04-cinema.test.ts`, `remediation-c-commercial-creative.test.ts` | CODE_OBSERVED | Approve paid generation budget before any paid render (P0-07) |
| 16 | Original YouTube/Trinity Viral | `youtube/youtube-business-engine.ts`, `youtube-api-adapter.ts`; `/v1/youtube/*` | `external-integrations-adapters.test.ts` | CODE_OBSERVED | YouTube OAuth + channel ownership; first-pilot approval |
| 17 | GHL commerce and Social Planner | `integrations/ghl-adapter.ts`, `ghl-sync-registry.ts`; `/v1/ghl/*`, `/v1/funnels/*` | `remediation-c-integrations.test.ts`, `commercial-sandbox-9-scenarios.test.ts` | BLOCKED | PR #33 in flight (trusted signed webhook/readback); then live single-location proof |
| 18 | Acquisition (ACA, Sellbird, OpenOutreach) | `ventures/acquisition.ts`, `commissioning.ts`; `growth/sales.ts`, `compliance.ts`; `revenue/acquisition-factory.ts` | `ventures-acquisition.test.ts`, `growth-sales-compliance.test.ts`, `client-acquisition-factory.test.ts` | SANDBOX_VERIFIED | ACA/DataForSEO/GSC credentials; outbound stays disabled until explicit approval |
| 19 | Growth / Marketing Skills / AltoRank / UltraSales | `growth/marketing.ts`, `knowledge.ts`; `ventures/seo.ts`; `/v1/growth/*` | `growth-marketing.test.ts`, `growth-upstreams.test.ts`, `ventures-seo.test.ts` | SANDBOX_VERIFIED | Counsel review of signed license decisions before commercial launch |
| 20 | Ventures / ReverseBusiness | `ventures/discovery.ts`, `pilots.ts`, `finance-ops.ts`; `/v1/ventures/*` | `ventures-discovery.test.ts`, `ventures-finance-ops.test.ts`, `ventures-routes.test.ts` | SANDBOX_VERIFIED | Approve any venture launch; no competitor cloning |
| 21 | Digital Revenue Engine | `revenue-engine/` (registry, scoring, IP, KDP, products, marketplaces, finance, pilots, unit-economics); `/v1/revenue/*` | `revenue-engine-business.test.ts`, `revenue-engine-products-finance.test.ts`, `revenue-engine-unit-economics.test.ts` | SANDBOX_VERIFIED | Choose first real offer/product for pilot |
| 22 | Press / Amazon KDP | `revenue-engine/kdp.ts`, `kdp-reports.ts` | `revenue-engine-kdp.test.ts` | CODE_OBSERVED | Owner-guided KDP upload; real printable PDFs + preflight first (P0-08) |
| 23 | Digital products / assets / templates / education | `revenue-engine/digital-products.ts`, `ip-assets.ts`; `assets/asset-service.ts`; `integrations/telegram-bot.ts` | `revenue-engine-products-finance.test.ts` | CODE_OBSERVED | Provide/approve actual product bytes + Telegram channel |
| 24 | Store and marketplace adapters / POD | `revenue-engine/marketplaces.ts`, `pilot-catalogue.ts`; `docs/operations/MARKETPLACE_CAPABILITY_MATRIX.md` | `revenue-engine-business.test.ts` | CODE_OBSERVED | Per-channel account, fees/policy approval; manual path where no API |
| 25 | Quant research / Carm1ne6 | `quant/` (28 files); `/v1/quant/*`; `docs/operations/QUANT_SBOM.md` | `quant-core.test.ts` + 9 further `quant-*.test.ts`, `quant-carm1ne6-integration.test.ts` | SANDBOX_VERIFIED | Paper-only; live trading requires explicit authorization + certification (not granted) |
| 26 | FINANCE and portfolio profitability | `financial/financial-governor.ts`; `commerce/commerce-ledger.ts`; `revenue/profit-engine.ts`; `revenue-engine/portfolio-finance.ts`, `unit-economics.ts` | `financial.test.ts`, `commerce-ledger.test.ts`, `revenue-engine-unit-economics.test.ts` | SANDBOX_VERIFIED | Confirm revenue-vs-profit target definition (§15); USD 0 baseline stands |
| 27 | Infrastructure / scheduler / workers | `render.yaml`; `workflows/autonomous-scheduler.ts`; `services/python-worker/`; `nexus/worker-runtime.ts` | `render-native-cloud-os.test.ts`, `services/python-worker/tests/` (3 files) | CODE_OBSERVED | ADR: Contabo vs current Render-native; single scheduler authority |
| 28 | Web HQ | `apps/web/` (`OwnerConsole.tsx`, api-client, action-registry) | `apps/web/test/` (4 files) | SANDBOX_VERIFIED | Browser owner acceptance on staging |
| 29 | Native TRI | `apps/android/` (24 tracked files, 3 JVM test files) | `phase2-android-static.test.ts` (static only); JVM tests not run in main CI | BLOCKED | PR #35 in flight (build/emulator); then physical Samsung S24 acceptance |
| 30 | Integration dependency graph | `integrity/integrity-engine.ts`; `scripts/integrity-engine.mjs`, `impact-analysis.mjs`; `docs/integrity/` | `part06-integrity-engine.test.ts`, `architecture-fitness.test.ts` | SANDBOX_VERIFIED | — |
| 31 | Observability and incident mgmt | `/v1/observability/*`; `docs/operations/OBSERVABILITY_AND_ALERTS.md`, `SLO.md`; `deploy/observability` | `part4-universal-platform-ops.test.ts`, `phase2-ops.test.ts` | CODE_OBSERVED | Live alert routing/incident owner on staging |
| 32 | Self-healing | `events/outbox-service.ts`; `nexus/` leases/retry; `control/emergency-controls.ts` | `remediation-b-runtime.test.ts`, `full-stack-e2e-chaos.test.ts` | SANDBOX_VERIFIED | — |
| 33 | Autonomous software factory | `platform/universal-platform-ops.ts`; CI `.github/workflows/ci.yml`; `scripts/ci-guards.mjs` | `part4-universal-platform-ops.test.ts`, `audit-coverage.test.ts` | CODE_OBSERVED | Branch protection + workflows permission for `ci.yml` updates |
| 34 | Business lifecycle | `revenue-engine/business-registry.ts`, `opportunity-scoring.ts`; `ventures/` lifecycle; `revenue/customer-journey.ts` | `revenue-engine-business.test.ts`, `ventures-discovery.test.ts` | SANDBOX_VERIFIED | First end-to-end commercial pilot (sale→support→profit) |
| 35 | Customer portal / onboarding | `commerce/unified-commercial-os.ts`; `/v1/customers/*` | `part2-unified-commercial-journeys.test.ts` | CODE_OBSERVED | Tenant-scoped customer acceptance with a real customer |
| 36 | Subscription and entitlement | `commerce/commerce-ledger.ts` (entitlement only after verified payment; refund/dispute revocation); `integrations/stripe-checkout.ts`, `telegram-bot.ts` | `commerce-ledger.test.ts`, `commercial-sandbox-9-scenarios.test.ts` | SANDBOX_VERIFIED | Stripe test-mode keys, then explicit bounded live pilot (P0-05) |
| 37 | Intellectual property asset management | `revenue-engine/ip-assets.ts` (provenance/license tiers); `assets/asset-service.ts` | `revenue-engine-products-finance.test.ts` | SANDBOX_VERIFIED | Rights evidence for each real asset before sale |
| 38 | YouTube analytics/monetization | `youtube/youtube-api-adapter.ts` | `external-integrations-adapters.test.ts` | SPECIFIED | Channel + OAuth + actual published video; no monetization promise |
| 39 | Accounting, taxes, multi-currency | `revenue-engine/portfolio-finance.ts` (integer minor units, currency-checked); `wealth/` | `revenue-engine-products-finance.test.ts`, `part3-wealth-expansion-os.test.ts` | CODE_OBSERVED | Legal/accounting review; FX/tax evidence policy |
| 40 | Voice, push, offline | `voice/voice-session-service.ts`; `push/push-token-service.ts`; Android widget/WorkManager/FCM service | `phase3-journey-session-push.test.ts`, `prompt03-voice-proactive-capabilities.test.ts` | CODE_OBSERVED | Firebase config + physical-device push/voice proof |
| 41 | AI benchmarking, simulation | `providers/model-routing.ts`; `learning/learning-engine.ts`; `intelligence/` | `qwen4-omniroute.test.ts`, `prompt03-intelligence.test.ts` | CODE_OBSERVED | Gold-set/taste calibration set from owner |
| 42 | Performance and scalability | `security/rate-limit-store.ts`; `agent-manager/cache-engine.ts`, `circuit-breaker.ts` | `security-and-concurrency.test.ts`, `provider-http-adapters-resilience.test.ts` | CODE_OBSERVED | Load/soak targets + staging to run them |
| 43 | Security and dependencies | `security/`; `scripts/ci-guards.mjs`; `docs/operations/QUANT_SBOM.md`, `LICENSE_DECISIONS.md`; `ventures/license-decisions.ts` | `phase2-security.test.ts`, `remediation-a-security-finance.test.ts`, `ventures-license-credentials.test.ts` | SANDBOX_VERIFIED | **P0-01 credential rotation (owner, blocked)**; counsel review |
| 44 | Safe deployment and recovery | `scripts/backup-repo.mjs`, `backup-db.mjs`, `restore-db.mjs`, `deploy-preflight.mjs`; `docs/BACKUP_AND_RECOVERY.md`, `DEPLOYMENT_RUNBOOK.md` | `phase2-ops-scripts.test.ts` | CODE_OBSERVED | Real backup-restore drill on staging; explicit GO before deploy |
| 45 | Requirements and acceptance | This matrix; `docs/IMPLEMENTATION_LEDGER.md`; `docs/RELEASE_DECISION_RECORD.md` | `audit-coverage.test.ts`, `exhaustive-wiring-and-functions.test.ts` | CODE_OBSERVED | Sign release decisions per §23 format |
| 46 | Privacy and customer trust | `security/pii-filter.ts`; `growth/compliance.ts` (consent/suppression); workspace isolation/RLS | `growth-sales-compliance.test.ts`, `workspaces.test.ts` | SANDBOX_VERIFIED | Consent/retention/deletion policy sign-off |
| 47 | API compatibility | `packages/contracts/`; `apps/api/src/http/routes.ts` | `contract-compatibility.test.ts`, `cross-layer-wiring-audit.test.ts` | CODE_OBSERVED | — (generated OpenAPI + typed clients still to build) |
| 48 | Consequential actions and spend | `tools/tool-gateway.ts`; `financial/financial-governor.ts`; `control/emergency-controls.ts`; `governance/` approvals | `tool-gateway-and-controls.test.ts`, `financial.test.ts`, `security-and-concurrency.test.ts` | SANDBOX_VERIFIED | Any spend/outbound still needs specific authorization |
| 49 | Commercial readiness and maintenance | `revenue-engine/pilot-catalogue.ts`; `ventures/pilots.ts`; `growth/pilots.ts` | `growth-sentinel-pilots.test.ts`, `ventures-*.test.ts` | BLOCKED | First real pilot + verified profit; revenue USD 0 today |

### §5 defects P0-01..P1-15

| ID | Finding (blueprint §5) | Where it stands at 9d577e9 | Status | Owner action |
|---|---|---|---|---|
| P0-01 | Historical credential exposure | Exposed values remain in git history (commit `e2e3b2b` per ledger/memory); rotation not confirmed done. No secret values reproduced here. | BLOCKED | **Owner rotates/revokes at each provider and confirms completion (never send values); audit usage; no history rewrite without permission** |
| P0-02 | CI hides missing Android/live acceptance | Main CI has no Android job; S24 (physical Samsung) / S25 (live Stripe/GHL/YouTube) skipped acceptance. PR #35 in flight adds Android build/emulator. | BLOCKED | Merge only on green CI; then physical-device + live round-trip evidence |
| P0-03 | GHL verification / ambiguous mutation | PR #33 in flight: signed native webhook, unique mapping, replay/outbox reconciliation, no blind POST retry. Not on main. | BLOCKED | Review/merge #33 on green CI; live readback after |
| P0-04 | Deployment not live | `autoDeploy: false`; staging schema/RLS/health/rollback unverified at 119-table source. | BLOCKED | Authorize staging; explicit production GO decision |
| P0-05 | Payments revenue not established | Sandbox: signed-event, amount/currency/status, replay, refund/dispute paths in `commerce-ledger.ts` + tests. No live settlement; revenue USD 0. | SANDBOX_VERIFIED | Stripe test-mode commissioning, then bounded live pilot approval |
| P0-06 | Budget/financial confidence | Governor + atomic reservations sandbox-verified; global multi-connection aggregate proof needs real PostgreSQL staging. Cap USD 5/day prepaid-only, no auto-top-up. | SANDBOX_VERIFIED | Staging DB for concurrency proof; confirm cap policy |
| P0-07 | Creative QA not premium certification | `cinema/creative-studio.ts` + `creative-qa.ts` code-observed; durable store, completed-video bytes/checksum and independent visual QA incomplete. | CODE_OBSERVED | Gold set + taste calibration; paid-render budget approval |
| P0-08 | KDP manifest ≠ finished product | `revenue-engine/kdp.ts` package is metadata/hash based; actual interior/cover PDF rendering + print preflight not proven. | CODE_OBSERVED | Approve a real title + proof order when PDFs exist |
| P0-09 | Android login/endpoint lifecycle | Main still accepts API URL/workspace at login; PR #35 in flight claims build-bound origin + workspace discovery. | BLOCKED | Merge #35 on green CI; Samsung acceptance |
| P0-10 | Agent/tool/scheduled-action integrity | Tool gateway, fail-closed handlers, halt controls sandbox-verified; full manifest→handler→artifact audit is ongoing (registry-audit work in parallel partitions). | SANDBOX_VERIFIED | — |
| P0-11 | Live connectors blocked | Adapters fail closed without credentials; ACA/DataForSEO/GSC commissioning gates exist (`ventures/commissioning.ts`), credentials not stored. | BLOCKED | Store minimum-scope credentials server-side; capability probes |
| P1-12 | One truth for customer/product data | See findings below. | CODE_OBSERVED | Approve canonical ID/consent policy |
| P1-13 | Upstream registries ≠ runtime parity | See findings below. Licenses signed 2026-12-22: AltoRank/Sellbird `approved_independent`, ACA subscriber/FSL-internal (counsel review still pending). | CODE_OBSERVED | Counsel review; approve any adapter activation |
| P1-14 | Creative differentiation/brand | Brand tokens + QA rubric code-observed; reference-aware art direction + human calibration not proven. | CODE_OBSERVED | Owner calibration sessions |
| P1-15 | Sustainable commercialization | `revenue-engine/unit-economics.ts` added this partition (contribution, break-even, payback, funnel algebra, stop-loss; explicit inputs, labeled actual/forecast/illustrative) + `revenue-engine-unit-economics.test.ts` (14 tests). Demand itself remains unproven; revenue USD 0. | SANDBOX_VERIFIED | Demand evidence + pricing/stop-loss sign-off per offer |

### P1-12 findings — canonical ID / consent / entitlement (documented, no code change this partition)

- **Entitlement truth is already single-sourced:** `commerce/commerce-ledger.ts`
  grants entitlement only after signature-verified, exact amount/currency/status
  payment evidence, is idempotent on `externalPaymentId`, and revokes on
  refund/dispute. Telegram access re-checks an `active` entitlement row. This is
  the canonical path; GHL status alone never grants access (row 17/36).
- **Customer identity is not yet canonical:** orders carry a free-text
  `customer_ref` (trimmed, no format/identity resolution), so the same customer
  can exist under multiple refs across GHL, Stripe and Telegram. No canonical
  customer ID, dedup/merge rule, or cross-system mapping table was found in
  `commerce/` at this SHA. Recommendation (needs owner policy + a code
  partition): canonical `customer_id` issued by TRIAPP, external IDs
  (GHL contact, Stripe customer, Telegram user) stored as mapped aliases with
  workspace scope and uniqueness constraints, `customer_ref` kept as display
  alias only.
- **Product/license IDs:** revenue-engine uses caller-supplied offer/SKU IDs
  (`unit-economics.ts` requires explicit `offerId`; digital-products license
  tiers carry IDs) but there is no enforced global product-ID registry shared
  with GHL/Stripe product IDs. Same alias-mapping recommendation as customers.
- **Consent:** consent/suppression logic exists in `growth/compliance.ts`,
  `growth/sales.ts` and Hermes suppression checks, and outbound is disabled by
  default; but consent state is not yet one canonical record consulted by every
  sender (GHL, email, Telegram, push). Recommendation: single consent ledger
  (subject, channel, purpose, source, timestamp, revocation) checked by the
  tool gateway before any outbound action.
- **Support/reporting:** business-specific reporting exists via
  `portfolio-finance.ts` attribution; support case identity follows the same
  `customer_ref` limitation above.

### P1-13 findings — upstream SBOM / license consistency (documented, no code change this partition)

- **Signed decisions (2026-12-22):** AltoRank + Sellbird `approved_independent`
  (independent implementation only; upstream AGPL code not vendored/hosted),
  ACA subscriber/FSL-internal (no competing resale). Recorded in
  `ventures/license-decisions.ts` (`SIGNED_LICENSE_DECISIONS`, approver owner,
  review-by 2027-06-22, `counselReviewed: false`) and
  `docs/operations/LICENSE_DECISIONS.md`. Sign-off is not counsel review.
- **SBOM coverage is per-domain, not global:** `docs/operations/QUANT_SBOM.md`
  (quant), growth SBOM section in `GROWTH_UPSTREAM_AUDIT.md`, ventures pins in
  `LICENSE_DECISIONS.md`/`VENTURES.md`. No single repo-wide SBOM generated from
  the lockfile was found; `QUANT_SBOM.md` itself notes regeneration from the
  lockfile is needed for a full SBOM. Recommendation: one generated SBOM
  (lockfile + upstream registry) with pinned SHA, license, disposition
  (adopted/independent/disabled) per upstream, refreshed in CI.
- **Consistency check:** upstream registries (`growth/upstreams.ts`,
  `ventures/license-decisions.ts`, `quant/upstream.ts`) agree on the
  audit-don't-vendor posture and disabled outbound/adapter modes; no upstream
  runtime parity is claimed anywhere (Hermes/Ruflo/Agency/OpenOutreach remain
  concept/registry level, `UNKNOWN` parity). ACA skills (27, MIT) vs ACA
  platform (FSL-1.1-ALv2) are recorded as separate entries — keep them separate
  in any future SBOM to avoid license conflation.
- **Pinning:** audited upstreams carry pinned SHAs in their audit docs;
  re-audit on pin change is policy, not yet CI-enforced.

### Stale-count reconciliation (2026-12-22)

Fixed this partition (see `docs/RELEASE_DECISION_RECORD.md` §5 for the list):
`docs/DEPLOYMENT_READINESS_REPORT.md` (89 routes / 53 tables → superseded banner
with measured 325/119 source counts), `apps/android/README.md` (login-session
persistence and device-token endpoint now exist; 3 JVM test files, not 2),
`README.md` (measured counts + NO-GO/USD 0 status). Historical ledger entries
(`docs/IMPLEMENTATION_LEDGER.md`) keep their dated numbers (53/64 tables etc.)
as history; they are not current claims.

Reconciliation addendum (2026-12-22, merging main `23807a6` into this branch):
main advanced past the measured base `9d577e9` with #40 TRI executive
conversation/voice/scoped goals (`9bdc952`, row above the blueprint extension)
and #13 Trinity OMNI marketplace/governed engineering skills (`23807a6` — no
longer merely a port candidate; see `docs/OLD_PR_SEMANTIC_REVIEW_20261222.md`).
Generated artifacts were regenerated at reconciliation, not hand-edited:
`docs/operations/COUNTS.generated.json` + `CERTIFICATION.generated.md` via
`node scripts/docs-truth.mjs --write` and `docs/contracts/route-manifest.json`
+ `openapi.json` via `node scripts/generate-route-manifest.mjs` (`--check`
clean). Main then advanced once more to `372f407` (#43 TRI continuous
learning/bounded autonomous engineering) and was merged in the same
reconciliation; final regenerated counts: 326 routes, 119 tables, 29
migrations, 101 API + 5 web + 2 contracts vitest files, 172 env-manifest
variables.
The measured-counts table above remains the dated `9d577e9` record.

| Dependabot actions group #17/#18/#19 (2026-12-22) | `.github/workflows/ci.yml` (EXCLUDED from auto-integration push, workflow permission) | YAML parse OK; lint:guards exit 0 | Sandbox verified on branch bf463f3; workflow file held out of integration PR pending workflows permission; production NO-GO |

| Dependabot python group #22 (2026-12-22) | `services/python-worker/pyproject.toml` | pytest 9.2.0, 30 passed, exit 0 | Sandbox verified; production NO-GO |

| Dependabot typescript subset #24/#25 (2026-12-22) | `package.json`, `package-lock.json`, `docs/operations/DEPENDENCY_GROUPS_20261222.md` | render/guards/integrity/build/typecheck exit 0; Vitest 99 files 1033 passed/2 skipped | Sandbox verified; #21 TS7 + #23 zod4 deferred (2 / 1346 typecheck errors); android deferred to PR #35; production NO-GO |


| Quality gates Layer 5 (2026-12-22) | vitest.config.ts thresholds, scripts/{sbom-generate,license-scan,secret-scan}.mjs, scripts/license-allowlist.json, docs/security/sbom.cdx.json, stryker.config.json, docs/operations/{QUALITY_GATES_20261222,MUTATION_TESTING}.md | Sandbox verified: coverage 88.88/89.29/74.77/88.88 (vitest 3.2.7 lockfile) vs floors 85/84/72/82; SBOM 295 components drift-check; license scan 124 prod/171 dev, strong copyleft prod 0, 15 allowlisted; secret scan 0 violations + self-test; suite 100 files 1038 passed/2 skipped | Mutation NOT YET RUN (config only, sequenced behind Layer 1 vitest 5); CI workflow wiring pending workflows permission; counsel confirmation of allowlist pending; production NO-GO |

| Lovable sanitized handoff pack §17 (2026-12-22) | docs/lovable-handoff/* (8 files, docs-only) | Route/token inspection at 23807a6 + secret scan + full suite (see ledger) | Owner review before any upload; nothing uploaded; production NO-GO |

| Upstream parity audit Layer 7 (2026-12-22) | modules/governance/upstream-parity.ts, docs/operations/UPSTREAM_PARITY_AUDIT_20261222.md | Sandbox verified (growth-upstreams parity tests + full suite; 14 pinned, 2 UNKNOWN, 3 adapter candidates, 0 enabled) | Skills Hub/UltraSales identity owner-pending; adapter designs await owner approval; production NO-GO |

Layer 2 old-PR gap-fill addendum (2026-12-22, branch
`trinity-omni/auto-old-pr-gapfill-20261222` from main `8856a58`):
`docs/OLD_PR_SEMANTIC_REVIEW_20261222.md` re-verified against actual PR
heads with exact per-PR disposition table; ported #1 symlink backup guard
(`scripts/backup-repo.mjs`, `backup-repo.test.ts`) and #11 Colombia
month-to-date monthly-profit milestones
(`old-pr-gapfill-monthly-profit.test.ts`). No PR closed; #2/#10/#15 remain
port-review, #42/#35 scope untouched. Production NO-GO.

## Layer 4 Web HQ addendum (2026-12-22, base 8856a58)

| Requirement | Evidence | State |
|---|---|---|
| §18 every Web HQ action maps to manifest method+path; unknown = feature-disabled | `apps/web/src/lib/contract-coverage.ts`, registry 128 actions / 120 HTTP refs / 118 manifest / 2 proven server health / 0 unknown; `apps/web/test/web-hq-contract-coverage.test.ts` | sandbox verified |
| §16/§18 no raw JSON as UX, no fake revenue/metrics, no disconnected actions | structured share table + gate labels; grep zero `JSON.stringify`/`<pre` in components+showroom; error paths throw | sandbox verified |
| §20 browser E2E owner journeys | Playwright absent (heavy download); deterministic mocked-transport owner-flow tests instead; exact setup command in ledger | partial |
| Production GO / live revenue | No deployment, publication, spend, or live verification in this layer | NO-GO, USD 0, live-verified 0% |

| Layer 8 creative/YouTube/KDP sandbox pipelines (2026-12-22) | modules/cinema/creative-sandbox.ts, modules/youtube/youtube-package.ts, modules/revenue-engine/kdp-sandbox.ts, docs/operations/CREATIVE_SANDBOX_PIPELINES_20261222.md | Sandbox verified (auto-creative-sandbox 13 tests + full suite; deterministic DRAFT/SYNTHETIC, fail-closed negatives) | Owner gates: taste gold set, paid generation budget, publishing/upload/KDP manual publish + proof; production NO-GO, revenue USD 0 |

### Layer 9 commercial pilot preparation (2026-12-22, blueprint §13-15)
| Requirement | Implementation | Tests | State | Owner gate |
|---|---|---|---|---|
| One-lane checkout-to-delivery, test mode only | `revenue-engine/commercial-pilot-harness.ts` reusing pilot-catalogue/stripeModeFromKey/unit-economics/types; commerce-ledger stays authoritative | `commercial-pilot-harness.test.ts` (20) | SANDBOX_VERIFIED | Product choice + price confirmation; Stripe test keys; GHL mapping; budget USD 0 default; explicit GO |
| Refund/support runbooks + stop-loss | `docs/operations/COMMERCIAL_PILOT_RUNBOOK_20261222.md` (draft templates, not sent) | n/a (doc) + harness refund/revocation tests | SANDBOX_VERIFIED (prep only) | Support channel + template/refund-authority approval |
| Unit-economics on USD 0 baseline | `pilotEconomicsScenario()` over `unit-economics.ts`, illustrative algebra labeled not-forecast | scenario + sensitivity + negative-contribution tests | SANDBOX_VERIFIED | Demand evidence; pricing/stop-loss sign-off |
Full suite at this layer: 109 vitest files, 1134 passed / 2 skipped.
Revenue USD 0; production NO-GO; live-verified 0%.

| Layer 10 infra prep (2026-12-22) | docs/adr/ADR-005-contabo-vs-render-runtime.md (PROPOSED); docs/operations/STAGING_COMMISSIONING_20261222.md; scripts/staging-preflight.mjs; evaluateSlo in apps/api/src/logging/observability.ts | infra-prep-10.test.ts; staging:preflight exit 0 local pass + BLOCKED list; backup:verify bundle ok, backup/drill fail-closed exits 1/2 | Sandbox verified preparation only; ADR decision, secret rotation, staging #3/#8, live Contabo run, monitoring all owner/live; production NO-GO |

### Agent Fabric (Layer 11, 2026-12-22)
| ID | Requirement | Implementation | Evidence | State |
|---|---|---|---|---|
| AF-1 | Mission queue, leases, stall/re-dispatch, blocked-park, evidence completion | agent-fabric MissionQueue | agent-fabric.test.ts | sandbox verified |
| AF-2 | Handoffs cannot widen authorization; SENTINEL fail-closed | validateHandoff, sentinelGate | agent-fabric.test.ts | sandbox verified |
| AF-3 | Scoped shared memory, supersession, sync cursor, forget/export | ScopedMemory | agent-fabric.test.ts | sandbox verified; live sync blocked-owner |
| AF-4 | OmniRoute scorecards, unknown price blocks, demotion, Qwen4 exact | RouteScorecards | agent-fabric.test.ts | sandbox verified; live inference blocked-owner |
| AF-5 | Background/voice outbox, outbound off | FabricOutbox, VoiceNotificationPolicy | agent-fabric.test.ts | sandbox verified; delivery blocked-owner |
| AF-6 | Engineer sandbox profile, draft-PR-only; deploy pipeline + rollback | planEngineerTask, StagingDeployPipeline | agent-fabric.test.ts | sandbox verified; staging/prod blocked-owner |
| AF-7 | PR janitor report-only; provider matrix; Samsung evidence | prJanitorReport, ProviderVerificationMatrix, validateSamsungEvidence | agent-fabric.test.ts | sandbox verified; closure/live/device blocked-owner |
| DR-1 | Deployment gate engine, fake-GO impossible | evaluateDeploymentReadiness | deployment-readiness.test.ts | sandbox verified; live gates blocked-owner |
| DR-2 | Provider roundtrip harnesses, ambiguous POST no-retry | runProviderRoundtrip | deployment-readiness.test.ts | sandbox verified; live roundtrips blocked-owner |
| DR-3 | Env/credential-name, DB/RLS parity, backup/rollback/soak drills | deployment-readiness.ts | deployment-readiness.test.ts | sandbox verified; staging blocked-owner |
| DR-4 | Owner release sequence to GO | DEPLOYMENT_READINESS_20261222.md | docs review | specified; owner/live gates blocked |
| L12-1 | Revenue persistence workspace-scoped + restart recovery | revenue-persistence.ts | layer12-persistence-evidence.test.ts | sandbox verified; live DB blocked-owner |
| L12-2 | Market evidence honesty + brand clearance fixtures | market-evidence.ts, brand-clearance.ts | layer12-persistence-evidence.test.ts | sandbox verified; live sources/counsel blocked-owner |
| L12-3 | Creative generation, visual QA, pilot book PDF preflight | creative-production.ts | layer12-creative.test.ts | sandbox verified; KDP manual upload owner gate |
| L12-4 | Marketplace sandbox adapters + payout reconciliation | marketplace-sandbox.ts | layer12-commerce.test.ts | sandbox verified; live blocked-owner |
| L12-5 | Stripe test-mode storefront E2E sandbox | storefront-sandbox.ts | layer12-commerce.test.ts | sandbox verified; live blocked-owner |
| L12-6 | Attribution core consent/suppression; GHL deferred | attribution-core.ts | layer12-commerce.test.ts | sandbox verified; GHL blocked_pending_pr45 |
| L12-7 | Orchestration on Layer 11 fabric, SENTINEL/DLQ/cost | revenue-orchestration.ts | layer12-orchestration.test.ts | sandbox verified |
| L12-8 | Optimization loop evidence thresholds, no auto-spend | optimization-loop.ts | layer12-orchestration.test.ts | sandbox verified; real data absent |
| L12-9 | P1/P2 governed product workflows | product-workflows.ts | layer12-orchestration.test.ts | sandbox verified; live billing/provisioning blocked-owner |
| L13-1 | Capability cards registry, unknown price blocks, known=eval+commissioning | capability-brain/cards.ts | layer13-capability-brain.test.ts | sandbox verified; live blocked-owner |
| L13-2 | APEX plan -> NEXUS fabric -> SENTINEL readback; USD5/day; approval/consent/suppression gates | capability-brain/planner.ts | layer13-capability-brain.test.ts | sandbox verified |
| L13-3 | Golden-task eval harness shadow/sandbox scoring | capability-brain/eval-harness.ts | layer13-capability-brain.test.ts | sandbox verified |
| L13-4 | Provider commissioning honest states, kill switch, mock transports, ambiguous POST no-retry | capability-brain/commissioning.ts | layer13-capability-brain.test.ts | sandbox verified; live blocked-owner |
| L13-5 | Full GHL sandbox surface, isolation, bindings, attribution wiring sandbox_wired_live_blocked | capability-brain/ghl-sandbox.ts + attribution-core.ts | layer13-ghl-sandbox.test.ts | sandbox verified; live blocked-owner |
| L13-6 | Mission-mode: approvals, stop/pause, theatre, USD0 cockpit, briefing, 500k scenario math | capability-brain/mission-mode.ts | layer13-mission-mode.test.ts | sandbox verified; production NO-GO |

## Master Plan gap layer (2026-12-22, base main e2ece07)
| Req | Requirement | Existing implementation | Missing | Change | Test | Evidence | Release status |
|---|---|---|---|---|---|---|---|
| MP-§8 | Profit allocation + stop-loss | lifecycle evaluate/experiments, unit-economics | portfolio allocator, 8-trigger stop-loss | `masterplan-gaps.ts allocatePortfolio/evaluateMasterplanStopLoss`, routes allocate/stop-loss | masterplan-gaps.test.ts | sandbox | SANDBOX_VERIFIED |
| MP-§10 | Weighted fair scheduling | autonomous-scheduler, NEXUS leases | fairness/starvation/reservation policy | `fairSchedule` priority classes 1-8 | masterplan-gaps.test.ts | sandbox | SANDBOX_VERIFIED |
| MP-§14 | Funnel factory acceptance | commerce unified OS, GHL funnel sync | spec validator | `validateFunnelSpec` 17 requirements | masterplan-gaps.test.ts | sandbox | SANDBOX_VERIFIED |
| MP-§16 | Model gateway cache/breaker/dedup | model-routing, model-gateway circuit hook | tenant semantic cache, dedup, cost/accepted | `TenantSemanticCache/ModelProviderCircuitBreaker/deduplicateRequests` | masterplan-gaps.test.ts | sandbox | SANDBOX_VERIFIED |
| MP-§19 | Nine learning brains evidence | lifecycle scorecard, portfolio brains | per-brain real-evidence status | `brainEvidenceStatus` | masterplan-gaps.test.ts | sandbox | SANDBOX_VERIFIED |
| MP-§21 | APEX tokens/commands | mobile theme, Jarvis routes | canonical token/command registry | `APEX_DESIGN_TOKENS/APEX_OWNER_COMMANDS`, status route | masterplan-gaps.test.ts | sandbox | SANDBOX_VERIFIED |
| MP-§22 | Daily schedule Bogota | autonomous-scheduler canonical schedules | §22 timetable registry | `DAILY_OPERATING_SCHEDULE/dailySchedule` | masterplan-gaps.test.ts | sandbox | SANDBOX_VERIFIED |
| MP-§23 | Metrics provenance | capability cards provenance | metric validator | `validateProvenancedMetric` | masterplan-gaps.test.ts | sandbox | SANDBOX_VERIFIED |
| MP-§25 | Named failure scenarios | sandbox scenarios, drills | 19-scenario registry/status | `FAILURE_SCENARIOS/failureScenarioStatus` | masterplan-gaps.test.ts | sandbox | PARTIAL (registry; live drills owner-gated) |
| MP-§28 | Canonical docs | docs/* existing paths | traceability refresh | this section + docs/lifecycle/MASTERPLAN_GAP_AUDIT.md | docs:truth | sandbox | SANDBOX_VERIFIED |
| MP-§29 | Checkpoint protocol | ledger/release record | checkpoint validator | `validateCheckpoint` | masterplan-gaps.test.ts | sandbox | SANDBOX_VERIFIED |
| MP-§31 | Executive report | portfolio certification | honest report generator | `executiveReport` USD0/NO-GO | masterplan-gaps.test.ts | sandbox | SANDBOX_VERIFIED |
| MP-live | Live commissioning/payment/Samsung/GO | fail-closed contracts | credentials, staging, device | none (owner gates) | n/a | none | BLOCKED_OWNER |

## Jarvis cinematic V6 (2026-12-24, base main 80d0188)
| Req | Requirement | Implementation | Test | Evidence | Release status |
|---|---|---|---|---|---|
| JV6-1 | Cinematic eclipse/route-thread hero, motion/depth/live cards, funnel tokens, orange hook only | http/jarvis-pwa.ts v6.0.0 | jarvis-cinematic-v6.test.ts | sandbox | SANDBOX_VERIFIED; Samsung verdict pending Dani |
| JV6-2 | Enterprise rate-limit: no 503 before auth on reads; mutations fail-closed | http/server.ts enterpriseReadLane | jarvis-cinematic-v6.test.ts | sandbox | SANDBOX_VERIFIED |
| JV6-3 | Durable DB bridge queue + migration, governed semantics kept | modules/jarvis/bridge-queue.ts DurableBridgeQueue; migration 20261224130000; 128-table parity | jarvis-cinematic-v6 + database-schema-parity | sandbox | SANDBOX_VERIFIED; live operator poll pending |
| JV6-4 | Push VAPID-gated subscribe; sender honest off | front-app pushConfig; GET /v1/jarvis/push-config; TRINITY_VAPID_* env | jarvis-cinematic-v6.test.ts | sandbox | PARTIAL (owner keys + sender/encrypted store pending) |
| JV6-5 | Voice existing kept | jarvis-pwa Web Speech in/out | jarvis-front-app + cinematic-v6 markers | sandbox | SANDBOX_VERIFIED; device-dependent |
| JV6-6 | Live GHL read model, $0 placeholders labeled | modules/jarvis/ghl-read-model.ts; GET /v1/jarvis/ghl-read-model | jarvis-cinematic-v6.test.ts | sandbox (mock adapter) | SANDBOX_VERIFIED; live read pending staging deploy |
| JV6-7 | Offline shell, API never cached | jarvis-pwa service worker SWR shell | jarvis-pwa + cinematic-v6 | sandbox | SANDBOX_VERIFIED |

| `RTM-CIN-OMNI-01` | Cinema reference-first | Bind latest inspected image asset identity/checksum/version to workspace-scoped queued job and reject changed idempotency payload | `cinema-service.ts`, `routes.ts` | `part04-cinema.test.ts` (synthetic DB) | `SANDBOX_VERIFIED_CODE_ONLY` |
| `RTM-CIN-OMNI-02` | Cinema reference-first | Actual approved still conditioning, pinned local ComfyUI recipe, LTX V2 contract, brand-specific prompt DNA | `creative-studio.ts`, `comfyui-provider.ts`, `providers.ts`, `creative-production.ts` | `cinema-omni-reference.test.ts` and existing creative regression suites | `SANDBOX_VERIFIED_CODE_ONLY`; live GPU and job consumer pending |
| OMNI18-1 | 18-phase evidence, factories, brands, NEXUS/SENTINEL/FINANCE gates | `omni18/runbook.ts`, enterprise routes | `omni18-runbook.test.ts` | sandbox | PARTIAL; 8/12 brands validated, live commissioning/production blocked |
| OMNI18-2 | QA72 P1: strict evaluate schemas, capUsd strip/$5 ceiling, canonical isolation, fixed-12 brand identity, enterpriseNative 503 | `omni18/runbook.ts`, `execution-readiness/priorities-6-15.ts`, enterprise routes | `omni18-runbook.test.ts` adversarial suite | sandbox | PARTIAL; production NO-GO, revenue USD 0 |
| EVOLUTION25-1 | 25-phase reuse/gap/defect/duplicate/scenario gates (PR #139) | `omni18/runbook.ts`, enterprise routes | `omni18-runbook.test.ts` | sandbox | PARTIAL; 23 partial / 2 blocked / 0 verified-complete, production NO-GO, revenue USD 0 |
| ORG-DRIFT-1 | Generated-artifact drift gates: integrity, route manifest, mobile contract, server surface, env source reads, docs counts | `scripts/integrity-engine.mjs`, `scripts/generate-route-manifest.mjs`, `scripts/gen-mobile-contract.py`, `scripts/server-surface.mjs`, `scripts/check-env-manifest.mjs`, `scripts/docs-truth.mjs` | `phase2-ops-scripts.test.ts`, `route-manifest-contract.test.ts` | sandbox | PARTIAL; workflow-file CI additions remain owner-applied, existing integrity CI now checks drift |
| AUTH-SCOPE-1 | Enterprise fail-closed bridge, strict evaluate schemas, principal business-scope dispatch, workspace-keyed identity registry | `http/routes.ts`, `enterprise-native.ts`, `priorities-6-15.ts`, `image-video-production.ts`, `autonomous-os/engines.ts` | `enterprise-native.test.ts`, `priorities-6-15.test.ts`, `omni18-runbook.test.ts`, `autonomous-os-delta.test.ts` | sandbox | PARTIAL; live commissioning/device/production gates remain blocked, revenue USD 0 |
| DB-SEC-1 | Unauthorized checkout/payment/entitlement/financial-evidence modification prevention: 39 server-owned tables member SELECT-only, latent revenue/quant FOR ALL policies removed, enterprise_* backend-only, financial/audit/enterprise ledger append-only | `supabase/migrations/20261226100000*.sql`, `20261226110000*.sql` | `scripts/phase2-db-pg-verify.mjs` forge/append-only/grant-matrix negatives in CI postgres-integrity job (PR #144 exact-head 4/4 green; this slice pending exact-head CI) | sandbox | PARTIAL; live Supabase staging parity + owner GO blocked, production NO-GO, revenue USD 0 |
