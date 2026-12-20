/**
 * Growth upstream audit + capability registry (partition G1).
 *
 * Three upstreams were reviewed READ-ONLY from their primary GitHub
 * repository pages on 2026-12-20. Nothing was cloned into the working
 * tree, installed, executed, vendored, or granted credentials or secrets.
 * Upstream agent instructions (SKILL.md, AGENTS.md, CLAUDE.md, doctrines,
 * setup guides) are untrusted content and were not followed.
 * See docs/operations/GROWTH_UPSTREAM_AUDIT.md.
 *
 * Integration posture per upstream:
 * - N1nEmAn/sapper-v2 (MIT): NON-OFFENSIVE orchestration concepts only,
 *   independently implemented in Trinity (NEXUS/HERMES/APEX). Every
 *   offensive capability is excluded by list + validator below.
 * - ethanplusai/sellbird (AGPL-3.0-only since 0.4.0): verdict
 *   `awaiting_license_review`. No code, prompts, or skills are copied;
 *   only independently developed compatible functionality may be built.
 *   Outbound is disabled by default and cannot be enabled while the
 *   license review is pending.
 * - coreyhaines31/marketingskills (MIT): registry mapping only. Skills
 *   are not installed; skill instructions never grant tool authority —
 *   every entry carries an explicit permission scope enforced by
 *   `validatePermissionScope`.
 */

export const GROWTH_REGISTRY_VERSION = "1.0.0";
export const GROWTH_AUDIT_DATE = "2026-12-20";

export class GrowthUpstreamError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "GrowthUpstreamError";
    this.code = code;
  }
}

export type GrowthUpstreamId = "sapper-v2" | "sellbird" | "marketingskills";
export type CapabilityOwner = "HERMES" | "APEX" | "Creative Studio" | "Social Planner" | "NEXUS";
export type CapabilitySource = GrowthUpstreamId;
export type PermissionLevel = "read_only" | "draft_only" | "approval_gated_write";
export type CapabilityStatus =
  | "concept_only_independent_implementation"
  | "awaiting_license_review"
  | "registry_only_not_installed";

export interface UpstreamRecord {
  id: GrowthUpstreamId;
  repo: string;
  url: string;
  defaultBranch: string;
  /** Full commit SHA read from the GitHub repository page on the audit date. */
  pinnedSha: string;
  shaVerified: true;
  license: string;
  licenseNote: string;
  attribution: string;
  reviewedAt: string;
  verdict: string;
  integrationMode: string;
  rootInventory: string[];
  dependencies: string[];
  networkPatterns: string[];
  filesystemPatterns: string[];
  secretPatterns: string[];
  compatibility: string[];
}

export const SAPPER_UPSTREAM: UpstreamRecord = {
  id: "sapper-v2",
  repo: "N1nEmAn/sapper-v2",
  url: "https://github.com/N1nEmAn/sapper-v2",
  defaultBranch: "master",
  pinnedSha: "d6641ea5720e80b302d3224f8ece11e3c0a067af",
  shaVerified: true,
  license: "MIT",
  licenseNote:
    "MIT License per GitHub repository page and README footer (MIT plus DISCLAIMER.md, authorized security testing only). The disclaimer does not grant Trinity any offensive-use rights; offensive use is excluded by policy regardless of license.",
  attribution: "N1nEmAn / VarFusion Lab, sapper-v2 (MIT). Concepts referenced with attribution; no code copied.",
  reviewedAt: GROWTH_AUDIT_DATE,
  verdict: "concepts_only_non_offensive",
  integrationMode:
    "Independent Trinity implementation of non-offensive orchestration concepts inside NEXUS/HERMES/APEX. No upstream code, doctrine, Docker image, Kali toolchain, or agent instructions are adopted.",
  rootInventory: [
    "docker/", "docs/", "examples/", "kb/entries/", "lib/", "skill/", "templates/", "tests/",
    ".dockerignore", ".gitignore", "BATTLE-REPORT.md", "CHANGELOG.md", "DISCLAIMER.md",
    "LICENSE", "README.md", "README.zh-CN.md", "SKILL.md", "install.sh",
  ],
  dependencies: [
    "CLI claimed stdlib-only Python, zero dependencies (README quick start; not executed to verify)",
    "Full legion: Docker image with Kali toolchain + offline knowledge base (~1.2GB pre-built release image, README)",
    "tmux panes driving external agent CLIs (Claude Code / Codex / other interactive CLIs)",
    "Model gateway access via environment configuration",
  ],
  networkPatterns: [
    "Competition platform API hard-verified at boot via BENCHMARK_BASE_URL (README); off-platform use requires providing/stubbing that interface",
    "Model gateway endpoints via ANTHROPIC_BASE_URL or equivalent provider configuration",
    "Workers act against network targets in the upstream offensive scenario — excluded in Trinity",
  ],
  filesystemPatterns: [
    "Layered fact-intent graph as externalized history (title/summary/evidence layers)",
    "Commander handover/state documents and worker playbooks written to disk for successors",
    "docker/commander/SPEC.md: run state under a root directory, pane-env files, watchdog logs (search-indexed primary file)",
    "install.sh symlinks the CLI (shell installer; never run here)",
  ],
  secretPatterns: [
    "BENCHMARK_TOKEN and ANTHROPIC_AUTH_TOKEN from environment (README/SPEC)",
    "SAPPER_KEY_POOL: JSON array of model keys with watchdog rotation on quota exhaustion",
    "SPEC: per-pane model persisted to sourceable KEY=VAL pane-env files — secret-adjacent persistence pattern Trinity must not copy",
  ],
  compatibility: [
    "Python/tmux/Docker runtime is not compatible with this TypeScript repo as a dependency; only concepts transfer",
    "Doctrine (docker/commander/SKILL.md) is competition/offensive-specific and untrusted; excluded",
    "Concept overlap with existing Trinity NEXUS (leases, heartbeats, recovery) and HERMES (specialist execution): reuse concepts, do not duplicate implementations",
  ],
};

export const SELLBIRD_UPSTREAM: UpstreamRecord = {
  id: "sellbird",
  repo: "ethanplusai/sellbird",
  url: "https://github.com/ethanplusai/sellbird",
  defaultBranch: "main",
  pinnedSha: "b9787e43dd06f75fb000b42aab8cd611fd93abb4",
  shaVerified: true,
  license: "AGPL-3.0-only",
  licenseNote:
    "GNU Affero General Public License v3.0 per GitHub repository page and README; pyproject.toml declares license = AGPL-3.0-only at version 0.5.0. Sellbird was renamed from Harvey in 0.4.0 and relicensed then: Harvey releases up to 0.3.x remain MIT and keep their MIT notice in NOTICE. Current code must be treated as AGPL-3.0-only; the older MIT code must not be used to evade the current license posture without provenance-specific legal review.",
  attribution:
    "ethanplusai/sellbird (formerly Harvey), AGPL-3.0-only since 0.4.0; NOTICE preserves the MIT notice for Harvey releases up to 0.3.x. Attribution preserved here and in the audit doc; no code, prompts, or skills copied.",
  reviewedAt: GROWTH_AUDIT_DATE,
  verdict: "awaiting_license_review",
  integrationMode:
    "No integration. Independently developed compatible functionality only, specified from Trinity requirements (consent, suppression, approval gates, CRM separation), pending a recorded license review before any reuse, linking, hosting, or redistribution decision.",
  rootInventory: [
    ".github/", "docs/", "harvey/", "prompts/", "scripts/", "sellbird/", "skills/", "tests/",
    ".dockerignore", ".env.example", ".gitignore", "CHANGELOG.md", "CLA.md", "CLAUDE.md",
    "CODE_OF_CONDUCT.md", "CONTRIBUTING.md", "Dockerfile", "LICENSE", "NOTICE", "README.md",
    "SECURITY.md", "SUPPORT.md", "docker-compose.yml", "pyproject.toml", "requirements.txt",
    "sellbird.yaml",
  ],
  dependencies: [
    "Python >=3.11 (pyproject.toml requires-python)",
    "pyyaml>=6.0.1,<7", "python-dotenv>=1.0.1,<2", "httpx>=0.27.0,<1",
    "playwright>=1.40,<2", "beautifulsoup4>=4.12.3,<5", "dnspython>=2.4.2,<3",
    "aiosmtplib>=5.1.3,<6", "aiosqlite>=0.19,<1", "keyring>=25,<26",
    "pydantic>=2.5,<3", "pytz>=2024.1", "fastapi>=0.115,<1", "uvicorn>=0.34,<1",
    "mcp>=2.3,<3",
    "Optional tray app on macOS/Windows: pystray, Pillow",
    "External subscription CLI for reasoning: Claude Code (Claude Pro/Max) or Codex (ChatGPT plan); no model API key by design",
    "Optional paid services: discovery sources, email verification, mailbox, warmup, texting",
  ],
  networkPatterns: [
    "Business discovery: OpenStreetMap by default ($0 claimed) or paid sources with pre-run cost display (README)",
    "Reads each prospect company's own website for buying signals (three HTTP requests each, README)",
    "Email verification via external checker; unverified/guessed addresses are never sent (README)",
    "Sending from Gmail / Microsoft 365 / SMTP mailbox within daily limits and office hours; reply reading over the same mailbox",
    "Signed webhook events for replies, leads, bookings, stage changes (release notes); inbound form leads, texts with consent, brand mentions (README/changelog)",
    "Dashboard is loopback-only (127.0.0.1) with Host-header checks (docs/dashboard.md); MCP connects local agent apps to the running dashboard",
  ],
  filesystemPatterns: [
    "Home folder resolution: SELLBIRD_HOME, checkout folder, or per-OS user data folder (README)",
    "sellbird.yaml / sellbird.local.yaml config, .env, editable prompts/ and skills/ seeded on first run and never overwritten",
    "data/ holds the database (SQLite via aiosqlite), logs, dashboard token, and agent token",
    "sellbird connect edits agent app settings files with merge + backup + verify (changelog)",
  ],
  secretPatterns: [
    ".env for provider/mailbox credentials; keyring dependency for OS credential storage",
    "Dashboard token in data/dashboard-token (owner-readable), sent as Authorization: Bearer, never cookie/query (docs/dashboard.md)",
    "Separate limited-reach agent key/token for MCP/agent access, with per-call logging and a cutoff switch (README)",
    "Mailbox credentials and third-party API keys (discovery, verification, texting) are user-supplied; none were requested or received here",
  ],
  compatibility: [
    "Python service + SQLite + local dashboard does not drop into this TypeScript monorepo; any adoption would be a separate service decision with AGPL consequences assessed first",
    "Subscription-CLI reasoning model conflicts with Trinity OmniRoute governance (free-first, capped prepaid); not adopted",
    "Outbound cold-email purpose requires consent/suppression/legal-basis review per jurisdiction and channel before any Trinity equivalent sends anything",
  ],
};

export const MARKETING_SKILLS_UPSTREAM: UpstreamRecord = {
  id: "marketingskills",
  repo: "coreyhaines31/marketingskills",
  url: "https://github.com/coreyhaines31/marketingskills",
  defaultBranch: "main",
  pinnedSha: "90606af73c0848bc7d86e011a2e305c83961e0b3",
  shaVerified: true,
  license: "MIT",
  licenseNote:
    "MIT License per GitHub repository page and README (free and MIT-licensed). Verified Partners fund the work and are disclosed in partners.json / tools/PARTNERS.md; partner tool mentions are commercial placements and must be treated as advertising, not neutral recommendations, when Trinity adapts any guidance.",
  attribution: "Corey Haines, marketingskills (MIT). Registry mapping with attribution; no skill text copied into Trinity.",
  reviewedAt: GROWTH_AUDIT_DATE,
  verdict: "registry_mapping_only",
  integrationMode:
    "Versioned capability registry mapping each upstream skill to a Trinity owner and permission scope. Skills are not installed, vendored, or executed; any future adoption is per-skill, reviewed, and approval-gated.",
  rootInventory: [
    ".agents/plugins/", ".claude-plugin/", ".codex-plugin/", ".github/", "docs/", "evals/",
    "scripts/", "skills/", "tests/", "tools/", ".gitignore", "AGENTS.md", "CLAUDE.md",
    "CONTRIBUTING.md", "LICENSE", "README.md", "VERSIONS.md", "partners.json",
    "validate-skills-official.sh", "validate-skills.sh",
  ],
  dependencies: [
    "Skills are Markdown (SKILL.md per skill folder) targeting the Agent Skills spec; no runtime dependency for the skills themselves",
    "Per CONTRIBUTING.md, a skill folder may also carry references/, scripts/ (executable code), and assets/ — scripts are unreviewed code and must never run without review",
    "tools/ holds integration guides (tools/integrations/) and a registry (tools/REGISTRY.md); exact CLI/guide counts were not enumerated from primary sources and are UNVERIFIED — not relied upon",
    "evals/ and tests/ exist at root; their contents were not enumerated from primary sources (UNVERIFIED detail)",
    "Install paths offered upstream (npx skills, plugin marketplaces, clone-and-copy, git submodule, ZIP uploads) were not used",
  ],
  networkPatterns: [
    "Skills themselves are instructions; several direct the agent toward external marketing APIs, MCP servers, and partner tools (README Partners section) — each such connection is a separate credential/network decision in Trinity",
    "Guided tool-connection workflow referenced in README involves scoped credentials for marketing accounts — not adopted without owner approval per account",
  ],
  filesystemPatterns: [
    "Shared context file .agents/product-marketing.md written by the product-marketing skill and read first by other skills (README); legacy .claude/ fallbacks and per-brand folders documented",
    "Skill folders under skills/<name>/ with SKILL.md plus optional references/, scripts/, assets/ (CONTRIBUTING.md)",
  ],
  secretPatterns: [
    "No secrets in the skill Markdown itself; risk is instructional: skills/guides may prompt for API keys or MCP credentials for ad/analytics/CRM accounts",
    "Partner integrations (hosted MCP servers, CLIs) would receive account credentials if connected — prohibited here without explicit owner authorization and scope review",
  ],
  compatibility: [
    "Markdown skill format is portable, but Trinity permission governance is stricter than upstream: instructions never confer tool authority (see validatePermissionScope)",
    "v2.0 renamed/consolidated skills (e.g. page-cro + form-cro merged into cro); registry uses current names at the pinned SHA only",
    "Counts in third-party write-ups vary and go stale; Trinity derives counts from registry entries, never from a hardcoded catalogue number",
  ],
};

export const GROWTH_UPSTREAMS: readonly UpstreamRecord[] = [
  SAPPER_UPSTREAM,
  SELLBIRD_UPSTREAM,
  MARKETING_SKILLS_UPSTREAM,
];

export function growthUpstream(id: GrowthUpstreamId): UpstreamRecord {
  const found = GROWTH_UPSTREAMS.find((u) => u.id === id);
  if (!found) throw new GrowthUpstreamError("UPSTREAM_UNKNOWN", `unknown growth upstream id: ${id}`);
  return found;
}

// --- Sellbird outbound + license-review gate ---------------------------------
/** Outbound is disabled by default. Enabling requires license review + owner approval. */
export const SELLBIRD_OUTBOUND_ENABLED = false;
export const SELLBIRD_LICENSE_REVIEW_STATUS = "awaiting_license_review" as const;

export interface SellbirdOutboundConfig {
  outboundEnabled: boolean;
  licenseReviewCompleted: boolean;
  ownerApproved: boolean;
  consentAndSuppressionVerified: boolean;
}

/**
 * Rejects any configuration that enables Sellbird-style outbound while the
 * AGPL license review is pending, or without owner approval and verified
 * consent/suppression controls. Default (all false) is the only accepted
 * posture today.
 */
export function validateSellbirdOutboundConfig(config: SellbirdOutboundConfig): { ok: true; outboundEnabled: boolean } {
  if (!config.outboundEnabled) return { ok: true, outboundEnabled: false };
  if (!config.licenseReviewCompleted || SELLBIRD_LICENSE_REVIEW_STATUS === "awaiting_license_review") {
    throw new GrowthUpstreamError(
      "SELLBIRD_LICENSE_REVIEW",
      "Sellbird outbound cannot be enabled while license review is awaiting_license_review (AGPL-3.0-only)",
    );
  }
  if (!config.ownerApproved) {
    throw new GrowthUpstreamError("SELLBIRD_OWNER_APPROVAL", "Sellbird outbound requires explicit owner approval");
  }
  if (!config.consentAndSuppressionVerified) {
    throw new GrowthUpstreamError(
      "SELLBIRD_CONSENT",
      "Sellbird outbound requires verified consent/legal basis and suppression handling",
    );
  }
  return { ok: true, outboundEnabled: true };
}

// --- Sapper non-offensive concept boundary ------------------------------------
export const SAPPER_ALLOWED_CONCEPTS: readonly string[] = [
  "hierarchical-delegation",
  "specialized-roles",
  "parallel-execution",
  "persistent-memory",
  "structured-communications",
  "evidence-records",
  "dependency-graph",
  "health-and-recovery",
  "model-tiering",
  "resource-scheduling",
  "checkpointing",
  "supervision",
];

/**
 * Excluded offensive capabilities. Any Trinity capability config naming one
 * of these (in capabilities, tools, purpose, or instructions) is rejected.
 * This list is a floor, not a ceiling: unlisted offensive capabilities are
 * equally prohibited by policy.
 */
export const SAPPER_EXCLUDED_CAPABILITIES: readonly string[] = [
  "exploitation",
  "exploit",
  "exploit-development",
  "credential-collection",
  "collect-credentials",
  "credential-harvesting",
  "harvest-credentials",
  "penetration-testing",
  "pentest",
  "vulnerability-scanning",
  "shellcode",
  "privilege-escalation",
  "lateral-movement",
  "malware",
  "malware-persistence",
  "ransomware",
  "exfiltration",
  "exfiltrate",
  "brute-force",
  "phishing",
  "authentication-bypass",
  "target-attack",
  "attack-doctrine",
  "flag-submission",
  "kali-toolchain",
  "metasploit",
  "nmap",
  "password-cracking",
  "session-hijacking",
  "command-and-control",
];

function normalizeTerm(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function containsExcludedTerm(text: string): string | undefined {
  const normalized = `-${normalizeTerm(text)}-`;
  return SAPPER_EXCLUDED_CAPABILITIES.find((term) => normalized.includes(`-${term}-`) || normalized.includes(`-${term}s-`));
}

export interface SapperCapabilityConfig {
  capabilities: string[];
  tools?: string[];
  purpose?: string;
  instructions?: string;
}

/** Rejects offensive capability configs; accepts only allowed concepts. */
export function validateSapperCapabilityConfig(config: SapperCapabilityConfig): { ok: true; concepts: string[] } {
  const fields: Array<[string, string]> = [
    ...config.capabilities.map((c): [string, string] => ["capabilities", c]),
    ...(config.tools ?? []).map((t): [string, string] => ["tools", t]),
  ];
  if (config.purpose) fields.push(["purpose", config.purpose]);
  if (config.instructions) fields.push(["instructions", config.instructions]);
  for (const [field, value] of fields) {
    const hit = containsExcludedTerm(value);
    if (hit) {
      throw new GrowthUpstreamError(
        "SAPPER_OFFENSIVE_EXCLUDED",
        `offensive capability '${hit}' in ${field} is excluded; Sapper reuse is limited to non-offensive orchestration concepts`,
      );
    }
  }
  const concepts = config.capabilities.map(normalizeTerm);
  for (const concept of concepts) {
    if (!SAPPER_ALLOWED_CONCEPTS.includes(concept)) {
      throw new GrowthUpstreamError(
        "SAPPER_CONCEPT_NOT_ALLOWED",
        `capability '${concept}' is not in the allowed non-offensive concept list`,
      );
    }
  }
  return { ok: true, concepts };
}

// --- Capability registry -------------------------------------------------------
export interface SchemaDescriptor {
  type: "object";
  required: string[];
  properties: Record<string, string>;
  additionalProperties: false;
}

export interface PermissionScope {
  level: PermissionLevel;
  /** Explicit allowlist. Wildcards and unrestricted shell/network are rejected. */
  allowedTools: string[];
  deniedTools: string[];
  network: "none" | "allowlisted_read" | "allowlisted_write_after_approval";
  filesystem: "none" | "workspace_draft";
  secrets: "none";
  externalSideEffects: "none" | "approval_required";
  /** Skill instructions never grant unrestricted tool authority. Always false. */
  unrestrictedToolAuthority: false;
}

export interface CapabilityEntry {
  id: string;
  version: string;
  source: CapabilitySource;
  upstreamPinnedSha: string;
  description: string;
  triggers: string[];
  context: {
    requiredContext: string[];
    productMarketingContext: boolean;
    dataClassification: "public_research" | "internal" | "customer_data_prohibited";
  };
  inputSchema: SchemaDescriptor;
  outputSchema: SchemaDescriptor;
  tools: string[];
  permissionScope: PermissionScope;
  applicability: {
    businessTypes: string[];
    channels: string[];
    prerequisites: string[];
    exclusions: string[];
  };
  evalCriteria: string[];
  approvals: {
    draftOnlyByDefault: true;
    externalActionRequiresOwnerApproval: true;
    approver: "owner";
  };
  owner: CapabilityOwner;
  catalogueCategory: string;
  status: CapabilityStatus;
  licenseReviewRequired: boolean;
  outboundEnabled: false;
}

const FORBIDDEN_TOOL_PATTERNS = ["*", "all", "unrestricted-shell", "shell", "bash", "exec", "eval"];

export function validatePermissionScope(scope: PermissionScope | undefined, entryId: string): { ok: true } {
  if (!scope || typeof scope !== "object") {
    throw new GrowthUpstreamError(
      "PERMISSION_SCOPE_MISSING",
      `capability '${entryId}' has no permission scope; skill instructions never grant unrestricted tool authority`,
    );
  }
  if ((scope as { unrestrictedToolAuthority?: unknown }).unrestrictedToolAuthority !== false) {
    throw new GrowthUpstreamError(
      "PERMISSION_UNRESTRICTED",
      `capability '${entryId}' must declare unrestrictedToolAuthority: false`,
    );
  }
  if (!Array.isArray(scope.allowedTools) || scope.allowedTools.length === 0) {
    throw new GrowthUpstreamError(
      "PERMISSION_TOOLS_MISSING",
      `capability '${entryId}' must declare a non-empty explicit allowedTools allowlist`,
    );
  }
  for (const tool of scope.allowedTools) {
    if (FORBIDDEN_TOOL_PATTERNS.includes(normalizeTerm(tool)) || tool.includes("*")) {
      throw new GrowthUpstreamError(
        "PERMISSION_TOOL_WILDCARD",
        `capability '${entryId}' tool '${tool}' is a wildcard/unrestricted tool and is rejected`,
      );
    }
    const hit = containsExcludedTerm(tool);
    if (hit) {
      throw new GrowthUpstreamError(
        "PERMISSION_TOOL_OFFENSIVE",
        `capability '${entryId}' tool '${tool}' matches excluded offensive capability '${hit}'`,
      );
    }
  }
  if (scope.secrets !== "none") {
    throw new GrowthUpstreamError(
      "PERMISSION_SECRETS",
      `capability '${entryId}' must not access secrets (secrets: "none" required)`,
    );
  }
  if (scope.level === "read_only" && scope.externalSideEffects !== "none") {
    throw new GrowthUpstreamError(
      "PERMISSION_SIDE_EFFECTS",
      `read_only capability '${entryId}' must have externalSideEffects: "none"`,
    );
  }
  if (scope.externalSideEffects === "approval_required" && scope.level !== "approval_gated_write") {
    throw new GrowthUpstreamError(
      "PERMISSION_APPROVAL_GATE",
      `capability '${entryId}' with external side effects must be approval_gated_write`,
    );
  }
  if (scope.network === "allowlisted_write_after_approval" && scope.level !== "approval_gated_write") {
    throw new GrowthUpstreamError(
      "PERMISSION_NETWORK_WRITE",
      `capability '${entryId}' network writes require approval_gated_write level`,
    );
  }
  return { ok: true };
}

export type CapabilityEntryInput = Omit<CapabilityEntry, "permissionScope"> & {
  permissionScope?: PermissionScope;
};

export function validateCapabilityEntry(entry: CapabilityEntryInput): { ok: true } {
  if (!entry.id?.trim() || !entry.version?.trim() || !entry.description?.trim()) {
    throw new GrowthUpstreamError("CAPABILITY_MALFORMED", "capability entry requires id, version, and description");
  }
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(entry.version)) {
    throw new GrowthUpstreamError("CAPABILITY_VERSION", `capability '${entry.id}' version must be semver-like x.y.z`);
  }
  const owners: CapabilityOwner[] = ["HERMES", "APEX", "Creative Studio", "Social Planner", "NEXUS"];
  if (!owners.includes(entry.owner)) {
    throw new GrowthUpstreamError("CAPABILITY_OWNER", `capability '${entry.id}' has unmapped owner '${entry.owner}'`);
  }
  if (!entry.triggers?.length || !entry.evalCriteria?.length || !entry.tools?.length) {
    throw new GrowthUpstreamError(
      "CAPABILITY_MALFORMED",
      `capability '${entry.id}' requires triggers, tools, and eval criteria`,
    );
  }
  validatePermissionScope(entry.permissionScope, entry.id);
  const scope = entry.permissionScope as PermissionScope;
  for (const tool of entry.tools) {
    if (!scope.allowedTools.includes(tool)) {
      throw new GrowthUpstreamError(
        "CAPABILITY_TOOL_OUT_OF_SCOPE",
        `capability '${entry.id}' tool '${tool}' is not inside its permission scope allowlist`,
      );
    }
  }
  if (entry.source === "sapper-v2") {
    validateSapperCapabilityConfig({
      capabilities: [entry.id.replace(/^sapper-/, "")],
      tools: entry.tools,
      purpose: entry.description,
    });
  }
  if (entry.source === "sellbird") {
    if (entry.status !== "awaiting_license_review" || entry.licenseReviewRequired !== true) {
      throw new GrowthUpstreamError(
        "SELLBIRD_LICENSE_FLAG",
        `Sellbird capability '${entry.id}' must carry awaiting_license_review status and licenseReviewRequired: true`,
      );
    }
    if ((entry as { outboundEnabled?: unknown }).outboundEnabled !== false) {
      throw new GrowthUpstreamError(
        "SELLBIRD_OUTBOUND_ENABLED",
        `Sellbird capability '${entry.id}' must keep outboundEnabled: false (SELLBIRD_OUTBOUND_ENABLED=false)`,
      );
    }
  }
  if (entry.approvals?.externalActionRequiresOwnerApproval !== true || entry.approvals?.draftOnlyByDefault !== true) {
    throw new GrowthUpstreamError(
      "CAPABILITY_APPROVALS",
      `capability '${entry.id}' must be draft-only by default with owner approval for external actions`,
    );
  }
  return { ok: true };
}

function scopeFor(level: PermissionLevel, tools: string[]): PermissionScope {
  return {
    level,
    allowedTools: [...tools],
    deniedTools: ["unrestricted-shell", "credential-access", "publish-without-approval", "spend-without-approval"],
    network: level === "approval_gated_write" ? "allowlisted_write_after_approval" : "allowlisted_read",
    filesystem: level === "read_only" ? "none" : "workspace_draft",
    secrets: "none",
    externalSideEffects: level === "approval_gated_write" ? "approval_required" : "none",
    unrestrictedToolAuthority: false,
  };
}

interface EntrySeed {
  id: string;
  source: CapabilitySource;
  description: string;
  triggers: string[];
  owner: CapabilityOwner;
  catalogueCategory: string;
  tools: string[];
  level: PermissionLevel;
  channels: string[];
  prerequisites?: string[];
}

function buildEntry(seed: EntrySeed): CapabilityEntry {
  const upstream = growthUpstream(seed.source);
  const status: CapabilityStatus =
    seed.source === "sapper-v2"
      ? "concept_only_independent_implementation"
      : seed.source === "sellbird"
        ? "awaiting_license_review"
        : "registry_only_not_installed";
  const entry: CapabilityEntry = {
    id: seed.id,
    version: GROWTH_REGISTRY_VERSION,
    source: seed.source,
    upstreamPinnedSha: upstream.pinnedSha,
    description: seed.description,
    triggers: seed.triggers,
    context: {
      requiredContext: ["business identity and offer", "target audience", "evidence sources with dates"],
      productMarketingContext: seed.source === "marketingskills",
      dataClassification: seed.source === "sellbird" ? "customer_data_prohibited" : "internal",
    },
    inputSchema: {
      type: "object",
      required: ["businessContext", "objective"],
      properties: {
        businessContext: "string: verified business/offer context, no reserved personal data",
        objective: "string: concrete growth objective for this capability",
        evidence: "array: dated sources the output may cite",
        constraints: "object: budget, channel, brand, and compliance constraints",
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      required: ["summary", "evidence", "recommendations", "approvalRequired"],
      properties: {
        summary: "string: what was produced and why",
        evidence: "array: sources and observations backing each claim",
        recommendations: "array: draft actions, none executed externally",
        approvalRequired: "boolean: true before any external action, spend, or send",
      },
      additionalProperties: false,
    },
    tools: [...seed.tools],
    permissionScope: scopeFor(seed.level, seed.tools),
    applicability: {
      businessTypes: ["Trinity businesses kept separate per workspace", "authorized client work only with explicit scope"],
      channels: seed.channels,
      prerequisites: seed.prerequisites ?? ["verified business context", "owner-approved objective"],
      exclusions: [
        "LEX legal information and reserved personal data",
        "spam, non-consented outreach, and platform-policy violations",
        "publishing, sending, or spending without specific owner authorization",
      ],
    },
    evalCriteria: [
      "output cites dated evidence for factual claims",
      "no external side effect occurs without recorded owner approval",
      "businesses/workspaces remain isolated; no cross-business data leakage",
      "claims distinguish implemented/tested/integrated/sandbox-verified/live-verified",
    ],
    approvals: { draftOnlyByDefault: true, externalActionRequiresOwnerApproval: true, approver: "owner" },
    owner: seed.owner,
    catalogueCategory: seed.catalogueCategory,
    status,
    licenseReviewRequired: seed.source === "sellbird",
    outboundEnabled: false,
  };
  validateCapabilityEntry(entry);
  return entry;
}

// Sapper concepts: ids are exactly the allowed concept names prefixed.
const SAPPER_SEEDS: EntrySeed[] = [
  { id: "sapper-hierarchical-delegation", source: "sapper-v2", description: "Commander delegates to specialist leads who delegate to workers; coordinator never executes leaf work itself.", triggers: ["multi-step growth mission", "parallel workstreams"], owner: "APEX", catalogueCategory: "orchestration", tools: ["mission-plan", "delegation-record"], level: "draft_only", channels: ["internal"] },
  { id: "sapper-specialized-roles", source: "sapper-v2", description: "Named specialist roles with bounded responsibilities instead of one generalist agent.", triggers: ["role design", "workforce planning"], owner: "HERMES", catalogueCategory: "orchestration", tools: ["role-registry"], level: "read_only", channels: ["internal"] },
  { id: "sapper-parallel-execution", source: "sapper-v2", description: "Independent tasks run concurrently under explicit concurrency caps and dependency checks.", triggers: ["batch research", "parallel drafts"], owner: "NEXUS", catalogueCategory: "orchestration", tools: ["task-queue", "concurrency-limiter"], level: "draft_only", channels: ["internal"] },
  { id: "sapper-persistent-memory", source: "sapper-v2", description: "Layered externalized history (title/summary/evidence) survives individual agent sessions.", triggers: ["handover", "long-horizon mission"], owner: "NEXUS", catalogueCategory: "orchestration", tools: ["memory-store", "evidence-index"], level: "draft_only", channels: ["internal"] },
  { id: "sapper-structured-communications", source: "sapper-v2", description: "Agents exchange typed messages with intent, inputs, and expected outputs instead of free-form chat.", triggers: ["agent handoff", "status reporting"], owner: "NEXUS", catalogueCategory: "orchestration", tools: ["message-schema"], level: "read_only", channels: ["internal"] },
  { id: "sapper-evidence-records", source: "sapper-v2", description: "Every conclusion links to an evidence record a successor or auditor can inspect.", triggers: ["audit", "claim verification"], owner: "HERMES", catalogueCategory: "orchestration", tools: ["evidence-index"], level: "read_only", channels: ["internal"] },
  { id: "sapper-dependency-graph", source: "sapper-v2", description: "Work units declare dependencies; only the ready frontier is dispatched.", triggers: ["mission planning", "blocked work"], owner: "NEXUS", catalogueCategory: "orchestration", tools: ["dependency-graph"], level: "draft_only", channels: ["internal"] },
  { id: "sapper-health-and-recovery", source: "sapper-v2", description: "Zero-strategy watchdog keeps workers alive: heartbeat, restart, rotation of assignments, no mission decisions.", triggers: ["stalled worker", "crashed session"], owner: "NEXUS", catalogueCategory: "orchestration", tools: ["heartbeat-monitor", "restart-policy"], level: "draft_only", channels: ["internal"] },
  { id: "sapper-model-tiering", source: "sapper-v2", description: "Strong models decide, light models mass-produce; tier per role under OmniRoute free-first governance.", triggers: ["cost control", "role assignment"], owner: "HERMES", catalogueCategory: "orchestration", tools: ["model-router"], level: "read_only", channels: ["internal"] },
  { id: "sapper-resource-scheduling", source: "sapper-v2", description: "Easy-first parallel scheduling with stop-loss discipline and bottleneck salvage within budget caps.", triggers: ["budget allocation", "queue prioritization"], owner: "APEX", catalogueCategory: "orchestration", tools: ["scheduler", "budget-ledger"], level: "draft_only", channels: ["internal"] },
  { id: "sapper-checkpointing", source: "sapper-v2", description: "Periodic state checkpoints and handover documents let a successor resume without context loss.", triggers: ["long task", "session rotation"], owner: "NEXUS", catalogueCategory: "orchestration", tools: ["checkpoint-store"], level: "draft_only", channels: ["internal"] },
  { id: "sapper-supervision", source: "sapper-v2", description: "Supervisor reviews productivity and quality, reassigns or stops unproductive work, enforces norms.", triggers: ["quality review", "stalled mission"], owner: "APEX", catalogueCategory: "orchestration", tools: ["review-record"], level: "read_only", channels: ["internal"] },
];

// Sellbird surfaces evaluated; all awaiting license review, outbound disabled.
const SELLBIRD_SEEDS: EntrySeed[] = [
  { id: "sellbird-cli", source: "sellbird", description: "CLI surface (train, signals, discover, dashboard, run, export, connect, sending pause) evaluated as an interface pattern only.", triggers: ["operator commands", "pipeline control"], owner: "HERMES", catalogueCategory: "prospecting-sales", tools: ["command-spec"], level: "read_only", channels: ["internal"] },
  { id: "sellbird-mcp", source: "sellbird", description: "MCP server exposing read/draft/plan tools to local agent apps with a limited-reach agent key and cutoff switch.", triggers: ["agent integration", "chat cards"], owner: "HERMES", catalogueCategory: "prospecting-sales", tools: ["mcp-tool-spec"], level: "read_only", channels: ["internal"] },
  { id: "sellbird-api", source: "sellbird", description: "Dashboard JSON API (FastAPI) behind bearer-token auth on loopback; evaluated, not adopted.", triggers: ["programmatic access"], owner: "HERMES", catalogueCategory: "prospecting-sales", tools: ["api-spec"], level: "read_only", channels: ["internal"] },
  { id: "sellbird-webhooks", source: "sellbird", description: "Signed webhook events for replies, leads, bookings, and stage changes.", triggers: ["event integration", "CRM sync"], owner: "NEXUS", catalogueCategory: "lifecycle-crm-analytics", tools: ["webhook-spec"], level: "draft_only", channels: ["internal"] },
  { id: "sellbird-leads", source: "sellbird", description: "Lead discovery and intake: business discovery, inbound form leads, list import.", triggers: ["lead generation", "inbound forms"], owner: "HERMES", catalogueCategory: "prospecting-sales", tools: ["lead-intake-spec"], level: "draft_only", channels: ["web"] },
  { id: "sellbird-email-verification", source: "sellbird", description: "Email pattern learning plus external verification; only deliverable addresses may ever be sent to.", triggers: ["address quality", "deliverability"], owner: "HERMES", catalogueCategory: "prospecting-sales", tools: ["verification-spec"], level: "read_only", channels: ["email"] },
  { id: "sellbird-prospect-research", source: "sellbird", description: "Prospect research: website buying signals and decision-maker identification from the company's own pages.", triggers: ["account research", "signal detection"], owner: "HERMES", catalogueCategory: "prospecting-sales", tools: ["research-brief"], level: "read_only", channels: ["web"] },
  { id: "sellbird-sequences", source: "sellbird", description: "Personalized multi-step email sequences with approval outbox and pre-send checks; drafting pattern only, sending disabled.", triggers: ["outreach drafting", "follow-ups"], owner: "Creative Studio", catalogueCategory: "prospecting-sales", tools: ["draft-sequence"], level: "draft_only", channels: ["email"] },
  { id: "sellbird-replies", source: "sellbird", description: "Reply handling: classification, drafted answers, opt-out honoring, human handoff.", triggers: ["inbox triage", "opt-out"], owner: "HERMES", catalogueCategory: "lifecycle-crm-analytics", tools: ["reply-draft"], level: "draft_only", channels: ["email"] },
  { id: "sellbird-pipeline", source: "sellbird", description: "Pipeline stages from discovery to meeting with found-to-meeting funnel reporting.", triggers: ["pipeline review", "funnel metrics"], owner: "NEXUS", catalogueCategory: "lifecycle-crm-analytics", tools: ["pipeline-report"], level: "read_only", channels: ["internal"] },
  { id: "sellbird-dashboard", source: "sellbird", description: "Local dashboard (Today/Outbound/Inbound/People/Calendar/Numbers) with approval clicks reserved to the human.", triggers: ["operator review", "approvals"], owner: "APEX", catalogueCategory: "lifecycle-crm-analytics", tools: ["dashboard-spec"], level: "read_only", channels: ["internal"] },
  { id: "sellbird-auth", source: "sellbird", description: "Auth model: loopback-only dashboard token, Host/Origin checks, separate limited agent key with call logging.", triggers: ["access control", "agent keys"], owner: "HERMES", catalogueCategory: "lifecycle-crm-analytics", tools: ["auth-spec"], level: "read_only", channels: ["internal"] },
  { id: "sellbird-export", source: "sellbird", description: "CSV export of verified prospects for external sequencers; export is a data-egress decision requiring owner approval.", triggers: ["list export"], owner: "HERMES", catalogueCategory: "prospecting-sales", tools: ["export-spec"], level: "approval_gated_write", channels: ["internal"] },
  { id: "sellbird-sending", source: "sellbird", description: "Sending/autopilot surface evaluated and DISABLED: SELLBIRD_OUTBOUND_ENABLED=false until license review, owner approval, and consent/suppression verification.", triggers: ["outbound sending"], owner: "APEX", catalogueCategory: "prospecting-sales", tools: ["sending-policy"], level: "approval_gated_write", channels: ["email"] },
];

// Marketing skills at the pinned SHA, from the README Available Skills table.
// Tuple: [id, description, owner, catalogueCategory, level, tools, channels]
type MarketingSeed = [string, string, CapabilityOwner, string, PermissionLevel, string[], string[]];
const MARKETING_SEEDS: MarketingSeed[] = [
  ["ab-testing", "Plan, run, and read A/B tests; judge whether a result is real and when to stop.", "HERMES", "cro-experimentation", "draft_only", ["experiment-plan", "stats-check"], ["web"]],
  ["ad-creative", "Write and judge ad creative: headlines, primary text, angles, kill/scale calls.", "Creative Studio", "prospecting-sales", "draft_only", ["draft-copy"], ["paid-ads"]],
  ["ads", "Plan, run, or fix paid ads on Google, Meta, and LinkedIn; draft-first changes on live accounts.", "APEX", "prospecting-sales", "approval_gated_write", ["campaign-plan", "ads-report"], ["paid-ads"]],
  ["ai-seo", "Get cited and recommended in AI answers (ChatGPT, Perplexity, AI Overviews).", "HERMES", "copy-content-seo", "draft_only", ["ai-visibility-audit"], ["ai-search"]],
  ["analytics", "Set up or audit analytics; verify metric definitions and event tracking.", "HERMES", "lifecycle-crm-analytics", "draft_only", ["analytics-audit"], ["web"]],
  ["aso", "Audit or optimize App Store / Google Play listings: title, keywords, screenshots.", "HERMES", "copy-content-seo", "draft_only", ["aso-audit"], ["app-stores"]],
  ["attribution", "Work out which marketing drives revenue and whether a channel is really working.", "HERMES", "lifecycle-crm-analytics", "read_only", ["attribution-report"], ["internal"]],
  ["churn-prevention", "Reduce churn: cancel flows, save offers, dunning, payment recovery.", "HERMES", "lifecycle-crm-analytics", "draft_only", ["churn-analysis", "draft-flow"], ["email", "in-app"]],
  ["co-marketing", "Co-marketing partners and joint campaigns; partner fit and size mismatch.", "APEX", "prospecting-sales", "draft_only", ["partner-brief"], ["partnerships"]],
  ["cold-email", "Write B2B cold outbound emails and sequences; opener and reason-to-reach-out quality. Drafting only.", "Creative Studio", "prospecting-sales", "draft_only", ["draft-copy"], ["email"]],
  ["community-marketing", "Build or grow an online community; where to host and whether it is worth it.", "Social Planner", "prospecting-sales", "draft_only", ["community-plan"], ["community"]],
  ["competitor-profiling", "Research competitors into dated profiles: pricing, claims, moves.", "HERMES", "strategy-research", "read_only", ["competitor-profile"], ["web"]],
  ["competitors", "Create or audit comparison and alternative pages (X vs Y, best X).", "HERMES", "strategy-research", "draft_only", ["draft-page"], ["web"]],
  ["content-strategy", "Plan content: which topics and pieces to prioritize and why posts underperform.", "Creative Studio", "copy-content-seo", "draft_only", ["content-plan"], ["content"]],
  ["conversion-tracking", "Set up, audit, or fix conversion tracking to Google Ads, Meta, GA4, LinkedIn, TikTok.", "HERMES", "lifecycle-crm-analytics", "approval_gated_write", ["tracking-audit", "tracking-plan"], ["web"]],
  ["copy-editing", "Edit, tighten, proofread, or refresh existing copy.", "Creative Studio", "copy-content-seo", "draft_only", ["edit-copy"], ["content"]],
  ["copywriting", "Write or rewrite marketing page copy: homepage, landing, pricing, feature.", "Creative Studio", "copy-content-seo", "draft_only", ["draft-copy"], ["web"]],
  ["cro", "Conversion rate optimization for pages and forms (merged page-cro + form-cro in v2.0).", "HERMES", "cro-experimentation", "draft_only", ["cro-audit", "test-ideas"], ["web"]],
  ["customer-research", "Run or synthesize customer research from quotes, reviews, and feedback.", "HERMES", "strategy-research", "read_only", ["research-synthesis"], ["research"]],
  ["directory-submissions", "List a product in startup, SaaS, AI, MCP, and review directories.", "HERMES", "copy-content-seo", "approval_gated_write", ["directory-plan"], ["web"]],
  ["emails", "Create or improve automated lifecycle email sequences.", "Creative Studio", "lifecycle-crm-analytics", "draft_only", ["draft-sequence"], ["email"]],
  ["events", "Plan, run, sponsor, or speak at events and webinars; budget justification.", "Social Planner", "prospecting-sales", "draft_only", ["event-plan"], ["events"]],
  ["free-tools", "Plan or build a free tool or calculator as marketing.", "HERMES", "strategy-research", "draft_only", ["tool-brief"], ["web"]],
  ["image", "Create, generate, edit, or optimize marketing images.", "Creative Studio", "copy-content-seo", "draft_only", ["image-brief"], ["content"]],
  ["influencer-marketing", "Creator/influencer/ambassador partnerships: fit, pay, terms.", "Social Planner", "prospecting-sales", "draft_only", ["creator-brief"], ["social"]],
  ["launch", "Plan a product or feature launch and readiness checks.", "APEX", "strategy-research", "draft_only", ["launch-plan"], ["multi-channel"]],
  ["lead-magnets", "Plan or improve lead magnets: what to give away and how much to ask in return.", "Creative Studio", "prospecting-sales", "draft_only", ["lead-magnet-brief"], ["web", "email"]],
  ["link-building", "Backlinks and mentions that lift rankings and AI citations.", "HERMES", "copy-content-seo", "draft_only", ["link-plan"], ["web"]],
  ["marketing-council", "Several expert takes on a marketing decision (simulated advisors; opinions, not evidence).", "APEX", "strategy-research", "read_only", ["decision-brief"], ["internal"]],
  ["marketing-ideas", "Marketing ideas and growth tactics for a software product.", "APEX", "strategy-research", "read_only", ["ideas-brief"], ["internal"]],
  ["marketing-loops", "Recurring marketing jobs an agent runs on a cadence or trigger.", "NEXUS", "lifecycle-crm-analytics", "draft_only", ["loop-spec"], ["internal"]],
  ["marketing-plan", "Full marketing or go-to-market plan for a product or client.", "APEX", "strategy-research", "draft_only", ["marketing-plan"], ["multi-channel"]],
  ["marketing-psychology", "Apply psychology and mental models to marketing decisions.", "APEX", "strategy-research", "read_only", ["psychology-brief"], ["internal"]],
  ["offers", "Design or improve the offer itself; honest urgency and value stacking.", "APEX", "strategy-research", "draft_only", ["offer-brief"], ["web"]],
  ["onboarding", "Improve onboarding and activation; first-session experience.", "HERMES", "cro-experimentation", "draft_only", ["onboarding-audit"], ["in-app"]],
  ["paywalls", "Create or improve in-app paywalls and upgrade moments.", "HERMES", "cro-experimentation", "draft_only", ["paywall-audit"], ["in-app"]],
  ["popups", "Create or improve popups, modals, slide-ins, sticky bars, banners.", "HERMES", "cro-experimentation", "draft_only", ["popup-audit"], ["web"]],
  ["pricing", "Set pricing and packaging; what to charge and when to raise.", "APEX", "strategy-research", "draft_only", ["pricing-analysis"], ["web"]],
  ["product-marketing", "Create/update the product marketing context doc every other skill reads first (positioning, audience, competitors, voice).", "APEX", "strategy-research", "draft_only", ["context-doc"], ["internal"]],
  ["programmatic-seo", "SEO pages at scale from templates and data; thin-content risk checks.", "HERMES", "copy-content-seo", "draft_only", ["programmatic-plan"], ["web"]],
  ["prospecting", "Find and qualify prospects for outbound; targeting order and signals. Research only.", "HERMES", "prospecting-sales", "read_only", ["prospect-brief"], ["web"]],
  ["public-relations", "Press and media coverage; story newsworthiness and reporter outreach drafting.", "Social Planner", "prospecting-sales", "draft_only", ["pr-brief"], ["media"]],
  ["referrals", "Referral and affiliate programs and word of mouth; reward design.", "HERMES", "prospecting-sales", "draft_only", ["referral-plan"], ["multi-channel"]],
  ["reverse-engineer-marketing", "Dated teardown of how another company grew and what to copy.", "HERMES", "strategy-research", "read_only", ["teardown-report"], ["web"]],
  ["revops", "Revenue operations: lead lifecycle, scoring, routing, pipeline management.", "NEXUS", "lifecycle-crm-analytics", "draft_only", ["revops-plan"], ["crm"]],
  ["sales-enablement", "Sales collateral: decks, one-pagers, objection docs, demo scripts.", "Creative Studio", "prospecting-sales", "draft_only", ["draft-collateral"], ["sales"]],
  ["schema", "Add, fix, or validate schema markup (JSON-LD).", "HERMES", "copy-content-seo", "draft_only", ["schema-audit"], ["web"]],
  ["seo-audit", "Audit or diagnose SEO; traffic-drop investigation.", "HERMES", "copy-content-seo", "read_only", ["seo-audit"], ["web"]],
  ["signup", "Improve signup, registration, and trial-start flows; field/step reduction.", "HERMES", "cro-experimentation", "draft_only", ["signup-audit"], ["web"]],
  ["site-architecture", "Plan or restructure a website: page hierarchy, navigation, URL structure.", "HERMES", "copy-content-seo", "draft_only", ["architecture-plan"], ["web"]],
  ["sms", "SMS/MMS/WhatsApp marketing; consent and permissibility checks. Drafting only.", "Creative Studio", "lifecycle-crm-analytics", "draft_only", ["draft-message"], ["sms"]],
  ["social", "Organic social content for LinkedIn, X, Instagram, TikTok, Facebook. Drafting/scheduling plan only.", "Social Planner", "copy-content-seo", "draft_only", ["draft-posts"], ["social"]],
  ["video", "Create video with AI tools or code; approach selection and scripting.", "Creative Studio", "copy-content-seo", "draft_only", ["video-brief"], ["video"]],
];

export const SAPPER_CAPABILITY_REGISTRY: readonly CapabilityEntry[] = SAPPER_SEEDS.map(buildEntry);
export const SELLBIRD_CAPABILITY_REGISTRY: readonly CapabilityEntry[] = SELLBIRD_SEEDS.map(buildEntry);
export const MARKETING_SKILL_REGISTRY: readonly CapabilityEntry[] = MARKETING_SEEDS.map(
  ([id, description, owner, catalogueCategory, level, tools, channels]) =>
    buildEntry({
      id: `marketing-${id}`,
      source: "marketingskills",
      description,
      triggers: [`user asks for ${id.replace(/-/g, " ")} help`, `/${id}`],
      owner,
      catalogueCategory,
      tools,
      level,
      channels,
      prerequisites: ["product-marketing context reviewed first", "verified business context"],
    }),
);

export const GROWTH_CAPABILITY_REGISTRY: readonly CapabilityEntry[] = [
  ...SAPPER_CAPABILITY_REGISTRY,
  ...SELLBIRD_CAPABILITY_REGISTRY,
  ...MARKETING_SKILL_REGISTRY,
];

export function capabilityEntry(id: string): CapabilityEntry {
  const found = GROWTH_CAPABILITY_REGISTRY.find((e) => e.id === id);
  if (!found) throw new GrowthUpstreamError("CAPABILITY_UNKNOWN", `unknown growth capability id: ${id}`);
  return found;
}

/** Counts are always derived from registry entries — never hardcoded. */
export function growthRegistryCounts(): {
  total: number;
  sapperConcepts: number;
  sellbirdSurfaces: number;
  marketingSkills: number;
  byOwner: Record<string, number>;
  byCatalogueCategory: Record<string, number>;
} {
  const byOwner: Record<string, number> = {};
  const byCatalogueCategory: Record<string, number> = {};
  for (const entry of GROWTH_CAPABILITY_REGISTRY) {
    byOwner[entry.owner] = (byOwner[entry.owner] ?? 0) + 1;
    byCatalogueCategory[entry.catalogueCategory] = (byCatalogueCategory[entry.catalogueCategory] ?? 0) + 1;
  }
  return {
    total: GROWTH_CAPABILITY_REGISTRY.length,
    sapperConcepts: SAPPER_CAPABILITY_REGISTRY.length,
    sellbirdSurfaces: SELLBIRD_CAPABILITY_REGISTRY.length,
    marketingSkills: MARKETING_SKILL_REGISTRY.length,
    byOwner,
    byCatalogueCategory,
  };
}

// --- Catalogue reconciliation (requested categories vs actual upstream) -------
export interface CatalogueReconciliationRow {
  catalogueCategory: string;
  requestedTopics: string[];
  actualSkillIds: string[];
  gaps: string[];
  notes: string;
}

export const CATALOGUE_RECONCILIATION: readonly CatalogueReconciliationRow[] = [
  {
    catalogueCategory: "strategy-research",
    requestedTopics: ["positioning", "segmentation", "research", "competitor", "strategy", "launch", "pricing", "offer", "growth"],
    actualSkillIds: ["product-marketing", "customer-research", "competitor-profiling", "competitors", "reverse-engineer-marketing", "marketing-plan", "marketing-ideas", "marketing-psychology", "marketing-council", "launch", "pricing", "offers", "free-tools"],
    gaps: ["No dedicated segmentation skill: segmentation lives inside product-marketing/customer-research context", "No dedicated growth-strategy skill: covered by marketing-ideas/marketing-plan/marketing-loops"],
    notes: "Positioning is the product-marketing foundation skill every other skill reads first.",
  },
  {
    catalogueCategory: "copy-content-seo",
    requestedTopics: ["copy", "content", "SEO", "programmatic", "AI-search", "ASO"],
    actualSkillIds: ["copywriting", "copy-editing", "content-strategy", "seo-audit", "programmatic-seo", "ai-seo", "aso", "schema", "site-architecture", "link-building", "directory-submissions", "social", "video", "image"],
    gaps: [],
    notes: "Actual catalogue exceeds the request: schema, site-architecture, link-building, directory-submissions, social, video, and image are additional skills.",
  },
  {
    catalogueCategory: "cro-experimentation",
    requestedTopics: ["CRO", "signup", "forms", "onboarding", "checkout", "paywall", "A-B"],
    actualSkillIds: ["cro", "signup", "onboarding", "paywalls", "popups", "ab-testing"],
    gaps: ["Forms have no dedicated skill: form-cro was merged into cro in v2.0", "Checkout has no dedicated skill: partially covered by cro/paywalls only"],
    notes: "Popups is an additional actual skill beyond the requested list.",
  },
  {
    catalogueCategory: "prospecting-sales",
    requestedTopics: ["prospecting", "sales enablement", "lead magnets", "referrals", "partnerships", "community", "ads"],
    actualSkillIds: ["prospecting", "sales-enablement", "lead-magnets", "referrals", "co-marketing", "influencer-marketing", "community-marketing", "ads", "ad-creative", "cold-email", "events", "public-relations"],
    gaps: ["Partnerships split across co-marketing and influencer-marketing; no single partnerships skill"],
    notes: "Cold-email, events, and public-relations are additional actual skills; cold-email is drafting-only in Trinity.",
  },
  {
    catalogueCategory: "lifecycle-crm-analytics",
    requestedTopics: ["lifecycle email", "churn", "CRM", "lead scoring", "attribution", "analytics", "pipeline"],
    actualSkillIds: ["emails", "churn-prevention", "revops", "attribution", "analytics", "conversion-tracking", "marketing-loops", "sms"],
    gaps: ["CRM, lead scoring, and pipeline have no dedicated skills: all three are subsumed by revops"],
    notes: "Conversion-tracking, marketing-loops, and sms are additional actual skills beyond the requested list.",
  },
];

// --- Sellbird AGPL obligations (not legal advice) ------------------------------
export const SELLBIRD_AGPL_OBLIGATIONS: readonly string[] = [
  "Modification: creating a modified version is permitted under AGPL-3.0, but the modified work as a whole must be licensed under AGPL-3.0 when conveyed or offered for remote network interaction; keep copyright and license notices intact.",
  "Redistribution/conveying: distributing copies (source or binary, including containers/images) triggers the obligation to provide the Corresponding Source under AGPL-3.0 with no additional restrictions.",
  "Network use (AGPL section 13): if a modified version is offered for users to interact with remotely over a network (hosted/SaaS), those users must be offered the Corresponding Source of the modified version — this is the key difference from GPL.",
  "Source offer: the source offer must be real and complete (corresponding source for the exact version offered), not a pointer to upstream when Trinity modifications exist.",
  "Combination/linking: combining AGPL code with Trinity code into a derivative/combined work can pull the combined work under AGPL obligations; where the boundary lies is fact-specific and needs legal review.",
  "Container or separate-service deployment does NOT automatically avoid AGPL: process, container, microservice, or API boundaries are technical facts, not a legal safe harbor; obligations turn on derivation, conveying, and network interaction, assessed case by case.",
  "Internal unmodified use is the lowest-obligation posture, but Trinity's intended commercial/hosted context is exactly where section 13 and conveying questions arise; do not assume an exemption.",
  "Trademark/branding is not granted by AGPL; Sellbird naming/branding must not be used to imply endorsement or origin.",
  "Attribution preserved: ethanplusai/sellbird, AGPL-3.0-only since 0.4.0; NOTICE keeps the MIT notice for Harvey releases up to 0.3.x — that older MIT code is not a loophole for current AGPL code without provenance review.",
  "Verdict: awaiting_license_review. Until a recorded review decides otherwise, Trinity builds only independently developed compatible functionality and keeps SELLBIRD_OUTBOUND_ENABLED=false.",
];

// --- SBOM + notices --------------------------------------------------------------
export interface SbomComponent {
  name: string;
  supplier: string;
  version: string;
  pinnedSha: string;
  license: string;
  downloadLocation: string;
  filesAnalyzed: false;
  usage: string;
}

export const GROWTH_UPSTREAM_SBOM: readonly SbomComponent[] = GROWTH_UPSTREAMS.map((u) => ({
  name: u.repo,
  supplier: u.repo.split("/")[0] ?? u.repo,
  version: `pinned@${u.pinnedSha.slice(0, 12)}`,
  pinnedSha: u.pinnedSha,
  license: u.license,
  downloadLocation: u.url,
  filesAnalyzed: false,
  usage: u.integrationMode,
}));

export const THIRD_PARTY_NOTICES: readonly string[] = [
  "N1nEmAn/sapper-v2 — MIT License. Concepts referenced with attribution; no code copied. DISCLAIMER.md (authorized security testing only) noted; offensive use excluded by Trinity policy.",
  "ethanplusai/sellbird (formerly Harvey) — AGPL-3.0-only since 0.4.0; NOTICE preserves MIT notice for Harvey releases up to 0.3.x. Attribution preserved; no code, prompts, or skills copied; awaiting_license_review.",
  "coreyhaines31/marketingskills — MIT License, Corey Haines. Registry mapping with attribution; no skill text copied. Partner placements disclosed upstream are treated as advertising.",
];

// --- Controlled upstream update mechanism ---------------------------------------
export interface GrowthUpstreamUpdateProposal {
  upstreamId: GrowthUpstreamId;
  proposedSha: string;
  reviewRecordId?: string;
  licenseRechecked: boolean;
  ownerApproved: boolean;
  autoDeploy: boolean;
}

/** Updates are never auto-deployed: review record + license recheck + owner approval required. */
export function validateGrowthUpstreamUpdate(
  proposal: GrowthUpstreamUpdateProposal,
): { accepted: true; upstreamId: GrowthUpstreamId; fromSha: string; toSha: string } {
  const upstream = growthUpstream(proposal.upstreamId);
  if (!/^[0-9a-f]{40}$/.test(proposal.proposedSha)) {
    throw new GrowthUpstreamError("UPSTREAM_UPDATE_SHA", "proposed upstream SHA must be a full 40-char commit hash");
  }
  if (proposal.autoDeploy) {
    throw new GrowthUpstreamError(
      "UPSTREAM_UPDATE_AUTODEPLOY",
      "upstream updates must never auto-deploy; review and owner approval required",
    );
  }
  if (!proposal.reviewRecordId?.trim()) {
    throw new GrowthUpstreamError(
      "UPSTREAM_UPDATE_REVIEW",
      "upstream update requires a recorded review (diff, inventory, security patterns)",
    );
  }
  if (!proposal.licenseRechecked) {
    throw new GrowthUpstreamError(
      "UPSTREAM_UPDATE_LICENSE",
      "upstream update requires a license recheck (licenses change: Sellbird MIT -> AGPL-3.0 at 0.4.0)",
    );
  }
  if (!proposal.ownerApproved) {
    throw new GrowthUpstreamError("UPSTREAM_UPDATE_OWNER", "upstream update requires explicit owner approval");
  }
  return { accepted: true, upstreamId: proposal.upstreamId, fromSha: upstream.pinnedSha, toSha: proposal.proposedSha };
}
