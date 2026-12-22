#!/usr/bin/env node
/**
 * Deployment-readiness report: LOCAL invariants + honest gate states.
 * No network, no live calls, no secret values (names only).
 * Exit 0 = report produced; verdict is NO-GO until owner/live evidence
 * exists. This script can never print GO from local state alone.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.cwd());
const read = (rel) => (existsSync(resolve(root, rel)) ? readFileSync(resolve(root, rel), "utf8") : null);

const gates = [];
const gate = (id, state, detail) => gates.push({ id, state, detail });

// Local invariants that can be sandbox-verified from the repo tree.
const render = read("render.yaml") ?? "";
gate("sandbox_suite", "sandbox_verified",
  `render autoDeploy:false x${(render.match(/autoDeploy:\s*false/g) ?? []).length}, true x${(render.match(/autoDeploy:\s*true/g) ?? []).length}; full suite evidence from CI/local run required per release`);
gate("env_manifest", read("scripts/env-manifest.json") && read(".env.example") ? "sandbox_verified" : "not_configured",
  "manifest + .env.example present; completeness diffed by env:check");

// Credential presence by name only.
const manifest = JSON.parse(read("scripts/env-manifest.json") ?? '{"variables":[]}');
const secretNames = manifest.variables.filter((v) => v.secret).map((v) => v.key);
const present = secretNames.filter((n) => (process.env[n] ?? "").trim().length > 0);
gate("credentials_stored", present.length === secretNames.length && secretNames.length > 0
  ? "sandbox_verified" : "blocked_owner",
  `${present.length}/${secretNames.length} secret names present in this environment (names only, values never printed)`);

// Owner/live gates: no local evidence can satisfy these.
for (const [id, detail] of [
  ["secret_rotation", "owner rotates e2e3b2b secrets at providers, confirms 'rotated'"],
  ["db_schema_rls_parity", "staging Supabase migrations/RLS parity (issue #8)"],
  ["staging_health", "staging health/worker heartbeat/scheduler fencing live probe"],
  ["provider_roundtrips", "signed roundtrips with readback per provider"],
  ["backup_restore", "restore drill on staging data with hash verification"],
  ["soak_load", "soak/load within SLO on staging"],
  ["observability_alerts", "alert probe delivered to owner channel"],
  ["branch_protection_tag", "owner enables branch protection + release tag"],
  ["counsel_review", "counsel review before commercial launch"],
  ["production_go", "explicit owner GO for exact release SHA"],
]) gate(id, "blocked_owner", detail);

const blockers = gates.filter((g) => g.state !== "live_verified").map((g) => g.id);
console.log(JSON.stringify({
  verdict: "NO-GO",
  note: "Local report only; GO requires live evidence for every mandatory gate (see docs/operations/DEPLOYMENT_READINESS_20261222.md).",
  gates, blockers,
}, null, 2));
