# Deployment readiness — gate engine, roundtrip harnesses, release sequence

Date: 2026-12-22. State: **production NO-GO, revenue USD 0, live-verified 0%.**
Android is out of scope for this layer per owner instruction.

## What was built (sandbox-verified, enhance-only)

- `apps/api/src/modules/platform/deployment-readiness.ts` — gate engine
  (`evaluateDeploymentReadiness`), credential presence by name only, env
  manifest completeness, DB schema/RLS parity + wrong-tenant isolation
  check, provider roundtrip harnesses (GHL, Stripe, Telegram, YouTube,
  Apify, LTX, OmniRoute/Qwen4 exact, ACA, DataForSEO, GSC) with mock
  transports and live mode gated off without credentials + owner approval,
  backup hash verification, rollback drill, soak profile check, branch
  protection fixture check.
- `scripts/deployment-readiness.mjs` (`npm run deploy:readiness`) — local
  report; can never print GO from local state alone.
- Reused, not duplicated: agent-fabric staging pipeline + provider matrix,
  infra-prep `staging-preflight.mjs`/SLO/ADR-005/observability,
  `commission:verify`, `deploy:preflight`, backup verify, integrity/counts.

Gate states are honest: `not_configured`, `sandbox_verified`,
`live_verified`, `blocked_owner`. Sandbox evidence cannot satisfy a live
gate; agents cannot attest owner-only gates; expired or wrong-SHA evidence
blocks. Tests prove a fake GO is impossible on each of those paths.
Ambiguous provider POSTs return `reconciliation_required` with zero
retries — reconcile by readback first.

## Exact owner sequence to GO (evidence required per step)

1. **Rotate secrets** exposed in `e2e3b2b` at Supabase/Neokens/LTX; store
   new values only in server env; confirm "rotated" (never send values).
   Evidence: owner attestation + non-sensitive probe.
2. **Store credentials** per `CREDENTIAL_COMMISSIONING.md` (ACA,
   DataForSEO caps 0, GSC readonly, GHL, Stripe test, Telegram, YouTube,
   Apify, LTX, OmniRoute). Evidence: presence-by-name report.
3. **Staging**: provision Supabase staging, apply migrations, prove
   schema/RLS parity (issue #8), decide Contabo vs Render (ADR-005,
   issue #3), deploy candidate with `autoDeploy: false`, health/worker/
   scheduler probes. Evidence: parity report + probe traces.
4. **Provider roundtrips** in test/sandbox accounts with signed webhooks
   and readback (Stripe test checkout→entitlement→refund first).
   Evidence: per-provider `live_verified` records with refs.
5. **Backup/restore + rollback drills** on staging data; **soak/load**
   within SLO; **alert probe** delivered. Evidence: drill reports.
6. **Branch protection + release tag** on the exact release SHA;
   counsel review. Evidence: settings screenshot/API record + tag.
7. **Owner GO** naming the exact SHA. Only then deploy; merge ≠ deploy.

Until every mandatory gate is `live_verified` and current, the gate
engine output is NO-GO and that is the correct, honest answer.
