# Contributing to TRINITY REBIRTH (`TRIAPP`)

All contributors (human engineers and AI agents) must follow `AGENTS.md` and the 18 Mandatory Engineering Rules.

## Mandatory Pre-Commit Verification

Run all verification gates before committing:

1. `npm run lint:guards` — zero hardcoded secrets, zero production placeholders, zero unsafe typing bypasses.
2. `npm run build` — clean build across `@triapp/contracts`, `@triapp/api`, and `@triapp/web`.
3. `npm run typecheck` — zero strict TypeScript errors.
4. `npm run test` — all Vitest unit, contract, E2E, fitness, and vertical slice suites pass.
5. `pytest -q` (in `services/python-worker`) — all Python worker tests pass.
6. `npm run backup:verify` — verify independent offline `git bundle` + `.sha256` integrity after milestone commits.

## Architectural Rules

- Never create competing implementations of an existing capability registered in `docs/CAPABILITY_REGISTRY.md`.
- Domain logic in `apps/api/src/modules/` must never import frontend frameworks (`apps/web`, `next/`).
- Never bypass Financial Governor prepaid caps (USD \$5/day ceiling) or workspace isolation checks.
- Update `docs/IMPLEMENTATION_LEDGER.md`, `docs/implementation/LEDGER.json`, and `docs/REQUIREMENTS_TRACEABILITY_MATRIX.md` with exact evidence for every completed work package.
