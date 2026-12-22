# TRI executive intelligence — first integration increment

Baseline: GitHub main `a25d7bfc951249d83a1faa4eb2fae9221dac16ac`,
tree `2fa96f2cc2ac3aa5d76e81d27680f77b179e6b34`. The local source tree was
reconstructed from an existing repository and GitHub blob-verified changes
after the direct clone failed TLS verification. The baseline tree matched
GitHub exactly; the local reconstructed commit is not an original remote
history commit. Generated counts identify that local baseline.

## Usage

1. Open the existing owner console, choose APEX, authenticate, and choose an
   authorized workspace. TRI is embedded in the existing destination; it
   does not create a second shell or intelligence service.
2. Choose **Execute command** for the existing deterministic Jarvis dispatcher,
   or **Ask free AI** for model-assisted advisory conversation. Consent is
   required each advisory turn. Only the explicitly supplied text and up to
   eight prior advisory turns go to the selected verified-free model.
3. On supported browsers, Dictate captures a short transcript (browser speech
   services may process audio externally). Review it before sending. Enable
   Speak replies to hear results, and Stop speaking to interrupt audio locally.
4. Mission control polls existing authenticated goals, APEX decisions, pending
   approvals, and recent outbox activity every 20 seconds while the view is open.
   Enable Speak new activity alerts for generic spoken notices about newly
   queued events; no event content is read aloud automatically.
5. Create preparation-level persistent goals, review/reject pending approval
   requests, and explicitly save or forget workspace memories. Full approval
   decisions require the existing detailed governance workflow.

## Security boundaries

Advisory mode uses the canonical Model Gateway with maxCostCents=0,
prepaidWalletVerified=false, and no tool execution; no paid fallback is added.
It requires workspace owner access and an explicit request consent field.
Unknown/unconfigured providers fail closed. Deterministic commands retain
existing server-side authorization and dispatch. Model replies are labeled
advisory, never execution evidence. No automatic retrieval of private memories
or command results is included in the model prompt.

The UI is scoped per authenticated session and selected workspace and aborts
in-flight monitoring on navigation. Voice dictation requires a direct user
gesture and transcript review; speech synthesis is optional. UI polling is
not a continuously running frontend or provider stream.

The existing internal outbox consumer observes actual payment-verified,
NEXUS-completed, and NEXUS-dead-letter events and writes durable notifications
with fixed, non-sensitive summaries. IDs are hashed with workspace, source and
origin, so a caller-asserted evaluation cannot suppress the trusted alert.
The existing UTC quiet-hour fallback is retained; this increment does not
implement deferred delivery scheduling. Existing configured outbox sinks
retain their normal behavior. Workers must be running for background alerts.

## Remaining implementation and commissioning

- Verify real OmniRoute catalogue and free-only response on the authorized
  Contabo/Render deployment; no provider calls were made for this candidate.
- Implement durable per-conversation history, context-aware authorized memory
  retrieval/correction, validated learning feedback and model benchmarking.
- Implement true streaming/adaptive voice transport and browser/device
  acceptance, including opt-in wake activation where supported; current
  voice is browser dictation and local speech synthesis, not always-on audio.
- Extend proactive event sources, quiet-hour deferred delivery, authorized
  push, configurable schedules, and independently verify worker commissioning.
- Wire approved long-running goals to authenticated execution with governed
  APEX/Hermes/NEXUS/SENTINEL evidence, cancellation and retries.
- Implement isolated repository repair execution, test evidence, PR generation,
  and approved deploy/rollback; this increment does not grant autonomous code
  modification or security-policy changes.
- Reconcile existing native Android PR and validate the physical device; no
  Android files were changed here.
- Existing GHL, finance, creative and infrastructure commissioning blockers
  remain. No production deploy, customer contact, charge or external mutation.

Do not merge or deploy until applicable verification gates pass. A passing
sandbox suite is not proof of production integration.

## Local verification evidence

- Full Vitest: **100 files passed; 1,036 tests passed; 2 pre-existing
  explicit skips** (physical Samsung and live Stripe/GHL/YouTube acceptance).
- Focused three-suite run: **8 tests passed** (including owner consent,
  zero-cost route, workspace isolation, real outbox callback, goals, memory,
  restart deduplication and interrupt/cancel separation).
- Production build compiled and statically generated all five pages; guards,
  architecture fitness (325 routes, 119 tables, zero violations), and Render
  blueprint static validation passed.
- Counts regenerated with the existing generator to reflect the fifth web
  Vitest file. Generated integrity inventories are regenerated in CI against
  the actual candidate commit, rather than publishing a false remote SHA.
