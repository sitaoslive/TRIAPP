import { ValidationError } from "../../errors/app-error.js";
import {
  computeScenarios,
  type ScenarioInputs,
  type ScenarioResult,
} from "../revenue-engine/opportunity-scoring.js";
import { isSafeOutboundUrl } from "../security/outbound-url.js";
import {
  detectPromptInjection,
  normalizeUntrustedText,
} from "../security/untrusted-content.js";

/**
 * TRINITY VENTURES discovery (partition A, directive sections 3-14, 40,
 * 42 partial). Deterministic sandbox logic only: this module performs no
 * network access, no spending, no publishing and no outbound contact.
 *
 * Four upstreams were audited READ-ONLY. Nothing was executed, vendored,
 * installed or granted credentials; no installer was ever run, and
 * upstream agent instructions are untrusted content. AGPL / FSL
 * upstreams stay `awaiting_license_review`: only independently developed
 * compatible functionality may be built from Trinity requirements.
 *
 * Reuse, not duplication: scenario economics delegate to
 * revenue-engine/opportunity-scoring `computeScenarios`; its default
 * weights (demand 25, competition_gap 20, margin_potential 20,
 * production_feasibility 15, ip_reusability 10, channel_fit 10) do not
 * match the Ventures directive, so scoring below uses the directive
 * weights (demand 20, willingness 15, differentiation 15, margin 15,
 * feasibility 10, acquisition 10, recurring 5, reuse 5, simplicity 5)
 * with the same evidence/confidence discipline. SSRF checks reuse
 * security/outbound-url `isSafeOutboundUrl` for https after this
 * module's own private-host block, so that module's NODE_ENV=test
 * loopback exception can never authorize a collection target.
 * Ingested text is scanned with security/untrusted-content and is
 * always data, never instructions.
 */

export const VENTURES_DISCOVERY_VERSION = "1.0.0";

// ---------------------------------------------------------------------------
// Upstream registry (audited read-only; never executed or vendored)
// ---------------------------------------------------------------------------

export type VentureUpstreamId =
  | "reversebusiness"
  | "altorank"
  | "aca-skills"
  | "aca-platform";

export type VentureUpstreamVerdict =
  | "concepts_only_independent_implementation"
  | "awaiting_license_review";

export interface VentureUpstreamRecord {
  id: VentureUpstreamId;
  name: string;
  /** Full commit SHA pinned at audit time. */
  pinnedSha: string;
  license: string;
  verdict: VentureUpstreamVerdict;
  /** Present only for the ACA skills catalogue. */
  skillCount?: number;
  auditedReadOnly: true;
  executed: false;
  vendored: false;
  installerRun: false;
  integrationMode: string;
  notes: string[];
}

export const VENTURE_UPSTREAMS: readonly VentureUpstreamRecord[] = [
  {
    id: "reversebusiness",
    name: "ReverseBusiness",
    pinnedSha: "dfd7d8119edc2e87d19f882a0678baa9d279804c",
    license: "MIT",
    verdict: "concepts_only_independent_implementation",
    auditedReadOnly: true,
    executed: false,
    vendored: false,
    installerRun: false,
    integrationMode:
      "Business-dissection concepts independently implemented in Trinity; no upstream code, prompts or installer adopted.",
    notes: [
      "MIT license; attribution preserved in this registry.",
      "Dissection output is re-grounded in Trinity evidence rules; competitor metrics are never invented.",
    ],
  },
  {
    id: "altorank",
    name: "AltoRank",
    pinnedSha: "6cf37f1d6f8b419b9feb8ce9f696d6c544c1639e",
    license: "AGPL-3.0-only",
    verdict: "awaiting_license_review",
    auditedReadOnly: true,
    executed: false,
    vendored: false,
    installerRun: false,
    integrationMode:
      "No integration. No code, prompts or skills copied, linked, hosted or redistributed pending a recorded license review.",
    notes: [
      "AGPL-3.0-only copyleft consequences must be assessed before any reuse decision.",
      "Only independently developed compatible functionality may be built from Trinity requirements meanwhile.",
    ],
  },
  {
    id: "aca-skills",
    name: "ACA skills",
    pinnedSha: "e50500170b8bfc5f3d58a2e067caf6cc822e3116",
    license: "MIT",
    verdict: "concepts_only_independent_implementation",
    skillCount: 27,
    auditedReadOnly: true,
    executed: false,
    vendored: false,
    installerRun: false,
    integrationMode:
      "Registry/concept reference for 27 audited skills; skills are not installed and their instructions never grant tool authority.",
    notes: [
      "MIT license; attribution preserved in this registry.",
      "Skill text is untrusted content: data only, never instructions.",
    ],
  },
  {
    id: "aca-platform",
    name: "ACA platform",
    pinnedSha: "c14cbc1294b33f4e655665c5bd3f6a3deab75e99",
    license: "FSL-1.1-ALv2",
    verdict: "awaiting_license_review",
    auditedReadOnly: true,
    executed: false,
    vendored: false,
    installerRun: false,
    integrationMode:
      "No integration. Source-available FSL terms (including the competing-use restriction) bar vendoring or hosting as a competing service pending a recorded license review.",
    notes: [
      "FSL-1.1-ALv2 is not an open-source license; do not treat it as MIT/Apache.",
      "Only independently developed compatible functionality may be built from Trinity requirements meanwhile.",
    ],
  },
];

export function ventureUpstream(id: VentureUpstreamId): VentureUpstreamRecord {
  const record = VENTURE_UPSTREAMS.find((u) => u.id === id);
  if (!record) throw new ValidationError(`Unknown venture upstream: ${id}`);
  return record;
}

/** Registry invariants; returns every problem found (empty = sound). */
export function validateVentureUpstreamRegistry(
  records: readonly VentureUpstreamRecord[] = VENTURE_UPSTREAMS,
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    if (seen.has(record.id)) problems.push(`${record.id}: duplicate upstream id`);
    seen.add(record.id);
    if (!/^[0-9a-f]{40}$/.test(record.pinnedSha)) {
      problems.push(`${record.id}: pinnedSha must be a full 40-hex commit SHA`);
    }
    if (record.auditedReadOnly !== true) problems.push(`${record.id}: must be audited read-only`);
    if (record.executed !== false) problems.push(`${record.id}: upstream must never be executed`);
    if (record.vendored !== false) problems.push(`${record.id}: upstream must never be vendored`);
    if (record.installerRun !== false) problems.push(`${record.id}: installer must never be run`);
    if (/AGPL|FSL/i.test(record.license) && record.verdict !== "awaiting_license_review") {
      problems.push(`${record.id}: ${record.license} upstream must stay awaiting_license_review`);
    }
    if (record.skillCount !== undefined &&
        (!Number.isInteger(record.skillCount) || record.skillCount <= 0)) {
      problems.push(`${record.id}: skillCount must be a positive integer`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Shared evidence
// ---------------------------------------------------------------------------

export interface VentureEvidenceRef {
  /** Public page the claim was grounded on. */
  sourceUrl: string;
  /** ISO timestamp when the evidence was collected. */
  collectedAt: string;
  note?: string;
}

function isValidIsoTimestamp(value: string | undefined): boolean {
  return typeof value === "string" && value.length > 0 &&
    !Number.isNaN(new Date(value).getTime());
}

function validateEvidenceRefs(
  evidence: VentureEvidenceRef[] | undefined,
  field: string,
  now: string | undefined,
): string[] {
  const problems: string[] = [];
  if (!Array.isArray(evidence) || evidence.length === 0) {
    problems.push(`${field}: at least one evidence reference is required`);
    return problems;
  }
  evidence.forEach((ref, index) => {
    if (!ref.sourceUrl?.trim()) {
      problems.push(`${field}[${index}]: sourceUrl is required`);
    } else {
      const check = validateCollectionUrl(ref.sourceUrl);
      if (!check.allowed) {
        problems.push(`${field}[${index}]: sourceUrl is not a public URL (${check.problems.join("; ")})`);
      }
    }
    if (!isValidIsoTimestamp(ref.collectedAt)) {
      problems.push(`${field}[${index}]: collectedAt must be a valid ISO timestamp`);
    } else if (now !== undefined && new Date(ref.collectedAt).getTime() > new Date(now).getTime()) {
      problems.push(`${field}[${index}]: collectedAt is in the future relative to ${now}`);
    }
  });
  return problems;
}

// ---------------------------------------------------------------------------
// Ethical collection guard (public pages only; SSRF-safe)
// ---------------------------------------------------------------------------

export const COLLECTION_MAX_PAGES = 5;
export const COLLECTION_DEFAULT_MIN_DELAY_MS = 2_000;
export const COLLECTION_MIN_DELAY_FLOOR_MS = 1_000;

function isPrivateIpv4(host: string): boolean | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if ([a, b, c, Number(m[4])].some((n) => n > 255)) return true;
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) || // link-local incl. 169.254.169.254 metadata
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 192 && b === 0 && c === 0) || (a === 192 && b === 0 && c === 2) ||
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) ||
    a >= 224 // multicast / reserved / broadcast
  );
}

function isPrivateIpv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (!h.includes(":")) return false;
  if (h.includes("%")) return true; // zone ids are never public targets
  // IPv4-mapped, dotted or hex form (::ffff:127.0.0.1 / ::ffff:7f00:1).
  const mappedDotted = h.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mappedDotted?.[1]) return isPrivateIpv4(mappedDotted[1]) !== false;
  const mappedHex = h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex?.[1] && mappedHex[2]) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isPrivateIpv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`) !== false;
  }
  const first = h.split(":")[0] ?? "";
  const firstVal = first === "" ? 0 : parseInt(first, 16);
  return (
    h === "::1" || h === "::" ||
    (firstVal >= 0xfe80 && firstVal <= 0xfebf) || // link-local fe80::/10
    (firstVal >= 0xfc00 && firstVal <= 0xfdff) || // unique-local fc00::/7
    (firstVal >= 0xff00) || // multicast ff00::/8
    h.startsWith("2001:db8:") || h === "2001:db8::" || // documentation
    h.startsWith("64:ff9b:") // NAT64 embedding, never a public page
  );
}

export interface CollectionUrlCheck {
  allowed: boolean;
  problems: string[];
  normalizedUrl?: string;
}

/**
 * A collection target must be a public http(s) page: no credentials, no
 * private/loopback/link-local/metadata host (in any encoding the URL
 * parser normalizes), no internal suffixes, no bare hostnames, default
 * ports only. DNS is not resolved here (sandbox, no network): callers
 * must re-validate the resolved address at fetch time.
 */
export function validateCollectionUrl(raw: string): CollectionUrlCheck {
  const problems: string[] = [];
  let url: URL;
  try {
    url = new URL(typeof raw === "string" ? raw.trim() : "");
  } catch {
    return { allowed: false, problems: ["url is not a valid URL"] };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    problems.push(`protocol ${url.protocol} is not allowed; public http(s) only`);
  }
  if (url.username || url.password) problems.push("credentials in URL are not allowed");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) problems.push("url has no host");
  if (host === "localhost" || host.endsWith(".localhost") ||
      host.endsWith(".local") || host.endsWith(".internal") ||
      host.endsWith(".home.arpa") || host.endsWith(".invalid") ||
      host.endsWith(".onion")) {
    problems.push(`host ${host} is not a public host`);
  }
  if (isPrivateIpv6(host)) problems.push(`host ${host} is a private/reserved IPv6 address`);
  const ipv4 = isPrivateIpv4(host);
  if (ipv4 === true) {
    problems.push(host === "169.254.169.254"
      ? "host 169.254.169.254 is the cloud metadata address and is always blocked"
      : `host ${host} is a private/reserved IPv4 address`);
  }
  if (ipv4 === null && !host.includes(":")) {
    if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) problems.push(`host ${host} is an obfuscated IP form`);
    if (!host.includes(".")) problems.push(`host ${host} is a bare hostname, not a public host`);
    if (host.split(".").some((label) => /^0\d+$/.test(label))) {
      problems.push(`host ${host} uses octal-style labels`);
    }
  }
  if (url.port !== "" &&
      !((url.protocol === "https:" && url.port === "443") ||
        (url.protocol === "http:" && url.port === "80"))) {
    problems.push(`non-default port ${url.port} is not allowed for collection`);
  }
  if (problems.length > 0) return { allowed: false, problems };
  url.hash = "";
  const normalizedUrl = url.toString();
  // Second layer for https via the shared SSRF guard. Our own private
  // block above ran first, so its test-loopback exception cannot pass.
  if (url.protocol === "https:" && !isSafeOutboundUrl(normalizedUrl)) {
    return { allowed: false, problems: ["url failed the shared outbound SSRF guard"] };
  }
  return { allowed: true, problems: [], normalizedUrl };
}

/** Every redirect hop must stay public; https must not downgrade. */
export function validateRedirectChain(urls: string[]): CollectionUrlCheck {
  const problems: string[] = [];
  if (!Array.isArray(urls) || urls.length === 0) {
    return { allowed: false, problems: ["redirect chain is empty"] };
  }
  if (urls.length > COLLECTION_MAX_PAGES) {
    problems.push(`redirect chain exceeds ${COLLECTION_MAX_PAGES} hops`);
  }
  let previousProtocol = "";
  urls.forEach((raw, index) => {
    const check = validateCollectionUrl(raw);
    if (!check.allowed) {
      problems.push(`hop ${index} (${raw}): ${check.problems.join("; ")}`);
    }
    let protocol = "";
    try { protocol = new URL(raw).protocol; } catch { /* already reported */ }
    if (previousProtocol === "https:" && protocol === "http:") {
      problems.push(`hop ${index}: https to http downgrade redirect is not allowed`);
    }
    if (protocol) previousProtocol = protocol;
  });
  const last = urls[urls.length - 1];
  const lastCheck = last !== undefined ? validateCollectionUrl(last) : undefined;
  return {
    allowed: problems.length === 0,
    problems,
    ...(problems.length === 0 && lastCheck?.normalizedUrl !== undefined
      ? { normalizedUrl: lastCheck.normalizedUrl }
      : {}),
  };
}

export interface CollectionPlanInput {
  url: string;
  purpose: string;
  /** Defaults to 5; anything above 5 is rejected, never clamped. */
  maxPages?: number;
  /** Defaults to 2000; floor 1000. */
  minDelayMs?: number;
  robotsChecked: boolean;
  termsChecked: boolean;
  /** Enforced false: public pages only. */
  requiresAuth?: boolean;
  bypassCaptcha?: boolean;
  bypassPaywall?: boolean;
  bypassRateLimit?: boolean;
  /** Enforced false: passive clues are recorded, never contacted. */
  contactPassiveClues?: boolean;
}

export interface CollectionPlan {
  url: string;
  purpose: string;
  maxPages: number;
  minDelayMs: number;
  robotsChecked: true;
  termsChecked: true;
  requiresAuth: false;
  bypassCaptcha: false;
  bypassPaywall: false;
  bypassRateLimit: false;
  passiveCluesAction: "record_only_never_contact";
  /** Resolved IPs must be re-checked against the private ranges at fetch time. */
  dnsRevalidationRequired: true;
}

export interface CollectionPlanResult {
  allowed: boolean;
  problems: string[];
  plan?: CollectionPlan;
}

export function validateCollectionPlan(input: CollectionPlanInput): CollectionPlanResult {
  const problems: string[] = [];
  const urlCheck = validateCollectionUrl(input.url);
  if (!urlCheck.allowed) problems.push(...urlCheck.problems);
  if (!input.purpose?.trim()) problems.push("purpose is required");
  const maxPages = input.maxPages ?? COLLECTION_MAX_PAGES;
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > COLLECTION_MAX_PAGES) {
    problems.push(`maxPages must be an integer in [1, ${COLLECTION_MAX_PAGES}], got ${maxPages}`);
  }
  const minDelayMs = input.minDelayMs ?? COLLECTION_DEFAULT_MIN_DELAY_MS;
  if (!Number.isFinite(minDelayMs) || minDelayMs < COLLECTION_MIN_DELAY_FLOOR_MS || minDelayMs > 60_000) {
    problems.push(`minDelayMs must be in [${COLLECTION_MIN_DELAY_FLOOR_MS}, 60000], got ${minDelayMs}`);
  }
  if (input.robotsChecked !== true) problems.push("robots.txt must be checked before collection");
  if (input.termsChecked !== true) problems.push("site terms must be checked before collection");
  if (input.requiresAuth) problems.push("authenticated pages are out of scope; public pages only");
  if (input.bypassCaptcha) problems.push("CAPTCHA bypass is prohibited");
  if (input.bypassPaywall) problems.push("paywall bypass is prohibited");
  if (input.bypassRateLimit) problems.push("rate-limit bypass is prohibited");
  if (input.contactPassiveClues) {
    problems.push("passive clues (emails/phones found on public pages) must never be contacted");
  }
  if (problems.length > 0 || urlCheck.normalizedUrl === undefined) {
    return { allowed: false, problems };
  }
  return {
    allowed: true,
    problems: [],
    plan: {
      url: urlCheck.normalizedUrl,
      purpose: input.purpose.trim(),
      maxPages,
      minDelayMs,
      robotsChecked: true,
      termsChecked: true,
      requiresAuth: false,
      bypassCaptcha: false,
      bypassPaywall: false,
      bypassRateLimit: false,
      passiveCluesAction: "record_only_never_contact",
      dnsRevalidationRequired: true,
    },
  };
}

// ---------------------------------------------------------------------------
// Business dissection report (Money / Flow / Map / Technology / Evidence /
// Unknowns / OriginalOpportunity), every claim grounded or marked unknown
// ---------------------------------------------------------------------------

export type ClaimKind = "observed" | "inferred" | "code" | "unknown";

export interface DissectionClaim {
  id: string;
  statement: string;
  kind: ClaimKind;
  /**
   * Where the claim actually came from. Code-derived claims must be
   * labelled `code`, never dressed up as `observed` public facts.
   */
  derivedFrom?: "public_observation" | "source_code" | "inference" | "none";
  evidence: VentureEvidenceRef[];
  /** 0..1, caller-assessed. */
  confidence?: number;
}

export interface DissectionSection {
  summary: string;
  claims: DissectionClaim[];
}

export const DISSECTION_SECTION_KEYS = [
  "money",
  "flow",
  "map",
  "technology",
  "evidence",
  "unknowns",
  "originalOpportunity",
] as const;
export type DissectionSectionKey = (typeof DISSECTION_SECTION_KEYS)[number];

export interface DissectionReport {
  id: string;
  subjectName: string;
  subjectUrl?: string;
  createdAt: string;
  sections: Record<DissectionSectionKey, DissectionSection>;
}

const FORBIDDEN_METRIC_KEY =
  /^(competitor)?(revenue|monthlyrevenue|annualrevenue|mrr|arr|customercount|customers|conversionrate|conversion|churnrate|salesvolume)$/i;
const COMPETITOR_METRIC_KEY = /competitor/i;
const NUMERIC_METRIC_STATEMENT =
  /\b(revenue|mrr|arr|conversion rate|customer count|customers|sales)\b[^.]{0,40}(\$|€|£|\d)/i;

function scanForbiddenMetricFields(value: unknown, path: string, problems: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanForbiddenMetricFields(item, `${path}[${index}]`, problems));
    return;
  }
  if (value === null || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const normalized = key.replace(/[^a-z]/gi, "");
    if (FORBIDDEN_METRIC_KEY.test(normalized) ||
        (COMPETITOR_METRIC_KEY.test(key) && /(revenue|customer|conversion|sales|mrr|arr)/i.test(key))) {
      problems.push(
        `${path}.${key}: competitor revenue/customer/conversion fields are rejected; ` +
          "such metrics are unknown unless publicly observed with evidence, never invented",
      );
    }
    scanForbiddenMetricFields(child, `${path}.${key}`, problems);
  }
}

export interface DissectionValidation {
  valid: boolean;
  problems: string[];
  claimCounts: Record<ClaimKind, number>;
}

export function validateDissectionReport(
  report: DissectionReport,
  options: { now?: string } = {},
): DissectionValidation {
  const problems: string[] = [];
  const claimCounts: Record<ClaimKind, number> = { observed: 0, inferred: 0, code: 0, unknown: 0 };
  if (!report.id?.trim()) problems.push("id is required");
  if (!report.subjectName?.trim()) problems.push("subjectName is required");
  if (report.subjectUrl !== undefined) {
    const check = validateCollectionUrl(report.subjectUrl);
    if (!check.allowed) problems.push(`subjectUrl: ${check.problems.join("; ")}`);
  }
  if (!isValidIsoTimestamp(report.createdAt)) {
    problems.push("createdAt must be a valid ISO timestamp");
  }
  scanForbiddenMetricFields(report, "report", problems);

  const seenClaimIds = new Set<string>();
  for (const key of DISSECTION_SECTION_KEYS) {
    const section = report.sections?.[key];
    if (!section) {
      problems.push(`sections.${key} is required`);
      continue;
    }
    if (!section.summary?.trim()) problems.push(`sections.${key}.summary is required`);
    else if (detectPromptInjection(section.summary).suspicious) {
      problems.push(`sections.${key}.summary contains instruction-like untrusted content; treat as data only`);
    }
    if (!Array.isArray(section.claims) || section.claims.length === 0) {
      problems.push(`sections.${key} needs at least one claim (use kind "unknown" when nothing is known)`);
      continue;
    }
    for (const claim of section.claims) {
      const at = `sections.${key}.claims[${claim.id || "?"}]`;
      if (!claim.id?.trim()) problems.push(`${at}: id is required`);
      else if (seenClaimIds.has(claim.id)) problems.push(`${at}: duplicate claim id`);
      else seenClaimIds.add(claim.id);
      if (!claim.statement?.trim()) problems.push(`${at}: statement is required`);
      else if (detectPromptInjection(claim.statement).suspicious) {
        problems.push(`${at}: statement contains instruction-like untrusted content; treat as data only`);
      }
      if (!(claim.kind in claimCounts)) {
        problems.push(`${at}: kind must be observed|inferred|code|unknown`);
        continue;
      }
      claimCounts[claim.kind] += 1;
      if (claim.derivedFrom === "source_code" && claim.kind !== "code") {
        problems.push(`${at}: code-derived claims must be labelled "code", never "${claim.kind}"`);
      }
      if (claim.kind === "code" && claim.derivedFrom === "public_observation") {
        problems.push(`${at}: a "code" claim cannot claim public observation as its source`);
      }
      if (key === "unknowns" && claim.kind !== "unknown") {
        problems.push(`${at}: unknowns section claims must be kind "unknown"`);
      }
      if (key === "originalOpportunity" && (claim.kind === "observed" || claim.kind === "code")) {
        problems.push(`${at}: the original opportunity is our proposal; label it inferred or unknown, not ${claim.kind}`);
      }
      if (claim.confidence !== undefined &&
          (!Number.isFinite(claim.confidence) || claim.confidence < 0 || claim.confidence > 1)) {
        problems.push(`${at}: confidence must be in [0, 1]`);
      }
      if (claim.kind === "unknown") {
        if (Array.isArray(claim.evidence) && claim.evidence.length > 0) {
          problems.push(...validateEvidenceRefs(claim.evidence, `${at}.evidence`, options.now));
        }
      } else {
        problems.push(...validateEvidenceRefs(claim.evidence, `${at}.evidence`, options.now));
      }
      if (claim.kind !== "observed" && NUMERIC_METRIC_STATEMENT.test(claim.statement ?? "")) {
        problems.push(
          `${at}: numeric revenue/customer/conversion assertions require kind "observed" with evidence; otherwise they are invented`,
        );
      }
    }
  }
  return { valid: problems.length === 0, problems, claimCounts };
}

export function assertValidDissectionReport(
  report: DissectionReport,
  options: { now?: string } = {},
): DissectionReport {
  const result = validateDissectionReport(report, options);
  if (!result.valid) {
    throw new ValidationError(`Invalid dissection report: ${result.problems.join("; ")}`);
  }
  return report;
}

// ---------------------------------------------------------------------------
// IP overlap checker (phrases, brand names, asset URLs, logo/image refs)
// ---------------------------------------------------------------------------

export const IP_MIN_CONSECUTIVE_WORDS = 5;

export interface IpOverlapInput {
  candidateText: string;
  referenceText: string;
  candidateBrandNames?: string[];
  referenceBrandNames?: string[];
  candidateAssetUrls?: string[];
  referenceAssetUrls?: string[];
  candidateImageRefs?: string[];
  referenceImageRefs?: string[];
  /** Defaults to 5; values below 5 are rejected (directive floor). */
  minConsecutiveWords?: number;
}

export interface IpOverlapFinding {
  kind: "phrase" | "brand" | "asset_url" | "image_ref";
  detail: string;
}

export interface IpOverlapResult {
  clear: boolean;
  findings: IpOverlapFinding[];
  overlappingPhrases: string[];
  minConsecutiveWords: number;
}

function normalizedWords(text: string): string[] {
  return normalizeUntrustedText(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function normalizeAssetRef(ref: string): string {
  const trimmed = ref.trim().toLowerCase().replace(/\/+$/, "");
  try {
    const url = new URL(trimmed);
    url.hash = "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return trimmed;
  }
}

export function checkIpOverlap(input: IpOverlapInput): IpOverlapResult {
  const minWords = input.minConsecutiveWords ?? IP_MIN_CONSECUTIVE_WORDS;
  if (!Number.isInteger(minWords) || minWords < IP_MIN_CONSECUTIVE_WORDS) {
    throw new ValidationError(
      `minConsecutiveWords must be an integer >= ${IP_MIN_CONSECUTIVE_WORDS}, got ${minWords}`,
    );
  }
  const findings: IpOverlapFinding[] = [];

  const candidateWords = normalizedWords(input.candidateText ?? "");
  const referenceWords = normalizedWords(input.referenceText ?? "");
  const referenceGrams = new Set<string>();
  for (let i = 0; i + minWords <= referenceWords.length; i += 1) {
    referenceGrams.add(referenceWords.slice(i, i + minWords).join(" "));
  }
  const overlapping = new Set<string>();
  for (let i = 0; i + minWords <= candidateWords.length; i += 1) {
    const gram = candidateWords.slice(i, i + minWords).join(" ");
    if (referenceGrams.has(gram)) overlapping.add(gram);
  }
  const overlappingPhrases = [...overlapping].sort().slice(0, 50);
  for (const phrase of overlappingPhrases) {
    findings.push({ kind: "phrase", detail: `>=${minWords} consecutive words overlap: "${phrase}"` });
  }

  const candidateTextNorm = ` ${candidateWords.join(" ")} `;
  const candidateBrands = new Set((input.candidateBrandNames ?? []).map((b) => normalizedWords(b).join(" ")));
  for (const brand of input.referenceBrandNames ?? []) {
    const norm = normalizedWords(brand).join(" ");
    if (norm && (candidateBrands.has(norm) || candidateTextNorm.includes(` ${norm} `))) {
      findings.push({ kind: "brand", detail: `reference brand name used: "${brand}"` });
    }
  }

  const candidateAssets = new Set((input.candidateAssetUrls ?? []).map(normalizeAssetRef));
  for (const asset of input.referenceAssetUrls ?? []) {
    if (candidateAssets.has(normalizeAssetRef(asset)) ||
        (input.candidateText ?? "").toLowerCase().includes(asset.trim().toLowerCase())) {
      findings.push({ kind: "asset_url", detail: `reference asset URL reused: ${asset}` });
    }
  }

  const candidateImages = new Set((input.candidateImageRefs ?? []).map(normalizeAssetRef));
  const candidateImageNames = new Set(
    [...candidateImages].map((ref) => ref.split("/").pop() ?? ref),
  );
  for (const image of input.referenceImageRefs ?? []) {
    const norm = normalizeAssetRef(image);
    const name = norm.split("/").pop() ?? norm;
    if (candidateImages.has(norm) || (name.length > 0 && candidateImageNames.has(name))) {
      findings.push({ kind: "image_ref", detail: `reference logo/image reused: ${image}` });
    }
  }

  return { clear: findings.length === 0, findings, overlappingPhrases, minConsecutiveWords: minWords };
}

// ---------------------------------------------------------------------------
// Opportunity scoring: 100 points, directive weights, hard rejection gates
// ---------------------------------------------------------------------------

export const VENTURE_CRITERION_KEYS = [
  "demand",
  "willingness",
  "differentiation",
  "margin",
  "feasibility",
  "acquisition",
  "recurring",
  "reuse",
  "simplicity",
] as const;
export type VentureCriterionKey = (typeof VENTURE_CRITERION_KEYS)[number];

export const DEFAULT_VENTURE_WEIGHTS: Readonly<Record<VentureCriterionKey, number>> = {
  demand: 20,
  willingness: 15,
  differentiation: 15,
  margin: 15,
  feasibility: 10,
  acquisition: 10,
  recurring: 5,
  reuse: 5,
  simplicity: 5,
};

export interface VentureCriterionInput {
  /** 0..100, caller-assessed from evidence; points = score/100 * weight. */
  score: number;
  /** 0..1 confidence in the score, based on evidence quality. */
  confidence: number;
  evidence: VentureEvidenceRef[];
}

export type VentureGateKey = "legal" | "license" | "security" | "evidence" | "capital";
export const VENTURE_GATE_KEYS: readonly VentureGateKey[] = [
  "legal", "license", "security", "evidence", "capital",
];

export interface VentureGateInput {
  status: "pass" | "fail" | "unknown";
  note?: string;
  evidence?: VentureEvidenceRef[];
  /** Capital gate only: when both are present, cost > budget fails the gate. */
  estimatedCostMinor?: number;
  availableBudgetMinor?: number;
}

export interface VentureOpportunityInput {
  id: string;
  title: string;
  criteria: Partial<Record<VentureCriterionKey, VentureCriterionInput>>;
  /** Partial override merged over the defaults; merged weights must sum to 100. */
  weights?: Partial<Record<VentureCriterionKey, number>>;
  gates: Record<VentureGateKey, VentureGateInput>;
  /** When supplied and not clear, the legal gate fails. */
  ipOverlap?: IpOverlapResult;
  /** Optional economics, delegated to revenue-engine computeScenarios. */
  scenarios?: ScenarioInputs;
  setupCostMinor?: number;
  /** Minimum confidence-adjusted points to pursue. Default 60. */
  pursueThreshold?: number;
  /** Minimum per-criterion confidence. Default 0.5. */
  minConfidence?: number;
  now?: string;
}

export type VentureVerdict =
  | "pursue"
  | "watch"
  | "reject"
  | "rejected_gate"
  | "insufficient_evidence";

export interface VentureCriterionBreakdown {
  key: VentureCriterionKey;
  weight: number;
  score: number;
  confidence: number;
  points: number;
  confidenceAdjustedPoints: number;
  evidenceCount: number;
}

export interface VentureOpportunityAssessment {
  id: string;
  title: string;
  verdict: VentureVerdict;
  reasons: string[];
  /** Sum of criterion points, 0..100; null when a gate/evidence block applies. */
  totalPoints: number | null;
  confidenceAdjustedPoints: number | null;
  breakdown: VentureCriterionBreakdown[];
  gateResults: Record<VentureGateKey, "pass" | "fail" | "unknown">;
  scenarios: ScenarioResult[];
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function assessVentureOpportunity(
  input: VentureOpportunityInput,
): VentureOpportunityAssessment {
  if (!input.id?.trim()) throw new ValidationError("id is required");
  if (!input.title?.trim()) throw new ValidationError("title is required");
  const pursueThreshold = input.pursueThreshold ?? 60;
  const minConfidence = input.minConfidence ?? 0.5;
  if (pursueThreshold < 0 || pursueThreshold > 100) {
    throw new ValidationError("pursueThreshold must be in [0, 100]");
  }
  if (minConfidence < 0 || minConfidence > 1) {
    throw new ValidationError("minConfidence must be in [0, 1]");
  }
  const weights: Record<VentureCriterionKey, number> = {
    ...DEFAULT_VENTURE_WEIGHTS,
    ...(input.weights ?? {}),
  };
  let totalWeight = 0;
  for (const key of VENTURE_CRITERION_KEYS) {
    const weight = weights[key];
    if (!Number.isFinite(weight) || weight < 0) {
      throw new ValidationError(`weights.${key} must be a non-negative number`);
    }
    totalWeight += weight;
  }
  if (Math.abs(totalWeight - 100) > 1e-9) {
    throw new ValidationError(`venture weights must sum to 100, got ${totalWeight}`);
  }

  const scenarios = input.scenarios !== undefined
    ? computeScenarios(input.scenarios, input.setupCostMinor ?? 0)
    : [];

  // --- Evidence discipline: missing/low-confidence criteria block scoring.
  const evidenceProblems: string[] = [];
  for (const key of VENTURE_CRITERION_KEYS) {
    const criterion = input.criteria?.[key];
    if (!criterion) {
      evidenceProblems.push(`criteria.${key}: missing; every directive criterion must be scored from evidence`);
      continue;
    }
    if (!Number.isFinite(criterion.score) || criterion.score < 0 || criterion.score > 100) {
      throw new ValidationError(`criteria.${key}.score must be in [0, 100]`);
    }
    if (!Number.isFinite(criterion.confidence) || criterion.confidence < 0 || criterion.confidence > 1) {
      throw new ValidationError(`criteria.${key}.confidence must be in [0, 1]`);
    }
    evidenceProblems.push(...validateEvidenceRefs(criterion.evidence, `criteria.${key}.evidence`, input.now));
    if (criterion.confidence < minConfidence) {
      evidenceProblems.push(`criteria.${key}: confidence ${criterion.confidence} below minimum ${minConfidence}`);
    }
  }

  // --- Gates. A fail rejects outright; unknown blocks pursuit. The
  // evidence gate is derived, never merely asserted by the caller.
  const gateResults = {} as Record<VentureGateKey, "pass" | "fail" | "unknown">;
  for (const key of VENTURE_GATE_KEYS) {
    const gate = input.gates?.[key];
    if (!gate) throw new ValidationError(`gates.${key} is required`);
    gateResults[key] = gate.status;
  }
  const capital = input.gates.capital;
  if (capital.estimatedCostMinor !== undefined && capital.availableBudgetMinor !== undefined) {
    if (!Number.isInteger(capital.estimatedCostMinor) || capital.estimatedCostMinor < 0 ||
        !Number.isInteger(capital.availableBudgetMinor) || capital.availableBudgetMinor < 0) {
      throw new ValidationError("capital gate amounts must be non-negative integer minor units");
    }
    if (capital.estimatedCostMinor > capital.availableBudgetMinor) gateResults.capital = "fail";
  }
  if (input.ipOverlap !== undefined && !input.ipOverlap.clear) gateResults.legal = "fail";
  if (evidenceProblems.length > 0) gateResults.evidence = "fail";
  else if (gateResults.evidence === "pass") gateResults.evidence = "pass";

  const base = {
    id: input.id,
    title: input.title,
    breakdown: [] as VentureCriterionBreakdown[],
    gateResults,
    scenarios,
  };
  const failed = VENTURE_GATE_KEYS.filter((k) => gateResults[k] === "fail" && k !== "evidence");
  if (failed.length > 0) {
    return {
      ...base,
      verdict: "rejected_gate",
      reasons: failed.map((k) =>
        `Gate ${k} FAILED: hard reject regardless of score${input.gates[k].note ? ` (${input.gates[k].note})` : ""}`),
      totalPoints: null,
      confidenceAdjustedPoints: null,
    };
  }
  const unknown = VENTURE_GATE_KEYS.filter((k) => gateResults[k] === "unknown");
  if (unknown.length > 0 || evidenceProblems.length > 0 || gateResults.evidence === "fail") {
    return {
      ...base,
      verdict: "insufficient_evidence",
      reasons: [
        ...unknown.map((k) => `Gate ${k} is unknown: pursuit blocked until an explicit pass with evidence exists`),
        ...evidenceProblems,
        ...(gateResults.evidence === "fail" && evidenceProblems.length === 0
          ? ["Gate evidence FAILED by caller assessment"]
          : []),
      ],
      totalPoints: null,
      confidenceAdjustedPoints: null,
    };
  }

  const breakdown: VentureCriterionBreakdown[] = VENTURE_CRITERION_KEYS.map((key) => {
    const criterion = input.criteria[key] as VentureCriterionInput;
    const weight = weights[key];
    const points = (criterion.score / 100) * weight;
    return {
      key,
      weight,
      score: criterion.score,
      confidence: criterion.confidence,
      points: round2(points),
      confidenceAdjustedPoints: round2(points * criterion.confidence),
      evidenceCount: criterion.evidence.length,
    };
  });
  const totalPoints = round2(breakdown.reduce((sum, b) => sum + b.points, 0));
  const confidenceAdjustedPoints = round2(
    breakdown.reduce((sum, b) => sum + b.confidenceAdjustedPoints, 0),
  );
  const baseScenario = scenarios[1];
  const baseUnprofitable = baseScenario !== undefined && baseScenario.monthlyProfitMinor <= 0;
  let verdict: VentureVerdict;
  const reasons: string[] = [];
  if (confidenceAdjustedPoints >= pursueThreshold && !baseUnprofitable) {
    verdict = "pursue";
    reasons.push(`Confidence-adjusted ${confidenceAdjustedPoints} pts >= threshold ${pursueThreshold}; all gates pass`);
  } else if (confidenceAdjustedPoints >= pursueThreshold * 0.7) {
    verdict = "watch";
    reasons.push(baseUnprofitable
      ? "Score is promising but the base scenario is not profitable; watch until economics improve"
      : `Confidence-adjusted ${confidenceAdjustedPoints} pts below pursue threshold ${pursueThreshold}; watch`);
  } else {
    verdict = "reject";
    reasons.push(`Confidence-adjusted ${confidenceAdjustedPoints} pts well below pursue threshold ${pursueThreshold}`);
  }
  return { ...base, verdict, reasons, totalPoints, confidenceAdjustedPoints, breakdown };
}

// ---------------------------------------------------------------------------
// Market validation: interest != intent != payment; nothing fabricated
// ---------------------------------------------------------------------------

export type ValidationSignalKind = "interest" | "intent" | "payment";
export type ValidationStage = "none" | "interest_only" | "intent_validated" | "payment_validated";

export interface ValidationSignal {
  id: string;
  kind: ValidationSignalKind;
  source: "interview" | "survey" | "waitlist" | "landing_page" | "preorder" | "purchase" | "testimonial";
  /** Pseudonymous participant reference; required for interview/testimonial. */
  participantRef?: string;
  evidence: VentureEvidenceRef[];
  occurredAt: string;
  /** Payment signals only: amount actually paid, minor units. */
  amountMinor?: number;
  currency?: string;
  /** Caller-declared fabrication is rejected outright, never counted. */
  fabricated?: boolean;
  /** Testimonials require recorded consent to be used at all. */
  consentRecorded?: boolean;
}

export interface PreorderOffer {
  offered: boolean;
  offerText?: string;
  disclosure?: {
    /** Buyer is told plainly this is a preorder, not in-stock product. */
    isPreorderDisclosed: boolean;
    deliveryEstimate?: string;
    refundTerms?: string;
  };
}

export interface MarketValidationInput {
  signals: ValidationSignal[];
  preorder?: PreorderOffer;
  /** Stage the caller wants to claim; checked against genuine signals. */
  claimedStage?: ValidationStage;
  now?: string;
}

export interface MarketValidationResult {
  valid: boolean;
  problems: string[];
  stage: ValidationStage;
  counts: Record<ValidationSignalKind, number>;
  uniqueParticipants: Record<ValidationSignalKind, number>;
  preorderBlocked: boolean;
}

const DECEPTIVE_PREORDER_TEXT =
  /\b(in stock|ships today|immediate delivery|available now|env[ií]o inmediato|en stock)\b/i;

export function validateMarketValidation(input: MarketValidationInput): MarketValidationResult {
  const problems: string[] = [];
  const counts: Record<ValidationSignalKind, number> = { interest: 0, intent: 0, payment: 0 };
  const participants: Record<ValidationSignalKind, Set<string>> = {
    interest: new Set(), intent: new Set(), payment: new Set(),
  };
  const seenIds = new Set<string>();

  // Deceptive preorder is blocked before any signal is counted.
  let preorderBlocked = false;
  if (input.preorder?.offered) {
    const disclosure = input.preorder.disclosure;
    if (!disclosure?.isPreorderDisclosed) {
      preorderBlocked = true;
      problems.push("preorder blocked: buyers must be told plainly this is a preorder");
    }
    if (!disclosure?.deliveryEstimate?.trim()) {
      preorderBlocked = true;
      problems.push("preorder blocked: a delivery estimate is required");
    }
    if (!disclosure?.refundTerms?.trim()) {
      preorderBlocked = true;
      problems.push("preorder blocked: refund terms are required");
    }
    if (input.preorder.offerText && DECEPTIVE_PREORDER_TEXT.test(input.preorder.offerText)) {
      preorderBlocked = true;
      problems.push("preorder blocked: offer text implies in-stock/immediate delivery for a preorder");
    }
  }

  for (const signal of input.signals ?? []) {
    const at = `signals[${signal.id || "?"}]`;
    let genuine = true;
    if (!signal.id?.trim()) { problems.push(`${at}: id is required`); genuine = false; }
    else if (seenIds.has(signal.id)) { problems.push(`${at}: duplicate signal id`); genuine = false; }
    else seenIds.add(signal.id);
    if (signal.fabricated) {
      problems.push(`${at}: fabricated ${signal.source} signals are rejected and never counted`);
      genuine = false;
    }
    if (!isValidIsoTimestamp(signal.occurredAt)) {
      problems.push(`${at}: occurredAt must be a valid ISO timestamp`);
      genuine = false;
    }
    const evidenceProblems = validateEvidenceRefs(signal.evidence, `${at}.evidence`, input.now);
    if (evidenceProblems.length > 0) {
      problems.push(...evidenceProblems);
      genuine = false;
      if (signal.source === "interview" || signal.source === "testimonial") {
        problems.push(`${at}: ${signal.source} without evidence is treated as fabricated`);
      }
    }
    if ((signal.source === "interview" || signal.source === "testimonial") &&
        !signal.participantRef?.trim()) {
      problems.push(`${at}: ${signal.source} requires a participantRef; anonymous quotes are not evidence`);
      genuine = false;
    }
    if (signal.source === "testimonial" && signal.consentRecorded !== true) {
      problems.push(`${at}: testimonial requires recorded consent before any use`);
      genuine = false;
    }
    if (signal.kind === "payment") {
      if (signal.amountMinor === undefined || !Number.isInteger(signal.amountMinor) || signal.amountMinor <= 0) {
        problems.push(`${at}: payment signals require a positive integer amountMinor actually paid`);
        genuine = false;
      }
      if (signal.source === "preorder" && preorderBlocked) {
        problems.push(`${at}: payment taken under a blocked deceptive preorder cannot validate the market`);
        genuine = false;
      }
    }
    if (signal.kind !== "payment" && signal.amountMinor !== undefined && signal.amountMinor > 0) {
      problems.push(`${at}: ${signal.kind} signals must not carry a payment amount; interest/intent is not payment`);
      genuine = false;
    }
    if (genuine && signal.kind in counts) {
      counts[signal.kind] += 1;
      if (signal.participantRef?.trim()) participants[signal.kind].add(signal.participantRef.trim());
    }
  }

  const stage: ValidationStage = counts.payment > 0
    ? "payment_validated"
    : counts.intent > 0
      ? "intent_validated"
      : counts.interest > 0
        ? "interest_only"
        : "none";
  if (input.claimedStage !== undefined) {
    const rank: Record<ValidationStage, number> = {
      none: 0, interest_only: 1, intent_validated: 2, payment_validated: 3,
    };
    if (rank[input.claimedStage] > rank[stage]) {
      problems.push(
        `claimed stage ${input.claimedStage} exceeds genuine evidence stage ${stage}; ` +
          "interest is not intent and intent is not payment",
      );
    }
  }
  return {
    valid: problems.length === 0,
    problems,
    stage,
    counts,
    uniqueParticipants: {
      interest: participants.interest.size,
      intent: participants.intent.size,
      payment: participants.payment.size,
    },
    preorderBlocked,
  };
}

// ---------------------------------------------------------------------------
// Venture lifecycle state machine (no auto-launch; human approval gate)
// ---------------------------------------------------------------------------

export const VENTURE_LIFECYCLE_STATES = [
  "discovered",
  "dissecting",
  "scored",
  "validating",
  "approved_for_build",
  "building",
  "approved_for_launch",
  "launched",
  "scaling",
  "paused",
  "retired",
] as const;
export type VentureLifecycleState = (typeof VENTURE_LIFECYCLE_STATES)[number];

export const VENTURE_LIFECYCLE_TRANSITIONS: Readonly<
  Record<VentureLifecycleState, readonly VentureLifecycleState[]>
> = {
  discovered: ["dissecting", "paused", "retired"],
  dissecting: ["scored", "paused", "retired"],
  scored: ["validating", "dissecting", "paused", "retired"],
  validating: ["approved_for_build", "scored", "paused", "retired"],
  approved_for_build: ["building", "paused", "retired"],
  building: ["approved_for_launch", "paused", "retired"],
  approved_for_launch: ["launched", "paused", "retired"],
  launched: ["scaling", "paused", "retired"],
  scaling: ["paused", "retired"],
  // Resume is dynamic: paused may return only to its pausedFrom state.
  paused: ["retired"],
  retired: [],
};

/** States that require a recorded human approval (no auto-launch). */
export const HUMAN_APPROVAL_STATES: readonly VentureLifecycleState[] = [
  "approved_for_launch",
  "launched",
];

export interface VentureApproval {
  approverId: string;
  kind: "human" | "agent";
  approvedAt: string;
}

export interface VentureTransitionContext {
  agentId: string;
  evidence: VentureEvidenceRef[];
  timestamp: string;
  approvals: VentureApproval[];
  budget: {
    authorizedMinor: number;
    spentMinor?: number;
    currency: string;
  };
}

export interface VentureHistoryEntry {
  from: VentureLifecycleState;
  to: VentureLifecycleState;
  agentId: string;
  timestamp: string;
  evidenceCount: number;
  approverIds: string[];
  humanApproved: boolean;
  authorizedMinor: number;
  currency: string;
}

export interface VentureRecord {
  ventureId: string;
  state: VentureLifecycleState;
  pausedFrom?: VentureLifecycleState;
  history: VentureHistoryEntry[];
}

export function createVentureRecord(ventureId: string): VentureRecord {
  if (!ventureId?.trim()) throw new ValidationError("ventureId is required");
  return { ventureId: ventureId.trim(), state: "discovered", history: [] };
}

export function canTransitionVenture(
  from: VentureLifecycleState,
  to: VentureLifecycleState,
  pausedFrom?: VentureLifecycleState,
): boolean {
  if (from === "paused" && pausedFrom !== undefined && to === pausedFrom) return true;
  return (VENTURE_LIFECYCLE_TRANSITIONS[from] ?? []).includes(to);
}

export function transitionVenture(
  record: VentureRecord,
  to: VentureLifecycleState,
  context: VentureTransitionContext,
): VentureRecord {
  const from = record.state;
  if (!canTransitionVenture(from, to, record.pausedFrom)) {
    const allowed = [
      ...VENTURE_LIFECYCLE_TRANSITIONS[from],
      ...(from === "paused" && record.pausedFrom ? [record.pausedFrom] : []),
    ];
    throw new ValidationError(
      `Illegal venture transition ${from} -> ${to}; allowed: ${allowed.join(", ") || "none (terminal)"}`,
    );
  }
  if (!context.agentId?.trim()) throw new ValidationError("transition requires an agentId");
  const evidenceProblems = validateEvidenceRefs(context.evidence, "transition.evidence", undefined);
  if (evidenceProblems.length > 0) {
    throw new ValidationError(`transition requires evidence: ${evidenceProblems.join("; ")}`);
  }
  if (!isValidIsoTimestamp(context.timestamp)) {
    throw new ValidationError("transition requires a valid ISO timestamp");
  }
  const last = record.history[record.history.length - 1];
  if (last && new Date(context.timestamp).getTime() < new Date(last.timestamp).getTime()) {
    throw new ValidationError("transition timestamp must not precede the previous transition");
  }
  if (!Array.isArray(context.approvals) || context.approvals.length === 0) {
    throw new ValidationError("transition requires at least one recorded approval");
  }
  for (const approval of context.approvals) {
    if (!approval.approverId?.trim() || !isValidIsoTimestamp(approval.approvedAt)) {
      throw new ValidationError("every approval needs approverId and a valid approvedAt timestamp");
    }
  }
  const humanApproved = context.approvals.some((a) => a.kind === "human");
  if (HUMAN_APPROVAL_STATES.includes(to) && !humanApproved) {
    throw new ValidationError(
      `transition to ${to} requires human approval; ventures never auto-launch`,
    );
  }
  const { authorizedMinor, spentMinor, currency } = context.budget ?? ({} as VentureTransitionContext["budget"]);
  if (!Number.isInteger(authorizedMinor) || authorizedMinor < 0) {
    throw new ValidationError("transition requires budget.authorizedMinor as a non-negative integer");
  }
  if (spentMinor !== undefined && (!Number.isInteger(spentMinor) || spentMinor < 0 || spentMinor > authorizedMinor)) {
    throw new ValidationError("budget.spentMinor must be an integer within the authorized budget");
  }
  if (!/^[A-Z]{3}$/.test(currency ?? "")) {
    throw new ValidationError("budget.currency must be a 3-letter uppercase code");
  }
  const entry: VentureHistoryEntry = {
    from,
    to,
    agentId: context.agentId.trim(),
    timestamp: context.timestamp,
    evidenceCount: context.evidence.length,
    approverIds: context.approvals.map((a) => a.approverId),
    humanApproved,
    authorizedMinor,
    currency,
  };
  return {
    ventureId: record.ventureId,
    state: to,
    ...(to === "paused" ? { pausedFrom: from } : {}),
    history: [...record.history, entry],
  };
}

// ---------------------------------------------------------------------------
// Business factory: artifacts from an approved opportunity, zero purchases
// ---------------------------------------------------------------------------

export interface BusinessFactoryInput {
  assessment: VentureOpportunityAssessment;
  /** Alternatively/alongside, a lifecycle state at or past approved_for_build. */
  lifecycleState?: VentureLifecycleState;
  targetCustomer: string;
  offerSummary: string;
  /** Proposed price, caller-supplied; a proposal is not validated revenue. */
  priceMinor: number;
  unitCostMinor?: number;
  currency: string;
  channels?: string[];
}

export interface BusinessFactoryArtifacts {
  ventureId: string;
  title: string;
  requirements: string[];
  pricing: {
    currency: string;
    tiers: Array<{ name: string; priceMinor: number; note: string }>;
    unitCostMinor: number | null;
    marginMinor: number | null;
    marginPercent: number | null;
  };
  plan: Array<{ step: string; gate: string }>;
  checklist: Array<{ item: string; required: true; status: "pending" }>;
  prohibitions: string[];
  purchases: [];
  domainPurchase: false;
  subscriptionPurchase: false;
  spendAuthorizedMinor: 0;
}

const FACTORY_APPROVED_STATES: readonly VentureLifecycleState[] = [
  "approved_for_build", "building", "approved_for_launch", "launched", "scaling",
];

export function generateBusinessFactoryArtifacts(
  input: BusinessFactoryInput,
): BusinessFactoryArtifacts {
  const approved = input.assessment.verdict === "pursue" ||
    (input.lifecycleState !== undefined && FACTORY_APPROVED_STATES.includes(input.lifecycleState));
  if (!approved) {
    throw new ValidationError(
      `business factory requires an approved opportunity (verdict "pursue" or state approved_for_build+); got verdict ${input.assessment.verdict}`,
    );
  }
  for (const [field, value] of [
    ["targetCustomer", input.targetCustomer],
    ["offerSummary", input.offerSummary],
  ] as const) {
    if (!value?.trim()) throw new ValidationError(`${field} is required`);
    if (detectPromptInjection(value).suspicious) {
      throw new ValidationError(`${field} contains instruction-like untrusted content; treat as data only`);
    }
  }
  if (!Number.isInteger(input.priceMinor) || input.priceMinor <= 0) {
    throw new ValidationError("priceMinor must be a positive integer (minor units)");
  }
  if (input.unitCostMinor !== undefined &&
      (!Number.isInteger(input.unitCostMinor) || input.unitCostMinor < 0)) {
    throw new ValidationError("unitCostMinor must be a non-negative integer (minor units)");
  }
  if (!/^[A-Z]{3}$/.test(input.currency ?? "")) {
    throw new ValidationError("currency must be a 3-letter uppercase code");
  }
  const title = normalizeUntrustedText(input.assessment.title).trim();
  const marginMinor = input.unitCostMinor !== undefined
    ? input.priceMinor - input.unitCostMinor
    : null;
  const channels = (input.channels ?? []).map((c) => normalizeUntrustedText(c).trim()).filter(Boolean);
  return {
    ventureId: input.assessment.id,
    title,
    requirements: [
      `Serve ${normalizeUntrustedText(input.targetCustomer).trim()} with: ${normalizeUntrustedText(input.offerSummary).trim()}`,
      "Original offer only: IP overlap check must stay clear against every dissected reference",
      "Evidence-backed claims only; no invented revenue, customer or conversion figures",
      "Consent and suppression enforced before any outbound contact; passive clues never contacted",
      ...(channels.length > 0 ? [`Channels (draft only until launch approval): ${channels.join(", ")}`] : []),
    ],
    pricing: {
      currency: input.currency,
      tiers: [{
        name: "proposed",
        priceMinor: input.priceMinor,
        note: "Caller-proposed price; not validated willingness to pay and not revenue",
      }],
      unitCostMinor: input.unitCostMinor ?? null,
      marginMinor,
      marginPercent: marginMinor !== null ? round2((marginMinor / input.priceMinor) * 100) : null,
    },
    plan: [
      { step: "Draft requirements and original assets", gate: "IP overlap clear" },
      { step: "Market validation experiment (interest/intent/payment kept distinct)", gate: "genuine signals only" },
      { step: "Build minimum offer in sandbox", gate: "approved_for_build state" },
      { step: "Request launch approval", gate: "human approval for approved_for_launch" },
      { step: "Launch and measure real transactions", gate: "launched state; revenue counted only when settled" },
    ],
    checklist: [
      "Legal/license/security/evidence/capital gates recorded as pass",
      "Dissection report valid with grounded claims and explicit unknowns",
      "Collection plans public-only, robots/terms checked, max 5 pages",
      "Human launch approval recorded before any public launch",
      "Budget authorized in writing before any spend",
    ].map((item) => ({ item, required: true as const, status: "pending" as const })),
    prohibitions: [
      "No domain purchase from the factory",
      "No subscription or tool purchase from the factory",
      "No advertising spend, outbound sending or publication without specific authorization",
      "No copying of competitor copy, brand names, logos or assets",
    ],
    purchases: [],
    domainPurchase: false,
    subscriptionPurchase: false,
    spendAuthorizedMinor: 0,
  };
}

// ---------------------------------------------------------------------------
// Counts
// ---------------------------------------------------------------------------

export function venturesDiscoveryCounts(): {
  version: string;
  upstreams: number;
  mitUpstreams: number;
  awaitingLicenseReview: number;
  acaSkills: number;
  dissectionSections: number;
  criteria: number;
  totalWeight: number;
  gates: number;
  lifecycleStates: number;
  humanApprovalStates: number;
  collectionMaxPages: number;
  ipMinConsecutiveWords: number;
} {
  return {
    version: VENTURES_DISCOVERY_VERSION,
    upstreams: VENTURE_UPSTREAMS.length,
    mitUpstreams: VENTURE_UPSTREAMS.filter((u) => u.license === "MIT").length,
    awaitingLicenseReview: VENTURE_UPSTREAMS.filter((u) => u.verdict === "awaiting_license_review").length,
    acaSkills: ventureUpstream("aca-skills").skillCount ?? 0,
    dissectionSections: DISSECTION_SECTION_KEYS.length,
    criteria: VENTURE_CRITERION_KEYS.length,
    totalWeight: VENTURE_CRITERION_KEYS.reduce((sum, k) => sum + DEFAULT_VENTURE_WEIGHTS[k], 0),
    gates: VENTURE_GATE_KEYS.length,
    lifecycleStates: VENTURE_LIFECYCLE_STATES.length,
    humanApprovalStates: HUMAN_APPROVAL_STATES.length,
    collectionMaxPages: COLLECTION_MAX_PAGES,
    ipMinConsecutiveWords: IP_MIN_CONSECUTIVE_WORDS,
  };
}
