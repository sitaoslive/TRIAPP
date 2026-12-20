# Product launch factory: operator runbook

This increment does not publish funnels, send communications, activate payments, create ads or claim revenue. Keep all operational releases disabled until sandbox and provider evidence are independently verified.

## API flow

1. Authenticate as a workspace member and POST `/v1/product-factory/plans` with a brief: workspaceId, productCode, name, kind (digital/physical/service), audience, problem, promise, deliverables, priceCents, estimatedUnitCostCents, channels and evidence (source/finding). All currency is USD. Evidence is provided, not independently validated. The deterministic drafts and workflow descriptions are not actual deployed automation.
2. Inspect the stored plan via GET `/v1/product-factory/plans?workspaceId=...&planId=...`. The same canonical brief is idempotent. A different brief using an existing code conflicts; do not invent a duplicate code to bypass reconciliation.
3. Use the existing product registration API to register the exact same name/code/price and leave checkout disabled. If the real GHL catalog already has that product, stop and reconcile existing mapping rather than creating a duplicate.
4. Use the existing governance approval flow: actionType `product_factory.hidden_catalog`, targetId returned as approvalTarget (plan ID + SHA-256 digest), estimatedCostCents 0. Owner must approve the exact plan with a reason. Approval expires for this execution after 24 hours.
5. In a **separately authorized** GHL sandbox/location only, POST `/v1/product-factory/provision-hidden-catalog` with workspaceId, planId, approvalId. Since the location is pinned when the plan is generated, configure the intended test location before preparing an executable brief. An unconfigured draft cannot be provisioned. GHL must support the required product and price read/write scopes.
6. This action requires complete inventory and no existing matching product, claims execution once and verifies that the created product is unavailable in the store plus exact one-time USD price. It never enables checkout or publishes. If any provider result is uncertain, status is blocked_uncertain (or provisioning after a process interruption); inspect GHL and existing IDs manually. Never automatically retry. Native workflow/funnel authoring, actual publication, payment and fulfillment remain separate outstanding gates.

## Verification

Run the existing GitHub isolated system sandbox, which executes the complete Vitest suite including product-factory.test.ts, in a loopback-only isolated environment. This is mock/provider-contract evidence, not live acceptance. The legacy funnel publish API is fixture-only and cannot publish a native GHL funnel.

API contracts checked against HighLevel's official product create, get-by-id and price-create documentation (v3). A verified hidden catalog item is not a released commercial product. No live credentials are needed for fixture tests.
