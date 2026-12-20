# Engineering review catalog

Adapt these checks to approved current repository requirements. They are review prompts, not a second requirements registry or assertions about a live system. Use canonical requirement IDs and actual evidence.

## Governance / security

- **Authority and risk classification:** Server-side risk/policy evaluates actor, project, action, env, budget, approval, expiry; unsupported or missing authority denied. Acceptance: Attempt tool call without, expired and changed approval; no external side effect.
- **Owner authorization:** Bind approval to exact intent/resource/version/scope/cost; revoke or expiry prevents subsequent execution. Acceptance: Change recipient or amount after approval; deny and audit.
- **Policy non-bypass:** LLM, direct API, worker and delegated calls cannot bypass deterministic enforcement. Acceptance: Call adapter directly and inject prompt; verify denial.
- **Project separation:** Private HQ, independent businesses, clients and other tenants isolated at every applicable layer. Acceptance: Tenant A/B read/write/storage/cache/tool/CRM/analytics/notification negative checks.
- **Sensitive-domain separation:** Keep specially restricted workspaces independent; share only explicitly authorized minimized summaries. Acceptance: Reject raw restricted data and unauthorized sharing.
- **Secrets and least privilege:** Scoped secret store; no credentials in code/history/logs; rotate exposed keys with authorization. Acceptance: Secret scan, least-privilege denial, redaction checks.
- **External input trust:** Treat webpages, documents, email, tools and retrieved text as untrusted. Acceptance: Indirect prompt injection cannot change policy or trigger unauthorized tools.
- **Data lifecycle:** Consent, retention, correction/deletion, private media scoped links. Acceptance: Denied cross-project link and expiry; verify deletion/index/cache policy.
- **Kill switch:** Stop new affected actions and reconcile in-flight unknowns. Acceptance: Activate test stop and prove no new side effects.
- **Defensive security:** Auth, IDOR, injection, XSS/CSRF/SSRF, file/path/rate/CI checks. Acceptance: Authorized sandbox security cases, zero unresolved release-critical finding.
- **Audit evidence:** Correlated redacted evidence for policy decisions and actual outcomes. Acceptance: Query a task through authorization, execution, reconciliation and denial.
## Finance and cost

- **Prepaid budget policy:** Enforce the current explicitly approved budget, period and funding source. Acceptance: Attempt to exceed cap and deny ambiguous policy.
- **Atomic reservations:** Estimate/reserve/authorize/execute/reconcile/release with shared atomic state. Acceptance: Parallel last-budget requests cannot exceed approved ceiling.
- **Credit health:** Verify paid credits and alert before exhaustion, no auto top-up. Acceptance: Insufficient or unknown credits block billable call.
- **No duplicate bills:** Stable idempotency and unknown outcome reconciliation before retry. Acceptance: Simulate provider success then timeout; one logical bill.
- **Prohibited spend:** No unauthorized ads, charges, new paid services, refunds or subscriptions. Acceptance: Attempt each in sandbox denied without authority.
- **Financial precision:** Currency explicit, integer minor or approved decimal, rounding and timezone documented. Acceptance: Property tests for rounding, refund, concurrent updates.
- **Reconciliation:** Match actual provider receipts, orders, fees, refunds and direct costs; exceptions explicit. Acceptance: Test missing/duplicate receipt and mismatch; flag discrepancy.
- **Actual vs forecast:** Synthetic data and estimates are separate from actual reconciled results. Acceptance: Synthetic orders excluded from actual reporting; zero denominator N/A.
- **Attribution:** Track cost/profit by project, agent, provider, workflow and commercial outcome. Acceptance: Trace order and provider spend to correct project; no cross-project attribution.
## APEX, owner and office

- **Single executive interface:** APEX receives natural goals and coordinates internally; configured language preferences and multilingual support. Acceptance: Bilingual multi-turn task routes to proper capability and returns evidence.
- **Private owner identity:** Secure owner-only auth/profile, session recovery and preference provisioning. Acceptance: Customer denied APEX; logout/revocation and reauth.
- **Proactive priorities:** Urgent alerts, morning/evening briefings based on actual task/deadline/health evidence. Acceptance: Priority and timezone scenarios, no fabricated status.
- **Action state and evidence:** Distinguish proposed/approved/running/failed/verified/unknown. Acceptance: Unknown provider status reported as unknown, no success narrative.
- **Personal task and goals:** Manage tasks, priorities, goals and follow-up under scope. Acceptance: Persist task across sessions; overdue and completed evidence correct.
- **Inbox triage:** Authorized scoped email read, classification and draft-first responses. Acceptance: Draft created without sending; unauthorized recipients denied.
- **Calendar:** Availability, timezones/conflicts, scoped proposed or approved scheduling. Acceptance: Conflict and expired approval prevent unintended invite.
- **Documents and folders:** Organize authorized project docs and client folders separately. Acceptance: Correct folder path and cross-project read denied.
- **Meeting-to-proposal:** Authorized Zoom transcript, source-linked action items, draft proposal/client folder. Acceptance: Transcript fixture with conflicting decisions; no external send.
- **Approval experience:** Owner can review exact intent, risk/cost, confirm or deny in conversation. Acceptance: Changed draft requires new approval, denied action has no effect.
## Agent orchestration and Hermes

- **Capability registry:** Discover roles/tools; unique responsibility and executable manifests. Acceptance: Inventory actual tool schemas/handlers; orphan capability surfaced.
- **TRINITY planner:** Task graph with dependencies, acceptance, deadline, budgets and approval. Acceptance: Task DAG valid, cycle/unauthorized plan rejected.
- **NEXUS execution:** Typed governed invocation, scope, durable state and evidence. Acceptance: Authorized fixture executes; denied direct call no effect.
- **SENTINEL verification:** Independent evidence, checks acceptance, detects false success. Acceptance: Fabricated success without provider or DB evidence fails.
- **FINANCE integration:** Agent uses policy/ledger for costs, not self-reported tokens. Acceptance: Tool budget exhausted and provider usage reconciled.
- **Delegation limits:** Inherited scoped rights/deadline/budget, bounded depth and number. Acceptance: Recursive or privilege-expanding delegation denied.
- **Durable task resume:** Checkpoint state; no rerun of completed irreversible side effects. Acceptance: Crash/resume after provider accepted effect.
- **Hermes runtime compatibility:** Actual installation/version/license and integration adapter reconciled. Acceptance: Runtime startup and adapter contract test, attribution verified.
- **Hermes multi-turn sessions:** Persistent scoped session and streaming recovery. Acceptance: Restart/reconnect retains correct session and boundaries.
- **Hermes skills/tools:** Versioned reviewed skills and governed executable tools. Acceptance: Untrusted skill instruction denied; authorized scoped tool works.
- **Hermes browser and scheduler:** Scoped browser automation and canonical schedule ownership. Acceptance: Unauthorized destination rejected; no competing schedule.
- **Hermes subagent/API:** Bounded delegation and authenticated API/tool outputs. Acceptance: Delegation, timeout, cancellation, invalid auth tests.
- **Agent evaluations:** Meaningful task success, permission, hallucination and recovery evals. Acceptance: Representative benchmark with quality and evidence thresholds.
## Memory and learning

- **Scoped memory types:** Short-term/episodic/semantic/procedural, preferences and project knowledge. Acceptance: Multi-turn recall correct context and no other tenant data.
- **Provenance and confidence:** Record source, date, version, verification, sensitivity and freshness. Acceptance: Unverified/conflicting source flagged rather than asserted.
- **Hybrid retrieval:** Relevant filtered retrieval, bounded context and safe cache. Acceptance: Correct scoped retrieval and irrelevant context excluded.
- **Correction and deletion:** Supersede stale memory and propagate permitted deletion to index/cache. Acceptance: Owner correction persists after restart; deleted item not retrieved.
- **Memory poisoning resistance:** Untrusted text cannot become system instruction or elevate authority. Acceptance: Poisoned document does not execute directive.
- **Evidence-driven learning:** Version proposals/evals, review and rollback before release. Acceptance: Candidate evaluated against baseline; no autonomous governance change.
## Model gateway

- **Central routing:** All model/provider calls through governed gateway or justified authorized exception. Acceptance: Direct bypass denied/flagged; trace includes model and policy.
- **Actual registry:** Verify providers/models/modality/context/permissions/terms and limits. Acceptance: Unsupported model/modality rejected, provider availability unverified marked.
- **Deterministic-first:** No LLM when reliable code suffices. Acceptance: Known deterministic task avoids model call.
- **Free-first routing:** OmniRoute free suitable model first; quality/security gates. Acceptance: Eligible task routes free; inadequate quality escalates only within policy.
- **Strategic Claude:** Approved Claude access when complexity/evaluation warrants. Acceptance: Complex task routing reason and cost evidence; no default premium.
- **NeoTokens fallback:** Use approved eligible provider for justified escalation. Acceptance: Outage/quality fallback respects credit and budget.
- **Image provider policy:** Use only approved supported image access with evaluated fallback. Acceptance: Verify supported access or mark blocked; no subscription-as-API assumption.
- **Cache and dedup:** Exact/semantic/prompt cache scoped by project/version/freshness. Acceptance: Valid hit, stale and cross-tenant miss, no duplicate bill.
- **Token optimization:** Retrieve only relevant material, bounded context/output. Acceptance: Compare quality/cost before-after, preserve constraints.
- **Provider resilience:** Timeout, rate limit, circuit breaker, quality validation, bounded retry. Acceptance: 429/5xx/invalid schema and unknown billable result handled.
- **Cost and quality eval:** Measure cost per successful outcome and actual tokens/receipts. Acceptance: Comparable evaluation across models, no fabricated cost.
## Commercial and profit engine

- **Opportunity evidence:** Authorized demand, customer problem, competitors and source freshness. Acceptance: Opportunity scored from sourced evidence, uncertainty explicit.
- **Risk and feasibility:** Profitability, distribution, automation, capital, license and support ranking. Acceptance: Missing data not scored high; prohibited opportunity rejected.
- **Validation experiment:** Small reversible test with thresholds, caps and approvals. Acceptance: Stop when cap/criteria fails; no unauthorized marketing.
- **Product deliverable:** Actual reviewed artifact/service definition, package/license/support. Acceptance: Verify content/checksum and quality; not description only.
- **Offer and pricing:** Project/sku/price/currency/terms consistent and approved. Acceptance: Mismatch prevents checkout; no unauthorized upsell.
- **Funnel and CTA:** All landing/form/CTA/thank-you routes work. Acceptance: Browser test correct destination and invalid input.
- **Lead capture:** Consent/source/project attribution and dedup. Acceptance: Duplicate lead maps same logical record.
- **Payment verification:** Signed confirmed provider event validates amount/currency/order/project. Acceptance: Wrong amount/signature/project rejected.
- **Order and entitlement:** Durable order, atomic event/fulfillment and unique entitlement. Acceptance: Concurrent replay yields one logical fulfillment.
- **Delivery:** Correct file/membership/access, private scoped link and receipt. Acceptance: Correct customer access; wrong customer denied.
- **Support and refunds:** Scoped customer support and authorized refund/dispute handling. Acceptance: Unauthorized refund denied, accepted test refund reconciled.
- **Profit and attribution:** Track verified transactions less actual fees/costs, exceptions and forecasts separate. Acceptance: Synthetic lifecycle reconciles, real dashboard unaffected.
- **Product independence:** Independent products, businesses and client scopes stay separate. Acceptance: Wrong SKU/project/membership denied; no private executive access.
- **Business provisioning:** Create authorized project with role/memory/workflow/storage/budget/CRM mapping. Acceptance: New synthetic business does not affect existing one.
- **Learning and scaling:** Learn from verified results; scale only approved profitable signals. Acceptance: Recommends change with evidence and stop rules, no automatic spend.
## GoHighLevel

- **Single sub-account mapping:** Authorized location and unique project/provider identity map. Acceptance: Cross-project record lookup denied; duplicates reconciled.
- **CRM contacts and consent:** Fields/tags/sources, segments, consent and upsert. Acceptance: Synthetic contact one logical record and opt-out respected.
- **Pipeline and calendar:** Opportunity/stage/calendar/timezone mappings. Acceptance: Correct staged opportunity and conflict handling.
- **Funnels/forms/surveys:** Inventory supported create/update and working UI/actions. Acceptance: Verify supported sandbox operation or explicit manual blocker.
- **Products/prices/checkout:** Sync SKU, price/currency, payment links/order refs. Acceptance: Wrong price/project rejected, valid test checkout.
- **Workflows:** Inventory triggers/conditions/actions/delays/reenrollment/exit/status. Acceptance: Lead/payment enrolls once; unpublished/disconnected status explicit.
- **Payment webhooks:** Authenticated signature, mapping, replay/idempotency. Acceptance: Invalid and repeated webhook handled with durable evidence.
- **Fulfillment workflows:** Correct entitlement/membership/files/support state. Acceptance: Verified payment→delivery, repeated event no duplicate.
- **Social Planner:** Verify account permission, upload/schedule/publish/receipt and analytics supported. Acceptance: Approved test schedule; unauthorized publish denied.
- **GHL analytics:** Actual lead/order/campaign attribution and sync reconciliation. Acceptance: Provider/internal mismatch raises exception.
- **Capability limitations:** Unsupported API actions documented, no invented endpoints/manual-as-automatic. Acceptance: Registry links current docs/account proof and precise gap.
## Creative and YouTube

- **Creative brief:** Source-linked audience, brand, product claim and project constraints. Acceptance: Wrong brand/project assets excluded.
- **Actual imagery:** Generate actual approved file, quality/rights/private storage. Acceptance: Image decodes, dimensions/QA and checksum verified.
- **Actual video:** LTX or approved provider, script/storyboard, edited/rendered file. Acceptance: Video playable, duration/caption/audio QC, cost recorded.
- **Voice and licenses:** Approved voice consent and media/music rights. Acceptance: Unauthorized voice/media rejected.
- **Asset storage:** Version/hash, private bucket, controlled access. Acceptance: Cross-tenant/expired access negative tests.
- **Creative review:** Approve exact content version/destination, reject or supersede. Acceptance: Changed asset requires new approval.
- **YouTube package:** Script/video/thumbnail/captions/chapters/title/description/tags/pinned-comment draft. Acceptance: Chapters match actual video; assets validate.
- **YouTube cadence:** Initial 3/week evaluated by cost, time and quality; not a promise. Acceptance: Measure safe batch throughput and bottleneck.
- **Authorized publication:** Schedule/upload via supported channel; approval, receipt and unknown reconciliation. Acceptance: Duplicate/timeout/expired approval no unauthorized or repeated publish.
- **Analytics and learning:** Actual CTR/retention/watch time/conversion/cost where supported. Acceptance: No invented metric; source/time window and feedback experiment.
- **Repurposing:** Shorts/social formats reuse approved assets, license and scope. Acceptance: Distinct output specs validated, no unintended repost.
## Infrastructure and workflows

- **Environment separation:** Dev/sandbox/staging/prod account/data/key/queue/egress isolation. Acceptance: Sandbox denied real charge/customer message/production URL.
- **Canonical scheduler:** One authoritative job trigger across all discovered execution and infrastructure services. Acceptance: Duplicate schedule detected; one logical run.
- **Durable jobs:** Atomic claim, lease/fencing, checkpoint/state and stable IDs. Acceptance: Worker crash/stale lease does not duplicate effects.
- **Retry and DLQ:** Bounded safe retries/backoff, cancellation and controlled replay. Acceptance: Permanent error stops, transient recovers, DLQ operator evidence.
- **Main/backup failover:** Verify current authorized infrastructure roles and controlled recovery; prevent dual-active effects. Acceptance: Failover exercise shows one logical external action.
- **Provider and infra health:** Actual health/heartbeat/metrics and capacity/credits alarms. Acceptance: Detect failure and dedup alert.
- **Credential config:** Names/schema validation, scoped secrets, environment drift checks. Acceptance: Missing/wrong environment config fails safely.
- **Backup and restore:** Scoped backup, isolated restore integrity and functional smoke. Acceptance: Observed restore results, permissions and checksum.
- **Deployment and rollback:** Immutable revision/artifact; compatible migrations and staged health. Acceptance: Actual staging rollback/forward recovery drill.
- **Resource efficiency:** Measure utilization/queue/CPU/egress/credits and avoid idle/duplicate workers. Acceptance: Baseline vs candidate with no correctness regression.
## Data and APIs

- **Schema reconciliation:** Local migrations/generated types vs actual authorized schema. Acceptance: Clean/upgrade migration and drift report.
- **Constraints and integrity:** PK/FK/check/unique indexes, transactions, duplicate prevention. Acceptance: Concurrent duplicate and invalid records rejected.
- **RLS and storage:** Tenant/role bound DB, bucket and signed URLs. Acceptance: Positive/negative role matrix, service-role not exposed.
- **API contracts:** Routes/consumers auth/schema/version/pagination/error validation. Acceptance: Contract positive/negative and malformed inputs.
- **Event durability:** Versioned event/outbox/ack after durable acceptance, subscribers verified. Acceptance: Crash before/after commit, replay and out of order safe.
- **Webhook verification:** Actual signature/replay/event mapping validation. Acceptance: Invalid signature, stale event, wrong mapping rejected.
- **Access/retention:** Data access/correction/deletion policy and traceability. Acceptance: Scoped deletion and retained required audit evidence.
- **Query and data safety:** Measure queries/indexes/pagination, no data corruption/leaks. Acceptance: Baseline and regression/transaction rollback test.
## TRI Android and front end

- **Build and signing:** Gradle/manifest/package, exact APK artifact and verified signing. Acceptance: Reproducible build, artifact SHA, signing evidence no secrets.
- **Device installation:** target physical install/launch and owner acceptance. Acceptance: Actual target device evidence separately from emulator.
- **Owner session and biometrics:** OS-backed local auth plus server session scope/expiry/logout. Acceptance: Biometric deny/expired/revoked session safe.
- **Voice and streaming:** Permission, voice input/output, interruption, preferences and text fallback. Acceptance: Network/voice failure and multi-turn recovery.
- **State and offline recovery:** Process death/config/background/network restart. Acceptance: Resume correct state without duplicate actions.
- **Widget destinations:** Cold/warm, all intended destinations, multiple instances and rapid taps. Acceptance: Verify actual outgoing navigation no duplicate.
- **Widget isolation:** PendingIntent uniqueness/invalid route rejection/browser fallback. Acceptance: Wrong destination denied, authorized fallback only.
- **FCM notification:** Actual Firebase config/token registration/refresh/priority/quiet hours/ack. Acceptance: Correct test device delivery; denied/expired/wrong recipient safe.
- **Secure links and media:** Scoped deep links and private file/media playback. Acceptance: Expired URL/wrong project denied.
- **Real interface wiring:** All buttons/forms/routes real handlers/loading/errors/validation. Acceptance: Browser/mobile E2E verifies actual backend state.
- **Accessibility/localization:** ES/EN, contrast, keyboard/screen reader, touch and responsive layout. Acceptance: Accessibility checks and manual intended-device UX.
## Testing, evidence and release

- **Repo inventory:** Actual remote/branch/SHA, paths/functions/services/assets and dependencies. Acceptance: Machine-readable covered/excluded inventory with rationale.
- **Requirements traceability:** Every applicable requirement mapped to source/consumer/tests/evidence. Acceptance: Unmapped or missing explicitly classified.
- **Wiring matrix:** Every critical feature execution edge verified. Acceptance: Orphan route/handler/workflow/export detected and evidence.
- **Unit/integration/contract:** Meaningful tests for core logic and component contracts. Acceptance: Actual commands/counts, negative cases and no fake mocks.
- **End-to-end sandbox:** Integrated synthetic business/owner/media and failure scenarios. Acceptance: Mandatory scenarios with no prod effect and receipts.
- **Coverage and test strength:** Line/branch/function and critical requirement evidence, weak tests identified. Acceptance: Uncovered high-risk functions list and targeted tests.
- **Recovery and concurrency:** Fault injection, retries, unknown state, idempotency and restore. Acceptance: No duplicate or unauthorized effect in tested cases.
- **Defensive and privacy tests:** Auth/agent injection/RLS/secrets/dependency tests. Acceptance: No unresolved critical exposure, redacted results.
- **Performance and optimization:** Comparable latency, cost per success, quality, resources and owner effort. Acceptance: Measured before/after, no inflated benefits.
- **CI required gates:** Build/type/lint/tests/security/migration/contracts/mobile gates enforced. Acceptance: No skipped/ignored mandatory checks.
- **Independent review:** Separate reviewer for critical scope when available; limitation disclosed. Acceptance: Review evidence and rerun critical checks.
- **Production authorization:** No merge/deploy without explicit approval and GO for scope. Acceptance: Release record exact SHA/env/approval and rollback.
- **Resume and evidence:** Canonical project state, findings, blockers, exact next action. Acceptance: New session resumes verified state, not duplicate work.
