import { z } from "zod";

/**
 * Section 18 backend<->frontend contract: canonical route manifest types.
 * The manifest itself is generated from actual route registration by
 * scripts/generate-route-manifest.mjs into docs/contracts/route-manifest.json
 * (plus an OpenAPI rendering). Fields that cannot be proven from the handler
 * source are recorded as explicit `*_detected` / `none_detected` values —
 * never guessed. Unknown routes fail closed in the typed client below.
 */

export const RouteMethodSchema = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]);
export type RouteMethod = z.infer<typeof RouteMethodSchema>;

export const RouteAuthSchema = z.enum([
  "authenticated",
  "public_credential",
  "session_token",
  "webhook_signature",
  "none_detected",
]);
export type RouteAuth = z.infer<typeof RouteAuthSchema>;

export const RouteWorkspaceSourceSchema = z.enum([
  "query",
  "body",
  "body_or_query",
  "handler_referenced",
  "none_detected",
]);
export type RouteWorkspaceSource = z.infer<typeof RouteWorkspaceSourceSchema>;

export const RouteSideEffectPolicySchema = z.enum([
  "read_only",
  "authenticated_mutation",
  "approval_or_owner_direct",
  "halt_gated_mutation",
  "webhook_ingress",
  "session_mutation",
]);
export type RouteSideEffectPolicy = z.infer<typeof RouteSideEffectPolicySchema>;

export const RouteManifestEntrySchema = z.object({
  method: RouteMethodSchema,
  path: z.string().startsWith("/"),
  auth: RouteAuthSchema,
  /** Strongest workspace role detected in the handler, or null if none. */
  requiredRole: z.enum(["owner", "admin", "member", "viewer"]).nullable(),
  rolesDetected: z.array(z.enum(["owner", "admin", "member", "viewer"])),
  workspaceSource: RouteWorkspaceSourceSchema,
  /** True only when an idempotency key is referenced by the handler. */
  idempotencyKeyReferenced: z.boolean(),
  sideEffectPolicy: RouteSideEffectPolicySchema,
  approvalGateReferenced: z.boolean(),
  haltGateReferenced: z.boolean(),
});
export type RouteManifestEntry = z.infer<typeof RouteManifestEntrySchema>;

export const RouteManifestSchema = z.object({
  schemaVersion: z.literal(1),
  generatedFrom: z.string().min(1),
  routeCount: z.number().int().nonnegative(),
  routes: z.array(RouteManifestEntrySchema),
});
export type RouteManifest = z.infer<typeof RouteManifestSchema>;

export class UnknownRouteError extends Error {
  public readonly method: string;
  public readonly path: string;
  public constructor(method: string, path: string) {
    super(
      `Unknown route ${method} ${path}: not in the canonical route manifest; ` +
        "feature must stay disabled until the backend route exists (Section 18)",
    );
    this.name = "UnknownRouteError";
    this.method = method;
    this.path = path;
  }
}

export interface RouteClientFetchResponse {
  status: number;
  json(): Promise<unknown>;
}

export type RouteClientFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
  },
) => Promise<RouteClientFetchResponse>;

/**
 * Minimal typed client surface over a validated manifest. It refuses to
 * call any method/path pair that is not registered (fail closed), attaches
 * the bearer token when supplied, and forwards an idempotency key header
 * only when the caller provides one. Response bodies are returned as
 * unknown: per-route response schemas remain handler-defined and are not
 * fabricated here.
 */
export function createRouteClient(params: {
  baseUrl: string;
  manifest: RouteManifest;
  fetchImpl: RouteClientFetch;
  getToken?: () => string | null | undefined;
}) {
  const manifest = RouteManifestSchema.parse(params.manifest);
  const registered = new Map<string, RouteManifestEntry>(
    manifest.routes.map((route) => [`${route.method} ${route.path}`, route]),
  );
  const baseUrl = params.baseUrl.replace(/\/+$/, "");

  return {
    manifest,
    hasRoute(method: RouteMethod, path: string): boolean {
      return registered.has(`${method} ${path}`);
    },
    describe(method: RouteMethod, path: string): RouteManifestEntry {
      const entry = registered.get(`${method} ${path}`);
      if (!entry) throw new UnknownRouteError(method, path);
      return entry;
    },
    async call(options: {
      method: RouteMethod;
      path: string;
      query?: Record<string, string>;
      body?: unknown;
      idempotencyKey?: string;
    }): Promise<{ status: number; body: unknown; route: RouteManifestEntry }> {
      const route = registered.get(`${options.method} ${options.path}`);
      if (!route) throw new UnknownRouteError(options.method, options.path);
      const query = options.query
        ? `?${new URLSearchParams(options.query).toString()}`
        : "";
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const token = params.getToken?.();
      if (token) headers.Authorization = `Bearer ${token}`;
      if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
      const response = await params.fetchImpl(`${baseUrl}${options.path}${query}`, {
        method: options.method,
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      });
      return { status: response.status, body: await response.json(), route };
    },
  };
}

export type RouteClient = ReturnType<typeof createRouteClient>;
