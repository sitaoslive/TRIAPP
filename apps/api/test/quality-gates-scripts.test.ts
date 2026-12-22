import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Layer 5 quality gates (2026-12-22): SBOM, license and secret-scan scripts
// must actually run against the real repo, and the license gate must fail
// closed on synthetic strong-copyleft / unknown-license fixtures.
const ROOT = resolve(process.cwd());
const run = (script: string, args: string[] = []) =>
  spawnSync(process.execPath, [resolve(ROOT, "scripts", script), ...args], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 30_000,
  });

describe("quality gates scripts", () => {
  it("committed SBOM matches package-lock.json (no drift)", () => {
    const r = run("sbom-generate.mjs", ["--check"]);
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout) as { components: number; drift: boolean };
    expect(out.drift).toBe(false);
    expect(out.components).toBeGreaterThan(100);
  });

  it("license scan passes on the real lockfile with inventoried exceptions", () => {
    const r = run("license-scan.mjs", ["--json"]);
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout) as {
      packages: number;
      production: number;
      failures: number;
      breakdown: Record<string, number>;
    };
    expect(out.failures).toBe(0);
    expect(out.packages).toBeGreaterThan(100);
    expect(out.production).toBeGreaterThan(0);
    expect(out.breakdown["MIT"]).toBeGreaterThan(0);
  });

  it("license scan fails closed on GPL, missing and unallowlisted LGPL production deps", () => {
    const dir = mkdtempSync(join(tmpdir(), "licgate-"));
    const lockfile = join(dir, "package-lock.json");
    writeFileSync(
      lockfile,
      JSON.stringify({
        name: "fixture",
        version: "0.0.0",
        lockfileVersion: 3,
        packages: {
          "": { name: "fixture", version: "0.0.0" },
          "node_modules/gpl-pkg": { version: "1.0.0", license: "GPL-3.0-only" },
          "node_modules/no-license": { version: "1.0.0" },
          "node_modules/lgpl-pkg": { version: "1.0.0", license: "LGPL-3.0-or-later" },
        },
      }),
    );
    const r = run("license-scan.mjs", ["--lockfile", lockfile, "--json"]);
    expect(r.status).toBe(1);
    const out = JSON.parse(r.stdout) as { failures: number };
    expect(out.failures).toBe(3);
  });

  it("secret scan self-test detects synthetic fixtures and passes placeholders", () => {
    const r = run("secret-scan.mjs", ["--self-test"]);
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout) as { flagged: number; placeholdersPassed: number };
    expect(out.flagged).toBeGreaterThanOrEqual(9);
    expect(out.placeholdersPassed).toBeGreaterThanOrEqual(4);
  });

  it("secret scan is clean on tracked files", () => {
    const r = run("secret-scan.mjs");
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout) as { violations: number; trackedFilesScanned: number };
    expect(out.violations).toBe(0);
    expect(out.trackedFilesScanned).toBeGreaterThan(100);
  });
});
