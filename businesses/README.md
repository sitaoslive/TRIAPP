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
`packages/contracts/test/contracts.test.ts`):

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
`templates/business.template.yaml`, fill verified facts, register the id and native owner in root
`BUSINESSES.yaml` in the same change. The validator derives its IDs from that registry.

## Identity and structure guard

The root registry is authoritative for business identity, owner department,
registered unambiguous legacy aliases and next readiness gate; per-lane
`business.yaml` defines the stable business status and existing product terms.
Lifecycle and budget mirrors must agree with it. `offers.yaml` retains its
existing product/offer mirrors for compatibility; CI rejects drift, normalized
duplicate product names, unknown/duplicate workforce departments
and duplicate channel contracts. Shared capabilities remain in their native modules.

Legacy sandbox workspace creation normalizes `trinity_ad` to `trinity-studio`.
Generic legacy keys such as digital_products, ai_agent_factory, comedy_media,
youtube, software_ventures and any `authorized_*` prefix cannot identify a
single business and are rejected; use the intended canonical business ID.
The registry holds exactly the eight existing lanes plus the client template;
paused lanes resolve with sandbox cap 0. A registry identity
never grants live access, spending, distribution or payment authority.
