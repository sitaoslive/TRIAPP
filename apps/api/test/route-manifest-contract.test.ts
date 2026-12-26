import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { RouteManifestSchema } from "@triapp/contracts";
import { createCoreRoutes } from "../src/http/routes.js";
// @ts-expect-error plain .mjs generator shared with the CLI script
import { renderArtifacts } from "../../../scripts/generate-route-manifest.mjs";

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
