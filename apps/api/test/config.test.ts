import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { ValidationError } from "../src/errors/app-error.js";

describe("loadConfig", () => {
  it("loads safe fail-closed defaults for development", () => {
    const config = loadConfig({});
    expect(config.NODE_ENV).toBe("development");
    expect(config.HOST).toBe("127.0.0.1");
    expect(config.PORT).toBe(3001);
    expect(config.TRINITY_PREPAID_ONLY).toBe(true);
    expect(config.DATABASE_URL).toBeUndefined();
  });

  it("rejects invalid DATABASE_URL schemes", () => {
    expect(() =>
      loadConfig({
        DATABASE_URL: "mysql://user:pass@localhost:3306/db",
      }),
    ).toThrow(ValidationError);
  });

  it("fails closed in production when DATABASE_URL or auth secret is missing", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
      }),
    ).toThrow(ValidationError);
  });

  it("accepts valid production configuration", () => {
    const config = loadConfig({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://user:pass@localhost:5432/triapp",
      TRINITY_AUTH_TOKEN_SECRET: "a".repeat(48),
      TRINITY_PREPAID_ONLY: "true",
    });
    expect(config.NODE_ENV).toBe("production");
    expect(config.TRINITY_PREPAID_ONLY).toBe(true);
  });

  it("rejects invalid boolean values", () => {
    expect(() =>
      loadConfig({
        TRINITY_PREPAID_ONLY: "maybe",
      }),
    ).toThrow(ValidationError);
  });

  it("enforces USD $5/day ceiling (<= 500 cents) and defaults N8N_BACKUP_ENABLED to false", () => {
    const defaults = loadConfig({});
    expect(defaults.TRINITY_MAX_DAILY_BUDGET_CENTS).toBe(500);
    expect(defaults.N8N_BACKUP_ENABLED).toBe(false);

    expect(() =>
      loadConfig({
        TRINITY_MAX_DAILY_BUDGET_CENTS: "501",
      }),
    ).toThrow(ValidationError);
  });
});
