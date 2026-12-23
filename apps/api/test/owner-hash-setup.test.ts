import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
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

  async function startTestServer() {
    const db = new SqliteDatabaseClient(":memory:");
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error" });
    const server = createApiServer({ config, db, logger: createLogger("error", () => {}) });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address() as AddressInfo;
    closers.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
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
    expect(body).toContain('autocomplete="current-password"');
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

  it("page never sends the password anywhere and carries no identity", () => {
    expect(OWNER_HASH_SETUP_HTML).not.toContain("fetch(");
    expect(OWNER_HASH_SETUP_HTML).not.toContain("XMLHttpRequest");
    expect(OWNER_HASH_SETUP_HTML).not.toContain("sendBeacon");
    expect(OWNER_HASH_SETUP_HTML).not.toContain("@");
    expect(OWNER_HASH_SETUP_HTML).toContain("preventDefault");
    expect(OWNER_HASH_SETUP_HTML).toContain("scrypt$");
  });
});
