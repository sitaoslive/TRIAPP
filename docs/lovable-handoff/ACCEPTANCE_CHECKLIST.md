# Acceptance Checklist — Lovable Client (blueprint §17/§20)

Every box must be checked with evidence before the step it gates. A checked
box without evidence is not acceptance. Production remains NO-GO until the
owner's explicit GO on an exact SHA; this checklist never substitutes for it.

## Before any upload to Lovable

- [ ] Owner has reviewed this entire pack and explicitly approved the upload.
- [ ] Secret/PII scan of the exact upload set passed (see `EXCLUSIONS.md`
      procedure); scan output recorded.
- [ ] Upload set contains only this pack (and, if owner-approved, reference
      frontend files) — no `.git`, history, env values, dumps, or records.
- [ ] If a ZIP/code import is offered: reference client code only, choose
      **do not migrate data/auth**; if the importer insists, start a blank
      native project and upload contract/design reference instead.

## Architecture gates

- [ ] TRIAPP backend/database/workers remain canonical; no duplicate
      backend, product DB, auth system, or automation created in Lovable.
- [ ] Client connects **only** to the authenticated TRIAPP staging API
      (build-configured origin); production API access denied.
- [ ] No service-role/provider keys in the client; only public origin +
      short-lived owner session in secure storage.
- [ ] Git sync, if used, targets a new repo and can never overwrite TRIAPP
      `main`; porting happens via reviewed branch, pinned API version, human
      review, no automatic merge/deploy.

## Contract coverage (per action, blueprint §18/§20)

- [ ] UI feature matrix exists: each screen action → API method/path →
      validated payload → role → test → pending/empty/stale/error states →
      evidence display.
- [ ] Every wired route verified against source at the pinned SHA (or PR #41
      OpenAPI once landed); unknown capability = feature-disabled state with
      backend ticket, never fake data.
- [ ] Error handling implements the real semantics in
      `API_CONTRACT_SNAPSHOT.md` (400 validation, 401, 402 budget, 403, 404,
      409 conflict/approval/halt, 422 business result, 429, 503).
- [ ] Mutations send durable idempotency keys; replay/different-payload
      rejection (409) handled; approvals rendered from server state with
      immutable revision + max spend; status read back after every mutation.
- [ ] Auth journey proven on staging: login → session refresh/revoke →
      authorized workspace list → cross-tenant access denied → logout clears
      cached data.

## Behavior gates

- [ ] Offline behavior proven: stale labels with sync time, encrypted
      drafts, only idempotent non-consequential ops queued, policy/approval
      rechecked before pending external mutations, no offline false success.
- [ ] Voice: owner-activated only, explicit recording state, transcript
      review for sensitive commands, stop/replay, no fake completion.
- [ ] No fake revenue/customers/balances anywhere; USD 0 baseline displayed
      honestly; forecasts/simulations labeled; QUANT paper-only with no
      enabled live-trade control.
- [ ] Accessibility: 44–48dp targets, contrast, scalable text, ES/EN,
      reduced motion; rotation, network loss, airplane mode, restart,
      permission denial, token expiry, notification tap, cancellation, and
      font-scale cases exercised (device matrix per blueprint §16/§20).

## Packaging / store gates

- [ ] Test-only distinct package ID in use until signing/update path is
      decided; `studio.trinityai.tri` signing compatibility and upload-key
      ownership verified before any same-package build.
- [ ] Widget limitation acknowledged: home-screen widgets remain in the
      native Compose app unless proven feasible/permitted in the Lovable
      stack; no sensitive lock-screen data.
- [ ] Play Billing review completed before selling any digital goods in a
      Play-distributed build; the owner control app does not become a
      consumer checkout without that review. No store-policy bypass.
- [ ] Owner acceptance on the physical Samsung device (not only simulator/
      emulator) before any production-client decision; Lovable build success
      alone proves nothing.
