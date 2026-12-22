import { ValidationError } from "../../errors/app-error.js";
import {
  assertNonEmpty,
  cloneRecord,
  parseIsoDate,
  systemClock,
  uuidIdGenerator,
  type EngineClock,
  type IdGenerator,
} from "./types.js";
import { assertWorkspaceId } from "./revenue-persistence.js";

/**
 * Layer 12 — market evidence ingestion + gate (sandbox / fail-closed).
 *
 * Invariants:
 * - Evidence without a source or a retrieval date is rejected. Volumes and
 *   metrics are never invented: they exist only if the caller/transport
 *   supplied them, and they are never defaulted.
 * - Synthetic fixtures MUST be labeled `synthetic: true`. Synthetic
 *   evidence can support at most a `candidate` opportunity; it can never
 *   count as live evidence and can never approve anything.
 * - Live sources (DataForSEO, Google Search Console) are gated: without
 *   both configured credentials and explicit approval, `ingestLiveEvidence`
 *   returns `not_configured` and the transport is never touched (no
 *   outbound call, no spend).
 * - Evidence goes stale: expired or future-dated evidence does not count
 *   toward the gate.
 * - Production remains NO-GO; verified revenue remains USD 0.
 */

export type EvidenceSourceKind =
  | "synthetic_fixture"
  | "manual_research"
  | "dataforseo"
  | "gsc"
  | "marketplace_report"
  | "owner_brief";

export const LIVE_SOURCE_KINDS: readonly EvidenceSourceKind[] = ["dataforseo", "gsc"];

export interface MarketEvidence {
  id: string;
  workspaceId: string;
  opportunityId: string | null;
  source: string;
  sourceKind: EvidenceSourceKind;
  retrievedAt: string; // ISO timestamp, required
  confidenceBps: number; // 0..10000
  claim: string;
  /** True only for fixtures/simulations. Synthetic never counts as live. */
  synthetic: boolean;
  /** Caller/transport-supplied metrics only; absent means unknown, not 0. */
  metrics?: Record<string, number>;
  createdAt: string;
}

export interface EvidenceInput {
  workspaceId: string;
  opportunityId?: string | null;
  source: string;
  sourceKind: EvidenceSourceKind;
  retrievedAt: string;
  confidenceBps: number;
  claim: string;
  synthetic?: boolean;
  metrics?: Record<string, number>;
}

const SOURCE_KINDS: readonly EvidenceSourceKind[] = [
  "synthetic_fixture",
  "manual_research",
  "dataforseo",
  "gsc",
  "marketplace_report",
  "owner_brief",
];

/** Sources that are fixtures by name must be labeled synthetic. */
const SYNTHETIC_SOURCE_RE = /^(synthetic|fixture|simulated|mock|sample)[\s:_-]/i;

export interface EvidenceDeps {
  clock?: EngineClock;
  ids?: IdGenerator;
  /** Max allowed clock skew for retrievedAt in the future. Default 5 min. */
  futureSkewMs?: number;
}

function validateMetrics(metrics: Record<string, number> | undefined): void {
  if (metrics === undefined) return;
  for (const [key, value] of Object.entries(metrics)) {
    assertNonEmpty(key, "metrics key");
    if (!Number.isFinite(value) || value < 0) {
      throw new ValidationError(
        `metrics.${key} must be a finite non-negative number supplied by the source, got: ${value}`,
      );
    }
  }
}

/**
 * Ingest one evidence record. Rejects missing source/date, out-of-range
 * confidence, future-dated retrieval, and any attempt to pass a fixture
 * off as live (or live-source data as synthetic).
 */
export function ingestEvidence(input: EvidenceInput, deps: EvidenceDeps = {}): MarketEvidence {
  const clock = deps.clock ?? systemClock;
  const ids = deps.ids ?? uuidIdGenerator;
  const workspaceId = assertWorkspaceId(input.workspaceId);
  const source = assertNonEmpty(input.source ?? "", "source");
  if (!input.retrievedAt || !String(input.retrievedAt).trim()) {
    throw new ValidationError("retrievedAt is required: undated evidence is not evidence");
  }
  const retrievedAt = parseIsoDate(input.retrievedAt, "retrievedAt");
  const skew = deps.futureSkewMs ?? 5 * 60_000;
  if (retrievedAt.getTime() > clock.now().getTime() + skew) {
    throw new ValidationError("retrievedAt is in the future; evidence cannot be pre-dated");
  }
  if (!SOURCE_KINDS.includes(input.sourceKind)) {
    throw new ValidationError(`sourceKind must be one of ${SOURCE_KINDS.join("|")}`);
  }
  if (
    !Number.isInteger(input.confidenceBps) ||
    input.confidenceBps < 0 ||
    input.confidenceBps > 10_000
  ) {
    throw new ValidationError(
      `confidenceBps must be an integer in [0, 10000], got: ${input.confidenceBps}`,
    );
  }
  const claim = assertNonEmpty(input.claim ?? "", "claim");
  validateMetrics(input.metrics);

  const fixtureNamed = SYNTHETIC_SOURCE_RE.test(source);
  const synthetic = input.synthetic === true || input.sourceKind === "synthetic_fixture";
  if (fixtureNamed && !synthetic) {
    throw new ValidationError(
      `Source "${source}" is a fixture/synthetic source and must be labeled synthetic: true`,
    );
  }
  if (synthetic && input.sourceKind !== "synthetic_fixture") {
    throw new ValidationError(
      "Synthetic evidence must use sourceKind synthetic_fixture; it cannot " +
        `masquerade as ${input.sourceKind}`,
    );
  }
  if (!synthetic && LIVE_SOURCE_KINDS.includes(input.sourceKind)) {
    // Direct ingestion of live-kind data bypasses the credential/approval
    // gate; live data must arrive via ingestLiveEvidence.
    throw new ValidationError(
      `Live source ${input.sourceKind} must be ingested via ingestLiveEvidence ` +
        "(credentials + approval gate), not directly",
    );
  }

  const record: MarketEvidence = {
    id: ids.next("ev"),
    workspaceId,
    opportunityId: input.opportunityId ?? null,
    source,
    sourceKind: input.sourceKind,
    retrievedAt: retrievedAt.toISOString(),
    confidenceBps: input.confidenceBps,
    claim,
    synthetic,
    createdAt: clock.now().toISOString(),
    ...(input.metrics !== undefined ? { metrics: { ...input.metrics } } : {}),
  };
  return record;
}

/** Build a labeled synthetic fixture. The label cannot be removed here. */
export function syntheticFixtureEvidence(
  input: Omit<EvidenceInput, "sourceKind" | "synthetic" | "source"> & { source?: string },
  deps: EvidenceDeps = {},
): MarketEvidence {
  return ingestEvidence(
    {
      ...input,
      source: input.source ?? "synthetic_fixture",
      sourceKind: "synthetic_fixture",
      synthetic: true,
    },
    deps,
  );
}

/* ------------------------------------------------------------------ */
/* Staleness                                                           */
/* ------------------------------------------------------------------ */

export type EvidenceFreshness = "fresh" | "expired" | "future_dated";

export const DEFAULT_MAX_EVIDENCE_AGE_DAYS = 30;

export function evidenceExpiresAt(
  evidence: Pick<MarketEvidence, "retrievedAt">,
  maxAgeDays: number = DEFAULT_MAX_EVIDENCE_AGE_DAYS,
): string {
  if (!Number.isFinite(maxAgeDays) || maxAgeDays <= 0) {
    throw new ValidationError(`maxAgeDays must be positive, got: ${maxAgeDays}`);
  }
  const retrieved = parseIsoDate(evidence.retrievedAt, "retrievedAt").getTime();
  return new Date(retrieved + maxAgeDays * 86_400_000).toISOString();
}

export function evidenceFreshness(
  evidence: Pick<MarketEvidence, "retrievedAt">,
  now: Date,
  maxAgeDays: number = DEFAULT_MAX_EVIDENCE_AGE_DAYS,
): EvidenceFreshness {
  const retrieved = parseIsoDate(evidence.retrievedAt, "retrievedAt").getTime();
  if (retrieved > now.getTime()) return "future_dated";
  return now.getTime() > retrieved + maxAgeDays * 86_400_000 ? "expired" : "fresh";
}

/** Live = non-synthetic, sourced, dated, and fresh. Nothing else counts. */
export function isLiveEvidence(
  evidence: MarketEvidence,
  now: Date,
  maxAgeDays: number = DEFAULT_MAX_EVIDENCE_AGE_DAYS,
): boolean {
  return (
    evidence.synthetic === false &&
    evidence.sourceKind !== "synthetic_fixture" &&
    Boolean(evidence.source?.trim()) &&
    evidenceFreshness(evidence, now, maxAgeDays) === "fresh"
  );
}

/* ------------------------------------------------------------------ */
/* Evidence gate                                                       */
/* ------------------------------------------------------------------ */

export type OpportunityStage = "insufficient_evidence" | "candidate" | "approved_eligible";

export interface EvidenceGateResult {
  status: "sufficient_live_evidence" | "insufficient_live_evidence";
  /** Approval requires sufficient live evidence. Synthetic never approves. */
  canApprove: boolean;
  /** Highest stage this evidence set can support. */
  maxStage: OpportunityStage;
  liveCount: number;
  syntheticCount: number;
  expiredCount: number;
  lowConfidenceCount: number;
  reasons: string[];
  productionGo: false;
  verifiedRevenueMinor: 0;
}

export interface EvidenceGateOptions {
  now?: Date;
  maxAgeDays?: number;
  minLiveCount?: number;
  minConfidenceBps?: number;
}

export function evidenceGate(
  evidence: readonly MarketEvidence[],
  options: EvidenceGateOptions = {},
): EvidenceGateResult {
  const now = options.now ?? new Date();
  const maxAgeDays = options.maxAgeDays ?? DEFAULT_MAX_EVIDENCE_AGE_DAYS;
  const minLiveCount = options.minLiveCount ?? 1;
  const minConfidenceBps = options.minConfidenceBps ?? 5_000;
  if (!Number.isInteger(minLiveCount) || minLiveCount < 1) {
    throw new ValidationError(`minLiveCount must be a positive integer, got: ${minLiveCount}`);
  }

  let liveCount = 0;
  let syntheticCount = 0;
  let expiredCount = 0;
  let lowConfidenceCount = 0;
  for (const ev of evidence) {
    if (ev.synthetic || ev.sourceKind === "synthetic_fixture") {
      syntheticCount += 1;
      continue; // synthetic can never count as live, however fresh/confident
    }
    if (evidenceFreshness(ev, now, maxAgeDays) !== "fresh") {
      expiredCount += 1;
      continue;
    }
    if (ev.confidenceBps < minConfidenceBps) {
      lowConfidenceCount += 1;
      continue;
    }
    liveCount += 1;
  }

  const sufficient = liveCount >= minLiveCount;
  const reasons: string[] = [];
  if (!sufficient) {
    reasons.push(
      `insufficient_live_evidence: ${liveCount}/${minLiveCount} qualifying live evidence records`,
    );
    if (syntheticCount > 0) {
      reasons.push(
        `${syntheticCount} synthetic fixture record(s) present; synthetic evidence ` +
          "supports at most candidate and never counts as live",
      );
    }
    if (expiredCount > 0) reasons.push(`${expiredCount} expired/future-dated record(s) excluded`);
    if (lowConfidenceCount > 0) {
      reasons.push(
        `${lowConfidenceCount} record(s) below ${minConfidenceBps} bps confidence excluded`,
      );
    }
  }
  return {
    status: sufficient ? "sufficient_live_evidence" : "insufficient_live_evidence",
    canApprove: sufficient,
    maxStage: sufficient
      ? "approved_eligible"
      : evidence.length > 0
        ? "candidate"
        : "insufficient_evidence",
    liveCount,
    syntheticCount,
    expiredCount,
    lowConfidenceCount,
    reasons,
    productionGo: false,
    verifiedRevenueMinor: 0,
  };
}

/** Cap a requested stage at what the evidence actually supports. */
export function capOpportunityStage(
  requested: OpportunityStage,
  gate: EvidenceGateResult,
): { stage: OpportunityStage; capped: boolean; reason: string } {
  const rank: Record<OpportunityStage, number> = {
    insufficient_evidence: 0,
    candidate: 1,
    approved_eligible: 2,
  };
  if (rank[requested] <= rank[gate.maxStage]) {
    return { stage: requested, capped: false, reason: "within evidence-supported stage" };
  }
  return {
    stage: gate.maxStage,
    capped: true,
    reason:
      `Requested ${requested} exceeds evidence-supported ${gate.maxStage}; ` +
      "synthetic/expired/low-confidence evidence cannot raise an opportunity further",
  };
}

/* ------------------------------------------------------------------ */
/* Live ingestion gate (DataForSEO / GSC)                              */
/* ------------------------------------------------------------------ */

export interface LiveEvidenceRequest {
  workspaceId: string;
  opportunityId?: string | null;
  sourceKind: "dataforseo" | "gsc";
  query: string;
}

export interface LiveEvidenceConfig {
  /** Presence flags only — secret values never enter this module. */
  credentialsConfigured: boolean;
  approvalGranted: boolean;
  /**
   * Transport that would perform the outbound call and return raw evidence
   * fields. It is invoked ONLY when credentials + approval are present.
   */
  transport?: (
    request: LiveEvidenceRequest,
  ) => Promise<{ source: string; retrievedAt: string; confidenceBps: number; claim: string; metrics?: Record<string, number> }>;
}

export type LiveIngestResult =
  | {
      status: "not_configured";
      missing: string[];
      transportTouched: false;
      evidence: null;
      productionGo: false;
      verifiedRevenueMinor: 0;
    }
  | {
      status: "ingested_live";
      missing: [];
      transportTouched: true;
      evidence: MarketEvidence;
      productionGo: false;
      verifiedRevenueMinor: 0;
    };

export async function ingestLiveEvidence(
  request: LiveEvidenceRequest,
  config: LiveEvidenceConfig,
  deps: EvidenceDeps = {},
): Promise<LiveIngestResult> {
  assertWorkspaceId(request.workspaceId);
  assertNonEmpty(request.query ?? "", "query");
  if (!LIVE_SOURCE_KINDS.includes(request.sourceKind)) {
    throw new ValidationError(`sourceKind must be a live source (${LIVE_SOURCE_KINDS.join("|")})`);
  }
  const missing: string[] = [];
  if (!config.credentialsConfigured) missing.push(`${request.sourceKind}_credentials`);
  if (!config.approvalGranted) missing.push("owner_approval");
  if (!config.transport) missing.push("transport");
  if (missing.length > 0) {
    // Fail closed: transport untouched, no outbound, no invented volumes.
    return {
      status: "not_configured",
      missing,
      transportTouched: false,
      evidence: null,
      productionGo: false,
      verifiedRevenueMinor: 0,
    };
  }
  const raw = await config.transport!(request);
  // Validate transport output through the same rules; metrics pass through
  // only as supplied — absence stays absence.
  const clock = deps.clock ?? systemClock;
  const ids = deps.ids ?? uuidIdGenerator;
  const source = assertNonEmpty(raw.source ?? "", "source");
  if (SYNTHETIC_SOURCE_RE.test(source)) {
    throw new ValidationError("Live transport returned a fixture-labeled source; rejected");
  }
  if (!raw.retrievedAt?.trim()) {
    throw new ValidationError("Live transport returned undated evidence; rejected");
  }
  const retrievedAt = parseIsoDate(raw.retrievedAt, "retrievedAt");
  if (retrievedAt.getTime() > clock.now().getTime() + (deps.futureSkewMs ?? 5 * 60_000)) {
    throw new ValidationError("Live transport returned future-dated evidence; rejected");
  }
  if (!Number.isInteger(raw.confidenceBps) || raw.confidenceBps < 0 || raw.confidenceBps > 10_000) {
    throw new ValidationError(`confidenceBps out of range from transport: ${raw.confidenceBps}`);
  }
  validateMetrics(raw.metrics);
  return {
    status: "ingested_live",
    missing: [],
    transportTouched: true,
    evidence: {
      id: ids.next("ev"),
      workspaceId: request.workspaceId,
      opportunityId: request.opportunityId ?? null,
      source,
      sourceKind: request.sourceKind,
      retrievedAt: retrievedAt.toISOString(),
      confidenceBps: raw.confidenceBps,
      claim: assertNonEmpty(raw.claim ?? "", "claim"),
      synthetic: false,
      createdAt: clock.now().toISOString(),
      ...(raw.metrics !== undefined ? { metrics: { ...raw.metrics } } : {}),
    },
    productionGo: false,
    verifiedRevenueMinor: 0,
  };
}

/* ------------------------------------------------------------------ */
/* Workspace-scoped in-memory evidence store (sandbox)                 */
/* ------------------------------------------------------------------ */

export class MarketEvidenceStore {
  public readonly mode = "in_memory_sandbox" as const;
  private readonly records = new Map<string, MarketEvidence>();

  public add(evidence: MarketEvidence): MarketEvidence {
    assertWorkspaceId(evidence.workspaceId);
    const key = `${evidence.workspaceId}\u0000${evidence.id}`;
    this.records.set(key, cloneRecord(evidence));
    return cloneRecord(evidence);
  }

  public list(workspaceId: string, opportunityId?: string): MarketEvidence[] {
    const ws = assertWorkspaceId(workspaceId);
    return [...this.records.values()]
      .filter((r) => r.workspaceId === ws)
      .filter((r) => opportunityId === undefined || r.opportunityId === opportunityId)
      .sort((a, b) => (a.retrievedAt < b.retrievedAt ? -1 : 1))
      .map((r) => cloneRecord(r));
  }

  public gateForOpportunity(
    workspaceId: string,
    opportunityId: string,
    options: EvidenceGateOptions = {},
  ): EvidenceGateResult {
    return evidenceGate(this.list(workspaceId, opportunityId), options);
  }
}
