import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { JARVIS_PWA_HTML, JARVIS_PWA_VERSION } from "../src/http/jarvis-pwa.js";
import { createApiServer } from "../src/http/server.js";
import { createLogger } from "../src/logging/logger.js";
import { AuthTokenService, OWNER_REFRESH_TTL_SECONDS } from "../src/modules/auth/token-service.js";

describe("Jarvis V5/V6: 503 fallback, remember-device, paper design", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => { while (closers.length) await closers.pop()?.(); });

  it("owner reads survive dead shared store; mutations stay fail-closed", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    const config = loadConfig({ NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error" });
    const dead = { scope: "shared", hit: async () => { throw new Error("store down"); } };
    const server = createApiServer({ config, db, logger: createLogger("error", () => {}), rateLimitStore: dead } as never);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    closers.push(async () => { await new Promise<void>((r) => server.close(() => r())); await db.close(); });

    for (const path of ["/v1/jarvis/front-app", "/v1/commerce/pnl", "/v1/approvals", "/v1/jarvis/dashboard", "/v1/enterprise/missions", "/v1/enterprise/requirements"]) {
      const res = await fetch(`${base}${path}`);
      expect(res.status, path).not.toBe(503);
      expect(res.headers.get("x-ratelimit-scope")).toBe("single_instance");
    }
    const advisory = await fetch(`${base}/v1/jarvis/advisory`, { method: "POST", body: "{}" });
    expect(advisory.status).not.toBe(503);
    const decide = await fetch(`${base}/v1/approvals/decide`, { method: "POST", body: "{}" });
    expect(decide.status).toBe(503);
    expect((await decide.json()).error.code).toBe("RATE_LIMIT_STORE_UNAVAILABLE");
    const enterpriseWrite = await fetch(`${base}/v1/enterprise/missions`, { method: "POST", body: "{}" });
    expect(enterpriseWrite.status).toBe(503);
    const other = await fetch(`${base}/v1/anything`);
    expect(other.status).toBe(503);
  });

  it("remember-device refresh rotates, reuse dies, refresh is not access", () => {
    const auth = new AuthTokenService({ secret: "x".repeat(40), issuer: "triapp", audience: "triapp-api" });
    const now = Math.floor(Date.now() / 1000);
    const refresh = auth.signRefreshToken("owner-1", now);
    expect(() => auth.verifyToken(refresh, now)).toThrow();
    const rotated = auth.rotateRefreshToken(refresh, now + 9 * 3600); // after 8h access expiry
    expect(auth.verifyToken(rotated.accessToken, now + 9 * 3600).userId).toBe("owner-1");
    expect(() => auth.rotateRefreshToken(refresh, now + 9 * 3600)).toThrow(); // reuse revoked
    expect(OWNER_REFRESH_TTL_SECONDS).toBe(30 * 24 * 3600);
  });

  it("PWA V7 cinematic on V5 paper-first base, remember checkbox, reconnect retry", () => {
    expect(JARVIS_PWA_VERSION).toBe("7.0.0");
    expect(JARVIS_PWA_HTML).toContain("V7 cinematic");
    expect(JARVIS_PWA_HTML).toContain("Remember this device for 30 days");
    expect(JARVIS_PWA_HTML).toContain("rememberDevice");
    expect(JARVIS_PWA_HTML).toContain("Reconnecting");
    expect(JARVIS_PWA_HTML).toContain("visibilitychange");
    expect(JARVIS_PWA_HTML).not.toContain("localStorage");
    expect(JARVIS_PWA_HTML).toContain("Products — funnel ladder");
    expect(JARVIS_PWA_HTML).toContain("start.trinityai.studio/trinity-start");
    expect(JARVIS_PWA_HTML).not.toContain("start.trinityai.studio/store");
    expect(JARVIS_PWA_HTML).toContain("support@trinityai.studio");
    expect(JARVIS_PWA_HTML).toContain("nothing is faked empty");
  });
});
