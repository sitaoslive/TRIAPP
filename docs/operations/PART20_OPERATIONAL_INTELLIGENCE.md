# Part 20 — operational intelligence implementation and closure register

Date: 2026-12-19. Candidate base: Part IV reconciliation, 93ad2b3 (main baseline 2bc704e). Work is incremental; the Part IV candidate already reconciles the earlier optimizer, launch and GHL branches. This is not a production release. The current repository is public: no owner preferences, account IDs, credentials or client records belong in this document.

## Implemented in this increment

- The existing authenticated capability snapshot now derives a typed, workspace-scoped operational graph from registered protocol descriptors, agent manifests, skill tool declarations, workflow catalogues, MCP registrations, provider configuration flags and the authoritative entity registry. A catalogue relationship is deliberately not an execution guarantee. A declared tool not registered in the governed protocol is explicitly marked; it may still be available through another existing adapter.
- The existing owner console displays registry object and relationship counts. The bilingual JARVIS command router answers “qué puedes ejecutar” / “what can you execute” using the same graph and inspected execution record counts, without invoking a paid model.
- The administrator-only `POST /v1/capabilities/plan-preview` accepts exact registered protocol capabilities and a finite dependency DAG. It rejects missing/duplicate/cyclic dependencies, undeclared producer identities, fabricated capabilities and invalid estimates; produces parallelizable layers and explicit evidence/approval/admission blockers. The daily constitutional ceiling is enforced against the submitted estimate. No execution, budget reservation, approval or authorization is created. The existing governed execution protocol remains the only execution authority.
- No additional database table, scheduler, agent identity, provider connector or commercial side effect was introduced.

## Section-level disposition

The following is a source-level index and outstanding-work register, not evidence that any broad section is complete. Earlier Part IV reconciliation audit gives detailed candidate evidence. Live Supabase parity must be rechecked against the combined migration set (88 source tables), not the older 87-table deployment.

| Part 20 | Existing authority / increment | Outstanding acceptance |
|---|---|---|
| 01 | Integrity scanner, Part IV reconciliation | Live credentials, infrastructure, compiled deployment and migration reconciliation |
| 02 | Derived operational graph, context compiler, source-of-truth registry | Project/mission/durable workflow dependency relations and complete tool contracts |
| 03 | GovernedExecutionProtocol, ToolGateway, capability store | Full input/output schema and transport certification for every callable capability |
| 04 | JARVIS, advisory plan-preview | Semantic structured compilation and controlled mission activation |
| 05 | Business digital twin, memory and temporal context | Source freshness, confidence, full live portfolio reconciliation |
| 06 | NEXUS, mission engine, DAG preview | Durable dependency execution, recovery and compensation |
| 07 | GoalAndAutonomyEngine | Goal hierarchy relationships and validated progress |
| 08 | Profit-first ranking, revenue intelligence | Actual demand/economics and portfolio scheduling |
| 09 | AgentManifestRegistry, existing agent docs | Certified playbooks and specialist execution tests |
| 10 | Knowledge context, skill packages | Reviewed source packs and domain evaluation |
| 11 | Scoped memory, voice | Owner preference lifecycle and export/erasure acceptance |
| 12 | WorkspaceService, project engine | Complete provisioning orchestration |
| 13 | Workspace RBAC, RLS, scoped MCP | Postgres/storage/cache/tool cross-business adversarial acceptance |
| 14 | Native workflow catalogue and skill factory | Actual callable handlers and procedure certification |
| 15 | GoalAndAutonomyEngine, GovernanceService | Standing delegation expiry and live execution enforcement |
| 16 | Governance/emergency/financial controls | Unified conflict trace and adversarial assurance |
| 17 | SourceOfTruthRegistry, graph authority edges | All provider field ownership reconciliation |
| 18–19 | GHL adapters, GHL sync registry | Live permission, workflow conflict/dedup and supported resource readbacks |
| 20 | ExecutionProtocol, NEXUS, SENTINEL, outbox | Receipt contract across every external side effect |
| 21–22 | Commerce ledger, acquisition/revenue engines | Real authorized payment, delivery, acquisition and attribution pilot |
| 23–25 | Cinema, YouTube and Showroom | Real media render, quality, distribution and isolated art pilot |
| 26–28 | AI Optimizer, reviewed model gateway, FinancialGovernor | Live free-first verification, quality benchmark, actual cost and quota reconciliation |
| 29 | Render transport and workflow probe catalogue | Account-bound secrets in host, authoritative usage/credit ledger, bounded failover and alerting |
| 30–31 | Host installation, NEXUS worker, schedule registry | Contabo commissioning, sole scheduler ownership, heartbeat/restore |
| 32–34 | Integrity engine, skill factory, capability graph | Sandbox repair runner, approved branch/PR and actual tool discovery |
| 35–37 | Learning, scoped memory, knowledge ingestion | Evidence-based promotion, retention/erasure, safe binary extraction |
| 38–41 | Digital twin, sentinel, finance, attention manager | Verified world model, independent artifact inspection, reconciled economics and notification delivery |
| 42–44 | TRI, JARVIS, Owner Console; capability query | Device voice acceptance, mission controls, interactive complete capability explanations |
| 45 | Commissioning verification | Account-specific permissions, secrets, live synthetic requests and readbacks |
| 46 | Offline bundle script and backup regression | Restore full deployed database/assets, recovery objectives and rollback exercise |
| 47–48 | Sandbox harness, Vitest/worker regressions | Integrated Postgres, live provider/Android critical pack and independent release gates |
| 49–51 | Trace ledger, briefing, persistent goals | Cross-service trace completeness, daily scheduler and restart acceptance |
| 52–55 | Dependency-ordered register, guards, release policy | Finish outstanding phases before production approval; evidence not aspiration |

## Verification and release

The Part 20 increment must pass the repository's local guards, build, typecheck, tests and integrity scan. Live Render smoke checks from other revisions are not certification of this candidate; do not enable business dispatch or automatic paid fallback. No live changes are authorized by a plan preview. Keep the production gate closed until external commissioning, rollback and critical acceptance evidence are complete.
