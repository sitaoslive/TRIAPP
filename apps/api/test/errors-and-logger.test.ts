import { describe, expect, it } from "vitest";
import { PublicErrorEnvelopeSchema } from "@triapp/contracts";
import {
  DatabaseError,
  ValidationError,
  normalizeUnknownError,
} from "../src/errors/app-error.js";
import { createLogger, redactSensitiveData } from "../src/logging/logger.js";

describe("structured errors and secret redaction", () => {
  it("serializes AppError into a contract-valid public envelope without leaking internals", () => {
    const cause = new Error("postgres://admin:supersecret@db.internal:5432/prod");
    const err = new DatabaseError("Database query failed", cause);
    const envelope = err.toPublicEnvelope("req-123");

    const parsed = PublicErrorEnvelopeSchema.parse(envelope);
    expect(parsed.error.code).toBe("DATABASE_ERROR");
    expect(parsed.error.requestId).toBe("req-123");
    expect(JSON.stringify(parsed)).not.toContain("supersecret");
  });

  it("normalizes unknown errors into opaque INTERNAL_ERROR", () => {
    const normalized = normalizeUnknownError(new Error("raw stack detail"));
    expect(normalized.code).toBe("INTERNAL_ERROR");
    expect(normalized.statusCode).toBe(500);
    expect(normalized.toPublicEnvelope("req-999").error.message).not.toContain("raw stack");
  });

  it("preserves explicit ValidationError details", () => {
    const err = new ValidationError("Bad input", { fields: { port: ["must be >= 0"] } });
    const envelope = err.toPublicEnvelope("req-456");
    expect(envelope.error.code).toBe("VALIDATION_ERROR");
    expect(envelope.error.details).toEqual({ fields: { port: ["must be >= 0"] } });
  });

  it("redacts sensitive keys and connection URLs in structured logs", () => {
    const lines: string[] = [];
    const logger = createLogger("debug", (line) => lines.push(line));
    logger.info("auth attempt", {
      authorization: "Bearer top-secret-token",
      apiKey: "sk-live-12345",
      nested: {
        databaseUrl: "postgresql://user:pass@host:5432/db",
        rawUrl: "postgresql://user:pass@host:5432/db",
        safeField: "visible",
      },
    });

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!) as Record<string, unknown>;
    const raw = JSON.stringify(parsed);
    expect(raw).not.toContain("top-secret-token");
    expect(raw).not.toContain("sk-live-12345");
    expect(raw).not.toContain("user:pass");
    expect(raw).toContain("visible");
  });

  it("redacts bearer strings directly", () => {
    expect(redactSensitiveData("Bearer abc.def.ghi")).toBe("Bearer [REDACTED]");
  });
});
