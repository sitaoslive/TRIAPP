---
name: gohighlevel
description: "Audit supported GoHighLevel CRM, offers, funnels, checkout, workflows, Social Planner and reconciliation."
disable-model-invocation: true
---

# Gohighlevel

Read `${CLAUDE_PLUGIN_ROOT}/references/operating-protocol.md` and follow current repository instructions before acting. Use `${CLAUDE_PLUGIN_ROOT}/references/review-catalog.md`, `${CLAUDE_PLUGIN_ROOT}/references/evidence-and-gates.md` and `${CLAUDE_PLUGIN_ROOT}/references/sandbox-scenarios.md` as appropriate. These are supplemental checklists, not proof or new authoritative requirements.

Scope: $ARGUMENTS. Use canonical commercial ownership and current account policy. Verify actual supported API operations, location scope/permissions, connected accounts and test mode. Never invent or assume website/funnel/workflow publishing endpoints; document unsupported/manual operations and resulting automation gap.

Inventory contacts, fields/tags, consent, pipelines/stages, calendars/appointments, offers/SKUs/prices, funnels/CTA/forms/checkout, workflows with trigger/condition/action/re-enrollment/exit/status, orders, subscriptions, delivery/support, payment webhooks, Social Planner and analytics. Map each provider entity to canonical internal project identity and reconcile IDs/conflicts; correct dedup scope. Avoid duplicate CRM/schedulers. Test synthetic lead/contact→opportunity→offer/checkout→confirmed test payment (verify signature/amount/currency/project)→one entitlement/receipt→support and ledger. For workflows verify actual enrollment/actions and disabled/draft distinction. For social verify approved exact channel/content version, upload/schedule status, provider receipt, analytics and no duplicate. Negative tests: missing scopes, wrong project, opt-out, duplicate event, timeout unknown effect, wrong amount, invalid signature and revoked approval. No production mutation, customer communication, charge, or publication absent exact authorized policy. Record capability/evidence tiers and blockers.
