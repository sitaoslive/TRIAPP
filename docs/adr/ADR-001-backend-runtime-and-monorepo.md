# ADR-001: Backend Runtime, Monorepo Layout, and Python/FastAPI Compatibility

- **Status:** Accepted (Phase 0/1 Baseline)
- **Date:** 2026-12-18
- **Decision Makers:** Principal Software Architect (Directive Sections 5, 8, 88)

## Context

Directive Section 8 specifies a preferred stack of Python/FastAPI + Pydantic for backend services, TypeScript/Next.js for web, Kotlin/Jetpack Compose for Android, and PostgreSQL/Supabase for operational state. During Phase 0 local environment verification on the Windows workstation, `python.exe` was inaccessible (`ResourceUnavailable`), whereas Node.js `v26.13.1` (with built-in `node:sqlite`, `node:http`, `node:crypto`) and Git `2.56.1` were fully operational.

## Decision

1. Establish the Phase 0–4 greenfield core in a strict TypeScript monorepo (`packages/contracts` with Zod + `apps/api` with `pg` and `node:sqlite`) so the system compiles, tests against real SQL, and enforces every security/financial invariant immediately with zero blocked tooling.
2. Keep all domain boundaries contract-driven (`packages/contracts`) and database-authoritative (`supabase/migrations/20261218000001_trinity_rebirth_core.sql`), so Python/FastAPI workers and the isolated upstream Hermes Agent runtime (Section 21) can be added cleanly as dedicated services once Python 3.12+ is available on the host/CI.

## Consequences

- **Positive:** Zero-blocker Phase 1–4 execution with real SQL tests, sub-second Vitest feedback, and strict type safety shared with the future Next.js owner web app.
- **Trade-off:** Python/FastAPI and upstream Python Hermes Agent runtime remain gated on host Python availability and are tracked explicitly in `docs/IMPLEMENTATION_LEDGER.md`.
