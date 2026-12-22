# P0 consolidation — release remains blocked until evidence passes

Base: b4bd0ac06113432a0f80ec36be7cb46e2874dfd5.

- API callers cannot certify GHL sync or funnel readiness. Funnel simulations are confined to test configuration; actual publication requires an independently implemented provider evidence path.
- Native GHL webhooks verify Ed25519 and the configured location, resolve a unique trusted binding, deduplicate receipts, and request reconciliation. A generic HMAC intake cannot substitute for native GHL verification.
- External binding uniqueness is enforced in both test mirrors and the PostgreSQL migration. Migration deliberately fails on pre-existing ambiguous mappings; no data is deleted. Previously asserted verification flags are invalidated and must be reconciled before accepting real notifications.
- Non-read transport operations are not retried automatically. Local GHL duplicate claims fail closed. The claim ledger remains process-local; durable claim/reconciliation and provider-specific retry contracts are outstanding.
- Isolated GitHub sandbox runs all mandatory gates with loopback only, no production credentials, and a separate Android debug check. Failed tests and any unexpected skipped test block acceptance; the two named BLOCKED scenarios (S24 physical Samsung device, S25 live provider round-trip) are reported as blocked, never as passed or certified.
- Remaining: trusted provider readback and native funnel publication; durable revenue/quant state, persistent GHL write claims, real social/checkout/fulfillment lifecycle, workflow graph and product duplicate reconciliation, pending worker jobs, production deployment, physical Android acceptance and resolution of stale PRs. None are certified by this change.
- No live provider write, campaign activation, payment transaction, or production deployment is authorized by this branch.
