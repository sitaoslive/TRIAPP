# Canonical Integration Registry (Prompt 02 Section 28)

Registering an integration does **not** mean it is connected or commissioned. Unverified integrations fail closed.

| Integration ID | Provider | Supported Capabilities | Auth Method | Cost Policy | Health / Status | Known Limitations |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `INT-SUPABASE` | Supabase (`Trinityai` `fboljvcgbtoijbfbojjs`) | PostgreSQL 17.12 (`triapp` isolated schema, 25 tables, 25 RLS policies) | Postgres DSN / Scoped MCP OAuth | \$0 (existing project, isolated schema) | `LIVE_VERIFIED` | Legacy `public.*` (99 tables) preserved untouched; backend uses `search_path=triapp,public` |
| `INT-GITHUB` | GitHub (`sitaoslive/TRIAPP`) | Private source repository, CI workflows | OAuth / SSH | \$0 | `LIVE_VERIFIED` | Existing 19 repos preserved untouched |
| `INT-CLOUDFLARE` | Cloudflare (`34a764021c9c9dab67da5773dfa401a4`) | DNS zones, Workers, Pages | OAuth / Scoped API Token | \$0 | `AVAILABLE_UNMODIFIED` | Existing zones/Worker/Pages untouched; R2 disabled |
| `INT-HERMES` | Hermes Agent Runtime (`services/python-worker`) | FastAPI worker, NEXUS tick, outbox drain, governed execute | Internal service auth / Postgres | Prepaid <= \$5/day | `ACTIVE_LOCAL` | Upstream model provider adapter uncommissioned (fails closed `503`) |
| `INT-STRIPE` | Stripe | Checkout, verified payment webhooks, refunds | API Key + Webhook HMAC | Transaction fees | `BLOCKED_EXTERNAL` | Requires owner tax confirmation & verified price IDs |
| `INT-GHL` | GoHighLevel | CRM records, native commercial automations | OAuth / Private Integration + HMAC | Existing plan | `BLOCKED_EXTERNAL` | Requires verified sender, address, unsubscribe & live audit |
| `INT-N8N` | n8n | Approved external integration workflows | API Key / Signed Webhooks | Existing plan | `BLOCKED_EXTERNAL` | Reference templates preserved read-only; live instance not connected |
| `INT-NEOKENS` | Neokens | Multi-model AI inference gateway | Bearer API Key | Prepaid <= \$5/day | `BLOCKED_EXTERNAL` | Requires live wallet verification & owner approval |
| `INT-APIFY` | Apify | Web scraping / actor runs | Bearer API Token | Prepaid <= \$5/day | `BLOCKED_EXTERNAL` | Requires live token & budget policy |
| `INT-LTX` | LTX | Video generation | API Key | Prepaid <= \$5/day | `BLOCKED_EXTERNAL` | Capabilities unverified |
| `INT-FAL` | fal.ai | Media generation | API Key | Prepaid <= \$5/day | `BLOCKED_EXTERNAL` | Commercial terms & credentials unverified |
| `INT-ELEVENLABS` | ElevenLabs | Voice synthesis | API Key | Prepaid <= \$5/day | `BLOCKED_EXTERNAL` | Voice disabled until authorized |
| `INT-FIREBASE` | Firebase (FCM) | Native Android push notifications | Service Account | \$0 free tier | `BLOCKED_EXTERNAL` | Uncommissioned |
| `INT-VERCEL` | Vercel | Web frontend deployment | OAuth / Token | Existing plan | `BLOCKED_EXTERNAL` | Account not connected in session |
| `INT-RENDER` | Render | Persistent worker hosting | API Key | Existing plan | `BLOCKED_EXTERNAL` | Blueprint preserved read-only |
| `INT-GWORKSPACE` | Google Workspace | Personal HQ calendar / email / drive | OAuth 2.0 | Existing plan | `BLOCKED_EXTERNAL` | Disabled until owner authorizes |
| `INT-TELEGRAM` | Telegram | Owner notifications / companion bot | Bot Token | \$0 | `BLOCKED_EXTERNAL` | Never grants commercial entitlements from observation |
