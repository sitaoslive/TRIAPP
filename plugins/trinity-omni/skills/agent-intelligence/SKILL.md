---
name: agent-intelligence
description: "Audit and improve APEX, Trinity, NEXUS, Hermes, verification, memory and bounded agent execution."
disable-model-invocation: true
---

# Agent Intelligence

Read `${CLAUDE_PLUGIN_ROOT}/references/operating-protocol.md` and follow current repository instructions before acting. Use `${CLAUDE_PLUGIN_ROOT}/references/review-catalog.md`, `${CLAUDE_PLUGIN_ROOT}/references/evidence-and-gates.md` and `${CLAUDE_PLUGIN_ROOT}/references/sandbox-scenarios.md` as appropriate. These are supplemental checklists, not proof or new authoritative requirements.

Scope: $ARGUMENTS. Follow current canonical ownership in AGENTS.md; do not introduce alternative orchestrators or memory systems. Roles are capabilities, not a requirement for more agents.

Inventory actual runtime/session/version/licensing, manifest/tool schema and handler, actor/project scope, model route, memory scope, deadline, delegation depth/step/cost limits, state and evidence. Trace natural task to plan, deterministic authorization, governed tool invocation, actual result and independent verification. Distinguish planning from execution; no LLM-only permission decision. Delegated child inherits narrower rights and remaining budgets, never expands. Bound recursion, retries, tool steps, context and concurrency; persist durable task/checkpoints and reconcile unknown effects before retry.

Integrate Hermes sessions, memory, skills, tools, browser, subagents and scheduling only through existing approved contracts; preserve single ownership of job state. Scoped memory includes provenance, date, confidence, version, project, sensitivity, source and correction/deletion; retrieve only relevant permitted facts. Protect against indirect prompt injection, memory poisoning, untrusted skills and browser content. Test multi-turn restart, correct retrieval/conflict/correction, other-tenant denial, expired credentials/approval, tool bypass, recursion, provider interruption and actual evidence. Evaluate quality, cost and successful actions; controlled learning and versioned improvement only with verified outcomes and required approval.
