import type { RouteManifest, RouteManifestEntry, RouteMethod } from "@triapp/contracts";
import type { FrontendActionSpec } from "./action-registry.js";

/**
 * Blueprint Section 18 (Web HQ): every registered frontend action must map
 * to a real backend route in the canonical route manifest
 * (docs/contracts/route-manifest.json, generated from createCoreRoutes).
 * The only HTTP exceptions are the two server-level health probes, which
 * are registered in the API HTTP server module outside createCoreRoutes
 * and therefore outside the generated manifest; they are named explicitly
 * here and proven against server.ts source in tests. Anything else that
 * does not resolve is an explicit feature-disabled state — never fake
 * data, never a guessed route (AGENTS rules 3 and 7).
 */
export const SERVER_HEALTH_ROUTES: readonly string[] = [
  "GET /health/live",
  "GET /health/ready",
];

export type ActionRouteRef =
  | { kind: "manifest"; method: RouteMethod; path: string; entry: RouteManifestEntry }
  | { kind: "server_health"; method: RouteMethod; path: string }
  | { kind: "navigation"; destination: string }
  | { kind: "browser_capability"; capability: string }
  | { kind: "unknown"; raw: string };

export interface FeatureDisabledState {
  readonly enabled: false;
  readonly reason: string;
  readonly backendTicket: string;
}

const HTTP_REF = /^(GET|POST|PUT|PATCH|DELETE) (\/\S+)$/;

export function resolveActionTarget(
  target: string,
  manifest: RouteManifest,
): ActionRouteRef[] {
  const byKey = new Map(
    manifest.routes.map((route) => [`${route.method} ${route.path}`, route]),
  );
  return target.split(" + ").map((part): ActionRouteRef => {
    const http = HTTP_REF.exec(part.trim());
    if (http) {
      const method = http[1] as RouteMethod;
      const path = http[2]!;
      const entry = byKey.get(`${method} ${path}`);
      if (entry) return { kind: "manifest", method, path, entry };
      if (SERVER_HEALTH_ROUTES.includes(`${method} ${path}`)) {
        return { kind: "server_health", method, path };
      }
      return { kind: "unknown", raw: part.trim() };
    }
    if (part.startsWith("destination:")) {
      return { kind: "navigation", destination: part.slice("destination:".length) };
    }
    if (part.startsWith("browser ")) {
      return { kind: "browser_capability", capability: part };
    }
    return { kind: "unknown", raw: part.trim() };
  });
}

export function resolveActionCoverage(
  action: FrontendActionSpec,
  manifest: RouteManifest,
): { actionId: string; refs: ActionRouteRef[]; disabled: FeatureDisabledState | null } {
  const refs = resolveActionTarget(action.target, manifest);
  const unknown = refs.filter((ref) => ref.kind === "unknown");
  return {
    actionId: action.actionId,
    refs,
    disabled: unknown.length
      ? {
          enabled: false,
          reason:
            `Action ${action.actionId} references route(s) absent from the ` +
            `canonical manifest: ${unknown.map((r) => (r as { raw: string }).raw).join(", ")}. ` +
            "Feature stays disabled until the backend route exists.",
          backendTicket: `backend: register route for ${action.actionId} or remove the UI action`,
        }
      : null,
  };
}

/** Actionable, honest copy for contract error statuses (Section 18). */
export function describeHttpError(status: number): string {
  switch (status) {
    case 401:
      return "Session expired or unauthenticated (401). Log in again; no data was loaded.";
    case 403:
      return "Blocked by policy or role (403). The action was not executed.";
    case 409:
      return "Conflict or duplicate (409). Refresh the current state before retrying.";
    case 422:
      return "Validation failed (422). Correct the input; nothing was saved.";
    case 429:
      return "Rate limited (429). Wait before retrying; nothing was executed.";
    case 503:
      return "Backend capability unavailable or blocked (503). No success is claimed.";
    default:
      return `Request failed with HTTP ${status}. No success is claimed.`;
  }
}

export interface StructuredRow {
  readonly label: string;
  readonly value: string;
}

const SENSITIVE_KEY = /token|secret|password|authorization|api[_-]?key/i;
const MAX_ROWS = 60;
const MAX_DEPTH = 3;

/**
 * Flatten an unknown server snapshot into bounded label/value rows for
 * structured rendering (tables/lists) instead of raw JSON dumps.
 * Sensitive-looking keys are redacted, depth and row count are capped,
 * and truncation is stated explicitly rather than silent.
 */
export function structuredRows(value: unknown): StructuredRow[] {
  const rows: StructuredRow[] = [];
  const walk = (label: string, current: unknown, depth: number): void => {
    if (rows.length >= MAX_ROWS) return;
    if (SENSITIVE_KEY.test(label)) {
      rows.push({ label, value: "[redacted]" });
      return;
    }
    if (current === null || current === undefined) {
      rows.push({ label, value: "—" });
      return;
    }
    if (typeof current === "string" || typeof current === "number" || typeof current === "boolean") {
      rows.push({ label, value: String(current) });
      return;
    }
    if (Array.isArray(current)) {
      if (current.length === 0) {
        rows.push({ label, value: "(empty list)" });
        return;
      }
      if (depth >= MAX_DEPTH) {
        rows.push({ label, value: `(${current.length} items, nested detail omitted)` });
        return;
      }
      current.forEach((item, index) => walk(`${label}[${index + 1}]`, item, depth + 1));
      return;
    }
    if (typeof current === "object") {
      const entries = Object.entries(current as Record<string, unknown>);
      if (entries.length === 0) {
        rows.push({ label, value: "(empty)" });
        return;
      }
      if (depth >= MAX_DEPTH) {
        rows.push({ label, value: `(${entries.length} fields, nested detail omitted)` });
        return;
      }
      for (const [key, entry] of entries) {
        walk(label ? `${label} · ${key}` : key, entry, depth + 1);
      }
      return;
    }
    rows.push({ label, value: String(current) });
  };
  walk("", value, 0);
  if (rows.length >= MAX_ROWS) {
    rows.push({ label: "…", value: "Additional fields omitted from this view." });
  }
  return rows;
}
