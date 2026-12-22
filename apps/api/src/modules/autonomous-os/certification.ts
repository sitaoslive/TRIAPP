/** 7-level certification (§23), P0/P1 blockers (§22), implementation order 01-07 (§24). */
export const CERTIFICATION_LEVELS = [
  { level: 1, name: "specified", requires: "requirements and acceptance criteria exist" },
  { level: 2, name: "code_observed", requires: "actual implementation exists in source" },
  { level: 3, name: "integrated", requires: "dependencies, APIs, database and UI connected" },
  { level: 4, name: "sandbox_verified", requires: "reproducible functional and failure tests pass" },
  { level: 5, name: "live_verified", requires: "actual providers and production-like environments work" },
  { level: 6, name: "revenue_verified", requires: "real payment, delivery and financial evidence exist" },
  { level: 7, name: "autonomy_certified", requires: "repeated unattended execution, recovery and optimization demonstrated" },
] as const;
export const CERTIFICATION_COVERAGE = [
  "implementation","imports","dependency_wiring","api_contracts","db_migrations","rls",
  "authentication","authorization","frontend_connectivity","android_connectivity",
  "provider_credentials","error_handling","retry_behavior","concurrency",
  "duplicate_prevention","cost_control","security","recovery","actual_output",
] as const;
export interface LevelEvidence { level: number; evidenceRef: string;
  kind: "document" | "source" | "sandbox_test" | "live_provider" | "real_payment" | "unattended_run" }
const KIND_FOR_LEVEL: Record<number, LevelEvidence["kind"][]> = {
  1: ["document"], 2: ["source"], 3: ["source", "sandbox_test"],
  4: ["sandbox_test"], 5: ["live_provider"], 6: ["real_payment"], 7: ["unattended_run"],
};
/**
 * Sequential certification: no skipping, evidence kind must match the level.
 * Sandbox/test evidence can never certify live (5), revenue (6) or autonomy
 * (7). HTTP 200 / no-throw / metadata / generated funnel prove nothing alone.
 */
export function evaluateCertification(feature: string, evidence: LevelEvidence[],
  coverage: string[] = []) {
  const byLevel = new Map(evidence.map((e) => [e.level, e]));
  let certified = 0; const gaps: string[] = [];
  for (const { level, name } of CERTIFICATION_LEVELS) {
    const e = byLevel.get(level);
    if (!e?.evidenceRef?.trim()) { gaps.push(`level ${level} ${name}: no evidence`); break; }
    if (!KIND_FOR_LEVEL[level]!.includes(e.kind)) {
      gaps.push(`level ${level} ${name}: evidence kind ${e.kind} cannot certify this level`); break;
    }
    certified = level;
  }
  const missingCoverage = CERTIFICATION_COVERAGE.filter((c) => !coverage.includes(c));
  return { feature, certifiedLevel: certified,
    certifiedName: CERTIFICATION_LEVELS[certified - 1]?.name ?? "uncertified",
    nextLevel: CERTIFICATION_LEVELS[certified]?.name ?? null, gaps, missingCoverage,
    honesty: "Live-verified 0% and revenue USD 0 until real provider/payment evidence exists." };
}

export const BLOCKERS = [
  { id: "P0-01", blocker: "Historical credential exposure", status: "owner_confirmed_rotated_2026-12-22", resolution: "usage audit remains" },
  { id: "P0-02", blocker: "Android and live acceptance incomplete", status: "blocked_owner", resolution: "Samsung physical + provider acceptance" },
  { id: "P0-03", blocker: "GHL trusted verification", status: "partial_test_mode_verified", resolution: "workflows agency-blocked; signed events/live readback" },
  { id: "P0-04", blocker: "Production deployment disabled", status: "staging_live_render_free", resolution: "certify staging/migrations/recovery/release; production GO owner" },
  { id: "P0-05", blocker: "Live payments unverified", status: "test_mode_loop_verified_61usd_not_revenue", resolution: "Stripe live approval + real payment-to-delivery pilot" },
  { id: "P0-06", blocker: "Financial concurrency", status: "sandbox_verified", resolution: "prove global budget on real PostgreSQL staging" },
  { id: "P0-07", blocker: "Premium creative quality unproven", status: "sandbox_gate_92", resolution: "inspect actual artifacts, calibrate evaluators (brand QA redesign elsewhere)" },
  { id: "P0-08", blocker: "KDP product rendering", status: "code_observed", resolution: "generate + inspect print-ready files" },
  { id: "P0-09", blocker: "Android login and endpoint lifecycle", status: "partial", resolution: "certify owner provisioning on device" },
  { id: "P0-10", blocker: "Agent and tool execution integrity", status: "sandbox_verified", resolution: "audit every capability through execution; NEXUS #52 reconcile" },
  { id: "P0-11", blocker: "Live provider commissioning", status: "partial_audits_done", resolution: "store scoped keys in staging, run capability probes" },
  { id: "P1-12", blocker: "Customer and product identity", status: "sandbox_contract_this_layer", resolution: "persist canonical IDs + consent ledger in staging DB" },
  { id: "P1-13", blocker: "Upstream integration parity", status: "audited", resolution: "verify functionality + licensing per upstream" },
  { id: "P1-14", blocker: "Creative differentiation", status: "sandbox_excellence_engine", resolution: "reference-aware calibrated standards on real artifacts" },
  { id: "P1-15", blocker: "Commercial sustainability", status: "blocked_owner", resolution: "validate real demand + unit economics; first lane TRINITY TO START" },
] as const;

export const IMPLEMENTATION_ORDER = [
  { step: "01", name: "Secure and reconcile", exitGate: "secure reproducible staging environment", status: "in_progress_staging_live_rotation_done" },
  { step: "02", name: "Commission existing integrations", exitGate: "real provider round-trip evidence", status: "partial_audits_test_mode" },
  { step: "03", name: "Complete the first autonomous sale", exitGate: "verified collected revenue", status: "blocked_stripe_live_approval" },
  { step: "04", name: "Certify the creative factory", exitGate: "commercially usable finished artifacts", status: "sandbox_gate_calibration_pending" },
  { step: "05", name: "Activate organic distribution", exitGate: "measurable traffic and conversion", status: "blocked_batch_approval" },
  { step: "06", name: "Activate autonomous business creation", exitGate: "repeatable profitable commercial lifecycle", status: "sandbox_only" },
  { step: "07", name: "Scale the portfolio", exitGate: "sustainable growth toward USD 500k/month profit (aspirational)", status: "not_started_revenue_usd_0" },
] as const;
export function autonomousOsStatus() {
  return {
    production: "NO-GO", liveVerifiedPercent: 0, verifiedRevenueUsd: 0,
    objective: "USD 500,000/month verified operating profit (aspirational, not forecast or spend permission)",
    hardStops: ["spending/upgrades","stripe_live","publishing_batches","outbound_real_people",
      "deleting_data","production_go","live_trading"],
    blockers: BLOCKERS, implementationOrder: IMPLEMENTATION_ORDER,
  };
}
