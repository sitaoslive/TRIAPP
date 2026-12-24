# Jarvis wiring registry + Muse bridge queue — 2026-12-23

Dani approved processing the prepared wiring patch (apply, test, merge
only CI green, staging deploy by parent). Sandbox-verified; production
NO-GO; verified revenue USD 0.

## What shipped
- `apps/api/src/modules/jarvis/wiring-registry.ts` — honest link states
  (live_verified only with named evidence), blockers, owner gates.
- `GET /v1/jarvis/wiring` — owner-session wiring + bridge status.
- `apps/api/src/modules/jarvis/bridge-queue.ts` — governed Muse bridge:
  Jarvis enqueues → Muse operator polls (`GET /v1/jarvis/bridge/queue`)
  → claims (`POST /v1/jarvis/bridge/claim`) → executes inside Dani's
  gates → writes back (`POST /v1/jarvis/bridge/write-back`) → Jarvis
  reads (`GET /v1/jarvis/bridge/message`).
- Publish/send/spend/deploy intents return `approval_required` and are
  never queued as executable work; exact one-tap approval still governs.
- Idempotent enqueue (client key) and write-back replay; workspace
  isolation; capped queue (100), 24h TTL, text/result limits.
- Jarvis Show-me (PWA v2.1.0) renders the wiring card from the
  front-app payload: every link, state, score, blockers, bridge mode.

## Honest limits (not 100/100)
- Queue store is single-instance in-memory: resets on deploy. Durable
  DB store is the named next step before any production claim.
- Operator poll is not yet live-run: next step is a Muse cron/hook
  polling with the owner session and writing results back.
- No new secret introduced; all bridge routes require owner session +
  workspace access. Samsung install proof (NC-02) still Dani's step.
- Wiring overall remains partial: agency Automation blocked
  (TKT-048853), push sender needs owner VAPID keys, money loop at
  0 orders / USD 0 until first verified sale.
