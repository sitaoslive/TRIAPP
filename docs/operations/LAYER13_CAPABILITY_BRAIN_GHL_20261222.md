# Layer 13 — Autonomy + Capability Brain + Full GHL sandbox (2026-12-22)

Sandbox-verified, fail-closed, production NO-GO, verified revenue USD 0,
live-verified 0%. Enhance-only; no second fabric or brain. No live calls,
spend, publish, outbound, deploy or paid inference in this layer.

Owner confirmations: 2026-12-22 12:55 America/Bogota queue as Layer 13
after Layer 12, checkout as-is, push + PR + merge only if CI green;
14:37 proceed with TRIAPP-auto checkout as-is for Layer 13. This commit
set is local only until the parent flow pushes.

Reused (named, not duplicated): Layer 11 agent-fabric MissionQueue
(leases/idempotency) + sentinelGate; Layer 12 revenue modules +
attribution-core; deployment-readiness gate engine + provider roundtrip
harnesses (runProviderRoundtrip, credentialPresenceReport); P0 GHL
adapter / sync-registry / webhook-gateway trust layer (PR #51);
Apify allowlist adapter; LTX cinema adapter; OmniRoute/Qwen4 exact-id
registry; capability-store/registry; TRI conversation and Web HQ
surfaces unchanged (no route wiring added — data layer only).

Built under `apps/api/src/modules/capability-brain/`:

1. `cards.ts` — capability cards for Apify, LTX, GHL, Stripe,
   Etsy/Gumroad/Shopify, OmniRoute incl. exact Qwen4, YouTube, Telegram:
   purpose, use/not-use triggers, inputs/outputs, preconditions, cost
   estimate + budget source (unknown price blocks), approval level,
   consent/compliance, success evidence, fallback chain, rate limits,
   verification state + date, next-action owner. "Known" requires
   golden-task eval pass AND commissioning pass.
2. `planner.ts` — APEX plans, NEXUS executes on fabric MissionQueue,
   SENTINEL verifies readback evidence before success. USD 5/day cap
   test policy, money/publish/outbound approval gates, unapproved
   outbound refused, consent/suppression checked first.
3. `eval-harness.ts` — golden tasks (Apify niche research, LTX promo
   refusal on unknown price, GHL campaign prep, checkout prep, refusal
   cases, sequencing) scored in shadow/sandbox.
4. `commissioning.ts` — not_configured / sandbox_verified /
   live_verified honest states, credential presence by name only, kill
   switch, health/quota shapes, mock transports; live blocked without
   credentials + approval with transport untouched; fake live_verified
   rejected; ambiguous POST = reconciliation_required, zero retries.
5. `ghl-sandbox.ts` — full GHL sandbox surface on the P0 trust layer:
   contacts upsert/dedup/tags/custom fields/consent/suppression,
   opportunities/pipelines, calendars, conversations (outbound off,
   drafts only), workflow trigger-prep + analyze, social planner
   approval-gated drafts, payments/invoices shapes, tasks/notes,
   two-way sync conflict rules + unique bindings + readback after
   mutation (mock), per-business isolation in one subaccount, and
   campaign -> contact -> opportunity -> payment attribution wired into
   Layer 12 attribution-core. `blocked_pending_pr45` is replaced by
   `sandbox_wired_live_blocked`; live remains blocked.
6. `mission-mode.ts` — outcome+budget+deadline missions, one-tap
   approval queue with context (owner-only decisions), emergency stop /
   per-business pause, mission theatre feed, verified-revenue cockpit
   (USD 0; sandbox never counted), daily briefing (did/earned/learned),
   USD 500k/month scenario math labeled planning scenario, never a
   forecast or guarantee.

Negative tests cover: unknown price, unapproved outbound/spend/publish,
no consent, suppressed contact, cross-business leak, fake
live_verified, sandbox revenue in cockpit, ambiguous POST no-retry.

Deferred/blocked-owner: live commissioning of every provider
(credentials + approval + readback), LTX/Qwen4 price verification,
marketplace live fees, GHL live readback, staging soak, secret
rotation, Samsung acceptance, production GO. Nothing here claims them.
