#!/usr/bin/env node
/**
 * High-confidence secret scan over git-tracked files (Layer 5 quality
 * gates, 2026-12-22). Complements scripts/ci-guards.mjs, which walks the
 * working tree over a fixed extension list; this gate scans exactly what
 * would be pushed (git ls-files, every extension) and adds patterns
 * ci-guards does not cover: generic credential-bearing URLs for
 * mysql/mongodb/redis/amqp, Anthropic/npm/PyPI tokens, AWS session keys,
 * and additional private-key header variants. Findings report file, line
 * and pattern name only — never the matched value.
 *
 * Placeholder values (example/changeme/your-/<...>/ ${...} /pass/test
 * fixtures) are suppressed so .env.example and synthetic test fixtures
 * stay clean; a real-shaped provider token is flagged everywhere.
 *
 * Usage:
 *   node scripts/secret-scan.mjs            scan tracked files
 *   node scripts/secret-scan.mjs --self-test  synthetic-fixture self-test
 *     (fixtures are assembled from fragments at runtime; no real-looking
 *     secret is ever committed to this repository)
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PATTERNS = [
  { name: "Private key header", regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { name: "AWS access key id", regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "GitHub token", regex: /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/ },
  { name: "Stripe secret key", regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/ },
  { name: "Slack token", regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: "Google API key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "Anthropic API key", regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  { name: "OpenAI API key", regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/ },
  { name: "npm token", regex: /\bnpm_[A-Za-z0-9]{30,}\b/ },
  { name: "PyPI token", regex: /\bpypi-[A-Za-z0-9_-]{20,}\b/ },
  { name: "Supabase secret key", regex: /\bsb_secret_[A-Za-z0-9_-]{16,}\b/ },
  { name: "Telegram bot token", regex: /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/ },
  { name: "JWT", regex: /\beyJhbGciOi[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  {
    name: "Credential-bearing URL",
    regex: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^/\s:'"]+:([^@\s'"]+)@/,
    passwordGroup: 1,
  },
];

// Token placeholders only: deliberately excludes "test" so Stripe test-mode
// keys (sk_test_...) are still flagged, matching ci-guards.
const TOKEN_PLACEHOLDER = /example|placeholder|changeme|your[-_]|xxx|<[^>]*>|\$\{|redacted|fake|dummy/i;
// URL passwords in fixtures/docs are commonly pass/password/test/staging.
const PASSWORD_PLACEHOLDER = /example|placeholder|changeme|your[-_]|xxx|<[^>]*>|\$\{|redacted|fake|dummy|^pass(word)?$|test|staging|localhost/i;

// Mirrors ci-guards: synthetic connection strings/JWTs in test fixtures are
// exempt; real-shaped provider tokens are flagged in tests too.
const TEST_EXEMPT = new Set(["Credential-bearing URL", "JWT"]);

export function scanText(text, isTestFile = false) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, idx) => {
    for (const rule of PATTERNS) {
      if (isTestFile && TEST_EXEMPT.has(rule.name)) continue;
      const match = rule.regex.exec(line);
      if (!match) continue;
      const candidate = rule.passwordGroup ? match[rule.passwordGroup] : match[0];
      const placeholder = rule.passwordGroup ? PASSWORD_PLACEHOLDER : TOKEN_PLACEHOLDER;
      if (placeholder.test(candidate)) continue;
      findings.push({ line: idx + 1, pattern: rule.name });
    }
  });
  return findings;
}

function selfTest() {
  // Assembled from fragments so no contiguous real-looking secret exists
  // in this source file (ci-guards scans it too).
  const j = (...parts) => parts.join("");
  const mustFlag = [
    j("-----BEGIN ", "RSA PRIVATE", " KEY-----"),
    j("AKIA", "IOSFODNN7EXAMPLE1".slice(0, 16).replace("EXAMPLE", "ZZZZZZZ")),
    j("ghp", "_", "A".repeat(36)),
    j("sk", "_live_", "B".repeat(24)),
    j("sk-ant-", "C".repeat(24)),
    j("npm", "_", "D".repeat(36)),
    j("postgres://svc:", "Xq9", "wZ2eR8tY5uI@", "db.internal:5432/app"),
    j("mongodb+srv://svc:", "Mn8", "bV6cX4zL1k@", "cluster.internal/app"),
    j("redis://default:", "P0o", "9iU8yT7rE@", "cache.internal:6379"),
  ];
  const mustPass = [
    j("DATABASE_URL=postgres://user:", "password", "@localhost:5432/triapp"),
    "DATABASE_URL=<set-in-secret-manager>",
    "apiKey: process.env.PROVIDER_API_KEY",
    j("postgres://user:", "pass", "@localhost:3306/db"),
  ];
  let failures = 0;
  for (const fixture of mustFlag) {
    if (scanText(fixture).length === 0) {
      console.error(`self-test FAIL: pattern not detected for fixture class ${fixture.slice(0, 12)}...`);
      failures += 1;
    }
  }
  for (const fixture of mustPass) {
    if (scanText(fixture).length !== 0) {
      console.error(`self-test FAIL: placeholder flagged: ${fixture.slice(0, 40)}`);
      failures += 1;
    }
  }
  console.log(JSON.stringify({ status: failures === 0 ? "ok" : "fail", check: "secret-scan-self-test", flagged: mustFlag.length, placeholdersPassed: mustPass.length }));
  process.exit(failures === 0 ? 0 : 1);
}

if (process.argv.includes("--self-test")) {
  selfTest();
} else {
  const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean)
    // The lockfile contains only public integrity hashes; the SBOM mirrors
    // them. Both are generated metadata, excluded like ci-guards does.
    .filter((f) => f !== "package-lock.json" && f !== "docs/security/sbom.cdx.json" && f !== "scripts/secret-scan.mjs");
  const violations = [];
  let scanned = 0;
  for (const file of tracked) {
    let content;
    try {
      content = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (content.includes("\0")) continue; // binary
    scanned += 1;
    const isTestFile = /(?:^|\/)(?:test|tests)\//.test(file) || /\.test\./.test(file);
    for (const finding of scanText(content, isTestFile)) {
      violations.push(`${file}:${finding.line} [SECRET] ${finding.pattern}`);
    }
  }
  if (violations.length > 0) {
    console.error("Secret scan violations detected (values withheld):");
    for (const v of violations) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log(JSON.stringify({ status: "ok", check: "secret-scan", trackedFilesScanned: scanned, violations: 0 }));
}
