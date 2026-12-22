/**
 * Deployment-readiness layer (2026-12-22). Sandbox/fail-closed only.
 * Reuses: agent-fabric StagingDeployPipeline/ProviderVerificationMatrix
 * concepts, infra-prep staging-preflight/SLO/ADR-005, commission:verify,
 * deploy:preflight, backup verify, integrity/counts scripts.
 * Honest states only; NO-GO is the correct output until live evidence exists.
 * No live calls, spend, outbound, deployment, or credential values here.
 */
import { createHash } from "node:crypto";

export type GateState =
  | "not_configured" | "sandbox_verified" | "live_verified" | "blocked_owner";
export type ActorKind = "human" | "agent" | "system";

export interface GateDefinition {
  id: string; title: string; mandatory: boolean;
  requiredState: GateState; ownerOnly: boolean; maxAgeHours: number;
}
export const DEPLOYMENT_GATES: GateDefinition[] = [
  { id: "secret_rotation", title: "e2e3b2b exposed secrets rotated at providers", mandatory: true, requiredState: "live_verified", ownerOnly: true, maxAgeHours: 24 * 365 },
  { id: "credentials_stored", title: "Provider credentials stored server-side (names only)", mandatory: true, requiredState: "live_verified", ownerOnly: true, maxAgeHours: 24 * 90 },
  { id: "db_schema_rls_parity", title: "Staging DB schema/migrations/RLS parity (issue #8)", mandatory: true, requiredState: "live_verified", ownerOnly: false, maxAgeHours: 24 * 7 },
  { id: "staging_health", title: "Staging health + worker heartbeat + scheduler fencing", mandatory: true, requiredState: "live_verified", ownerOnly: false, maxAgeHours: 24 },
  { id: "provider_roundtrips", title: "Signed provider roundtrips with readback", mandatory: true, requiredState: "live_verified", ownerOnly: false, maxAgeHours: 24 * 7 },
  { id: "backup_restore", title: "Backup + restore drill on staging data", mandatory: true, requiredState: "live_verified", ownerOnly: false, maxAgeHours: 24 * 30 },
  { id: "soak_load", title: "Soak/load within SLO on staging", mandatory: true, requiredState: "live_verified", ownerOnly: false, maxAgeHours: 24 * 30 },
  { id: "observability_alerts", title: "Observability + alert probes firing to owner channel", mandatory: true, requiredState: "live_verified", ownerOnly: false, maxAgeHours: 24 * 7 },
  { id: "branch_protection_tag", title: "Branch protection + release tag on exact SHA", mandatory: true, requiredState: "live_verified", ownerOnly: true, maxAgeHours: 24 * 90 },
  { id: "counsel_review", title: "Counsel review before commercial launch", mandatory: true, requiredState: "live_verified", ownerOnly: true, maxAgeHours: 24 * 365 },
  { id: "production_go", title: "Explicit owner production GO for exact SHA", mandatory: true, requiredState: "live_verified", ownerOnly: true, maxAgeHours: 24 },
  { id: "sandbox_suite", title: "Full sandbox suite green (build/typecheck/tests/guards)", mandatory: true, requiredState: "sandbox_verified", ownerOnly: false, maxAgeHours: 24 * 7 },
];

export interface GateEvidence {
  gateId: string; state: GateState; evidenceRef: string;
  verifiedAt: string; actorKind: ActorKind; sha?: string;
}
export interface GateResult {
  gateId: string; title: string; status: "pass" | "blocked";
  state: GateState; reason: string;
}
export interface ReadinessReport {
  verdict: "GO" | "NO-GO"; evaluatedAt: string; releaseSha: string;
  gates: GateResult[]; blockers: string[];
}

const RANK: Record<GateState, number> = {
  not_configured: 0, blocked_owner: 0, sandbox_verified: 1, live_verified: 2,
};

export function evaluateDeploymentReadiness(input: {
  now: Date; releaseSha: string; evidence: GateEvidence[];
}): ReadinessReport {
  const gates: GateResult[] = DEPLOYMENT_GATES.map((def) => {
    const ev = input.evidence
      .filter((e) => e.gateId === def.id)
      .sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt))[0];
    const blocked = (state: GateState, reason: string): GateResult =>
      ({ gateId: def.id, title: def.title, status: "blocked", state, reason });
    if (!ev) return blocked(def.ownerOnly ? "blocked_owner" : "not_configured", "no evidence recorded");
    if (!ev.evidenceRef || ev.evidenceRef.trim().length < 4)
      return blocked(ev.state, "evidence reference missing or too weak");
    if (def.ownerOnly && ev.actorKind !== "human")
      return blocked(ev.state, "owner-only gate cannot be attested by agent/system");
    if (ev.sha !== undefined && ev.sha !== input.releaseSha)
      return blocked(ev.state, `evidence SHA ${ev.sha} != release SHA ${input.releaseSha}`);
    const ageHours = (input.now.getTime() - Date.parse(ev.verifiedAt)) / 3_600_000;
    if (!Number.isFinite(ageHours) || ageHours < 0)
      return blocked(ev.state, "evidence timestamp invalid or in future");
    if (ageHours > def.maxAgeHours)
      return blocked(ev.state, `evidence expired (${Math.floor(ageHours)}h > ${def.maxAgeHours}h)`);
    if (RANK[ev.state] < RANK[def.requiredState])
      return blocked(ev.state, `state ${ev.state} below required ${def.requiredState}`);
    return { gateId: def.id, title: def.title, status: "pass", state: ev.state, reason: "evidence current and sufficient" };
  });
  const blockers = gates.filter((g) => g.status === "blocked").map((g) => g.gateId);
  return {
    verdict: blockers.length === 0 ? "GO" : "NO-GO",
    evaluatedAt: input.now.toISOString(), releaseSha: input.releaseSha,
    gates, blockers,
  };
}

/** Credential presence by NAME only. Values never leave this function. */
export function credentialPresenceReport(
  env: Record<string, string | undefined>, requiredNames: string[],
): { name: string; present: boolean }[] {
  return requiredNames.map((name) => ({
    name, present: typeof env[name] === "string" && env[name]!.trim().length > 0,
  }));
}

export function envManifestCompleteness(input: {
  manifestKeys: string[]; exampleKeys: string[]; renderKeys: string[];
}): { missingFromExample: string[]; missingFromRender: string[]; extraInExample: string[] } {
  const manifest = new Set(input.manifestKeys);
  const example = new Set(input.exampleKeys);
  const render = new Set(input.renderKeys);
  return {
    missingFromExample: [...manifest].filter((k) => !example.has(k)).sort(),
    missingFromRender: [...manifest].filter((k) => !render.has(k)).sort(),
    extraInExample: [...example].filter((k) => !manifest.has(k)).sort(),
  };
}

export function dbParityCheck(input: {
  expectedTables: string[]; observedTables: string[];
  expectedMigrations: string[]; appliedMigrations: string[];
  rlsEnabledTables: string[];
}): { ok: boolean; missingTables: string[]; missingMigrations: string[]; tablesWithoutRls: string[] } {
  const observed = new Set(input.observedTables);
  const applied = new Set(input.appliedMigrations);
  const rls = new Set(input.rlsEnabledTables);
  const missingTables = input.expectedTables.filter((t) => !observed.has(t)).sort();
  const missingMigrations = input.expectedMigrations.filter((m) => !applied.has(m)).sort();
  const tablesWithoutRls = input.expectedTables.filter((t) => observed.has(t) && !rls.has(t)).sort();
  return {
    ok: missingTables.length === 0 && missingMigrations.length === 0 && tablesWithoutRls.length === 0,
    missingTables, missingMigrations, tablesWithoutRls,
  };
}

/** Wrong-tenant rows must never be visible under RLS scope. */
export function rlsIsolationCheck(rows: { workspaceId: string }[], scopedWorkspaceId: string): boolean {
  return rows.every((r) => r.workspaceId === scopedWorkspaceId);
}

export type RoundtripProvider =
  | "ghl" | "stripe" | "telegram" | "youtube" | "apify" | "ltx"
  | "omniroute_qwen4" | "aca" | "dataforseo" | "gsc";

export const ROUNDTRIP_STEPS: Record<RoundtripProvider, string[]> = {
  ghl: ["signed_webhook_verify", "contact_upsert_readback", "opportunity_readback", "replay_rejected"],
  stripe: ["test_checkout_create", "signed_webhook_capture", "entitlement_grant", "refund_revoke"],
  telegram: ["membership_grant", "membership_readback", "membership_revoke"],
  youtube: ["private_upload", "processed_id_readback", "analytics_readback"],
  apify: ["allowlisted_actor_run", "dataset_readback", "cost_recorded"],
  ltx: ["job_submit", "job_poll_complete", "bytes_hash_verified"],
  omniroute_qwen4: ["exact_model_probe", "free_route_confirmed", "cost_recorded"],
  aca: ["oauth_scope_check", "readonly_tool_readback"],
  dataforseo: ["readonly_probe", "cost_cap_zero_blocks_paid"],
  gsc: ["readonly_property_readback"],
};

export interface RoundtripTransport {
  runStep(provider: RoundtripProvider, step: string): Promise<{ ref: string }>;
}
export interface RoundtripResult {
  provider: RoundtripProvider;
  status: "sandbox_verified" | "live_verified" | "blocked_owner" | "reconciliation_required" | "failed";
  stepsCompleted: string[]; retries: number; reason: string;
}

export async function runProviderRoundtrip(input: {
  provider: RoundtripProvider; mode: "sandbox" | "live";
  credentialsPresent: boolean; ownerApproved: boolean;
  transport: RoundtripTransport;
}): Promise<RoundtripResult> {
  const base = { provider: input.provider, stepsCompleted: [] as string[], retries: 0 };
  if (input.mode === "live" && (!input.credentialsPresent || !input.ownerApproved)) {
    return { ...base, status: "blocked_owner",
      reason: !input.credentialsPresent ? "credentials not stored" : "live roundtrip not owner-approved" };
  }
  for (const step of ROUNDTRIP_STEPS[input.provider]) {
    try {
      const out = await input.transport.runStep(input.provider, step);
      if (!out.ref) return { ...base, status: "failed", reason: `step ${step} returned no readback ref` };
      base.stepsCompleted.push(step);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Ambiguous POST: never blind-retry an irreversible mutation.
      if (/ambiguous|timeout|unknown_outcome/i.test(msg)) {
        return { ...base, status: "reconciliation_required",
          reason: `step ${step} outcome ambiguous; reconcile by readback before any retry` };
      }
      return { ...base, status: "failed", reason: `step ${step} failed: ${msg}` };
    }
  }
  return { ...base,
    status: input.mode === "live" ? "live_verified" : "sandbox_verified",
    reason: "all steps completed with readback refs" };
}

export function backupManifestVerify(entries: { path: string; sha256: string; content: string }[]):
  { ok: boolean; mismatched: string[] } {
  const mismatched = entries
    .filter((e) => createHash("sha256").update(e.content).digest("hex") !== e.sha256)
    .map((e) => e.path).sort();
  return { ok: mismatched.length === 0, mismatched };
}

export function rollbackDrill(input: { smokePassed: boolean; previousSha: string; candidateSha: string }):
  { action: "promote" | "rollback"; targetSha: string; steps: string[] } {
  if (input.smokePassed) return { action: "promote", targetSha: input.candidateSha, steps: ["smoke_passed", "promote_candidate"] };
  return { action: "rollback", targetSha: input.previousSha,
    steps: ["smoke_failed", "halt_traffic", "restore_previous_release", "verify_health", "record_incident"] };
}

export function soakProfileCheck(input: {
  latenciesMs: number[]; errorCount: number; maxP95Ms: number; maxErrorRate: number;
}): { ok: boolean; p95Ms: number; errorRate: number } {
  const sorted = [...input.latenciesMs].sort((a, b) => a - b);
  const p95Ms = sorted.length === 0 ? Number.POSITIVE_INFINITY
    : sorted[Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length))]!;
  const errorRate = sorted.length === 0 ? 1 : input.errorCount / sorted.length;
  return { ok: p95Ms <= input.maxP95Ms && errorRate <= input.maxErrorRate, p95Ms, errorRate };
}

export function branchProtectionCheck(fixture: {
  protectedBranch: boolean; requiredChecks: string[]; releaseTag: string | null; releaseSha: string;
}): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!fixture.protectedBranch) reasons.push("main not branch-protected");
  if (fixture.requiredChecks.length === 0) reasons.push("no required status checks");
  if (!fixture.releaseTag) reasons.push("no release tag");
  if (!/^[0-9a-f]{7,40}$/.test(fixture.releaseSha)) reasons.push("release SHA malformed");
  return { ok: reasons.length === 0, reasons };
}
