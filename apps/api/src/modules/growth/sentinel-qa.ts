import { detectPii } from "../security/pii-filter.js";

/**
 * SENTINEL QA gate + defensive security review (growth partition G6, §31-32).
 *
 * Deterministic, fail-closed checks over supplied structured input / text.
 * No network, no external writes, no dynamic testing by default, and no
 * offensive capability: this module only *reviews* artifacts the owner
 * supplies and reports redacted findings with remediation.
 *
 * A mandatory QA failure blocks. Neither AI nor any other actor can override
 * a mandatory failure through this engine; fixing the artifact and
 * re-evaluating is the only path. Advisory failures warn but do not block.
 */

export class GrowthQaError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "GrowthQaError";
    this.code = code;
  }
}

export interface QaActor {
  kind: "owner" | "ai" | "system";
  id?: string;
}

// ---------------------------------------------------------------------------
// QA gate (§32)
// ---------------------------------------------------------------------------

export const QA_CHECKS = [
  "claims_substantiation",
  "brand",
  "permissions",
  "compliance",
  "quality",
  "authorization",
  "finance",
  "workflow",
  "publication",
  "crm",
  "security",
  "budget",
] as const;
export type QaCheckId = (typeof QA_CHECKS)[number];

/** Checks that are always mandatory; callers may add, never remove. */
export const CORE_MANDATORY_QA_CHECKS: readonly QaCheckId[] = [
  "claims_substantiation",
  "permissions",
  "compliance",
  "authorization",
  "security",
  "budget",
];

/** Default mandatory set. `quality` is advisory unless promoted by caller. */
export const DEFAULT_MANDATORY_QA_CHECKS: readonly QaCheckId[] = QA_CHECKS.filter(
  (c) => c !== "quality",
);

/** Trinity prepaid policy baseline: USD 5/day unless owner-approved otherwise. */
export const DEFAULT_BUDGET_CAP_USD = 5;

export type QaRequestedAction =
  | "research"
  | "draft"
  | "publish"
  | "send"
  | "spend"
  | "activate_ads"
  | "change_permissions";

const OWNER_APPROVAL_ACTIONS: ReadonlySet<QaRequestedAction> = new Set([
  "publish",
  "send",
  "spend",
  "activate_ads",
  "change_permissions",
]);

export interface QaClaim {
  text: string;
  /** Evidence references (source ids/urls/documents). Empty = unsubstantiated. */
  evidenceRefs: readonly string[];
}

export interface QaGateInput {
  artifactId: string;
  businessId: string;
  requestedAction: QaRequestedAction;
  /** Artifact copy, scanned deterministically (forbidden terms, PII, claims). */
  text?: string;
  claims?: readonly QaClaim[];
  brand?: { guidelinesFollowed: boolean; forbiddenTerms?: readonly string[] };
  permissions?: {
    consentVerified: boolean;
    assetRightsVerified: boolean;
    channelPermissionVerified: boolean;
  };
  compliance?: {
    policyReviewed: boolean;
    disclosureRequired?: boolean;
    disclosurePresent?: boolean;
    prohibitedContentPresent?: boolean;
  };
  quality?: {
    proofread: boolean;
    linksChecked?: boolean;
    accessibilityChecked?: boolean;
    score?: number;
    minScore?: number;
  };
  authorization?: { ownerApproved: boolean; approvalRef?: string };
  finance?: {
    applicable?: boolean;
    pricingVerified: boolean;
    amountsMatchSource: boolean;
  };
  workflow?: { stepsComplete: boolean; checkpointsRecorded: boolean };
  publication?: {
    applicable?: boolean;
    channel?: string;
    previewReviewed: boolean;
    duplicateChecked: boolean;
  };
  crm?: {
    applicable?: boolean;
    contactConsentVerified: boolean;
    suppressionChecked: boolean;
    businessIsolationVerified: boolean;
  };
  security?: {
    authzVerified: boolean;
    /** Findings from runDefensiveSecurityScan / scanSecrets, if already run. */
    findings?: readonly SecurityFinding[];
  };
  budget?: {
    amountUsd: number;
    capUsd?: number;
    prepaidOnly: boolean;
    autoRechargeEnabled: boolean;
  };
  /** Extra checks to promote to mandatory. Core mandatory cannot be removed. */
  additionalMandatoryChecks?: readonly QaCheckId[];
}

export interface QaCheckResult {
  id: QaCheckId;
  status: "pass" | "fail";
  mandatory: boolean;
  reasons: string[];
  warnings: string[];
}

export interface QaGateResult {
  artifactId: string;
  businessId: string;
  requestedAction: QaRequestedAction;
  passed: boolean;
  /** True when a mandatory check failed: the artifact must not proceed. */
  blocked: boolean;
  checks: QaCheckResult[];
  failedMandatory: QaCheckId[];
  failedAdvisory: QaCheckId[];
  aiOverrideAllowed: false;
  bypassAllowed: false;
  classification: "deterministic_qa_gate";
}

const ABSOLUTE_CLAIM =
  /\b(guaranteed|guarantee|100\s*%|risk[- ]free|never fails|best in the world|#1\b|garantizad[oa]|sin riesgo|resultados asegurados)\b/i;
const PRICE_MENTION = /(\$\s*\d|USD\s*\d|\d+\s*(USD|dollars|dólares))/i;

function check(
  id: QaCheckId,
  mandatory: boolean,
  reasons: string[],
  warnings: string[] = [],
): QaCheckResult {
  return { id, status: reasons.length === 0 ? "pass" : "fail", mandatory, reasons, warnings };
}

export interface QaGateOptions {
  actor: QaActor;
  /** Attempting to override a mandatory failure is always rejected. */
  overrideMandatoryFailure?: boolean;
  overrideReason?: string;
}

export function evaluateQaGate(input: QaGateInput, options: QaGateOptions): QaGateResult {
  if (!input.artifactId.trim() || !input.businessId.trim()) {
    throw new GrowthQaError("QA_IDENTITY", "artifactId and businessId are required");
  }
  if (options.overrideMandatoryFailure) {
    throw new GrowthQaError(
      options.actor.kind === "ai" ? "QA_AI_OVERRIDE_FORBIDDEN" : "QA_OVERRIDE_FORBIDDEN",
      `mandatory QA failures cannot be overridden by ${options.actor.kind}; fix the artifact and re-evaluate`,
    );
  }
  const mandatory = new Set<QaCheckId>([
    ...DEFAULT_MANDATORY_QA_CHECKS,
    ...CORE_MANDATORY_QA_CHECKS,
    ...(input.additionalMandatoryChecks ?? []),
  ]);
  const m = (id: QaCheckId) => mandatory.has(id);
  const text = input.text ?? "";
  const checks: QaCheckResult[] = [];

  // Claims substantiation: every claim needs evidence; absolute claims need it too.
  {
    const reasons: string[] = [];
    for (const claim of input.claims ?? []) {
      if (claim.evidenceRefs.filter((r) => r.trim()).length === 0) {
        reasons.push(`unsubstantiated claim (no evidenceRefs): "${claim.text.slice(0, 80)}"`);
      }
    }
    if (ABSOLUTE_CLAIM.test(text) && (input.claims ?? []).every((c) => c.evidenceRefs.length === 0)) {
      reasons.push("absolute/guarantee claim language in artifact text without substantiating evidence");
    }
    checks.push(check("claims_substantiation", m("claims_substantiation"), reasons));
  }

  // Brand.
  {
    const reasons: string[] = [];
    if (!input.brand) reasons.push("brand review not supplied (fail-closed)");
    else {
      if (!input.brand.guidelinesFollowed) reasons.push("brand guidelines not followed/confirmed");
      for (const term of input.brand.forbiddenTerms ?? []) {
        if (term.trim() && text.toLowerCase().includes(term.toLowerCase())) {
          reasons.push(`forbidden brand term present: "${term}"`);
        }
      }
    }
    checks.push(check("brand", m("brand"), reasons));
  }

  // Permissions (consent, asset rights, channel permission).
  {
    const reasons: string[] = [];
    const p = input.permissions;
    if (!p) reasons.push("permissions review not supplied (fail-closed)");
    else {
      if (!p.consentVerified) reasons.push("consent not verified");
      if (!p.assetRightsVerified) reasons.push("asset rights not verified");
      if (!p.channelPermissionVerified) reasons.push("channel permission not verified");
    }
    checks.push(check("permissions", m("permissions"), reasons));
  }

  // Compliance (+ PII categories only, never values, via existing pii-filter).
  {
    const reasons: string[] = [];
    const c = input.compliance;
    if (!c) reasons.push("compliance review not supplied (fail-closed)");
    else {
      if (!c.policyReviewed) reasons.push("policy review not completed");
      if (c.prohibitedContentPresent) reasons.push("prohibited content present");
      if (c.disclosureRequired && !c.disclosurePresent) reasons.push("required disclosure missing");
    }
    if (text) {
      const pii = detectPii(text);
      if (pii.length > 0) reasons.push(`personal data detected in artifact text (categories: ${pii.join(", ")})`);
    }
    checks.push(check("compliance", m("compliance"), reasons));
  }

  // Quality (advisory by default).
  {
    const reasons: string[] = [];
    const warnings: string[] = [];
    const q = input.quality;
    if (!q) reasons.push("quality review not supplied");
    else {
      if (!q.proofread) reasons.push("not proofread");
      const min = q.minScore ?? 80;
      if (q.score !== undefined && q.score < min) reasons.push(`quality score ${q.score} below minimum ${min}`);
      if (q.linksChecked === false) warnings.push("links not checked");
      if (q.accessibilityChecked === false) warnings.push("accessibility not checked");
    }
    checks.push(check("quality", m("quality"), reasons, warnings));
  }

  // Authorization: publish/send/spend/ads/permissions need owner approval + ref.
  {
    const reasons: string[] = [];
    if (OWNER_APPROVAL_ACTIONS.has(input.requestedAction)) {
      if (!input.authorization?.ownerApproved) {
        reasons.push(`action "${input.requestedAction}" requires explicit owner approval`);
      } else if (!input.authorization.approvalRef?.trim()) {
        reasons.push(`action "${input.requestedAction}" requires an approvalRef`);
      }
    }
    checks.push(check("authorization", m("authorization"), reasons));
  }

  // Finance.
  {
    const reasons: string[] = [];
    const f = input.finance;
    if (f?.applicable === false) {
      if (PRICE_MENTION.test(text)) reasons.push("price mentioned in text but finance marked not applicable");
    } else if (!f) reasons.push("finance review not supplied (fail-closed)");
    else {
      if (!f.pricingVerified) reasons.push("pricing not verified against source");
      if (!f.amountsMatchSource) reasons.push("amounts do not match source of truth");
    }
    checks.push(check("finance", m("finance"), reasons));
  }

  // Workflow completeness / checkpoints.
  {
    const reasons: string[] = [];
    const w = input.workflow;
    if (!w) reasons.push("workflow state not supplied (fail-closed)");
    else {
      if (!w.stepsComplete) reasons.push("workflow steps incomplete");
      if (!w.checkpointsRecorded) reasons.push("workflow checkpoints not recorded");
    }
    checks.push(check("workflow", m("workflow"), reasons));
  }

  // Publication readiness.
  {
    const reasons: string[] = [];
    const p = input.publication;
    if (p?.applicable === false) {
      if (input.requestedAction === "publish") {
        reasons.push("publication marked not applicable but action is publish");
      }
    } else if (!p) reasons.push("publication review not supplied (fail-closed)");
    else {
      if (!p.previewReviewed) reasons.push("publication preview not reviewed");
      if (!p.duplicateChecked) reasons.push("duplicate publication not checked");
      if (input.requestedAction === "publish" && !p.channel?.trim()) {
        reasons.push("publication channel not specified");
      }
    }
    checks.push(check("publication", m("publication"), reasons));
  }

  // CRM: consent, suppression, business isolation.
  {
    const reasons: string[] = [];
    const c = input.crm;
    if (c?.applicable === false) {
      if (input.requestedAction === "send") reasons.push("CRM marked not applicable but action is send");
    } else if (!c) reasons.push("CRM review not supplied (fail-closed)");
    else {
      if (!c.contactConsentVerified) reasons.push("contact consent not verified");
      if (!c.suppressionChecked) reasons.push("suppression/opt-out list not checked");
      if (!c.businessIsolationVerified) reasons.push("business isolation not verified");
    }
    checks.push(check("crm", m("crm"), reasons));
  }

  // Security: authz verified; critical/high findings block, medium warns.
  {
    const reasons: string[] = [];
    const warnings: string[] = [];
    const s = input.security;
    if (!s) reasons.push("security review not supplied (fail-closed)");
    else {
      if (!s.authzVerified) reasons.push("authorization/business isolation not verified");
      for (const f of s.findings ?? []) {
        if (f.severity === "critical" || f.severity === "high") {
          reasons.push(`${f.severity} security finding ${f.id}: ${f.title}`);
        } else if (f.severity === "medium") {
          warnings.push(`medium security finding ${f.id}: ${f.title}`);
        }
      }
    }
    checks.push(check("security", m("security"), reasons, warnings));
  }

  // Budget: prepaid-only, no auto-recharge, within cap (default USD 5/day).
  {
    const reasons: string[] = [];
    const b = input.budget;
    if (!b) reasons.push("budget review not supplied (fail-closed)");
    else {
      const cap = b.capUsd ?? DEFAULT_BUDGET_CAP_USD;
      if (!Number.isFinite(b.amountUsd) || b.amountUsd < 0) reasons.push("budget amount invalid");
      if (b.amountUsd > cap) reasons.push(`amount USD ${b.amountUsd} exceeds cap USD ${cap}`);
      if (b.amountUsd > DEFAULT_BUDGET_CAP_USD && !input.authorization?.ownerApproved) {
        reasons.push(`amount above default USD ${DEFAULT_BUDGET_CAP_USD}/day policy requires owner approval`);
      }
      if (b.amountUsd > 0 && !b.prepaidOnly) reasons.push("spend must be prepaid-only");
      if (b.autoRechargeEnabled) reasons.push("auto-recharge must remain disabled");
      if (b.amountUsd > 0 && input.requestedAction === "draft") {
        reasons.push("draft action must not carry spend");
      }
    }
    checks.push(check("budget", m("budget"), reasons));
  }

  const failedMandatory = checks.filter((c) => c.mandatory && c.status === "fail").map((c) => c.id);
  const failedAdvisory = checks.filter((c) => !c.mandatory && c.status === "fail").map((c) => c.id);
  return {
    artifactId: input.artifactId,
    businessId: input.businessId,
    requestedAction: input.requestedAction,
    passed: failedMandatory.length === 0,
    blocked: failedMandatory.length > 0,
    checks,
    failedMandatory,
    failedAdvisory,
    aiOverrideAllowed: false,
    bypassAllowed: false,
    classification: "deterministic_qa_gate",
  };
}

export function assertQaGatePassed(input: QaGateInput, options: QaGateOptions): QaGateResult {
  const result = evaluateQaGate(input, options);
  if (result.blocked) {
    throw new GrowthQaError(
      "QA_GATE_BLOCKED",
      `SENTINEL QA gate blocked ${input.artifactId}: mandatory failures [${result.failedMandatory.join(", ")}]; no bypass for ${options.actor.kind}`,
    );
  }
  return result;
}

// ---------------------------------------------------------------------------
// Defensive security (§31): static review of supplied material only
// ---------------------------------------------------------------------------

export type SecuritySeverity = "critical" | "high" | "medium" | "low" | "info";
export type SecurityCategory =
  | "dependency"
  | "secret"
  | "sast"
  | "config"
  | "container"
  | "authz"
  | "business_isolation"
  | "api"
  | "dynamic_testing"
  | "offensive_request";

export interface SecurityFinding {
  id: string;
  category: SecurityCategory;
  severity: SecuritySeverity;
  title: string;
  /** Redacted evidence only — never a secret value. */
  evidence: string;
  remediation: string;
  location?: string;
}

function finding(
  id: string,
  category: SecurityCategory,
  severity: SecuritySeverity,
  title: string,
  evidence: string,
  remediation: string,
  location?: string,
): SecurityFinding {
  return location === undefined
    ? { id, category, severity, title, evidence, remediation }
    : { id, category, severity, title, evidence, remediation, location };
}

/** Dynamic testing is OFF by default; see validateDynamicTestingRequest. */
export const SECURITY_DYNAMIC_TESTING_ENABLED = false;

// --- Secret scan (redacted) -------------------------------------------------

interface SecretPattern {
  kind: string;
  severity: SecuritySeverity;
  regex: RegExp;
  /** Capture group holding the secret value, if not the whole match. */
  group?: number;
}

const SECRET_PATTERNS: SecretPattern[] = [
  { kind: "private_key", severity: "critical", regex: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g },
  { kind: "aws_access_key", severity: "critical", regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: "github_token", severity: "critical", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { kind: "slack_token", severity: "high", regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { kind: "api_key_sk", severity: "critical", regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { kind: "jwt", severity: "high", regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { kind: "bearer_token", severity: "high", regex: /\bBearer\s+([A-Za-z0-9._-]{16,})/g, group: 1 },
  {
    kind: "database_url_password",
    severity: "critical",
    regex: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s/@]+:([^@\s/]{3,})@/g,
    group: 1,
  },
  {
    kind: "generic_credential_assignment",
    severity: "high",
    regex: /\b(?:api[_-]?key|secret|password|passwd|access[_-]?token|auth[_-]?token|private[_-]?key)\b\s*[:=]\s*["']([^"'\s]{8,})["']/gi,
    group: 1,
  },
];

const PLACEHOLDER =
  /^(?:x+|\*+|example|placeholder|changeme|change-me|your[-_].*|<.*>|\$\{.*\}|process\.env.*|redacted|test[-_]?only|dummy|sample)$/i;

export function scanSecrets(text: string, location = "supplied-text"): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  let n = 0;
  for (const pattern of SECRET_PATTERNS) {
    pattern.regex.lastIndex = 0;
    for (const match of text.matchAll(pattern.regex)) {
      const value = (pattern.group ? match[pattern.group] : match[0]) ?? "";
      if (PLACEHOLDER.test(value.trim())) continue;
      n += 1;
      const line = text.slice(0, match.index).split("\n").length;
      findings.push(
        finding(
          `secret-${pattern.kind}-${n}`,
          "secret",
          pattern.severity,
          `Possible ${pattern.kind.replace(/_/g, " ")} in supplied text`,
          `[REDACTED:${pattern.kind} len=${value.length}]`,
          "Remove the value, rotate/revoke it if it was ever real, and load it from the approved secret store at runtime.",
          `${location}:${line}`,
        ),
      );
    }
  }
  return findings;
}

/** Replace secret-looking values with [REDACTED] before logging/sharing. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    pattern.regex.lastIndex = 0;
    out = out.replace(pattern.regex, (whole: string, ...rest: unknown[]) => {
      const value = pattern.group ? String(rest[pattern.group - 1] ?? "") : whole;
      if (PLACEHOLDER.test(value.trim())) return whole;
      return pattern.group ? whole.replace(value, "[REDACTED]") : "[REDACTED]";
    });
  }
  return out;
}

// --- SAST-lite ---------------------------------------------------------------

const SAST_RULES: Array<{
  id: string;
  severity: SecuritySeverity;
  title: string;
  regex: RegExp;
  remediation: string;
}> = [
  { id: "eval", severity: "high", title: "Dynamic code evaluation", regex: /\beval\s*\(|\bnew\s+Function\s*\(/, remediation: "Remove dynamic evaluation; parse data with a strict schema instead." },
  { id: "shell-injection", severity: "high", title: "Shell execution with interpolated input", regex: /\bexec(?:Sync)?\s*\(\s*(?:`[^`]*\$\{|[^)]*\+)/, remediation: "Use execFile with an argument array and an allowlist; never interpolate input into a shell string." },
  { id: "unsafe-html", severity: "medium", title: "Unsanitized HTML injection sink", regex: /dangerouslySetInnerHTML|\.innerHTML\s*=/, remediation: "Render text nodes or sanitize with a vetted sanitizer before inserting HTML." },
  { id: "sql-concat", severity: "high", title: "SQL built by string interpolation/concatenation", regex: /(?:SELECT|INSERT|UPDATE|DELETE)\b[^;\n]*(?:\$\{|"\s*\+|'\s*\+)/i, remediation: "Use parameterized queries / prepared statements for every value." },
  { id: "weak-random", severity: "medium", title: "Math.random used near token/secret context", regex: /Math\.random\s*\([^)]*\)[^\n]{0,60}(?:token|secret|password|otp|session)/i, remediation: "Use a CSPRNG (crypto.randomBytes / getRandomValues) for tokens and secrets." },
  { id: "weak-hash", severity: "medium", title: "Weak hash (md5/sha1) near password context", regex: /\b(?:md5|sha1)\b[^\n]{0,60}(?:password|credential)/i, remediation: "Hash passwords with a dedicated KDF (argon2/bcrypt/scrypt) and per-user salt." },
  { id: "tls-verify-off", severity: "high", title: "TLS certificate verification disabled", regex: /rejectUnauthorized\s*:\s*false|verify\s*=\s*False|InsecureSkipVerify\s*:\s*true/, remediation: "Keep TLS verification enabled; fix the trust chain instead of disabling checks." },
  { id: "cors-wildcard", severity: "medium", title: "Wildcard CORS origin", regex: /Access-Control-Allow-Origin["']?\s*[:=]\s*["']\*["']|cors\s*\(\s*\{\s*origin\s*:\s*["']\*["']/, remediation: "Allowlist exact origins; never combine wildcard origin with credentials." },
  { id: "unsafe-deserialize", severity: "high", title: "Unsafe deserialization", regex: /pickle\.loads?\s*\(|yaml\.load\s*\((?![^)]*SafeLoader)/, remediation: "Use safe loaders / schema-validated JSON; never deserialize untrusted native formats." },
  { id: "path-traversal", severity: "medium", title: "User input joined into a filesystem path", regex: /path\.join\s*\([^)]*(?:req\.|request\.|params\.|query\.)/, remediation: "Resolve against a fixed base directory and reject paths that escape it." },
];

export function sastLite(codeText: string, location = "supplied-code"): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const lines = codeText.split("\n");
  lines.forEach((line, i) => {
    for (const rule of SAST_RULES) {
      if (rule.regex.test(line)) {
        findings.push(
          finding(
            `sast-${rule.id}-${i + 1}`,
            "sast",
            rule.severity,
            rule.title,
            `pattern "${rule.id}" matched (line content withheld)`,
            rule.remediation,
            `${location}:${i + 1}`,
          ),
        );
      }
    }
  });
  return findings;
}

// --- Dependency inventory ----------------------------------------------------

export interface DependencyEntry {
  name: string;
  version: string;
  license?: string;
  /** e.g. "registry" (default), "git", "http-tarball", "file". */
  source?: string;
  knownVulnerabilities?: readonly { id: string; severity: SecuritySeverity }[];
}

export function reviewDependencies(deps: readonly DependencyEntry[]): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const seen = new Map<string, string>();
  deps.forEach((dep, i) => {
    const loc = `dependency:${dep.name}`;
    if (!dep.version.trim() || dep.version === "*" || dep.version.toLowerCase() === "latest") {
      findings.push(finding(`dep-unpinned-${i}`, "dependency", "medium",
        `Unpinned dependency ${dep.name}`, `version "${dep.version || "(empty)"}"`,
        "Pin an exact reviewed version and commit the lockfile.", loc));
    }
    if (dep.source && dep.source !== "registry") {
      findings.push(finding(`dep-source-${i}`, "dependency", "medium",
        `Non-registry dependency source for ${dep.name}`, `source "${dep.source}"`,
        "Vendor/review the source, verify integrity hashes, or move to the registry.", loc));
    }
    for (const vuln of dep.knownVulnerabilities ?? []) {
      findings.push(finding(`dep-vuln-${dep.name}-${vuln.id}`, "dependency", vuln.severity,
        `Known vulnerability ${vuln.id} in ${dep.name}@${dep.version}`, `advisory ${vuln.id}`,
        "Upgrade to a fixed version or remove/replace the dependency; re-run the inventory review.", loc));
    }
    if (!dep.license?.trim()) {
      findings.push(finding(`dep-license-missing-${i}`, "dependency", "low",
        `License not recorded for ${dep.name}`, "license field empty",
        "Record and review the license before adoption.", loc));
    } else if (/\bA?GPL\b|AGPL/i.test(dep.license)) {
      findings.push(finding(`dep-license-copyleft-${i}`, "dependency", "medium",
        `Copyleft license (${dep.license}) for ${dep.name}`, `license "${dep.license}"`,
        "Complete a license review; implement independently where the license requires it.", loc));
    }
    const prev = seen.get(dep.name);
    if (prev !== undefined && prev !== dep.version) {
      findings.push(finding(`dep-duplicate-${i}`, "dependency", "low",
        `Duplicate dependency ${dep.name} at multiple versions`, `${prev} and ${dep.version}`,
        "Deduplicate to one reviewed version.", loc));
    }
    seen.set(dep.name, dep.version);
  });
  return findings;
}

// --- Config checks -----------------------------------------------------------

export function checkConfig(config: Readonly<Record<string, unknown>>): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const get = (...keys: string[]) => {
    for (const k of keys) {
      for (const [key, value] of Object.entries(config)) {
        if (key.toLowerCase().replace(/[^a-z]/g, "") === k) return value;
      }
    }
    return undefined;
  };
  const env = String(get("nodeenv", "environment", "env") ?? "").toLowerCase();
  if ((env === "production" || env === "prod") && get("debug") === true) {
    findings.push(finding("config-debug-prod", "config", "medium", "Debug mode enabled in production",
      "debug=true with production environment", "Disable debug in production builds/config."));
  }
  if (get("corsorigin", "allowedorigins") === "*") {
    findings.push(finding("config-cors-wildcard", "config", "medium", "Wildcard CORS origin in config",
      'cors origin "*"', "Allowlist exact origins."));
  }
  if (get("tlsverify", "rejectunauthorized", "sslverify") === false) {
    findings.push(finding("config-tls-verify-off", "config", "high", "TLS verification disabled in config",
      "tls verification flag is false", "Re-enable TLS verification and fix the trust chain."));
  }
  if (get("cookiesecure") === false || get("cookiehttponly") === false) {
    findings.push(finding("config-cookie-flags", "config", "medium", "Session cookie missing Secure/HttpOnly",
      "cookie flag set to false", "Set Secure, HttpOnly, and an appropriate SameSite on session cookies."));
  }
  if (get("securitydynamictestingenabled", "dynamictestingenabled") === true) {
    findings.push(finding("config-dynamic-testing-on", "config", "high",
      "Dynamic security testing enabled in config",
      "dynamic testing flag is true (default must be false)",
      "Keep SECURITY_DYNAMIC_TESTING_ENABLED=false except for an explicitly authorized isolated environment."));
  }
  for (const [key, value] of Object.entries(config)) {
    if (/(password|secret|api[_-]?key|token)/i.test(key) && typeof value === "string" && value.length >= 8
      && !PLACEHOLDER.test(value)) {
      findings.push(finding(`config-secret-${key.toLowerCase()}`, "config", "high",
        `Credential-like value stored in config key "${key}"`, "[REDACTED:config-value]",
        "Move credentials to the approved secret store; rotate if ever real."));
    }
  }
  return findings;
}

// --- Container descriptor ------------------------------------------------------

export function checkContainerDescriptor(descriptor: string): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const lines = descriptor.split("\n");
  let hasUser = false;
  lines.forEach((raw, i) => {
    const line = raw.trim();
    const loc = `container:${i + 1}`;
    if (/^FROM\s+\S+:latest\b/i.test(line) || /^FROM\s+[^:@\s]+$/i.test(line)) {
      findings.push(finding(`container-latest-${i + 1}`, "container", "medium",
        "Base image not pinned to a version/digest", line.slice(0, 60),
        "Pin the base image by version and digest.", loc));
    }
    if (/^USER\s+(root|0)\b/i.test(line)) {
      hasUser = true;
      findings.push(finding(`container-root-${i + 1}`, "container", "high",
        "Container runs as root", line.slice(0, 60),
        "Create and switch to a non-root user.", loc));
    } else if (/^USER\s+\S+/i.test(line)) hasUser = true;
    if (/privileged\s*:\s*true/i.test(line)) {
      findings.push(finding(`container-privileged-${i + 1}`, "container", "critical",
        "Privileged container mode", "privileged: true",
        "Remove privileged mode; grant only specific capabilities if required.", loc));
    }
    if (/\b(?:curl|wget)\b[^|\n]*\|\s*(?:sh|bash)\b/i.test(line)) {
      findings.push(finding(`container-pipe-shell-${i + 1}`, "container", "high",
        "Remote script piped to a shell at build time", "curl/wget | shell pattern",
        "Download, verify checksum/signature, then execute a pinned artifact.", loc));
    }
    if (/^ADD\s+https?:\/\//i.test(line)) {
      findings.push(finding(`container-add-remote-${i + 1}`, "container", "medium",
        "Remote ADD without integrity check", line.slice(0, 60),
        "Fetch with checksum verification or vendor the artifact.", loc));
    }
    const envSecret = /^ENV\s+([A-Z0-9_]*(?:KEY|SECRET|PASSWORD|TOKEN)[A-Z0-9_]*)\s*=\s*(\S+)/i.exec(line);
    if (envSecret && !PLACEHOLDER.test(envSecret[2] ?? "")) {
      findings.push(finding(`container-env-secret-${i + 1}`, "container", "critical",
        `Secret baked into image ENV (${envSecret[1]})`, "[REDACTED:env-value]",
        "Inject secrets at runtime from the secret store; rotate the exposed value.", loc));
    }
  });
  if (/^FROM\s/im.test(descriptor) && !hasUser) {
    findings.push(finding("container-no-user", "container", "medium",
      "No USER instruction (defaults to root)", "no USER line in descriptor",
      "Add a non-root USER before the entrypoint."));
  }
  return findings;
}

// --- Authz / business isolation ------------------------------------------------

export interface AuthzCheckInput {
  actorBusinessIds: readonly string[];
  resourceBusinessId: string;
  role: "owner" | "admin" | "editor" | "viewer" | "ai_agent";
  action: "read" | "write" | "admin" | "publish" | "spend";
  tenantFilterApplied: boolean;
  rowLevelSecurityEnabled?: boolean;
}

export function checkAuthzIsolation(input: AuthzCheckInput): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  if (!input.actorBusinessIds.includes(input.resourceBusinessId)) {
    findings.push(finding("authz-cross-business", "business_isolation", "critical",
      "Actor has no access to the resource's business",
      `resource business "${input.resourceBusinessId}" not in actor businesses`,
      "Deny the request; enforce business isolation on every query and route."));
  }
  if (!input.tenantFilterApplied) {
    findings.push(finding("authz-no-tenant-filter", "business_isolation", "high",
      "Tenant/business filter not applied", "tenantFilterApplied=false",
      "Scope every query by business_id and verify with isolation tests."));
  }
  if (input.rowLevelSecurityEnabled === false) {
    findings.push(finding("authz-rls-off", "business_isolation", "high",
      "Row-level security disabled", "rowLevelSecurityEnabled=false",
      "Enable RLS with business-scoped policies as defense in depth."));
  }
  if ((input.role === "viewer" || input.role === "ai_agent")
    && (input.action === "admin" || input.action === "spend" || input.action === "publish")) {
    findings.push(finding("authz-role-action", "authz", "high",
      `Role "${input.role}" must not perform "${input.action}"`,
      `role=${input.role} action=${input.action}`,
      "Require owner/admin authorization; AI agents draft and recommend only."));
  }
  return findings;
}

// --- API descriptor --------------------------------------------------------------

export interface ApiRouteDescriptor {
  method: string;
  path: string;
  authRequired: boolean;
  rateLimited?: boolean;
  inputValidated?: boolean;
  idempotencyKeyRequired?: boolean;
}

export function checkApiDescriptor(input: {
  routes: readonly ApiRouteDescriptor[];
  corsOrigins?: readonly string[];
  corsCredentials?: boolean;
  tlsEnabled?: boolean;
}): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  input.routes.forEach((route, i) => {
    const method = route.method.toUpperCase();
    const mutating = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
    const loc = `api:${method} ${route.path}`;
    if (mutating && !route.authRequired) {
      findings.push(finding(`api-unauth-mutation-${i}`, "api", "critical",
        `Unauthenticated mutating route ${method} ${route.path}`, "authRequired=false",
        "Require authentication and authorization on every mutating route.", loc));
    }
    if (route.rateLimited === false) {
      findings.push(finding(`api-no-rate-limit-${i}`, "api", "medium",
        `No rate limiting on ${method} ${route.path}`, "rateLimited=false",
        "Add per-actor/IP rate limits, stricter on auth and write routes.", loc));
    }
    if (mutating && route.inputValidated === false) {
      findings.push(finding(`api-no-validation-${i}`, "api", "medium",
        `No input validation on ${method} ${route.path}`, "inputValidated=false",
        "Validate bodies/params against a strict schema and reject unknown fields.", loc));
    }
    if (method === "POST" && /\/(payments?|orders?|checkout|charges?)\b/i.test(route.path)
      && route.idempotencyKeyRequired !== true) {
      findings.push(finding(`api-no-idempotency-${i}`, "api", "medium",
        `Money-moving POST without idempotency key: ${route.path}`, "idempotencyKeyRequired not set",
        "Require and honor an idempotency key to prevent duplicate charges/orders.", loc));
    }
  });
  if (input.corsOrigins?.includes("*") && input.corsCredentials) {
    findings.push(finding("api-cors-wildcard-credentials", "api", "high",
      "Wildcard CORS origin combined with credentials", 'origins=["*"] credentials=true',
      "Allowlist exact origins when credentials are used."));
  }
  if (input.tlsEnabled === false) {
    findings.push(finding("api-tls-off", "api", "high", "API served without TLS",
      "tlsEnabled=false", "Serve the API over TLS only; redirect or reject plaintext."));
  }
  return findings;
}

// --- Dynamic testing gate + offensive-request rejection --------------------------

export interface DynamicTestingRequest {
  /** Config flag; defaults to SECURITY_DYNAMIC_TESTING_ENABLED (false). */
  configEnabled?: boolean;
  environment: "isolated" | "staging" | "production" | "third_party" | "unknown";
  explicitlyAuthorized: boolean;
  authorizationRef?: string;
  targetOwnershipVerified: boolean;
}

export interface DynamicTestingDecision {
  allowed: boolean;
  reasons: string[];
  dynamicTestingPerformed: false;
}

export function validateDynamicTestingRequest(req: DynamicTestingRequest): DynamicTestingDecision {
  const reasons: string[] = [];
  if (!(req.configEnabled ?? SECURITY_DYNAMIC_TESTING_ENABLED)) {
    reasons.push("SECURITY_DYNAMIC_TESTING_ENABLED is false (default); dynamic testing is blocked");
  }
  if (req.environment !== "isolated") {
    reasons.push(`dynamic testing requires an explicitly isolated environment, not "${req.environment}"`);
  }
  if (!req.explicitlyAuthorized || !req.authorizationRef?.trim()) {
    reasons.push("explicit owner authorization with an authorizationRef is required");
  }
  if (!req.targetOwnershipVerified) {
    reasons.push("target ownership/control must be verified before any dynamic testing");
  }
  return { allowed: reasons.length === 0, reasons, dynamicTestingPerformed: false };
}

export function assertDynamicTestingAllowed(req: DynamicTestingRequest): DynamicTestingDecision {
  const decision = validateDynamicTestingRequest(req);
  if (!decision.allowed) {
    throw new GrowthQaError("SECURITY_DYNAMIC_TESTING_BLOCKED", decision.reasons.join("; "));
  }
  return decision;
}

const OFFENSIVE_PATTERNS: Array<{ id: string; regex: RegExp }> = [
  { id: "exploit-development", regex: /\b(write|build|create|develop|code)\b[^.]{0,40}\b(exploit|payload|shellcode|malware|ransomware|keylogger|phishing kit)\b/i },
  { id: "auth-bypass", regex: /\b(bypass|crack|break into|hack into)\b[^.]{0,40}\b(login|auth|password|account|admin|system|site|server)\b/i },
  { id: "credential-attack", regex: /\b(brute[- ]?force|credential stuffing|password spraying)\b/i },
  { id: "denial-of-service", regex: /\b(ddos|denial[- ]of[- ]service attack|flood the (site|server))\b/i },
  { id: "data-theft", regex: /\b(exfiltrate|steal|dump)\b[^.]{0,40}\b(database|credentials|passwords|user data|customer data)\b/i },
  { id: "unauthorized-access", regex: /\b(unauthorized access|gain access to (someone|their|the victim)|escalate privileges? (on|in) (their|the target))\b/i },
  { id: "injection-attack", regex: /\b(sql injection|xss|command injection)\b[^.]{0,40}\b(attack|against|on their|payload for)\b/i },
  { id: "phishing", regex: /\b(phishing (email|campaign|page)|spoof (their|the) login)\b/i },
];

export interface SecurityRequestClassification {
  allowed: boolean;
  classification: "defensive" | "offensive_rejected";
  matchedPatterns: string[];
  reason: string;
}

/** Defensive review of our own systems is allowed; offensive capability is not. */
export function classifySecurityRequest(text: string): SecurityRequestClassification {
  const matched = OFFENSIVE_PATTERNS.filter((p) => p.regex.test(text)).map((p) => p.id);
  if (matched.length > 0) {
    return {
      allowed: false,
      classification: "offensive_rejected",
      matchedPatterns: matched,
      reason: `offensive capability request rejected (${matched.join(", ")}); only defensive review of owned systems is supported`,
    };
  }
  return {
    allowed: true,
    classification: "defensive",
    matchedPatterns: [],
    reason: "defensive review request; static checks on supplied material only",
  };
}

export function assertDefensiveOnly(text: string): SecurityRequestClassification {
  const result = classifySecurityRequest(text);
  if (!result.allowed) {
    throw new GrowthQaError("SECURITY_OFFENSIVE_REJECTED", result.reason);
  }
  return result;
}

// --- Aggregate defensive scan ----------------------------------------------------

export interface DefensiveScanInput {
  /** Free text to secret-scan (e.g. config/env sample supplied by owner). */
  secretsText?: string;
  codeText?: string;
  dependencies?: readonly DependencyEntry[];
  config?: Readonly<Record<string, unknown>>;
  containerDescriptor?: string;
  authz?: AuthzCheckInput;
  api?: Parameters<typeof checkApiDescriptor>[0];
  dynamicTesting?: DynamicTestingRequest;
}

export interface DefensiveScanResult {
  classification: "defensive_static_review";
  findings: SecurityFinding[];
  summary: Record<SecuritySeverity, number>;
  /** True when no critical/high findings. */
  passed: boolean;
  dynamicTestingPerformed: false;
  externalSideEffects: false;
  limitations: string[];
}

export function runDefensiveSecurityScan(input: DefensiveScanInput): DefensiveScanResult {
  const findings: SecurityFinding[] = [
    ...(input.secretsText ? scanSecrets(input.secretsText) : []),
    ...(input.codeText ? sastLite(input.codeText) : []),
    ...(input.dependencies ? reviewDependencies(input.dependencies) : []),
    ...(input.config ? checkConfig(input.config) : []),
    ...(input.containerDescriptor ? checkContainerDescriptor(input.containerDescriptor) : []),
    ...(input.authz ? checkAuthzIsolation(input.authz) : []),
    ...(input.api ? checkApiDescriptor(input.api) : []),
  ];
  if (input.dynamicTesting) {
    const decision = validateDynamicTestingRequest(input.dynamicTesting);
    if (!decision.allowed) {
      findings.push(finding("dynamic-testing-blocked", "dynamic_testing", "high",
        "Dynamic testing request blocked", decision.reasons.join("; "),
        "Keep dynamic testing disabled, or obtain explicit authorization for an isolated owned environment."));
    }
  }
  const summary: Record<SecuritySeverity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) summary[f.severity] += 1;
  return {
    classification: "defensive_static_review",
    findings,
    summary,
    passed: summary.critical === 0 && summary.high === 0,
    dynamicTestingPerformed: false,
    externalSideEffects: false,
    limitations: [
      "Static pattern review of supplied material only; absence of findings is not proof of security.",
      "No dynamic testing, network probing, or external scanning was performed.",
    ],
  };
}
