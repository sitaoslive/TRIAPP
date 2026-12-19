# Universal Skill Factory — Architecture Reconciliation & Specification

**Owner:** Daniela Wild (`sitaoslive/TRIAPP`, Primary Domain: `https://trinityai.studio`)
**Canonical Engine:** `apps/api/src/modules/skills/skill-factory.ts`
**Live Supabase Schema:** `triapp` (`60/60` tables, `60/60` RLS policies, `0` Security Advisor violations)

## 1. Integration Reconciliation Matrix (Section 03)

| Canonical Component | Status | Authoritative Module / Evidence |
|---|---|---|
| APEX OMNI | Existing & Verified | `apps/api/src/modules/apex/apex-executive-engine.ts` |
| TRINITY / JARVIS Router | Existing & Verified | `apps/api/src/modules/jarvis/command-router.ts` (ES/EN + Skill Factory slash commands) |
| Hermes Runtime & Sessions | Existing & Verified (Local/Sandbox); Upstream LLM Externally Blocked | `apps/api/src/modules/hermes/` |
| NEXUS Durable Orchestration | Existing & Verified | `apps/api/src/modules/nexus/nexus-orchestrator.ts` + `triapp.skill_schedules` |
| SENTINEL Verification | Existing & Verified | `apps/api/src/modules/missions/mission-engine.ts` + `apps/api/src/modules/protocol/execution-protocol.ts` |
| FINANCE Prepaid Governor | Existing & Verified | `apps/api/src/modules/financial/financial-governor.ts` (USD $5/day global prepaid cap) |
| AI Optimizer / Agent Manager | Existing & Verified | `apps/api/src/modules/agent-manager/` |
| Universal Skill Factory | Existing & Verified | `apps/api/src/modules/skills/skill-factory.ts` (`112` HTTP routes total) |
| Supabase Persistence | Live Verified (`60/60` tables + RLS) | `supabase/migrations/20261218000001..000014` |
| Trinity HQ Desktop Console | Existing & Verified | `apps/web/src/components/OwnerConsole.tsx` (`0` disconnected UI actions) |
| Python Background Worker | Existing & Verified | `services/python-worker/src/triapp_worker/app.py` (`18/18` pytest) |
| Native Android TRI | Implemented (APK build externally blocked by JDK 17 + Android SDK) | `apps/android/app/src/main/java/studio/trinityai/tri/` |
| External Providers (OpenAI, LTX, Neokens, OmniRoute, GHL, Stripe, ElevenLabs, Apify, n8n) | Implemented & Tested (Local HTTP); Live calls Externally Blocked pending `.env` keys | `apps/api/src/modules/integrations/external-adapters.ts`, `apps/api/src/modules/providers/http-adapters.ts` |

## 2. Certified Production Skills (9)

1. `commercial.client-proposal` — Section 86 vertical slice (verified offer -> branded HTML private asset -> SENTINEL -> FINANCE -> `draft_awaiting_owner_approval`).
2. `youtube.postproduction` — Titles, 3 thumbnail directions, chapters, blocked before public upload.
3. `research.podcast-summary` — Authorized transcript normalization & structured takeaways.
4. `youtube.performance-deep-dive` — Deterministic analytics across supplied columns (zero fabricated metrics).
5. `finance.daily-reconciliation` — Live workspace P&L reconciliation against USD $5/day prepaid ceiling.
6. `executive.inbox-review` — Read-only triage with prompt-injection quarantine.
7. `commercial.opportunity-review` — Consent-aware CRM lead & offer review.
8. `commercial.client-onboarding` — Verified-payment idempotent onboarding (zero private APEX intelligence leakage).
9. `customer-support.resolve-request` — Policy-bounded resolution blocking unauthorized refunds/entitlement mutations.

## 3. Portable Package Standard (`skills/client-proposal/`)

- `SKILL.md` (YAML frontmatter + procedure + restrictions)
- `manifest.yaml` (runtime governance contract)
- `schemas/input.schema.json` & `schemas/output.schema.json`
- `evaluations/cases.json`
- `CHANGELOG.md`
