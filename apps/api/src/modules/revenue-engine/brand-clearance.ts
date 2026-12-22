import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import { BRANDS, type BrandId } from "./business-registry.js";
import { assertNonEmpty, normalizeFingerprintText } from "./types.js";

/**
 * Layer 12 — brand clearance harness (offline fixtures, fail-closed).
 *
 * Covers the eight Trinity brands (Press / Digital / Assets / Academy /
 * Automate / Labs / Goods / Media) from business-registry.
 *
 * Invariants:
 * - The registry below is an OFFLINE FIXTURE registry for harness testing.
 *   Its entries are labeled fixtures, not real trademark-office or domain
 *   registrar results, and must never be presented as such.
 * - Verdicts are only `clear_fixture_only`, `conflict_found`, or
 *   `live_check_required`. There is deliberately no "cleared" verdict:
 *   fixtures alone can never clear a brand.
 * - Public use is blocked until a live trademark/domain check AND counsel
 *   review are both completed.
 * - Live lookup is gated: without credentials + approval it returns
 *   `not_configured` and the transport is never touched (no outbound).
 * - Similarity scoring is deterministic (normalized token overlap +
 *   Levenshtein ratio), so results are reproducible in tests/audits.
 */

export type ClearanceVerdict =
  | "clear_fixture_only"
  | "conflict_found"
  | "live_check_required";

export interface FixtureRegistryEntry {
  mark: string;
  kind: "trademark" | "domain" | "business_name";
  /** Fixture jurisdiction label; not a real registry claim. */
  jurisdiction: string;
  domains: readonly string[];
  /** Always true: this registry is fixtures, not live registry data. */
  fixture: true;
  note: string;
}

/**
 * Offline fixture conflicts used to exercise the harness. These are
 * synthetic near-matches for testing the scoring/verdict logic — they are
 * NOT assertions about real-world trademark ownership.
 */
export const FIXTURE_REGISTRY: readonly FixtureRegistryEntry[] = [
  {
    mark: "Trinity Pressworks",
    kind: "trademark",
    jurisdiction: "fixture",
    domains: ["trinitypressworks.example"],
    fixture: true,
    note: "Synthetic fixture near-match for Trinity Press harness testing",
  },
  {
    mark: "Trinity Academy Online",
    kind: "trademark",
    jurisdiction: "fixture",
    domains: ["trinityacademy.example"],
    fixture: true,
    note: "Synthetic fixture conflict for Trinity Academy harness testing",
  },
  {
    mark: "Trinity Labs",
    kind: "domain",
    jurisdiction: "fixture",
    domains: ["trinitylabs.example", "trinitylabs.com.example"],
    fixture: true,
    note: "Synthetic fixture domain conflict for Trinity Labs harness testing",
  },
  {
    mark: "Trinity Media Group",
    kind: "business_name",
    jurisdiction: "fixture",
    domains: ["trinitymediagroup.example"],
    fixture: true,
    note: "Synthetic fixture near-match for Trinity Media harness testing",
  },
  {
    mark: "Trinity Goods Co",
    kind: "business_name",
    jurisdiction: "fixture",
    domains: ["trinitygoodsco.example"],
    fixture: true,
    note: "Synthetic fixture near-match for Trinity Goods harness testing",
  },
];

export const CONFLICT_THRESHOLD_BPS = 8_500;
export const REVIEW_THRESHOLD_BPS = 6_000;

/* ------------------------------------------------------------------ */
/* Deterministic similarity                                            */
/* ------------------------------------------------------------------ */

function levenshtein(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  let prev = Array.from({ length: cols }, (_, j) => j);
  for (let i = 1; i < rows; i += 1) {
    const curr = [i];
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    prev = curr;
  }
  return prev[cols - 1]!;
}

/**
 * Similarity in basis points [0, 10000]: max of token-overlap (Jaccard on
 * normalized tokens, with containment bonus via overlap coefficient) and
 * Levenshtein ratio on the spaceless normalized strings. Deterministic.
 */
export function similarityBps(a: string, b: string): number {
  const na = normalizeFingerprintText(a);
  const nb = normalizeFingerprintText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 10_000;
  const tokensA = new Set(na.split(" "));
  const tokensB = new Set(nb.split(" "));
  const intersection = [...tokensA].filter((t) => tokensB.has(t)).length;
  const overlap = intersection / Math.min(tokensA.size, tokensB.size);
  const compactA = na.replace(/ /g, "");
  const compactB = nb.replace(/ /g, "");
  const levRatio =
    1 - levenshtein(compactA, compactB) / Math.max(compactA.length, compactB.length);
  return Math.round(Math.max(overlap, levRatio) * 10_000);
}

export function brandSlug(displayName: string): string {
  return normalizeFingerprintText(displayName).replace(/ /g, "");
}

export interface DomainCandidate {
  domain: string;
  status: "fixture_taken" | "fixture_unknown_live_check_required";
  fixture: true;
}

export function domainCandidates(
  candidateName: string,
  registry: readonly FixtureRegistryEntry[] = FIXTURE_REGISTRY,
  tlds: readonly string[] = ["com", "co", "io"],
): DomainCandidate[] {
  const slug = brandSlug(assertNonEmpty(candidateName, "candidateName"));
  const taken = new Set(registry.flatMap((e) => e.domains.map((d) => d.toLowerCase())));
  return tlds.map((tld) => {
    const domain = `${slug}.${tld}`;
    return {
      domain,
      // A fixture entry ending in .example naming this slug+tld counts as a
      // fixture conflict; everything else is honestly unknown, not "free".
      status: taken.has(domain) || taken.has(`${domain}.example`)
        ? ("fixture_taken" as const)
        : ("fixture_unknown_live_check_required" as const),
      fixture: true as const,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Clearance check                                                     */
/* ------------------------------------------------------------------ */

export interface ClearanceMatch {
  mark: string;
  kind: FixtureRegistryEntry["kind"];
  similarityBps: number;
  fixture: true;
  note: string;
}

export interface BrandClearance {
  candidate: string;
  brandId: BrandId | null;
  verdict: ClearanceVerdict;
  matches: ClearanceMatch[];
  domains: DomainCandidate[];
  /** Fixtures can never authorize public use. Always false here. */
  publicUseAllowed: false;
  requiresLiveCheck: true;
  requiresCounsel: true;
  basis: "offline_fixture_registry_only";
  reasons: string[];
  productionGo: false;
}

export interface ClearanceOptions {
  registry?: readonly FixtureRegistryEntry[];
  conflictThresholdBps?: number;
  reviewThresholdBps?: number;
}

function titleCaseBrand(displayName: string): string {
  return displayName
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function checkBrandClearance(
  candidate: string | BrandId,
  options: ClearanceOptions = {},
): BrandClearance {
  const registry = options.registry ?? FIXTURE_REGISTRY;
  const conflictThreshold = options.conflictThresholdBps ?? CONFLICT_THRESHOLD_BPS;
  const reviewThreshold = options.reviewThresholdBps ?? REVIEW_THRESHOLD_BPS;
  if (
    !Number.isInteger(conflictThreshold) ||
    !Number.isInteger(reviewThreshold) ||
    reviewThreshold < 0 ||
    conflictThreshold > 10_000 ||
    reviewThreshold >= conflictThreshold
  ) {
    throw new ValidationError("Thresholds must satisfy 0 <= review < conflict <= 10000 bps");
  }
  const brand = BRANDS.find((b) => b.id === candidate);
  const candidateName = brand
    ? titleCaseBrand(brand.displayName)
    : assertNonEmpty(candidate, "candidate");

  const matches: ClearanceMatch[] = registry
    .map((entry) => ({
      mark: entry.mark,
      kind: entry.kind,
      similarityBps: similarityBps(candidateName, entry.mark),
      fixture: true as const,
      note: entry.note,
    }))
    .filter((m) => m.similarityBps >= reviewThreshold)
    .sort((a, b) => b.similarityBps - a.similarityBps || (a.mark < b.mark ? -1 : 1));

  const domains = domainCandidates(candidateName, registry);
  const fixtureDomainTaken = domains.some((d) => d.status === "fixture_taken");
  const top = matches[0];

  let verdict: ClearanceVerdict;
  const reasons: string[] = [
    "Basis is the offline fixture registry only; this is not a trademark-office or registrar result",
    "Public use blocked until live trademark/domain check + counsel review",
  ];
  if ((top && top.similarityBps >= conflictThreshold) || fixtureDomainTaken) {
    verdict = "conflict_found";
    if (top && top.similarityBps >= conflictThreshold) {
      reasons.push(
        `Fixture conflict: "${top.mark}" similarity ${top.similarityBps} bps >= ${conflictThreshold} bps`,
      );
    }
    if (fixtureDomainTaken) reasons.push("Fixture domain conflict for a candidate domain");
  } else if (top) {
    verdict = "live_check_required";
    reasons.push(
      `Fixture near-match "${top.mark}" at ${top.similarityBps} bps requires live check before any use`,
    );
  } else {
    verdict = "clear_fixture_only";
    reasons.push(
      "No fixture conflicts found; this is clear_fixture_only, never cleared — live check still required",
    );
  }

  return {
    candidate: candidateName,
    brandId: brand?.id ?? null,
    verdict,
    matches,
    domains,
    publicUseAllowed: false,
    requiresLiveCheck: true,
    requiresCounsel: true,
    basis: "offline_fixture_registry_only",
    reasons,
    productionGo: false,
  };
}

/** Fixture clearance for all eight Trinity brands. */
export function checkAllTrinityBrands(options: ClearanceOptions = {}): BrandClearance[] {
  return BRANDS.map((b) => checkBrandClearance(b.id, options));
}

/**
 * Public use requires BOTH a completed live check and counsel approval,
 * and no fixture conflict. Fixture-only clearance is always blocked.
 */
export function assertPublicUseAllowed(
  clearance: BrandClearance,
  gates: { liveCheckCompleted: boolean; counselApproved: boolean },
): { publicUseAllowed: true; candidate: string } {
  if (clearance.verdict === "conflict_found") {
    throw new PolicyBlockedError(
      `Public use of "${clearance.candidate}" blocked: fixture conflict_found must be resolved first`,
      "APPROVAL_REQUIRED",
    );
  }
  const missing: string[] = [];
  if (!gates.liveCheckCompleted) missing.push("live trademark/domain check");
  if (!gates.counselApproved) missing.push("counsel review");
  if (missing.length > 0) {
    throw new PolicyBlockedError(
      `Public use of "${clearance.candidate}" blocked: fixture-only clearance ` +
        `(${clearance.verdict}) is never sufficient; missing ${missing.join(" + ")}`,
      "APPROVAL_REQUIRED",
    );
  }
  return { publicUseAllowed: true, candidate: clearance.candidate };
}

/* ------------------------------------------------------------------ */
/* Live lookup gate                                                    */
/* ------------------------------------------------------------------ */

export interface LiveBrandLookupConfig {
  /** Presence flags only — secret values never enter this module. */
  credentialsConfigured: boolean;
  approvalGranted: boolean;
  transport?: (candidate: string) => Promise<{ verdict: string; detail: string }>;
}

export type LiveBrandLookupResult =
  | {
      status: "not_configured";
      missing: string[];
      transportTouched: false;
      candidate: string;
      publicUseAllowed: false;
      productionGo: false;
    }
  | {
      status: "live_result_received_requires_counsel";
      missing: [];
      transportTouched: true;
      candidate: string;
      liveVerdict: string;
      detail: string;
      publicUseAllowed: false;
      productionGo: false;
    };

export async function liveBrandLookup(
  candidate: string | BrandId,
  config: LiveBrandLookupConfig,
): Promise<LiveBrandLookupResult> {
  const brand = BRANDS.find((b) => b.id === candidate);
  const candidateName = brand
    ? titleCaseBrand(brand.displayName)
    : assertNonEmpty(candidate, "candidate");
  const missing: string[] = [];
  if (!config.credentialsConfigured) missing.push("trademark_domain_lookup_credentials");
  if (!config.approvalGranted) missing.push("owner_approval");
  if (!config.transport) missing.push("transport");
  if (missing.length > 0) {
    return {
      status: "not_configured",
      missing,
      transportTouched: false,
      candidate: candidateName,
      publicUseAllowed: false,
      productionGo: false,
    };
  }
  const result = await config.transport!(candidateName);
  // Even a live result does not authorize public use on its own: counsel
  // review remains a separate mandatory gate.
  return {
    status: "live_result_received_requires_counsel",
    missing: [],
    transportTouched: true,
    candidate: candidateName,
    liveVerdict: assertNonEmpty(result.verdict ?? "", "live verdict"),
    detail: result.detail ?? "",
    publicUseAllowed: false,
    productionGo: false,
  };
}
