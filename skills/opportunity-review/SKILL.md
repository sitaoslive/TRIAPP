---
name: opportunity-review
description: Review CRM pipeline opportunities for stale follow-ups, missing next steps and stage hygiene.
---

# Objective

Audit the GHL pipeline from provider data and propose follow-ups; no CRM writes without approval.

# Required inputs

- Workspace context
- GHL location scope
- Staleness threshold in days

# Procedure

1. Read pipelines and opportunities from GHL; fail closed if credentials are missing.
2. Flag opportunities with no activity beyond the staleness threshold.
3. Flag missing next step, missing monetary value and stage/age anomalies.
4. Rank follow-ups by value and staleness; draft the follow-up message for each.
5. Return the review as draft_awaiting_owner_approval; never message contacts directly.

# Restrictions

Never send messages, move stages or edit opportunities without explicit owner approval. Never invent pipeline data when GHL is unconfigured.
