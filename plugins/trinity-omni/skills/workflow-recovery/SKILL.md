---
name: workflow-recovery
description: "Audit and improve durable workflow jobs, scheduler ownership, infrastructure, failover, observability and incident recovery."
disable-model-invocation: true
---

# Workflow Recovery

Read `${CLAUDE_PLUGIN_ROOT}/references/operating-protocol.md` and follow current repository instructions before acting. Use `${CLAUDE_PLUGIN_ROOT}/references/review-catalog.md`, `${CLAUDE_PLUGIN_ROOT}/references/evidence-and-gates.md` and `${CLAUDE_PLUGIN_ROOT}/references/sandbox-scenarios.md` as appropriate. These are supplemental checklists, not proof or new authoritative requirements.

Scope: $ARGUMENTS. Read canonical infrastructure ownership and current approved account roles. Do not add another scheduler, framework, paid service or backup active worker without evidence and authority.

Inventory jobs/triggers/worker/queue ownership, persisted state/operation IDs, claims/leases/fencing, heartbeat, deadline/retries/backoff/cancel/DLQ, provider refs, approval/budget and checkpoints. Prove event delivery and one logical execution. Crash before effect and after provider success before local commit: reconcile unknown effect before retry. Failover pause/fence old owner, transfer approved lease, resume persisted checkpoints, verify no duplicate effect or spend; failback same. Test scheduler/DB/network/queue/provider interruption, stale worker, expired creds, unknown responses, exhausted budget, duplicate/delayed events.

Verify actual deployment revisions, config/schema, least scoped credentials, environment isolation, health/readiness, backups, restore/rollback and measured resource/credit utilization. Correlated redacted trace IDs, task/provider/finance refs, metrics/queue age, alarms and APEX evidence. Incident: detect/classify, authorized contain, preserve evidence, notify owner, reconcile unknown effects, root cause/fix/regression, approved recovery and monitoring. No fabricated health or credit status.
