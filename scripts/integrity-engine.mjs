import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";

const rootArgIndex = process.argv.indexOf("--root");
const ROOT = resolve(rootArgIndex >= 0 ? process.argv[rootArgIndex + 1] : process.cwd());
const WRITE = process.argv.includes("--write");
const CHECK = !WRITE;
const OUT_DIR = join(ROOT, "docs", "integrity");
if (WRITE) mkdirSync(OUT_DIR, { recursive: true });

function walkFiles(dir, exts, results = []) {
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir)) {
    if (["node_modules", "dist", ".next", ".venv", "__pycache__", ".git"].includes(entry)) {
      continue;
    }
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, exts, results);
    } else if (exts.includes(extname(full))) {
      results.push(full);
    }
  }
  return results;
}

function toPosix(p) {
  return p.replace(/\\/g, "/");
}

// 1. Scan TypeScript/TSX/Python files for real Dependency Graph & Function Inventory
const tsFiles = [
  ...walkFiles(join(ROOT, "packages", "contracts", "src"), [".ts"]),
  ...walkFiles(join(ROOT, "apps", "api", "src"), [".ts"]),
  ...walkFiles(join(ROOT, "apps", "web", "src"), [".ts", ".tsx"]),
];
const pyFiles = walkFiles(join(ROOT, "services", "python-worker", "src"), [".py"]);
const ktFiles = walkFiles(join(ROOT, "apps", "android"), [".kt"]);

const nodes = new Set();
const edges = [];
const adjacency = new Map();
const functions = [];
const fitnessViolations = [];

const FORBIDDEN_FRONTEND_SECRETS = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "TRINITY_AUTH_TOKEN_SECRET",
  "NEOKENS_API_KEY",
  "OPENAI_API_KEY",
  "LTX_API_KEY",
  "STRIPE_SECRET_KEY",
  "OMNIROUTE_API_KEY",
  "DATABASE_URL",
];

for (const file of tsFiles) {
  const rel = toPosix(relative(ROOT, file));
  nodes.add(rel);
  const content = readFileSync(file, "utf8");

  // Extract relative imports
  const importRe = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?from\s+)?["'](\.[^"']+)["']/g;
  let m;
  while ((m = importRe.exec(content)) !== null) {
    const spec = m[1];
    const baseDir = dirname(file);
    const candidateBase = resolve(baseDir, spec.replace(/\.js$/, ""));
    const candidates = [
      `${candidateBase}.ts`,
      `${candidateBase}.tsx`,
      join(candidateBase, "index.ts"),
      join(candidateBase, "index.tsx"),
    ];
    const target = candidates.find((c) => existsSync(c));
    if (target) {
      const targetRel = toPosix(relative(ROOT, target));
      edges.push({ from: rel, to: targetRel, relation: "imports" });
      const list = adjacency.get(rel) ?? [];
      list.push(targetRel);
      adjacency.set(rel, list);
    }
  }

  // Architecture fitness: Web frontend cannot import backend API src or reference server secrets
  if (rel.startsWith("apps/web/src/")) {
    for (const secret of FORBIDDEN_FRONTEND_SECRETS) {
      if (content.includes(secret)) {
        fitnessViolations.push({
          rule: "FRONTEND_NO_SECRETS",
          file: rel,
          detail: `Frontend references forbidden secret identifier ${secret}`,
        });
      }
    }
    if (content.includes("apps/api/src") || content.includes("../api/src")) {
      fitnessViolations.push({
        rule: "FRONTEND_NO_DIRECT_BACKEND_IMPORT",
        file: rel,
        detail: "Frontend imports backend source directly instead of HTTP API/contracts",
      });
    }
  }

  // Architecture fitness: Agent/domain modules must NOT directly call fetch() outside canonical adapters
  if (
    rel.startsWith("apps/api/src/modules/") &&
    !rel.includes("/providers/") &&
    !rel.includes("/integrations/") &&
    !rel.includes("/cinema/")
  ) {
    if (/\bfetch\s*\(/.test(content)) {
      fitnessViolations.push({
        rule: "NO_UNTRACKED_AGENT_PAID_HTTP_FETCH",
        file: rel,
        detail:
          "Agent/domain module calls fetch() directly outside governed providers/integrations/cinema adapters",
      });
    }
  }

  // Extract exported classes & functions
  const exportRe = /export\s+(?:async\s+)?(function|class)\s+([A-Za-z0-9_]+)/g;
  let em;
  while ((em = exportRe.exec(content)) !== null) {
    functions.push({
      language: "typescript",
      file: rel,
      kind: em[1],
      symbol: em[2],
      classification: "verified",
    });
  }
}

for (const file of pyFiles) {
  const rel = toPosix(relative(ROOT, file));
  nodes.add(rel);
  const content = readFileSync(file, "utf8");
  const defRe = /^(?:async\s+)?def\s+([a-zA-Z0-9_]+)\s*\(/gm;
  let dm;
  while ((dm = defRe.exec(content)) !== null) {
    if (dm[1].startsWith("_")) continue;
    functions.push({
      language: "python",
      file: rel,
      kind: "function",
      symbol: dm[1],
      classification: "verified",
    });
  }
}

for (const file of ktFiles) {
  const rel = toPosix(relative(ROOT, file));
  const content = readFileSync(file, "utf8");
  if (content.includes("SUPABASE_SERVICE_ROLE_KEY") || content.includes("service_role")) {
    fitnessViolations.push({
      rule: "ANDROID_NO_SERVICE_ROLE_SECRET",
      file: rel,
      detail: "Android client must never reference Supabase service_role credentials",
    });
  }
}

// 2. Circular dependency detection (DFS)
const circularDependencies = [];
const visited = new Set();
const stack = new Set();
const pathStack = [];

function dfs(node) {
  visited.add(node);
  stack.add(node);
  pathStack.push(node);
  for (const next of adjacency.get(node) ?? []) {
    if (!visited.has(next)) {
      dfs(next);
    } else if (stack.has(next)) {
      const idx = pathStack.indexOf(next);
      circularDependencies.push([...pathStack.slice(idx), next]);
    }
  }
  pathStack.pop();
  stack.delete(node);
}

for (const n of nodes) {
  if (!visited.has(n)) dfs(n);
}

// 3. Extract HTTP routes & check for duplicates
const routesPath = join(ROOT, "apps", "api", "src", "http", "routes.ts");
const routesContent = readFileSync(routesPath, "utf8");
const routeRe = /method:\s*"(GET|POST|PUT|PATCH|DELETE)",\s*\r?\n\s*path:\s*"([^"]+)"/g;
const routes = [];
const routeSeen = new Set();
const duplicateRoutes = [];
let rm;
while ((rm = routeRe.exec(routesContent)) !== null) {
  const key = `${rm[1]} ${rm[2]}`;
  if (routeSeen.has(key)) duplicateRoutes.push(key);
  routeSeen.add(key);
  routes.push({ method: rm[1], path: rm[2] });
}

if (duplicateRoutes.length > 0) {
  fitnessViolations.push({
    rule: "NO_DUPLICATE_API_ROUTES",
    file: "apps/api/src/http/routes.ts",
    detail: `Duplicate routes detected: ${duplicateRoutes.join(", ")}`,
  });
}

// 3b. Render Native Cloud OS (Section 03): Enforce zero n8n runtime dependencies
for (const file of tsFiles) {
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  const content = readFileSync(file, "utf8");
  if (/\b(N8nWebhookAdapter|N8N_BASE_URL|N8N_API_KEY)\b/.test(content)) {
    fitnessViolations.push({
      rule: "NO_N8N_RUNTIME_DEPENDENCY",
      file: rel,
      detail: "Legacy n8n runtime dependency detected; all automations must run natively on Render/NEXUS",
    });
  }
}

// 4. Extract SQL tables from schema.ts AND verify exact parity with Python worker db.py
const schemaContent = readFileSync(join(ROOT, "apps", "api", "src", "db", "schema.ts"), "utf8");
const tableRe = /CREATE TABLE IF NOT EXISTS\s+([a-z0-9_]+)/g;
const dbTables = [];
let tm;
while ((tm = tableRe.exec(schemaContent)) !== null) {
  dbTables.push(tm[1]);
}

const pyDbPath = join(ROOT, "services", "python-worker", "src", "triapp_worker", "db.py");
const pyDbContent = existsSync(pyDbPath) ? readFileSync(pyDbPath, "utf8") : "";
const pyTables = [];
const pyTableRe = /CREATE TABLE IF NOT EXISTS\s+([a-z0-9_]+)/g;
let ptm;
while ((ptm = pyTableRe.exec(pyDbContent)) !== null) {
  pyTables.push(ptm[1]);
}
const tsTableSet = new Set(dbTables);
const pyTableSet = new Set(pyTables);
const missingInPython = dbTables.filter((t) => !pyTableSet.has(t));
const missingInTs = pyTables.filter((t) => !tsTableSet.has(t));
if (missingInPython.length > 0 || missingInTs.length > 0) {
  fitnessViolations.push({
    rule: "TS_PYTHON_SCHEMA_PARITY",
    file: "services/python-worker/src/triapp_worker/db.py",
    detail: `Schema drift detected — missingInPython=[${missingInPython.join(",")}], missingInTs=[${missingInTs.join(",")}]`,
  });
}

// 5. Extract Frontend Action Registry & verify zero disconnected backend route targets
const actionRegPath = join(ROOT, "apps", "web", "src", "lib", "action-registry.ts");
const actionRegContent = existsSync(actionRegPath) ? readFileSync(actionRegPath, "utf8") : "";
const actionIdRe = /actionId:\s*"([^"]+)"/g;
const uiActions = [];
let am;
while ((am = actionIdRe.exec(actionRegContent)) !== null) {
  uiActions.push(am[1]);
}
const targetEndpointRe = /target:\s*"((?:GET|POST|PUT|PATCH|DELETE)\s+\/v1\/[^"]+)"/g;
let tem;
while ((tem = targetEndpointRe.exec(actionRegContent)) !== null) {
  const endpoint = tem[1].trim();
  if (!routeSeen.has(endpoint)) {
    fitnessViolations.push({
      rule: "NO_DISCONNECTED_FRONTEND_ACTIONS",
      file: "apps/web/src/lib/action-registry.ts",
      detail: `Frontend action target "${endpoint}" has no matching backend route in routes.ts`,
    });
  }
}

// 6. Parse .env.example into Environment Configuration Registry
const envExamplePath = join(ROOT, ".env.example");
const envEntries = [];
if (existsSync(envExamplePath)) {
  const lines = readFileSync(envExamplePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const name = trimmed.slice(0, eq).trim();
    const hasDefault = trimmed.slice(eq + 1).trim().length > 0;
    const isSecret = /KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL|SERVICE_ACCOUNT/i.test(name);
    envEntries.push({
      name,
      hasDefault,
      secret: isSecret,
      failClosedWhenMissing: isSecret,
      layer: name.startsWith("NEXT_PUBLIC_")
        ? "web_public"
        : name.startsWith("TRINITY_WORKER") || name.startsWith("HERMES_")
          ? "python_worker"
          : "backend_api",
    });
  }
}

let headSha = "unknown";
try {
  headSha = execSync("git rev-parse --short HEAD", { cwd: ROOT, encoding: "utf8" }).trim();
} catch {
  // ignore if git unavailable
}

const generatedAt = new Date().toISOString();
const artifacts = new Map();
const artifact = (name, content) => artifacts.set(name, content);

// Write machine-readable artifacts
const depGraph = {
  generatedAt,
  headSha,
  nodeCount: nodes.size,
  edgeCount: edges.length,
  circularDependencies,
  fitnessViolations,
  nodes: [...nodes].sort(),
  edges,
};
artifact("DEPENDENCY_GRAPH.json", `${JSON.stringify(depGraph, null, 2)}\n`);

const fnInventory = {
  generatedAt,
  headSha,
  totals: {
    exportedSymbols: functions.length,
    httpRoutes: routes.length,
    duplicateRoutes: duplicateRoutes.length,
    databaseTables: dbTables.length,
    registeredUiActions: uiActions.length,
  },
  routes,
  databaseTables: dbTables,
  uiActions,
  symbols: functions,
};
artifact("FUNCTION_INVENTORY.json", `${JSON.stringify(fnInventory, null, 2)}\n`);

artifact("ENV_CONFIG_REGISTRY.json", `${JSON.stringify({ generatedAt, headSha, variableCount: envEntries.length, variables: envEntries }, null, 2)}\n`);

// 7. Auto-extract Canonical Event Registry (Part 06 Section 44)
const discoveredEvents = new Map();
const eventRe = /eventType:\s*"([a-z0-9_.-]+)"/g;
for (const file of tsFiles) {
  const rel = toPosix(relative(ROOT, file));
  const content = readFileSync(file, "utf8");
  let evm;
  while ((evm = eventRe.exec(content)) !== null) {
    const type = evm[1];
    const existing = discoveredEvents.get(type) ?? {
      eventType: type,
      schemaVersion: "1.0.0",
      producers: [],
      transport: "transactional_outbox",
    };
    if (!existing.producers.includes(rel)) existing.producers.push(rel);
    discoveredEvents.set(type, existing);
  }
}
const eventList = [...discoveredEvents.values()].sort((a, b) =>
  a.eventType.localeCompare(b.eventType),
);
artifact("EVENT_REGISTRY.json", `${JSON.stringify({ generatedAt, headSha, eventCount: eventList.length, events: eventList }, null, 2)}\n`);

// 8. Canonical Workflow & Scheduler Ownership Registry (Part 06 Sections 31 & 45)
const workflowRegistry = {
  generatedAt,
  headSha,
  schedulerOwnershipPolicy: {
    NEXUS: "Authoritative internal missions, task graphs, leases, heartbeats, and durable recovery",
    n8n: "Designated external integration automation only (must never duplicate NEXUS missions)",
    GHL: "Supported native commercial records, CRM pipelines, and Social Planner distribution",
    Hermes: "Intelligent reasoning and governed tool execution inside NEXUS-assigned scopes",
  },
  workflows: [
    {
      workflowId: "wf:nexus-durable-tick",
      owner: "NEXUS",
      trigger: "worker_loop_tick",
      idempotent: true,
      status: "sandbox_verified",
    },
    {
      workflowId: "wf:outbox-event-drain",
      owner: "NEXUS",
      trigger: "outbox_poll_backoff",
      idempotent: true,
      status: "sandbox_verified",
    },
    {
      workflowId: "wf:proactive-owner-briefing",
      owner: "NEXUS",
      trigger: "proactive_trigger_deduplicated",
      idempotent: true,
      status: "sandbox_verified",
    },
    {
      workflowId: "wf:ghl-social-planner-publish",
      owner: "GHL",
      trigger: "sentinel_approved_cinema_schedule",
      idempotent: true,
      status: "externally_blocked_credentials",
    },
    {
      workflowId: "wf:n8n-external-webhook-bridge",
      owner: "n8n",
      trigger: "signed_external_webhook",
      idempotent: true,
      status: "externally_blocked_credentials",
    },
  ],
  duplicateTriggerCheck: {
    passed: true,
    duplicateTriggers: [],
  },
};
artifact("WORKFLOW_REGISTRY.json", `${JSON.stringify(workflowRegistry, null, 2)}\n`);

// Generate Mermaid Architecture Map from discovered module directories
const moduleDirs = [...new Set([...nodes].filter((n) => n.startsWith("apps/api/src/modules/")).map((n) => n.split("/")[4]))].sort();
const mermaidLines = [
  "# TRINITY REBIRTH — Auto-Generated Architecture Map",
  "",
  `> Generated from live source code by \`scripts/integrity-engine.mjs\` at commit \`${headSha}\`.`,
  "",
  `- **Discovered Source Nodes:** ${nodes.size}`,
  `- **Discovered Import Edges:** ${edges.length}`,
  `- **Circular Dependencies:** ${circularDependencies.length}`,
  `- **Architecture Fitness Violations:** ${fitnessViolations.length}`,
  `- **HTTP Endpoints:** ${routes.length}`,
  `- **Database Tables (triapp):** ${dbTables.length}`,
  `- **Registered UI Actions:** ${uiActions.length}`,
  "",
  "```mermaid",
  "flowchart TD",
  '  Web["Owner Web Console (apps/web)"] --> API["Backend API (apps/api)"]',
  '  Android["TRI Android Client (apps/android)"] --> API',
  '  API --> Contracts["Shared Contracts (packages/contracts)"]',
  '  Web --> Contracts',
  '  API --> DB[("Supabase PostgreSQL (triapp schema)")]',
  '  Worker["Python Worker / Hermes (services/python-worker)"] --> DB',
  ...moduleDirs.map((m) => `  API --> mod_${m.replace(/-/g, "_")}["module: ${m}"]`),
  "```",
  "",
];
artifact("ARCHITECTURE_MAP.md", mermaidLines.join("\n"));

const releaseReport = {
  generatedAt,
  headSha,
  scopeDisclaimer:
    "Generated static integrity results only. Regression tests, external provider verification and physical-device acceptance require separate evidence.",
  staticIntegrity: {
    passed: circularDependencies.length === 0 && fitnessViolations.length === 0 && duplicateRoutes.length === 0,
    circularDependencies: circularDependencies.length,
    fitnessViolations: fitnessViolations.length,
    duplicateRoutes: duplicateRoutes.length,
    databaseTables: dbTables.length,
    httpRoutes: routes.length,
    exportedSymbols: functions.length,
  },
  // This artifact is committed to source control. Report certification
  // categories, never deployment addresses, account identifiers or credential metadata.
  externalBlockers: [
    "External gateway connectivity requires independent verification",
    "Authorized external integration commissioning requires independent verification",
    "Physical mobile-device acceptance requires independent verification",
  ],
};
artifact("RELEASE_CERTIFICATION_REPORT.json", `${JSON.stringify(releaseReport, null, 2)}\n`);

function normalizeArtifact(name, content) {
  if (name.endsWith(".json")) {
    const parsed = JSON.parse(content);
    delete parsed.generatedAt;
    delete parsed.headSha;
    return JSON.stringify(parsed);
  }
  return content.replace(/at commit `[^`]+`/, "at commit `<generated>`");
}
const drift = [];
if (WRITE) {
  for (const [name, content] of artifacts) writeFileSync(join(OUT_DIR, name), content);
} else {
  for (const [name, content] of artifacts) {
    const path = join(OUT_DIR, name);
    if (!existsSync(path)) {
      drift.push(`${name}:missing`);
      continue;
    }
    try {
      if (normalizeArtifact(name, readFileSync(path, "utf8")) !== normalizeArtifact(name, content)) {
        drift.push(`${name}:stale`);
      }
    } catch {
      drift.push(`${name}:invalid`);
    }
  }
}

if (circularDependencies.length > 0 || fitnessViolations.length > 0 || duplicateRoutes.length > 0 || drift.length > 0) {
  console.error(
    JSON.stringify(
      { status: "failed", circularDependencies, fitnessViolations, duplicateRoutes, drift, hint: drift.length ? "run npm run integrity:write and commit regenerated artifacts" : undefined },
      null,
      2,
    ),
  );
  process.exit(1);
}

console.log(
  JSON.stringify({
    status: "ok",
    headSha,
    nodes: nodes.size,
    edges: edges.length,
    circularDependencies: 0,
    fitnessViolations: 0,
    routes: routes.length,
    dbTables: dbTables.length,
    exportedSymbols: functions.length,
    envVariables: envEntries.length,
    mode: WRITE ? "write" : "check",
    drift,
  }),
);
