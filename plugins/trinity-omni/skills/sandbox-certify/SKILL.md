---
name: sandbox-certify
description: "Create or verify a safe integrated sandbox, rerun mandatory checks and assess GO/NO-GO evidence."
disable-model-invocation: true
---

# Sandbox Certify

Read `${CLAUDE_PLUGIN_ROOT}/references/operating-protocol.md` and follow current repository instructions before acting. Use `${CLAUDE_PLUGIN_ROOT}/references/review-catalog.md`, `${CLAUDE_PLUGIN_ROOT}/references/evidence-and-gates.md` and `${CLAUDE_PLUGIN_ROOT}/references/sandbox-scenarios.md` as appropriate. These are supplemental checklists, not proof or new authoritative requirements.

Scope: $ARGUMENTS. Read sandbox-scenarios.md and evidence-and-gates.md under the shared references. Do not deploy or merge as part of certification without explicit authority.

Inspect existing sandbox first. Confirm isolated synthetic identities/projects, data/storage/queues/caches, scoped keys/test-mode accounts, egress allowlist, no production URLs/credentials/real charges/customers/messages/publication/ads. Prove denial before executing tests. Verify reproducible setup/teardown, migrations, safe cleanup scope; label mocks and provider sandbox evidence separately. Never use prod data for unsafe testing.

Run applicable unit/integration/contract/DB/RLS/auth/security/agent eval/model/budget/workflow/commerce/browser/mobile/negative/recovery/concurrency/performance/backup/rollback tests with actual discovered commands. Add meaningful properties/fuzz/mutation/state-machine where risk justifies. Verify positive and negative actual state/absence of prohibited side effects, not status alone. Record exact revision/env, commands, counts/time/coverage, artifacts; separate pre-existing failures; fix root causes in isolated authorized remediation. Independent review challenges diffs and reruns critical cases. Staging, restored backup, rollback, signing/physical acceptance are distinct. Any failed, skipped, blocked or unverified applicable mandatory gate = NO-GO. Report gate-by-gate scope/limitations and exact next action; approval required before release.
