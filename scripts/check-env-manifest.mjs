#!/usr/bin/env node
/**
 * D-012/A-015: scripts/env-manifest.json is the single source of truth for
 * environment variables. This checker fails on any drift between the
 * manifest, .env.example, render.yaml (parsed, not substring-matched) and
 * the API zod schema keys in apps/api/src/config/env.ts. Also enforces:
 * required-in-production keys exist in Render, secrets in Render use
 * sync:false (never a committed value), reserved-unused keys are not
 * provisioned in Render, and APP_VERSION matches package.json (D-015).
 * Usage: node scripts/check-env-manifest.mjs [--root <dir>]
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { parseYamlLite } from "./lib/yaml-lite.mjs";

const rootArg = process.argv.indexOf("--root");
const root = resolve(rootArg >= 0 ? process.argv[rootArg + 1] : process.cwd());
const read = (rel) => readFileSync(resolve(root, rel), "utf8");
const violations = [];

const manifest = JSON.parse(read("scripts/env-manifest.json"));
const vars = manifest.variables;
const byKey = new Map(vars.map((v) => [v.key, v]));
if (byKey.size !== vars.length) violations.push("manifest has duplicate keys");

const envExampleKeys = new Set(
  [...read(".env.example").matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]),
);
const envTsKeys = new Set(
  [...read("apps/api/src/config/env.ts").matchAll(/^\s{4}([A-Z][A-Z0-9_]*):/gm)].map((m) => m[1]),
);

let blueprint;
try {
  blueprint = parseYamlLite(read("render.yaml"));
} catch (err) {
  console.error(JSON.stringify({ status: "failed", violations: [String(err.message ?? err)] }));
  process.exit(1);
}
const renderEntries = [];
const collectEnvVars = (list, where) => {
  for (const entry of list ?? []) {
    if (entry && typeof entry === "object" && entry.key) {
      renderEntries.push({ ...entry, where });
    }
  }
};
for (const group of blueprint.envVarGroups ?? []) collectEnvVars(group.envVars, `group:${group.name}`);
for (const svc of blueprint.services ?? []) collectEnvVars(svc.envVars, `service:${svc.name}`);
const renderKeys = new Set(renderEntries.map((e) => e.key));

for (const v of vars) {
  const checks = [
    ["inEnvExample", envExampleKeys.has(v.key), ".env.example"],
    ["inRenderYaml", renderKeys.has(v.key), "render.yaml"],
    ["inApiEnvSchema", envTsKeys.has(v.key), "env.ts"],
  ];
  for (const [flag, actual, where] of checks) {
    if (Boolean(v[flag]) !== actual) {
      violations.push(`${v.key}: manifest ${flag}=${v[flag]} but ${where} presence=${actual}`);
    }
  }
  if (v.requiredInProduction && !renderKeys.has(v.key)) {
    violations.push(`${v.key}: required in production but missing from render.yaml`);
  }
  if (v.status === "reserved-unused" && renderKeys.has(v.key)) {
    violations.push(`${v.key}: reserved-unused must not be provisioned in render.yaml`);
  }
}
for (const key of [...envExampleKeys, ...renderKeys, ...envTsKeys]) {
  if (!byKey.has(key)) violations.push(`${key}: present in config files but absent from manifest`);
}
for (const entry of renderEntries) {
  const v = byKey.get(entry.key);
  if (v?.secret && entry.value !== undefined) {
    violations.push(`${entry.key} (${entry.where}): secret must use sync:false, not a committed value`);
  }
  if (v?.secret && entry.sync !== false && entry.value === undefined) {
    violations.push(`${entry.key} (${entry.where}): secret entry must declare sync: false`);
  }
}

// Source-code env reads must be declared too (script/test/mobile scopes
// included). Platform-provided names and the secret-scan fixture literal are
// explicit exceptions, never a blanket prefix allowlist.
const PLATFORM_ENV = new Set(["HOME", "PATH"]);
const scanRoots = ["apps", "packages", "scripts", "services"];
const sourceExts = new Set([".ts", ".tsx", ".js", ".mjs", ".py"]);
const skipDirs = new Set(["node_modules", "dist", ".next", "coverage", "__pycache__"]);
const walk = (dir, out = []) => {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (skipDirs.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (sourceExts.has(extname(full))) out.push(full);
  }
  return out;
};
for (const scanRoot of scanRoots) {
  for (const file of walk(resolve(root, scanRoot))) {
    const rel = relative(root, file).replace(/\\/g, "/");
    const text = readFileSync(file, "utf8");
    const found = new Set([
      ...[...text.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]),
      ...[...text.matchAll(/process\.env\[["']([A-Z][A-Z0-9_]*)["']\]/g)].map((m) => m[1]),
      ...[...text.matchAll(/os\.(?:environ\[|getenv\()["']([A-Z][A-Z0-9_]*)["']/g)].map((m) => m[1]),
    ]);
    for (const key of found) {
      if (PLATFORM_ENV.has(key)) continue;
      if (rel === "scripts/secret-scan.mjs" && key === "PROVIDER_API_KEY") continue;
      if (!byKey.has(key)) {
        violations.push(`${key}: read in ${rel} but absent from manifest`);
      }
    }
  }
}

// D-015: version consistency package.json == .env.example APP_VERSION == render APP_VERSION.
const pkgVersion = JSON.parse(read("package.json")).version;
const exampleVersion = /^APP_VERSION=(.+)$/m.exec(read(".env.example"))?.[1]?.trim();
const renderVersion = renderEntries.find((e) => e.key === "APP_VERSION")?.value;
if (exampleVersion !== pkgVersion) {
  violations.push(`APP_VERSION drift: package.json=${pkgVersion} .env.example=${exampleVersion}`);
}
if (String(renderVersion) !== pkgVersion) {
  violations.push(`APP_VERSION drift: package.json=${pkgVersion} render.yaml=${renderVersion}`);
}

if (violations.length > 0) {
  console.error(JSON.stringify({ status: "failed", violations }, null, 2));
  process.exit(1);
}
console.log(
  JSON.stringify({
    status: "ok",
    manifestVariables: vars.length,
    requiredInProduction: vars.filter((v) => v.requiredInProduction).map((v) => v.key),
    commissionRequired: vars.filter((v) => v.commissionGroup).length,
    reservedUnused: vars.filter((v) => v.status === "reserved-unused").length,
    version: pkgVersion,
  }),
);
