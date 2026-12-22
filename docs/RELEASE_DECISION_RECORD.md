# Release Decision Record — blueprint §23

Template + current decision state for TRIAPP releases. A release decision is
recorded per feature (not per vibe): every row carries its evidence, its §2
truth state, and its expiry. Production remains **NO-GO** until every
mandatory gate in §3 is green at one exact SHA and the owner signs GO.

Truth states (§2): `IDEA` / `SPECIFIED` / `CODE_OBSERVED` / `INTEGRATED` /
`SANDBOX_VERIFIED` / `LIVE_VERIFIED` / `REVENUE_VERIFIED` / `BLOCKED` /
`UNKNOWN` / `REGRESSION`. A green sandbox verifier proves fail-closed
behavior without credentials; it never proves live commissioning.

## 1. Per-feature release record format

One row per feature/requirement per release candidate:

| Field | Meaning |
|---|---|
| `requirement_id` | Blueprint §22 row, P0/P1 ID, or RTM ID |
| `source_sha` | Exact commit the evidence was produced at |
| `module_api_ui` | Module path, API route family, UI surface |
| `permission` | Role/workspace scope required; approval gate if consequential |
| `test_ids_results` | Test files + pass/skip counts at `source_sha` (skips named) |
| `fixture_or_live` | `fixture` (synthetic/sandbox) or `live` (real provider/device/customer) |
| `evidence_sha_trace` | Immutable evidence reference: CI run, artifact hash, trace ID |
| `owner_action` | Next human gate, or `—` |
| `status` | §2 truth state |
| `expiry_freshness` | Date after which evidence must be refreshed |
| `next_step` | Single next engineering/owner step |

Example (current, honest):

| requirement_id | source_sha | module_api_ui | permission | test_ids_results | fixture_or_live | evidence_sha_trace | owner_action | status | expiry_freshness | next_step |
|---|---|---|---|---|---|---|---|---|---|---|
| P1-15 | 9d577e9+partition-D | `revenue-engine/unit-economics.ts` | n/a (pure calculator) | `revenue-engine-unit-economics.test.ts` 14 passed | fixture | local vitest run 2026-12-22 | pricing/stop-loss sign-off per offer | SANDBOX_VERIFIED | next economics change | wire export + route in integration |
| P0-01 | 9d577e9 | provider accounts (owner) | owner only | none possible in repo | live | — | rotate/revoke exposed credentials, confirm completion | BLOCKED | immediate | owner rotation |
| 49 | 9d577e9 | `revenue-engine/pilot-catalogue.ts` | owner approval per pilot | pilot tests sandbox-only | fixture | CI at dd2a9d1 | choose first real offer | BLOCKED | — | commercial pilot |

## 2. Daily metrics format (§23)

One record per day, life and business briefings kept independent. Unknown
values are recorded as `unknown`, never estimated into existence.

```text
date: YYYY-MM-DD (America/Bogota)
source_coverage: [systems actually read today, with freshness timestamps]
cash: { settled_revenue_minor, currency, source }        # processor/ledger only
actual_provider_expenses_minor: <measured, or unknown>   # never guessed
forecasts: [ { label: forecast|illustrative, basis, amount_minor } ]  # kept separate
risk_blocked_workflows: [ { id, blocker, owner_action } ]
completed_work: [ { requirement_id, evidence_sha_trace, status } ]    # evidence-backed only
top_3_next_actions: [ ... ]
```

Rules: settled revenue, booked pipeline, collected cash, payouts, deferred
revenue and MRR are separate fields (§15); simulated/paper results (incl.
QUANT) never enter cash; a day with no sales records USD 0, not a blank.

## 3. Release gates — all must hold at one exact SHA

| Gate | Required value |
|---|---|
| Critical defects open | **0** |
| Unauthorized external effects (spend/send/publish/trade) | **0** |
| Cross-tenant data leakage (tested) | **0** |
| Duplicate financial/fulfillment effects (tested: replay, concurrency, ambiguous POST) | **0** |
| Mandatory test skips (security/financial/live acceptance) | **0** — S24/S25 count as mandatory until evidenced or explicitly excluded by named owner policy |
| Security + recovery tests | all pass, incl. backup-restore drill on isolated target |
| CI at release SHA | guards, integrity, build, strict typecheck, TS + Python tests green; Android compile/JVM/lint green once PR #35 lands |
| Credential incident P0-01 | rotation confirmed by owner |
| Creative/product acceptance | actual artifact bytes inspected (not unit tests alone); premium rubric ≥92/100, zero critical defects (§10.2) |
| Deployment | `autoDeploy` stays off; deploy only on explicit owner GO for the exact SHA, with rollback plan |
| Revenue claims | only `REVENUE_VERIFIED` rows may be quoted as revenue; baseline today USD 0 |

Any gate red or unknown ⇒ **NO-GO**. "Mostly green" is NO-GO.

## 4. Current decision (2026-12-22)

- **Decision: NO-GO for production.** Sandbox foundation verified at
  `9d577e9` (325 routes, 119 source tables, 29 migrations, 99 TS test files;
  see traceability matrix counts table). Live DB/provider commissioning,
  Android build on main, physical Samsung (S24), live Stripe/GHL/YouTube
  round trip (S25), and P0-01 rotation are unverified/blocked.
- In flight: PR #33 (P0-03 GHL trusted evidence), PR #35 (P0-02/P0-09
  Android build/emulator). Licenses signed 2026-12-22 (AltoRank/Sellbird
  `approved_independent`, ACA subscriber/FSL-internal; counsel review pending).
- Verified revenue: **USD 0**. No deployment, publication, spend, outbound
  message or live trading is authorized by this record.

## 5. Stale-count fixes applied 2026-12-22 (Partition D)

Measured at `9d577e9`; method in `docs/REQUIREMENTS_TRACEABILITY_MATRIX.md`.

| File | Was (stale) | Now |
|---|---|---|
| `docs/DEPLOYMENT_READINESS_REPORT.md` | 89 routes, 53/53 tables, "READY" framing | Superseded banner + measured 325 routes / 119 source tables; live parity explicitly unverified |
| `apps/android/README.md` | "login UI that persists `tri_session_meta` … not wired yet"; "no server endpoint for device tokens yet"; 2 JVM test files | Login persistence wired (`MainActivity.kt`); `POST/DELETE /v1/devices/push-token` exists (`TriApiClient.kt`, `push/push-token-service.ts`); 3 JVM test files |
| `README.md` | no counts/status | Measured counts + production NO-GO / USD 0 status line |
| `docs/REQUIREMENTS_TRACEABILITY_MATRIX.md` | RTM-001..029 only; historical `VERIFIED` labels | §22 49 rows + P0-01..P1-15 in §2 vocabulary; historical labels glossed |

Not rewritten: dated entries in `docs/IMPLEMENTATION_LEDGER.md` (53/64-table
and similar numbers are history at their dates, not current claims).
`docs/operations/COUNTS.generated.json` values match `9d577e9` but its
`gitSha` stamp is `dd2a9d1` — regenerate with `npm run docs:truth` during
integration, after parallel partitions land, so generated files are written
once from the integrated tree.
