# Deployment Runbook — TRIAPP (PHASE2 batch 5)

> Status honesty: this runbook is **implemented as documentation only**.
> Nothing here has been executed against staging/production. Production
> remains **NO-GO** until the owner gates in `docs/REMEDIATION_20261220.md`
> and `docs/OWNER_ACCEPTANCE_CHECKLIST.md` are satisfied. No step in this
> document authorizes deploy, spend, publish, or live changes by itself —
> each requires explicit owner authorization (AGENTS.md rules 6, 11, 18).

## 0. Cross-references (do not duplicate)

| Topic | Canonical doc |
|---|---|
| Legacy Render provisioning detail | `docs/operations/DEPLOYMENT_RUNBOOK.md`, `docs/operations/RENDER_DEPLOYMENT_MANIFEST.md` |
| Environment topology / isolation | `docs/ENVIRONMENTS.md` |
| Backup / restore / DR | `docs/BACKUP_AND_RECOVERY.md` |
| Owner gates before production GO | `docs/REMEDIATION_20261220.md`, `docs/OWNER_ACCEPTANCE_CHECKLIST.md`, `docs/operations/OWNER_ACTION_REQUIRED.md` |
| Env var registry / drift check | `scripts/env-manifest.json` + `scripts/check-env-manifest.mjs` (PHASE2 ops batch), `.env.example`, `render.yaml` env group `trinity-core-secrets` |
| Migration guard | `scripts/migration-guard.mjs` + `scripts/migration-baseline.json` (PHASE2 ops batch) |
| Android build/CI/device | `apps/android/README.md`, `docs/ANDROID_CI_PROPOSAL.md` |
| Integrated sandbox evidence | `apps/api/test/phase2-e2e-sandbox-25-scenarios.test.ts` (S01–S23 automated, S24/S25 blocked) |

## 1. Platform decision: Render-only (no `vercel.json`)

The web app (`apps/web`, Next.js) is deployed as Render service
`trinity-web` in the same Blueprint as `trinity-api`,
`trinity-nexus-worker`, and `trinity-scheduler-dispatcher`
(`render.yaml`, `autoDeploy: false` everywhere). Adding a Vercel config now
would create a competing deployment path (AGENTS.md rule 14), split env
management (`NEXT_PUBLIC_TRIAPP_API_URL`, CORS allowlist), and double the
smoke/rollback surface for no verified benefit. **Decision: no
`vercel.json`; Render-only until the owner explicitly chooses otherwise.**
If that changes: create the Vercel project from `apps/web`, set only
`NEXT_PUBLIC_TRIAPP_API_URL`, add the Vercel origin to
`TRINITY_CORS_ALLOWED_ORIGINS`, keep API/worker/cron on Render, and update
this section in the same PR.

## 2. Preflight (must all pass, in order)

```bash
npm ci
npm run lint:guards          # secrets / placeholders / unsafe bypasses
npm run build                # contracts -> api -> web (workspace order matters)
npm run typecheck
npm run test                 # includes phase2 E2E S01-S23 + Android static
npm run test:coverage        # thresholds are a floor, not the 95/90 target
npm run render:validate
node scripts/check-env-manifest.mjs   # env drift: .env.example vs render.yaml vs code
node scripts/migration-guard.mjs      # no destructive/renamed applied migrations
npm run deploy:preflight     # boots compiled API, health smoke
npm run commission:verify    # must FAIL without core secrets; report otherwise
npm run backup:verify        # git bundle + sha256 manifest integrity
```

Plus: PR CI green including `android-integrity` (assemble + unit tests) and
Postgres migration job; working tree clean; release tag prepared (§8).
Any red gate = stop. No bypassing failed tests (AGENTS.md rule 16).

## 3. Migrate (staging first, always)

1. Apply pending `supabase/migrations/*` to **staging** only. Never edit an
   applied migration; forward-fix with a new timestamped file.
2. Expand/contract: additive changes first (new columns/tables/policies),
   deploy code that tolerates both shapes, contract (drop/rename) only in a
   later release after soak. No destructive migration without owner approval
   (AGENTS.md rule 12).
3. Verify on staging: table/RLS parity, cross-workspace denial with real
   JWTs, `GET /health/ready` 200, phase2 E2E against staging-shaped schema.
4. Production migration only after staging soak (§6) + explicit owner GO.
   Take/verify a DB backup first (`npm run backup:db`; restore drill per
   `docs/BACKUP_AND_RECOVERY.md`).

## 4. Deploy (manual, ordered; `autoDeploy: false`)

Order: **database → `trinity-api` → `trinity-nexus-worker` →
`trinity-scheduler-dispatcher` (cron) → `trinity-web`**.
Trigger each deploy explicitly in Render; wait for health before the next.
Env values come only from the `trinity-core-secrets` group (`sync: false`);
never commit values. Fail-closed defaults stay: `STRIPE_ALLOW_LIVE=false`,
`TRINITY_PREPAID_ONLY=true`, USD 5/day ceiling, no auto top-ups.

## 5. Smoke (after each service, then end-to-end)

Health semantics: `GET /health/live` = process up (no dependency check);
`GET /health/ready` = DB reachable within timeout — this is the Render
healthcheck path for `trinity-api` and the only "can serve traffic" signal.
A green live + red ready means **do not route traffic; investigate DB**.

```bash
curl -fsS https://<trinity-api>/health/live
curl -fsS https://<trinity-api>/health/ready        # database.status = up
curl -fsS https://<trinity-web>/                    # 200, login surface
# Authenticated (owner token), read-only:
#   GET /v1/integrity/capabilities?workspaceId=<ws>  honest lifecycle states
#   GET /v1/schedules/catalog                        timezone + count sane
#   GET /v1/commerce/pnl?workspaceId=<ws>            baseline USD 0 until real sales
#   GET /v1/integrity/synthetic-probe                synthetic, labeled
```

Worker/cron smoke: enqueue one synthetic zero-cost job, confirm it leases
and completes exactly once and the outbox drains (or dead-letters with an
alert) without manual endpoint calls. Confirm emergency halt endpoint
responds and is **not** left halted after the check.

## 6. Staging soak plan

- Duration: minimum 72h continuous on staging with production-shaped schema
  and provider **sandbox/test-mode** credentials only; spend cap USD 0
  unless owner sets an explicit prepaid cap (≤ USD 5/day policy).
- Traffic: synthetic labeled probes only (phase2 E2E scenarios S01–S23
  replayed against staging on a schedule, cron ticks every 5 min, one
  synthetic zero-cost job/hour, daily backup + restore-to-scratch drill).
- Watch: `/health/ready` flaps, 5xx rate, p95 latency, oldest pending
  outbox/job age, DLQ count, reservation leaks (expired `held`), budget
  governor rejections, worker heartbeat age, cron tick duration/overlap.
- Exit criteria: zero unexplained 5xx, zero DLQ growth, no stale-lease
  pileup, restore drill within RPO/RTO targets, rollback drill (§7)
  executed once and timed. Record evidence with SHA + date in
  `docs/IMPLEMENTATION_LEDGER.md`; synthetic results never count as revenue.

## 7. Rollback

1. **Stop the bleeding first:** emergency halt paid execution
   (`POST /v1/controls/emergency`, platform-admin) if money/comms are at risk.
2. **App rollback:** Render → service → Events → Rollback to previous
   deploy, in reverse order (web → cron → worker → api). Previous release
   tag (§8) identifies the target.
3. **Schema:** no down-migrations. If the new schema breaks the old app,
   forward-fix migration + redeploy; this is why §3 mandates expand/contract.
4. **Data:** restore only from verified backup into an isolated target,
   compare, then cut over — never restore over production blind.
5. Re-run §5 smoke; write the incident + timings into the ledger.

## 8. Version / tag plan

- SemVer for the monorepo (`package.json` version), Android `versionName`
  mirrors it and `versionCode` increments monotonically per APK build.
- Tag every production candidate: `v<semver>` on the exact deployed SHA,
  annotated with staging soak evidence link; no tag = no production deploy.
- Changelog entry per tag in `docs/IMPLEMENTATION_LEDGER.md` (what changed,
  migration list, env additions, rollback target = previous tag).
- Current state: no tags exist yet (audit D-015); first tag is an owner
  action after PR #14 review/merge decision — not done in PHASE2.

## 9. Env checklist (pointer)

Do not maintain a second list here. Source of truth:
`scripts/env-manifest.json` (validated by `scripts/check-env-manifest.mjs`
against `.env.example` + `render.yaml`). Before deploy: run the check,
confirm every `sync: false` secret is set in `trinity-core-secrets`,
confirm fail-closed defaults (`STRIPE_ALLOW_LIVE=false`,
`TRINITY_PREPAID_ONLY=true`), and confirm staging/production use different
credentials and databases (`docs/ENVIRONMENTS.md`).
