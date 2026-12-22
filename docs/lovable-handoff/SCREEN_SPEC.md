# Screen Spec — TRI Owner Client (blueprint §16)

Core tabs: **Home, APEX, Businesses, Studio, Control**. Revenue, Growth,
Viral/YouTube, Models, etc. nest inside the appropriate tab; never 15
top-level tabs. One primary microphone affordance. First screen answers:
what needs me, what has truly completed, impact, what can I say.

> Naming note (honest discrepancy): the existing web console and Android app
> use destinations `HOME, APEX, WORKSPACES, STUDIO, CONTROL, REVENUE, QUANT`
> (`OwnerConsole.tsx`, `TriModels.kt`). The blueprint §16 core-tab set names
> the third tab **Businesses** and nests Revenue. A Lovable client should
> follow §16 (Businesses) and treat the current labels as legacy, or the
> owner decides otherwise — do not silently mix both.

## Screen groups and required functionality

| Group | Required functionality |
|---|---|
| Secure sign-in and session | Build-configured API origin; owner login and workspace discovery (never ask for raw workspace IDs); encrypted credential/session storage; biometric gate where the stack supports it; refresh rotation, revoke/login/logout/device status; clear cached data on logout. |
| Home | Briefing, highest-priority 3 tasks, waiting approvals, verified revenue/cost status, current missions, next action, private notifications; offline stale labels; universal search. |
| APEX conversation | Persistent threads, text / hold-to-talk → review → send, voice playback, attach authorized files/images, streaming or polling as the backend supports, business/person context picker, plans, evidence, action review, cancel/stop, no fake completion. |
| Personal HQ | Separate life brain, schedule/commitments/ideas and decisions, authorized connectors, privacy scopes, quiet hours, explicit sync source/time. Strictly isolated from commercial/client workspaces. |
| Business HQ and workspaces | Portfolio and project selector, brand/product/campaign, agents, financial and operational status; user cannot switch to an unauthorized workspace. |
| Command center / Missions | Goals, DAG dependencies, task timeline, current agent/worker, retry/cancel/review, redacted logs, trace/artifact evidence, risk and resource/cost info. |
| Creative Studio | Brief builder, moodboard/references with rights, image review comparison, regenerate region, storyboard/timeline/preview, voice/subtitles, export manifest, QA faults and approval. Real assets via signed URLs; no temporary provider secrets in the client. |
| Viral/YouTube | Channel connection/readiness, editorial calendar, topic research, transcripts, clips, thumbnail variants, upload-ready package, pending approval/scheduled/published readback, true analytics only. |
| Revenue/Products/Press | Portfolio, validated opportunities, SKU/offer creation, KDP book projects/print QA, digital products, marketplaces and guided manual actions, royalty/report imports, order/fulfillment status. |
| Growth/CRM | Legal source, prospect/qualification, customer 360, proposal, pipeline, GHL mappings, consent/opt-out, funnel and campaign/social schedule, analytics and reconciliation. Outbound stays disabled by default; consent + suppression govern any outreach. |
| Finance/Wealth | Revenue vs settlement vs margin, expenses, reserved budget, genuine provider balances, cost per accepted output, attribution, forecasts labeled as forecasts, refunds, financial halt; restricted sensitive details. |
| Agents/Skills/Models | Roster, tasks, health/permissions, skills with version/tests, integration status and owner actions, model-routing explanation, quotas and traces, evals and costs. |
| Control & alerts | Global/workspace/paid/communication/provider halt, approval queue with immutable artifact/revision and max spend, confirmation and auth; health, incident, backup/restore status, support; approvals clearly separated from settings. |
| Customer portal (separate tenant surface) | Only that client's projects, proofs/revisions/payments/entitlements/downloads and service messages; never load the owner's accounts or life brain. Separate build/tenant — not a tab in the owner app. |
| QUANT research (isolated feature flag) | Paper mode only, research/backtests with provenance, logs and simulated P&L separately labeled; **no live-trade button enabled**; controls limited to permitted simulation. |

## Voice-first rules

- One tap to talk to APEX; bilingual (ES/EN) speech-to-text plus typed input.
- Explicit recording state; transcript review before sensitive commands send.
- Natural audio response with stop/replay; visible mission plan and approval
  request; real-time status and evidence.
- Voice is owner-activated only: no hidden continuous microphone, no
  always-listening, no impersonation.
- AI thinking / queued / review / blocked / completed are visually distinct;
  no progress animation pretending execution happened.

## Honesty rules (no fake data)

- Never show fake revenue, fake customers, or fake model balances. Verified
  revenue baseline is **USD 0** until real settled transactions exist.
- Unknown or unimplemented backend capability = explicit feature-disabled
  state with a backend ticket reference, never fabricated data.
- Forecasts, simulations, and paper-trading results are labeled as such
  wherever they appear, and never counted as revenue.

## States every screen must implement

- **Offline**: cached data labeled stale with last-sync time; drafts encrypted;
  only idempotent, non-consequential operations queue; before any pending
  external mutation, recheck policy/approval/expiry and reconciliation.
  No offline false success.
- **Error**: actionable message per HTTP semantics (see
  `API_CONTRACT_SNAPSHOT.md`); retry only where safe/idempotent.
- **Empty**: honest empty state explaining what would populate it.
- **Stale**: visible staleness indicator; bounded polling/websocket only
  where the backend actually supports it; no fake live graphs.
- Deep links, notifications, and background jobs revalidate session and
  workspace; pending actions never silently execute. Widgets/quick actions
  (native only) open a secure in-app destination with no sensitive
  lock-screen data.

## Accessibility and design targets

- 44–48dp minimum touch targets; accessible contrast on near-black surfaces;
  orange as a focal accent, not everywhere.
- English/Spanish, scalable text, reduced-motion respect, adaptive
  phone/tablet, dark editorial design (see `DESIGN_TOKENS.md`).
- Haptics and polished transitions where supported; performance over visual
  gimmicks; progressive disclosure of advanced detail.

## What exists today vs spec-only (inspected at main `23807a6`)

Exists in repo (code present; **not** live/device certified):

- `apps/web` (Next.js): single owner console page + showroom page.
  Components: `OwnerConsole` (7 destinations incl. REVENUE/QUANT,
  login/workspace selection, panels), `TriIntelligence` (conversation UI
  with browser speech recognition, added in PR #40), `RevenueQuantWorkspace`,
  `DesignShowroomStudio`; `lib/api-client.ts`, `lib/action-registry.ts`.
- `apps/android` (Kotlin/Compose, `studio.trinityai.tri`, compile/target
  SDK 35, min SDK 26): `MainActivity` with the same 7 destinations,
  `TriScreens`, `TriApiClient`, biometric gate + secure session store,
  WorkManager sync, FCM service, quick-action widget. Actual
  auth/device/push behavior remains uncertified on a physical device.

Spec-only / not present as finished client surfaces (do not claim otherwise):
dedicated Personal HQ, Missions DAG view, Viral/YouTube studio, Growth/CRM,
Finance/Wealth, Agents/Skills/Models, and customer-portal screens as
first-class mobile surfaces; several exist only as backend route families
and/or panels inside the web console. A Lovable client builds these against
the API contract — it does not inherit them from existing UI code.
