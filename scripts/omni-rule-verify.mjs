#!/usr/bin/env node
// Verifies the TRINITY OMNI rule invariants. Read-only; exits 1 on violation.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const rule = JSON.parse(readFileSync(join(root, "docs/enterprise/trinity-omni-rule.json"), "utf8"));
const fail = [];
const eq = (name, actual, expected) => { if (actual !== expected) fail.push(`${name}: ${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`); };

eq("objective.guaranteed", rule.objective.guaranteed, false);
eq("objective.metric", rule.objective.metric, "verified_monthly_profit_usd");
eq("no_duplicate_engines", rule.no_duplicate_engines, true);
eq("priority_lock.traffic_before_certification", rule.priority_lock.traffic_before_certification, false);
eq("priority_lock.posts_until_certified", rule.priority_lock.posts_until_certified, "MAP_ONLY");
eq("simulated_revenue_is_revenue", rule.simulated_revenue_is_revenue, false);
eq("producer_equals_scorer_forbidden", rule.producer_equals_scorer_forbidden, true);
eq("spend_cap_usd_per_day_prepaid", rule.spend_cap_usd_per_day_prepaid, 5);
eq("auto_top_up", rule.auto_top_up, false);
eq("report_items", rule.report_items, 14);
eq("evidence_levels.length", rule.evidence_levels.length, 5);
for (const gate of ["production_go", "c1_secret_rotation", "publish_send_non_exact_batch"])
  if (!rule.owner_gates.includes(gate)) fail.push(`owner_gates missing ${gate}`);
for (const p of rule.registries)
  if (!existsSync(join(root, p))) fail.push(`registry missing: ${p}`);
if (!existsSync(join(root, "docs/enterprise/TRINITY_OMNI_RULE.md"))) fail.push("rule doc missing");

if (fail.length) { console.error("OMNI RULE VIOLATIONS:\n" + fail.join("\n")); process.exit(1); }
console.log("omni-rule-verify: OK (invariants + registries present)");
