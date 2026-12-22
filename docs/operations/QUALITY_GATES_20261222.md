# Quality Gates — Layer 5 (2026-12-22)

Branch `trinity-omni/auto-quality-gates-20261222` from main `a25d7bf`.
Owner authorization 2026-12-22: fully-automatic layers in sequence,
push + PR + merge only if CI green; nothing deployed/published/spent.
Production remains **NO-GO**, revenue **USD 0**, live-verified **0%**.

## Coverage ratchet (measured, not claimed)

`npm run test:coverage` on main `a25d7bf`, include `apps/api/src/**` +
`packages/contracts/src/**`. Two toolchains were measured because the
checkout arrived with a preinstalled vitest 5.1.2 tree while the lockfile
(CI parity, verified after `npm ci`) pins vitest 3.2.7; instrumentation
differs between majors:

| Metric | vitest 3.2.7 (lockfile/CI) | vitest 5.1.2 (preinstalled) | Old floor | New floor |
| --- | --- | --- | --- | --- |
| Lines | 88.88% | 86.51% | 80 | **85** |
| Functions | 89.29% | 85.99% | 80 | **84** |
| Branches | 74.77% | 73.69% | 60 | **72** |
| Statements | 88.88% | 83.89% | 80 | **82** |

Baseline suite: 99 files, 1033 passed / 2 skipped; with this layer's new
test file: 100 files, 1038 passed / 2 skipped, coverage gate exit 0 under
the lockfile toolchain. Floors sit below both measurements so the Layer 1
vitest 5 merge and parallel layer merges do not flake the gate, while
still ratcheting. The 95/90 critical-module target
in `docs/TEST_ARCHITECTURE.md` remains **open** and is not claimed.

## New gates (all zero-dependency, lockfile/tracked-files only)

| Gate | Command | What it proves |
| --- | --- | --- |
| SBOM | `npm run sbom:generate` / `npm run sbom:check` | Deterministic CycloneDX 1.5-lite SBOM at `docs/security/sbom.cdx.json` from `package-lock.json`; `--check` fails on drift |
| License scan | `npm run license:scan` | Fails on missing/unknown or strong-copyleft (GPL/AGPL/SSPL) production licenses; LGPL production requires an allowlist entry |
| Secret scan | `npm run secret:scan` | High-confidence secret patterns over git-tracked files; complements `lint:guards` |

Measured 2026-12-22: SBOM **295 components**; license scan **295
third-party packages (124 production, 171 dev)**, breakdown MIT 227,
ISC 21, Apache-2.0 18, LGPL-3.0-or-later 10, BSD-3-Clause 5,
BlueOak-1.0.0 5, Apache-2.0 AND LGPL-3.0-or-later 3, and 1 each of
Apache-2.0 AND LGPL-3.0-or-later AND MIT, CC-BY-4.0,
(MPL-2.0 OR Apache-2.0), (MIT AND Zlib),
MIT OR SEE LICENSE IN FEEL-FREE.md, 0BSD. Unknown-form: 1 (rgbcolor,
MIT electable). Allowlisted exceptions: 15 — 14 prebuilt sharp/libvips
LGPL platform binaries plus rgbcolor; see `scripts/license-allowlist.json`
(reason + reviewBy 2027-06-22 each; engineering inventory, not legal
advice, owner/counsel confirmation still pending). Strong copyleft in
production: **0**. Secret scan: **0 violations** on tracked files;
self-test flags 9/9 synthetic fixtures and passes 4/4 placeholders
(fixtures assembled at runtime, never committed).

Secret-scan gap analysis vs `scripts/ci-guards.mjs`: ci-guards walks the
working tree over a fixed extension list and covers AWS/Slack/Google/
Supabase/Telegram/JWT/Postgres-URL/Stripe/OpenAI/GitHub/private-key.
The new gate scans exactly the tracked set (what would be pushed), every
extension, and adds mysql/mongodb/redis/amqp credential URLs, Anthropic,
npm and PyPI tokens, AWS session key ids and extra private-key header
variants. Both gates keep the same test-fixture exemption (synthetic
connection strings/JWTs in tests; provider tokens flagged everywhere).

## Mutation testing

Config + procedure only, **NOT YET RUN**, no score claimed:
`stryker.config.json`, `docs/operations/MUTATION_TESTING.md`. Installing
Stryker is sequenced behind the Layer 1 vitest 5 dependency branch to
avoid lockfile conflicts.

## Proposed CI steps (not applied — workflow files untouched this layer)

Workflow files are deliberately not edited here (GitHub App workflows
permission is still pending and the Layer 1 actions branch is isolated).
When that lands, add to the existing CI job after `npm ci`:

```yaml
- name: Quality gates (Layer 5)
  run: |
    npm run sbom:check
    npm run license:scan
    npm run secret:scan
    node scripts/secret-scan.mjs --self-test
- name: Coverage gate
  run: npm run test:coverage
```

`test:coverage` enforces the ratcheted thresholds above. Mutation testing
stays manual/scheduled until a baseline score and runtime are measured.

## Honest state

Implemented + sandbox verified: coverage ratchet, SBOM generate/check,
license scan (incl. fail-closed fixture), secret scan + self-test.
Partial: mutation testing (config/doc only). Blocked on owner: counsel
confirmation of license allowlist, secret rotation from the earlier
exposed commit, workflows permission for CI wiring. Nothing deployed,
published or spent; no outbound communication.
