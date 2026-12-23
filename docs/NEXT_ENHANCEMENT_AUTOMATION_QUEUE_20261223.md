# Next enhancement / automation queue — 2026-12-23

Base: main `556c8f0` (PR #80 login diagnostics), staging live, owner login
retry pending. Sandbox-verified only; live-verified 0%, verified revenue
USD 0, production NO-GO. Merge never implies deploy (`autoDeploy: false`).

## Shipped in this layer

- `/health/ready` no longer dies at the shared rate-limit store during a
  DB/store outage (observed live on staging 2026-12-23: 503
  `RATE_LIMIT_STORE_UNAVAILABLE`, while `/health/live` was 200). Health
  bucket uses a capped in-memory fallback (`single_instance` scope);
  every non-health/non-auth api route stays fail-closed.
- Readiness payload now carries presence booleans only:
  `checks.database.configured`, `checks.owner.provisioned`,
  `checks.rateLimit.scope`. No connection string, email, user id or hash.

## Prioritized gaps (owner gate named, next exact step)

### P0 — staging database (durable fix for every fallback above)
- Evidence: staging DB/shared store unavailable; auth, setup, workspace
  bootstrap and now health all run on labeled single-instance fallbacks.
  `render.yaml` already declares `DATABASE_URL` (sync:false, names only)
  and documents: no staging DB yet, Supabase decision parked,
  `NODE_ENV=development` until a real staging DB exists.
- Next: browser check (parent, daniela@trinityai.studio, Google sign-in)
  whether `DATABASE_URL` key exists in `triapp-staging-secrets`
  (presence only, never value). If absent: owner decides Supabase
  staging project vs Render Postgres (free tier limits apply), owner
  pastes connection string via secure env flow, run migrations, flip
  `NODE_ENV=staging`, verify `/health/ready` 200 `ready` +
  `configured:true`, then retire reliance on fallbacks (they stay as
  outage insurance). Never point staging at production DB.

### P0 — owner login certification (NC-02)
- Owner retries TRI app login once on staging `556c8f0`:
  503 `OWNER_HASH_MALFORMED` = re-paste full hash (length 130);
  401 = password mismatch, reset via confirm-password setup page;
  success screen = physical-device login certified. Record screen.

### P1 — APK rebuild with error surfacing
- Kotlin login error surfacing is merged (PR #80) but the installed
  APK v0.1.0 (versionCode 1) predates it; no local JDK/Android SDK in
  the agent environment. Path: Android CI (open PR #46, stale base —
  reconcile or supersede, workflow files are owner-applied because the
  GitHub App lacks workflows permission) or owner/local SDK build;
  bump versionCode, secret-scan APK, staging API baked in, owner
  installs over v0.1.0, re-run NC-02. Play signing later.

### P1 — OmniRoute free-first commissioning
- Code: providers/model-routing + capability-brain commissioning exist;
  Qwen4 exact `Qwen/Qwen4-35B-A3B`, no substitution, unknown price is
  never zero, USD 5/day prepaid ceiling, no silent NeoKens.
- Next: owner stores `OMNIROUTE_BASE_URL`/`OMNIROUTE_API_KEY` via secure
  env flow (names already in render.yaml), then read-only commissioning
  probe: model list readback, one free-tier completion, cost ledger
  entry at verified price, FINANCE governor cap check. No paid
  inference until price is verified and owner approves the lane.

### P1 — n8n readback (Contabo)
- n8n runs on Contabo staging (private Tailscale); Render blueprint has
  zero n8n runtime dependency by design. Next: read-only workflow
  inventory + last-execution status via n8n API key stored securely,
  reconcile against `docs/integrity/WORKFLOW_REGISTRY.json`, name
  drift. No workflow activation/edits without exact-batch approval.

### P1 — provider keys (secure, one lane at a time)
- Names already declared sync:false: Stripe, GHL, LTX, ElevenLabs,
  Apify, OpenAI, NeoKens. Owner enters each via secure vault/env flow
  only; agent verifies presence + test-mode readback, never values.
  Order by first-sale need: Stripe test → GHL → ElevenLabs/LTX.

### P1 — first sale loop (revenue USD 0 until settled)
- Sandbox journey exists (commercial-pilot harness: opt-in → checkout →
  signed webhook → entitlement → receipt → refund → reconciliation;
  simulated checkout can never grant real entitlement).
- Next: one real offer at market-checked price (TO START), Stripe
  test-mode end-to-end with signed webhook readback, refund test, then
  owner approval for Stripe live + exact publish batch. Certify one
  payment→delivery loop before scaling lanes.

### P2 — agent orchestra handler depth
- Honest state: 69 executable handlers = 26 completes_action +
  43 durable_review inspect-only (evidence persisted,
  externalActionTaken=false); 25 brains, 0 live-verified.
- Next: deepen inspect-only handlers one lane at a time behind
  SENTINEL veto + FINANCE governor + HERMES consent, each with
  transport commissioning + readback before flipping live-verified.

### P2 — Jarvis watches
- Command center/connection modules exist (heartbeat, health dashboard,
  auto-fix gate). Next: wire watches to readiness truth (this layer),
  staging DB, login failures, provider balances, first-sale events;
  alerts owner-only, exact-batch for any outbound. Daily verification
  already scheduled ~07:37 America/Bogota.

## Standing gates
No publish/outbound/spend beyond USD 5/day prepaid cap, no live
trading, no Stripe live, no production deploy/GO, no workflow-file
pushes (owner-applied), merge only CI green on exact head.

## DB TLS staging fix (2026-12-23)
Staging `/health/ready` degraded: database down, "self-signed certificate in certificate chain", DATABASE_URL configured. Cause: no `ssl` Pool option; URL `sslmode=require` = verify-full in current pg. Fix: `DB_SSL_MODE` (`disable|no-verify|verify-ca|verify-full`, unset = URL-driven) + `DB_SSL_CA`; production rejects `disable`/`no-verify`. Staging: set `DB_SSL_MODE=no-verify` in `triapp-staging-secrets` (non-secret), deploy, verify ready database up. Durable: provider CA + `verify-full`.
