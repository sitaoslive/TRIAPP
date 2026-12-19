import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig, loadLocalDotEnv, parseDotEnvContent } from "../src/config/env.js";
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

  it("rejects disabling prepaid-only mode", () => {
    expect(() => loadConfig({ TRINITY_PREPAID_ONLY: "false" })).toThrow();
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

  it("parses .env content cleanly and loads local .env in development without overwriting shell env or running in production", () => {
    const parsed = parseDotEnvContent(
      [
        "# comment line",
        'SUPABASE_URL="https://example.supabase.co"',
        "GHL_LOCATION_ID='loc_123'",
        "EMPTY_KEY=",
        "TRINITY_PREPAID_ONLY=true",
      ].join("\n"),
    );
    expect(parsed.SUPABASE_URL).toBe("https://example.supabase.co");
    expect(parsed.GHL_LOCATION_ID).toBe("loc_123");
    expect(parsed.EMPTY_KEY).toBe("");
    expect(parsed.TRINITY_PREPAID_ONLY).toBe("true");

    const dir = mkdtempSync(join(tmpdir(), "triapp-dotenv-"));
    try {
      writeFileSync(
        join(dir, ".env"),
        "SUPABASE_URL=https://from-dotenv.supabase.co\nGHL_LOCATION_ID=loc_from_dotenv\nEMPTY_KEY=\n",
        "utf8",
      );

      // Development: loads missing keys, NEVER overwrites explicit env
      const devEnv: Record<string, string | undefined> = {
        NODE_ENV: "development",
        SUPABASE_URL: "https://explicit-shell.supabase.co",
      };
      const devRes = loadLocalDotEnv(devEnv, [dir]);
      expect(devRes.loadedFile).toContain(".env");
      expect(devRes.keysApplied).toBe(1);
      expect(devEnv.SUPABASE_URL).toBe("https://explicit-shell.supabase.co");
      expect(devEnv.GHL_LOCATION_ID).toBe("loc_from_dotenv");

      // Production: strictly skipped (fail-closed)
      const prodEnv: Record<string, string | undefined> = { NODE_ENV: "production" };
      const prodRes = loadLocalDotEnv(prodEnv, [dir]);
      expect(prodRes.loadedFile).toBeNull();
      expect(prodRes.keysApplied).toBe(0);
      expect(prodEnv.GHL_LOCATION_ID).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
