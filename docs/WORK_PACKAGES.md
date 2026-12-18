# Implementation Work Packages (Section 77 & Section 88)

Every work package specifies requirement ID, canonical capability, dependencies, affected modules, security/cost implications, acceptance criteria, required tests, and rollback strategy.

| WP ID | Requirement IDs | Canonical Capability | Dependencies | Status | Affected Modules |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **WP-0** | `RTM-001`..`RTM-003` | Infrastructure Recovery Inventory, ADRs, Governance Constitution & Offline Backups | None | `VERIFIED` | `AGENTS.md`, `docs/*`, `scripts/backup-repo.mjs` |
| **WP-1** | `RTM-004`..`RTM-010` | Minimal Real Backend Foundation, Validated Config, Errors, Redacted Logs, DB & CI | `WP-0` | `VERIFIED` | `packages/contracts`, `apps/api/src/{config,errors,logging,db,http}`, `.github/workflows/ci.yml` |
| **WP-2A** | `RTM-011` | Fail-Closed Authentication & Signed Session Verification | `WP-1` | `VERIFIED` | `apps/api/src/modules/auth/` |
| **WP-2B** | `RTM-012` | Universal Workspace Isolation, RBAC & PostgreSQL RLS Migration | `WP-2A` | `VERIFIED` | `apps/api/src/modules/workspaces/`, `supabase/migrations/` |
| **WP-2C** | `RTM-013` | Financial Constitution: USD \$5/day Prepaid Governor & Concurrency-Safe Reservations | `WP-2B` | `VERIFIED` | `apps/api/src/modules/financial/` |
| **WP-2D** | `RTM-014` | Versioned Event Architecture: Transactional Outbox, Deduplication & DLQ | `WP-2B` | `VERIFIED` | `apps/api/src/modules/events/` |
| **WP-2E** | `RTM-015` | NEXUS Durable Execution Core: Leases, Heartbeats & Budget-Gated Jobs | `WP-2C`, `WP-2D` | `VERIFIED` | `apps/api/src/modules/nexus/` |
| **WP-2F** | `RTM-016` | Hermes Core: Suppression, Quiet Hours & Fail-Closed Dispatch Router | `WP-2B`, `WP-2D` | `VERIFIED` | `apps/api/src/modules/hermes/` |
| **WP-2G** | `RTM-017` | All 21 Section 10 Versioned Shared Contracts | `WP-1` | `VERIFIED` | `packages/contracts/src/` |
| **WP-2H** | `RTM-018` | Deterministic Tool Gateway (Section 20) & Owner Emergency Controls (Section 84) | `WP-2B`, `WP-2C` | `VERIFIED` | `apps/api/src/modules/{tools,control}/` |
| **WP-2I** | `RTM-019` | Automated Static CI Guards (Secret Scan, Placeholder Scan, Strict Typing) | `WP-1` | `VERIFIED` | `scripts/ci-guards.mjs`, `.github/workflows/ci.yml` |
| **WP-3A** | `RTM-020` | Authenticated Workspace-Scoped REST API Routes & E2E HTTP Integration Tests | `WP-2A`..`WP-2H` | `VERIFIED` | `apps/api/src/http/routes.ts`, `apps/api/src/app.ts` |
| **WP-4A** | `RTM-021` | Scoped Organizational Memory, Projects, APEX Missions & SENTINEL Verifier | `WP-2B`, `WP-2D` | `VERIFIED` | `apps/api/src/modules/{memory,missions}/`, `supabase/migrations/000002` |
| **WP-4B** | `RTM-022` | Commercial Order-to-Entitlement & Verified Financial P&L Ledger | `WP-2B`, `WP-2D` | `VERIFIED` | `apps/api/src/modules/commerce/` |
| **WP-4C** | `RTM-023` | Canonical Provider Adapter Framework & Model Gateway | `WP-2C`, `WP-2H` | `VERIFIED` | `apps/api/src/modules/providers/` |
| **WP-5A** | `RTM-024` | Next.js 15 Owner Web Application (`apps/web`) | `WP-1`, `WP-3A` | `VERIFIED` | `apps/web/` |
| **WP-5B** | `RTM-025` | TRI Native Android Kotlin/Compose Foundation (`apps/android`) | `WP-1` | `IMPLEMENTED_SDK_PENDING` | `apps/android/` |
| **WP-5C** | `RTM-026` | Python 3.12 / FastAPI Persistent Worker & Hermes Adapter (`services/python-worker`) | `WP-1`, `WP-2C` | `VERIFIED` | `services/python-worker/`, `.github/workflows/ci.yml` |
| **WP-3B** | `RTM-027` | Live Supabase Staging Audit, Migration Apply & Isolated RLS Role Tests | Owner Supabase Sign-In | `LIVE_VERIFIED` | `supabase/migrations/`, `triapp` schema on `fboljvcgbtoijbfbojjs` |

## Security, Cost & Rollback Invariants

- **Security:** Every work package fails closed, requires zero hardcoded credentials, and includes adversarial denial tests.
- **Cost:** All Phase 0–2 work packages operate at **USD \$0.00** external spend.
- **Rollback:** Each work package lands as an atomic commit on `main` backed by a verified offline `git bundle` snapshot (`npm run backup:verify`); any change can be cleanly reverted via `git revert <sha>`.
