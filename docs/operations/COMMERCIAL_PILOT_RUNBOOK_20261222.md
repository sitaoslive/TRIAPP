# Commercial Pilot Runbook — Layer 9 preparation (2026-12-22)

**Status: preparation only. Production NO-GO. Real revenue USD 0. Live-verified 0%.**
No live sale, outbound message, ad spend, publishing, deployment or credential
use is authorized by this document. Everything below that describes customer
contact is a **draft procedure/template, not sent**.

## 1. Chosen lane and price source

- Lane: `pilot-printables-home` — "SAMPLE SPEC — Calm Home Organization
  Printables" (TRINITY_DIGITAL), from `buildPilotCatalogue()`
  (`apps/api/src/modules/revenue-engine/pilot-catalogue.ts`).
- Price: **USD 10.00 (1000 minor)** — catalogue *planning price only*
  (`planningPriceMinor`), proposed, **not owner-confirmed**, not a market claim.
- Product status in catalogue: `spec_only_not_for_publication`, `isSample: true`.
  There is no finished deliverable yet; building/QA of the actual files is an
  owner-gated step before any pilot.
- TRINITY TO START ($13 historical, blueprint §14) was checked and is **not**
  in the pilot catalogue; its deliverable/price remain "available but
  unverified" (`INFRASTRUCTURE_PRESERVATION_INVENTORY.md`). It was not
  invented into the harness. Owner may substitute it at Gate 1 below after
  verifying deliverable + price.

## 2. What was built (sandbox verified)

`apps/api/src/modules/revenue-engine/commercial-pilot-harness.ts` +
`apps/api/test/commercial-pilot-harness.test.ts` (20 tests). Reused, not
duplicated: `pilot-catalogue.ts` (lane/price), `stripe-checkout.ts`
`stripeModeFromKey` (live-key rejection), `unit-economics.ts`
(contribution/break-even/required-units), `types.ts` (clock/ids/hash).
Authoritative live paths stay in `commerce-ledger.ts` (exact
amount/currency/status, cumulative refund/dispute, ambiguous reconciliation,
webhook mismatch rejection) — the harness mirrors those semantics in-memory,
with a fake processor, no network/DB/GHL/email, synthetic `.invalid` lead,
and every amount labeled `TEST_SIMULATED_NEVER_REAL`. Real baseline stays
USD 0 in every result object.

Lifecycle simulated deterministically: opt-in lead (synthetic) → checkout
session (test-mode flag enforced, live/unrecognized keys rejected,
idempotency-key dedupe) → HMAC-signed webhook simulation → exact
amount/currency/product/status verification → entitlement + expiring private
delivery link (synthetic `.invalid`, never sent) → TEST/SIMULATED receipt →
full refund → entitlement revocation → reconciliation → illustrative
contribution calculation.

Negative cases covered by tests: wrong amount, wrong currency, wrong
product, bad signature, unpaid status, replayed webhook (deduplicated),
duplicate fulfillment under a new event id (deduplicated), refund after
delivery (revokes + blocks delivery), cumulative over-refund rejected,
partial refund keeps entitlement, ambiguous processor state (fulfillment
blocked, reconcile-before-retry), reconciliation mismatch flagged,
live-mode attempt blocked, live key blocked, non-synthetic email rejected,
delivery-link expiry.

## 3. Support intake procedure (draft — not active)

1. Intake channels (only after owner enables them): support email / GHL
   conversation. Until then, no customer channel exists and none is promised.
2. Triage within 1 business day (target, to confirm): classify as
   delivery-access, refund request, chargeback/dispute, product quality,
   billing question, other. Record order/session id, product, amount,
   currency, timestamps; never record full card data (processor-hosted only).
3. Verify identity against the order email before changing entitlements.
4. Log every case against the order in the commerce ledger notes; keep
   personal data minimal and inside the correct business workspace
   (businesses stay isolated; no LEX/client data in Trinity commerce).

## 4. Refund / chargeback procedure (draft)

1. Confirm payment in the processor (settlement truth), exact amount/currency,
   and cumulative refunds already issued (never refund more than paid).
2. Owner approval required for any live refund until owner sets a written
   auto-approve threshold. Sandbox refunds in the harness need none.
3. Issue refund via processor only (never manual cash/card handling);
   on full refund, revoke entitlement and invalidate delivery links
   immediately (harness behavior; live path: `commerce-ledger.ts`
   `processRefund` cumulative logic).
4. Chargeback/dispute: do not re-charge; gather evidence (signed webhook,
   entitlement/delivery timestamps, consent record, receipt), submit via
   processor dashboard within its deadline, revoke entitlement on dispute
   per ledger dispute handling, record outcome in reconciliation.
5. Reconcile daily during any pilot: processor readback vs ledger vs
   entitlements; ambiguous outcomes are reconciled before any retry —
   never blind-retry an irreversible POST with a new idempotency key.
6. Response templates (drafts, not sent; owner approves wording):
   - Delivery help: "Thanks for your order. Your download link is valid
     until [expiry]. If it expired, reply from your order email and we will
     reissue it after verifying your entitlement."
   - Refund confirmed: "Your refund of [amount] to your original payment
     method has been submitted; processor timing applies. Access for this
     order has been closed."
   - Refund declined (outside policy): "We reviewed order [id]. Under the
     policy shown at checkout, [reason]. If anything is not working, tell
     us what happened and we will help fix access first."
   - Dispute notice: "We received a payment dispute for order [id] and
     have paused access while the processor reviews it. Reply here if this
     was a mistake so we can help resolve it."

## 5. Entitlement revocation & escalation

- Revoke on: full refund, chargeback, fraud/consent withdrawal, owner order.
  Revocation blocks delivery immediately; partial refund does not revoke.
- Escalate to owner immediately on: any chargeback, suspected fraud,
  amount/currency mismatch, ambiguous processor state unresolved > 24h,
  support backlog > 5 open cases, any request involving another business's
  data, legal/privacy requests. Stop selling (disable checkout) on any
  integrity mismatch until owner re-approves.

## 6. Stop-loss criteria (judged on `actual` evidence only)

Use `evaluateStopLoss` in `unit-economics.ts` (throws on non-actual inputs).
Proposed starting criteria for owner sign-off (not yet approved):
max cumulative loss USD 50; min contribution/unit USD 0 (stop if negative);
max refund rate 20% (2000 bps); review after first 20 sales or 14 days,
whichever first. Budget default remains **USD 0**; the USD 5/day prepaid
ceiling is a cap, not a budget, and no ad spend is authorized.

## 7. Unit economics — illustrative algebra only (NOT forecast)

Assumptions are caller-supplied illustrations, not quotes or demand
evidence: price USD 10.00 (catalogue planning), processor/marketplace fees
320 bps (USD 0.32), expected refunds 500 bps (USD 0.50), variable delivery
cost USD 0.50, variable support USD 1.00, fixed monthly USD 100, upfront USD 0.
Computed by `pilotEconomicsScenario()` reusing `unit-economics.ts`:

| Metric | Value |
|---|---:|
| Price (proposed, catalogue) | USD 10.00 |
| Fees (320 bps illustrative) | USD 0.32 |
| Expected refund (500 bps illustrative) | USD 0.50 |
| Variable delivery + support | USD 1.50 |
| Contribution per sale | **USD 7.68** (76.8% margin) |
| Break-even vs USD 100 fixed/month | 14 sales/month |
| Sales to gross USD 1,000 | 100 |
| Sales to net USD 1,000 after fixed | 144 |
| Monthly net at break-even volume | USD 7.52 |

Sensitivity (contribution/sale, one variable at a time): fees 0/290/500/1000
bps → 8.00/7.71/7.50/7.00; refunds 0/500/1000/2000 bps → 8.18/7.68/7.18/6.18;
support USD 0/1/3/5 → 8.68/7.68/5.68/3.68. Negative contribution ⇒
break-even is `null` (never breaks even); no volume is fabricated.

Stage gates (blueprint §15, none reached, baseline USD 0):
0 → first sale (one real offer, deliverable, funnel, signed payment,
fulfillment, refund test) → first repeatable sales → USD 1k (independently
fulfilled + reconciled, customer feedback) → USD 10k/month (repeatable
channel + positive contribution). No demand/conversion claim is made.

## 8. Owner approval gates before ANY live pilot

All must be explicitly approved by the owner, in order; none is granted by
this layer:

1. **Product choice**: confirm lane (this printable, TRINITY TO START after
   deliverable verification, or another) and that finished files exist + QA.
2. **Price confirmation**: confirm final price/currency, refund policy text,
   license terms, tax handling.
3. **Stripe test keys**: owner provides test-mode keys via secure storage
   (never in chat/repo); run harness-equivalent flow against Stripe test
   mode + signed test webhooks; only then discuss live keys separately.
4. **GHL mapping**: map product/pipeline/tags in the single GHL sub-account
   without touching other businesses (coordinate with open PR #42 GHL work;
   this layer edited no GHL adapter/commerce files).
5. **Budget**: default USD 0. Any spend (ads, tools) needs explicit amount +
   prepaid cap confirmation; no automatic top-ups.
6. **Support readiness**: intake channel, templates above approved, refund
   authority threshold, escalation owner.
7. **Go decision**: explicit owner GO for a bounded live pilot (scope,
   duration, stop-loss from §6) — production remains NO-GO until then.
