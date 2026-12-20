---
name: resolve-support-request
description: Resolve a customer support request against verified order records and policy, drafting the reply for approval.
---

# Objective

Produce a policy-bounded support resolution grounded in verified order data.

# Required inputs

- Workspace context
- Customer identifier
- Support request text
- Verified order/payment reference when applicable

# Procedure

1. Load the customer and verified order records; block claims that cannot be verified.
2. Classify the request: access, billing, delivery, quality or other.
3. Check the applicable policy (refund window, delivery SLA, warranty) deterministically.
4. Draft the resolution and customer reply with exact amounts/dates from records.
5. Escalate to the owner when policy does not cover the case or amounts exceed limits.
6. Return draft_awaiting_owner_approval; never refund or message without approval.

# Restrictions

Never issue refunds, promise compensation outside policy, or disclose other customers' data. Never invent order status.
