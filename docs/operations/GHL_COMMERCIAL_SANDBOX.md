# GHL commercial reconciliation and sandbox

## Run the isolated sandbox

From repository root, use Node 22.5+ and `npm ci`, then `npm run build` and `npm run sandbox:commercial`. The existing HTTP/SQLite commercial scenarios and customer journey test are reused, not replaced. The inventory tests inject a fixture fetch implementation restricted to `sandbox.invalid`. No GHL, Stripe, AI, Render or messaging credentials are necessary. Do not provide production credentials. The new same-workspace order-owner regression prohibits another customer from borrowing a verified order to unlock access.

The suite checks payment replay, fulfillment gates, customer isolation, contact consent, duplicate attribution, budget enforcement, provider interruption, funnel release checks, GHL inventory identity/completeness and duplicate catalog candidates. It does not test real provider settlement or membership provisioning.

## Read-only live commissioning

In a secured operator environment, set `GHL_API_KEY`, `GHL_LOCATION_ID`, `GHL_EXPECTED_LOCATION_ID` to the independently authorized account's matching location, and `GHL_LIVE_AUDIT=1`. Run `npm run ghl:audit`. This performs four inventory reads and up to two core product price reads (workflow search POST is read-only), fails closed on missing credentials, non-2xx responses, incomplete pages or discrepancies, and returns a sanitized report including the two owner-defined USD prices ($13 and $29), not checkout IDs or payment authorization. It does not create products, publish workflows, send messages or charge money. The command does not authorize production even with a clean inventory. For collections over the bounded page size, audit reports incomplete instead of certifying. Do not store credentials in Git.

## Verified live account observation (2026-12-19)

Authorized connector reads returned 51 workflows (24 published and 27 draft), 9 pipelines, 16 products, and 3 funnels; eight native product factory workflows remain draft. Telegram has five pairs of potential duplicate SKUs with matching prices previously observed; no dedicated Telegram or PETWISE funnel appeared in the funnel list. No product or funnel was removed. Account IDs and workflow IDs are not committed; resolve by exact names, then verify scopes and bindings.

## Remaining production gates

- Reconcile exact product and price IDs to actual checkout/order line IDs and entitlement ledger. GHL observation cannot grant paid access. Reconcile refunds and chargebacks against the processor; validate customer identity.
- Signed contact/opportunity intake is implemented and sandbox-tested: strict location, verified unique mapping, durable receipt/outbox, exact replay deduplication and mapping invalidation. Commission external webhook subscription and processing of the new outbox event; do not route unknown contacts automatically. Payment events remain on the processor path.
- Caller-asserted sync verification is rejected, stale identity writes blocked and trusted CRM readback implemented. Funnel readiness still needs provider-derived evidence.
- Implement governed opportunity, product/price, conversation, workflow and social management using approved API scopes and readback. Visual funnel editing remains manual unless a supported API exists. Native AI actions must respect central provider/cost policy; no live invocation until commissioned.
- Test single-subaccount separation including all brands and private APEX/LEX exclusion. Keep factory drafts inactive until the staging tests pass. GHL inventory checks are not live checkout certification.
- Run full release CI, verified backup/restore, and a zero-cost staging pilot with synthetic contacts and processor test payments only. No live sends, payments, scheduled posts or membership access during tests.


## Trusted CRM reconciliation

`npm run ghl:reconcile` reads a specific provider contact or opportunity, validates the location and remote identity, and records actual readback in the existing sync registry. It requires operator opt-in `GHL_RECONCILE_APPROVED=1`, matching location and expected location, DATABASE_URL, GHL_RECONCILE_WORKSPACE_ID, GHL_RECONCILE_ENTITY_TYPE (contact/opportunity), GHL_RECONCILE_INTERNAL_ID and GHL_RECONCILE_EXTERNAL_ID. Use only independently verified bindings. It cannot grant paid access or send a message; a mapped contact's DND can only opt out, never opt in. No production call was made during development. This is an explicitly invoked operator command, not an automatically commissioned event consumer.

## Sandbox expansion (2026-12-20)

The 12-test commercial suite includes signed webhook collision, exact replay, forged location/workspace, invalid signature, ambiguous binding, version conflicts, mocked provider readback, two exact core USD prices, malformed/incomplete/duplicate price checks and authorization boundaries. It uses synthetic data and no live provider calls. The price audit does not create hidden products, verify actual checkout selection or reconcile the other 14 catalog records. Product creation, visual funnels, payment test settlement and Telegram membership cannot be certified by these fixtures.

Consolidated candidate additionally requires `GHL_WORKSPACE_ID` equal to the independently configured `GHL_RECONCILE_WORKSPACE_ID`. Never establish workspace binding from an inbound webhook or caller's mapping assertion.

### Governed Cinema publication

The owner must approve the exact proposed campaign, asset ID/version, channel, GHL account,
caption, scheduled UTC instant and timezone using the existing governance approval action
`cinema.publish`. An unapproved schedule request returns 403 with its canonical approval target.
Create and decide that approval through the existing owner governance controls, then replay the
identical schedule request. A changed payload requires a fresh approval and idempotency key.
At submission, the server rechecks the persisted payload approval, owner access, GHL workspace
binding, emergency controls and matching asset digest; the existing explicit external upload
confirmation and trusted GHL readback remain mandatory. A scheduled record is not a published post.
Previously created schedules lacking exact approval are blocked before any provider action.

### Owner resource discovery

`GET /v1/ghl/discover?workspaceId=...` retains the bounded summary, now including products.
For an individual page use `resource=products` or `resource=funnels` and optional
`offset=0&limit=50` (maximum 100). The same route accepts `workflows`, `pipelines`,
and `social_accounts` for read-only collection discovery; non-paginated collections reject
nonzero offsets. The owner and configured workspace/location must match. Advance using
`nextOffset`; `total=null` means the provider did not supply a verified count. A short page
without a reported total is not proof of a complete inventory. No write or activation occurs.
