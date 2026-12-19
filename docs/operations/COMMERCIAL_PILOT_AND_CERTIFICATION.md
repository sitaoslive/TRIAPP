# 7-Day First-Sale Commercial Pilot & Section 70 Certification Spec

**Baseline:** USD `$0.00` verified revenue until independently settled payments exist.
**Authorized Prepaid Provider Ceiling:** USD `$5.00/day` global (`TRINITY_PREPAID_ONLY=true`).
**Platform:** Render Native (`render.yaml`, zero `n8n` dependencies) + Supabase `triapp` (`64` tables) + GoHighLevel + Stripe.

## 1. 7-Day Low-Cost Commercial Pilot Execution Plan (Section 53)
- **Day 1 — Readiness Verification:** Verify active offers (`WOW_REEL` \$497, `CAMPAIGN_PACK` \$1,490, `CONTENT_ENGINE` \$1,190/mo, `AI_AGENT` \$1,500 + \$149/mo), margin floors (`POST /v1/acquisition/offers/recommend`), payment webhooks, and target-market eligibility (`CO` / `US`).
- **Day 2 — Bounded Discovery & Scoring:** Ingest permitted business directories via `POST /v1/acquisition/prospects` (automatic domain deduplication) and score with 7 weights + hard disqualifiers (`POST /v1/acquisition/prospects/score`). Zero purchased lead lists.
- **Day 3 — Controlled Tier A Creative Previews:** Generate speculative private previews ONLY for unsuppressed Tier A prospects with positive expected acquisition contribution (`POST /v1/acquisition/previews`), passing SENTINEL 90/100 rubric with zero hard failures.
- **Day 4 — Owner-Authorized Outreach:** Present private speculative preview links via approved GHL channels only after explicit owner authorization.
- **Day 5 — Response Classification & Proposals:** Classify replies (`POST /v1/acquisition/responses/classify` — instant suppression on opt-out/complaint) and generate branded proposals (`commercial.client-proposal`) held in `draft_awaiting_owner_approval`.
- **Day 6 — Verified Payment & Scoped Production:** Activate Cinema Studio production only after cryptographic Stripe/GHL payment settlement (`commercial.client-onboarding` idempotent against replays). Enforce scene-level revision rules (`POST /v1/acquisition/revisions/evaluate`).
- **Day 7 — Honest Financial Reconciliation:** Reconcile `GET /v1/acquisition/unit-economics` (CAC remains `undefined_zero_paying_customers` until at least 1 real paying customer settles).

## 2. Certification Matrix (Section 70)
- **Implemented & Tested Locally / Sandbox Certified:** All `124` HTTP routes, `64/64` TS↔Python table parity, `render.yaml` (`4` services, zero `n8n`), `109/109` automated tests (`91` Vitest + `18` Pytest), `0` guard/fitness/cycle violations.
- **Externally Blocked (Pending Owner Inputs):** Live Render provisioning, live `.env` provider API keys, Migration `000015` RLS policy batch retry on `supabase_mcp`, and Android APK build (JDK 17 + Android SDK).
