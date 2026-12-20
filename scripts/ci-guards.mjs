import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const REPO_ROOT = resolve(process.cwd());
const IGNORED_DIRS = new Set(["node_modules", "dist", ".git", "coverage", ".venv", "__pycache__", ".pytest_cache", ".next"]);

const SECRET_PATTERNS = [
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
    for (const rule of SECRET_PATTERNS) {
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

if (violations.length > 0) {
  console.error("CI guard violations detected:");
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(JSON.stringify({ status: "ok", message: "Zero secret, placeholder, or strict-typing guard violations" }));
