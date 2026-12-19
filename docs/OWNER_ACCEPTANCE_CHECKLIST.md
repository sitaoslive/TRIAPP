# TRINITY REBIRTH — APEX OMNI: Owner Acceptance Checklist

**Owner:** Daniela Wild  
**Primary Domain:** `https://trinityai.studio`  
**Authoritative Database:** Supabase `Trinityai` (`fboljvcgbtoijbfbojjs`), isolated `triapp` schema (`53/53` tables, `53/53` RLS policies).

## 1. Software & Sandbox Acceptance (Verified)
- [x] **Owner Authentication & Strict RBAC:** HMAC-SHA256 JWT (`AuthTokenService`), fail-closed on missing/invalid/expired tokens.
- [x] **Multi-Workspace Isolation (including LEX Supreme Colombia):** Verified across 6 isolated workspaces; LEX sanitized executive handoff blocks all unredacted PII/emails/phones/cédulas (`403`).
- [x] **USD $5/day Prepaid Financial Governor:** Verified under 100 concurrent reservations and 50 randomized property-based trials; zero automatic top-ups; emergency halt blocks paid execution immediately.
- [x] **Universal AI Agent Manager (Part 05):** 6 operating modes (`FREE_ONLY`..`EMERGENCY`), L1 Exact SHA-256 Cache + Request Coalescing + L2 Calibrated Semantic Cache, Circuit Breaker, OmniRoute & Neokens real HTTP adapters (fail-closed when unconfigured), and 8 deterministic `$0` slash commands.
- [x] **Trinity Cinema (Part 04):** OpenAI Images + Direct LTX Video adapters (`fal.ai` strictly forbidden), 21-state campaign machine, SENTINEL keyframe gate before paid video generation, GHL version-pinned scheduling.
- [x] **Revenue Intelligence & High-Ticket Sales:** Verified Offer Registry (`WOW_REEL`, etc.), deterministic Opportunity Scoring (non-compliant rejected), consent-aware Lead Pipeline (unsolicited spam blocked), Proposal pricing anchored to verified offers.
- [x] **Bilingual APEX Executive Interface (ES/EN):** Morning Briefing, End-of-Day Review, and natural Section 2 commands (`"what is the most important thing I need to do today?"`, `"show me the evidence"`, `"generate money"`, `"pausa todas las operaciones pagadas"`) wired to live backend engines.
- [x] **Universal System Integrity Engine (Part 06):** `J01`–`J35` journey registry, `$0` synthetic probes, Release Gate evaluator, policy-bounded Autonomous Repair guard, static dependency graph (`0` cycles, `0` fitness violations, `0` disconnected UI actions, `53/53` TS↔Python table parity), Impact Analysis CLI, V8 coverage, and offline `git bundle` + SHA-256 backup verification.

## 2. Live Production Acceptance (Pending Owner Credentials & Hardware)
- [ ] Populate `.env` with live provider credentials (`DATABASE_URL`, `TRINITY_AUTH_TOKEN_SECRET`, `OMNIROUTE_API_KEY`, `NEOKENS_API_KEY`, `OPENAI_API_KEY`, `LTX_API_KEY`, `STRIPE_SECRET_KEY`, `GHL_API_KEY`, `GHL_LOCATION_ID`, `ELEVENLABS_API_KEY`, `APIFY_API_TOKEN`, `N8N_API_KEY`).
- [ ] Provision Linux VPS + Cloudflare Tunnel (`ai.trinityai.studio`) for `deploy/omniroute/docker-compose.yml`.
- [ ] Run live bounded provider verification and promote `J04`, `J05`, `J11`, `J14`–`J16`, `J20`, `J24`–`J25` from `externally_blocked` to `live_verified`.
- [ ] Build and install `apps/android/` on physical Android device (JDK 17 + Android SDK) to certify `J21`, `J33`, `J34`.
