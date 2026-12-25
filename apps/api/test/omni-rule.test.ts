import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..", "..");
const rule = JSON.parse(
  readFileSync(join(root, "docs/enterprise/trinity-omni-rule.json"), "utf8"),
);

describe("TRINITY OMNI rule invariants", () => {
  it("locks TO START certification before traffic", () => {
    expect(rule.priority_lock.first).toBe("TRINITY_TO_START_CERTIFICATION");
    expect(rule.priority_lock.traffic_before_certification).toBe(false);
    expect(rule.priority_lock.posts_until_certified).toBe("MAP_ONLY");
    expect(rule.priority_lock.validation_gate).toBe(92);
    expect(rule.priority_lock.flagship_gate).toBe(95);
  });
  it("forbids duplicate engines and simulated revenue", () => {
    expect(rule.no_duplicate_engines).toBe(true);
    expect(rule.simulated_revenue_is_revenue).toBe(false);
    expect(rule.objective.guaranteed).toBe(false);
    expect(rule.producer_equals_scorer_forbidden).toBe(true);
  });
  it("preserves owner gates and spend cap", () => {
    expect(rule.spend_cap_usd_per_day_prepaid).toBe(5);
    expect(rule.auto_top_up).toBe(false);
    expect(rule.owner_gates).toContain("production_go");
    expect(rule.owner_gates).toContain("c1_secret_rotation");
  });
  it("hard rules: no unauthorized spend, merge, completion or release", () => {
    const hr = rule.hard_rules;
    expect(hr.unauthorized_spending_forbidden).toBe(true);
    expect(hr.production_financial_transactions_require_owner_authorization).toBe(true);
    expect(hr.merge_without_regression_testing_forbidden).toBe(true);
    expect(hr.merge_requires_ci_green_exact_head).toBe(true);
    expect(hr.feature_complete_without_execution_evidence_forbidden).toBe(true);
    expect(hr.production_release_with_critical_blockers_forbidden).toBe(true);
    expect(hr.critical_blocker_severities).toContain("P0");
    expect(hr.skipped_or_blocked_is_passed).toBe(false);
    expect(hr.plan_is_completion).toBe(false);
  });
  it("capability complete requires connected/executable/controlled/persistent/verified", () => {
    expect(rule.hard_rules.capability_complete_requires).toEqual(
      expect.arrayContaining([
        "connected",
        "genuinely_executable",
        "financially_controlled",
        "persistent",
        "independently_verified",
      ]),
    );
    expect(rule.hard_rules.execution_evidence_required).toEqual(
      expect.arrayContaining([
        "command_or_action",
        "environment",
        "exact_head_or_version",
        "result",
        "timestamp",
        "independent_verifier",
      ]),
    );
  });
  it("references only existing registries", () => {
    for (const p of rule.registries) expect(existsSync(join(root, p)), p).toBe(true);
    expect(rule.report_items).toBe(14);
    expect(rule.evidence_levels).toHaveLength(5);
  });
});
