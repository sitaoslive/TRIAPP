# TRINITY REBIRTH — APEX OMNI 12.0: Owner Action Required

> **Honest Status Classification:** All codebase architecture, security guards, 84-table schema parity, 203 HTTP routes, 48 Web HQ actions, 25 Android TRI endpoints, 10 Python NEXUS handlers, and automated tests are **SANDBOX VERIFIED**. The items below require **Daniela Wild's external credentials or explicit authorization** to transition from `SANDBOX VERIFIED` to `LIVE VERIFIED` and `REVENUE VERIFIED`.

| # | Area | Required Owner Action | Target State After Action |
| :--- | :--- | :--- | :--- |
| 1 | **Supabase Live Schema (`Trinityai`)** | **COMPLETED (`LIVE VERIFIED`):** All `84/84` `triapp` tables (including Migration `000022` `triapp.voice_sessions`), `84/84` RLS policies, `0` `anon` grants, and `98` untouched legacy `public.*` tables are live-verified on `fboljvcgbtoijbfbojjs`. | `LIVE VERIFIED` |
| 2 | **Render Cloud Provisioning** | Authorize and deploy `render.yaml` (`trinity-api`, `trinity-web`, `trinity-nexus-worker`, `trinity-scheduler-dispatcher`) and populate the `trinity-core-secrets` env group (`SUPABASE_DATABASE_URL`, `TRINITY_AUTH_TOKEN_SECRET`, `INTERNAL_WORKER_SECRET`). | `LIVE VERIFIED` |
| 3 | **GoHighLevel (GHL) Commercial Backbone** | Supply authorized sub-account `GHL_API_KEY`, `GHL_LOCATION_ID`, and `GHL_WEBHOOK_PUBLIC_KEY` (single sub-account logical separation; zero new sub-accounts). | `LIVE VERIFIED` |
| 4 | **Stripe Payments & Webhooks** | Supply `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (test mode first for sandbox checkout verification, then live mode upon owner approval). | `LIVE VERIFIED` → `REVENUE VERIFIED` |
| 5 | **AI Model Providers (Prepaid Only, ≤ \$5/day)** | Supply authorized keys for OmniRoute / Neokens / direct LTX / OpenAI image paths and verify prepaid wallet balances with auto-top-up disabled (zero FAL). | `LIVE VERIFIED` |
| 6 | **Telegram Academy Fulfillment** | Supply `TELEGRAM_BOT_TOKEN` and confirm private channel/course assets are uploaded before enabling automated entitlement delivery. | `LIVE VERIFIED` |
| 7 | **Native Android TRI APK** | Configure permanent Android release keystore + optional Firebase Cloud Messaging credentials, build signed APK via Gradle, and complete physical Samsung device acceptance. | `LIVE VERIFIED` |
| 8 | **Personal Connectors (Optional)** | Authorize OAuth scopes for Gmail / Google Calendar / Drive if live personal agenda briefings are desired; until connected, APEX honestly reports them as disconnected. | `LIVE VERIFIED` |

---

### Quick Commissioning Verification Command
Once your keys are configured in Render `trinity-core-secrets` (or local `.env`), run:
```bash
npm run commission:verify
```
This checks every subsystem (`core_platform`, `commerce_stripe`, `commercial_ghl`, `prepaid_ai_providers`, `fulfillment_telegram`) and verifies the USD \$5.00/day prepaid-only ceiling **without ever printing secret values**.
