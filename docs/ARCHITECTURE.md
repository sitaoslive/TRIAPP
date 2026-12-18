# Canonical Architecture — TRINITY REBIRTH

## 1. Architectural Principles

- **Greenfield Modular Monolith (Clear Domain Boundaries):** Single deployable TypeScript backend (`apps/api`) backed by shared strict contracts (`packages/contracts`) and authoritative PostgreSQL/Supabase migrations (`supabase/migrations`). Avoid premature microservices while keeping internal module boundaries strictly enforced.
- **Fail-Closed Security & Financial Controls:** Every privileged route, workspace query, and billable operation fails closed unless authenticated, authorized for the target workspace, and backed by verified prepaid budget policy.
- **Database Abstraction Without Fakes:**
  - Production/staging uses real PostgreSQL (`pg.Pool`) with parameterized queries and Row-Level Security (RLS) migrations.
  - Automated local/CI tests execute real SQL against either a real PostgreSQL `DATABASE_URL` or Node's built-in `node:sqlite` engine using identical SQL semantics and constraint checks—no mocked repositories that bypass validation or uniqueness constraints.
- **Transactional Outbox for All Asynchronous Side Effects:** Domain state transitions and outbound events commit atomically in the same database transaction. External dispatchers (Hermes) and background workers (NEXUS) consume from durable tables with idempotency keys and explicit leases.

## 2. System Topology

```mermaid
flowchart TD
    Client["Authorized Clients (Web / Companion / CLI)"] --> HTTP["API Gateway & HTTP Server (apps/api)"]
    HTTP --> Auth["WP-2A: Auth & Principal Verification"]
    Auth --> Tenant["WP-2B: Workspace Isolation & RBAC"]
    Tenant --> Governor["WP-2C: Financial Governor (Prepaid Ledger)"]
    Tenant --> Outbox["WP-2D: Transactional Event Outbox"]
    Governor --> DB["PostgreSQL / Supabase (RLS + Migrations)"]
    Outbox --> DB
    NEXUS["WP-2E: NEXUS Policy & Job Orchestrator"] --> Governor
    NEXUS --> DB
    Hermes["WP-2F: Hermes Dispatch & Quiet-Hours Router"] --> Outbox
    Hermes --> DB
```

## 3. Workspace Structure

```text
TRIAPP/
├── AGENTS.md                         # Project constitution
├── package.json                      # Root npm workspaces & verification scripts
├── tsconfig.base.json                # Strict TypeScript compiler baseline
├── .env.example                      # Fail-closed environment manifest (zero secrets)
├── .github/workflows/ci.yml          # Mandatory CI gates
├── packages/
│   └── contracts/                    # Canonical Zod schemas & error/domain contracts
├── apps/
│   └── api/                          # Core backend service & domain modules
│       └── src/
│           ├── config/               # Zod-validated environment configuration
│           ├── errors/               # Structured AppError hierarchy & serialization
│           ├── logging/              # Structured JSON logger with secret redaction
│           ├── db/                   # PostgreSQL pool + SQLite test engine + migrations
│           ├── http/                 # Native HTTP server, security headers, health probes
│           └── modules/              # Dependency-ordered domain modules (WP-2A..WP-2F)
├── supabase/
│   └── migrations/                   # Authoritative PostgreSQL DDL & RLS policies
├── scripts/
│   └── backup-repo.mjs               # Independent Git bundle backup & SHA-256 verification
└── docs/                             # Governance, RTM, threat model, ledger, policies
```

## 4. Phase & Work Package Dependency Order

1. **Phase 0:** Infrastructure inventory, private repo + backup procedure, governance docs, RTM, capability registry, threat model, contract & dependency policies.
2. **Phase 1 (Baseline):** Shared contracts, validated config, structured errors, redacted logging, real DB connectivity, HTTP server (`/health/live`, `/health/ready`), automated tests, CI workflow, verified baseline commit.
3. **WP-2A (Authentication):** Fail-closed bearer token verification (HMAC-SHA256 / JWT claims validation), principal extraction, auth middleware.
4. **WP-2B (Workspace Isolation):** Workspace entity, membership RBAC (`owner`, `admin`, `member`, `viewer`), tenant-scoped guards, PostgreSQL RLS migration.
5. **WP-2C (Financial Controls):** Prepaid-only policy engine, atomic budget reservation / commit / release ledger, daily/weekly/monthly caps, idempotency protection.
6. **WP-2D (Event Architecture):** Typed event envelopes, transactional outbox, idempotent deduplication, retry & dead-letter transitions.
7. **WP-2E (NEXUS Core):** Deterministic job lease & state machine, real worker heartbeat registry, mandatory pre-execution budget reservation check.
8. **WP-2F (Hermes Core):** Outbox-backed dispatch router, suppression/opt-out registry, timezone quiet-hours enforcement, fail-closed unconfigured transport guard.
