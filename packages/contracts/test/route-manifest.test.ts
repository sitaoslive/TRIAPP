import { describe, expect, it } from "vitest";
import {
  createRouteClient,
  RouteManifestSchema,
  UnknownRouteError,
  type RouteManifest,
} from "../src/index.js";

const manifest: RouteManifest = {
  schemaVersion: 1,
  generatedFrom: "test fixture",
  routeCount: 2,
  routes: [
    {
      method: "GET",
      path: "/v1/workflows/catalog",
      auth: "authenticated",
      requiredRole: "viewer",
      rolesDetected: ["viewer"],
      workspaceSource: "query",
      idempotencyKeyReferenced: false,
      sideEffectPolicy: "read_only",
      approvalGateReferenced: false,
      haltGateReferenced: false,
    },
    {
      method: "POST",
      path: "/v1/nexus/jobs",
      auth: "authenticated",
      requiredRole: "admin",
      rolesDetected: ["admin"],
      workspaceSource: "body",
      idempotencyKeyReferenced: true,
      sideEffectPolicy: "halt_gated_mutation",
      approvalGateReferenced: false,
      haltGateReferenced: true,
    },
  ],
};

describe("Section 18 — route manifest contract + typed client", () => {
  it("validates the manifest schema and rejects malformed entries", () => {
    expect(RouteManifestSchema.parse(manifest).routeCount).toBe(2);
    expect(() =>
      RouteManifestSchema.parse({
        ...manifest,
        routes: [{ ...manifest.routes[0], auth: "maybe" }],
      }),
    ).toThrow();
  });

  it("typed client calls registered routes with token + idempotency header", async () => {
    const seen: Array<{ url: string; init: unknown }> = [];
    const client = createRouteClient({
      baseUrl: "https://api.example.test/",
      manifest,
      getToken: () => "token-123",
      fetchImpl: async (url, init) => {
        seen.push({ url, init });
        return { status: 201, json: async () => ({ job: { id: "j1" } }) };
      },
    });
    const result = await client.call({
      method: "POST",
      path: "/v1/nexus/jobs",
      body: { workspaceId: "ws-1" },
      idempotencyKey: "idem-1",
    });
    expect(result.status).toBe(201);
    expect(result.route.sideEffectPolicy).toBe("halt_gated_mutation");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe("https://api.example.test/v1/nexus/jobs");
    expect(seen[0]?.init).toMatchObject({
      method: "POST",
      headers: {
        Authorization: "Bearer token-123",
        "Idempotency-Key": "idem-1",
      },
    });
  });

  it("unknown routes fail closed client-side and are never fetched", async () => {
    let fetched = false;
    const client = createRouteClient({
      baseUrl: "https://api.example.test",
      manifest,
      fetchImpl: async () => {
        fetched = true;
        return { status: 200, json: async () => ({}) };
      },
    });
    expect(client.hasRoute("GET", "/v1/workflows/catalog")).toBe(true);
    expect(client.hasRoute("GET", "/v1/does-not-exist")).toBe(false);
    await expect(
      client.call({ method: "GET", path: "/v1/does-not-exist" }),
    ).rejects.toThrow(UnknownRouteError);
    expect(() => client.describe("DELETE", "/v1/nexus/jobs")).toThrow(
      UnknownRouteError,
    );
    expect(fetched).toBe(false);
  });
});
