# Requirements Traceability Matrix (RTM)

| Req ID | Phase / WP | Requirement | Architectural Artifact / Code Path | Verification Evidence | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `RTM-001` | Phase 0 | Read-only audit of existing authorized infrastructure without overwriting resources | `docs/INFRASTRUCTURE_PRESERVATION_INVENTORY.md` | Live GitHub & Cloudflare MCP reads + read-only local artifact catalog | `VERIFIED` |
| `RTM-002` | Phase 0 | Private Git repository with independent verified backup procedure | `sitaoslive/TRIAPP`, `scripts/backup-repo.mjs`, `docs/BACKUP_AND_RECOVERY.md` | `npm run backup:verify` + `git bundle verify` | `VERIFIED` |
| `RTM-003` | Phase 0 | Project constitution, architecture, engineering rules, threat model, dependency & contract policies | `AGENTS.md`, `docs/*.md` | Files authored and reviewed | `VERIFIED` |
| `RTM-004` | Phase 1 | Shared schema-first contract package | `packages/contracts/` | `npm run build` & `npm run typecheck` | `VERIFIED` |
| `RTM-005` | Phase 1 | Strict Zod-validated environment configuration with fail-closed defaults | `apps/api/src/config/env.ts` | `apps/api/test/config.test.ts` (5 passed) | `VERIFIED` |
| `RTM-006` | Phase 1 | Structured error hierarchy and safe HTTP serialization | `apps/api/src/errors/app-error.ts` | `apps/api/test/errors-and-logger.test.ts` (5 passed) | `VERIFIED` |
| `RTM-007` | Phase 1 | Structured JSON logger with automatic secret redaction | `apps/api/src/logging/logger.ts` | `apps/api/test/errors-and-logger.test.ts` (5 passed) | `VERIFIED` |
| `RTM-008` | Phase 1 | Real database connectivity (`pg` pool + `SELECT 1` health check) | `apps/api/src/db/` | `apps/api/test/db.test.ts` (3 passed) | `VERIFIED` |
| `RTM-009` | Phase 1 | Minimal real HTTP backend (`/health/live`, `/health/ready`) | `apps/api/src/http/server.ts` | `apps/api/test/http-server.test.ts` (3 passed) | `VERIFIED` |
| `RTM-010` | Phase 1 | Mandatory CI checks (typecheck, test, build, backup verification) | `.github/workflows/ci.yml` | Local parity run of build, typecheck, test, backup | `VERIFIED` |
| `RTM-011` | WP-2A | Fail-closed authentication & signed token/session verification | `apps/api/src/modules/auth/token-service.ts` | `apps/api/test/auth.test.ts` (3 passed) | `VERIFIED` |
| `RTM-012` | WP-2B | Workspace isolation, RBAC, and PostgreSQL RLS migration | `apps/api/src/modules/workspaces/workspace-service.ts`, `supabase/migrations/20261218000001_trinity_rebirth_core.sql` | `apps/api/test/workspaces.test.ts` (2 passed) | `VERIFIED` |
| `RTM-013` | WP-2C | Financial governor: prepaid-only enforcement & atomic budget reservations | `apps/api/src/modules/financial/financial-governor.ts`, `supabase/migrations/20261218000001_trinity_rebirth_core.sql` | `apps/api/test/financial.test.ts` (2 passed) | `VERIFIED` |
| `RTM-014` | WP-2D | Transactional event outbox with deduplication & dead-letter state machine | `apps/api/src/modules/events/outbox-service.ts`, `supabase/migrations/20261218000001_trinity_rebirth_core.sql` | `apps/api/test/events.test.ts` (1 passed) | `VERIFIED` |
| `RTM-015` | WP-2E | NEXUS core: worker heartbeats, bounded job leases & budget-gated execution | `apps/api/src/modules/nexus/nexus-orchestrator.ts`, `supabase/migrations/20261218000001_trinity_rebirth_core.sql` | `apps/api/test/nexus.test.ts` (2 passed) | `VERIFIED` |
| `RTM-016` | WP-2F | Hermes core: quiet-hours, suppression checks & fail-closed dispatch router | `apps/api/src/modules/hermes/hermes-router.ts`, `supabase/migrations/20261218000001_trinity_rebirth_core.sql` | `apps/api/test/hermes.test.ts` (3 passed) | `VERIFIED` |
| `RTM-017` | WP-2G | All 21 Section 10 versioned shared contracts | `packages/contracts/src/domain.ts`, `packages/contracts/src/index.ts` | `packages/contracts/test/contracts.test.ts` (2 passed) | `VERIFIED` |
| `RTM-018` | WP-2H | Deterministic Tool Gateway (Section 20) & Owner Emergency Controls (Section 84) | `apps/api/src/modules/tools/tool-gateway.ts`, `apps/api/src/modules/control/emergency-controls.ts` | `apps/api/test/tool-gateway-and-controls.test.ts` (1 passed) | `VERIFIED` |
| `RTM-019` | WP-2I | Automated static CI guards (secrets, placeholders, strict typing) & financial concurrency tests | `scripts/ci-guards.mjs`, `.github/workflows/ci.yml`, `apps/api/test/financial.test.ts` | `npm run lint:guards` PASS + concurrency test PASS | `VERIFIED` |
