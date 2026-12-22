#!/usr/bin/env node
/**
 * D-023: parse-based Render blueprint validation (YAML structure + schema
 * checks), replacing substring matching. A syntactically broken or
 * semantically wrong blueprint fails here.
 * Usage: node scripts/validate-render-blueprint.mjs [--root <dir>] [--file <path>]
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseYamlLite } from "./lib/yaml-lite.mjs";

const args = process.argv.slice(2);
const argVal = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const root = resolve(argVal("--root") ?? process.cwd());
const file = argVal("--file") ? resolve(argVal("--file")) : resolve(root, "render.yaml");

const violations = [];
let blueprint;
try {
  blueprint = parseYamlLite(readFileSync(file, "utf8"));
} catch (err) {
  console.error(JSON.stringify({ status: "failed", violations: [String(err.message ?? err)] }));
  process.exit(1);
}
if (!blueprint || typeof blueprint !== "object" || Array.isArray(blueprint)) {
  violations.push("blueprint root must be a mapping");
}
const services = blueprint?.services;
if (!Array.isArray(services) || services.length === 0) violations.push("services must be a non-empty list");

// Minimal staging footprint (2026-12-22): ONE free staging API service.
// Web/worker/cron were paid Starter services contradicting the
// Contabo-primary / Render-workflows-only architecture; they return only
// via a later owner-approved layer, never by blueprint drift.
const expected = {
  "trinity-api-staging": { type: "web", healthCheckPath: "/health/live", plan: "free" },
};
const SECRET_VALUE_RE =
  /(sk_live_|sk-(?:proj-)?[A-Za-z0-9_-]{24,}|ghp_[A-Za-z0-9]{20,}|eyJhbGciOiJIUzI1NiIs|postgres(?:ql)?:\/\/[^/\s]+:[^@\s]+@)/;

const checkEnvVars = (list, where) => {
  if (list === undefined) return;
  if (!Array.isArray(list)) {
    violations.push(`${where}: envVars must be a list`);
    return;
  }
  const seen = new Set();
  for (const entry of list) {
    if (!entry || typeof entry !== "object") {
      violations.push(`${where}: envVar entry must be a mapping`);
      continue;
    }
    if (entry.fromGroup !== undefined) {
      const groups = (blueprint.envVarGroups ?? []).map((g) => g.name);
      if (!groups.includes(entry.fromGroup)) {
        violations.push(`${where}: fromGroup "${entry.fromGroup}" is not a declared envVarGroup`);
      }
      continue;
    }
    if (!entry.key || typeof entry.key !== "string") {
      violations.push(`${where}: envVar entry missing string key`);
      continue;
    }
    if (seen.has(entry.key)) violations.push(`${where}: duplicate env key ${entry.key}`);
    seen.add(entry.key);
    const hasValue = entry.value !== undefined && entry.value !== null;
    if (!hasValue && entry.sync !== false) {
      violations.push(`${where}: ${entry.key} needs a value or sync: false`);
    }
    if (hasValue && SECRET_VALUE_RE.test(String(entry.value))) {
      violations.push(`${where}: ${entry.key} value looks like a hardcoded secret`);
    }
    if (/n8n/i.test(entry.key)) violations.push(`${where}: n8n runtime key forbidden: ${entry.key}`);
  }
};

for (const group of blueprint?.envVarGroups ?? []) {
  if (!group.name) violations.push("envVarGroup missing name");
  checkEnvVars(group.envVars, `group:${group.name}`);
}

const byName = new Map((services ?? []).map((s) => [s?.name, s]));
for (const [name, spec] of Object.entries(expected)) {
  const svc = byName.get(name);
  if (!svc) {
    violations.push(`missing required service ${name}`);
    continue;
  }
  if (svc.type !== spec.type) violations.push(`${name}: type must be ${spec.type}, got ${svc.type}`);
  if (!svc.runtime) violations.push(`${name}: runtime is required`);
  if (!svc.buildCommand) violations.push(`${name}: buildCommand is required`);
  if (!svc.startCommand) violations.push(`${name}: startCommand is required`);
  if (svc.autoDeploy !== false && svc.type !== "cron") {
    violations.push(`${name}: autoDeploy must be false (no unauthorized production deploy)`);
  }
  if (spec.plan && svc.plan !== spec.plan) {
    violations.push(`${name}: plan must be ${spec.plan} (minimal staging), got ${svc.plan}`);
  }
  if (spec.healthCheckPath && svc.healthCheckPath !== spec.healthCheckPath) {
    violations.push(`${name}: healthCheckPath must be ${spec.healthCheckPath}`);
  }
  if (svc.type === "cron" && !/^(\S+\s+){4}\S+$/.test(String(svc.schedule ?? ""))) {
    violations.push(`${name}: cron schedule must be a 5-field expression`);
  }
  if (/n8n/i.test(String(svc.startCommand ?? "")) || /n8n/i.test(String(svc.buildCommand ?? ""))) {
    violations.push(`${name}: n8n runtime dependency forbidden`);
  }
  checkEnvVars(svc.envVars, `service:${name}`);
}
for (const svc of services ?? []) {
  if (!expected[svc?.name]) violations.push(`unexpected service in blueprint: ${svc?.name}`);
}

for (const group of blueprint?.envVarGroups ?? []) {
  for (const entry of group.envVars ?? []) {
    if (entry.key && entry.key !== "APP_VERSION" && entry.value !== undefined && entry.value !== null) {
      violations.push(`group:${group.name}: ${entry.key} must be sync: false (names only) so blueprint sync never overwrites owner-stored values`);
    }
  }
}
const coreKeys = new Set(
  (blueprint?.envVarGroups ?? []).flatMap((g) => (g.envVars ?? []).map((e) => e.key)),
);
for (const key of ["DATABASE_URL", "TRINITY_AUTH_TOKEN_SECRET", "INTERNAL_WORKER_SECRET", "TRINITY_OWNER_PASSWORD_HASH", "TRINITY_CORS_ALLOWED_ORIGINS"]) {
  if (!coreKeys.has(key)) violations.push(`core env group missing ${key}`);
}

if (violations.length > 0) {
  console.error(JSON.stringify({ status: "failed", violations }, null, 2));
  process.exit(1);
}
console.log(
  JSON.stringify({
    status: "ok",
    blueprint: "render.yaml",
    servicesVerified: Object.keys(expected).length,
    parsed: true,
    zeroN8nDependencies: true,
    secretHygienePassed: true,
  }),
);
