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
