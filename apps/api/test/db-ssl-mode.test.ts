import { describe, expect, it } from "vitest";
import { EnvSchema } from "../src/config/env.js";
import { resolveDatabaseSsl } from "../src/db/postgres.js";

const URL_WITH_SSL = "postgresql://user:pass@db.example.com:5432/triapp?sslmode=require&sslcert=x&application_name=triapp";

describe("resolveDatabaseSsl", () => {
  it("unset mode passes URL untouched with no ssl override", () => {
    const r = resolveDatabaseSsl(URL_WITH_SSL, undefined);
    expect(r.connectionString).toBe(URL_WITH_SSL);
    expect(r.ssl).toBeUndefined();
  });

  it("disable strips ssl params and sets ssl false", () => {
    const r = resolveDatabaseSsl(URL_WITH_SSL, "disable");
    expect(r.ssl).toBe(false);
    expect(r.connectionString).not.toContain("sslmode");
    expect(r.connectionString).not.toContain("sslcert");
    expect(r.connectionString).toContain("application_name=triapp");
  });

  it("no-verify strips sslmode and disables verification", () => {
    const r = resolveDatabaseSsl(URL_WITH_SSL, "no-verify");
    expect(r.ssl).toEqual({ rejectUnauthorized: false });
    expect(r.connectionString).not.toContain("sslmode");
  });

  it("verify-ca verifies chain, skips hostname, normalizes CA escapes", () => {
    const r = resolveDatabaseSsl(URL_WITH_SSL, "verify-ca", "-----BEGIN CERTIFICATE-----\\nABC\\n-----END CERTIFICATE-----");
    expect(r.ssl).not.toBe(false);
    if (r.ssl) {
      expect(r.ssl.rejectUnauthorized).toBe(true);
      expect(r.ssl.ca).toContain("\nABC\n");
      expect(r.ssl.checkServerIdentity?.()).toBeUndefined();
    }
  });

  it("verify-full verifies chain and hostname with optional CA", () => {
    const r = resolveDatabaseSsl(URL_WITH_SSL, "verify-full");
    expect(r.ssl).toEqual({ rejectUnauthorized: true });
  });
});

describe("DB_SSL_MODE env validation", () => {
  const base = {
    DATABASE_URL: "postgresql://user:pass@db.example.com:5432/triapp",
    TRINITY_AUTH_TOKEN_SECRET: "x".repeat(40),
  };

  it("staging accepts no-verify", () => {
    const r = EnvSchema.safeParse({ ...base, NODE_ENV: "staging", DB_SSL_MODE: "no-verify" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.DB_SSL_MODE).toBe("no-verify");
  });

  it("production rejects no-verify and disable", () => {
    for (const mode of ["no-verify", "disable"]) {
      const r = EnvSchema.safeParse({ ...base, NODE_ENV: "production", DB_SSL_MODE: mode });
      expect(r.success).toBe(false);
    }
  });

  it("production accepts verify-full", () => {
    const r = EnvSchema.safeParse({ ...base, NODE_ENV: "production", DB_SSL_MODE: "verify-full" });
    expect(r.success).toBe(true);
  });

  it("invalid mode rejected, empty treated as unset", () => {
    expect(EnvSchema.safeParse({ NODE_ENV: "development", DB_SSL_MODE: "bogus" }).success).toBe(false);
    const r = EnvSchema.safeParse({ NODE_ENV: "development", DB_SSL_MODE: "  " });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.DB_SSL_MODE).toBeUndefined();
  });
});
