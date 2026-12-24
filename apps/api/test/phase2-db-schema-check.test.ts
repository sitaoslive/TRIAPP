import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// Plain .mjs checker shared with the CLI gate (scripts/phase2-db-schema-check.mjs).
import { analyzeSchema } from "../../../scripts/phase2-db-schema-check.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

interface SchemaReport {
  errors: string[];
  warnings: string[];
  inventory: {
    migrations: number;
    canonicalSchema: string;
    triappTables: number;
    legacyPublicMirrors: string[];
    edgeFunctionsPresent: boolean;
  };
}

describe("PHASE2-DB schema single-source check (A-010/A-017/A-020)", () => {
  const report = analyzeSchema(repoRoot) as SchemaReport;

  it("triapp is canonical with exactly the 18 known legacy public mirrors", () => {
    expect(report.inventory.canonicalSchema).toBe("triapp");
    expect(report.inventory.triappTables).toBe(128); // +1 jarvis_bridge_messages (V6)
    expect(report.inventory.legacyPublicMirrors).toEqual([
      "budget_policies",
      "budget_reservations",
      "emergency_controls",
      "entitlements",
      "event_outbox",
      "financial_transactions",
      "hermes_dispatches",
      "hermes_suppressions",
      "memory_records",
      "missions",
      "nexus_jobs",
      "orders",
      "products",
      "projects",
      "quality_inspections",
      "worker_heartbeats",
      "workspace_memberships",
      "workspaces",
    ]);
  });

  it("has no schema errors: migration order, public freeze, RLS coverage, anon grants, strict-migration form, and exact TS/Python column parity", () => {
    expect(report.errors).toEqual([]);
  });

  it("declares Edge Functions non-use (A-020) instead of assuming them", () => {
    expect(report.inventory.edgeFunctionsPresent).toBe(false);
  });

  it("search_path is triapp-only with no public fallback (A-010 closed in code)", () => {
    const fallback = report.warnings.filter((w) => w.includes("search_path falls back to public"));
    expect(fallback).toEqual([]);
  });
});
