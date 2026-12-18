# Resource Recovery Inventory (Section 3)

**Owner:** Daniela Wild  
**Audit Date:** 2026-12-18  
**Audit Mode:** Strictly read-only. Zero existing resources were modified, overwritten, reset, or provisioned.

## Official Classification Legend (Section 3)

- `Available and verified` — Directly inspected via an authorized API/MCP or local filesystem read in this session.
- `Available but unverified` — Known to exist from authorized local artifacts, but live runtime state/credentials not directly queried in this session.
- `Recoverable` — Local source copies, exports, or blueprints exist and can be legitimately migrated/adopted after review.
- `Inaccessible` — Previous upstream repository or external service cannot be reached from this session.
- `Missing` — Not found in inspected local or remote authorized scopes.
- `Requires owner authorization` — Live access, credential connection, or paid commissioning requires explicit owner approval.

## Complete Infrastructure & Asset Inventory

| Resource / Asset | Classification | Observed Evidence | Preservation & Recovery Action |
| :--- | :--- | :--- | :--- |
| **Previous Source Repository** | `Inaccessible` | Previous upstream GitHub source repository is unavailable per Directive Section 3. | Greenfield reconstruction in private `sitaoslive/TRIAPP` with independent offline `git bundle` backups. |
| **GitHub (`sitaoslive`)** | `Available and verified` | Live-verified via GitHub MCP (`sitaoslive`, 20 repos: 14 private, 6 public). New private repo `sitaoslive/TRIAPP` established; existing repos (`trinity-hq`, `trinity-ai-platform`, `sita-os-*`, `anitaxfly`, `prompt-design-studio`, etc.) preserved untouched. | Keep all existing repos untouched; use `sitaoslive/TRIAPP` as canonical greenfield repo. |
| **Cloudflare** | `Available and verified` | Live-verified via Cloudflare MCP (account `34a764021c9c9dab67da5773dfa401a4`). Active zones: `alphavisionm.com`, `alphavisionmethod.com`, `sitaos.com`, `trinityai.studio`. Worker: `avm-smartlead-qa-verifier`. Pages: `alphavisionm`. D1/KV: empty. R2: not enabled (403/10042). | Preserve zones, Worker, and Pages untouched. Do not alter DNS or enable R2 without owner authorization. |
| **Supabase** | `Available and verified` | Live-verified via Supabase MCP. Two projects found: `TelegramDiscord` (`nfloxbuxuozkfwxacxoj`, untouched) and `Trinityai` (`fboljvcgbtoijbfbojjs`, Postgres 17.12, 99 existing `public.*` tables preserved untouched). Isolated `triapp` schema created with all 18 TRINITY REBIRTH tables, RLS enabled on 18/18, `anon` blocked, and 0 `ERROR`/`WARN` advisor findings. | Keep `public.*` untouched; all TRINITY REBIRTH services connect using `DATABASE_SCHEMA=triapp` (`search_path=triapp,public`). |
| **GoHighLevel (GHL)** | `Requires owner authorization` / `Available but unverified` | Local `trinity-hq` docs reference single-sub-account location `n4sb0M0P3oQhIux2e1Um`, 4 pipelines, 41 workflows (10 published, 31 draft), sending domain `mg.trinityai.studio`, and `ops/ghl/organic-drafts.mjs`. | Preserve untouched. Audit live permissions and verify sender/address/unsubscribe before enabling outbound messaging. |
| **n8n** | `Requires owner authorization` / `Recoverable` | No live n8n access in session. `trinity-hq/ops/n8n/` contains `hq-readiness.json` and `hq-worker-scheduler.json` templates. | Preserve templates as read-only reference; audit live n8n instance once access is granted. |
| **Vercel** | `Requires owner authorization` / `Available but unverified` | No connected Vercel account. `trinity-hq/vercel.json` and reference to `https://trinity-hq-one.vercel.app` exist locally. | Preserve untouched until owner connects Vercel account. |
| **Render** | `Requires owner authorization` / `Recoverable` | No connected Render account. `trinity-hq/render.yaml` defines standby cron `trinity-hq-standby` (`25 * * * *`, `autoDeploy: false`). | Preserve blueprint; do not provision paid Render services without approval. |
| **Google Workspace** | `Requires owner authorization` | No Google Workspace plugin/account connected in this session. | Keep personal/TRINITY calendar & email integrations disabled until authorized. |
| **Neokens** | `Requires owner authorization` / `Available but unverified` | Env keys referenced in `trinity-hq/.env.example`; no live API key read or called. | Fail-closed behind USD \$5/day prepaid Financial Governor; verify wallet balance & model catalogue before enabling. |
| **Apify** | `Requires owner authorization` / `Recoverable` | `trinity-hq/ops/apex/apify-usage.mjs` exists locally; no live API token read or called. | Preserve reference; enable only through governed provider adapter with budget reservations. |
| **LTX** | `Requires owner authorization` | Env keys referenced in `trinity-hq/.env.example`; no live access verified. | Verify actual account capabilities before commissioning. |
| **fal.ai** | `Requires owner authorization` | Env keys referenced in `trinity-hq/.env.example`; no live access verified. | Verify commercial-use terms and integrate via governed adapter. |
| **ElevenLabs** | `Requires owner authorization` | Env keys referenced in `trinity-hq/.env.example`; no live access verified. | Keep voice disabled until authorized voices and budget policy are verified. |
| **Firebase** | `Missing` / `Requires owner authorization` | No Firebase config or FCM credentials found in inspected repos. `TRI_POCKET_INDEPENDENT_COMPANION.md` confirms FCM is uncommissioned. | Commission isolated Firebase project only when TRI native Android push is authorized. |
| **Payment Processors (Stripe)** | `Requires owner authorization` / `Available but unverified` | `trinity-hq` docs reference live Stripe account `acct_1SuYBYAUN274E4Tr` (ALPHA VISION METHOD LLC) and 12 offers without verified Stripe price IDs. | Preserve untouched. Confirm tax policy and verified price IDs before enabling checkout. |
| **Telegram** | `Available but unverified` / `Requires owner authorization` | `trinity-hq/docs/HQ_TELEGRAM_COMPANION.md` and GHL Telegram payment-observation workflows referenced; no live bot token inspected. | Preserve untouched; do not grant entitlements from observation workflows. |
| **Existing Digital Product Packages** | `Available but unverified` / `Recoverable` | Directive & docs identify `TRINITY TO START` (\$13), `TRINITY ACTION LAB` (\$29), `Telegram Academy`, and `PETWISE`, plus sibling product repos (`trinity-ai-platform`, `prompt-design-studio`, `anitaxfly`). | Preserve separate product IDs; verify live deliverables, prices, and checkout before activating sales. |
| **Existing Android Artifacts & APKs** | `Recoverable` | Local `trinity-hq/mobile/android/` Gradle project (`app/`, `build.gradle`, `sign-release.sh`, `verify-apk.py`) preserved read-only. No signed release `.apk` binary found in `TRIAPP`. | Preserve as reference; build TRI native Android (Kotlin + Jetpack Compose) cleanly in Phase 12. |
| **Existing Workflow Exports** | `Recoverable` | `trinity-hq/ops/n8n/*.json`, `ops/ghl/*`, `ops/render/*`, `ops/apex/*`. | Preserved read-only; reconcile before creating replacements. |
| **Existing Local Source Copies** | `Available and verified` / `Recoverable` | `C:\Users\alpha\.gemini\antigravity\scratch\trinity-hq` and `prompt-design-studio` exist locally and are untouched. | Read-only reference only; zero overwrites. |
| **Existing Deployment Artifacts** | `Recoverable` | `trinity-hq/.vercel`, `.wrangler`, `vercel.json`, `render.yaml`, `supabase/migrations/`. | Read-only reference only; zero mutations. |
| **Existing Backups** | `Available and verified` | Independent offline `git bundle` + `.sha256` backups established at `C:\Users\alpha\.gemini\antigravity\scratch\TRIAPP-backups\` via `npm run backup:verify`. | Run after every verified milestone commit and mirror to encrypted offline storage. |
