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
] as const;
