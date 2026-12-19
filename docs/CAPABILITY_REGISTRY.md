# Capability Registry — TRINITY REBIRTH

Every runtime capability must be registered here with its truthful operational state. Unregistered or unverified capabilities are forbidden in production.

## Status Definitions

- `ACTIVE_LOCAL` — Implemented, tested, and verified in local/CI execution.
- `PLANNED` — Scheduled in the master implementation sequence; no stub code exists.
- `BLOCKED_EXTERNAL` — Requires external credentials, plugin sign-in, or explicit owner authorization before commissioning.

## Registry

| Capability ID | Domain | Description | Status | Gate / Dependency |
| :--- | :--- | :--- | :--- | :--- |
| `CAP-CORE-CONFIG` | Foundation | Zod-validated fail-closed configuration loader | `ACTIVE_LOCAL` | Phase 1 verified |
| `CAP-CORE-HEALTH` | Foundation | HTTP liveness (`/health/live`) and DB-backed readiness (`/health/ready`) | `ACTIVE_LOCAL` | Phase 1 verified |
| `CAP-CORE-DB` | Foundation | PostgreSQL (`pg.Pool`) connectivity + real SQL test adapter (`node:sqlite`) | `ACTIVE_LOCAL` | Phase 1 verified |
| `CAP-OPS-BACKUP` | Governance | Independent local Git bundle backup + SHA-256 verification | `ACTIVE_LOCAL` | Phase 0/1 verified |
| `CAP-AUTH-SESSION` | Security | Signed bearer token verification & fail-closed auth middleware | `ACTIVE_LOCAL` | WP-2A verified |
| `CAP-WORKSPACE-RBAC` | Multi-Tenancy | Workspace isolation, role enforcement & PostgreSQL RLS | `ACTIVE_LOCAL` | WP-2B verified |
| `CAP-FIN-GOVERNOR` | Finance | Prepaid-only spend governor, caps, atomic hold/commit/release ledger | `ACTIVE_LOCAL` | WP-2C verified |
| `CAP-EVENT-OUTBOX` | Messaging | Transactional outbox, idempotent deduplication, retry/DLQ | `ACTIVE_LOCAL` | WP-2D verified |
| `CAP-NEXUS-CORE` | Orchestration | Deterministic job state machine, leases, heartbeats, budget gate | `ACTIVE_LOCAL` | WP-2E verified |
| `CAP-HERMES-CORE` | Communications | Quiet-hours, opt-out suppression & fail-closed dispatch router | `ACTIVE_LOCAL` | WP-2F verified |
| `CAP-EXT-SUPABASE` | External DB | Live Supabase `triapp` isolated schema (22 tables, 22 RLS policies, 0 security advisor findings) on `Trinityai` (`fboljvcgbtoijbfbojjs`) | `ACTIVE_LOCAL` | Live-verified via Supabase MCP (`WP-3B`) |
| `CAP-EXT-STRIPE` | Commerce | Live checkout & webhook settlement | `BLOCKED_EXTERNAL` | Requires tax confirmation & Stripe keys |
| `CAP-EXT-GHL` | CRM | Outbound GoHighLevel messaging & booking relay | `BLOCKED_EXTERNAL` | Requires verified sender, address, unsubscribe & HMAC |
| `CAP-EXT-AI-MEDIA` | AI Providers | Neokens, Apify, LTX, ElevenLabs execution | `BLOCKED_EXTERNAL` | Requires owner budget policy & prepaid verification |
| `CAP-EXT-PUSH` | Mobile | Native Android/FCM or iOS/APNs push notifications | `BLOCKED_EXTERNAL` | Requires Firebase/APNs commissioning & device tests |
| `CAP-TOOL-GATEWAY` | Security | Deterministic Tool Gateway (schema, RBAC, approval, budget, halt gates) | `ACTIVE_LOCAL` | WP-2H verified |
| `CAP-EMERGENCY-CONTROLS` | Governance | Owner emergency halts (global paid, comms, missions, workspace, agent, provider) | `ACTIVE_LOCAL` | WP-2H verified |
| `CAP-CI-GUARDS` | Quality | Automated static secret, placeholder & strict-typing CI scanner | `ACTIVE_LOCAL` | WP-2I verified |
| `CAP-REST-API-V1` | API | Authenticated workspace-scoped `/v1/...` HTTP endpoints | `ACTIVE_LOCAL` | WP-3A verified |
| `CAP-MEMORY-SCOPED` | Intelligence | Workspace-scoped memory with epistemic types & owner_private isolation | `ACTIVE_LOCAL` | WP-4A verified |
| `CAP-APEX-MISSIONS` | Orchestration | Universal project provisioning, APEX missions & SENTINEL verification gate | `ACTIVE_LOCAL` | WP-4A verified |
| `CAP-COMMERCE-LEDGER` | Finance | Order -> Verified Payment -> Entitlement -> Refund & exact P&L ledger | `ACTIVE_LOCAL` | WP-4B verified |
| `CAP-MODEL-GATEWAY` | AI Providers | Canonical fail-closed Model Gateway & cost-aware catalogue routing | `ACTIVE_LOCAL` | WP-4C verified |
| `CAP-OWNER-WEB` | Web UI | Next.js 15 Owner Console (Trinity design system, 5 destinations, live health probe) | `ACTIVE_LOCAL` | WP-5A verified (`next build` + `tsc`) |
| `CAP-TRI-ANDROID` | Mobile | TRI Native Android Kotlin/Compose shell (Trinity theme, 5 destinations, fail-closed) | `PLANNED` | Source implemented; APK build requires JDK 17 + Android SDK + physical device |
| `CAP-PYTHON-WORKER` | Worker | Python 3.12 FastAPI + psycopg pool + NEXUS/Outbox/Audit/Hermes worker | `ACTIVE_LOCAL` | WP-5C verified (`pytest` 12/12 passed) |
| `CAP-GOVERNANCE-AUDIT` | Governance | Immutable `audit_logs` trail & owner `approval_requests` workflow (API + Worker + Supabase RLS) | `ACTIVE_LOCAL` | Live-verified DB + E2E HTTP + Pytest |

## Part IV runtime discovery (reconciliation candidate)
`GET /v1/capabilities?workspaceId=...` now aggregates the existing execution protocol descriptors, reviewed model catalogue, workspace skills and MCP registrations, and native workflow catalogue. Only a completed scoped NEXUS job with a matching successful SENTINEL inspection is returned as a recorded capability execution. Registration, configuration, or DB health alone is not live capability evidence. MCP registration is metadata-only; an enabled entry is not a commissioned transport. Use `GET /v1/mcp/servers?workspaceId=...` and re-register legacy global entries in their authorized workspace rather than inferring scope. APEX advisory planning retrieves available descriptors dynamically.
