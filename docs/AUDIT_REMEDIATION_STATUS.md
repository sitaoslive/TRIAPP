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
| F09 | Open | Independent GHL read-after-write evidence for publication and analytics |
| F10 | Payment verification and access gate strengthened | Actual Telegram delivery, retries and external fulfillment/refund reconciliation |
| F11 | UTC month range used for monthly profitability milestones | Business-level reporting and live ledger reconciliation |
| F12 | Signed refund deltas based on cumulative processor amount, idempotent dispute/refund registration, amount constraints | Concurrent live sandbox and historical correction |
| F13 | Open | GHL resource discovery, real funnel publication and independent verification |
| F14 | Explicitly verified zero-cost models on APEX planning path; reject unverified/nonzero billed result | Normal chat and governed paid fallback commissioning |
| F15 | Open beyond native session navigation | Voice, notification, offline, widget runtime |
| F16 | Regression cases, Android CI, explicit local-only verification | Full audit coverage, genuine Git backup/restore and mandatory gates |
| F17 | Render worker secret/API URL, verified-free model allowlist and Telegram config wiring | Authorized credentials, live environment commissioning |

## Commissioning

Configure a dedicated random `INTERNAL_WORKER_SECRET` (at least 32 characters) for both the API and worker in the secret manager, the worker's `TRINITY_API_BASE_URL` as the trusted HTTPS API base, and the existing OmniRoute settings. Only list independently verified free models in `OMNIROUTE_VERIFIED_FREE_MODELS`; the gateway must explicitly report zero cost in `x-omniroute-cost-cents`. No paid fallback is authorized by this APEX planning path. Without this evidence the job fails closed. Never put tokens into Git or build artifacts. Apply migration 000024 only through the approved migration process, after backup and staging verification. Existing metadata-only assets cannot be downloaded without genuine stored bytes. Payload storage is deliberately limited to 16 MiB per asset; large media requires a separately commissioned private object store.

## Review gates

Run the existing guard, build, typecheck, test, Render validation and backup verification commands on a legitimate Git clone, plus Python worker tests and new Android CI. The downloaded source ZIP did not contain Git history, so Git bundle verification cannot pass in this source-only workspace. No physical Android device or live provider environment was used. Do not merge or deploy until the remaining high-risk acceptance tests are passed; do not interpret an advisory planning job as revenue or external execution.

## GHL connection follow-on

Configure `GHL_API_KEY`, `GHL_LOCATION_ID` and `GHL_WORKSPACE_ID` in the API service's secret manager, with the location and internal workspace chosen by the owner. The existing private token is not exposed or rotated. `GET /v1/ghl/discover?workspaceId=...` is owner-only and returns bounded current provider inventory of pipelines (stages), workflows, social accounts and the first funnel page. Missing/invalid responses are unavailable, not fabricated counts. Do not interpret the limited inventory as a complete account inventory. Resource discovery uses HighLevel's documented REST v3 endpoint versions. See https://marketplace.gohighlevel.com/docs/ghl/opportunities/get-pipelines/ and https://marketplace.gohighlevel.com/docs/ghl/social-planner/get-account/.

For an explicitly approved schedule, `POST /v1/cinema/schedules/submit` requires the owner, schedule ID, workspace ID, exact SHA-256 digest and `approveExternalUpload: true`. It uploads the private bytes to GHL's media destination, then submits one authorized connected account and verifies the resulting remote post and schedule. Only supported single-media formats are implemented. Instagram carousel and YouTube Shorts are not commissioned on this path. If an external request has an uncertain result, the schedule remains locked in publishing status for human reconciliation; never blindly retry. An externally scheduled post is not a published post: confirmation requires a subsequent matching provider read, status published, and the server-originated post ID. Funnel publication and caller-asserted verified mappings fail closed pending independent evidence; there is no undocumented funnel mutation.

No existing production token or real social post was used during automated testing.
