# TRI continuous learning and bounded autonomous engineering

Baseline: GitHub main `23807a6ff445caa438a494889d2a3070a1994b51` (PRs
#40 and #13 merged). Local baseline tree matched GitHub exactly. No production
deployment or external AI/provider calls were used.

## Continuous learning

The existing canonical TypeScript outbox consumer now records scoped learning
observations for persisted NEXUS completion/terminal failure and SENTINEL
inspection pass/fail events. It checks the authoritative outbox row identity and
deduplicates replay using a deterministic workspace/event/type hash. Observation
records contain fixed summaries and evidence IDs, never raw payloads, errors,
credentials, prompts or customer records. Observations have status `recorded`,
not applied or independently promoted. An observed completion is not proof of
task correctness. The existing owner/experiment-based promotion controls remain
in force; automatic observations cannot be converted into runtime prompt
adjustments using an unrelated experiment. Invalid, non-finite and negative
measurement evidence is blocked.

The owner-scoped GET /v1/learning/records endpoint and TRI activity view expose
recent observations and the proposed next investigative step. Existing worker
outbox commissioning remains necessary; no new scheduler, database or routing
authority was introduced.

## Bounded engineering repair

`node scripts/tri-engineering.mjs` detects drift with no writes.
`--apply` requires a clean disposable Git checkout, detects only recognized
canonical generator failures, and regenerates the exact documentation counts
and canonical SQLite/Python index mirror blocks. Validation rejects unexpected
paths, untracked files, mode/identity changes, code outside generated markers,
noncanonical generated documentation and unresolved drift. This is real,
deterministic code repair for those specific reproducible defects, not
unrestricted AI-written patches.

The TRI Bounded Engineering Repair workflow runs only on main:
- Manual dispatch is available after merge. A schedule executes only when the
  repository owner sets `TRI_ENGINEERING_SCHEDULE=true`.
- Candidate job has read-only repository permission, no persistent checkout
  credentials, a 30-minute cap, and validates schema, guards, production build,
  types, full Vitest, Python tests and deployment preflight for actual drift.
- The exact patch and checksum are retained as a short-lived artifact. No drift
  means no patch or draft.
- Publishing is separately opt-in via manual `publish_draft` or scheduled
  `TRI_ENGINEERING_AUTO_PR=true`. A separate write-capable job verifies base SHA,
  artifact checksum, allowed paths, generated content and file identity before
  creating a unique draft repair branch/PR. No automatic merge, deployment,
  secrets export, arbitrary patch execution or privileged changes. A
  token-created PR requires independently triggered/reviewed CI before merge.
- The workflow is not live-verified until it runs successfully on GitHub.
  General model-generated code repairs, live provider-backed plans,
  independently sandboxed agent code execution, persistent conversation
  history, deferred notification delivery and physical voice/device acceptance
  remain outstanding. No claim of full autonomous software maintenance.

## Verification

Local full Vitest: 101 files, 1,040 tests passing, two pre-existing explicit
skips (physical Samsung and live Stripe/GHL/YouTube). Targeted engineering,
learning and existing promotion tests: 13 passed. Deterministic fixture
regressions verify read-only detection, actual code repair, canonical output,
dirty checkout, unauthorized path and non-generated code rejection.
Owner-only records, replay, fake/foreign event rejection, safe summaries and
non-application are covered by live local SQLite API tests. Production build,
strict typecheck, schema check, guard checks and static integrity (326 routes,
119 tables, zero violations) passed. Workflow YAML parsed; 30 Python worker tests and deployment preflight (including worker, cron and web artifacts) passed locally. Hosted workflow execution and live worker commissioning remain separate gates.

## PR consolidation snapshot

- #40: merged after fresh GitHub System Integrity CI success; no deploy.
- #13: merged, instructions-only marketplace with 13 manually invoked skills;
  previous CI green, exact plugin layout validated and no existing file
  collision. New main CI remains independent.
- #1, #2, #4, #5, #6, #7, #9, #10, #11, #12, #15: historical branches overlap
  newer architecture; local three-way merge simulations against the earlier
  main snapshot show conflicts. #10 targets an old feature branch rather than
  main. These require selective reconciliation, not wholesale merge.
- #33: independently changing consolidation branch, last observed merge-blocked
  against main; preserve concurrent work. #35: failed CI and cancelled Android
  acceptance in the observed run; no verified native release.
- #17–#29 dependency PRs: all observed merge-blocked; #21, #23, #25 also had
  failed historical CI. Rebase/reassess individually; do not combine major
  tooling and Android upgrades indiscriminately.

The existing historical implementation ledger and traceability matrix were preserved unchanged due to the public disclosure guard; this sanitized addendum carries the new evidence instead. No release or deployment
certification claimed.
