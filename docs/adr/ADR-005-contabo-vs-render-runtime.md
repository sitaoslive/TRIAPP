# ADR-005: Contabo vs Render Runtime (Primary Execution Plane)

- **Status:** PROPOSED — owner decision pending. No runtime config changes
  are made by this ADR; `render.yaml` remains exactly as-is
  (`autoDeploy: false` on every service) until the owner signs below.
- **Date:** 2026-12-22
- **Context:** Issue #3 (Render/Contabo) is owner/live. This ADR is
  preparation only: it records options, evidence, and decision criteria
  so the owner can decide without agents touching live infrastructure.
  Production remains NO-GO; revenue USD 0; live-verified 0%.

## Evidence available today (and its limits)

| Fact | Evidence | State |
|---|---|---|
| Render is the constitution's primary cloud plane; zero n8n runtime, zero FAL | `AGENTS.md` §2 (Render primary, AI Optimizer zero FAL); `render.yaml` header | CODE_OBSERVED |
| Render topology: `trinity-api` (web), `trinity-web` (web), `trinity-nexus-worker` (python worker, scheduler enabled), `trinity-scheduler-dispatcher` (cron `*/5 * * * *`), env group `trinity-core-secrets` with `sync: false` secrets, all `autoDeploy: false` | `render.yaml` at main `8856a58`; `docs/operations/RENDER_DEPLOYMENT_MANIFEST.md` | CODE_OBSERVED |
| Contabo staging SSH verification workflow exists: manual dispatch on main only, zero repo permissions, environment-scoped credentials (`contabo-staging`), pinned host key, non-root `triapp-ci`, no forwarding/TTY, read-only exact-response check | `.github/workflows/contabo-verify.yml` (PR #38 merged `8a0b9f1`, PR #39 trigger follow-up); ledger 2026-12-22 | SANDBOX_VERIFIED (YAML/Bash/guards/simulated SSH) |
| Live Contabo SSH run result | Manual dispatch did not register a run after two attempts (ledger follow-up); no successful live run recorded | **UNKNOWN** — not verified |
| Contabo host specs, region, backups, TLS, ingress, patching | No repo evidence | **UNKNOWN** |
| Render live services / balances / plan costs; Contabo contract cost | No repo evidence; agents must not invent balances or prices | **UNKNOWN** |
| Supabase authoritative state, schema `triapp`, RLS | ADR-002; issue #8 owner/live | CODE_OBSERVED; live staging unverified |
| Single scheduler today: Render cron dispatcher (5 min) + worker `TRINITY_WORKER_SCHEDULER_ENABLED=true` | `render.yaml` | CODE_OBSERVED — fencing design still required before any second plane |

## Options

### A. Render-native (current, default until decision)
Keep all four services on Render; Contabo unused or staging-verify only.
- Pros: matches constitution (`AGENTS.md` §2), blueprint already
  validated (`npm run render:validate`), managed TLS/health/rollback,
  no host patching burden, `autoDeploy: false` owner-triggered deploys.
- Cons: per-service plan costs UNKNOWN; cold-start/plan limits UNKNOWN;
  vendor lock-in to Render blueprint semantics; worker is a web-shaped
  uvicorn process, not a native queue consumer.
- Risks: none new. This is the only option with any verified evidence.

### B. Contabo primary + Render failover
Move api/worker/scheduler to a Contabo VPS (systemd/compose), keep
Render blueprint as cold failover.
- Pros: single-host cost predictability (amount UNKNOWN), full host
  control, persistent disk, no per-service metering surprises.
- Cons: owner/agents own patching, TLS renewal, firewall/private
  ingress, log rotation, backup of host state, and uptime; live SSH
  path is still UNKNOWN (no successful verification run recorded);
  failover is unproven — two planes invite split-brain scheduling.
- Risks: highest operational burden; a single VPS is a single point of
  failure unless failover is drilled, which it has not been.

### C. Hybrid (recommended for evaluation, not yet for adoption)
Render stays primary for api/web/cron; Contabo hosts only
non-authoritative, restartable workloads (e.g. staging verification,
batch/sandbox jobs) behind the same fail-closed flags. Promote
workloads to Contabo only after the staging commissioning checklist
(`docs/operations/STAGING_COMMISSIONING_20261222.md`) passes live.
- Pros: keeps verified plane authoritative; Contabo earns trust with
  evidence before holding production state or schedule authority.
- Cons: two planes to patch/monitor; cost of both (UNKNOWN).
- Risks: scope creep into dual-primary; mitigated by fencing below.

## Single-scheduler fencing (mandatory in B and C)

Exactly one plane may dispatch schedules at any time. Before any
Contabo workload runs a scheduler:
1. Scheduler authority is a single database lease row (owner plane +
   fencing token, monotonically increasing); dispatchers must present
   the current token, stale-token dispatches are rejected and alerted.
2. The non-authoritative plane runs with scheduler flags off
   (`TRINITY_WORKER_SCHEDULER_ENABLED=false`, no cron), verified by
   config check, not by convention.
3. Failover = owner action: revoke lease, increment fencing token,
   enable scheduler on the new plane, record in the ledger. No
   automatic dual-active failover.
4. Idempotency keys on scheduled jobs remain mandatory so a fencing
   mistake degrades to duplicates-suppressed, not double-spend
   (prepaid USD 5/day ceiling and budget reservations still apply).

## Migration stages (only after owner sign-off)

0. **Evidence:** successful live `contabo-verify.yml` run recorded;
   host inventory (OS, patching, firewall, TLS, backups) documented.
1. **Staging on Contabo:** full staging commissioning checklist green
   against a staging Supabase (issue #8), private ingress only.
2. **Shadow:** Contabo runs read-only/synthetic probes; metrics
   compared with Render for an owner-set window; no schedule authority.
3. **Workload promotion:** one non-authoritative workload at a time,
   each with rollback (flag flip back to Render) drilled.
4. **Authority move (Option B only):** fencing lease transfer during an
   owner-approved window; Render kept warm for one release cycle.

Rollback at every stage: flip flags/DNS back to Render (blueprint
unchanged, `autoDeploy: false`), revoke Contabo lease token, verify
`/health/ready` and error rate per
`docs/operations/EXPAND_CONTRACT_ROLLBACK.md`. Schema rollback remains
restore-from-backup into staging, never hand-edits.

## Cost unknowns (no invented numbers)

Render plan prices/balances, Contabo contract price/renewal, egress,
Supabase tier/PITR cost, and monitoring vendor cost are all UNKNOWN in
repo evidence. The USD 5/day prepaid ceiling governs provider/AI spend
(ADR-003); whether infrastructure hosting counts inside or beside that
ceiling is an owner decision to record here. Decision requires actual
invoices/quotes attached by the owner — agents do not estimate them.

## Decision criteria

Decide A vs B vs C only when all are answered with evidence:
- [ ] Live Contabo SSH verification run succeeded and is recorded.
- [ ] Staging commissioning checklist green on the candidate plane.
- [ ] Scheduler fencing implemented and duplicate-dispatch tested.
- [ ] Backup/restore drill timed on staging (RPO/RTO recorded).
- [ ] Actual monthly cost of each option from invoices/quotes.
- [ ] Patching/TLS/monitoring owner named for any self-hosted plane.
- [ ] Rollback to Render drilled, not just described.

## Recommendation

**Stay on Option A now; evaluate Option C.** Render-native is the only
plane with verified evidence and matches the constitution. Contabo
should earn promotion through staging evidence (checklist + fencing +
drills), not by declaration. Option B is not recommended until live
verification, fencing, and a drilled failover exist.

## Owner sign-off

- Decision (A / B / C): ____________
- Infrastructure cost inside USD 5/day ceiling? (yes/no): ____________
- Signed: ____________  Date: ____________
- Until signed: status stays PROPOSED, runtime config unchanged,
  production NO-GO.
