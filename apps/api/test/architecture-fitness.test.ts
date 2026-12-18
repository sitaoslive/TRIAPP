import { readdirSync, readFileSync, statSync } from "node:fs";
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
