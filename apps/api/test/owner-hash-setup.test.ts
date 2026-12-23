import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { OWNER_HASH_SETUP_HTML } from "../src/http/owner-hash-setup.js";
import { createApiServer } from "../src/http/server.js";
import { createLogger } from "../src/logging/logger.js";

describe("owner password hash setup route", () => {
  const closers: Array<() => Promise<void>> = [];
  const originalHash = process.env.TRINITY_OWNER_PASSWORD_HASH;

  afterEach(async () => {
    if (originalHash === undefined) {
      delete process.env.TRINITY_OWNER_PASSWORD_HASH;
    } else {
      process.env.TRINITY_OWNER_PASSWORD_HASH = originalHash;
    }
    while (closers.length > 0) {
      const close = closers.pop();
      if (close) await close();
    }
  });

  async function startTestServer(rateLimitStore?: unknown) {
    const db = new SqliteDatabaseClient(":memory:");
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error" });
    const server = createApiServer({ config, db, logger: createLogger("error", () => {}), ...(rateLimitStore ? { rateLimitStore } : {}) } as never);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address() as AddressInfo;
    closers.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
    });
    return `http://127.0.0.1:${address.port}`;
  }

  async function startFullApp(rateLimitStore: unknown) {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error" });
    const app = buildApiApplication({
      config, db, logger: createLogger("error", () => {}),
      rateLimitStore,
    } as never);
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    const address = app.server.address() as AddressInfo;
    closers.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });
    return `http://127.0.0.1:${address.port}`;
  }

  it("serves the client-side-only setup page while the hash is unset", async () => {
    delete process.env.TRINITY_OWNER_PASSWORD_HASH;
    const baseUrl = await startTestServer();
    const res = await fetch(`${baseUrl}/setup/owner-password-hash`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toContain("noindex");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(res.headers.get("x-ratelimit-limit")).toBeTruthy();
    const body = await res.text();
    expect(body).toContain('autocomplete="new-password"');
    expect(body).toContain('autocomplete="username"');
    expect(body).toContain('name="robots" content="noindex,nofollow"');
  });

  it("returns 404 once the hash is set (fail-closed)", async () => {
    process.env.TRINITY_OWNER_PASSWORD_HASH = "scrypt$16384$8$1$c2FsdA==$a2V5";
    const baseUrl = await startTestServer();
    const res = await fetch(`${baseUrl}/setup/owner-password-hash`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("NOT_FOUND");
  });

  it("serves setup and login via in-memory fallback when shared store is unavailable, other routes stay fail-closed", async () => {
    delete process.env.TRINITY_OWNER_PASSWORD_HASH;
    const down = { scope: "shared", hit: async () => { throw new Error("store down"); } };
    const baseUrl = await startTestServer(down);
    const res = await fetch(`${baseUrl}/setup/owner-password-hash`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ratelimit-limit")).toBe("20");
    expect(res.headers.get("x-ratelimit-scope")).toBe("single_instance");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    // Login reaches auth validation instead of dying at the rate limiter:
    // invalid shape is a 4xx, never 503 RATE_LIMIT_STORE_UNAVAILABLE.
    const appUrl = await startFullApp(down);
    const auth = await fetch(`${appUrl}/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "not-an-email" }),
    });
    expect([400, 401]).toContain(auth.status);
    expect(auth.headers.get("x-ratelimit-limit")).toBe("20");
    expect(auth.headers.get("x-ratelimit-scope")).toBe("single_instance");
    const authBody = (await auth.json()) as { error: { code: string } };
    expect(authBody.error.code).not.toBe("RATE_LIMIT_STORE_UNAVAILABLE");
    // Non-auth routes unchanged: still fail-closed 503.
    const api = await fetch(`${baseUrl}/v1/anything`);
    expect(api.status).toBe(503);
    expect(((await api.json()) as { error: { code: string } }).error.code)
      .toBe("RATE_LIMIT_STORE_UNAVAILABLE");
  });

  it("fallback limiter returns 429 after 20 login hits in a minute", async () => {
    const down = { scope: "shared", hit: async () => { throw new Error("store down"); } };
    const baseUrl = await startFullApp(down);
    let last = 0;
    for (let i = 0; i < 21; i += 1) {
      last = (await fetch(`${baseUrl}/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "not-an-email" }),
      })).status;
    }
    expect(last).toBe(429);
  });

  it("fallback limiter returns 429 after 20 setup hits in a minute", async () => {
    delete process.env.TRINITY_OWNER_PASSWORD_HASH;
    const down = { scope: "shared", hit: async () => { throw new Error("store down"); } };
    const baseUrl = await startTestServer(down);
    let last = 0;
    for (let i = 0; i < 21; i += 1) {
      last = (await fetch(`${baseUrl}/setup/owner-password-hash`)).status;
    }
    expect(last).toBe(429);
  });

  it("page never sends the password anywhere and carries no identity", () => {
    expect(OWNER_HASH_SETUP_HTML).not.toContain("fetch(");
    expect(OWNER_HASH_SETUP_HTML).not.toContain("XMLHttpRequest");
    expect(OWNER_HASH_SETUP_HTML).not.toContain("sendBeacon");
    expect(OWNER_HASH_SETUP_HTML).not.toContain("@");
    expect(OWNER_HASH_SETUP_HTML).toContain("preventDefault");
    expect(OWNER_HASH_SETUP_HTML).toContain("scrypt$");
  });
});

import { hashOwnerPassword, parseOwnerPasswordHash, verifyOwnerLogin } from "../src/modules/auth/platform.js";

describe("owner login hash parsing (401 diagnostics)", () => {
  const env = (hash: string) => ({
    TRINITY_OWNER_EMAIL: "owner@example.test",
    TRINITY_OWNER_USER_ID: "owner",
    TRINITY_OWNER_PASSWORD_HASH: hash,
  });

  it("verifies despite paste whitespace, newlines and surrounding quotes", () => {
    const hash = hashOwnerPassword("synthetic-owner-password");
    const mangled = `  "${hash.slice(0, 40)}\n  ${hash.slice(40, 90)} \n${hash.slice(90)}"  `;
    expect(verifyOwnerLogin({ email: "Owner@Example.Test", password: "synthetic-owner-password" }, env(mangled)).userId).toBe("owner");
  });

  it("verifies base64url / missing-padding variants", () => {
    const hash = hashOwnerPassword("synthetic-owner-password");
    const variant = hash.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(parseOwnerPasswordHash(variant)).not.toBeNull();
    expect(verifyOwnerLogin({ email: "owner@example.test", password: "synthetic-owner-password" }, env(variant)).userId).toBe("owner");
  });

  it("malformed/truncated hash is a distinct 503 config error, not 401", () => {
    const hash = hashOwnerPassword("synthetic-owner-password");
    for (const bad of [hash.slice(0, 80), "scrypt$16384$8$1$@@@$@@@", "not-a-hash", hash.replace("scrypt", "bcrypt")]) {
      try {
        verifyOwnerLogin({ email: "owner@example.test", password: "synthetic-owner-password" }, env(bad));
        throw new Error("expected throw");
      } catch (err) {
        const e = err as { statusCode?: number; details?: { reason?: string } };
        expect(e.statusCode).toBe(503);
        expect(e.details?.reason).toBe("OWNER_HASH_MALFORMED");
      }
    }
  });

  it("well-formed hash + wrong password stays 401 AUTHENTICATION_INVALID", () => {
    const hash = hashOwnerPassword("synthetic-owner-password");
    try {
      verifyOwnerLogin({ email: "owner@example.test", password: "wrong-password-123" }, env(hash));
      throw new Error("expected throw");
    } catch (err) {
      const e = err as { statusCode?: number; code?: string };
      expect(e.statusCode).toBe(401);
      expect(e.code).toBe("AUTHENTICATION_INVALID");
    }
  });

  it("setup page confirms password, avoids autofill, shows hash length", () => {
    expect(OWNER_HASH_SETUP_HTML).toContain('name="confirm"');
    expect(OWNER_HASH_SETUP_HTML).toContain('autocomplete="new-password"');
    expect(OWNER_HASH_SETUP_HTML).not.toContain('autocomplete="current-password"');
    expect(OWNER_HASH_SETUP_HTML).toContain("expected 130");
    expect(OWNER_HASH_SETUP_HTML).toContain("Passwords do not match");
  });
});
