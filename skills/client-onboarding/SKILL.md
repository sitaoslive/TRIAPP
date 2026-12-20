---
name: client-onboarding
description: Onboard a client idempotently after a verified payment: CRM record, workspace checklist and welcome draft.
---

# Objective

Convert a processor-verified payment into an idempotent onboarding package without granting unverified entitlements.

# Required inputs

- Workspace context
- Verified payment reference (processor source)
- Client identity and purchased offer code

# Procedure

1. Verify payment status from the processor record; block if not paid or synthetic/test.
2. Resolve the purchased offer from the authoritative offer registry.
3. Upsert the CRM contact/opportunity idempotently (dedupe by payment reference).
4. Generate the onboarding checklist and welcome-message draft.
5. Submit for SENTINEL review; external delivery stays draft_awaiting_owner_approval.
6. Record onboarding state so re-runs with the same payment reference are no-ops.

# Restrictions

Never grant entitlements from screenshots, redirects or test-mode payments. Never send the welcome message without owner approval.
