# TRINITY VENTURES — Business Discovery, SEO & Revenue Acceleration (§§1–55)

Sandbox-verified capability inside the Digital Revenue Engine. Production
**NO-GO**, live-verified **0%**, real revenue **USD 0**. Outbound,
publication and spend are disabled by default; nothing here publishes,
sends, spends, trades, or deploys.

## Upstream audit (read-only, pinned, never executed or vendored)

| Upstream | Pinned SHA | License | Posture |
|---|---|---|---|
| wonseokjung/reversebusiness | `dfd7d8119edc2e87d19f882a0678baa9d279804c` | MIT | Own controlled adapter (`modules/ventures/discovery.ts`); installer/`npx github:` never run (unpinned remote code). No `improve` command upstream — it is `apply`. |
| AltoRank/altorank | `6cf37f1d6f8b419b9feb8ce9f696d6c544c1639e` | AGPL-3.0-only | No vendoring/copying. Independent compatible SEO/content capability (`seo.ts`); adapter disabled, `awaiting_license_review` for commercial service use. CMS adapters experimental/unverified live; AI visibility unresolved/not activated; DataForSEO cost-gated; upstream Anthropic requirement means an OmniRoute adapter needs real protocol translation. |
| seguelaCedric/aca-native-mcp-skills | `e50500170b8bfc5f3d58a2e067caf6cc822e3116` | MIT | 27 skills verified in-repo (site lists 30 commands; 3 absent, not invented). Registry + permission scopes only; MCP schemas not public without OAuth, no hardcoded endpoints. |
| Automated-Client-Acquisition/aca | `c14cbc1294b33f4e655665c5bd3f6a3deab75e99` | FSL-1.1-ALv2 | Official repo resolved via automatedclientacquisition.com. Internal/agency use documented as allowed; reselling as a competing hosted service prohibited. Adapter disabled. |

Sellbird (AGPL, `awaiting_license_review`, outbound disabled) and Marketing
Skills (MIT registry) are reused from `modules/growth`, not duplicated.

## Architecture (enhance-only, zero duplication)

- `modules/ventures/discovery.ts` — upstream registry, dissection schema
  (Money/Flow/Map/Technology/Evidence/Unknowns/OriginalOpportunity;
  observed≠inferred≠code≠unknown, evidence provenance required, invented
  competitor metrics rejected), ethical collection guards (public-only,
  robots/terms, SSRF incl. private/metadata/redirect blocking, ≤5 pages,
  passive clues never called, no auth/CAPTCHA/paywall bypass), IP overlap
  (≥5 consecutive words/brand/asset), 100-point configurable scoring +
  legal/license/security/evidence/capital rejection gates, market
  validation (interest≠intent≠payment), lifecycle state machine with
  human launch approval, business factory artifacts (no purchases).
- `modules/ventures/seo.ts` — intent/clustering/gaps/topical plan,
  readiness audit over supplied signals only (unsourced metrics rejected),
  content plans, draft fact-check/originality, CMS registry (9 disabled
  experimental + markdown/HTML export fallback), human publishing
  approval (agents cannot self-approve; edit-after-approval revalidates),
  AI-visibility records with methodology/limitations, search-data cost
  gates, OmniRoute protocol-translation contract.
- `modules/ventures/acquisition.ts` — 27 ACA skills mapped to
  APEX/HERMES/NEXUS, ACA/Sellbird/GHL provider abstraction (GHL sole CRM
  authority, one execution provider per campaign, dedup, duplicate-
  sequence prevention, suppression/opt-out sync, idempotent events),
  outreach compliance gate (outbound disabled default, never sends),
  buying signals as hypotheses, inbound funnel, ICP/reply/sales drafts.
- `modules/ventures/finance-ops.ts` — 16-service catalogue (prices
  `proposed_not_verified`, license gate), margins/break-even/CAC/payback/
  scenarios (hypothetical labeled), attribution (unattributed explicit,
  no causation), profitability recommendations (no auto spend increase),
  ledger guard (forecast/pipeline/unpaid/waitlist/simulated/hypothetical
  can never enter the actual ledger), portfolio registry + QUANT
  isolation, APEX/HERMES/NEXUS/SENTINEL descriptors + checklist,
  OmniRoute free-first budgets (unknown cost ≠ free), scheduled
  intelligence definitions, env parser, emergency-control state model.
- `modules/ventures/pilots.ts` — pilots A–F sandbox + NL command mapper
  (structures only, never authorizes external action).
- Routes: `GET /v1/ventures/{status,upstreams,services,schedules,pilots}`,
  `POST /v1/ventures/command/map` (workspace-viewer gated, like growth).
- Web summary + Android `TriApiClient` venture methods wired to the real
  backend; no fabricated metrics.

## Data (§47): reuse, no new migration

Entities map onto existing tables: `revenue_opportunities`,
`revenue_research_evidence`, `venture_proposals`, `prospect_businesses`,
`sales_leads`, `sales_proposals`, `hermes_suppressions`,
`content_attributions`, `commercial_campaigns`/`revenue_campaigns`,
`approval_requests`, `emergency_controls`, `audit_logs`,
`financial_transactions` (single ledger), `integration_sync_mappings`.
Tables remain 119; no schema change, no PR #33 `schema.ts` overlap.

## Environment (§48)

20 variables added to `env.ts` + `scripts/env-manifest.json` (165 total)
+ `.env.example` (placeholders only) + `render.yaml`: ReverseBusiness /
AltoRank / ACA toggles + pinned revisions (all disabled), DataForSEO and
Sellbird credentials (unset), `VENTURE_DAILY_BUDGET_USD=0`,
`EXTERNAL_COMMUNICATION_ENABLED=false`. Missing credentials break
nothing. Existing `OMNIROUTE_*`, `AI_FREE_FIRST`,
`AI_PAID_FALLBACK_ENABLED`, `EXTERNAL_PUBLICATION_ENABLED`, `GHL_API_KEY`
reused.

## Classification

Sandbox verified: discovery/scoring/lifecycle, SEO/content/approval,
acquisition coordination/compliance, finance calculators/ledger guard,
pilots A–F, routes, web/Android wiring (Android compile blocked without
JDK/SDK). Awaiting credentials: ACA, DataForSEO, GSC/Bing, GHL live sync.
Awaiting licensing review: AltoRank commercial use, Sellbird. Blocked:
ACA competing-service resale (FSL), CMS live publishing (unverified
upstream), AI visibility (unresolved upstream). Owner actions: rotate
`e2e3b2b` secrets (urgent, still pending), license decisions, credentials,
Samsung acceptance, production GO.

## Rollback

Revert the ventures branch commits; no migration to undo, no data written
externally, all integrations default disabled. Merge does not deploy
(`autoDeploy: false`).
