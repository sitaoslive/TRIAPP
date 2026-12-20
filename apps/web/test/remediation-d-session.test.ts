import { describe, expect, it, vi, afterEach } from "vitest";
import { loginOwner, resolveShowroomShare } from "../src/lib/api-client";

afterEach(() => vi.restoreAllMocks());

describe("remediation D web session/share", () => {
  it("login posts credentials and returns token; failure throws (fail-closed)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ token: "t", tokenType: "Bearer", expiresInSeconds: 900, userId: "u1" }), { status: 200 })));
    await expect(loginOwner("https://api.example", "o@example.com", "pw")).resolves.toMatchObject({ token: "t" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    await expect(loginOwner("https://api.example", "o@example.com", "pw")).rejects.toThrow(/503/);
  });

  it("public share resolve sends only the share token", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ share: { id: "s1" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await resolveShowroomShare("https://api.example", "share-123");
    const init = (fetchMock.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({ shareToken: "share-123" });
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
  });
});
