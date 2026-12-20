import { describe, expect, it, vi } from "vitest";
import type { AddressInfo } from "node:net";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { GhlRestV2Adapter } from "../src/modules/integrations/external-adapters.js";

describe("GHL location-bound discovery and provider publication evidence", () => {
  it("isolates location credentials and never reports unavailable resources as empty", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = new URL(String(url));
      expect(new Headers(init?.headers).get("Version")).toBe("v3");
      expect(init?.redirect).toBe("error");
      if (target.pathname === "/opportunities/pipelines") return Response.json({ pipelines: [{ id: "pipeline-a", name: "Sales", locationId: "loc-a", stages: [{ id: "stage-a", name: "Lead" }] }] });
      if (target.pathname === "/workflows") return Response.json({ workflows: [{ id: "workflow-b", locationId: "loc-b" }] });
      if (target.pathname.endsWith("/accounts")) return Response.json({ results: { accounts: [] } });
      return new Response(null, { status: 403 });
    });
    const adapter = new GhlRestV2Adapter({ workspaceId: "ws-a", locationId: "loc-a", apiKey: "synthetic-credential", fetchImpl });
    await expect(adapter.discoverResources("ws-b")).rejects.toThrow(/not authorized/);
    expect(fetchImpl).not.toHaveBeenCalled();
    const inventory = await adapter.discoverResources("ws-a");
    expect(inventory.complete).toBe(false);
    expect(inventory.groups.find(group => group.kind === "pipelines")).toMatchObject({ status: "verified", resources: [{ id: "pipeline-a", stages: [{ id: "stage-a" }] }] });
    expect(inventory.groups.find(group => group.kind === "workflows")).toMatchObject({ status: "unavailable", resources: null });
    expect(inventory.groups.find(group => group.kind === "socialAccounts")).toMatchObject({ status: "verified", resources: [] });
    expect(inventory.groups.find(group => group.kind === "funnels")).toMatchObject({ status: "unavailable", resources: null });
  });

  it("restores bounded product and funnel pages without exposing provider fields or inventing completeness", async () => {
    let response: Record<string, unknown> = {products: [{id: "item-a", name: "Offer", locationId: "loc-a", token: "secret-fixture"}], total: [{total: 2}]};
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = new URL(String(url));
      expect(target.searchParams.get("locationId")).toBe("loc-a");
      expect(init?.method).toBe("GET");
      expect(init?.redirect).toBe("error");
      return Response.json(response);
    });
    const a = new GhlRestV2Adapter({workspaceId: "ws-a", locationId: "loc-a", apiKey: "fixture", fetchImpl});
    const page = {workspaceId: "ws-a", resource: "products" as const, offset: 0, limit: 1};
    await expect(a.discoverResourcePage({...page, workspaceId: "ws-b"})).rejects.toMatchObject({statusCode: 403});
    await expect(a.discoverResourcePage({...page, limit: 101})).rejects.toMatchObject({statusCode: 400});
    await expect(a.discoverResourcePage({...page, resource: "workflows", offset: 1})).rejects.toMatchObject({statusCode: 400});
    expect(fetchImpl).not.toHaveBeenCalled();
    const result = await a.discoverResourcePage(page);
    expect(result).toMatchObject({total: 2, nextOffset: 1, complete: false, offset: 0, limit: 1});
    expect(JSON.stringify(result)).not.toContain("secret-fixture");
    expect(new URL(String(fetchImpl.mock.calls[0]?.[0])).pathname).toBe("/products");
    response = {products: [{id: "item-b", locationId: "loc-a"}], total: [{total: 2}]};
    expect(await a.discoverResourcePage({...page, offset: 1})).toMatchObject({nextOffset: null, complete: false});
    expect(new URL(String(fetchImpl.mock.calls[1]?.[0])).searchParams.get("offset")).toBe("1");
    response = {products: [{id: "item-a"}]};
    expect(await a.discoverResourcePage(page)).toMatchObject({total: null, nextOffset: 1, complete: false});
    response = {funnels: {id: "funnel-a", locationId: "loc-a"}, count: 1};
    expect(await a.discoverResourcePage({...page, resource: "funnels"})).toMatchObject({complete: true, total: 1});
    for (const payload of [
      {success: false, products: []},
      {products: [{id: "foreign", locationId: "loc-b"}]},
      {products: [{id: "dup"}, {id: "dup"}]},
      {products: [], count: 2},
      {products: [{id: "item-a"}], count: 0},
    ]) {
      response = payload;
      await expect(a.discoverResourcePage({...page, limit: 2})).rejects.toThrow();
    }
  });

  it("routes selected pages through the owner-only workspace boundary", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const config = loadConfig({NODE_ENV:"test", PORT:"0", TRINITY_AUTH_TOKEN_SECRET:"synthetic-test-owner-auth-secret-0001"});
    const app = buildApiApplication({config, db, logger:createLogger("error", () => {})});
    await new Promise<void>(resolve => app.server.listen(0, "127.0.0.1", resolve));
    try {
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      const {workspace} = await app.services.workspaces.createWorkspace({slug:"discovery-a", name:"Discovery A", ownerUserId:"owner-a"});
      const {workspace: other} = await app.services.workspaces.createWorkspace({slug:"discovery-b", name:"Discovery B", ownerUserId:"owner-b"});
      const mock = vi.spyOn(app.services.integrations.ghl, "discoverResourcePage").mockResolvedValue({
        resource:"products", locationId:"loc-a", records:[], retrievedAtUtc:"2026-12-20T00:00:00Z",
        paginated:true, offset:2, limit:5, total:2, nextOffset:null, complete:false, verification:"provider_read_only",
      });
      const call = (workspaceId: string, query: string) => fetch(`${base}/v1/ghl/discover?workspaceId=${workspaceId}&${query}`, {
        headers:{authorization:`Bearer ${app.services.auth.signToken("owner-a")}`},
      });
      expect((await call(other.id,"resource=products")).status).toBe(403);
      expect((await call(workspace.id,"resource=products&limit=101")).status).toBe(400);
      expect((await call(workspace.id,"offset=2")).status).toBe(400);
      expect(mock).not.toHaveBeenCalled();
      const ok = await call(workspace.id,"resource=products&offset=2&limit=5");
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({resource:"products", offset:2, limit:5, verification:"provider_read_only"});
      expect(mock).toHaveBeenCalledWith({workspaceId:workspace.id,resource:"products",offset:2,limit:5});
    } finally {
      await new Promise<void>(resolve => app.server.close(() => resolve()));
      await db.close();
    }
  });

  it("uploads actual bytes, validates the destination and reads post identity from the provider", async () => {
    let location = "loc-a";
    let active = true;
    let submitted = 0;
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === "/medias/upload-file") {
        const file = (init?.body as FormData).get("file");
        expect(file).toBeInstanceOf(Blob);
        expect(await (file as Blob).text()).toBe("synthetic test bytes");
        return Response.json({ fileId: "media-a", url: "https://media.example.com/a.png" });
      }
      if (path.endsWith("/accounts")) return Response.json({ results: { accounts: [{ id: "acct-a", platform: "facebook", locationId: "loc-a", active, isExpired: false }] } });
      if (path.endsWith("/posts")) {
        submitted++;
        expect(JSON.parse(String(init?.body))).toMatchObject({ accountIds: ["acct-a"], status: "scheduled", type: "post", media: [{ type: "image/png", url: "https://media.example.com/a.png" }] });
        return Response.json({ success: true, results: { post: { _id: "post-a" } } });
      }
      return Response.json({ success: true, results: { post: { _id: "post-a", locationId: location, status: "published", accountId: "acct-a" } } });
    });
    const adapter = new GhlRestV2Adapter({ workspaceId: "ws-a", locationId: "loc-a", apiKey: "synthetic-credential", fetchImpl });
    const media = await adapter.uploadApprovedMedia("ws-a", { filename: "a.png", mimeType: "image/png", content: new TextEncoder().encode("synthetic test bytes") });
    const postInput = { accountId: "acct-a", platform: "facebook", summary: "Approved", mediaUrl: media.url, mimeType: "image/png", scheduleDateIso: "2026-12-20T00:00:00Z", type: "post" as const };
    active = false;
    await expect(adapter.submitApprovedSocialPost("ws-a", postInput)).rejects.toThrow(/not active/);
    expect(submitted).toBe(0);
    active = true;
    expect(await adapter.submitApprovedSocialPost("ws-a", postInput)).toEqual({ postId: "post-a" });
    expect((await adapter.getSocialPost("ws-a", "post-a")).status).toBe("published");
    location = "loc-b";
    await expect(adapter.getSocialPost("ws-a", "post-a")).rejects.toThrow(/identity/);
  });
});
