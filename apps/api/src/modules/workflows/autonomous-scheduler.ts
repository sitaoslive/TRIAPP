/**
 * Part 18 Section 27: Canonical 21-Schedule Autonomous Operating Registry.
 * Single authoritative schedule catalog executed via Render Cron (`trinity-scheduler-dispatcher`).
 * Initial owner timezone: America/Bogota. Zero duplicate schedulers.
 */

export interface AutonomousScheduleDefinition {
  scheduleKey: string;
  name: string;
  cronExpression: string;
  timezone: "America/Bogota";
  ownerAuthority: "APEX" | "NEXUS" | "FINANCE" | "SENTINEL" | "HERMES";
  costClass: "zero_cost_deterministic" | "prepaid_budgeted";
  justification: string;
}

export const CANONICAL_AUTONOMOUS_SCHEDULES: readonly AutonomousScheduleDefinition[] = [
  { scheduleKey: "worker.heartbeat", name: "Worker Heartbeats", cronExpression: "*/5 * * * *", timezone: "America/Bogota", ownerAuthority: "NEXUS", costClass: "zero_cost_deterministic", justification: "Detect stalled Render workers within 5 minutes" },
  { scheduleKey: "nexus.due_missions", name: "Due-Mission Discovery", cronExpression: "*/5 * * * *", timezone: "America/Bogota", ownerAuthority: "NEXUS", costClass: "zero_cost_deterministic", justification: "Dispatch due missions without polling loops" },
  { scheduleKey: "outbox.dispatch", name: "Event Outbox Dispatch", cronExpression: "*/5 * * * *", timezone: "America/Bogota", ownerAuthority: "NEXUS", costClass: "zero_cost_deterministic", justification: "Ensure durable event delivery & SSE freshness" },
  { scheduleKey: "nexus.failed_job_recovery", name: "Failed-Job & Stale Lease Recovery", cronExpression: "*/10 * * * *", timezone: "America/Bogota", ownerAuthority: "NEXUS", costClass: "zero_cost_deterministic", justification: "Reclaim stale leases & expired budget holds" },
  { scheduleKey: "providers.health", name: "Provider Health Probes", cronExpression: "*/15 * * * *", timezone: "America/Bogota", ownerAuthority: "SENTINEL", costClass: "zero_cost_deterministic", justification: "Monitor OmniRoute/Neokens/Stripe/GHL reachability" },
  { scheduleKey: "finance.reconciliation", name: "Daily Budget & Provider Reconciliation", cronExpression: "0 22 * * *", timezone: "America/Bogota", ownerAuthority: "FINANCE", costClass: "zero_cost_deterministic", justification: "Verify USD $5/day prepaid ceiling compliance" },
  { scheduleKey: "webhooks.reconciliation", name: "Webhook Receipt Reconciliation", cronExpression: "*/30 * * * *", timezone: "America/Bogota", ownerAuthority: "NEXUS", costClass: "zero_cost_deterministic", justification: "Detect missing or delayed payment/CRM webhooks" },
  { scheduleKey: "ghl.sync", name: "GoHighLevel Synchronization", cronExpression: "*/15 * * * *", timezone: "America/Bogota", ownerAuthority: "HERMES", costClass: "zero_cost_deterministic", justification: "Keep commercial contacts & pipelines reconciled" },
  { scheduleKey: "content.planning", name: "Content Planning Cycle", cronExpression: "0 8 * * 1,3,5", timezone: "America/Bogota", ownerAuthority: "HERMES", costClass: "prepaid_budgeted", justification: "Prepare original content drafts 3x/week" },
  { scheduleKey: "social.publishing", name: "Authorized Social Publishing", cronExpression: "0 */4 * * *", timezone: "America/Bogota", ownerAuthority: "HERMES", costClass: "zero_cost_deterministic", justification: "Publish only owner-approved scheduled posts" },
  { scheduleKey: "youtube.analytics", name: "YouTube Analytics Ingestion", cronExpression: "0 7 * * *", timezone: "America/Bogota", ownerAuthority: "HERMES", costClass: "zero_cost_deterministic", justification: "Refresh verified retention, CTR & views daily" },
  { scheduleKey: "market.intelligence", name: "Market Opportunity Discovery", cronExpression: "0 6 * * 1,4", timezone: "America/Bogota", ownerAuthority: "APEX", costClass: "prepaid_budgeted", justification: "Identify high-fit commercial markets twice weekly" },
  { scheduleKey: "sales.pipeline_inspection", name: "Sales Pipeline Inspection", cronExpression: "0 11,16 * * 1-5", timezone: "America/Bogota", ownerAuthority: "APEX", costClass: "zero_cost_deterministic", justification: "Track active Tier A prospects & pending approvals" },
  { scheduleKey: "customer.delivery", name: "Customer Fulfillment & Delivery Check", cronExpression: "*/15 * * * *", timezone: "America/Bogota", ownerAuthority: "NEXUS", costClass: "zero_cost_deterministic", justification: "Ensure paid orders receive verified entitlements" },
  { scheduleKey: "apex.morning_briefing", name: "APEX Morning Executive Briefing", cronExpression: "30 7 * * *", timezone: "America/Bogota", ownerAuthority: "APEX", costClass: "zero_cost_deterministic", justification: "Daily bilingual executive summary for Daniela" },
  { scheduleKey: "apex.evening_review", name: "APEX Evening Operations Review", cronExpression: "30 19 * * *", timezone: "America/Bogota", ownerAuthority: "APEX", costClass: "zero_cost_deterministic", justification: "End-of-day mission, cost & revenue review" },
  { scheduleKey: "apex.weekly_review", name: "Weekly Portfolio & Profit Review", cronExpression: "0 9 * * 0", timezone: "America/Bogota", ownerAuthority: "APEX", costClass: "zero_cost_deterministic", justification: "Weekly contribution margin & milestone review" },
  { scheduleKey: "backup.verification", name: "Offline Backup Integrity Verification", cronExpression: "0 3 * * *", timezone: "America/Bogota", ownerAuthority: "SENTINEL", costClass: "zero_cost_deterministic", justification: "Confirm Git bundle & SHA-256 recoverability" },
  { scheduleKey: "skills.regression", name: "Skill Factory Regression Testing", cronExpression: "0 4 * * 0", timezone: "America/Bogota", ownerAuthority: "SENTINEL", costClass: "zero_cost_deterministic", justification: "Detect obsolete skills when dependencies change" },
  { scheduleKey: "knowledge.freshness", name: "Knowledge OS Freshness & Conflict Audit", cronExpression: "0 5 * * 1", timezone: "America/Bogota", ownerAuthority: "SENTINEL", costClass: "zero_cost_deterministic", justification: "Flag stale or conflicting organizational facts" },
  { scheduleKey: "finance.profitability_analysis", name: "Profitability & Unit Economics Analysis", cronExpression: "0 21 * * 5", timezone: "America/Bogota", ownerAuthority: "FINANCE", costClass: "zero_cost_deterministic", justification: "Measure true net margin across all workspaces" },
];
