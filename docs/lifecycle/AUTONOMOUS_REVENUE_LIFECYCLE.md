# Autonomous Revenue Lifecycle + GHL + Learning + Self-Healing + Providers

Owner directive 2026-12-22 §§5,6,8,9,10. Sandbox-verified contracts in
`apps/api/src/modules/revenue-engine/lifecycle.ts`; routes under
`/v1/revenue/lifecycle/*`, `/v1/ghl/lifecycle/*`, `/v1/learning/lifecycle/*`,
`/v1/platform/self-healing/*`, `/v1/platform/commissioning/*`.
Live-verified 0%, real revenue USD 0, production NO-GO. Simulated/sandbox
outcomes are labelled and never counted as revenue or learning evidence.
Outreach and Social Planner publishing are OFF by default (consent +
suppression + approval). Self-healing never modifies production, financial
protections, or security policy without owner authorization.

Per-row status is served by `GET /v1/revenue/lifecycle/status` (20 rows:
§5 x11, §6 x7, §8, §9, §10) and asserted in
`apps/api/test/revenue-lifecycle-ghl.test.ts`.

## Authoritative deployment design (§10 reconciliation)

- **Contabo = primary runtime** (API/Web/worker/scheduler authority).
- **Render = workflows-only.** Alpha Render workspace primary, Daniela
  Render workspace backup. Credit monitoring + controlled, owner-gated
  failover; no unnecessary paid services.
- **Duplicate-execution prevention:** single scheduler authority with
  leases + idempotency keys; only the lease holder runs scheduled jobs.
- **Contabo recovery:** restore from Supabase PITR + repo bundle; staging
  verification before any release gate; rollback contract in §9 pipeline.
- **Legacy flag:** current `render.yaml` still declares API/Web/worker/
  scheduler services. `validateDeploymentDesign()` flags this as an
  owner-account action (retire/move services, confirm workspace roles and
  credits) — code does not deploy or change accounts. `autoDeploy` must
  stay false until owner GO.
- **Providers:** commissioning registry lists OmniRoute (free-first, no
  silent paid inference), Neokens, OpenAI, Claude, LTX, ElevenLabs, Apify,
  GHL, Stripe, Supabase, Render, Contabo, Firebase, YouTube, Telegram with
  env names only. Credentials present != live verified. CI having 0/18
  secrets is not proof about production accounts.

## Owner gates
Secret rotation `e2e3b2b`; GHL/Stripe/provider credentials + live
commissioning; staging URL + test account; Render/Contabo account actions
above; Samsung physical; production GO.
