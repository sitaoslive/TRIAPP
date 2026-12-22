# TRI phone app (Expo)

Imported 2026-12-22 from the owner's `sitaoslive/android-app-blueprint` repository
at commit `d9705f2f71b90b72871c9593b2748428dac97ba6` (`expo/` -> `apps/mobile-expo/`).
The Kotlin app in `apps/android` remains the home-screen widget path (NC-01);
this Expo app is the phone frontend. Development package id
`app.androidappblueprint.kpchrd` is kept until the owner's signing decision;
`studio.trinityai.tri` is untouched. No store upload, no production connection.

## What was excluded or changed on import
- Lovable preview helpers (`components/lovable-*`, `lovable-native-globals.d.ts`,
  `modules/lovable-game-controller`, `.lovable/`) and their wrappers in
  `app/_layout.tsx`. The Android min-SDK config plugin was kept, renamed to
  `plugins/android-min-sdk.js`.
- `bun.lock` (TRIAPP standardises on npm). This app is **not** an npm workspace:
  it pins zod ^4 / React 19.3 / TypeScript 6 against the monorepo's zod 3, so it
  carries its own `package-lock.json` and root `build`/`typecheck --workspaces`
  stay green. Root workspaces are explicit (`packages/*`, `apps/api`, `apps/web`).
- Synthetic demo JPGs under `assets/studio/` (this repository carries no binary
  assets; snapshot pushes are UTF-8 only). Studio shows its honest empty state
  for local keys; real files arrive as private server links.
- `assets/icon.png` is generated from `assets/icon.base64.txt` by
  `node scripts/generate-icon.mjs` (byte-identical to the blueprint icon) and
  is gitignored. Run it before prebuild/export; `npm run check` runs it first.

## Binding (config only, no secrets)
- `EXPO_PUBLIC_TRI_API_URL` — staging API address, set at build time.
- `EXPO_PUBLIC_TRI_ENV=sandbox` — environment name (defaults to sandbox).
- Unset URL = labelled demo mode with synthetic fixtures; mutations throw.
- Both names are registered in `scripts/env-manifest.json` (scope `mobile`).

## Checks
`npm run check` in this folder (or `npm run mobile:check` at the root):
generate icon, `bun test` (unit/demo-parity/i18n/contract), typecheck with both
tsconfigs, oxlint. The contract list is regenerated from the server manifest
with `python3 scripts/gen-mobile-contract.py` after any route change, so the
app can never call a route the server lacks. CI workflow files cannot be
pushed by the Muse GitHub App (no workflows permission), so gating
`mobile:check` in CI is an owner-pasted workflow change; until then it is a
local gate, stated honestly.

## Bound in this merge
- BT-02: `GET /v1/missions` + `GET /v1/missions/detail` (steps/agent/cost/
  inspection evidence still missing from the reply).
- BT-07: `GET /v1/controls/emergency` live halt read-back for workspace +
  global scopes (trading/skills pause read-back still missing).
- Everything else keeps its ticket in `docs/phone-app/BACKEND_TICKETS.md`;
  loose reply shapes are listed in `docs/phone-app/CONTRACT_GAPS.md` (BT-16).
  Nothing unbound is faked. Samsung physical acceptance (NC-02) remains an
  owner gate; browser preview is not a Samsung test.
