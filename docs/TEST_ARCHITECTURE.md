# Test Architecture — TRINITY REBIRTH (Sections 65–75)

## 1. Testing Pyramid & Isolation Guarantee

Automated tests never charge real customers, publish real content, or send unauthorized external communications. Every test runs against an isolated in-memory `node:sqlite` SQL engine (with `PRAGMA foreign_keys = ON`) or a dedicated non-production test database.

| Layer | Runner / Mechanism | Scope |
| :--- | :--- | :--- |
| **Contract & Schema Tests** | Vitest + Zod (`packages/contracts/test/`) | All 21 versioned Section 10 contracts, strict boundary parsing, error envelopes |
| **Unit & Domain Logic Tests** | Vitest (`apps/api/test/`) | Config validation, error serialization, log redaction, JWT auth, quiet-hours, RBAC, tool gateway policy |
| **Database & Isolation Tests** | Vitest + real SQL (`node:sqlite` / Postgres) | Constraints, transactions/rollbacks, cross-workspace denial, LEX/Atomé isolation, idempotency |
| **Financial & Concurrency Tests** | Vitest (`apps/api/test/financial.test.ts`) | Concurrent reservation serialization, USD \$5/day prepaid ceiling, commit/release accounting, cross-workspace budget isolation |
| **HTTP Integration Tests** | Vitest + real `http.Server` (`127.0.0.1:0`) | Live `/health/live`, `/health/ready`, security headers, request ID propagation, structured errors |
| **Static Policy & Security Gates** | `scripts/ci-guards.mjs` (`npm run lint:guards`) | Hardcoded secret scanning, production placeholder/stub blocking, `@ts-ignore`/unsafe `any` blocking |
| **Future Commissioning Layers** | Playwright, pgTAP, Maestro, Promptfoo | Enabled in staging/Phase 5–16 as Web, live Supabase, Android, and live Agent modules are commissioned |

## 2. Coverage & Verification Rules (Section 75)

- Target ≥ 95% line coverage and ≥ 90% branch coverage on critical backend domain modules (auth, workspace isolation, financial governor, tool gateway, emergency controls, NEXUS, Hermes).
- Never inflate coverage with assertion-free tests; every test must assert behavioral outcomes and absence of prohibited side effects.
- Distinguish `implemented`, `tested`, `integrated`, `sandbox verified`, and `live verified` in `docs/IMPLEMENTATION_LEDGER.md`.
