import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseYamlLite } from "./lib/yaml-lite.mjs";

const REPO_ROOT = resolve(process.cwd());
const IGNORED_DIRS = new Set(["node_modules", "dist", ".git", "coverage", ".venv", "__pycache__", ".pytest_cache", ".next"]);

const SECRET_PATTERNS = [
  { name: "AWS access key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Slack token", regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: "Google API key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "Supabase secret key", regex: /\bsb_secret_[A-Za-z0-9_-]{16,}\b/ },
  { name: "Telegram bot token", regex: /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/ },
  { name: "JWT", regex: /\beyJhbGciOi[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { name: "Postgres URL with password", regex: /postgres(?:ql)?:\/\/[^/\s:'"]+:[^@\s'"]+@/ },
  { name: "Stripe restricted/test key", regex: /\b(?:rk|sk)_(?:live|test)_[A-Za-z0-9]{16,}\b/ },
  { name: "Stripe live key", regex: /\bsk_live_[A-Za-z0-9]{16,}\b/ },
  { name: "OpenAI key", regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/ },
  { name: "GitHub token", regex: /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/ },
  { name: "Private key header", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

const PROD_PLACEHOLDER_PATTERNS = [
  { name: "Production TODO/FIXME", regex: /\b(?:TODO|FIXME|XXX)\b/ },
  { name: "Placeholder/Stub marker", regex: /\b(?:PLACEHOLDER_PROD|MOCK_SUCCESS|FAKE_RESPONSE)\b/ },
  { name: "TypeScript suppression", regex: /@ts-(?:ignore|nocheck)/ },
  { name: "Explicit any type", regex: /:\s*any\b/ },
];

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full, files);
    } else if (/(?:\.(?:ts|tsx|js|mjs|cjs|json|sql|yml|yaml|md|py|kt|kts|xml)|(?:^|\/)\.env\.example|docker-compose\.ya?ml)$/.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

const violations = [];
for (const file of walk(REPO_ROOT)) {
  const rel = relative(REPO_ROOT, file).replace(/\\/g, "/");
  if (rel === "scripts/ci-guards.mjs" || rel === "package-lock.json") {
    continue;
  }
  const content = readFileSync(file, "utf8");
  const lines = content.split(/\r?\n/);

  const isProdSrc = /^(?:apps|packages|services)\/[^/]+\/(?:src|app\/src)\//.test(rel);

  lines.forEach((line, idx) => {
    const isTestFile = /(?:^|\/)(?:test|tests)\//.test(rel) || /\.test\./.test(rel);
    for (const rule of SECRET_PATTERNS) {
      // Fixture connection strings/JWTs in tests are synthetic; real-shaped
      // provider keys are still flagged everywhere.
      if (isTestFile && (rule.name === "Postgres URL with password" || rule.name === "JWT")) continue;
      if (rule.regex.test(line)) {
        violations.push(`${rel}:${idx + 1} [SECRET] ${rule.name}`);
      }
    }
    if (isProdSrc) {
      for (const rule of PROD_PLACEHOLDER_PATTERNS) {
        if (rule.regex.test(line)) {
          violations.push(`${rel}:${idx + 1} [CONSTITUTION] ${rule.name}`);
        }
      }
    }
  });
}

// D-023: render.yaml must parse as YAML, not merely contain substrings.
try {
  parseYamlLite(readFileSync(join(REPO_ROOT, "render.yaml"), "utf8"));
} catch (err) {
  violations.push(`render.yaml [YAML] ${err instanceof Error ? err.message : String(err)}`);
}


// Architecture governance: blueprint conformance registry must stay honest.
// Merged lanes are "retain" (never stale external-lane labels), walled
// businesses (Atomé/LEX/personal) never appear as native paths, area ids
// are unique. Mirrors packages/contracts architecture-governance schema.
try {
  const registry = JSON.parse(
    readFileSync(join(REPO_ROOT, "docs/enterprise/blueprint-conformance.json"), "utf8"),
  );
  const allowed = new Set(["retain", "partial", "register-only", "missing"]);
  const walled = ["atome", "lex", "personal"];
  for (const ex of walled) {
    if (!registry.excluded?.includes(ex)) {
      violations.push(`blueprint-conformance.json [ARCHITECTURE] excluded list missing ${ex}`);
    }
  }
  const seenAreas = new Set();
  for (const area of registry.areas ?? []) {
    if (seenAreas.has(area.id)) {
      violations.push(`blueprint-conformance.json [ARCHITECTURE] duplicate area ${area.id}`);
    }
    seenAreas.add(area.id);
    if (!allowed.has(area.disposition)) {
      violations.push(`blueprint-conformance.json [ARCHITECTURE] ${area.id}: stale disposition ${area.disposition}`);
    }
    if (!area.nativePaths?.length) {
      violations.push(`blueprint-conformance.json [ARCHITECTURE] ${area.id}: no native paths`);
    }
    for (const nativePath of area.nativePaths ?? []) {
      const segments = nativePath.toLowerCase().split(/[^a-z0-9]+/);
      if (segments.some((segment) => walled.includes(segment))) {
        violations.push(`blueprint-conformance.json [ARCHITECTURE] ${area.id}: walled business path ${nativePath}`);
      }
    }
  }
} catch (err) {
  violations.push(`blueprint-conformance.json [ARCHITECTURE] ${err instanceof Error ? err.message : String(err)}`);
}

if (violations.length > 0) {
  console.error("CI guard violations detected:");
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(JSON.stringify({ status: "ok", message: "Zero secret, placeholder, or strict-typing guard violations" }));
