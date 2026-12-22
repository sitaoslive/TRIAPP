import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import { getVentureService } from "./finance-ops.js";

/**
 * TRINITY VENTURES license-decision enforcement (2026-12-22 layer).
 *
 * Engineering decision support, NOT legal advice. Counsel review is
 * recommended before any commercial launch relying on these records.
 *
 * Upstreams were audited read-only at pinned SHAs and never executed or
 * vendored. AltoRank and Sellbird are AGPL-3.0-only with no published
 * dual/commercial AGPL-exemption license (official sources checked
 * 2026-12-22); the owner signed the recommended decision for both,
 * `approved_independent` — Trinity's own independently developed
 * capability, zero copied upstream code, upstream AGPL adapters remain
 * disabled. ACA platform is FSL-1.1-ALv2, signed as subscriber /
 * FSL-internal (internal/agency/client use allowed, competing hosted
 * resale prohibited). ReverseBusiness, ACA skills and Marketing
 * Skills are MIT.
 *
 * Hard invariants:
 *  - A decision transition requires a HUMAN approver, a date and a
 *    rationale. Agent actors are rejected: agents cannot self-approve.
 *  - Catalogue services tied to an upstream whose decision is
 *    `awaiting_license_review` or `rejected` are blocked (SENTINEL).
 *  - Adapter enablement requires a recorded decision compatible with
 *    the requested mode.
 */

export type LicenseUpstreamId =
  | "altorank"
  | "sellbird"
  | "aca-platform"
  | "reversebusiness"
  | "aca-skills"
  | "marketing-skills";

export type LicenseDecisionState =
  | "awaiting_license_review"
  | "approved_independent"
  | "approved_agpl_service"
  | "approved_commercial"
  | "rejected";

export interface LicenseUpstreamRecord {
  id: LicenseUpstreamId;
  name: string;
  license: string;
  pinnedRevision: string;
  copyleftOrRestricted: boolean;
  recommendedDecision: Exclude<LicenseDecisionState, "awaiting_license_review" | "rejected">;
  obligations: readonly string[];
  commercialOption: string;
  initialState: LicenseDecisionState;
}

export const LICENSE_UPSTREAMS: readonly LicenseUpstreamRecord[] = [
  {
    id: "altorank",
    name: "AltoRank",
    license: "AGPL-3.0-only",
    pinnedRevision: "6cf37f1d6f8b419b9feb8ce9f696d6c544c1639e",
    copyleftOrRestricted: true,
    recommendedDecision: "approved_independent",
    obligations: [
      "Modified network service must offer Corresponding Source (AGPL §13)",
      "Preserve copyright/license notices",
      "No dual/commercial AGPL-exemption license published (checked 2026-12-22)",
    ],
    commercialOption:
      "Hosted subscription (Managed €69/mo, Agency €199/mo, SUPALABS SRL, excl. VAT) buys hosting/API access, not a license exemption",
    initialState: "awaiting_license_review",
  },
  {
    id: "sellbird",
    name: "Sellbird",
    license: "AGPL-3.0-only",
    pinnedRevision: "b9787e4",
    copyleftOrRestricted: true,
    recommendedDecision: "approved_independent",
    obligations: [
      "AGPL-3.0-only since 0.4.0; modified network service must offer Corresponding Source (§13)",
      "Preserve copyright/license notices",
      "No dual/commercial license published; hosted early-access pricing undisclosed (checked 2026-12-22)",
      "Do not use pre-0.4.0 MIT-era Harvey code to evade posture without provenance review",
    ],
    commercialOption: "Hosted early access (Voyage Studios LLC); pricing undisclosed — revisit when published",
    initialState: "awaiting_license_review",
  },
  {
    id: "aca-platform",
    name: "ACA platform (Automated Client Acquisition)",
    license: "FSL-1.1-ALv2",
    pinnedRevision: "c14cbc1294b33f4e655665c5bd3f6a3deab75e99",
    copyleftOrRestricted: true,
    recommendedDecision: "approved_commercial",
    obligations: [
      "Internal/agency/client-campaign use allowed; competing hosted resale prohibited",
      "Each release converts to Apache 2.0 two years after publication",
      "Trademarks not licensed",
    ],
    commercialOption: "Hosted Operator $67/mo or White-label $297/mo as subscriber; or FSL self-host for own/client campaigns",
    initialState: "awaiting_license_review",
  },
  {
    id: "reversebusiness",
    name: "ReverseBusiness",
    license: "MIT",
    pinnedRevision: "dfd7d8119edc2e87d19f882a0678baa9d279804c",
    copyleftOrRestricted: false,
    recommendedDecision: "approved_independent",
    obligations: ["Preserve copyright/license notices; methodology reference only, own adapter"],
    commercialOption: "Not applicable (permissive)",
    initialState: "approved_independent",
  },
  {
    id: "aca-skills",
    name: "ACA Native MCP Skills",
    license: "MIT",
    pinnedRevision: "e50500170b8bfc5f3d58a2e067caf6cc822e3116",
    copyleftOrRestricted: false,
    recommendedDecision: "approved_independent",
    obligations: ["Preserve copyright/license notices; 27 skills verified, registry/concepts only"],
    commercialOption: "Not applicable (permissive)",
    initialState: "approved_independent",
  },
  {
    id: "marketing-skills",
    name: "Corey Haines Marketing Skills",
    license: "MIT",
    pinnedRevision: "90606af",
    copyleftOrRestricted: false,
    recommendedDecision: "approved_independent",
    obligations: ["Preserve copyright/license notices; registry/concepts only"],
    commercialOption: "Not applicable (permissive)",
    initialState: "approved_independent",
  },
];

export function getLicenseUpstream(id: LicenseUpstreamId): LicenseUpstreamRecord {
  const found = LICENSE_UPSTREAMS.find((u) => u.id === id);
  if (!found) throw new ValidationError(`Unknown license upstream: ${id}`);
  return { ...found, obligations: [...found.obligations] };
}

export interface LicenseDecisionRecord {
  upstreamId: LicenseUpstreamId;
  state: LicenseDecisionState;
  approver: string;
  actorKind: "human" | "agent";
  decidedAt: string;
  rationale: string;
  counselReviewed: boolean;
  reviewBy: string;
}

const AGENT_ACTOR_PATTERN =
  /^(agent|ai|bot|muse|apex|hermes|nexus|sentinel|tri|trinity-agent|automation)\b/i;

function assertIsoDate(value: string, field: string): void {
  if (!/^\d{4}-\d{2}-\d{2}([T ].*)?$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new ValidationError(`${field} must be an ISO date, got: ${value}`);
  }
}

/**
 * Record a license decision transition. Pure: returns the new record;
 * persistence uses existing audit tables by the caller. Fails closed on
 * agent actors, missing approver/date/rationale, or stale review-by.
 */
export function recordLicenseDecision(
  currentState: LicenseDecisionState,
  input: Omit<LicenseDecisionRecord, "state"> & { nextState: LicenseDecisionState },
): LicenseDecisionRecord {
  const upstream = getLicenseUpstream(input.upstreamId);
  if (input.actorKind !== "human" || AGENT_ACTOR_PATTERN.test(input.approver.trim())) {
    throw new PolicyBlockedError(
      "License decisions require a human approver; agents cannot self-approve",
      "APPROVAL_REQUIRED",
    );
  }
  if (!input.approver.trim()) throw new ValidationError("approver is required");
  if (input.rationale.trim().length < 10) {
    throw new ValidationError("rationale must explain the decision (min 10 chars)");
  }
  assertIsoDate(input.decidedAt, "decidedAt");
  assertIsoDate(input.reviewBy, "reviewBy");
  if (Date.parse(input.reviewBy) <= Date.parse(input.decidedAt)) {
    throw new ValidationError("reviewBy must be after decidedAt");
  }
  if (input.nextState === "awaiting_license_review") {
    throw new ValidationError("Cannot transition back to awaiting_license_review; use rejected");
  }
  if (currentState === "rejected" && input.nextState !== "rejected") {
    throw new PolicyBlockedError(
      `Upstream ${upstream.id} is rejected; a new audit is required before any approval`,
      "APPROVAL_REQUIRED",
    );
  }
  if (
    input.nextState === "approved_agpl_service" &&
    !upstream.license.startsWith("AGPL")
  ) {
    throw new ValidationError(
      `approved_agpl_service only applies to AGPL upstreams, not ${upstream.license}`,
    );
  }
  return {
    upstreamId: input.upstreamId,
    state: input.nextState,
    approver: input.approver.trim(),
    actorKind: "human",
    decidedAt: input.decidedAt,
    rationale: input.rationale.trim(),
    counselReviewed: input.counselReviewed,
    reviewBy: input.reviewBy,
  };
}

export type LicenseDecisionMap = Partial<Record<LicenseUpstreamId, LicenseDecisionRecord>>;

/** Owner sign-off, verbatim, 2026-12-22 10:55 America/Bogota. */
export const OWNER_LICENSE_SIGN_OFF =
  "I sign: AltoRank and Sellbird approved_independent, ACA subscriber/FSL-internal" as const;

const SIGN_OFF_RATIONALE =
  "Owner sign-off 2026-12-22: \"" + OWNER_LICENSE_SIGN_OFF + "\". Recommended option; " +
  "no dual/commercial AGPL license published; independent implementation only, " +
  "zero copied upstream code, upstream AGPL adapters remain disabled; " +
  "counsel review required before commercial launch.";

/**
 * Signed decisions recorded 2026-12-22. ACA "subscriber/FSL-internal"
 * maps to the registry state `approved_commercial` (subscriber), with
 * FSL-internal use and the competing-resale prohibition in obligations.
 * counselReviewed stays false: sign-off is not counsel review.
 */
export const SIGNED_LICENSE_DECISIONS: LicenseDecisionMap = {
  altorank: {
    upstreamId: "altorank", state: "approved_independent", approver: "owner",
    actorKind: "human", decidedAt: "2026-12-22", rationale: SIGN_OFF_RATIONALE,
    counselReviewed: false, reviewBy: "2027-06-22",
  },
  sellbird: {
    upstreamId: "sellbird", state: "approved_independent", approver: "owner",
    actorKind: "human", decidedAt: "2026-12-22", rationale: SIGN_OFF_RATIONALE,
    counselReviewed: false, reviewBy: "2027-06-22",
  },
  "aca-platform": {
    upstreamId: "aca-platform", state: "approved_commercial", approver: "owner",
    actorKind: "human", decidedAt: "2026-12-22",
    rationale: SIGN_OFF_RATIONALE +
      " ACA mode: hosted subscriber and/or FSL-internal own/client campaigns; competing hosted resale prohibited.",
    counselReviewed: false, reviewBy: "2027-06-22",
  },
};

/** Effective state: recorded decision wins, else the registry initial state. */
export function effectiveLicenseState(
  upstreamId: LicenseUpstreamId,
  decisions: LicenseDecisionMap = SIGNED_LICENSE_DECISIONS,
): LicenseDecisionState {
  return decisions[upstreamId]?.state ?? getLicenseUpstream(upstreamId).initialState;
}

export interface CatalogueLicenseGateResult {
  serviceId: string;
  upstreamId: LicenseUpstreamId;
  state: LicenseDecisionState;
  allowed: boolean;
  reasons: string[];
}

/**
 * SENTINEL gate: a catalogue service tied to an upstream may be sold/run
 * only when that upstream has an approved recorded decision. Services
 * that are not upstream-powered need no gate. Fails closed.
 */
export function evaluateCatalogueLicenseGate(
  serviceId: string,
  upstreamId: LicenseUpstreamId,
  decisions: LicenseDecisionMap = SIGNED_LICENSE_DECISIONS,
): CatalogueLicenseGateResult {
  const svc = getVentureService(serviceId);
  const state = effectiveLicenseState(upstreamId, decisions);
  if (!svc.upstreamPowered) {
    return { serviceId, upstreamId, state, allowed: true, reasons: ["service is not upstream-powered"] };
  }
  if (state.startsWith("approved_")) {
    return { serviceId, upstreamId, state, allowed: true, reasons: [`license decision ${state} recorded`] };
  }
  return {
    serviceId,
    upstreamId,
    state,
    allowed: false,
    reasons: [
      `SENTINEL block: upstream ${upstreamId} license state is ${state}`,
      "record a human license decision before selling or running this service",
    ],
  };
}

export type AdapterMode = "independent" | "agpl_service" | "commercial_api";

const MODE_REQUIRED_STATE: Record<AdapterMode, LicenseDecisionState> = {
  independent: "approved_independent",
  agpl_service: "approved_agpl_service",
  commercial_api: "approved_commercial",
};

/** Adapter enablement requires a recorded decision matching the mode. */
export function adapterEnablementAllowed(
  upstreamId: LicenseUpstreamId,
  mode: AdapterMode,
  decisions: LicenseDecisionMap = SIGNED_LICENSE_DECISIONS,
): { allowed: boolean; state: LicenseDecisionState; reasons: string[] } {
  const state = effectiveLicenseState(upstreamId, decisions);
  const required = MODE_REQUIRED_STATE[mode];
  if (state === required) {
    return { allowed: true, state, reasons: [`decision ${state} matches adapter mode ${mode}`] };
  }
  return {
    allowed: false,
    state,
    reasons: [`adapter mode ${mode} requires decision ${required}; current state is ${state}`],
  };
}

/**
 * Zero-copied-code verification: scan source texts for upstream code
 * markers that would indicate vendoring/copying. Registry/docs
 * attribution mentions (names, pinned SHAs) are allowed; distinctive
 * upstream code identifiers are not. Caller supplies file contents so
 * this stays pure and testable.
 */
export const UPSTREAM_CODE_MARKERS: readonly string[] = [
  "rebiz/report@1",
  "CONNECTABLE_CMS",
  "aca-native-mcp-skills/",
  "from \"altorank\"",
  "from 'altorank'",
  "require(\"sellbird\")",
  "from \"sellbird\"",
];

export function verifyZeroCopiedUpstreamCode(
  sources: readonly { path: string; content: string }[],
): { clean: boolean; findings: { path: string; marker: string }[] } {
  const findings: { path: string; marker: string }[] = [];
  for (const src of sources) {
    for (const marker of UPSTREAM_CODE_MARKERS) {
      if (src.content.includes(marker)) findings.push({ path: src.path, marker });
    }
  }
  return { clean: findings.length === 0, findings };
}

/** Owner sign-off record template (fill, sign, persist via audit tables). */
export function licenseSignOffTemplate(upstreamId: LicenseUpstreamId) {
  const u = getLicenseUpstream(upstreamId);
  return {
    upstreamId: u.id,
    license: u.license,
    pinnedRevision: u.pinnedRevision,
    recommendedDecision: u.recommendedDecision,
    decision: null as LicenseDecisionState | null,
    approver: null as string | null,
    decidedAt: null as string | null,
    rationale: null as string | null,
    counselReviewed: false,
    reviewBy: null as string | null,
    notice: "Engineering decision support, not legal advice; counsel review recommended before commercial launch.",
  };
}

export function venturesLicenseDecisionsCounts() {
  return {
    upstreams: LICENSE_UPSTREAMS.length,
    awaitingReview: LICENSE_UPSTREAMS.filter(
      (u) => effectiveLicenseState(u.id) === "awaiting_license_review",
    ).length,
    signedDecisions: Object.keys(SIGNED_LICENSE_DECISIONS).length,
    permissiveRecorded: LICENSE_UPSTREAMS.filter((u) => !u.copyleftOrRestricted).length,
  };
}
