# Render Workflows commissioning inventory

Canonical logical workflow catalog: 70 definitions from apps/api/src/modules/workflows/native-workflow-catalog.ts as of 2026-12-19. Registration of a definition does not certify an operating workflow. Do not create identical standalone workers for each entry; use the existing canonical backend engine and a small number of durable orchestration entrypoints. Contabo owns backend execution, data, budgets and authorization.

| Family | Count |
|---|---:|
| executive | 6 |
| commercial | 28 |
| creative | 6 |
| payment | 6 |
| fulfillment | 5 |
| finance | 4 |
| marketing | 1 |
| youtube | 3 |
| product | 2 |
| operations | 4 |
| engineering | 1 |
| system | 4 |

Render primary: trinity-workflows. Deploy only services/render-workflows. The first registered entrypoints are runtime probe, backend readiness, catalog audit, and diagnostic queue submission (off by default). Other business flows require actual integration to their owning engines and live tests; they are NOT marked ready.

## Failover
* Use a secondary Render workspace only after verifying its credit, account eligibility, API access, and same approved code version. No automatic account rotation to evade usage limits. Never assume credit caps charges.
* n8n is an emergency-only relay. The existing published scheduler targets the historic Vercel HQ and must not be reused as a parallel TRIAPP scheduler. Audit before migration; keep TRIAPP schedules single-owner.
* On timeout or unknown outcome, reconcile existing Render run and NEXUS idempotency before retrying on any other backend. A network failure is not evidence of non-execution. Keep n8n failover disabled until authenticated signed requests, persistent duplicate protection, and backend receipt are proven.
* Backend task arguments must contain opaque IDs only, not private artifacts, credentials, prompts or personal data. Render persists run state.
* Separate owner-approved paid provider operations from hosting costs. Never activate payments, communications, ad spend, or media renders for smoke tests.

| Workflow | Engine | Prior route | Owner approval | Live binding |
|---|---|---|---|---|
| executive.morning-briefing | ApexExecutiveEngine | render_cron | Policy governed | Pending |
| executive.evening-review | ApexExecutiveEngine | render_cron | Policy governed | Pending |
| executive.approval-escalation | GovernanceService | nexus_worker | Required | Pending |
| commercial.prospect-discovery | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| commercial.prospect-qualification | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| commercial.crm-upsert | GhlSyncRegistryService | nexus_worker | Policy governed | Pending |
| commercial.opportunity-review | SkillFactoryEngine | nexus_worker | Policy governed | Pending |
| commercial.proposal-generation | SkillFactoryEngine | nexus_worker | Required | Pending |
| commercial.client-onboarding | SkillFactoryEngine | nexus_worker | Policy governed | Pending |
| revenue.market-opportunity-discovery | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.business-discovery | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.prospect-normalization | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.prospect-qualification | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.brand-intelligence-pack | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.acquisition-business-case | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.creative-preview | ClientAcquisitionFactory | nexus_worker | Required | Pending |
| revenue.preview-quality-review | MissionAndSentinelEngine | nexus_worker | Policy governed | Pending |
| revenue.private-presentation | ClientAcquisitionFactory | nexus_worker | Required | Pending |
| revenue.communication-eligibility | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.outreach-draft | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.authorized-delivery | HermesRouter | nexus_worker | Required | Pending |
| revenue.response-classification | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.follow-up-review | ClientAcquisitionFactory | nexus_worker | Required | Pending |
| revenue.discovery-call-preparation | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.discovery-call-analysis | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.offer-selection | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.proposal-generation | SkillFactoryEngine | nexus_worker | Required | Pending |
| revenue.checkout-preparation | CommerceAndFinancialLedger | nexus_worker | Policy governed | Pending |
| revenue.payment-reconciliation | CommerceAndFinancialLedger | nexus_worker | Policy governed | Pending |
| revenue.paid-production-activation | CinemaService | nexus_worker | Policy governed | Pending |
| revenue.production-mission | CinemaService | render_workflows_optional | Policy governed | Pending |
| revenue.quality-certification | MissionAndSentinelEngine | nexus_worker | Policy governed | Pending |
| revenue.customer-delivery | ClientAcquisitionFactory | nexus_worker | Required | Pending |
| revenue.revision-management | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.customer-feedback | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.repeat-order-review | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.subscription-opportunity | ClientAcquisitionFactory | nexus_worker | Required | Pending |
| revenue.referral-management | ClientAcquisitionFactory | nexus_worker | Policy governed | Pending |
| revenue.portfolio-authorization | ClientAcquisitionFactory | nexus_worker | Required | Pending |
| revenue.unit-economics | ClientAcquisitionFactory | render_cron | Policy governed | Pending |
| revenue.experiment-review | ContinuousLearningEngine | render_cron | Policy governed | Pending |
| revenue.daily-review | ApexExecutiveEngine | render_cron | Policy governed | Pending |
| revenue.strategy-improvement | WealthAndExpansionService | render_cron | Required | Pending |
| revenue.seven-day-pilot-review | ClientAcquisitionFactory | render_cron | Policy governed | Pending |
| payment.webhook-intake | WebhookGateway | nexus_worker | Policy governed | Pending |
| payment.verification | CommerceAndFinancialLedger | nexus_worker | Policy governed | Pending |
| payment.refund-review | CommerceAndFinancialLedger | nexus_worker | Required | Pending |
| payment.dispute-review | CommerceAndFinancialLedger | nexus_worker | Required | Pending |
| fulfillment.digital-product | CommerceAndFinancialLedger | nexus_worker | Policy governed | Pending |
| marketing.content-strategy | SlashCommandEngine | nexus_worker | Policy governed | Pending |
| youtube.channel-intelligence | YouTubeBusinessEngine | nexus_worker | Policy governed | Pending |
| youtube.postproduction | SkillFactoryEngine | render_workflows_optional | Required | Pending |
| youtube.performance-deep-dive | SkillFactoryEngine | render_cron | Policy governed | Pending |
| creative.image-generation | CinemaService | nexus_worker | Required | Pending |
| creative.video-generation | CinemaService | render_workflows_optional | Required | Pending |
| creative.semantic-inspection | MissionAndSentinelEngine | nexus_worker | Policy governed | Pending |
| product.opportunity-discovery | RevenueIntelligenceEngine | nexus_worker | Policy governed | Pending |
| product.quality-certification | MissionAndSentinelEngine | nexus_worker | Policy governed | Pending |
| finance.daily-reconciliation | SkillFactoryEngine | render_cron | Policy governed | Pending |
| finance.budget-monitoring | FinancialGovernor | nexus_worker | Policy governed | Pending |
| finance.unknown-cost-recovery | FinancialGovernor | render_cron | Policy governed | Pending |
| operations.inbox-review | SkillFactoryEngine | render_cron | Policy governed | Pending |
| operations.skill-creation | SkillFactoryEngine | nexus_worker | Required | Pending |
| operations.skill-certification | SkillFactoryEngine | nexus_worker | Policy governed | Pending |
| operations.automation-roi-review | SkillFactoryEngine | render_cron | Policy governed | Pending |
| engineering.release-certification | SystemIntegrityEngine | nexus_worker | Required | Pending |
| system.health-check | SystemIntegrityEngine | render_cron | Policy governed | Pending |
| system.worker-recovery | NexusOrchestrator | render_cron | Policy governed | Pending |
| system.scheduler-recovery | SkillFactoryEngine | render_cron | Policy governed | Pending |
| system.backup-verification | SystemIntegrityEngine | render_cron | Policy governed | Pending |
