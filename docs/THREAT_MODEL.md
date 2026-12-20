# Initial Threat Model — TRINITY REBIRTH (STRIDE)

**Version:** 1.0 (Phase 0 Baseline)  
**Scope:** API gateway, authentication, multi-tenant workspace isolation, financial governor, event outbox, NEXUS orchestration, Hermes communications, and repository/CI supply chain.

| Threat ID | STRIDE Category | Asset / Boundary | Attack Scenario | Mitigation / Control | Verification |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `TM-001` | Spoofing | HTTP API & Auth | Forged, expired, or unsigned bearer tokens used to access privileged endpoints | Fail-closed HMAC-SHA256 / JWT signature, issuer, audience, and expiry verification with `crypto.timingSafeEqual` | WP-2A unit & HTTP tests |
| `TM-002` | Tampering | Config & Secrets | Misconfigured deployment runs with permissive defaults or disabled prepaid checks | Zod schema validation at boot; `TRINITY_PREPAID_ONLY` defaults `true`; invalid config crashes fast | Phase 1 config tests |
| `TM-003` | Repudiation | Financial Governor & NEXUS | Paid jobs executed without durable audit trail or duplicated via retries | Mandatory unique `idempotency_key`, immutable reservation/settlement ledger rows, request IDs | WP-2C & WP-2E tests |
| `TM-004` | Information Disclosure | Multi-Tenant Data | User in Workspace A reads or mutates records belonging to Workspace B | Mandatory workspace membership check at service boundary + PostgreSQL RLS policies on all tenant tables | WP-2B cross-tenant denial tests |
| `TM-005` | Information Disclosure | Logs & HTTP Errors | Stack traces, SQL queries, or secrets (`Authorization`, `DATABASE_URL`, API keys) leaked in logs or HTTP responses | Automatic key-based log redaction; `AppError.toPublicPayload()` strips internal metadata | Phase 1 logger & error tests |
| `TM-006` | Denial of Service / Wallet Drain | Financial Governor | Runaway loop, retry storm, or unpriced model call drains external provider balances | Fail-closed prepaid-only gate; unknown cost rejected; daily/weekly/monthly caps enforced atomically before execution | WP-2C concurrency & cap tests |
| `TM-007` | Elevation of Privilege | Workspace RBAC | Viewer or Member executes Owner/Admin actions (policy change, billing, member elevation) | Explicit role hierarchy check (`owner > admin > member > viewer`) enforced on every mutation | WP-2B RBAC matrix tests |
| `TM-008` | Tampering / Spam | Hermes Dispatch | Unverified external send, quiet-hours violation, or messaging opted-out recipients | Mandatory suppression check, timezone quiet-hours window (`20:00–06:00 America/New_York`), fail-closed when transport unverified | WP-2F Hermes tests |
| `TM-009` | Supply Chain / Repo Loss | Git & Dependencies | Remote repo compromise, accidental force-push, or malicious npm dependency | Private repo, lockfile pinning, minimal dependencies, CI checks, independent offline `git bundle` backups with SHA-256 verification | Phase 0/1 CI & backup script |

## Residual risk & verification honesty (C-022)

The mitigations above are **implemented + sandbox-tested** where tests exist;
none is **live-verified** against Supabase/Render/providers. Known residuals:
single-instance rate limiting until a shared store is injected (A-019);
LEX workspace designation pending owner configuration (C-016); prompt-injection
scanning is defense-in-depth, not a proof (C-017); RLS live effect unproven
until migrations are applied and checked with owner authorization. Counts in
this document must come from `docs/operations/COUNTS.generated.json`.
