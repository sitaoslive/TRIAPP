# Infrastructure Preservation Inventory (Phase 0)

**Audit Date:** 2026-12-18  
**Audit Mode:** Strictly read-only. Zero existing resources were modified, overwritten, or provisioned.

## Verification Legend

- **LIVE_VERIFIED** — Directly inspected via an authorized API/MCP in this session.
- **ARTIFACT_REFERENCED** — Observed in read-only local/sibling repository artifacts (`trinity-hq` or GitHub metadata); live runtime state not directly queried in this session.
- **UNVERIFIED_BLOCKED** — No active credential/connector authorized in this session; preserved untouched until owner grants access.

## Inventory Table

| Domain / System | Status | Verified / Observed Findings | Preservation Action |
| :--- | :--- | :--- | :--- |
| **GitHub (`sitaoslive`)** | `LIVE_VERIFIED` | Authenticated as `sitaoslive` (20 repos: 14 private, 6 public). Private greenfield repo `sitaoslive/TRIAPP` created and cloned locally. Existing repos (`trinity-hq`, `trinity-ai-platform`, `sita-os-core`, `sita-os-foundation`, `sita-os-insights`, `sita-os-phases`, `sitaos`, `anitaxfly`, `prompt-design-studio`, `elegant-brand-showcase`, `velvet-admin-studio`, `cinematic-brand-studio`, etc.) left untouched. | Preserve all existing repos untouched; build TRINITY REBIRTH cleanly in private `sitaoslive/TRIAPP` with independent local bundle backups. |
| **Cloudflare** | `LIVE_VERIFIED` | Account `34a764021c9c9dab67da5773dfa401a4` (`alphavisionmethod@gmail.com`). Active DNS zones: `alphavisionm.com`, `alphavisionmethod.com`, `sitaos.com`, `trinityai.studio`. Workers: `avm-smartlead-qa-verifier`. Pages: `alphavisionm` (`alphavisionm.pages.dev`). D1: none. KV: none. R2: not enabled (HTTP 403 / code 10042). | Preserve existing zones, Worker, and Pages project untouched. Do not enable R2 or alter DNS without explicit owner authorization. |
| **Supabase** | `UNVERIFIED_BLOCKED` / `ARTIFACT_REFERENCED` | `supabase_mcp` plugin is installed but awaiting user sign-in. Local `trinity-hq` docs reference project `fboljvcgbtoijbfbojjs` (dedicated project with existing workspace/owner membership and migrations `000091`–`000093`). | Preserve existing project untouched. Develop TRINITY REBIRTH schema cleanly in `TRIAPP/supabase/migrations/` and target an isolated staging/dev database once Supabase sign-in is completed. |
| **GoHighLevel (GHL)** | `UNVERIFIED_BLOCKED` / `ARTIFACT_REFERENCED` | No live GHL credentials accessed. `trinity-hq` docs reference location `n4sb0M0P3oQhIux2e1Um`, 4 pipelines, 41 workflows (10 published, 31 draft), sending domain `mg.trinityai.studio`, and `ops/ghl/organic-drafts.mjs`. | Preserve untouched. Never enable outbound GHL dispatch until sender, physical address, unsubscribe path, and HMAC relay are verified. |
| **n8n** | `UNVERIFIED_BLOCKED` / `ARTIFACT_REFERENCED` | No live n8n instance credentials accessed. `trinity-hq/ops/n8n/` contains `hq-readiness.json` and `hq-worker-scheduler.json` templates (inactive placeholders). | Preserve templates as read-only reference. Do not import or activate schedules until owner provides verified n8n access. |
| **Vercel** | `UNVERIFIED_BLOCKED` / `ARTIFACT_REFERENCED` | No connected Vercel account in this session. `trinity-hq` contains `vercel.json` and references `https://trinity-hq-one.vercel.app`. | Preserve untouched. Do not deploy or modify existing Vercel projects. |
| **Render** | `UNVERIFIED_BLOCKED` / `ARTIFACT_REFERENCED` | No connected Render account in this session. `trinity-hq/render.yaml` defines standby cron `trinity-hq-standby` (`25 * * * *`, starter plan, `autoDeploy: false`). | Preserve blueprint as reference. Do not provision paid Render services without authorization. |
| **Stripe** | `UNVERIFIED_BLOCKED` / `ARTIFACT_REFERENCED` | No live Stripe API access in this session. `trinity-hq` docs reference live account `acct_1SuYBYAUN274E4Tr` (ALPHA VISION METHOD LLC) and 12 offers without verified Stripe price IDs. | Preserve untouched. Checkout remains disabled by default until tax policy and price mappings are confirmed. |
| **Neokens / OpenAI / Anthropic / OpenRouter / Wokey** | `UNVERIFIED_BLOCKED` / `ARTIFACT_REFERENCED` | Env manifests exist in `trinity-hq/.env.example`. No live API keys read or called. | Preserve untouched. All inference paths remain fail-closed behind prepaid financial governor controls. |
| **Apify / LTX / fal.ai / ElevenLabs** | `UNVERIFIED_BLOCKED` / `ARTIFACT_REFERENCED` | Env manifests and `ops/apex/apify-usage.mjs` exist in `trinity-hq`. No live keys read or called. | Preserve untouched. Paid media/research providers remain blocked until budget caps and explicit authorization exist. |
| **Firebase** | `UNVERIFIED_BLOCKED` | No active Firebase project or credentials verified in inspected local/remote artifacts. `trinity-hq/docs/TRI_POCKET_INDEPENDENT_COMPANION.md` confirms native FCM push is uncommissioned. | Do not provision Firebase or fake push delivery. Hermes notification router enforces fail-closed transport verification. |
| **Existing Digital Products** | `ARTIFACT_REFERENCED` | 12 service offers noted in `trinity-hq` docs (without verified Stripe price IDs) plus sibling repos (`trinity-ai-platform`, `prompt-design-studio`, `anitaxfly`, `elegant-brand-showcase`, etc.). | Preserve all product assets and repos untouched. |
| **Android Artifacts** | `ARTIFACT_REFERENCED` | Local `trinity-hq/mobile/android/` Gradle project (`app/`, `build.gradle`, `gradle.properties`, `settings.gradle`, `sign-release.sh`, `verify-apk.py`). | Preserve untouched as read-only reference for future mobile commissioning. |

## Blocking External Authorizations Required for Live Integration

1. **Supabase MCP Sign-In:** Sign in to the `supabase` plugin to inspect existing project `fboljvcgbtoijbfbojjs` or target an isolated staging database.
2. **Vercel / Render / n8n / GHL / Stripe / Provider Credentials:** Only connect when ready for staging commissioning; local and CI development proceeds safely in complete isolation.
