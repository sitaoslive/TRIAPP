# Mutation Testing — Financial / Auth Scope

Date: 2026-12-22 (Layer 5 quality gates). Status: **NOT YET RUN — partial**.
No mutation score exists and none is claimed. `stryker.config.json` at the
repo root is configuration only; Stryker is **not installed**.

## Why not installed in this layer

Adding `@stryker-mutator/core` + `@stryker-mutator/vitest-runner` changes
`package.json` devDependencies and `package-lock.json`. Dependency changes
are sequenced behind the Layer 1 dependency branches (vitest 5 /
@types/node 26), and installing a mutation runner pinned against vitest 3
now would create lockfile conflicts and possibly a runner that must be
re-pinned after the vitest upgrade. This layer therefore ships the scoped
config and the exact run procedure, honestly labeled.

## Scope (exact mutate targets in `stryker.config.json`)

| Module | Why |
| --- | --- |
| `apps/api/src/modules/financial/financial-governor.ts` | Prepaid-only budget reservations; USD 5/day ceiling enforcement |
| `apps/api/src/modules/auth/token-service.ts` | Fail-closed authentication / token verification |
| `apps/api/src/modules/auth/platform.ts` | Platform auth surface |
| `apps/api/src/modules/commerce/commerce-ledger.ts` | Order-to-entitlement and P&L ledger math |

## Exact procedure to run (after Layer 1 vitest branch merges)

```bash
npm install --save-dev @stryker-mutator/core @stryker-mutator/vitest-runner
# pin versions compatible with the then-current vitest major; record them here
npx stryker run
```

Expected artifacts: `reports/mutation/mutation.html` (gitignore it or keep
it out of the commit) and a clear-text mutation score per file. Record the
exact score, Stryker version, vitest version and date in this file and in
`docs/IMPLEMENTATION_LEDGER.md`. Only then set `thresholds.break` in
`stryker.config.json` to a floor just below the measured score (same
ratchet discipline as coverage); until then `break: null` enforces nothing.

## Caveats

- Mutation runs are slow (full suite per mutant batch, `perTest` coverage
  analysis). Keep concurrency bounded (`concurrency: 2` in config) and run
  it as a scheduled/manual gate, not on every PR, until runtime is measured.
- Surviving mutants in financial/auth code are findings to triage, not
  automatically defects; equivalent mutants must be documented, not
  suppressed silently.
- A mutation score is a test-quality signal only. It does not change the
  production NO-GO state, revenue USD 0, or live-verified 0%.
