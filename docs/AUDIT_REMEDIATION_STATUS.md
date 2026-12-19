# TRIAPP independent audit remediation candidate

Base: public `sitaoslive/TRIAPP` main snapshot at `2bc704e1fe396bea646db2e1f2bcb2469b878ce5`, dated 2026-12-19. This is a source patch for review, not a production release. No external payment, paid model invocation, production database migration, customer message, or publication was performed.

| Audit finding | Candidate correction | Outstanding acceptance evidence |
|---|---|---|
| F01 | Signed checkout requires paid status, exact currency/order, independently retrieved captured PaymentIntent and fee | Stripe sandbox and historical entitlement/ledger reconciliation |
| F02 | Order-bound checkout using configured product price and idempotency | Sandbox checkout and end-to-end customer journey |
| F03 | Removed duplicate Kotlin method and corrected API-client call | Actual Android CI build/lint and device run |
| F04 | Server owner session verification, strong biometric prompt, expiry/background lock, destination calls | Identity-provider sign-in/refresh, rich typed native screens and Samsung acceptance |
| F05 | Worker bearer secret, fail-closed protected routes, API lease/workspace check | Deployment isolation, scoped credentials and replay defense |
| F06 | Reject unconfigured Hermes execution; APEX invokes real configured model adapter rather than fabricating a plan | Actual provider call and full Hermes session/tool commissioning |
| F07 | Owner money-generation request creates a durable NEXUS planning job; free-only model selection and SENTINEL review | Governed execution DAG, material actions, approvals, reconciliation |
| F08 | Private bounded binary persistence with digest and authenticated content route | Actual creative-provider generation, object storage/video playback, revisions and approval |
| F09 | Exact publication payload must have a recorded owner approval; sham publication confirmation is blocked; deduplication rejects changed payloads | Independent GHL read-after-write evidence for publication and analytics |
| F10 | Payment verification and access gate strengthened | Actual Telegram delivery, retries and external fulfillment/refund reconciliation |
| F11 | UTC month range used for monthly profitability milestones | Business-level reporting and live ledger reconciliation |
| F12 | Signed refund deltas based on cumulative processor amount, idempotent dispute/refund registration, amount constraints | Concurrent live sandbox and historical correction |
| F13 | Owner-workspace-scoped GHL resource discovery for five resource types; HTTP GHL sync mappings remain pending absent trusted read-after-write; stale mappings cannot overwrite verified identifiers; funnel publishing fails closed | Live GHL resource discovery, resource-to-business mapping, real funnel publication and independent verification |
| F14 | Explicitly verified zero-cost models on APEX planning path; reject unverified/nonzero billed result | Normal chat and governed paid fallback commissioning |
| F15 | Open beyond native session navigation | Voice, notification, offline, widget runtime |
| F16 | Regression cases, Android CI, explicit local-only verification | Full audit coverage, genuine Git backup/restore and mandatory gates |
| F17 | Render worker secret/API URL, verified-free model allowlist and Telegram config wiring | Authorized credentials, live environment commissioning |

## Commissioning

Configure a dedicated random `INTERNAL_WORKER_SECRET` (at least 32 characters) for both the API and worker in the secret manager, the worker's `TRINITY_API_BASE_URL` as the trusted HTTPS API base, and the existing OmniRoute settings. Only list independently verified free models in `OMNIROUTE_VERIFIED_FREE_MODELS`; the gateway must explicitly report zero cost in `x-omniroute-cost-cents`. No paid fallback is authorized by this APEX planning path. Without this evidence the job fails closed. Never put tokens into Git or build artifacts. Apply migration 000024 only through the approved migration process, after backup and staging verification. Existing metadata-only assets cannot be downloaded without genuine stored bytes. Payload storage is deliberately limited to 16 MiB per asset; large media requires a separately commissioned private object store.

## Review gates

Run the existing guard, build, typecheck, test, Render validation and backup verification commands on a legitimate Git clone, plus Python worker tests and new Android CI. The source ZIP exactly matched the remote main Git tree, but did not contain original Git history. A backup of the local reconstructed source commit can be verified; it is not a backup of the original history. No physical Android device or live provider environment was used. Do not merge or deploy until the remaining high-risk acceptance tests are passed; do not interpret an advisory planning job as revenue or external execution.

Publication approval uses the existing governance request/decision API with action type `cinema.publish` and a SHA-256 target derived from the exact campaign/asset/version/channel/account/caption/time/timezone. The blocked scheduling response supplies the target. This authorizes a local scheduling intent only; trusted external dispatch and verification remain uncommissioned.

Read-only GHL discovery: configure `GHL_OWNER_WORKSPACE_ID` with the designated TRI workspace ID, plus the existing location and API key. Owner can request `GET /v1/ghl/resources?workspaceId=...&resource=products&offset=0&limit=50` (also funnels, workflows, pipelines, social_accounts). Returns only inventory identifiers and descriptive metadata; permissions are tested by actual provider reads, not inferred from credentials. Paginate products/funnels until done. No business assignment, live publish, or write capability is implied.
