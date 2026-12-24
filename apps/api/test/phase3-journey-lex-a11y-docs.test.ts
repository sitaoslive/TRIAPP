import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LEX_HANDOFF_STATUSES } from "../src/modules/apex/apex-executive-engine.js";
import {
  buildSanitizedLexSummary, detectPii, redactPii,
} from "../src/modules/security/pii-filter.js";

/**
 * D-013 journey (split by domain): C-016 LEX boundary + C-024 a11y static
 * checks + A-009/D-015/D-022 docs/release truth. Synthetic PII only.
 */
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (rel: string) => readFileSync(resolve(repoRoot, rel), "utf8");

describe("PHASE3 journey: LEX boundary (C-016)", () => {
  it("detects obfuscated and strong PII categories", () => {
    expect(detectPii("escribir a ana [at] example [dot] com")).toContain("email");
    expect(detectPii("tel 3 0 0 1 2 3 4 5 6 7")).toContain("phone");
    expect(detectPii("documento 1020304050")).toContain("government_id");
    expect(detectPii("Garcia vs Perez, revisar")).toContain("case_caption");
    expect(detectPii("fecha de nacimiento: 1990-01-01")).toContain("date_of_birth");
    expect(detectPii("password: synthetic-value")).toContain("credential");
    expect(detectPii("IBAN DE89370400440532013000")).toContain("bank_account");
    expect(detectPii("calle 45-12 apto 301")).toContain("address");
    expect(detectPii("revisar vencimiento y preparar respuesta")).toEqual([]);
  });

  it("redactPii removes values, keeps category labels", () => {
    const { text, categories } = redactPii(
      "cliente@example.com / 3001234567 / tarjeta 4111 1111 1111 1111",
    );
    expect(text).not.toContain("cliente@example.com");
    expect(text).not.toContain("3001234567");
    expect(text).not.toContain("4111");
    expect(categories).toEqual(expect.arrayContaining(["email", "phone", "payment_card"]));
  });

  it("sanitized summary drops extra fields and rejects PII fail-closed", () => {
    const summary = buildSanitizedLexSummary({
      anonymousMatterRef: "LEX-A1B2", status: "monitoring", urgency: "normal",
      requiredAction: "revisar vencimiento proximo", estimatedMinutes: 30,
      confidenceLevel: 0.8,
      clientName: "Synthetic Person", caseFile: "must never cross",
    } as never, LEX_HANDOFF_STATUSES);
    expect(summary.boundary).toBe("lex_sanitized_summary_v1");
    expect(JSON.stringify(summary)).not.toContain("Synthetic Person");
    expect(JSON.stringify(summary)).not.toContain("must never cross");
    expect(() => buildSanitizedLexSummary({
      anonymousMatterRef: "LEX-A1B2", status: "monitoring", urgency: "high",
      requiredAction: "llamar a cliente@example.com", estimatedMinutes: 5,
      confidenceLevel: 0.5,
    }, LEX_HANDOFF_STATUSES)).toThrow(/PII \(email\)/);
    expect(() => buildSanitizedLexSummary({
      anonymousMatterRef: "LEX-A1B2", status: "free text status", urgency: "high",
      requiredAction: "revisar", estimatedMinutes: 5, confidenceLevel: 0.5,
    }, LEX_HANDOFF_STATUSES)).toThrow(/enumerated/);
  });
});

describe("PHASE3 journey: a11y/forms + docs truth (C-024/A-009/D-015/D-022)", () => {
  it("web forms have labels, ids, focus style, live regions", () => {
    const console_ = read("apps/web/src/components/OwnerConsole.tsx");
    expect(console_).toContain('aria-label="Owner login"');
    expect(console_).toContain('id="owner-email"');
    expect(console_).toContain('id="owner-password"');
    expect(console_).toContain("Refresh session");
    const showroom = read("apps/web/src/components/DesignShowroomStudio.tsx");
    for (const id of ["showroom-room", "showroom-budget", "customer-email"]) {
      expect(showroom).toContain(`id="${id}"`);
    }
    const css = read("apps/web/src/app/globals.css");
    expect(css).toContain(":focus-visible");
    expect(css).toContain("prefers-reduced-motion");
  });

  it("android session/push wiring is present in source (device not claimed)", () => {
    const main = read("apps/android/app/src/main/java/studio/trinityai/tri/MainActivity.kt");
    expect(main).toContain("TriLoginForm");
    expect(main).toContain("registerPushToken");
    expect(main).toContain("refreshSession");
    const client = read("apps/android/app/src/main/java/studio/trinityai/tri/network/TriApiClient.kt");
    for (const path of ["/v1/auth/refresh", "/v1/auth/logout", "/v1/devices/push-token"]) {
      expect(client).toContain(path);
    }
  });

  it("generated counts/certification exist and release check is dry-run only", () => {
    const counts = JSON.parse(read("docs/operations/COUNTS.generated.json")) as {
      schemaTables: number; apiRoutes: number; androidUnitTestFiles: number;
    };
    expect(counts.schemaTables).toBe(128); // +1 jarvis_bridge_messages (V6)
    expect(counts.apiRoutes).toBeGreaterThan(235);
    expect(counts.androidUnitTestFiles).toBeGreaterThanOrEqual(3);
    const cert = read("docs/operations/CERTIFICATION.generated.md");
    expect(cert).toContain("GENERATED");
    expect(cert).toContain("physical-device");
    expect(cert).toContain("USD 0");
    const release = read("scripts/release-check.mjs");
    expect(release).toContain("dry-run only");
    expect(release).not.toContain('"tag", "-a"');
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["release:check"]).toContain("release-check");
  });
});
