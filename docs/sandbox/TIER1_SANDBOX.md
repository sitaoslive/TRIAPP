# Tier-1 sandbox — everything testable, nothing real contacted

State: **sandbox-verified only. Live-verified 0%, verified revenue USD 0,
production NO-GO.** Tier 1 proves wiring; only Tier 2 (staging test-mode
accounts) + Samsung physical acceptance prove live behaviour.

## One command up / down

```bash
npm run sandbox        # up + health + report + clean down (CI-friendly)
npm run sandbox:up     # up and stay up; Ctrl-C = down
npm run sandbox:test   # scenario suite SB-A..SB-F (Vitest)
npm run sandbox:pg:up  # optional ephemeral Postgres (Docker machines)
npm run sandbox:pg:down
```

What starts: API on loopback (fresh in-memory DB, full core schema, seeded
synthetic owner + two workspaces), fake provider server on loopback
(GHL, Stripe, Supabase-auth, YouTube, Telegram, Apify, LTX, ElevenLabs,
Firebase, marketplaces, OmniRoute), egress guard allowing loopback+fakes
only — a call to a real provider host throws `EgressBlockedError`.
Outbound/social hard off, trading paper-only/off, prepaid USD 5/day cap,
deterministic seed ids. Teardown discards the DB; nothing persists.

Expo against it: `EXPO_PUBLIC_TRI_API_URL=<printed api url>` +
`EXPO_PUBLIC_TRI_ENV=sandbox` (config only, no secrets in the app).

## Scenario evidence (apps/api/test/tier1-sandbox-scenarios.test.ts)

| ID | Scenario | Tier-1 result |
|---|---|---|
| SB-A | Commercial journey: lifecycle status, experiment stop-loss, checkout→entitlement→refund→reconcile, scorecard route; real net USD 0 | Pass (sandbox) |
| SB-B | GHL fake roundtrip + sandbox port create/read-after-write, cross-business transition denied, capabilities | Pass (sandbox) |
| SB-C | Missions/approvals lists, emergency halt read-back, NEXUS heartbeats surface | Pass (sandbox) |
| SB-D | Frontend T-01/T-02/T-05/T-06/T-12/T-17 slices vs sandbox API; T-03/T-15/T-16 physical = Blocked NC-02 | Partial pass; physical Blocked |
| SB-E | Failure injection 429/500, duplicate-webhook shape, signed Stripe webhook helper, recovery | Pass (sandbox) |
| SB-F | Egress to Stripe/GHL/any real host blocked, bad token 401, health | Pass (sandbox) |
| SB-G | Tier-2 staging commissioning | Blocked: owner credentials/staging |

Reused, not duplicated: phase2 25-scenario suite, deployment-readiness
roundtrip harnesses, lifecycle/GHL sandbox port, ephemeral-PG RLS tests,
phone acceptance T-01..T-18. Worker-crash/DLQ/backup-restore/rollback
drills remain covered by their existing suites (nexus, deployment-readiness,
db-restore-drill) and are referenced, not re-implemented here.

## CI

`docs/sandbox/sandbox-ci-workflow.yml` is ready for the owner to paste into
`.github/workflows/` (Muse's GitHub App cannot push workflow files).
Until then `npm run sandbox:test` runs inside the normal Vitest suite.

## Tier-2 staging commissioning checklist (owner; do not execute from Tier 1)

1. Rotate exposed secrets `e2e3b2b` first (urgent, repo is public);
   confirm "rotated", never send values.
2. Provision staging (Contabo primary / Render workflows-only per design
   doc), Supabase staging project, apply migrations, prove schema/RLS parity.
3. Store test-mode credentials in staging env only (Stripe test, GHL
   sandbox sub-account, Telegram test bot, YouTube test channel, Apify,
   LTX, ElevenLabs, Firebase, OmniRoute free) — confirm only "stored".
4. Set staging API URL as `EXPO_PUBLIC_TRI_API_URL`, create staging-only
   test owner account, re-run T-01..T-18 + SB-A..SB-F against staging.
5. Provider roundtrips with signed webhooks + readback, one at a time,
   caps on, outbound/social still off until separately authorized.
6. Backup/restore + rollback + soak drills on staging; alert probe.
7. Samsung physical acceptance NC-02 (install, biometric, push, widget).
8. Branch protection + release tag on exact SHA; owner GO naming the SHA.
   Merge ≠ deploy; `autoDeploy: false` stays until GO.
