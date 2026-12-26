import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { hashOwnerPassword } from "../src/modules/auth/platform.js";

/**
 * D-013 journey (split by domain): C-021 session lifecycle + C-015 push
 * registry over real HTTP. Synthetic credentials only.
 */
describe("PHASE3 journey: session + push (C-021/C-015)", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    delete process.env.TRINITY_OWNER_EMAIL;
    delete process.env.TRINITY_OWNER_USER_ID;
    delete process.env.TRINITY_OWNER_PASSWORD_HASH;
    while (closers.length) await closers.pop()?.();
  });

  async function startApp() {
    process.env.TRINITY_OWNER_EMAIL = "owner@example.com";
    process.env.TRINITY_OWNER_USER_ID = "owner-1";
    process.env.TRINITY_OWNER_PASSWORD_HASH = hashOwnerPassword("synthetic-test-password");
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const config = loadConfig({
      NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error",
      TRINITY_AUTH_TOKEN_SECRET: "test-secret-key-at-least-32-characters-long!!",
      TRINITY_PREPAID_ONLY: "true",
    });
    const app = buildApiApplication({ config, db, logger: createLogger("error", () => {}) });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = app.server.address() as AddressInfo;
    closers.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });
    return { baseUrl: `http://127.0.0.1:${port}`, app };
  }

  const json = (token?: string) => ({
    "content-type": "application/json",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  });

  it("login sets HttpOnly cookie; session visible; refresh rotates; logout revokes", async () => {
    const { baseUrl } = await startApp();
    const login = await fetch(`${baseUrl}/v1/auth/login`, {
      method: "POST", headers: json(),
      body: JSON.stringify({ email: "owner@example.com", password: "synthetic-test-password" }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("tri_session=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    const { token } = (await login.json()) as { token: string };

    // Cookie alone authenticates (web path).
    const viaCookie = await fetch(`${baseUrl}/v1/auth/session`, {
      headers: { cookie: cookie.split(";")[0]! },
    });
    expect(viaCookie.status).toBe(200);
    const session = (await viaCookie.json()) as { userId: string; expiresInSeconds: number };
    expect(session.userId).toBe("owner-1");
    expect(session.expiresInSeconds).toBeGreaterThan(0);
    expect(session.expiresInSeconds).toBeGreaterThan(7 * 60 * 60);
    expect(session.expiresInSeconds).toBeLessThanOrEqual(8 * 60 * 60);

    // CSRF: cookie mutation from a foreign origin is rejected.
    const csrf = await fetch(`${baseUrl}/v1/auth/refresh`, {
      method: "POST",
      headers: { ...json(), cookie: cookie.split(";")[0]!, origin: "https://evil.example" },
      body: "{}",
    });
    expect(csrf.status).toBe(403);

    // Refresh rotates: new token works, old token is revoked.
    const refresh = await fetch(`${baseUrl}/v1/auth/refresh`, {
      method: "POST", headers: json(token), body: "{}",
    });
    expect(refresh.status).toBe(200);
    const { token: token2 } = (await refresh.json()) as { token: string };
    expect(token2).not.toBe(token);
    const oldUse = await fetch(`${baseUrl}/v1/auth/session`, { headers: json(token) });
    expect(oldUse.status).toBe(401);

    // Push registry: hash-only, raw token never echoed/stored.
    const fcm = `synthetic-fcm-token-${"x".repeat(64)}`;
    const reg = await fetch(`${baseUrl}/v1/devices/push-token`, {
      method: "POST", headers: json(token2),
      body: JSON.stringify({ platform: "android", token: fcm }),
    });
    expect(reg.status).toBe(201);
    const regBody = await reg.text();
    expect(regBody).not.toContain(fcm);
    expect(regBody).toContain("registered_hash_only");
    expect(regBody).toContain("uncommissioned_no_firebase_config");
    const list = await fetch(`${baseUrl}/v1/devices/push-token`, { headers: json(token2) });
    const listBody = await list.text();
    expect(listBody).not.toContain(fcm);
    expect(listBody).toContain(fcm.slice(-4));

    // Logout revokes token + push tokens and clears the cookie.
    const logout = await fetch(`${baseUrl}/v1/auth/logout`, {
      method: "POST", headers: json(token2), body: "{}",
    });
    expect(logout.status).toBe(200);
    expect(logout.headers.get("set-cookie") ?? "").toContain("Max-Age=0");
    const logoutBody = (await logout.json()) as { revokedPushTokens: number };
    expect(logoutBody.revokedPushTokens).toBe(1);
    const afterLogout = await fetch(`${baseUrl}/v1/auth/session`, { headers: json(token2) });
    expect(afterLogout.status).toBe(401);
    // Idempotent second logout still succeeds (clears state).
    const again = await fetch(`${baseUrl}/v1/auth/logout`, {
      method: "POST", headers: json(), body: "{}",
    });
    expect(again.status).toBe(200);
  });

  it("push registration rejects junk and unauthenticated callers", async () => {
    const { baseUrl, app } = await startApp();
    const token = app.services.auth.signToken("owner-1");
    const junk = await fetch(`${baseUrl}/v1/devices/push-token`, {
      method: "POST", headers: json(token),
      body: JSON.stringify({ platform: "android", token: "short" }),
    });
    expect(junk.status).toBe(400);
    const unauth = await fetch(`${baseUrl}/v1/devices/push-token`, {
      method: "POST", headers: json(),
      body: JSON.stringify({ platform: "android", token: "x".repeat(64) }),
    });
    expect(unauth.status).toBe(401);
  });
});


describe("Atomic push registration", () => {
  it("deduplicates concurrent registrations for the same user and token", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    try {
      await applyCoreSchema(db);
      const { PushTokenService } = await import("../src/modules/push/push-token-service.js");
      const service = new PushTokenService(db);
      const input = { userId: "synthetic-owner", platform: "android", token: "synthetic-device-token-" + "x".repeat(40) };
      const records = await Promise.all(Array.from({ length: 20 }, () => service.register(input)));
      expect(new Set(records.map((r) => r.id)).size).toBe(1);
      expect(await service.listForUser(input.userId)).toHaveLength(1);
      expect(JSON.stringify(records)).not.toContain(input.token);
    } finally { await db.close(); }
  });
});
