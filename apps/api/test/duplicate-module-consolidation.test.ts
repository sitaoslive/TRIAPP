import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

describe("duplicate-module consolidation equivalence", () => {
  it("CAPABILITIES registry has unique module ids and paths, all on disk", () => {
    const registry = JSON.parse(readFileSync(resolve(repoRoot, "CAPABILITIES.yaml"), "utf8")) as {
      modules: Array<{ id: string; path: string }>;
    };
    const ids = registry.modules.map((m) => m.id);
    const paths = registry.modules.map((m) => m.path);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(paths).size).toBe(paths.length);
    for (const m of registry.modules) {
      expect(existsSync(resolve(repoRoot, m.path)), m.path).toBe(true);
    }
    const onDisk = readdirSync(resolve(repoRoot, "apps/api/src/modules"), { withFileTypes: true })
      .filter((e) => e.isDirectory()).map((e) => e.name).sort();
    expect([...ids].sort()).toEqual(onDisk);
  });

  it("similarly named pairs stay distinct registered modules (no silent merge)", () => {
    for (const pair of [
      ["agents", "agent-fabric"],
      ["learning", "learning-intelligence"],
      ["revenue", "revenue-engine"],
      ["company-brain", "capability-brain"],
      ["commerce", "commerce-readiness"],
    ]) {
      for (const id of pair) {
        expect(existsSync(resolve(repoRoot, `apps/api/src/modules/${id}`)), id).toBe(true);
      }
    }
  });
});
