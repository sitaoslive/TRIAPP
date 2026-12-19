import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const GRAPH_PATH = join(ROOT, "docs", "integrity", "DEPENDENCY_GRAPH.json");

if (!existsSync(GRAPH_PATH)) {
  console.error("DEPENDENCY_GRAPH.json missing. Run `npm run integrity:audit` first.");
  process.exit(1);
}

const graph = JSON.parse(readFileSync(GRAPH_PATH, "utf8"));
const reverseEdges = new Map();
for (const edge of graph.edges) {
  const list = reverseEdges.get(edge.to) ?? [];
  list.push(edge.from);
  reverseEdges.set(edge.to, list);
}

// Accept explicit file arguments or fall back to git diff --name-only HEAD~1
let changedFiles = process.argv.slice(2).map((p) => p.replace(/\\/g, "/"));
if (changedFiles.length === 0) {
  try {
    const out = execSync("git diff --name-only HEAD~1 HEAD", { encoding: "utf8" }).trim();
    changedFiles = out ? out.split(/\r?\n/).filter(Boolean) : [];
  } catch {
    changedFiles = [];
  }
}

const impactedNodes = new Set(changedFiles);
const queue = [...changedFiles];
while (queue.length > 0) {
  const current = queue.shift();
  for (const dependent of reverseEdges.get(current) ?? []) {
    if (!impactedNodes.has(dependent)) {
      impactedNodes.add(dependent);
      queue.push(dependent);
    }
  }
}

const impactedList = [...impactedNodes].sort();
const touchesSecurityOrFinance = impactedList.some(
  (f) =>
    f.includes("/financial/") ||
    f.includes("/auth/") ||
    f.includes("/control/") ||
    f.includes("/workspaces/") ||
    f.includes("supabase/migrations/"),
);

const report = {
  analyzedAt: new Date().toISOString(),
  seedFiles: changedFiles,
  impactedFileCount: impactedList.length,
  touchesSecurityOrFinance,
  requiredVerification: touchesSecurityOrFinance
    ? [
        "npm run lint:guards",
        "npm run integrity:audit",
        "npm run typecheck",
        "npm run test",
        "pytest -q services/python-worker/tests",
        "Independent SENTINEL security & financial review required",
      ]
    : ["npm run lint:guards", "npm run integrity:audit", "npm run typecheck", "npm run test"],
  impactedFiles: impactedList,
};

console.log(JSON.stringify(report, null, 2));
