import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { clampPagination, MAX_PAGE_SIZE } from "../src/db/pagination.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import {
  AlertDispatcher,
  MetricsRegistry,
  dispatchAlertHook,
  isAllowedAlertWebhookUrl,
  type Alert,
} from "../src/logging/observability.js";
import {
  InMemoryRateLimitStore,
  PostgresRateLimitStore,
  rateLimitStoreForEngine,
} from "../src/modules/security/rate-limit-store.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (rel: string) => readFileSync(resolve(repoRoot, rel), "utf8");

describe("A-019 Postgres shared rate-limit store", () => {
  it("issues one atomic upsert and maps the decision", async () => {
    const calls: Array<{ sql: string; params?: readonly unknown[] }> = [];
    let count = 0;
    const db = {
      async query(sql: string, params?: readonly (string | number | boolean | null)[]) {
        calls.push({ sql, params });
        count += 1;
        return { rows: [{ hit_count: count, window_reset_at_ms: 61_000 }], rowCount: 1 };
      },
    };
    const store = new PostgresRateLimitStore(db);
    expect(store.scope).toBe("shared");
    expect((await store.hit("api:ip:1", 2, 60_000, 1000)).allowed).toBe(true);
    expect((await store.hit("api:ip:1", 2, 60_000, 1000)).allowed).toBe(true);
    const denied = await store.hit("api:ip:1", 2, 60_000, 1000);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBe(60);
    expect(calls[0]!.sql).toContain("ON CONFLICT (bucket_key) DO UPDATE");
    expect(calls[0]!.sql).toContain("window_reset_at_ms <= $2");
  });

  it("fails closed on invalid input and DB errors", async () => {
    const store = new PostgresRateLimitStore({
      async query() { throw new Error("db down"); },
    });
    await expect(store.hit("k", 1, 1000)).rejects.toThrow("db down");
    await expect(store.hit("", 1, 1000)).rejects.toThrow("1..256");
    await expect(store.hit("k", 0, 1000)).rejects.toThrow("positive integer");
  });

  it("selects shared store only for postgres; in-memory is labeled", () => {
    const db = { async query() { return { rows: [], rowCount: 0 }; } };
    expect(rateLimitStoreForEngine("postgres", db).scope).toBe("shared");
    expect(rateLimitStoreForEngine("sqlite", db).scope).toBe("single_instance");
    expect(rateLimitStoreForEngine("none", db)).toBeInstanceOf(InMemoryRateLimitStore);
  });

  it("migration is expand-only, RLS-on, no anon/authenticated grants", () => {
    const sql = read("supabase/migrations/20261221120000_triapp_rate_limit_buckets.sql");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS triapp.rate_limit_buckets");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).not.toMatch(/GRANT[^;]*TO\s+(anon|authenticated)\b/i);
    expect(sql).toContain("-- expand-contract: expand");
    expect(sql).toContain("-- rollback:");
  });
});

describe("D-008 alert sink fail-closed + dispatcher dedupe + counters", () => {
  const alert: Alert = {
    name: "high_error_rate", severity: "critical", detail: "x", value: 0.5, threshold: 0.05,
  };

  it("refuses non-https webhook URLs without calling fetch", async () => {
    let called = false;
    const fetchImpl = (async () => { called = true; return new Response("ok"); }) as typeof fetch;
    expect(isAllowedAlertWebhookUrl("http://example.com/hook")).toBe(false);
    expect(isAllowedAlertWebhookUrl("https://example.com/hook")).toBe(true);
    expect(isAllowedAlertWebhookUrl("http://127.0.0.1:9999/hook")).toBe(true);
    expect(await dispatchAlertHook([alert], "http://example.com/hook", fetchImpl)).toBe("failed");
    expect(called).toBe(false);
  });

  it("signs the payload when a secret is configured", async () => {
    let headers: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init: { headers: Record<string, string> }) => {
      headers = init.headers;
      return new Response("ok", { status: 200 });
    }) as unknown as typeof fetch;
    expect(await dispatchAlertHook([alert], "https://example.com/hook", fetchImpl, "s3cret"))
      .toBe("delivered");
    expect(headers["X-Triapp-Alert-Signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);
  });

  it("suppresses repeats inside the cooldown, retries after failure", async () => {
    let calls = 0;
    let fail = true;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(fail ? "no" : "ok", { status: fail ? 500 : 200 });
    }) as typeof fetch;
    const d = new AlertDispatcher("https://example.com/hook", 60_000, fetchImpl);
    expect(await d.dispatch([alert], 0)).toBe("failed");
    fail = false;
    expect(await d.dispatch([alert], 1000)).toBe("delivered"); // failure not deduped
    expect(await d.dispatch([alert], 2000)).toBe("suppressed");
    expect(await d.dispatch([alert], 62_000)).toBe("delivered");
    expect(calls).toBe(3);
  });

  it("exports bounded counters in Prometheus + snapshot", () => {
    const m = new MetricsRegistry();
    m.recordCounter("triapp_rate_limit_total", { outcome: "denied", scope: "shared" });
    m.recordCounter("triapp_rate_limit_total", { outcome: "denied", scope: "shared" });
    expect(m.counterValue("triapp_rate_limit_total", { outcome: "denied", scope: "shared" })).toBe(2);
    expect(m.toPrometheus()).toContain('triapp_rate_limit_total{outcome="denied",scope="shared"} 2');
    expect(m.snapshot().counters).toBeTypeOf("object");
  });

  it("ships alert rules + SLO doc wired to real metric names", () => {
    const rules = read("deploy/observability/alert-rules.yaml");
    for (const name of ["TriappApiDown", "TriappHighErrorRate", "TriappRateLimitStoreUnavailable"]) {
      expect(rules).toContain(name);
    }
    expect(rules).toContain("triapp_rate_limit_total");
    expect(read("docs/operations/SLO.md")).toContain("not yet measured live");
  });
});

describe("A-010 reconciliation + gated drop", () => {
  it("evaluates offline inventory verdicts", async () => {
    const script = resolve(repoRoot, "scripts/public-duplicate-reconcile.mjs");
    const dir = mkdtempSync(join(tmpdir(), "triapp-reconcile-"));
    const file = join(dir, "inventory.json");
    const base = {
      legacy_columns: ["id"], canonical_columns: ["id"],
      legacy_rls_enabled: true, anon_can_select: false, authenticated_can_select: false,
    };
    writeFileSync(file, JSON.stringify([
      { table_name: "projects", legacy_rows: 0, canonical_rows: 5, ...base },
      { table_name: "orders", legacy_rows: 3, canonical_rows: 5, ...base },
    ]));
    const blocked = spawnSync("node", [script, "--from-json", file], { encoding: "utf8" });
    expect(blocked.status).toBe(3);
    const report = JSON.parse(blocked.stdout) as { status: string; totalLegacyRows: number };
    expect(report.status).toBe("blocked");
    expect(report.totalLegacyRows).toBe(3);

    writeFileSync(file, JSON.stringify([
      { table_name: "projects", legacy_rows: 0, canonical_rows: 5, ...base },
    ]));
    const ok = spawnSync("node", [script, "--from-json", file], { encoding: "utf8" });
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout).status).toBe("reconciled_empty");

    const noUrl = spawnSync("node", [script], {
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: "" },
    });
    expect(noUrl.status).toBe(2);
  });

  it("drop script is gated, outside migrations, and never auto-run", () => {
    const gated = read("supabase/contract/20261221_public_duplicate_drop.sql.gated");
    expect(gated).toContain("triapp.owner_drop_approved");
    expect(gated).toContain("DROP_PUBLIC_DUPLICATES");
    expect(gated).toMatch(/legacy_rows > 0/);
    const migrations = readdirSync(resolve(repoRoot, "supabase/migrations"));
    expect(migrations.some((f) => f.includes("public_duplicate_drop"))).toBe(false);
    expect(read("package.json")).not.toContain("public_duplicate_drop");
  });
});

describe("A-017/D-017 schema single-source + index parity + pagination", () => {
  it("generated mirror indexes match canonical migrations", () => {
    const out = execFileSync("node", ["scripts/generate-schema-mirrors.mjs", "--check"], {
      cwd: repoRoot, encoding: "utf8",
    });
    const parsed = JSON.parse(out) as { status: string; indexes: number };
    expect(parsed.status).toBe("ok");
    expect(parsed.indexes).toBeGreaterThanOrEqual(70);
    const check = execFileSync("node", ["scripts/phase2-db-schema-check.mjs", "--strict"], {
      cwd: repoRoot, encoding: "utf8",
    });
    expect(check).toContain("SCHEMA CHECK PASS");
  });

  it("catalog is generated from migrations and current", () => {
    const catalog = JSON.parse(read("docs/integrity/SCHEMA_CATALOG.generated.json")) as {
      tableCount: number; tables: Record<string, string[]>;
    };
    expect(catalog.tableCount).toBe(128); // +1 jarvis_bridge_messages (V6)
    expect(catalog.tables.jarvis_bridge_messages).toContain("idempotency_key");
    expect(catalog.tables.rate_limit_buckets).toContain("bucket_key");
  });

  it("sqlite test schema applies with all generated indexes", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    try {
      await applyCoreSchema(db);
      const res = await db.query<{ n: number }>(
        "SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'",
      );
      expect(Number(res.rows[0]!.n)).toBeGreaterThanOrEqual(65);
      const tables = await db.query<{ n: number }>(
        "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'rate_limit_buckets'",
      );
      expect(Number(tables.rows[0]!.n)).toBe(1);
    } finally {
      await db.close();
    }
  });

  it("no SELECT * remains in API source; pagination is clamped", () => {
    const srcDir = resolve(repoRoot, "apps/api/src");
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    for (const file of walk(srcDir).filter((f) => f.endsWith(".ts"))) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/SELECT\s+\*\s+FROM/i);
    }
    expect(clampPagination(undefined, undefined)).toEqual({ limit: 200, offset: 0 });
    expect(clampPagination(10_000, -5)).toEqual({ limit: MAX_PAGE_SIZE, offset: 0 });
    expect(clampPagination(0, 10 ** 9)).toEqual({ limit: 1, offset: 100_000 });
    expect(clampPagination(Number.NaN, Number.NaN, 50)).toEqual({ limit: 50, offset: 0 });
  });
});

describe("D-010/D-011 drill + rollback guards", () => {
  it("restore drill refuses without ephemeral flag / with prod-shaped names", () => {
    const script = resolve(repoRoot, "scripts/db-restore-drill.mjs");
    const noFlag = spawnSync("node", [script], { encoding: "utf8", env: { ...process.env } });
    expect(noFlag.status).toBe(2);
    const prod = spawnSync("node", [script], {
      encoding: "utf8",
      env: {
        ...process.env,
        TRIAPP_DRILL_EPHEMERAL: "1",
        TRIAPP_DRILL_SOURCE_URL: "postgres://localhost/production",
        TRIAPP_DRILL_TARGET_URL: "postgres://localhost/triapp_drill",
      },
    });
    expect(prod.status).toBe(2);
    expect(prod.stderr).toContain("does not look ephemeral");
    const same = spawnSync("node", [script], {
      encoding: "utf8",
      env: {
        ...process.env,
        TRIAPP_DRILL_EPHEMERAL: "1",
        TRIAPP_DRILL_SOURCE_URL: "postgres://localhost/triapp_test",
        TRIAPP_DRILL_TARGET_URL: "postgres://localhost/triapp_test",
      },
    });
    expect(same.status).toBe(2);
    expect(same.stderr).toContain("must differ");
  });

  it("rollback classifier + migration guard annotations", () => {
    const out = execFileSync("node", ["scripts/migration-rollback-plan.mjs", "--json"], {
      cwd: repoRoot, encoding: "utf8",
    });
    const plan = JSON.parse(out) as Array<{ file: string; primary: string; annotated: boolean }>;
    expect(plan.length).toBeGreaterThanOrEqual(27);
    const revenueQuant = plan.find((entry) => entry.file.includes("revenue_quant"));
    expect(revenueQuant?.primary).toBe("expand");
    expect(revenueQuant?.annotated).toBe(true);
    const bridge = plan.find((entry) => entry.file.includes("jarvis_bridge_messages"));
    expect(bridge?.primary).toBe("expand");
    expect(bridge?.annotated).toBe(true);
    const security = plan.find((entry) => entry.file.includes("commercial_evidence_write_boundary"));
    expect(security?.primary).toBe("policy");
    expect(security?.annotated).toBe(true);
    const financial = plan.find((entry) => entry.file.includes("financial_evidence_write_boundary"));
    expect(financial?.primary).toBe("expand");
    expect(financial?.annotated).toBe(true);
    const guard = execFileSync("node", ["scripts/migration-guard.mjs"], {
      cwd: repoRoot, encoding: "utf8",
    });
    expect(JSON.parse(guard).status).toBe("ok");
  });
});
