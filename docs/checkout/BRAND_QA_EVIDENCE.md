# Checkout brand-QA evidence closure

Deterministic gold/ivory SVG artifacts shipped in-repo (no paid generation):
`apps/web/public/checkout/trinity-hero.svg` (1600x900) and
`trinity-logo.svg` (800x200, transparent), wired into `CustomCheckout`.

Inspection: `node scripts/checkout-brand-evidence.mjs` reads the actual
artifacts — color inventory (palette-only), orange-hue rejection, WCAG
contrast on black, viewport type scaling at 360/390/412, SHA-256 — and
writes `docs/checkout/brand-qa-evidence.json`. Asset score 96, zero
critical defects, no orange text. Hashes are pinned in
`CHECKOUT_ASSET_EVIDENCE` (contracts) and enforced by test; rubric points
count only while hashes match the shipped files.

Honest score: sandbox brand QA **90/100** (was 80). Remaining named
losses, not faked: Stripe Payment Element iframe render (-4), Turnstile
iframe render (-3), physical mobile viewport (-3). 100 and the >=92 gate
require test-mode browser/device evidence. GHL funnel remains 92/100 in
TEST MODE. Production NO-GO, live-verified 0%, revenue USD 0.
