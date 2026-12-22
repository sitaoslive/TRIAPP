# Old open PR semantic review — 2026-12-22 (Partition D)

Read-only review of PRs #15/#13/#12/#11/#10/#9/#7/#6/#5/#4/#2/#1 against
main at `9d577e9`, per blueprint §6. **Nothing was closed, merged, commented
on or modified by this review.** Dependabot PRs and drafts outside this list
were not touched (#12/#11/#10/#9/#6/#5/#4/#2/#1 are themselves drafts; review
only).

**Update at blueprint-branch reconciliation (2026-12-22):** PR #13 has since
merged upstream into main as `23807a6` ("feat(claude): add Trinity OMNI
marketplace and governed engineering skills (#13)", 21 files, +551/-0 — the
same footprint reviewed below). It is therefore no longer a port candidate or
an owner adopt-or-close decision; its classification below is updated to
merged-on-main. Actual Claude CLI validation remains outstanding (structural
layout validation only). All other classifications are unchanged.

Method: GitHub read tools (`pull_request_read` get + get_files) for title,
body, head/base SHAs, size and changed-file lists; then checked main for the
PRs' key added files and for semantic equivalents under other names
(`grep` over `apps/api/src`, `scripts/`). File absence alone does not prove
semantic absence, and file presence does not prove behavior parity — where
equivalence is claimed below, the main-side evidence is named. Classifications:
`equivalent-on-main`, `unique-change` (port candidate), `superseded`
(intent absorbed by later merged work; branch itself should not merge).

All twelve are based on `2bc704e` (or older: #10 stacked on #6's head
`c72c0bd`, #1 on `fbd6f55`), far behind current main; none can merge as-is
without a semantic rebase onto current `routes.ts`/schema/auth contracts.

| PR | Title (short) | Head @ base | Size | Classification | Recommendation |
|---:|---|---|---|---|---|
| #15 | Shared product revenue engine + isolated commercial sandbox | `66d2133` @ `2bc704e`, open | +852/-31, 25 files | **unique-change (partial)** | Port-review, do not merge branch |
| #13 | Trinity OMNI Claude marketplace + governed skills | `d6398b3` @ `2bc704e`, draft at review | +551/-0, 21 files | **merged-on-main** (`23807a6`, 2026-12-22) | None — landed upstream; actual Claude CLI validation still outstanding |
| #12 | Release consolidation: audit remediation | `f70065d` @ `2bc704e`, draft | +7928/-1311, 145 files | **superseded** | Close after owner approval |
| #11 | Commercial verification + autonomy hardening | `b06924d` @ `2bc704e`, draft | +314/-43, 14 files | **superseded (verify 2 items)** | Spot-check, then close after approval |
| #10 | Part 20 operational intelligence graph | `8aed1c5` @ `c72c0bd` (#6), draft | +787/-53, 23 files | **unique-change (partial)** | Port-review graph, do not merge branch |
| #9 | GHL inventory reconciliation + sandbox | `ebccea4` @ `2bc704e`, draft | +1161/-147, 31 files | **superseded by #33 direction (verify)** | Reconcile against #33, then close after approval |
| #7 | Harden SENTINEL release gate + backup paths | `307180d` @ `2bc704e`, open | +218/-76, 9 files | **equivalent-on-main** | Close after owner approval |
| #6 | Part IV reconciliation | `c72c0bd` @ `2bc704e`, draft | +4369/-857, 109 files | **superseded** | Close after owner approval |
| #5 | Audit remediation: commerce/APEX/TRI/GHL | `258f0e6` @ `2bc704e`, draft | +1292/-335, 44 files | **superseded** | Close after owner approval |
| #4 | Engineering audit: payment/APEX/worker/publication | `59f40f9` @ `2bc704e`, draft | +1216/-330, 43 files | **superseded** | Close after owner approval |
| #2 | Neokens + OmniRoute adaptive optimizer | `4ab7013` @ `2bc704e`, draft | +1879/-412, 46 files | **unique-change (partial)** | Port-review, do not merge branch |
| #1 | Launch integrity: financial safety, worker auth, sandbox | `a0561e0` @ `fbd6f55`, draft | +564/-236, 33 files | **superseded (sandbox assets unique)** | Extract sandbox assets if wanted, then close after approval |

## Per-PR notes

### #15 — unique-change (partial)
Adds `revenue/product-revenue-intelligence.ts`, `sandbox/commercial-sandbox.ts`,
`ProductRevenuePortfolio.tsx`, GHL pipeline provisioning, migration
`20261220000024_product_revenue_attribution`. None of those files exist on
main. Main has adjacent capability (`revenue/profit-engine.ts`,
`revenue-engine/portfolio-finance.ts`, `commercial-sandbox-9-scenarios.test.ts`)
but not per-product contribution reporting, the loopback sandbox launcher, or
the portfolio UI. Note migration number `…000024` collides with main's
`20261220000024_triapp_rls_workspace_scoped_remediation.sql` — a port needs a
new migration number and reconciliation with portfolio-finance to avoid a
second attribution ledger. Blueprint §6 flags #15 for review; verdict: real
unique value, port semantically, never merge the branch.

### #13 — merged-on-main (was unique-change at review)
Adds `.claude-plugin/marketplace.json` + `plugins/trinity-omni/` (13 manually
invocable skills, review catalog, layout validator). At review time it was
absent on main (main's `skills/` holds 9 different product skill packs) and
classified unique-change pending an owner adopt-or-close decision. It has
since merged upstream as `23807a6` with the identical 21-file/+551 footprint,
so the port-candidate claim is retired. No runtime impact. Blueprint §6:
manual invocation + structural validation done, actual Claude CLI validation
still outstanding; it does not block release.

### #12 — superseded
Consolidation of #6/#10 + reviewed #7/#11/#9 (145 files). Its constituent
fixes were subsequently landed on main through the 2026-12-20 remediation and
later layers (SENTINEL artifact payloads, payment capture readback, budget
locking, halt-aware scheduling — see #7/#11 notes). Added files unique to the
branch (`optimizer-routes.ts`, `operational-graph.ts`, `ghl-commercial-audit.ts`,
`production-commissioning.yml`) are the same port candidates already tracked
under #10/#9/#2; merging #12 would reintroduce stale contracts wholesale.

### #11 — superseded (verify 2 items)
Signed payment status/currency/amount, aggregate budget serialization,
workspace stale-reservation recovery, scheduler halt, timezone cadence,
current-month profit milestones. Main carries these semantics via remediation
(`commerce-ledger.ts` exact-amount/status checks, `financial-governor.ts`,
`workflows/autonomous-scheduler.ts`); its test file
`v5-profit-hardening.test.ts` is absent, so regression coverage equivalence
should be spot-checked (timezone cadence + monthly-vs-lifetime profit) before
closing. No unique production file is missing from main.

### #10 — unique-change (partial)
`capabilities/operational-graph.ts` (+145) and `PART20_OPERATIONAL_INTELLIGENCE.md`
are absent on main, and no `operationalGraph` symbol exists in `apps/api/src`;
main's integrity engine covers dependency graph/fitness but not the
registry-derived operational graph + mission plan preview. Stacked on #6, so
port the graph module + routes onto current main if the capability is wanted;
the rest (docs/integrity JSON churn) is stale generated output.

### #9 — superseded by #33 direction (verify)
GHL read-only inventory audit (`ghl-commercial-audit.ts`,
`ghl-reconciliation.ts`, `product-factory.ts`, `run-isolated-sandbox.sh`,
`system-sandbox.yml`) — none on main. However PR #33 (in flight) is the
current canonical GHL integrity line (signed webhook, unique mapping,
reconciliation), and blueprint §6 says reconcile into one release candidate.
Recommendation: diff #9's inventory-audit semantics against #33 before #33
merges; port anything #33 lacks (duplicate/missing asset detection), then
close #9. Do not land both GHL audit paths.

### #7 — equivalent-on-main
SENTINEL: main's `missions/mission-engine.ts` requires `artifactPayload`,
hashes it (SHA-256) and rejects empty payloads — the caller-asserted-pass fix
is present. Backup: main's `scripts/backup-repo.mjs` blocks
`backupDir === repoRoot || backupDir.startsWith(repoRoot + "/")`, i.e. the
sibling-prefix containment fix is present. Remaining diff is docs/ledger
churn from an old base. Safe to close after owner approval.

### #6 — superseded
Part IV reconciliation of #1/#2/#5 (109 files, migrations 000024/000099/000100
in old numbering). Its runtime intent (governed APEX, optimizer, GHL,
capability discovery, durable finance) reached main through remediation +
revenue/quant/growth/ventures layers under current contracts. Unique added
files are the #2/#10 port candidates. Branch must not merge.

### #5 — superseded
Audit remediation overlapping #4/#6 (payment validation, worker auth, GHL
binding, Android session fixes). Same semantics landed via remediation;
Android lifecycle is now owned by PR #35, GHL by PR #33. Its
`ghl-live-evidence.test.ts` is absent — if closing, confirm equivalent
negative tests exist in `remediation-c-integrations.test.ts` first.

### #4 — superseded
Near-duplicate of #5 (same Android/commerce/external-adapters diffs).
Superseded for the same reasons; no unique file absent from main beyond the
shared #5 set.

### #2 — unique-change (partial)
Neokens/OmniRoute adaptive optimizer: `providers/neokens-catalogue.ts`,
`omniroute-free-policy.ts`, `optimizer-dispatch-gate.ts`, `optimizer-routes.ts`
all absent on main. Main has `NeokensHttpAdapter` (`providers/http-adapters.ts`),
`model-gateway.ts`, `model-routing.ts` and `qwen4.ts` free-first routing, so
the gateway core is covered; the catalogue/policy/dispatch-gate layer and its
tests (`neokens-adaptive-optimizer.test.ts`, `omniroute-free-first.test.ts`)
are not. Also carries deployment assets (Docker/Redis/TLS proxy) that need an
infrastructure ADR (blueprint §3) before any adoption. Port-review only.

### #1 — superseded (sandbox assets unique)
Financial safety/worker auth semantics are on main via remediation. Unique
assets: `deploy/sandbox/` (compose, Dockerfiles, finance-smoke),
`scripts/sandbox.mjs`, `backup-repo.test.ts` — none on main. If an isolated
full-stack sandbox is still wanted (blueprint P0-02), extract those assets
onto current main rather than reviving the branch; otherwise close.

## Summary for the coordinator/owner

- Equivalent-on-main: **#7** (close candidate).
- Superseded: **#12, #6, #5, #4, #1** (+ #11, #9 after the named spot-checks).
- Merged-on-main since review: **#13** (Claude marketplace/governed skills,
  `23807a6`; actual Claude CLI validation outstanding).
- Unique-change port candidates: **#15** (product revenue/sandbox),
  **#10** (operational graph), **#2** (optimizer catalogue/policy layer).
- No PR was closed or modified by this review; closing any of them needs
  explicit owner authorization (blueprint §6).

## Gap-fill addendum — 2026-12-22 (Layer 2, branch `trinity-omni/auto-old-pr-gapfill-20261222`)

Re-verified against current main `8856a58` by fetching
`refs/pull/<n>/head` for #1, #2, #4, #5, #6, #7, #9, #10, #11, #12, #15
(plus #13, #33, #35, #42 for overlap checks) and diffing each head against
its merge-base with main. **No PR was closed, commented on or modified.**
Dependabot PRs were skipped (Layer 1 territory). Where this addendum
conflicts with the review above, the addendum wins.

### Corrections to the review above

- All eleven historical heads match the table exactly
  (#1 `a0561e0`, #2 `4ab7013`, #4 `59f40f9`, #5 `258f0e6`, #6 `c72c0bd`,
  #7 `307180d`, #9 `ebccea4`, #10 `8aed1c5`, #11 `b06924d`, #12 `f70065d`,
  #15 `66d2133`), and merge-base diff sizes match the table except:
  #10 is +787/-53 over 23 files only against its stack base #6 (`c72c0bd`);
  against main's merge-base `2bc704e` it is 115 files (+5131/-885), i.e. it
  carries all of #6. #1's merge-base with main is `6e3af50`, not `fbd6f55`
  (`fbd6f55` is not an ancestor of #1's head; the recorded base could not be
  reproduced from the PR ref).
- #13 merged-on-main confirmed: `23807a6` is 21 files, +551/-0, identical
  footprint to head `d6398b3`.
- #7 "equivalent-on-main" was incomplete: the sibling-prefix backup fix and
  the SENTINEL `artifactPayload` fix are on main, but the symlink
  (`realpath`) backup-destination guard from #1 (also in #6/#10/#12) and its
  regression test `apps/api/test/backup-repo.test.ts` were absent — main's
  prefix check could be bypassed by a symlink into the repo. **Ported in
  this branch** (`scripts/backup-repo.mjs` + verbatim #1 test).
- #11's two spot-checks are resolved: (a) timezone cadence is equivalent —
  main `workflow-executor.ts` `isCronDue` evaluates five-field cron in
  `America/Bogota`; #11's `nextAutonomousOccurrence` helper is absent but
  has no consumer on main, so it was not ported (dead code). (b) Monthly
  profit was **not** on main: wealth milestones compared monthly targets
  against lifetime profit. **Ported in this branch**: period-scoped
  `computeVerifiedProfitLoss(workspaceId, {from, through})`, Colombia
  month-to-date `monthlyVerifiedProfitCents`/`monthlyPeriod` on the wealth
  report, monthly milestones (except first-sale) measured month-to-date,
  with the #11 regression adapted as
  `apps/api/test/old-pr-gapfill-monthly-profit.test.ts`.
- #9's canonical successor is now PR #42 (P0 GHL; #33 also still open).
  Both #42 and #33 already carry `system-sandbox.yml`,
  `scripts/run-isolated-sandbox.sh`, `ghl-adapter.ts` and
  `ghl-sync-registry.ts`, so #9's GHL audit/sandbox scope overlaps in-flight
  work and was not ported here.
- #5's `ghl-live-evidence.test.ts` (location-bound discovery, publication
  evidence) has no exact equivalent in main's
  `remediation-c-integrations.test.ts` (fail-closed adapter shapes), but it
  is GHL scope owned by #42; not ported here.
- #4/#5's `20261219000024_triapp_private_asset_payloads.sql` is absent on
  main, but main's `private_assets.storage_key` design supersedes the
  payload-table design; porting would require three-way schema parity work,
  so it is not a small fix and was not ported.
- #12's `apps/android/gradle.properties` is absent on main but is added by
  both #35 and #42; skipped as overlap.

### Exact per-PR disposition (2026-12-22, main `8856a58`)

| PR | Head | Merge-base diff | Added files absent on main | Disposition |
|---:|---|---|---:|---|
| #1 | `a0561e0` | 33 files +564/-236 | 9 | Superseded; symlink backup guard + test **ported here**; `deploy/sandbox/*` + `scripts/sandbox.mjs` remain unique infra assets (owner decision, not a small fix); close candidate after owner approval |
| #2 | `4ab7013` | 46 files +1879/-412 | 22 | Unique-change (partial): optimizer catalogue/policy/dispatch-gate + Render-workflows/n8n assets still absent; needs infra ADR + semantic port, not small; keep for port-review |
| #4 | `59f40f9` | 43 files +1216/-330 | 2 | Superseded (incl. private-asset-payload design, see above); close candidate after owner approval |
| #5 | `258f0e6` | 44 files +1292/-335 | 3 | Superseded; GHL evidence test gap belongs to #42 scope; close candidate after owner approval |
| #6 | `c72c0bd` | 109 files +4369/-857 | 37 | Superseded consolidation of #1/#2/#5; unique files are those PRs' sets; close candidate after owner approval |
| #7 | `307180d` | 9 files +218/-76 | 0 | Equivalent-on-main (verified again); close candidate after owner approval |
| #9 | `ebccea4` | 31 files +1161/-147 | 14 | Superseded by #42/#33 GHL line; reconcile any inventory-audit remainder inside #42, then close after owner approval |
| #10 | `8aed1c5` | 115 files +5131/-885 vs main (23 files vs #6) | 39 | Unique-change (partial): `operational-graph.ts` still absent; rest is #6; semantic port-review only, not small |
| #11 | `b06924d` | 14 files +314/-43 | 1 | Superseded after this branch: monthly-profit semantics **ported here**, cadence equivalent via `isCronDue`; close candidate after owner approval once this branch merges |
| #12 | `f70065d` | 145 files +7928/-1311 | 56 | Superseded consolidation; unique files are #1/#2/#5/#9/#10/#11 sets plus #35/#42-owned `gradle.properties`; close candidate after owner approval |
| #15 | `66d2133` | 25 files +852/-31 | 7 | Unique-change (partial): product-revenue intelligence/sandbox/UI still absent, migration number collides with main `20261220000024_triapp_rls_workspace_scoped_remediation.sql`; semantic port-review only, not small |
| #13 | `d6398b3` | merged as `23807a6` | 0 | Merged-on-main; no action (Claude CLI validation still outstanding) |

Nothing else qualified as a genuinely unique, small, tested,
non-overlapping fix: every remaining absent file is either a larger
capability port (#2/#10/#15), in-flight #42/#35 scope (#5 GHL evidence,
#9, #12 gradle), superseded design (#4/#5 payload table), or infra assets
needing an owner/ADR decision (#1 sandbox, #2 omniroute/render-workflows).
Revenue USD 0; production NO-GO; live-verified 0%.
