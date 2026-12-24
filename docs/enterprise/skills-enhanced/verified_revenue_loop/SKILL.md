---
name: verified-revenue-loop
description: "Certify the revenue loop end to end: content to consent to checkout to verified payment to delivery exactly once to support and ledger."
---

# Verified Revenue Loop

## Certify one loop before scaling

- Pick one offer, one audience, one price, one checkout path and one delivery path and write the pass criteria before testing.

- Check the price against comparable market offers and the value delivered and lower or restructure it when buyers would reasonably refuse it.

- Run the full path in test mode from landing page through payment, entitlement, delivery, receipt and support contact.

- Read back each state from the system that owns it and label the loop verified in test, partial or blocked with the exact failed step.

## Separate money states

- Keep test payments, live payments, refunds, fees, taxes and net profit as separate ledger entries with source and time.

- Never present a simulator, price proposal, pipeline estimate or test order as verified revenue.

- Keep live payments, advertising spend and production launch behind explicit owner approval even when the test loop passes.

- Stop scaling when delivery, refund handling or support cannot keep up with the sales automation.

## Improve from evidence

- Change one variable at a time across hook, offer, price, page, sequence and follow up and keep the prior result for comparison.

- Promote a variant only when it improves consented leads, conversion or net profit on a fair sample.

- Record the decision, evidence and next test in the owning goal or tracked item so later automation does not repeat a failed variant.

- Report the one blocker that prevents the next verified sale before listing optional enhancements.

## Prove the unhappy paths

- Test refund, failed payment, duplicate purchase and cancelled subscription states in test mode before live approval is requested.

- Verify entitlement removal, receipt, support contact and ledger entry for every unhappy path, not only the successful purchase.

- State fulfillment time, refund terms and support owner on the offer page before the first live sale.

## Available connectors

- [HighLevel](/opt/hatch/connectors/ghl/CONNECTOR.md) for funnels, consented contacts, pipelines and campaign follow up.

- [Stripe](/opt/hatch/connectors/stripe/CONNECTOR.md) for payment products, prices, invoices and payment state when connected.

- Use `muse.connector_search` to find other connectors and `muse.skill_search` to find related skills.

- If nothing here fits, look on the web for a maintained API or MCP server and set it up with [Custom Connectors and MCPs](/opt/muse/skills/custom-connector-setup/SKILL.md), or build a custom connector.

## Alternatives for better results

- Sell a done for you service first when product delivery is not ready and use paid delivery evidence to shape the product.

- Use a waitlist or deposit test when demand is uncertain and treat deposits under the refund terms the user approved.

## Expert upgrade 2026-12-23 — revenue loop certification (original synthesis)
Evidence: [practitioner] money-model sequencing, unit economics discipline.
1. Certify in order: traffic -> consent -> checkout -> payment -> delivery -> support -> refund path -> referral. One broken link = loop uncertified.
2. Test with real test-mode order end-to-end plus failure cases: declined card, duplicate webhook, refund, expired link.
3. Unit economics per loop: CAC, conversion each step, AOV, margin after fees, payback days. Unknown cost is never zero.
4. Entry offer must cash-flow acquisition before scaling spend; raise caps only from proven revenue.
5. Revenue counts only when paid out/settled; simulated, pending, self-reported = $0 baseline.
Trinity gates: Stripe live owner-approved, $5/day prepaid cap, exact-batch traffic only after >=92 funnel.

## Algorithms & monetization upgrade 2026-12-23 (original synthesis, evidence-labelled)
Evidence: [Practitioner/vendor, no holdout] order bumps ~30-40% take, one-click upsell lifts AOV materially; treat as direction, not guarantee. [Study/vendor] email flows earn ~10-30x revenue/recipient vs broadcasts.
1. Certify ladder: free magnet -> $13-29 entry + $9-19 bump -> $49-99 core -> $149-349 workshop -> $490-990 sprint -> $1,490 done-for-you (application/call).
2. Fee math before pricing: fixed per-sale fees punish low prices (e.g. Gumroad $13 keeps ~$10.52 [Practitioner, Dec 2026]); bundle or raise entry if margin thin; verify current MoR fees, do not build new on winding-down providers.
3. Measure opt-in %, checkout %, bump/upsell take, email revenue/recipient, refund % weekly; kill below own median, scale top decile.
Trinity gates override: exact-batch approval, consent+suppression, $5/day prepaid cap, EN social (ES MX/CO/US-Hispanic only), story-first wow>=92, no spam/fake engagement/bought followers, owner identity/bank/Stripe-live/GO, NEXUS single authority.

## Routing and quality contract (2026-12-24)

- **Route here when:** the request matches verified-revenue-loop — key signals: verified, revenue, loop, certify, end, content, consent, checkout, payment, delivery.
- **Do not route here when:** a more specific skill owns the outcome, the request is outside this skill's stated scope, or required inputs/authorization are missing; escalate or hand off instead of improvising.
- **Execution order:** confirm objective, inputs, business lane and authorization → apply: Certify one loop before scaling; Separate money states; Improve from evidence; Prove the unhappy paths → produce the deliverable → verify against the acceptance checks below before claiming completion.
- **Acceptance checks:** output directly addresses the stated objective; facts, prices, claims and identifiers are sourced or explicitly marked unverified; no invented proof, testimonials, revenue or capability; format fits the requested channel; failures and blockers are reported as verified / partial / blocked.
- **Trinity gates override:** exact-batch approval before publishing, consent + suppression before outbound, USD 5/day prepaid cap, story-first and independent quality scoring for creative, EN social unless a Spanish lane is specified, and owner-only identity/bank/Stripe-live/production-GO decisions. Personal, LEX and Atomé data never enter Trinity business workflows.
- **Evidence:** record inputs used, deliverable location, checks run and result; a skill file existing is not proof of competence or commercial outcome.
