# ADR-003: Financial Constitution, Prepaid-Only Gate, and Emergency Controls

- **Status:** Accepted
- **Date:** 2026-12-18
- **Decision Makers:** Principal Software Architect (Directive Sections 16, 17, 67, 84)

## Context

Section 16 establishes an authorized provider spending ceiling of **USD \$5/day (500 cents/day), prepaid only**, with zero automatic top-ups and zero unauthorized financial commitments. Section 84 requires deterministic owner emergency controls to halt paid execution, external communications, agents, or workspaces immediately.

## Decision

1. All monetary values use fixed-precision integer cents (`bigint` in PostgreSQL, integer in TypeScript/Zod).
2. `TRINITY_PREPAID_ONLY` defaults to `true` and cannot be bypassed by workspace policies when globally enabled.
3. Every paid operation must estimate maximum cost, pass active Emergency Controls checks, and atomically reserve budget inside a database transaction (`budget_reservations`) with a mandatory `idempotency_key` before execution, then commit actual settled cost or release unused funds.

## Consequences

- Unknown costs, unconfigured policies, unverified prepaid wallets, or active emergency halts fail closed deterministically.
- Concurrent operations cannot overspend daily, weekly, or monthly caps.
