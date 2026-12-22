# Moving this app into the TRIAPP repository

DONE 2026-12-22: imported from android-app-blueprint d9705f2 into apps/mobile-expo/ (see apps/mobile-expo/README.md for exclusions and the workspace/lockfile decision). The plan below is kept as the record of how.

## Workflow

1. Connect Git for this project (creates a new private repository; it cannot attach to TRIAPP).
2. In TRIAPP create a branch, for example `phone-app-expo`, from `main`.
3. Copy this project's `expo/` folder into `apps/mobile-expo/` on that branch, plus `docs/tri/` into `docs/phone-app/` and `scripts/gen-contract.py` into `scripts/`.
4. Open a pull request into `main`. Merge only with CI green and a review.

## Do not copy

- `expo/components/lovable-*` and any `lovable-*` preview helpers, `.lovable/`, `AGENTS.md` managed block, `roadmap.md`.
- `expo/bun.lock`: TRIAPP uses npm workspaces (`package-lock.json`, Node >= 22.5). Install with npm there and commit TRIAPP's lockfile.
- `node_modules`, `.expo`, build output.
- Decide on `expo/assets/studio/*.jpg` and `expo/lib/tri/demo/`, `expo/lib/tri/studio/samples.ts`: synthetic demo content, labelled as such in the app. Keep only if demo mode should exist in TRIAPP.

## Checks that must pass in TRIAPP CI

- `bun test` from the app folder (or the same tests under vitest if TRIAPP standardises on it — the tests use `bun:test` imports today).
- Typecheck with both `tsconfig.json` and `tsconfig.web.json`.
- `oxlint`.
- `contract.test.ts` against a freshly generated `expo/lib/tri/contract/routes.ts` (`python3 scripts/gen-contract.py .`), so the app can never call a route the server lacks.
- TRIAPP's own guards (`lint:guards`, `docs:truth`, `env:check`): the two `EXPO_PUBLIC_*` names need an entry in TRIAPP's env manifest.

## Open owner decisions

- **Package id.** The app keeps its development id. `studio.trinityai.tri` stays untouched until signing is verified. No signing change, no store upload.
- **Kotlin or Expo.** TRIAPP already has a Kotlin app in `apps/android` (24 tracked files); it remains the home-screen widget path (NC-01). This Expo app does not replace it by default. Which one ships as the owner app is the owner's decision.
- **Demo mode in TRIAPP.** Keep, or remove with its fixtures.
