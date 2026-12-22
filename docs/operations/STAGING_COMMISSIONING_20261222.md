# Staging Commissioning Checklist — 2026-12-22 (Layer 10 preparation)

Status: **preparation only.** Nothing here has been executed against a
live system by agents. Production NO-GO; revenue USD 0; live-verified
0%. Issues #3 (Render/Contabo) and #8 (Supabase/RLS) are owner/live.
Run `npm run staging:preflight` first — it checks local repo/config
invariants only (no network) and lists the BLOCKED owner/live items.
Passing it is not commissioning.

Sequence matters: do not skip ahead. Each step records date, operator,
evidence link/output, and pass/fail in the implementation ledger.

## Gate 0 — Secret rotation first (owner, blocking everything)
- [ ] Rotate every value exposed in git history (commit `e2e3b2b`
      `.env.example`: database URL, Supabase keys, provider keys) in the
      owning accounts. Never send values to agents/chat.
- [ ] Confirm rotation done (names only) in the ledger; old values
      revoked, not just superseded.
- [ ] New values stored only in the platform env group / secret store
      (`sync: false` in `render.yaml`); `.env.example` stays placeholders
      (`npm run staging:preflight` checks this locally).

## Gate 1 — Supabase staging (issue #8, owner/live)
- [ ] Separate staging project/schema; production data never copied in
      without an owner-approved sanitization step.
- [ ] Apply migrations in order; `npm run migrations:guard` green;
      expand/contract annotations per EXPAND_CONTRACT_ROLLBACK.md.
- [ ] RLS enabled + policies verified per table (anon grants = 0);
      workspace isolation probed with two synthetic workspaces.
- [ ] PITR/backup settings screenshotted/recorded (tier-dependent;
      cost UNKNOWN until owner confirms plan).
- [ ] Restore drill: `db:restore-drill` against ephemeral staging
      databases, timed, row-count verified; record RPO/RTO honestly.
      Sandbox evidence so far: drill fails closed without
      `TRIAPP_DRILL_EPHEMERAL=1` + ephemeral-named URLs (exit 2);
      `backup:db:dry-run` fails closed without `DATABASE_URL` (exit 1);
      repo bundle `backup:verify` verified locally. No live DB touched.

## Gate 2 — Runtime plane decision + private ingress (issue #3)
- [ ] ADR-005 signed by owner (A Render-native / B Contabo primary /
      C hybrid) with actual costs attached; until then Render-native.
- [ ] If Contabo involved: live `contabo-verify.yml` run succeeds and
      is recorded (today: UNKNOWN); host patching/firewall/TLS owner named.
- [ ] Private ingress: worker/internal endpoints not publicly reachable;
      only api/web public over TLS; internal secret required on
      `/metrics` and worker routes (fail-closed already in code).
- [ ] `autoDeploy: false` confirmed on every staging service; deploys
      owner-triggered from a tagged/known SHA.

## Gate 3 — Worker heartbeat + single-scheduler fencing
- [ ] Worker heartbeat visible in staging logs/metrics for an owner-set
      soak window; missed-heartbeat alert fires in a drill.
- [ ] Exactly one scheduler authority (ADR-005 fencing): lease +
      fencing token, non-authoritative plane scheduler flags off,
      duplicate-dispatch test recorded.
- [ ] Cron dispatcher 5-minute cadence observed; dead-letter count 0
      or explained; outbox drain verified with synthetic events.

## Gate 4 — TLS, health, observability
- [ ] TLS valid on public staging hosts; HTTP redirects/refused.
- [ ] `/health/live` 200, `/health/ready` 200 with database up;
      readiness 503 drill (stop DB access) recorded.
- [ ] `ALERT_WEBHOOK_URL` (https, HMAC-signed) set to an owner-monitored
      receiver; staging 5xx drill delivers `high_error_rate` /
      `readiness_down`; external uptime probe on `/health/ready` live.
- [ ] SLO measurement window starts (docs/operations/SLO.md targets;
      `evaluateSlo` error-budget logic in
      `apps/api/src/logging/observability.ts`); no compliance claimed
      until a real window exists.

## Gate 5 — Provider probes (read-only, owner credentials)
- [ ] Credentials stored by owner in env group only; commissioning
      verifier (`npm run commission:verify`) shows groups ready without
      printing values.
- [ ] Read-only probes only (model lists, balance reads where the
      provider supports them, webhook signature test events in sandbox
      mode). No spend, no outbound, no publication: all
      `*_ENABLED=false` / budget-0 flags stay until separate owner
      authorization per capability.
- [ ] Prepaid ceiling verified: `TRINITY_PREPAID_ONLY=true`, daily
      ceiling <= 500 cents, no auto top-up anywhere.

## Gate 6 — Exit criteria
- [ ] All gates above evidenced in ledger; rollback to previous deploy
      drilled and timed; branch protection on `main` enabled by owner.
- [ ] Owner explicit GO for staging use. Production GO is a separate,
      later decision — staging green never implies production GO.
