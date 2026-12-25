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
// Hard rules (Dani, 2026-12-25): no unauthorized spending/production
// financial transactions; no merge without regression testing; no feature
// complete without execution evidence; no production release with critical
// blockers. Capability complete = connected + genuinely executable +
// financially controlled + persistent + independently verified.
const hr = rule.hard_rules ?? {};
eq("hard_rules.unauthorized_spending_forbidden", hr.unauthorized_spending_forbidden, true);
eq("hard_rules.production_financial_transactions_require_owner_authorization", hr.production_financial_transactions_require_owner_authorization, true);
eq("hard_rules.merge_without_regression_testing_forbidden", hr.merge_without_regression_testing_forbidden, true);
eq("hard_rules.merge_requires_ci_green_exact_head", hr.merge_requires_ci_green_exact_head, true);
eq("hard_rules.feature_complete_without_execution_evidence_forbidden", hr.feature_complete_without_execution_evidence_forbidden, true);
eq("hard_rules.production_release_with_critical_blockers_forbidden", hr.production_release_with_critical_blockers_forbidden, true);
eq("hard_rules.skipped_or_blocked_is_passed", hr.skipped_or_blocked_is_passed, false);
eq("hard_rules.plan_is_completion", hr.plan_is_completion, false);
if (!(hr.critical_blocker_severities ?? []).includes("P0")) fail.push("hard_rules.critical_blocker_severities missing P0");
for (const c of ["connected", "genuinely_executable", "financially_controlled", "persistent", "independently_verified"])
  if (!(hr.capability_complete_requires ?? []).includes(c)) fail.push(`hard_rules.capability_complete_requires missing ${c}`);
for (const e of ["command_or_action", "environment", "exact_head_or_version", "result", "timestamp", "independent_verifier"])
  if (!(hr.execution_evidence_required ?? []).includes(e)) fail.push(`hard_rules.execution_evidence_required missing ${e}`);

if (fail.length) { console.error("OMNI RULE VIOLATIONS:\n" + fail.join("\n")); process.exit(1); }
console.log("omni-rule-verify: OK (invariants + registries present)");
