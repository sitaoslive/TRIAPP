# Portfolio Autonomy — audit, capability matrix, backlog, certification

Audit base: TRIAPP main `74d8442` (lifecycle/GHL §5/6/8/9/10 merged PR #58,
CI green both jobs on bb2eef0). Inventory at audit: 343 routes, 45 API
modules, 30 migrations, 119 tables, revenue-engine 26 files, render.yaml
autoDeploy:false x3. Roles: APEX executive, TRINITY coordination, NEXUS
durable orchestration/leases, SENTINEL independent verification, FINANCE
ledger/caps. USD 500k/month aspirational only. Verified USD 0, live 0%, NO-GO.

## Capability matrix (reuse/enhance, no parallel replacements)
| Area | Existing | This layer adds |
|---|---|---|
| Businesses | business-registry 20 types, lifecycle engine | portfolio workspaces, isolated-scope rejection |
| Lifecycle | revenue lifecycle §5, GHL §6 | 17 evidence gates sequential, simulated blocked at payment/scale |
| Creative | creative-production, cinema QA | acceptance >=92/100 zero critical, publish gate, attribution ids |
| Execution | NEXUS leases, agent-fabric, tool registry | canonical tool lease + idempotency duplicate prevention |
| Learning | ContinuousLearningEngine, §8 loop/scorecard | gate evidence feeds learning; simulated excluded |
| Finance | commerce ledger, portfolio-finance, USD5/day cap | per-business prepaid budget cap enforcement |
| Providers | commissioning registry 15, Layer13 capability brain | P0-P6 certification, owner-gated fail-closed |

Disconnected/simulated/incomplete (honest): live GHL/Stripe/social/Apify/
Windsor/media commissioning, staging DB parity, Samsung acceptance, real
payment-to-delivery, organic attribution with real sales — all owner-gated.

## Backlog order
P0 security/rotation/release/DB parity/infra cert (owner) -> P1 live
payment-to-delivery-to-reconciliation one digital product -> P2 organic
content-to-sale attribution -> P3 Trinity Ad + Agent Factory offers ->
P4 media/digital businesses -> P5 controlled autonomous discovery/creation
-> P6 scale validated profitable (blocked: none validated yet, USD 0).

## Commercial certification
Served by GET /v1/revenue/portfolio/certification. Sandbox-verified
contracts only; no business is commercially certified live.

## Exact remaining owner actions
1. Rotate exposed secrets e2e3b2b (never send values; reply "rotated").
2. Commission credentials in staging: GHL, Stripe test->live, Supabase
   staging parity, provider keys as chosen; confirm stored, never values.
3. Render/Contabo account reconciliation (workflows-only Render, Alpha
   primary/Daniela backup, credits, Contabo primary runtime).
4. Staging URL + test owner account; Samsung physical acceptance.
5. Approve first product lane + offers; production GO decision.

## Master Plan deltas folded in
Five-stage autonomy certification (supervised→certified_autonomous);
venture scoring weights (demand/margin 25, speed/defensibility 15,
automation/risk 10) with legal/security/budget/licensing override block;
creative rubric auto-rejection defects + SENTINEL actual-artifact rule;
metrics provenance (source/timestamp/business/confidence); verified net
profit milestones (not revenue); nine learning brains; taxonomy incl.
recurring offers, Comedy Podcast Universe (character bible, 45-60s),
YouTube network, Atomé independent. Tool wiring HeyGen/FAL/Windsor.ai and
consumer-subscription limits: commissioning owner-gated, fail-closed,
consumer subscriptions never assumed API-authorized. NEXUS single execution
authority: every external action carries ID/budget/scope/evidence (tool
lease + idempotency). Phase 1: TRINITY TO START $13 (or approved product)
10-point payment-to-delivery certification — price is a proposal, not a
tariff. Repo-public privacy review is an owner P0 decision.

Repo-privacy review RESOLVED 2026-12-22: owner decision "Keep TRIAPP
public for now". Visibility unchanged by code. Secret rotation for exposed
commit e2e3b2b remains urgent, especially while public.
