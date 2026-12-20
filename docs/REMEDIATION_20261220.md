# Remediation 2026-12-20 — owner actions & release gates

Status: code implemented on local branch `trinity-omni/full-remediation-20261220`, sandbox-verified.
Production remains **NO-GO** until every gate below is verified with owner authorization.

## Owner actions (exact)
1. Review branch diff; authorize push + PR (branch protection: require CI jobs incl. Android/Postgres/scans).
2. Set production env: `TRINITY_OWNER_EMAIL/USER_ID/PASSWORD_HASH` (scrypt), `TRINITY_PLATFORM_ADMIN_USER_IDS`, `TRINITY_CORS_ALLOWED_ORIGINS`, `INTERNAL_WORKER_SECRET` (>=32 chars, same api/cron/worker), `INTERNAL_WORKER_URL`.
3. Supabase: reconcile duplicate refund/chargeback rows, apply migration `20261220000024` in staging, verify RLS with role impersonation, confirm `triapp` PostgREST exposure, enable PITR and test restore (`npm run backup:db` + `pg_restore` into staging).
4. Render: confirm worker ingress is private, health `/health/ready`, scheduler enabled, no duplicate backup workspace workloads.
5. Commission integrations one by one with test credentials first: GHL (sub-account + location + webhook key), Stripe test keys + checkout URLs (`STRIPE_ALLOW_LIVE=false` until explicit approval), Telegram bot, YouTube OAuth, OmniRoute/Neokens verified model catalogs JSON, Hermes webhook, storage service-role.
6. Seed prepaid wallet via platform-admin route before any paid execution; approval threshold env decision (default: paid reservations require approval in production).
7. Android: build signed APK in CI, install on owner Samsung, physical-device acceptance (widget, biometric, notifications, offline).
8. Decide public-schema mirror drop (A-010) after reconciliation — destructive, separate approval.
9. Staging soak + rollback drill, then explicit production GO authorization.

## Financial invariants (unchanged)
USD 5/day prepaid ceiling enforced at reservation AND settlement; no top-ups, no ads, no live charges without explicit approval; revenue baseline USD 0 until verified transactions.
