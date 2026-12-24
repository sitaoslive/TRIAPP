# businesses/ — isolated business lane configs

One directory per business, one `business.yaml` per lane. Config only:
no runtime, no duplicated services. Shared infrastructure (GHL, Stripe,
creative pipeline, department lanes) is referenced, never reimplemented here.

| Lane | Status | Keyword | Notes |
|---|---|---|---|
| trinity-studio | active | ICON | High-ticket services; LinkedIn never carries low-ticket offers |
| trinity-to-start | active | MAP | $13 funnel/store live; product P0 alignment uncertified (31/100) |
| trinity-action-lab | active | — | $29 buyer-lane ascension; depends on trinity-to-start |
| affiliate-highlevel | active | — | 40% recurrent; revenue USD 0 |
| affiliate-beehiiv | active | — | 50%/12mo; payout setup pending owner |
| the-unqualified | paused | — | Setup approved, publish nothing |
| petwise | paused | ROUTINE | Own accounts only; hidden from Trinity store |
| telegram-course | paused | — | Bot parked |

Rules enforced by `validate.mjs` (run in CI via
`packages/contracts/test/business-configs.test.ts`):

- Verified facts only, dated under `evidence`; unknowns are explicit
  `null`s listed under `unknowns`. Never invent prices, proof or metrics.
- Repository is public: no secrets, credentials, customer data or
  confidential material in any config.
- Isolation walls: unique `biz:`/`pnl:` tags, customer namespace,
  keyword ownership, knowledge pack per lane; P&L never blended;
  cross-business references only via declared `dependencies`, and any
  real cross-business bridge needs named owner approval.
- Personal, Atomé and LEX worlds are excluded from every lane.
- Paused lanes have `sales.enabled: false`.
- Consent, suppression, exact-batch approval, AI disclosure and
  no-fake-proof are `true` in every lane; spend cap ≤ USD 5/day,
  prepaid only, no auto top-up.

Format: `business.yaml` uses the JSON-compatible subset of YAML so
validation is dependency-free (`node businesses/validate.mjs`).
Schema: `schema/business.schema.json`. New lane: copy
`templates/business.template.yaml`, fill verified facts, add the id to
`EXPECTED_IDS` in `validate.mjs` in the same change.
