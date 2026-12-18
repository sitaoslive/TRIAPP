# ADR-002: Authoritative PostgreSQL Schema, RLS Isolation, and Dual-Engine SQL Testing

- **Status:** Accepted
- **Date:** 2026-12-18
- **Decision Makers:** Principal Software Architect (Directive Sections 11, 12, 14)

## Context

All operational state must live in PostgreSQL/Supabase with Row-Level Security (RLS), workspace isolation, project isolation, and strict foreign keys. Automated tests must verify real SQL constraints and transactions without touching production Supabase.

## Decision

1. Authoritative DDL lives in `supabase/migrations/` with `timestamptz`, `bigint` cents, `CHECK` constraints, indexed foreign keys, and initplan-safe `(select auth.uid())` RLS policies.
2. Automated local/CI tests execute real SQL against `node:sqlite` (`PRAGMA foreign_keys = ON`) using `apps/api/src/db/schema.ts` mirroring the PostgreSQL constraints, while production/staging runs `PostgresDatabaseClient` (`pg.Pool`).
3. Existing Supabase project `fboljvcgbtoijbfbojjs` must be audited read-only before applying any migration to avoid duplicating compatible tables.

## Consequences

- Every repository test exercises real relational constraints, uniqueness violations, and transactional rollbacks.
- Live PostgreSQL RLS role-isolation tests will additionally execute once an isolated staging Supabase/Postgres instance is connected.
