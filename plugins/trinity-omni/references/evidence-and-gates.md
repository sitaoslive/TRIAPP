# Evidence and certification checklist
Every result refers to exact revision, environment, date, scope and artifact. No runtime result is bundled here. Use existing canonical ledgers rather than making parallel state systems.

## Finding record
Requirement/scope, finding ID, actual source/symbol/line, revision/env, observed vs expected, reproduction command, artifact reference, confirmed/hypothesis/blocked, severity, root cause, impact/security/cost, dependencies, minimal remediation, positive/negative/recovery acceptance, rollback, reviewer and remaining uncertainty. P0 critical risk/security/finance/data/system-wide, P1 release-blocking or critical business, P2 reliability/UX/efficiency, P3 minor, P4 future. Separate approved target from verified behavior.

## Integration evidence tiers
Configured, reachable, authenticated, authorized read, authorized real sandbox write, business E2E sandbox, staging, authorized production. Simulation is not a live provider test. For every adapter use current supported API/docs and permission scopes; check signature, error, retry, rate, timeout, schema, pagination, dedup, monitoring, persistence, downstream consumer, reconciliation. If blocked, state exact missing access/unsupported operation.

## Mandatory release gate categories
1. Exact revision, environment, artifact, scope and baseline.
2. No unresolved critical or release-blocking findings.
3. Actual required lint/type/build/test results, no skipped/ignored mandatory checks.
4. Positive and denied identity/role/project isolation at every applicable layer.
5. Deterministic approval, budget/credit enforcement and no unauthorized/duplicate financial effects in scenarios.
6. Critical commercial journey (test payment, one fulfillment, reconciliation; real production only authorized).
7. Supported critical integration capability and actual end-to-end evidence.
8. Governed agent execution/memory/model routing, no false success or policy bypass.
9. Safe creative/media storage/distribution and exact approval.
10. Verified clean and upgrade migrations, data constraints and integrity.
11. Failure/recovery, bounded retries, duplicate/unknown outcome handling and single logical effect.
12. Integrated sandbox environment preflight and scenario evidence.
13. Staging exact candidate deploy/smoke and environment drift check.
14. Backup restoration and rollback or safe forward recovery drill.
15. Android build, signing, install and physical acceptance when applicable.
16. Actual redacted observability and evidence trace.
17. Defensive security, secret/dependency checks.
18. Independent verification where required and explicitly scoped owner release authorization.
Any applicable mandatory FAIL, BLOCKED, SKIPPED or UNVERIFIED = NO-GO. N/A only with justified approved scope. An average score does not override a failed gate; zero prohibited effects observed in scenarios is not a universal guarantee.

## Batch report
Objective; baseline and scope; changes and why; actual wiring; commands and measured results; cost/quality optimization; risks; evidence; unresolved failures and uncertainty; exact next action; minimum owner action. Distinguish code added from verified operation.
