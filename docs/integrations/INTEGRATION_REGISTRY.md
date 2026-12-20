# Integration Registry — truthful status (B-017/B-018/B-019)

Registering an integration does **not** mean it is connected, commissioned or
live-verified. Status in code is derived by
`apps/api/src/modules/integrations/registry.ts` from credential presence only:

- `blocked_unconfigured` — required env missing; every call fails closed with
  an explicit blocked error. No fake success is ever returned.
- `configured_unverified` — credentials present; **not** proof of a working
  live connection.
- `sandbox_verified` / `live_verified` — only with a recorded evidence entry
  (timestamp + operation) from an authorized call. Never inferred, never
  claimed from documentation alone.
- `declared_not_consumed` — env key exists in `.env.example` but no adapter in
  this codebase consumes it (see `DECLARED_NOT_CONSUMED_ENV` in registry.ts).
- `zero_runtime_disabled` — n8n. There is no n8n execution or failover path in
  code (B-019). Legacy `N8N_BACKUP_*` keys are ignored if set.

Revenue baseline: **USD 0 verified** until a payment-processor source reports
otherwise. Synthetic/sandbox data is always labelled `synthetic_sandbox` and
never counts as revenue.

| Integration | Adapter (code) | Required env | Behaviour without credentials |
| :--- | :--- | :--- | :--- |
| GoHighLevel | `modules/integrations/ghl-adapter.ts` | `GHL_API_KEY`, `GHL_LOCATION_ID` (+ `GHL_WEBHOOK_PUBLIC_KEY` for webhooks) | Blocked; contacts/opportunities/pipelines/workflows/social read+write implemented, workflow enrollment & social scheduling approval-gated |
| Stripe Checkout | `modules/integrations/stripe-checkout.ts` | `STRIPE_SECRET_KEY` (+ `STRIPE_CHECKOUT_SUCCESS_URL`, `STRIPE_CHECKOUT_CANCEL_URL`) | Blocked; test-mode keys cannot charge live; live needs `STRIPE_ALLOW_LIVE=true` + owner approval |
| YouTube | `modules/youtube/youtube-api-adapter.ts` | `YOUTUBE_ACCESS_TOKEN` (OAuth) | Blocked; API key alone cannot publish; upload/schedule approval-gated |
| Supabase Storage | `modules/integrations/storage-adapter.ts` | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Blocked; signed URLs only from provider |
| OpenAI Images | `modules/cinema/providers.ts` | `OPENAI_API_KEY` | Creative pipeline stage blocked explicitly |
| LTX direct | `modules/cinema/providers.ts` | `LTX_API_KEY` | Blocked; fal.ai routing rejected in code |
| ElevenLabs | `modules/integrations/external-adapters.ts` | `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | Blocked |
| Apify | `modules/integrations/external-adapters.ts` | `APIFY_API_TOKEN` | Blocked; allowlisted actors only |
| Render Workflows | `modules/integrations/external-adapters.ts` | `RENDER_API_KEY`, `RENDER_WORKFLOW_SERVICE_ID` | Blocked; NEXUS worker is the only fallback |
| n8n | — (no code path) | — | Zero-runtime enforced in code |

All external calls go through `modules/integrations/http-client.ts`:
per-attempt timeout, bounded retries (network/429/5xx, Retry-After honoured),
rate-limit surfacing, cost-attribution hook, and secrets never logged or
included in errors.

Previously this document claimed `LIVE_VERIFIED` states and account
identifiers that could not be verified from the repository; those claims were
removed (B-018). Re-adding a verified claim requires recorded evidence.
