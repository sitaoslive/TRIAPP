import { describe, expect, it, vi } from "vitest";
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
