# GHL commercial reconciliation and sandbox

## Run the isolated sandbox

From repository root, use Node 22.5+ and `npm ci`, then `npm run build` and `npm run sandbox:commercial`. The existing HTTP/SQLite commercial scenarios and customer journey test are reused, not replaced. The inventory tests inject a fixture fetch implementation restricted to `sandbox.invalid`. No GHL, Stripe, AI, Render or messaging credentials are necessary. Do not provide production credentials. The new same-workspace order-owner regression prohibits another customer from borrowing a verified order to unlock access.

The suite checks payment replay, fulfillment gates, customer isolation, contact consent, duplicate attribution, budget enforcement, provider interruption, funnel release checks, GHL inventory identity/completeness and duplicate catalog candidates. It does not test real provider settlement or membership provisioning.

## Read-only live commissioning

In a secured operator environment, set `GHL_API_KEY`, `GHL_LOCATION_ID`, `GHL_EXPECTED_LOCATION_ID` to the independently authorized account's matching location, and `GHL_LIVE_AUDIT=1`. Run `npm run ghl:audit`. This performs only four inventory reads (workflow search POST is read-only), fails closed on missing credentials, non-2xx responses, incomplete pages or discrepancies, and returns a sanitized report. It does not create products, publish workflows, send messages or charge money. The command does not authorize production even with a clean inventory. For collections over the bounded page size, audit reports incomplete instead of certifying. Do not store credentials in Git.

## Verified live account observation (2026-12-19)

Authorized connector reads returned 51 workflows (24 published and 27 draft), 9 pipelines, 16 products, and 3 funnels; eight native product factory workflows remain draft. Telegram has five pairs of potential duplicate SKUs with matching prices previously observed; no dedicated Telegram or PETWISE funnel appeared in the funnel list. No product or funnel was removed. Account IDs and workflow IDs are not committed; resolve by exact names, then verify scopes and bindings.

## Remaining production gates

- Reconcile exact product and price IDs to actual checkout/order line IDs and entitlement ledger. GHL observation cannot grant paid access. Reconcile refunds and chargebacks against the processor; validate customer identity.
- Test signed GHL webhook ingestion, location-to-workspace mapping, replay protection and durable event processing. The current webhook route validates signature but acknowledges events without applying commercial changes; caller-provided workspace must not determine routing.
- Convert caller-asserted sync verification and funnel readiness into actual read-after-write evidence; prevent stale mappings overwriting current external IDs.
- Implement governed opportunity, product/price, conversation, workflow and social management using approved API scopes and readback. Visual funnel editing remains manual unless a supported API exists. Native AI actions must respect central provider/cost policy; no live invocation until commissioned.
- Test single-subaccount separation including all brands and private APEX/LEX exclusion. Keep factory drafts inactive until the staging tests pass. GHL inventory checks are not live checkout certification.
- Run full release CI, verified backup/restore, and a zero-cost staging pilot with synthetic contacts and processor test payments only. No live sends, payments, scheduled posts or membership access during tests.
