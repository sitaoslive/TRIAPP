# Dependency Compatibility Groups — 2026-12-22

Base: main a25d7bf. Owner authorization 2026-12-22: fully-automatic
layers in sequence, push + PR + merge only if CI green; nothing
deployed/published/spent. Production NO-GO; revenue USD 0;
live-verified 0%. Baseline: Vitest 99 files, 1033 passed/2 skipped;
Python 30 passed; render/guards/integrity/build/typecheck exit 0.

## Group: actions (#17/#18/#19) — branch trinity-omni/auto-deps-actions-20261222
actions/checkout v4->v7, actions/setup-node v4->v7,
actions/setup-python v5->v7 in .github/workflows/ci.yml only
(contabo-verify.yml does not use them). YAML parse OK,
lint:guards exit 0. Isolated branch: workflow-file push may fail
403 without the workflows permission.

## Group: python (#22) — branch trinity-omni/auto-deps-python-20261222
pytest >=8.3.0,<9.0.0 -> <10.0.0 in
services/python-worker/pyproject.toml. Verified with pytest 9.2.0
installed: 30 passed, exit 0.

## Group: typescript (#21/#23/#24/#25) — branch trinity-omni/auto-deps-typescript-20261222
Full group trial (typescript ^7.0.2 resolving 7.1.2, @types/node
^26.6.12, vitest ^5.1.2 + @vitest/coverage-v8 ^5.1.2, zod ^4.6.7):
typecheck exit 2, 1348 errors. Bisected per package:

- zod 4.6.7 (#23): INCOMPATIBLE, deferred. Removing only zod 4
  drops errors 1348 -> 2, so zod 4 accounts for 1346 errors:
  1265 in apps/api/src/http/routes.ts, 71 in
  modules/workspaces/workspace-service.ts, rest in hermes-router,
  emergency-controls, governed-tools, agent-runtime,
  execution-protocol. Root cause: z.ZodTypeDef no longer exported
  (routes.ts:1131 TS2724) and z.infer resolving to unknown
  (1180x TS18046, 68x TS2538, 43x TS2698). Needs a dedicated zod 4
  migration layer; not forced here, and routes/contracts overlap
  the parallel blueprint layer.
- typescript 7.1.2 (#21): INCOMPATIBLE without source edits,
  deferred. With zod reverted it leaves exactly 2 errors:
  routes.ts:1235 TS2353 excess property consumedBy on the union
  call assertApprovedForExecution/consumeApprovalForExecution,
  and apps/web/src/app/layout.tsx:3 TS2882 side-effect import of
  ./globals.css. Reverting only typescript to ^5.7.2 (5.9.3)
  makes typecheck exit 0. Fix is small but edits handler source
  overlapping the blueprint layer, so deferred to its own layer.
- @types/node 26.6.12 (#24) + vitest 5.1.2 (#25) +
  @vitest/coverage-v8 ^5.1.2 (matched major): COMPATIBLE, committed
  in this branch. Final-state verification (local Node 24; vitest 5
  engines ^22.12.0 || ^24 || >=26, CI Node 22 satisfies):
  render:validate exit 0, lint:guards exit 0, integrity:audit
  exit 0 (generated docs/integrity drift restored, not committed),
  build exit 0, typecheck exit 0, Vitest 99 files, 1033 passed /
  2 skipped, exit 0 — identical counts to baseline.

## Group: android (#20/#26/#27/#28/#29) — DEFERRED
com.android.application (#20), kotlin compose plugin (#26),
kotlin android plugin (#27), firebase-messaging (#28),
compose-bom (#29): deferred until PR #35 (Android) merges.
Not implemented in this layer.
