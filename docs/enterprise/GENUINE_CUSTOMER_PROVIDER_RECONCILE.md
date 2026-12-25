# Genuine customer + provider/tool-gateway reconciliation

Module: `apps/api/src/modules/commerce-readiness/genuine-customer-reconciliation.ts`
Tests: `apps/api/test/genuine-customer-reconciliation.test.ts`

## Rules enforced in code

- No brand is commercially autonomous without genuine-customer proof:
  recorded consent + suppression check, settled real payment, delivery
  readback matched, exactly-once grant proven, support resolved with a
  genuine customer, refund drill passed.
- Synthetic/test-mode settlement reconciles plumbing only; it never counts
  as revenue. Settled claims above reconciled settlement are rejected.
- Direct provider records and tool-gateway records must match exactly by
  external id, amount, currency and status. Missing counterparts,
  duplicates and mismatches are discrepancies — never silently merged.
  Empty record sets prove nothing.
- Uncertified products receive no traffic (TO START fix-first); traffic
  also requires an owner-approved exact batch.
- Atomé, LEX and personal brands are excluded fail-closed.
- The module evaluates evidence only. It never publishes, sends, charges,
  grants, or deploys. Repository remains public per owner decision; no
  secrets, customer data, or license-unresolved content is included.

## Current honest state (2026-12-25)

- Verified revenue USD 0; no genuine customer proof exists yet, so no
  brand is commercially autonomous.
- Remaining owner/live gates: TO START independent re-score after fixes,
  HighLevel attachment readback, exact-batch approval, live provider
  record export for reconciliation, Samsung Jarvis acceptance, Contabo
  host-key verification, production GO.
