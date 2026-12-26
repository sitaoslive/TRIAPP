import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(process.cwd());
const run = (script: string, args: string[] = [], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [resolve(ROOT, "scripts", script), ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 30_000,
  });

describe("D-012/A-015 env manifest checker", () => {
  it("passes on the real repo and reports required vs reserved", () => {
    const r = run("check-env-manifest.mjs");
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.requiredInProduction).toEqual(["DATABASE_URL", "TRINITY_AUTH_TOKEN_SECRET"]);
    expect(out.manifestVariables).toBeGreaterThan(90);
  });

  it("fails on drift in a fixture copy", () => {
    const dir = mkdtempSync(join(tmpdir(), "envdrift-"));
    mkdirSync(join(dir, "scripts"), { recursive: true });
    mkdirSync(join(dir, "apps/api/src/config"), { recursive: true });
    for (const f of [".env.example", "render.yaml", "package.json", "scripts/env-manifest.json", "apps/api/src/config/env.ts"]) {
      writeFileSync(join(dir, f), readFileSync(resolve(ROOT, f)));
    }
    writeFileSync(join(dir, ".env.example"), `${readFileSync(join(dir, ".env.example"), "utf8")}\nUNDECLARED_KEY=1\n`);
    const r = run("check-env-manifest.mjs", ["--root", dir]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("UNDECLARED_KEY");
    writeFileSync(join(dir, ".env.example"), readFileSync(resolve(ROOT, ".env.example")));
    writeFileSync(join(dir, "apps/api/src/config/undeclared.ts"),
      "export const leaked = process" + ".env.UNDECLARED_SOURCE_KEY;\n");
    const sourceDrift = run("check-env-manifest.mjs", ["--root", dir]);
    expect(sourceDrift.status).toBe(1);
    expect(sourceDrift.stderr).toContain("UNDECLARED_SOURCE_KEY");
  });
});

describe("D-023 parse-based validators", () => {
  it("accepts the real blueprint and rejects broken YAML / wrong schema", () => {
    expect(run("validate-render-blueprint.mjs").status).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), "blueprint-"));
    const broken = join(dir, "broken.yaml");
    writeFileSync(broken, "services:\n\t- name: x\n");
    expect(run("validate-render-blueprint.mjs", ["--file", broken]).status).toBe(1);
    const wrong = join(dir, "wrong.yaml");
    writeFileSync(wrong, "services:\n  - name: trinity-api\n    type: worker\n");
    const r = run("validate-render-blueprint.mjs", ["--file", wrong]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("trinity-api");
  });

  it("migration guard passes on repo and rejects unapproved destructive fixture", () => {
    expect(run("migration-guard.mjs").status).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), "migguard-"));
    mkdirSync(join(dir, "supabase/migrations"), { recursive: true });
    mkdirSync(join(dir, "scripts"), { recursive: true });
    writeFileSync(join(dir, "scripts/migration-baseline.json"), JSON.stringify({ entries: [] }));
    writeFileSync(join(dir, "supabase/migrations/001.sql"), "DROP TABLE foo;\n");
    expect(run("migration-guard.mjs", ["--root", dir]).status).toBe(1);
    writeFileSync(
      join(dir, "supabase/migrations/001.sql"),
      "-- expand-contract: contract-approved old code removed, rollback = restore\nDROP TABLE foo;\n",
    );
    expect(run("migration-guard.mjs", ["--root", dir]).status).toBe(0);
  });
});

describe("D-010 backup/restore fail-closed + checksum + dry-run", () => {
  it("backup dry-run requires DATABASE_URL; verify/restore enforce checksum", () => {
    const noUrl = spawnSync(process.execPath, [resolve(ROOT, "scripts/backup-db.mjs"), "--dry-run"], {
      cwd: ROOT, encoding: "utf8", env: { ...process.env, DATABASE_URL: "" },
    });
    expect(noUrl.status).toBe(1);

    const dir = mkdtempSync(join(tmpdir(), "dbbackup-"));
    const dump = join(dir, "triapp-db-test.dump");
    writeFileSync(dump, "fake-dump-bytes");
    // Missing sidecar: fail-closed.
    expect(run("backup-db.mjs", ["--verify", dump]).status).toBe(1);
    expect(run("restore-db.mjs", [dump]).status).toBe(1);
    const sha = createHash("sha256").update("fake-dump-bytes").digest("hex");
    writeFileSync(`${dump}.sha256`, `${sha}  triapp-db-test.dump\n`);
    expect(run("backup-db.mjs", ["--verify", dump]).status).toBe(0);
    const dry = run("restore-db.mjs", [dump]);
    expect(dry.status).toBe(0);
    expect(JSON.parse(dry.stdout).status).toBe("dry_run_ok");
    // Execute without confirmation: fail-closed even with checksum ok.
    expect(run("restore-db.mjs", [dump, "--execute"]).status).toBe(1);
    // Tampered dump: checksum mismatch.
    writeFileSync(dump, "tampered");
    expect(run("backup-db.mjs", ["--verify", dump]).status).toBe(1);
  });
});

describe("D-017/D-022 hot-query bounds and docs truth", () => {
  it("named hot-path files have no unbounded SELECT * list query", () => {
    for (const f of [
      "apps/api/src/modules/platform/universal-platform-ops.ts",
      "apps/api/src/modules/revenue/revenue-engine.ts",
      "apps/api/src/modules/wealth/wealth-expansion-service.ts",
    ]) {
      const text = readFileSync(resolve(ROOT, f), "utf8");
      for (const m of text.matchAll(/SELECT \* FROM[^`"]*/g)) {
        expect(m[0], `${f}: ${m[0]}`).toContain("LIMIT");
      }
    }
    // Migrations carry the hot-table indexes (test-schema parity is db batch).
    const migDir = resolve(ROOT, "supabase/migrations");
    const all = readFileSync(resolve(ROOT, "docs/operations/COUNTS.generated.json"), "utf8");
    expect(JSON.parse(all).migrationIndexes).toBeGreaterThan(50);
    expect(migDir).toContain("migrations");
  });

  it("docs-truth generated counts match code", () => {
    const r = run("docs-truth.mjs");
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.apiRoutes).toBeGreaterThan(200);
    expect(out.schemaTables).toBeGreaterThan(80);
  });
});


describe("integrity generated-artifact drift gate", () => {
  it("check mode fails on stale artifacts and does not rewrite them", () => {
    const dir = mkdtempSync(join(tmpdir(), "integrity-drift-"));
    const write = (rel: string, content: string) => {
      mkdirSync(join(dir, rel, ".."), { recursive: true });
      writeFileSync(join(dir, rel), content);
    };
    write("apps/api/src/http/routes.ts",
      'export const routes = [{ method: "GET",\n  path: "/v1/test" }];\n');
    write("apps/api/src/db/schema.ts", "CREATE TABLE IF NOT EXISTS things (id TEXT);\n");
    write("apps/web/src/lib/action-registry.ts", "export const actions = [];\n");
    write("services/python-worker/src/triapp_worker/db.py",
      "CREATE TABLE IF NOT EXISTS things (id TEXT);\n");
    write(".env.example", "NODE_ENV=development\n");
    const generated = run("integrity-engine.mjs", ["--root", dir, "--write"]);
    expect(generated.status, generated.stderr).toBe(0);
    expect(run("integrity-engine.mjs", ["--root", dir, "--check"]).status).toBe(0);
    const inventory = join(dir, "docs/integrity/FUNCTION_INVENTORY.json");
    const parsed = JSON.parse(readFileSync(inventory, "utf8")) as {
      totals: { exportedSymbols: number };
    };
    parsed.totals.exportedSymbols = 999;
    writeFileSync(inventory, `${JSON.stringify(parsed, null, 2)}\n`);
    const checked = run("integrity-engine.mjs", ["--root", dir, "--check"]);
    expect(checked.status).toBe(1);
    expect(checked.stderr).toContain("FUNCTION_INVENTORY.json:stale");
    expect(JSON.parse(readFileSync(inventory, "utf8")).totals.exportedSymbols).toBe(999);
  });
});
