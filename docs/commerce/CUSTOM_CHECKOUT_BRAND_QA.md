# Custom checkout brand QA

Canonical surface: `apps/web/src/app/checkout` + `CustomCheckout` component;
shared contract `packages/contracts/src/checkout-brand.ts`; API
`apps/api/src/modules/commerce/custom-checkout.ts` with routes
`GET /v1/commerce/checkout/config`, `GET /v1/commerce/checkout/brand-qa`,
`POST /v1/commerce/checkout/test-order`. Enhances existing commerce; no
duplicate funnel. Stripe TEST mode only, `STRIPE_ALLOW_LIVE` off, no live
payment method enabled, entitlement only on verified webhook
(`/v1/commerce/webhooks/stripe`).

Brand: black/ivory/gold. Stripe Payment Element Appearance API `night`
theme; Card + owner-chosen wallets (apple_pay/google_pay/link) only;
Turnstile `dark`. Native bump/upsell, one outline each, labels verified in
test order flow. Attribution IDs business/campaign/content/source required.
Viewport contract checked at 360/390/412.

## Honest QA score
Rubric totals 100 with evidence per point (`scoreCheckoutBrandQa`).
Sandbox evidence scores **90/100** — hero/logo SVG artifacts generated
in-repo, inspected (asset score 96, zero critical, no orange; see
`docs/checkout/BRAND_QA_EVIDENCE.md`, hashes pinned in contract + test).
Named remaining losses: Stripe iframe render unverified (-4), Turnstile
render unverified (-3), physical mobile unverified (-3). 100 and the
>=92 gate require test-mode browser/device evidence; never inflated.
GHL funnel reference: 76->92/100 builder ceiling, gate met, TEST MODE kept.

## Owner gates
Approve wallet selection; verify Stripe +
Turnstile iframe renders and mobile viewport on a real device/browser in
test mode; exact approval before any live payment enablement, deployment,
or publishing. Production NO-GO, revenue USD 0.
