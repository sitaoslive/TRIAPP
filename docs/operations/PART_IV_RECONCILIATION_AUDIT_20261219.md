# Part IV — APEX OMNI × Trinity HQ × TRI reconciliation audit
Date: 2026-12-19. Scope: user-designated `sitaoslive/TRIAPP`, baseline `2bc704e`. The submitted specification also named `trinityaishop/trinity-hq`; the installed companion repository resolves to `sitaoslive/trinity-hq` at `914e9f6`. Its existing GHL organic publisher, NEXUS, provider, finance and semantic-memory modules were inspected at source level, **not** modified or commissioned. Do not operate two schedulers/publishers against the same business. Confirm runtime ownership and safe cutover before deployment.

## Source reconciliation
- PR #1 (`a0561e0`): aggregate prepaid exposure, explicit provider cost, worker fail-closed behavior, sandbox and backup safeguards.
- PR #2 (`4ab7013`): reviewed Neokens model catalogue, free-first OmniRoute policy and durable admission, Render workflow probes and optional emergency transport.
- PR #5 (`258f0e6`): selected as the newer commerce/auth/GHL candidate. PR #4 (`59f40f9`) overlaps #5 heavily; do not apply independently. PR #5 adds GHL authenticated discovery/readback and media submission evidence; #4 is not established as a separate release requirement.
- Resolve conflicts by preserving one bearer worker authentication contract, one reviewed optimizer lane (no legacy free-model ID shortcut), explicit service-scoped Render secrets, all independent CI test jobs, both additive private-asset and optimizer tables, and the existing Showroom. Introduce one additive MCP ownership migration; legacy global MCP rows remain stored and are hidden until explicit workspace re-registration.
- Source-level checks do not certify live accounts, payment settlement, paid generation, mobile devices, or restored live databases. No external commercial effect or paid request was made.

## 34-section capability and gap inventory
Legend: **T** = implemented and locally tested behavior; **P** = partial, configuration/catalogue/advisory only or incomplete wiring; **B** = blocked pending real authorization/evidence. Multiple letters may apply. Tests are synthetic and no result is represented as actual revenue.

| Part IV | Candidate state and canonical location | Remaining evidence/work |
|---|---|---|
| 1 Audit | T/P — repository, migrations, tests, branches, PRs and companion sources inspected; generated integrity registries | Verify hosted environment, production PR/CI, live commercial evidence and companion ownership |
| 2 Registry | T/P — `CapabilityStoreService`, execution protocol, model catalogue, workflow catalogue, skill registry, scoped MCP; NEXUS/SENTINEL receipt references | Complete formal schema/license/cost/fallback per capability; actual tool transport and health |
| 3 Model gateway | T/P — canonical optimizer, reviewed free model policy, authenticated catalogue, scoped cache, admission and reservation; APEX explicitly opts into one workspace; no paid fallback | Route legacy agent manager/chat uniformly; independent live no-overage and cost evidence, quality/context/privacy benchmark |
| 4 Local compute | P — benchmark recording, paid GPU guard, OSS matrix | Real Ollama/llama.cpp hardware and license benchmarks; no GPU provisioned |
| 5 Hermes/NEXUS | T/P — scoped sessions, NEXUS leases/recovery, five-authority protocol, advisory APEX plan via governed gateway; worker rejects missing reasoning transport | Actual Hermes runtime, durable multi-turn execution graph, checkpoints, approval-bound delegation and safe cancellation semantics |
| 6 Universal tool/MCP | T/P — existing ToolGateway, input/output schemas, budget, halt; workspace-scoped registry and strict version/timeout validation | MCP invocation transport, tool registry discovery/schema completeness, rate limits, revocation verification, all authorization server-side |
| 7 Browser | P — owner-only computer-control policy decision broker, API-first | No browser session runner, domain sandbox or recorded user-takeover execution. Broker decision is not execution authorization or evidence |
| 8 Memory | T/P — scoped memory, context compiler, temporal facts, trust hierarchy | Real semantic retrieval quality/retention/erasure audit, explicit sanitized cross-business flow |
| 9 Document | T/P — document ingest text/hash checks, private asset storage | Actual binary PDF/Office/audio/video/ZIP malware scanning and parsing, per-format limits and sandbox |
| 10 Creative | T/P — Cinema plans, private bytes, existing provider interfaces, single-media GHL path | Actual image/video/audio generation and secure large-media store with measured costs; compositor/export workflow |
| 11 Quality | P — deterministic metadata-based quality checks and SENTINEL rubric | Independent file/frame/voice inspection and licensing claims; metadata alone is not media evidence |
| 12 Software factory | P — signal quarantine, integrity scan, skill and proposal pipelines | Isolated code worker with real branch, security, tests, PR and rollback approval; avoid speculative autonomous repo writes |
| 13 Security | T/P — guards, bearer worker, signed webhook controls, private assets, MCP isolation, schema parity | Independent dependency/container/SBOM/license scans, Postgres RLS and cross-business negative tests; global halt authority and all worker/agent permissions |
| 14 Infrastructure | T/P — PostgreSQL NEXUS, outbox, transaction guard; paid stale leases are not replayed; uncertain costs held | Real PostgreSQL cross-replica acceptance on combined revision, bounded reconciliation queue, fencing for side-effecting zero-cost jobs and outbox recovery |
| 15 Observability | T/P — trace ledger and scoped project guard, owner submission gate, capability records with NEXUS/SENTINEL join | Automatic instrumentation across all services, input/output refs, provenance and distributed trace coverage; owner-submitted traces aren't independently verified |
| 16 Commercial intelligence | T/P — revenue, acquisition, offers, learning and profit ledger | Actual customer demand/first sale, channel attribution and retention evidence |
| 17 GHL | T/P/B — single-location workspace binding, bounded discovery of pipelines/workflows/social/funnels, approved media upload, provider schedule readback, signed ingress | Live key/permission, authoritative field mapping for every supported object, pagination, bidirectional reconciliation, out-of-order events, YouTube and analytics; no second publisher |
| 18 Event bus | T/P — durable outbox and event catalog/deduplication | Versioned schemas, complete consumer replay/idempotency verification incl. external effects |
| 19 Finance | T/P — 500-cent aggregate cap, verified wallet/exposure, cost receipts, hold/settle, captured payments and refunds | Independently verify live Neokens balance/rate, payment settlement/fees, all other ledger expenses. Unknown outcomes retain holds; reconciliation queue needed |
| 20 Projects | T/P — workspace project/missions and durable NEXUS | Complete workspace UX and real deliverables for all project types |
| 21 Art | P — isolated art collection registrar, cost estimates, Showroom | Actual CAD geometry/manufacturability, component files, physical prototype, assembly validation |
| 22 TRI/web | T/P — existing five-destination owner console, Showroom, native auth/client fixes and Android CI | APK compile/device tests, SSO session refresh, camera/share, offline/push, actual playback and background reconnect |
| 23 Voice | T/P — durable voice sessions, bilingual deterministic commands | Realtime STT/TTS, interruption and physical-device confirmation; no continuous recording |
| 24 Proactive | T/P — proactive evaluator, schedules and APEX briefings | Actual notification service and actionable project deep-link/device delivery |
| 25 Improvement | T/P — experiments, learning, skill promotion, integrity repair | Evidence-driven isolated experiments and governed production release, no constitution mutation |
| 26 OSS discovery | P — adoption matrix, owner-only pinned evaluation, restricted-license policy | Periodic source research, dependency/licensing verification, actual PoCs, no arbitrary installs |
| 27 Sandbox | T/P — isolated Docker compose, synthetic fixture coverage and separate credentials | Run combined revision with Docker/PG/worker, no live customer/charging routes, full synthetic suite |
| 28 Journeys | P — see next section | Complete independent production-like journeys, not just isolated contract tests |
| 29 Coverage | T/P — Vitest coverage and Python tests; CI uploads reports | Remaining uncovered functions/branches, physical mobile and external integrations; review coverage report |
| 30 Emergency controls | T/P — existing scopes, additional protocol agent/provider halt checks, paid cancellation guarded | Explicit platform-owner identity for global controls, project permission/heartbeat and external-effect reconciliation end-to-end |
| 31 Recovery | T/P — offline Git bundle and SHA-256, independent clone restore test, containment regression | Encrypted backup, PostgreSQL/objects/secrets restore drill measured against RPO/RTO |
| 32 Sequence | T/P — A/B safety merges; avoid deployment before verification | Continue C–F only after commissioning and first-sale validation |
| 33 Release | P — audit, traceability, generated static inventory, candidate test evidence | Signed/live release review, complete security/license and Android acceptance, live cost report |
| 34 Objective | P — strategy, authorized action and evidence foundations | Full execution and verified sale/delivery still uncommissioned; $500k monthly net profit aspiration only |

## Required journey acceptance (28)
No live customer, real payment, full external media or device acceptance was executed. Existing unit/sandbox tests are mapped below; a partial mapping is not certification.

| # | Journey | Local evidence / blocker |
|---|---|---|
| 1 | TRI voice → APEX | Voice session/command tests; physical mic/streaming gateway blocked |
| 2 | APEX → Hermes/NEXUS | `master-directive-revenue-apex`, `execution-protocol`; real reviewed Hermes transport incomplete |
| 3 | Persistent project memory | `memory-and-missions`, `prompt03-intelligence`; multi-turn external model integration unverified |
| 4 | Safe provider fallback | `omniroute-free-first`, `model-gateway`; synthetic only |
| 5 | Paid reservation and reconciliation | `financial`, `nexus`, `model-gateway`; live wallet/receipt blocked |
| 6 | Digital product & secure packaging | Skill/commerce tests; full private artifact and packaging acceptance incomplete |
| 7 | GHL product/funnel | GHL sync registry, `ghl-live-evidence`; live product/funnel reconciliation blocked |
| 8 | Checkout → payment | `commerce-ledger`, synthetic signed/captured contract; sandbox processor blocked |
| 9 | Payment → fulfillment | Commerce/worker tests; actual external fulfillment unverified |
| 10 | Refund → entitlement | `commerce-ledger`, payment signatures/refund ledger; real refund blocked |
| 11 | Renewal and failure | Unified commerce tests; live subscription recovery blocked |
| 12 | Creative → media inspection | `part04-cinema`, `part4-universal-platform-ops`; genuine binary quality inspection incomplete |
| 13 | Approved media → publish | `ghl-live-evidence`; live posting is out of scope until commissioned |
| 14 | Analytics → attribution | Revenue/commerce tests; native social metrics not verified |
| 15 | Lead → proposal → booking | Acquisition and GHL contracts; actual appointment confirmation unverified |
| 16 | Purchase → delivery | Acquisition/commerce scenario tests; live customer delivery blocked |
| 17 | Art → manufacturing | Art costs and collection tests; CAD and physical prototype not verified |
| 18 | Software → deployment candidate | Source guard, quarantine/CI; autonomous isolated coding pipeline not complete |
| 19 | App closure → backend | Durable queue and lease tests; hosted worker/mobile acceptance blocked |
| 20 | Push → project | Android shell only; FCM delivery and deep link acceptance blocked |
| 21 | Owner authentication/isolation | Auth/RBAC, `part4-governed-discovery`; live RLS and identity acceptance pending |
| 22 | Worker crash recovery | NEXUS and resilience tests; paid ambiguity cannot automatically retry; Docker integration pending |
| 23 | Duplicate webhook | Webhook/commerce contract tests; live replay and out-of-order reconciliation pending |
| 24 | Backup restore | Git bundle restore tested; encrypted DB/media restore missing |
| 25 | Unauthorized action | Guard, RBAC, MCP and owner-only approval negative tests; external permissions pending |
| 26 | Emergency pause/shutdown | Existing tool and protocol halt tests; platform-level authority and live pause/reconciliation drill pending |
| 27 | Mobile offline recovery | Offline worker source; device verification blocked |
| 28 | Multi-business financial reconciliation | Aggregate reserve/concurrency tests; live ledger and provider reconciliation pending |

## Deployment and rollback
1. Maintain all drafts until mandatory CI and independent security review pass. Keep Render auto-deployment off. No unauthorized recurring hosting, GPU, ads, subscriptions, provider top-ups or real commercial communications.
2. Apply additive migrations 000024, 000099, 000100 to an isolated staging schema first after independently verifying installed history, plus migration 000023 only if absent. Do not run destructive migrations. For MCP, explicitly re-register each legacy entry in its correct workspace after approval; do not assign legacy rows to guessed tenants.
3. Verify all service-scope environment configuration with `npm run commission:verify`. Configuration does not prove live operation. Worker/API bearer secret must match; never expose it to web or model prompts. If intentionally authorizing external APEX planning, set `APEX_EXTERNAL_PLANNING_WORKSPACE_SLUG` to exactly one approved workspace, review its model privacy and no-overage policy first, and do not send confidential data. Missing slug blocks dispatch. Replace former `OMNIROUTE_VERIFIED_FREE_MODELS` IDs with reviewed `OMNIROUTE_FREE_MODEL_POLICY_JSON`. No automatic paid fallback for APEX planning.
4. Run the isolated Compose certification, Render Workflow SDK tests, native Android acceptance, live read-only GHL/provider identity checks and explicit test-mode checkout/fulfillment before authorizing live publication or charging.
5. Preserve known-good Git and Render release references. Roll back application with prior deploy SHA; additive DB schema can remain while reviewed migration rollback is prepared. Retain uncertain paid holds and external post IDs for reconciliation. Do not repeat ambiguous requests.

This audit is evidence of a review candidate, not a 100% readiness certificate.

Public repository hygiene: removed an account-specific Render workflow service identifier inherited from a prior candidate. Configure the actual value privately in the authorized runtime. The Render Workflow SDK suite also passed 11 local tests.
