# Shared Product Revenue Engine & Isolated Commercial Sandbox

## Boundaries

The canonical product registry, commerce ledger, GHL sync registry, FINANCE,
emergency controls and existing TRI/Render scheduler are reused. Registering a
product automatically returns the versioned commercial policy; existing products
inherit the same policy without duplication. This is a governed optimization
system, not authorization for autonomous advertising or outreach.

The product portfolio uses verified ledger receipts, attributed refunds, disputes,
fees and expenses only. It reports contribution, not fully allocated net profit.
Shared or historically unattributable deductions remain visible separately.
Recommendations are recalculated as evidence changes and the existing Render
dispatcher records deduplicated internal audit evidence. It does not make live
campaign, price or budget changes.

## Start the no-cost sandbox

In the TRIAPP repository, with Node 22.5+ installed:

```bash
npm ci
npm run sandbox:test
npm run sandbox:start
```

The first test command executes the prior nine commercial-journey scenarios plus
product-level, isolation, cost, signed payment and mock GHL provisioning tests.

The launcher starts an isolated local API on `http://127.0.0.1:3001` with a
fresh in-memory SQLite database, generated local-only auth and webhook secrets,
one synthetic workspace, product and pending order, and a $0 budget. It does not
load the repository's .env or contact any external provider; external HTTP fetch
is blocked. It prints local credentials in the developer terminal only.
Stop the process with Ctrl+C to reset. Do not expose the API publicly.

In a separate terminal:

```bash
npm run dev --workspace @triapp/web -- --hostname 127.0.0.1
```

Visit http://localhost:3000, enter the sandbox owner token and workspace ID in
the APEX session fields, then use CONTROL's Product revenue engine. Register a
draft offer and refresh the portfolio. It will start at zero collected revenue.
For GHL, the automated test suite exercises an in-memory API fixture; the
interactive local server has external GHL disabled. No real customer data is used.

To simulate payment use the generated local webhook signing secret and the
printed pending order ID to create a synthetic signed Stripe event:
`checkout.session.completed`, object `payment_status: "paid"`,
`currency: "usd"`, `amount_total: 10000`, `id` unique, metadata containing
the printed `workspaceId` and `orderId`. Sign timestamp plus period plus raw
JSON with HMAC-SHA256. POST to the local /v1/commerce/webhooks/stripe endpoint.
Replaying the same event cannot duplicate the receipt. These records disappear
on reset and cannot be promoted into live revenue.

## One shared GHL pipeline per authorized workspace

Once a dedicated test sub-account and scoped credentials have been authorized,
configure its GHL_API_KEY, GHL_LOCATION_ID, GHL_REVENUE_WORKSPACE_ID on the
isolated server (not in the repository). The latter must equal the exact
workspace ID. Leave the setting unset in all other environments until explicitly
commissioned. Use GHL sub-account scopes opportunities.readonly and
pipelines.create. The adapter uses the documented v3 pipelines API:
https://marketplace.gohighlevel.com/docs/ghl/opportunities/get-pipelines/
https://marketplace.gohighlevel.com/docs/ghl/opportunities/create-pipeline/index.html

POST /v1/ghl/revenue-pipeline with workspaceId and apply:false checks for the
canonical pipeline by name and exact ordered stage list. It will respond
would_create, verified_existing, or fail closed for drift. Only an owner can
call apply:true with exact confirmation CREATE SHARED REVENUE PIPELINE.
The adapter never overwrites existing pipelines, creates at most one named
pipeline per location, and independently reads back the result before recording
audit evidence. The products share the pipeline; per-product GHL mapping is
shown separately for diagnostics.

Configure visual funnels/snapshots/workflow templates only through supported GHL
capabilities. This change does not activate or clone external workflows, send
messages, publish content, or perform paid execution.

## Production-shaped staging (not provisioned by this change)

On the VPS or Render, commission a separate application environment, Supabase
staging project/branch (migration 20261220000024 after prior migrations), GHL
test sub-account, Stripe test-mode webhook, sandbox-only API keys and isolated
domains. Use synthetic data, a $0 real-spend ceiling, no live channels, and no
production database or secrets. Confirm provider pricing first. Restrict access
to the owner and disable outbound networks except sandbox provider endpoints.
Stripe staging requires livemode:false; production requires livemode:true.
Only promote code/config after verification; never promote sandbox records.

## Release gates

- Full TypeScript build, typecheck, guards and tests pass.
- Verify the Postgres migration on staging first; confirm RLS/tenant isolation.
- Read-back verify a test GHL shared pipeline; do not overwrite live workflows.
- Test signed, unpaid, partial, duplicate and refund/dispute payment events;
  verify delayed-payment behavior with provider test mode.
- Validate reconciliation, immutable audit trail, budget limits, consent,
  suppression, emergency stops and rollback.
- Explicit owner approval and independent SENTINEL evidence are required before
  any live promotion. No real advertising or customer communication is authorized.
