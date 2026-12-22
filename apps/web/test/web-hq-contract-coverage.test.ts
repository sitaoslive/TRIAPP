import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RouteManifestSchema,
  UnknownRouteError,
  createRouteClient,
} from "@triapp/contracts";
import { FRONTEND_ACTION_REGISTRY } from "../src/lib/action-registry.js";
import {
  SERVER_HEALTH_ROUTES,
  describeHttpError,
  resolveActionCoverage,
  structuredRows,
} from "../src/lib/contract-coverage.js";
import {
  fetchOwnerSession,
  fetchRevenueOverview,
  fetchWorkspaces,
  loginOwner,
  logoutOwner,
  refreshOwnerSession,
} from "../src/lib/api-client.js";
import { getApprovals, triRequest } from "../src/lib/tri-intelligence.js";

/**
 * Blueprint Sections 16/18/20, Layer 4 Web HQ.
 * Browser E2E status: PARTIAL — Playwright is not installed in this repo
 * (only an optional peer reference in package-lock.json) and adding it
 * requires a heavy browser download, so owner flows are exercised here
 * deterministically against the real web client code with a mocked API
 * transport. Exact setup when authorized:
 *   npm install -D @playwright/test && npx playwright install chromium
 * No fake revenue: error paths must throw, never fall back to data.
 */

const root = process.cwd();
const manifest = RouteManifestSchema.parse(
  JSON.parse(readFileSync(resolve(root, "docs/contracts/route-manifest.json"), "utf8")),
);

function webSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return webSourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe("Web HQ action registry <-> canonical route manifest (Section 18)", () => {
  it("maps every registered action to a manifest route, health probe, navigation, or browser capability", () => {
    let httpRefs = 0;
    let manifestRefs = 0;
    for (const action of FRONTEND_ACTION_REGISTRY) {
      const coverage = resolveActionCoverage(action, manifest);
      expect(coverage.disabled, action.actionId).toBeNull();
      for (const ref of coverage.refs) {
        if (ref.kind === "manifest" || ref.kind === "server_health") httpRefs += 1;
        if (ref.kind === "manifest") {
          manifestRefs += 1;
          expect(ref.entry.method).toBe(ref.method);
          expect(ref.entry.path).toBe(ref.path);
        }
      }
    }
    // 128 actions at Layer 4; floors, not exact pins, so additions stay easy.
    expect(FRONTEND_ACTION_REGISTRY.length).toBeGreaterThanOrEqual(128);
    expect(httpRefs).toBeGreaterThanOrEqual(100);
    expect(manifestRefs).toBe(httpRefs - SERVER_HEALTH_ROUTES.length);
  });

  it("proves the two health exceptions are real server.ts routes outside createCoreRoutes", () => {
    const serverSource = readFileSync(
      resolve(root, "apps/api/src/http/server.ts"),
      "utf8",
    );
    for (const route of SERVER_HEALTH_ROUTES) {
      const path = route.split(" ")[1]!;
      expect(serverSource).toContain(`method === "GET" && path === "${path}"`);
      expect(manifest.routes.some((r) => r.path === path)).toBe(false);
    }
  });

  it("fails closed on a guessed route: explicit feature-disabled, no fake data", () => {
    const coverage = resolveActionCoverage(
      {
        actionId: "GUESSED",
        intent: "guessed route must never render data",
        requiredPermission: "owner",
        target: "GET /v1/does-not-exist",
        errorBehavior: "disabled",
        testReference: "this file",
      },
      manifest,
    );
    expect(coverage.disabled?.enabled).toBe(false);
    expect(coverage.disabled?.reason).toContain("absent from the canonical manifest");
    expect(coverage.disabled?.backendTicket).toContain("GUESSED");
  });

  it("every literal API path in web source is registered and in the manifest (or a health probe)", () => {
    const registryPaths = new Set(
      FRONTEND_ACTION_REGISTRY.flatMap((a) => a.target.split(" + "))
        .filter((t) => /^(GET|POST|PUT|PATCH|DELETE) \//.test(t))
        .map((t) => t.split(" ")[1]!),
    );
    const manifestPaths = new Set(manifest.routes.map((r) => r.path));
    // Template-literal prefixes expanded by the dynamic-route test below.
    const prefixes = new Set(["/v1/revenue", "/v1/quant", "/v1/quant/emergency"]);
    const found = new Set<string>();
    for (const file of webSourceFiles(resolve(root, "apps/web/src"))) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/(\/(?:v1|health)\/[a-z0-9/-]+)/g)) {
        const path = match[1]!.replace(/\/$/, "");
        if (!prefixes.has(path)) found.add(path);
      }
    }
    expect(found.size).toBeGreaterThanOrEqual(70);
    for (const path of found) {
      const health = SERVER_HEALTH_ROUTES.some((r) => r.endsWith(` ${path}`));
      expect(health || manifestPaths.has(path), `manifest: ${path}`).toBe(true);
      expect(registryPaths.has(path), `registry: ${path}`).toBe(true);
    }
  });

  it("dynamic client routes (business/KDP/quant actions) expand only to manifest routes", () => {
    const client = readFileSync(resolve(root, "apps/web/src/lib/api-client.ts"), "utf8");
    expect(client).toContain("/v1/revenue/businesses/${action}");
    expect(client).toContain("/v1/revenue/kdp/projects/${action}");
    expect(client).toContain("/v1/quant/emergency/${action}");
    const dynamic = [
      "POST /v1/revenue/businesses/pause",
      "POST /v1/revenue/businesses/emergency-stop",
      "POST /v1/revenue/businesses/resume",
      "POST /v1/revenue/businesses/archive",
      "POST /v1/revenue/kdp/projects/rights-screen",
      "POST /v1/revenue/kdp/projects/preflight",
      "POST /v1/revenue/kdp/projects/royalty-quote",
      "POST /v1/quant/emergency/pause",
      "POST /v1/quant/emergency/kill",
      "POST /v1/quant/emergency/resume",
    ];
    const keys = new Set(manifest.routes.map((r) => `${r.method} ${r.path}`));
    const registryTargets = FRONTEND_ACTION_REGISTRY.map((a) => a.target).join(" + ");
    for (const route of dynamic) {
      expect(keys.has(route), route).toBe(true);
      expect(registryTargets, route).toContain(route);
    }
  });

  it("typed contracts client calls registered routes and refuses unknown ones without fetching", async () => {
    const fetchImpl = vi.fn(async () => ({
      status: 200,
      json: async () => ({ workspaces: [] }),
    }));
    const client = createRouteClient({
      baseUrl: "http://api.test",
      manifest,
      fetchImpl,
      getToken: () => "synthetic-token",
    });
    const ok = await client.call({ method: "GET", path: "/v1/workspaces" });
    expect(ok.status).toBe(200);
    expect(ok.route.path).toBe("/v1/workspaces");
    await expect(
      client.call({ method: "GET", path: "/v1/guessed-route" }),
    ).rejects.toThrow(UnknownRouteError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("components render no raw JSON dumps", () => {
    for (const file of webSourceFiles(resolve(root, "apps/web/src/components"))) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toContain("JSON.stringify");
      expect(source, file).not.toContain("<pre");
    }
    const showroom = readFileSync(
      resolve(root, "apps/web/src/app/showroom/page.tsx"),
      "utf8",
    );
    expect(showroom).not.toContain("JSON.stringify");
    expect(showroom).toContain("structuredRows");
  });

  it("structuredRows bounds, labels, and redacts snapshot data", () => {
    const rows = structuredRows({
      style: "Orgánico moderno",
      shareToken: "must-not-render",
      rooms: [{ category: "Sala" }],
      empty: [],
      missing: null,
    });
    expect(rows).toContainEqual({ label: "style", value: "Orgánico moderno" });
    expect(rows).toContainEqual({ label: "shareToken", value: "[redacted]" });
    expect(rows.some((r) => r.value.includes("must-not-render"))).toBe(false);
    expect(rows).toContainEqual({ label: "empty", value: "(empty list)" });
  });
});

describe("Web HQ owner flows with mocked API transport (sandbox, not live)", () => {
  afterEach(() => vi.unstubAllGlobals());

  function mockFetch(handler: (url: string, init: RequestInit) => Response) {
    const calls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      calls.push({ url: String(input), method: init.method ?? "GET" });
      return handler(String(input), init);
    });
    return calls;
  }
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });

  it("login -> session -> workspace list -> refresh -> logout", async () => {
    const calls = mockFetch((url) => {
      if (url.endsWith("/v1/auth/login")) {
        return json(200, { token: "synthetic", tokenType: "Bearer", expiresInSeconds: 3600, userId: "owner-1" });
      }
      if (url.endsWith("/v1/auth/session")) {
        return json(200, { userId: "owner-1", expiresAt: 1, expiresInSeconds: 3500 });
      }
      if (url.endsWith("/v1/workspaces")) {
        return json(200, { workspaces: [{ id: "ws-1", slug: "trinity", name: "Trinity" }] });
      }
      if (url.endsWith("/v1/auth/refresh")) {
        return json(200, { token: "synthetic-2", tokenType: "Bearer", expiresInSeconds: 3600, userId: "owner-1" });
      }
      if (url.endsWith("/v1/auth/logout")) return json(200, { ok: true });
      return json(404, { error: { message: "not found" } });
    });
    const login = await loginOwner("http://api.test", "owner@example.com", "synthetic-password");
    expect(login.userId).toBe("owner-1");
    const session = await fetchOwnerSession("http://api.test", login.token);
    expect(session.expiresInSeconds).toBe(3500);
    const workspaces = await fetchWorkspaces("http://api.test", login.token);
    expect(workspaces.workspaces).toHaveLength(1);
    const refreshed = await refreshOwnerSession("http://api.test", login.token);
    expect(refreshed.token).not.toBe(login.token);
    await logoutOwner("http://api.test", refreshed.token);
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "POST /v1/auth/login",
      "GET /v1/auth/session",
      "GET /v1/workspaces",
      "POST /v1/auth/refresh",
      "POST /v1/auth/logout",
    ]);
  });

  it("approval queue read + reject decision; 409 surfaces, never fake success", async () => {
    let decideStatus = 200;
    mockFetch((url) => {
      if (url.includes("/v1/approvals?")) {
        return json(200, {
          approvals: [{
            id: "ap-1", actionType: "publish", summary: "Publish draft",
            estimatedCostCents: 0, targetId: "t-1", payloadHash: null, expiresAt: null,
          }],
        });
      }
      if (url.endsWith("/v1/approvals/decide")) {
        return decideStatus === 200
          ? json(200, { approval: { id: "ap-1", status: "rejected" } })
          : json(409, { error: { message: "already decided" } });
      }
      return json(404, {});
    });
    const scope = { base: "http://api.test", workspaceId: "ws-1", token: "synthetic" };
    const queue = await getApprovals(scope);
    expect(queue.approvals[0]?.id).toBe("ap-1");
    const decided = await triRequest<{ approval: { status: string } }>(
      scope, "/v1/approvals/decide",
      { workspaceId: "ws-1", approvalId: "ap-1", decision: "rejected" },
    );
    expect(decided.approval.status).toBe("rejected");
    decideStatus = 409;
    await expect(
      triRequest(scope, "/v1/approvals/decide", { workspaceId: "ws-1", approvalId: "ap-1", decision: "rejected" }),
    ).rejects.toThrow("HTTP 409");
    expect(describeHttpError(409)).toContain("Conflict");
  });

  it.each([401, 403, 409, 503])(
    "HTTP %i renders actionable copy and the client throws instead of fabricating revenue",
    async (status) => {
      mockFetch(() => json(status, { error: { message: `blocked ${status}` } }));
      await expect(
        fetchRevenueOverview("http://api.test", "ws-1", "synthetic"),
      ).rejects.toThrow(`blocked ${status}`);
      expect(describeHttpError(status)).toContain(String(status));
      expect(describeHttpError(status)).not.toMatch(/\$\d/);
    },
  );

  it("zero-revenue overview stays USD 0 with honesty label", async () => {
    mockFetch(() =>
      json(200, {
        verifiedRevenueCents: 0,
        businesses: [],
        outstandingRoyalties: [],
        marketplaces: [],
        pendingApprovals: [],
        honesty: "USD 0 verified revenue; no real transactions yet",
      }),
    );
    const overview = await fetchRevenueOverview("http://api.test", "ws-1", "synthetic");
    expect(overview.verifiedRevenueCents).toBe(0);
    expect(overview.honesty).toContain("USD 0");
  });
});
