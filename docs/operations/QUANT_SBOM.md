# TRINITY QUANT — Software Bill of Materials (SBOM)

Date: 2026-12-20. Scope: dependencies relevant to the quant module
(`apps/api/src/modules/quant/`) and its build/test toolchain. Declared
ranges are copied from the `package.json` files; resolved versions and
licenses are read from `package-lock.json` / installed package metadata in
this repo on the date above. No dependency was added for §2/§3 work.

## Current quant-relevant dependencies

Runtime (`apps/api/package.json`, `packages/contracts/package.json`):

| Package | Declared range | Resolved (lockfile) | License | Quant relevance |
|---|---|---|---|---|
| `pg` | `^8.13.3` | 8.23.1 | MIT | PostgreSQL persistence for quant/revenue tables |
| `zod` | `^3.24.2` | 3.25.76 | MIT | Input/config validation (api + contracts) |
| `@triapp/contracts` | `0.1.0` | workspace | internal/private | Shared contracts |
| `@types/pg` (dev) | `^8.11.11` | 8.23.1 | MIT | Types only |

Toolchain (root `package.json` devDependencies; Node engines `>=22.5.0`):

| Package | Declared range | Resolved (lockfile) | License | Quant relevance |
|---|---|---|---|---|
| `typescript` | `^5.7.2` | 5.9.3 | Apache-2.0 | Compiles quant module |
| `vitest` | `^3.0.5` | 3.2.7 | MIT | Quant test suites |
| `@vitest/coverage-v8` | `^3.2.7` | 3.2.7 | MIT | Coverage |
| `tsx` | `^4.19.2` | 4.23.16 | MIT | TS execution in dev/scripts |
| `@types/node` | `^22.10.0` | 22.20.8 | MIT | Node types |

The quant module itself imports only relative modules plus the API's
existing runtime deps above; it has no dedicated third-party quant,
broker, market-data or ML dependency. Transitive dependencies are pinned
by `package-lock.json` (integrity hashes included there) and are out of
scope for this table; regenerate from the lockfile for a full SBOM.

## Evaluated OSS (§3) — none installed

All twelve evaluated projects are **not installed — evaluation only**
(see `QUANT_OSS_EVALUATION.md`). No code was vendored, copied or executed.

| Project | Status | License (per evaluation sources) | Pinned version |
|---|---|---|---|
| QuantConnect/Lean | not installed — evaluation only | Apache-2.0 | none (continuous builds; UNVERIFIED) |
| freqtrade/freqtrade | not installed — evaluation only (reject) | GPL-3.0 | none |
| AI4Finance-Foundation/FinRL | not installed — evaluation only (reject) | MIT | none |
| microsoft/qlib | not installed — evaluation only | MIT | none (latest stable UNVERIFIED) |
| polakowo/vectorbt | not installed — evaluation only (reject) | Apache-2.0 + Commons Clause | none |
| mementum/backtrader | not installed — evaluation only (reject) | GPL-3.0 | none |
| ccxt/ccxt | not installed — evaluation only (first future candidate) | MIT | none (pin exact version before any adoption) |
| alpacahq/alpaca-py | not installed — evaluation only | Apache-2.0 | none |
| robertmartin8/PyPortfolioOpt | not installed — evaluation only | MIT (GPLv3 optional extras) | none |
| ranaroussi/quantstats | not installed — evaluation only (reject) | Apache-2.0 | none |
| hummingbot/hummingbot | not installed — evaluation only (reject) | Apache-2.0 | none |
| OpenBB-finance/OpenBB | not installed — evaluation only | Apache-2.0 from v5 (AGPL-3.0 before) | none |

Selected combination: **none now** (zero new dependencies). Future
triggers and conditions are in `QUANT_OSS_EVALUATION.md`.

## License notices

- MIT-licensed packages above (`pg`, `zod`, `vitest`, `@vitest/coverage-v8`,
  `tsx`, `@types/node`, `@types/pg`): copyright and permission notices must
  be retained in copies/substantial portions; software is provided "as is"
  without warranty. Full texts ship inside each package in `node_modules`.
- Apache-2.0 packages above (`typescript`): retain license/NOTICE,
  state changes if redistributing modified versions; patent grant and
  trademark limits apply per Apache-2.0 §§3/6.
- Internal workspace packages (`@triapp/contracts`, `@triapp/api`,
  `triapp-monorepo`) are `private: true` and not licensed for external
  distribution.
- If any evaluated OSS is adopted later, its license text and required
  notices must be added to this section verbatim from the pinned release,
  and copyleft/Commons-Clause projects (freqtrade, backtrader, vectorbt)
  remain rejected unless the owner obtains separate legal review.
- Market/broker data is not covered by any software license above; data
  provider and broker terms apply separately.

## Update procedure

1. Any quant dependency change requires explicit owner authorization if it
   adds a new package, a new runtime (Python/C#), or any broker/data
   credential surface. Paper default / live disabled must be preserved.
2. Re-verify the candidate on its primary repository: license file,
   maintenance activity, exact release to pin, supported runtimes, and
   transitive dependency tree (including native binaries and install
   scripts).
3. Pin exact versions (no floating ranges for new quant/broker deps);
   commit the updated lockfile with integrity hashes.
4. Run dependency vulnerability scanning (`npm audit` or equivalent) and
   the quant test suites; record results with the change.
5. Update this SBOM (table row, license notice, status) and
   `QUANT_OSS_EVALUATION.md` verdict in the same change; never mark a
   package "adopted" before it is actually installed and tested.
6. Review this SBOM at least quarterly and on every quant release:
   check for end-of-life runtimes, license changes (cf. OpenBB v5),
   stewardship changes, and unmaintained packages; remove unused deps.
7. Secrets never enter the SBOM: record credential *names/refs* only
   (e.g. vault references), never values.
