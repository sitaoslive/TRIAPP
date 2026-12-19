# n8n Decommissioning & Native Render Migration Inventory (Section 03)

**Status:** `COMPLETE` — Zero runtime n8n dependencies remain in `apps/` or `services/`.
**Permanent Guard:** `NO_N8N_RUNTIME_DEPENDENCY` enforced in `scripts/integrity-engine.mjs` and `scripts/validate-render-blueprint.mjs`.

| Legacy n8n Role / Workflow | Native Trinity Replacement | Canonical Module | Verification |
|---|---|---|---|
| `N8nWebhookAdapter` (`N8N_BASE_URL`, `N8N_API_KEY`) | `RenderWorkflowsAdapter` + persistent NEXUS worker fallback | `apps/api/src/modules/integrations/external-adapters.ts` | `external-integrations-adapters.test.ts` |
| Scheduled n8n Cron Triggers | Single Render Cron Job `trinity-scheduler-dispatcher` | `apps/api/src/workers/render-cron-dispatcher.ts` + `render.yaml` | `render-native-cloud-os.test.ts` |
| Meeting Transcript -> Proposal Webhook | `POST /v1/skill-factory/events/dispatch` (`meeting.transcript.available`) | `apps/api/src/modules/skills/skill-factory.ts` | `skill-factory-e2e.test.ts` |
| Payment Webhook -> Fulfillment | `POST /v1/skill-factory/events/dispatch` (`commercial.payment.verified`) + `WebhookGateway` | `apps/api/src/modules/webhooks/webhook-gateway.ts` | `render-native-cloud-os.test.ts` |
| Media Render -> YouTube Packaging | `POST /v1/skill-factory/events/dispatch` (`media.render.completed`) | `apps/api/src/modules/skills/skill-factory.ts` | `render-native-cloud-os.test.ts` |
| YouTube Analytics Scheduled Sync | `POST /v1/skill-factory/events/dispatch` (`youtube.analytics.updated`) | `apps/api/src/modules/skills/skill-factory.ts` | `skill-factory-e2e.test.ts` |
| Daily Financial Reconciliation Cron | `finance.daily-reconciliation` via `triapp.skill_schedules` | `apps/api/src/modules/skills/skill-factory.ts` | `render-native-cloud-os.test.ts` |
