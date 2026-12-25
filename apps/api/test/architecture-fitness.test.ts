import { readdirSync, readFileSync, statSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentManifestRegistry, CORE_AGENT_MANIFESTS } from "../src/modules/agents/agent-registry.js";

const REPO_ROOT = resolve(process.cwd());

function listSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist" || entry === ".next") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      listSourceFiles(full, out);
    } else if (/\.(?:ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

describe("Prompt 02 Section 48: Architectural Fitness Tests", () => {
  it("enforces dependency direction: backend domain modules never import frontend apps/web", () => {
    const apiFiles = listSourceFiles(join(REPO_ROOT, "apps/api/src"));
    for (const file of apiFiles) {
      const content = readFileSync(file, "utf8");
      expect(content, `Backend file ${file} must not import apps/web`).not.toMatch(
        /from\s+["'][^"']*apps\/web/,
      );
      expect(content, `Backend file ${file} must not import next/`).not.toMatch(
        /from\s+["']next\//,
      );
    }
  });

  it("enforces frontend credential isolation: apps/web never references privileged server secrets", () => {
    const webFiles = listSourceFiles(join(REPO_ROOT, "apps/web/src"));
    for (const file of webFiles) {
      const content = readFileSync(file, "utf8");
      expect(content, `Frontend file ${file} must not reference SERVICE_ROLE`).not.toMatch(
        /SERVICE_ROLE|TRINITY_AUTH_TOKEN_SECRET|DATABASE_URL/,
      );
    }
  });

  it("enforces unique canonical capability IDs in docs/CAPABILITY_REGISTRY.md", () => {
    const registryPath = join(REPO_ROOT, "docs/CAPABILITY_REGISTRY.md");
    const content = readFileSync(registryPath, "utf8");
    const matches = [...content.matchAll(/\|\s*`(CAP-[A-Z0-9-]+)`\s*\|/g)].map((m) => m[1]);
    expect(matches.length).toBeGreaterThanOrEqual(20);
    const unique = new Set(matches);
    expect(unique.size).toBe(matches.length);
  });

  it("validates all 5 canonical core agent manifests and rejects duplicate IDs", () => {
    const registry = new AgentManifestRegistry(CORE_AGENT_MANIFESTS);
    const names = registry.list().map((m) => m.name).sort();
    expect(names).toEqual(["APEX", "FINANCE", "NEXUS", "SENTINEL", "TRINITY"]);
    expect(registry.isToolAllowed("agent-apex-omni", "project.plan")).toBe(true);
    expect(registry.isToolAllowed("agent-trinity-personal", "commerce.publish")).toBe(false);

    expect(() => registry.register(CORE_AGENT_MANIFESTS[0])).toThrow(/Duplicate agent manifest ID/);
  });
});

describe("canonical blueprint conformance guard", () => {
  const verifier = join(REPO_ROOT, "scripts/blueprint-conformance-verify.mjs");
  it("reports the current registry as mapped without claiming live implementation", () => {
    const result = JSON.parse(execFileSync(process.execPath, [verifier, REPO_ROOT], { encoding: "utf8" }));
    expect(result.ok).toBe(true);
    expect(result.counts.partial).toBeGreaterThan(0);
    expect(result.mappedAreas).toBe(result.areas);
  });

  it("rejects invalid, duplicate, traversing and excluded native paths; honestly counts missing areas", () => {
    const root = mkdtempSync(join(tmpdir(), "triapp-architecture-"));
    try {
      mkdirSync(join(root, "docs/enterprise"), { recursive: true });
      mkdirSync(join(root, "native"));
      mkdirSync(join(root, "Atomé"));
      symlinkSync(tmpdir(), join(root, "escape"), "dir");
      const file = join(root, "docs/enterprise/blueprint-conformance.json");
      const area = { id: "native-module", disposition: "partial", nativePaths: ["native"] };
      const base = { version: 1, blueprint: "test", rule: "native", excluded: ["atome", "lex", "personal"], areas: [area] };
      function run(registry: unknown) {
        writeFileSync(file, JSON.stringify(registry));
        try {
          return JSON.parse(execFileSync(process.execPath, [verifier, root], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
        } catch (error) {
          return JSON.parse(String((error as { stdout: string }).stdout));
        }
      }
      expect(run({ ...base, areas: [area, { id: "missing-module", disposition: "missing", nativePaths: [] }] })).toMatchObject({ ok: true, mappedAreas: 1, counts: { missing: 1 } });
      for (const bad of [
        { ...base, version: 2 },
        { ...base, areas: [area, area] },
        { ...base, excluded: ["lex"] },
        { ...base, areas: [{ ...area, disposition: "external-lane-pr103" }] },
        { ...base, areas: [{ ...area, nativePaths: ["native", "native"] }] },
        { ...base, areas: [{ ...area, nativePaths: ["../native"] }] },
        { ...base, areas: [{ ...area, nativePaths: ["Atomé"] }] },
        { ...base, areas: [{ ...area, nativePaths: ["escape"] }] },
        { ...base, areas: [{ ...area, disposition: "missing", nativePaths: ["native"] }] },
        { ...base, areas: [{ ...area, nativePaths: [] }] },
      ]) expect(run(bad).ok).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
