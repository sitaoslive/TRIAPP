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
  it("references only existing registries", () => {
    for (const p of rule.registries) expect(existsSync(join(root, p)), p).toBe(true);
    expect(rule.report_items).toBe(14);
    expect(rule.evidence_levels).toHaveLength(5);
  });
});
