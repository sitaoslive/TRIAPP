# Approvals degraded + funnel alignment — 2026-12-24
Dani correction: existing GHL Trinity Start funnel is source of truth; no funnel redesign.
- GET /v1/approvals: owner last-known cache (bounded 50, actor+workspace+status key), labeled degraded+cachedAt; no cache = original error, never fake-empty. Decide/mutations unchanged fail-closed.
- Jarvis v5.1.0: Products funnel ladder $13/$19/$29 in funnel vocabulary, traffic to /trinity-start (store = delivery infrastructure), support@trinityai.studio, degraded approvals banner + decide disabled.
- P0 product ZIP vs funnel promise remains Business HQ GHL-attached-file verification; not solved here.
Sandbox verified only; production NO-GO, revenue USD 0.
