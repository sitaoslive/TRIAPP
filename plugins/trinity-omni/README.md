# Trinity OMNI — Claude Code plugin

An opt-in engineering knowledge and workflow plugin for TRIAPP. It does not grant credentials, override permissions, run background services, install hooks, or deploy anything. Current repository instructions (especially AGENTS.md), approved requirements and actual evidence remain authoritative. This public edition intentionally contains no private project knowledge, personal records, account configurations, customer data or confidential financial targets.

## Install after the marketplace is present on the target branch
From Claude Code:
```
/plugin marketplace add sitaoslive/TRIAPP
/plugin install trinity-omni@triapp-marketplace
```
For working-tree validation, run `claude plugin validate .` at the marketplace root and install from a local checkout using `claude plugin marketplace add .` followed by `claude plugin install trinity-omni@triapp-marketplace`. Reload plugins or restart the client if required. Verify that the commands are listed before reporting installation success.

## Skills
| Command | Use |
|---|---|
| /trinity-omni:master-audit | Complete scoped read-only audit and evidence-based remediation roadmap |
| /trinity-omni:engineering | Repair, reuse, wire, test, review and optimize scoped implementation |
| /trinity-omni:integration-wiring | Trace actual API, agent, provider, workflow, database and UI edges |
| /trinity-omni:agent-intelligence | Governed agents, Hermes, scoped memory and evaluations |
| /trinity-omni:commercial-lifecycle | Opportunity through payment, delivery, support and reconciliation |
| /trinity-omni:gohighlevel | Supported CRM/funnels/workflows/payments/social and safe verification |
| /trinity-omni:model-optimizer | Central routing, caching, cost, budgets and quality |
| /trinity-omni:creative-distribution | Actual media, quality, approval, scheduling and analytics |
| /trinity-omni:mobile-office | Owner UX, Android, widget, notifications, voice and office workflows |
| /trinity-omni:data-security | Identity, APIs, RLS, privacy, financial and tool governance |
| /trinity-omni:workflow-recovery | Durable jobs, infrastructure, failover, observability and incidents |
| /trinity-omni:sandbox-certify | Isolated test strategy, independent verification and GO/NO-GO |
| /trinity-omni:resume | Resume from canonical evidence and next action without rebuilding |

Each skill is manually invocable and loads a shared operating protocol only when requested, reducing context overhead. They are instructions for authorized work, not proof that any runtime capability is implemented. They do not pre-approve shell/network/financial/external actions. Keep private material in a private Claude Project, not this public repository. Do not create competing ledgers from the reference checklist; reconcile it to existing requirement IDs.

## Maintainer verification
Run `python3 plugins/trinity-omni/tests/validate_layout.py` from the marketplace root, and the actual Claude CLI validator. The Python check validates manifest relationships, skills/frontmatter and absence of permission preapprovals; it does not replace Claude's schema validator or application tests. Follow all repository-required checks before merge. Treat unexecuted checks as unverified.
