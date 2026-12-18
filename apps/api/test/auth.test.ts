import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import { AuthenticationError } from "../src/errors/app-error.js";
import { AuthTokenService } from "../src/modules/auth/token-service.js";

const SECRET = "test-secret-key-at-least-32-characters-long!!";

describe("WP-2A: AuthTokenService", () => {
  it("signs and verifies valid HS256 bearer tokens", () => {
    const auth = new AuthTokenService({
      secret: SECRET,
      issuer: "trinity-rebirth",
      audience: "trinity-api",
    });

    const now = 1_700_000_000;
    const token = auth.signToken("user-123", 600, now);
    const principal = auth.verifyToken(token, now + 60);

    expect(principal.userId).toBe("user-123");
    expect(principal.issuer).toBe("trinity-rebirth");
    expect(principal.audience).toBe("trinity-api");
    expect(principal.expiresAt).toBe(now + 600);
  });

  it("rejects tampered, expired, wrong-issuer, and unconfigured-secret tokens", () => {
    const auth = new AuthTokenService({
      secret: SECRET,
      issuer: "trinity-rebirth",
      audience: "trinity-api",
    });
    const now = 1_700_000_000;
    const token = auth.signToken("user-123", 60, now);

    // Tampered signature
    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(() => auth.verifyToken(tampered, now + 10)).toThrow(AuthenticationError);

    // Expired
    expect(() => auth.verifyToken(token, now + 61)).toThrow(AuthenticationError);

    // Wrong audience
    const wrongAud = new AuthTokenService({
      secret: SECRET,
      issuer: "trinity-rebirth",
      audience: "other-api",
    });
    expect(() => wrongAud.verifyToken(token, now + 10)).toThrow(AuthenticationError);

    // Missing secret fails closed
    const unconfigured = new AuthTokenService({
      secret: undefined,
      issuer: "trinity-rebirth",
      audience: "trinity-api",
    });
    expect(() => unconfigured.verifyToken(token, now + 10)).toThrow(AuthenticationError);
  });

  it("enforces Bearer header on HTTP requests", () => {
    const auth = new AuthTokenService({
      secret: SECRET,
      issuer: "trinity-rebirth",
      audience: "trinity-api",
    });
    const now = 1_700_000_000;
    const token = auth.signToken("user-http", 300, now);

    const missingReq = { headers: {} } as IncomingMessage;
    expect(() => auth.authenticateRequest(missingReq, now)).toThrow(AuthenticationError);

    const validReq = { headers: { authorization: `Bearer ${token}` } } as IncomingMessage;
    expect(auth.authenticateRequest(validReq, now).userId).toBe("user-http");
  });
});
