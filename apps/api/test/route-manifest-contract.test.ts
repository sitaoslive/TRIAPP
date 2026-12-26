import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { RouteManifestSchema } from "@triapp/contracts";
import { createCoreRoutes } from "../src/http/routes.js";
// @ts-expect-error plain .mjs generator shared with the CLI script
import { renderArtifacts } from "../../../scripts/generate-route-manifest.mjs";
// @ts-expect-error plain .mjs inventory shared with the CLI script
import { renderServerSurface } from "../../../scripts/server-surface.mjs";

/**
 * Blueprint Section 18: the committed route manifest/OpenAPI must match
 * actual route registration. Drift in either direction fails here:
 * 1) artifact vs regenerated-from-source, and
 * 2) artifact vs runtime createCoreRoutes() registration.
 */
describe("Section 18 — canonical route manifest contract", () => {
  const root = process.cwd();
  const manifestJson = readFileSync(
    resolve(root, "docs/contracts/route-manifest.json"),
    "utf8",
  );
  const openApiJson = readFileSync(
    resolve(root, "docs/contracts/openapi.json"),
    "utf8",
  );
  const manifest = RouteManifestSchema.parse(JSON.parse(manifestJson));

  it("committed artifacts match regeneration from routes.ts source (no drift)", () => {
    const source = readFileSync(
      resolve(root, "apps/api/src/http/routes.ts"),
      "utf8",
    );
    const rendered = renderArtifacts(source) as {
      manifestJson: string;
      openApiJson: string;
    };
    expect(rendered.manifestJson).toBe(manifestJson);
    expect(rendered.openApiJson).toBe(openApiJson);
  });

  it("manifest matches runtime createCoreRoutes() registration exactly", () => {
    // Handlers are never invoked; construction only needs the optional
    // revenue/quant injections, which default fail-closed.
    const runtimeRoutes = createCoreRoutes({} as never);
    const runtimeKeys = runtimeRoutes
      .map((route) => `${route.method} ${route.path}`)
      .sort();
    const manifestKeys = manifest.routes
      .map((route) => `${route.method} ${route.path}`)
      .sort();
    expect(manifestKeys).toEqual(runtimeKeys);
    expect(manifest.routeCount).toBe(runtimeRoutes.length);
    // Exact pin: 458 = 456 + 2 creative-production routes (GET brand DNA/gates, POST evaluate); prior: 456 = 454 + 2 priorities-6-15 routes (GET registry, POST evaluate); prior: 454 = 450 + 4 emergency mission-control routes (missions/pause, resume, cancel, recover); prior: 450 = 448 + 2 jarvis V6 routes (push-config, ghl-read-model); prior: 448 = 437 + 11 enterprise-native routes (Stage 4 registry/missions/bridge/Jarvis); prior: 437 = 431 + 6 jarvis wiring/bridge routes (wiring, bridge/messages, bridge/queue, bridge/claim, bridge/write-back, bridge/message); prior: 431 = 428 + 3 jarvis front-app v2 routes (front-app, advisory, push-subscription); prior: 428 = 426 + 2 orchestra routes (agents/orchestra, agents/handoff/validate); prior: 426 = 422 + 4 connection routes (connection, update-check, telemetry, autofix); prior: 422 = 416 + 6 jarvis/brand routes (messages, dashboard, questions, functions, briefing, brand/system); prior: 416 = 414 + 2 petwise completeness routes (curriculum, completeness); prior: 414 = 411 (#69) + 3 petwise routes;
    // prior pin: 411 = 406 (nexus reconciliation) + 5 revenue-distribution routes
    // (growth/distribution status, affiliate/evaluate, creator/score,
    // dm-lane/advance, apify-import/plan);
    // update only with a regenerated manifest and a named route change.
    expect(manifest.routeCount).toBe(460); // +2 OMNI18 enterprise routes
    // No duplicate registrations.
    expect(new Set(runtimeKeys).size).toBe(runtimeKeys.length);
  });

  it("every route carries auth/workspace/idempotency/side-effect classification", () => {
    for (const route of manifest.routes) {
      expect(route.auth, `${route.method} ${route.path}`).not.toBe("none_detected");
      expect(route.sideEffectPolicy).toBeTruthy();
      expect(typeof route.idempotencyKeyReferenced).toBe("boolean");
      if (route.method === "GET") {
        expect(route.sideEffectPolicy).toBe("read_only");
      }
    }
    const byKey = new Map(
      manifest.routes.map((r) => [`${r.method} ${r.path}`, r]),
    );
    expect(byKey.get("POST /v1/auth/login")?.auth).toBe("public_credential");
    expect(byKey.get("POST /v1/webhooks/ghl")?.auth).toBe("webhook_signature");
    expect(byKey.get("POST /v1/commerce/webhooks/stripe")?.auth).toBe(
      "webhook_signature",
    );
    expect(byKey.get("POST /v1/nexus/jobs")?.haltGateReferenced).toBe(true);
    // OpenAPI rendering covers the same path set.
    const openApi = JSON.parse(openApiJson) as {
      openapi: string;
      paths: Record<string, Record<string, unknown>>;
    };
    expect(openApi.openapi).toBe("3.1.0");
    const openApiKeys = Object.entries(openApi.paths)
      .flatMap(([path, ops]) =>
        Object.keys(ops).map((method) => `${method.toUpperCase()} ${path}`),
      )
      .sort();
    expect(openApiKeys).toEqual(
      manifest.routes.map((r) => `${r.method} ${r.path}`).sort(),
    );
  });
});


describe("mobile contract + auth classification drift", () => {
  it("mobile serverRoutes exactly match the canonical manifest", () => {
    const root = process.cwd();
    const manifest = JSON.parse(readFileSync(
      resolve(root, "docs/contracts/route-manifest.json"), "utf8")) as {
        routes: Array<{ path: string; method: string; sideEffectPolicy: string;
          requiredRole: string | null; idempotencyKeyReferenced: boolean }>;
      };
    const mobile = readFileSync(
      resolve(root, "apps/mobile-expo/lib/tri/contract/routes.ts"), "utf8");
    const tuples = [...mobile.matchAll(
      /^\s*\["([^"]+)", "([^"]+)", "([^"]+)", "([^"]*)", (true|false)\],$/gm)]
      .map((m) => [m[1], m[2], m[3], m[4], m[5] === "true"]);
    const expected = [...manifest.routes]
      .sort((a, b) => a.path === b.path ? a.method.localeCompare(b.method) :
        a.path.localeCompare(b.path))
      .map((r) => [r.path, r.method, r.sideEffectPolicy, r.requiredRole ?? "",
        r.idempotencyKeyReferenced]);
    expect(tuples).toEqual(expected);
  });

  it("optional-chained authenticateRequest is not auth evidence", () => {
    const source = `export const routes = [
      {
        method: "GET",
        path: "/v1/optional",
        handler: async (ctx) => {
          await enterpriseNative?.authenticateRequest(ctx);
        },
      },
      {
        method: "GET",
        path: "/v1/required",
        handler: async (ctx) => {
          if (!enterpriseNative) return;
          await enterpriseNative.authenticateRequest(ctx);
        },
      },
    ];`;
    const rendered = renderArtifacts(source) as { manifestJson: string };
    const parsed = JSON.parse(rendered.manifestJson) as {
      routes: Array<{ path: string; auth: string }>;
    };
    expect(parsed.routes.find((r) => r.path === "/v1/optional")?.auth)
      .toBe("none_detected");
    expect(parsed.routes.find((r) => r.path === "/v1/required")?.auth)
      .toBe("authenticated");
  });
});

describe("direct server surface + canonical skills manifest", () => {
  it("server.ts direct paths are classified and artifact has no drift", () => {
    const root = process.cwd();
    const source = readFileSync(resolve(root, "apps/api/src/http/server.ts"), "utf8");
    const artifact = readFileSync(
      resolve(root, "docs/contracts/server-surface.json"), "utf8");
    expect(renderServerSurface(source)).toBe(artifact);
    const parsed = JSON.parse(artifact) as {
      routeCount: number;
      routes: Array<{ path: string; auth: string }>;
    };
    expect(parsed.routeCount).toBe(16);
    expect(parsed.routes.find((r) => r.path === "/metrics")?.auth)
      .toBe("internal_worker_secret");
    expect(parsed.routes.find((r) => r.path === "/setup/owner-password-hash")?.auth)
      .toBe("conditional_setup");
  });

  it("dated skills manifest is a pointer to the one canonical copy", async () => {
    const { createHash } = await import("node:crypto");
    const root = process.cwd();
    const pointer = JSON.parse(readFileSync(
      resolve(root, "docs/skills-enhanced-manifest-20261224.json"), "utf8")) as {
        status: string; canonicalManifest: string; canonicalSha256: string;
      };
    expect(pointer.status).toBe("pointer_only");
    expect(pointer.canonicalManifest)
      .toBe("docs/enterprise/skills-enhanced/manifest.json");
    const canonical = readFileSync(resolve(root, pointer.canonicalManifest));
    expect(createHash("sha256").update(canonical).digest("hex"))
      .toBe(pointer.canonicalSha256);
    const skills = JSON.parse(readFileSync(resolve(root, "SKILLS.yaml"), "utf8")) as {
      manifest: string; manifestSha256: string;
    };
    expect(skills.manifest).toBe(pointer.canonicalManifest);
    expect(skills.manifestSha256).toBe(pointer.canonicalSha256);
  });
});
