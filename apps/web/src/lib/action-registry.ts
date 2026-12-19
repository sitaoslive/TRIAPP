/**
 * Prompt 02 Section 55: Canonical Frontend Action Registry.
 * Every actionable UI element in apps/web must be registered here with
 * its intent, required permission, destination/operation, and verification reference.
 */
export interface FrontendActionSpec {
  readonly actionId: string;
  readonly intent: string;
  readonly requiredPermission: "public" | "authenticated" | "owner";
  readonly target: string;
  readonly errorBehavior: string;
  readonly testReference: string;
}

export const FRONTEND_ACTION_REGISTRY: readonly FrontendActionSpec[] = [
  {
    actionId: "NAV_HOME",
    intent: "Switch to Executive Home & Live System Integrity view",
    requiredPermission: "public",
    target: "destination:HOME",
    errorBehavior: "Displays disconnected/degraded backend status",
    testReference: "npm run build && npm run typecheck",
  },
  {
    actionId: "NAV_APEX",
    intent: "Switch to APEX OMNI executive view",
    requiredPermission: "owner",
    target: "destination:APEX",
    errorBehavior: "Fail-closed until authenticated owner session",
    testReference: "npm run build && npm run typecheck",
  },
  {
    actionId: "NAV_WORKSPACES",
    intent: "Switch to Isolated Workspaces view",
    requiredPermission: "authenticated",
    target: "destination:WORKSPACES",
    errorBehavior: "Fail-closed until authenticated session queries /v1/workspaces",
    testReference: "npm run build && npm run typecheck",
  },
  {
    actionId: "NAV_STUDIO",
    intent: "Switch to Creative Studio & SENTINEL view",
    requiredPermission: "owner",
    target: "destination:STUDIO",
    errorBehavior: "External media providers remain disabled until authorized",
    testReference: "npm run build && npm run typecheck",
  },
  {
    actionId: "NAV_CONTROL",
    intent: "Switch to Financial Governor & Owner Emergency Controls view",
    requiredPermission: "owner",
    target: "destination:CONTROL",
    errorBehavior: "Fail-closed until authenticated owner session",
    testReference: "npm run build && npm run typecheck",
  },
  {
    actionId: "VERIFY_BACKEND_HEALTH",
    intent: "Probe live /health/live and /health/ready endpoints",
    requiredPermission: "public",
    target: "GET /health/live + GET /health/ready",
    errorBehavior: "Renders explicit unreachable error detail without fabricated metrics",
    testReference: "apps/api/test/http-server.test.ts",
  },
  {
    actionId: "LOAD_WORKSPACES",
    intent: "Fetch authorized workspaces for authenticated owner session",
    requiredPermission: "authenticated",
    target: "GET /v1/workspaces",
    errorBehavior: "Displays HTTP error without leaking secrets or showing fake workspaces",
    testReference: "apps/api/test/api-e2e.test.ts",
  },
  {
    actionId: "LOAD_CAPABILITIES",
    intent: "Fetch live Capability Store snapshot for active workspace",
    requiredPermission: "authenticated",
    target: "GET /v1/capabilities",
    errorBehavior: "Fails closed and reports error if unauthenticated or backend unreachable",
    testReference: "apps/api/test/prompt03-voice-proactive-capabilities.test.ts",
  },
  {
    actionId: "SEND_APEX_COMMAND",
    intent: "Submit bilingual ES/EN command to TRI/JARVIS router",
    requiredPermission: "authenticated",
    target: "POST /v1/jarvis/command",
    errorBehavior: "Returns deterministic error or fail-closed LLM notice without fake output",
    testReference: "apps/api/test/prompt03-intelligence.test.ts",
  },
  {
    actionId: "LOAD_INTEGRITY_CENTER",
    intent: "Fetch live Part 06 Integrity Center release gate & J01–J35 journey evidence",
    requiredPermission: "authenticated",
    target: "GET /v1/integrity/dashboard",
    errorBehavior: "Fails closed and reports error without fabricating completion metrics",
    testReference: "apps/api/test/part06-integrity-engine.test.ts",
  },
  {
    actionId: "RUN_SYNTHETIC_PROBES",
    intent: "Execute bounded $0 non-destructive synthetic probes against backend components",
    requiredPermission: "authenticated",
    target: "POST /v1/integrity/synthetic-probe",
    errorBehavior: "Reports real component health taxonomy without masking missing credentials",
    testReference: "apps/api/test/part06-integrity-engine.test.ts",
  },
  {
    actionId: "LOAD_APEX_BRIEFING",
    intent: "Fetch live bilingual (ES/EN) APEX Executive Briefing with verified financials",
    requiredPermission: "owner",
    target: "GET /v1/apex/briefing",
    errorBehavior: "Fails closed and reports zero verified revenue honestly when no sales exist",
    testReference: "apps/api/test/master-directive-revenue-apex.test.ts",
  },
  {
    actionId: "LOAD_INTEGRATIONS_HEALTH",
    intent: "Fetch live external integration configuration and health taxonomy",
    requiredPermission: "authenticated",
    target: "GET /v1/integrations/health",
    errorBehavior: "Displays authentication_required honestly when provider credentials are absent",
    testReference: "apps/api/test/external-integrations-adapters.test.ts",
  },
  {
    actionId: "LOAD_REVENUE_OFFERS",
    intent: "Fetch verified commercial offer registry for active workspace",
    requiredPermission: "authenticated",
    target: "GET /v1/revenue/offers",
    errorBehavior: "Displays empty state without fabricating commercial prices",
    testReference: "apps/api/test/master-directive-revenue-apex.test.ts",
  },
  {
    actionId: "RUN_GOVERNED_PROTOCOL",
    intent: "Execute a live $0 5-authority APEX/FINANCE/NEXUS/HERMES/SENTINEL protocol verification",
    requiredPermission: "owner",
    target: "POST /v1/protocol/execute",
    errorBehavior: "Returns standard ExecutionProtocolEnvelope error without leaking stack traces",
    testReference: "apps/api/test/execution-protocol.test.ts",
  },
  {
    actionId: "LOAD_SKILL_FACTORY",
    intent: "Fetch live Universal Skill Factory packages, procedures, and automation ROI telemetry",
    requiredPermission: "authenticated",
    target: "GET /v1/skill-factory/dashboard",
    errorBehavior: "Reports real skill counts without fabricating time savings",
    testReference: "apps/api/test/skill-factory-e2e.test.ts",
  },
  {
    actionId: "LOAD_SKILL_TEMPLATES",
    intent: "Fetch canonical Universal Automation Templates library",
    requiredPermission: "authenticated",
    target: "GET /v1/skill-factory/templates",
    errorBehavior: "Fails closed without displaying fabricated templates",
    testReference: "apps/api/test/skill-factory-e2e.test.ts",
  },
  {
    actionId: "PAUSE_WORKSPACE_SKILLS",
    intent: "Trigger Owner Emergency Pause for all active skills in the selected isolated workspace",
    requiredPermission: "owner",
    target: "POST /v1/skill-factory/emergency/pause",
    errorBehavior: "Requires owner role and isolates blast radius strictly to active workspace",
    testReference: "apps/api/test/skill-factory-e2e.test.ts",
  },
  {
    actionId: "AUTO_BUILD_SKILL",
    intent: "Convert a natural-language owner process request into a deduplicated, SENTINEL-certified skill package",
    requiredPermission: "owner",
    target: "POST /v1/skill-factory/auto-build",
    errorBehavior: "Always holds at CERTIFIED awaiting explicit owner activation; never auto-activates",
    testReference: "apps/api/test/skill-factory-e2e.test.ts",
  },
  {
    actionId: "RUN_DUE_SCHEDULES",
    intent: "Execute due NEXUS-owned workspace skill schedules with single-run missed-schedule protection",
    requiredPermission: "owner",
    target: "POST /v1/skill-factory/schedules/run-due",
    errorBehavior: "Respects maxExecutions, workspace emergency pause, and deterministic idempotency keys",
    testReference: "apps/api/test/skill-factory-e2e.test.ts",
  },
  {
    actionId: "LOAD_RENDER_READINESS",
    intent: "Fetch live Render Native Cloud OS service topology and integration integrity status",
    requiredPermission: "authenticated",
    target: "GET /v1/render/readiness",
    errorBehavior: "Displays NOT_CONFIGURED honestly for unconfigured external providers",
    testReference: "apps/api/test/render-native-cloud-os.test.ts",
  },
  {
    actionId: "LOAD_WORKFLOW_CATALOG",
    intent: "Fetch canonical Render-Native workflow catalog (zero n8n runtime dependencies)",
    requiredPermission: "authenticated",
    target: "GET /v1/workflows/catalog",
    errorBehavior: "Fails closed without displaying disconnected workflows",
    testReference: "apps/api/test/render-native-cloud-os.test.ts",
  },
] as const;
