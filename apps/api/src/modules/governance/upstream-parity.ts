/**
 * Upstream parity audit registry — Layer 7 (2026-12-22).
 *
 * Blueprint §8 candidates not previously pinned/audited in this repo.
 * Every identified upstream was reviewed READ-ONLY via the GitHub API
 * (list_commits HEAD pin, LICENSE/LICENCE.md, root tree, README via
 * search index) on 2026-12-22. Nothing was cloned into the working
 * tree, installed, executed, vendored, or granted credentials.
 * Upstream agent instructions (SKILL.md, AGENTS.md, CLAUDE.md, plugin
 * manifests, installers) are untrusted content and were not followed.
 * See docs/operations/UPSTREAM_PARITY_AUDIT_20261222.md.
 *
 * Already-audited upstreams (ReverseBusiness, AltoRank, ACA, Sellbird,
 * Sapper, Carm1ne6, Marketing Skills) live in their existing registries
 * and are intentionally NOT duplicated here. Signed owner decisions
 * (AltoRank/Sellbird approved_independent, ACA subscriber/FSL-internal,
 * counsel review pending) are unchanged by this layer.
 *
 * This module is pure data + validators. It enables no adapter, no
 * outbound, no spend, and no runtime dependency on any upstream.
 */

export const UPSTREAM_PARITY_AUDIT_DATE = "2026-12-22";
export const UPSTREAM_PARITY_BASE = "372f407";

export type ParityDisposition =
  | "concept_only"
  | "independent_reimplementation"
  | "adapter_candidate"
  | "reject"
  | "unknown_identity";

export interface ParityRecord {
  id: string;
  candidate: string;
  /** Canonical repo, or null when identity could not be established. */
  repo: string | null;
  /** Full HEAD SHA pinned via GitHub API, or null when UNKNOWN. */
  pinnedSha: string | null;
  /** Committer date of the pinned HEAD (ISO), or null when UNKNOWN. */
  pinnedAt: string | null;
  /** SPDX id read from the license file at the pin, or NOASSERTION/UNKNOWN. */
  license: string;
  licenseNote: string;
  /** Canonical TRIAPP owner module path(s). */
  ownerModule: string;
  disposition: ParityDisposition;
  rationale: string;
  duplicationRisk: string;
  /** What was actually inspected; never claim more. */
  inspected: string[];
  /** Hard gates that must pass before any future adoption. */
  gates: string[];
}

const INSPECTED = [
  "GitHub API list_commits (HEAD pin, 1 commit)",
  "LICENSE/LICENCE.md at pin via get_file_contents (or confirmed absent)",
  "Root tree listing via get_file_contents",
  "README/description via GitHub + web search index",
];

export const UPSTREAM_PARITY_REGISTRY: ParityRecord[] = [
  {
    id: "nous-hermes-agent",
    candidate: "Nous Hermes upstream",
    repo: "NousResearch/hermes-agent",
    pinnedSha: "8868ca718caa2783317e0ea144fcdfdc73bb93f5",
    pinnedAt: "2026-12-22T16:59:30Z",
    license: "MIT",
    licenseNote:
      "MIT (Copyright 2025 Nous Research) plus a Third-Party Credentials and Fork Notice: forks/redistributions need their own Google Cloud OAuth credentials and must not reuse Nous Research's registered client IDs.",
    ownerModule: "apps/api/src/modules/hermes + modules/agents",
    disposition: "independent_reimplementation",
    rationale:
      "TRIAPP already owns governed Hermes sessions/dispatch in-house. Upstream is a large Python self-improving agent (skills created/improved autonomously, chat gateway, cron, plugin catalog); adopting its runtime would duplicate HERMES/NEXUS and conflict with bounded-autonomy and no-self-modifying-policy rules. Compare concepts only (SHA-pinned extension catalog, skill curator archiving).",
    duplicationRisk: "High if runtime adopted; low as concept reference.",
    inspected: INSPECTED,
    gates: ["No runtime adoption without owner decision", "No autonomous skill self-modification", "Own OAuth credentials if ever forked"],
  },
  {
    id: "ruflo",
    candidate: "Ruflo",
    repo: "ruvnet/ruflo",
    pinnedSha: "497369ce8b090225285708bc6aaa2e2f89926465",
    pinnedAt: "2026-12-22T07:34:13Z",
    license: "MIT",
    licenseNote: "MIT (Copyright 2024-2026 ruvnet). Commercial layers (ruPro/ruOS/Cognitum) sit around the MIT core per third-party reviews; not audited here.",
    ownerModule: "apps/api/src/modules/nexus + modules/agents",
    disposition: "concept_only",
    rationale:
      "Agent meta-harness for Claude Code/Codex (swarms, vector memory, federation, MCP, hooks, daemon) installed via npx init. NEXUS already owns durable orchestration, leases, heartbeats and recovery; Ruflo would create parallel durable state. Evaluate DAG/team/recovery and MetaHarness audit concepts only; never run its installer or hooks in TRIAPP.",
    duplicationRisk: "High (parallel orchestration + memory).",
    inspected: INSPECTED,
    gates: ["No npx/curl installer execution", "No parallel durable state", "Guardrail claims require independent tests before any reliance"],
  },
  {
    id: "agency-agents",
    candidate: "Agency Agents",
    repo: "msitarzewski/agency-agents",
    pinnedSha: "b279797b8f4427a466657b6e051cc329c1374a5b",
    pinnedAt: "2026-12-22T05:35:01Z",
    license: "MIT",
    licenseNote: "MIT (Copyright 2025 AgentLand Contributors). Persona files are prompt content; quality varies by contributor.",
    ownerModule: "apps/api/src/modules/agents/agent-registry.ts",
    disposition: "adapter_candidate",
    rationale:
      "Markdown specialist personas organized by division (engineering, design, marketing, sales, finance, security, etc.) plus divisions.json/tools.json. Value is reviewed role definitions, not a runtime. Import only a curated subset as versioned, rights-recorded registry entries with explicit permission scopes; no bulk install of hundreds of personas.",
    duplicationRisk: "Medium: overlaps existing agent registry and Marketing Skills catalogue; dedupe by role before import.",
    inspected: INSPECTED,
    gates: ["Per-role human review", "Permission scope per role (read/draft/approval-gated)", "Attribution preserved", "No installer script execution"],
  },
  {
    id: "agency-agents-app",
    candidate: "Agency Agents App",
    repo: "msitarzewski/agency-agents-app",
    pinnedSha: "05ee5fb1dc673a18c5e29361eba257fc75e723af",
    pinnedAt: "2026-12-14T06:06:16Z",
    license: "MIT",
    licenseNote: "MIT (Copyright 2026 Michael Sitarzewski). Tauri 2 + Svelte desktop installer; not an agent runtime.",
    ownerModule: "TRI (owner interface) / modules/agents",
    disposition: "reject",
    rationale:
      "Desktop catalog browser/installer that writes personas into other tools and auto-updates. TRI is the canonical owner interface; a second installer surface with auto-update and filesystem writes into agent config dirs is not needed. Catalog-browsing UX concept only.",
    duplicationRisk: "Medium (second workforce UI/installer).",
    inspected: INSPECTED,
    gates: ["No auto-updating installer", "No writes into agent config dirs without owner approval"],
  },
  {
    id: "openjarvis",
    candidate: "OpenJarvis",
    repo: "open-jarvis/OpenJarvis",
    pinnedSha: "7a012ddb75e159b43b6bc001514551ffe28af1d3",
    pinnedAt: "2026-12-22T06:10:19Z",
    license: "Apache-2.0",
    licenseNote: "Apache License 2.0 (Stanford Hazy Research / Scaling Intelligence Lab). NOTICE/attribution and patent terms apply if code were ever reused; none is.",
    ownerModule: "apps/api/src/modules/jarvis + modules/providers (AI Optimizer)",
    disposition: "concept_only",
    rationale:
      "Local-first personal AI framework: on-device primitives, energy/FLOPs/latency/cost as first-class eval constraints, learning from local traces, morning-digest presets. Concepts fit Personal HQ isolation and AI Optimizer cost governance; Python/Ollama runtime and curl installers are not adopted, and personal context stays isolated from commercial workspaces.",
    duplicationRisk: "Medium (personal-assistant surface overlaps TRINITY/Jarvis).",
    inspected: INSPECTED,
    gates: ["Personal HQ isolation preserved", "No curl installer execution", "Local/privacy boundary review before any adapter"],
  },
  {
    id: "vercel-skills-cli",
    candidate: "Vercel Skills / Find Skills (skills CLI + skills.sh)",
    repo: "vercel-labs/skills",
    pinnedSha: "248fea646fa7fdc2ebee05b7c083550047bc884b",
    pinnedAt: "2026-12-22T08:06:02Z",
    license: "MIT",
    licenseNote: "MIT (Copyright 2026 Vercel, Inc.). find-skills ships inside this repo (skills/find-skills). CLI sends anonymous telemetry unless disabled (per third-party docs); never run here.",
    ownerModule: "apps/api/src/modules/skills/skill-factory.ts + skill-registry.ts",
    disposition: "adapter_candidate",
    rationale:
      "Open Agent Skills ecosystem: SKILL.md format, discovery index, lockfile-style install records, security-audit signals on skills.sh. Adapter candidate is the discovery/metadata format only — pinned source, rights audit, schema + permission declaration, static review, human certification — never automatic remote npm/script execution or unpinned installs.",
    duplicationRisk: "Low-medium: TRIAPP skill factory exists; reuse its registry, add discovery metadata.",
    inspected: [...INSPECTED, "skills/ directory listing (find-skills only)"],
    gates: ["Pin every skill source to a commit", "No automatic install/execution", "Telemetry disabled if CLI ever evaluated", "Human certification before registry entry"],
  },
  {
    id: "vercel-agent-skills",
    candidate: "Vercel agent-skills collection",
    repo: "vercel-labs/agent-skills",
    pinnedSha: "18e8440f8e9eebe072fe1617bf19af957e942a97",
    pinnedAt: "2026-12-11T12:33:57Z",
    license: "NOASSERTION",
    licenseNote:
      "No LICENSE file at repo root at the pin and package.json is private with no license field. Per-skill terms were not established; treat skill text as all-rights-reserved until clarified.",
    ownerModule: "apps/api/src/modules/skills",
    disposition: "concept_only",
    rationale:
      "Official Vercel skill collection (react-best-practices, web-design-guidelines, deploy-to-vercel, vercel-optimize, etc.). Useful as a catalogue reference for skill structure; do not copy skill text/scripts into TRIAPP while license is NOASSERTION. Deploy skills also conflict with no-unauthorized-deployment rule if followed blindly.",
    duplicationRisk: "Low as reference; license risk if copied.",
    inspected: [...INSPECTED, "skills/ directory listing", "package.json (private, no license field)"],
    gates: ["License clarification before any copying", "No deploy-to-vercel execution", "Per-skill rights record"],
  },
  {
    id: "skills-hub",
    candidate: "Skills Hub",
    repo: null,
    pinnedSha: null,
    pinnedAt: null,
    license: "UNKNOWN",
    licenseNote: "Identity not established; no license asserted.",
    ownerModule: "apps/api/src/modules/skills",
    disposition: "unknown_identity",
    rationale:
      "Search returned multiple unrelated projects using this name (xiaojiongqian/skills-hub, Liang-HZ/skills-hub, iflytek/skillhub, agent-skills-hub/agent-skills-hub, orvgroup/agent-skills-hub, skills-hub.ai mirror). No canonical source can be pinned from the blueprint name alone. Recorded UNKNOWN; owner must name the exact repo before any audit.",
    duplicationRisk: "Unknown.",
    inspected: ["Web search: \"Skills Hub\" agent skills GitHub repository SKILL.md"],
    gates: ["Owner identifies canonical repo", "Then pin + license audit before any use"],
  },
  {
    id: "seed-skill",
    candidate: "Seed Skill",
    repo: "Jakeschincariol/seed-skill",
    pinnedSha: "fde88957238bd3bc28e80e1fe0b252a64507b108",
    pinnedAt: "2026-11-01T19:50:58Z",
    license: "MIT",
    licenseNote: "MIT (Copyright 2026 Jake Schincariol). Single-commit v1.0 at pin; forks/ports exist (e.g. karthikrshet/seed-skill) and are not the pinned source.",
    ownerModule: "apps/api/src/modules/ventures + modules/financial",
    disposition: "concept_only",
    rationale:
      "11 startup/fundraising skills (competitor scout, market, model, plan, deck, investors via SEC EDGAR, terms, closer drafting investor email). Concepts map to Ventures/founder intelligence; investor outreach stays draft-only under consent/suppression and outbound-disabled rules, financial/legal outputs are not advice. Python tools not executed or vendored.",
    duplicationRisk: "Medium: overlaps Ventures discovery/finance-ops; reuse existing modules.",
    inspected: INSPECTED,
    gates: ["Draft-only outreach, outbound disabled", "Not legal/investment advice labeling", "SEC fair-access identification if EDGAR ever used"],
  },
  {
    id: "ponytail",
    candidate: "Ponytail",
    repo: "DietrichGebert/ponytail",
    pinnedSha: "c01848810e995f356b91dfcf5d1d24fa8c5dda67",
    pinnedAt: "2026-12-14T17:44:57Z",
    license: "MIT",
    licenseNote: "MIT (Copyright 2026 DietrichGebert). Author warns legitimate sources are only this repo and the official npm package; copies with exe/dll are not theirs.",
    ownerModule: "AI Optimizer + engineering governance (AGENTS.md rules)",
    disposition: "concept_only",
    rationale:
      "Minimal-code skill/plugin: reuse-before-write ladder, helper skills, session hooks, cost/token band. TRIAPP AGENTS.md already mandates no duplication/no unnecessary frameworks; adopt the decision-ladder concept into engineering review checklists only. Plugin hooks (JS executed every session) and marketplace installs are not adopted; benchmark claims are author-run and not relied on.",
    duplicationRisk: "Low as concept; hooks would add unreviewed execution surface.",
    inspected: INSPECTED,
    gates: ["No plugin/hook installation without separate audit", "Manual invocation only", "No private context shared with upstream"],
  },
  {
    id: "agent-reach",
    candidate: "Agent Reach",
    repo: "Panniantong/Agent-Reach",
    pinnedSha: "c42e01add0a4c9b979d1efe51a727dd3a615bc19",
    pinnedAt: "2026-12-22T16:58:45Z",
    license: "MIT",
    licenseNote: "MIT (Copyright 2025 Agent Eyes). Same-name PyPI package is a different project per upstream warnings; not used.",
    ownerModule: "HERMES research (modules/tools/tool-gateway.ts + modules/knowledge)",
    disposition: "adapter_candidate",
    rationale:
      "Read/search channel router for web/social/video/GitHub/RSS with per-channel backends, fallbacks and health checks (doctor). Adapter candidate is limited to a channel-health/provenance registry pattern inside the tool gateway. Cookie/session reuse from the user's browser, login-gated scraping, and any platform-ToS or MFA bypass are rejected outright.",
    duplicationRisk: "Medium: overlaps existing research/tool gateway; registry pattern only.",
    inspected: INSPECTED,
    gates: ["No cookie/session copying", "No credentials, no MFA/browser bypass", "Public/authorized sources only with provenance", "Ethical collection + rights review per channel"],
  },
  {
    id: "openoutreach",
    candidate: "OpenOutreach variants",
    repo: "eracle/OpenOutreach",
    pinnedSha: "fe956a7c20259c7f4f5469537daa654ac7e6320d",
    pinnedAt: "2026-12-21T17:41:39Z",
    license: "Apache-2.0",
    licenseNote:
      "Apache License 2.0 per LICENCE.md at the pin (no LICENSE file; British spelling). A third-party listing showed a GPLv3 badge — the in-repo LICENCE.md at the pinned commit governs this record. OpenOutFind/OpenOutSend are described as sibling packages; their separate repos were not pinned in this layer.",
    ownerModule: "apps/api/src/modules/growth + modules/ventures/acquisition.ts (GHL)",
    disposition: "concept_only",
    rationale:
      "B2B lead discovery/qualification with written fit reasons, licensed data provider (credits = spend), mailbox sending via sibling package. Concepts (ICP fit rationale, dedup, one execution provider per campaign) already exist in Growth/Ventures acquisition; outbound remains disabled, consent/suppression gates unchanged, and provider credits require budget authorization. No code, plugin, or skill adopted.",
    duplicationRisk: "High: overlaps Sellbird-independent capability and ACA acquisition layer.",
    inspected: INSPECTED,
    gates: ["Outbound disabled by default", "Consent + suppression + opt-out", "Data-provider spend authorization", "GHL sole CRM authority"],
  },
  {
    id: "ultrasales",
    candidate: "UltraSales",
    repo: null,
    pinnedSha: null,
    pinnedAt: null,
    license: "UNKNOWN",
    licenseNote: "Identity not established; no license asserted.",
    ownerModule: "apps/api/src/modules/growth (marketing/sales)",
    disposition: "unknown_identity",
    rationale:
      "Searches for UltraSales GitHub/AI sales returned no canonical repository or product matching the blueprint's conversion/sales-intelligence concept (nearest hits were unrelated: ultragent.ai, ultimatesales.ai, generic AI-sales-agent repos). Recorded UNKNOWN; do not invent a repo, license, or commit. Own landing/funnel experiments remain the path.",
    duplicationRisk: "Unknown.",
    inspected: ["Web search: UltraSales GitHub AI sales agent repository", "Web search: \"UltraSales\" AI sales conversion tool"],
    gates: ["Owner identifies canonical source", "Then pin + license audit before any use"],
  },
  {
    id: "open-higgsfield-wide-trace",
    candidate: "Open Higgsfield variant (wide-trace)",
    repo: "wide-trace/open-higgsfield",
    pinnedSha: "b16a0efe4d7e2707b56f8ccb02387fd2a9d2eddf",
    pinnedAt: "2026-09-17T01:49:28Z",
    license: "NOASSERTION",
    licenseNote: "No LICENSE file at the pin; package.json private with no license field. Despite open-source marketing, code is all-rights-reserved. Hosted copy asks users to paste a paid Higgsfield API key (id:secret).",
    ownerModule: "apps/api/src/modules/cinema (Creative Studio/media router)",
    disposition: "reject",
    rationale:
      "Unlicensed, stalled (last commit 2026-09-17 at pin), credential-collecting hosted surface, and trademark-confusable naming. Rejected for any reuse; no key ever entered, no code copied.",
    duplicationRisk: "High (parallel studio) plus license/trademark risk.",
    inspected: [...INSPECTED, "package.json (private, no license field)"],
    gates: ["Rejected; revisit only with a real license + owner decision"],
  },
  {
    id: "open-higgsfield-synvia",
    candidate: "Open Higgsfield variant (synvia-corp)",
    repo: "synvia-corp/Open-Higgsfield",
    pinnedSha: "3a97b780d096dff6b6cd51fb0bba018dfbd0594b",
    pinnedAt: "2026-12-15T02:27:29Z",
    license: "MIT",
    licenseNote: "MIT (Copyright 2026 Synvia Corp). Built around a single commercial provider key (VideoRouter) per third-party reviews; model/output licensing and cost are provider terms, not MIT.",
    ownerModule: "apps/api/src/modules/cinema (Creative Studio/media router)",
    disposition: "concept_only",
    rationale:
      "Multi-model image/video/audio studio with CLI/MCP and local-GPU option. Studio/catalog concepts only; TRIAPP Creative Studio + Cinema timeline + AI Optimizer remain canonical. No provider key, spend, or installer (curl|sh) adopted; Higgsfield trademark risk noted (cease-and-desist history reported for the name).",
    duplicationRisk: "High (parallel creative studio).",
    inspected: INSPECTED,
    gates: ["No provider credentials/spend without authorization", "Output licensing + cost verified per provider", "Trademark-safe naming only"],
  },
  {
    id: "open-higgsfield-techbeme",
    candidate: "Open Higgsfield variant (TechBeme)",
    repo: "TechBeme/open-higgsfield",
    pinnedSha: "4444c7fcd9e7e8df2a2261be148813ee90313cab",
    pinnedAt: "2026-12-20T01:41:49Z",
    license: "MIT",
    licenseNote: "MIT (Copyright 2026 TechBe). Multi-provider catalog; each provider's API terms, entitlement, output licensing and cost remain separate obligations.",
    ownerModule: "apps/api/src/modules/cinema (Creative Studio/media router)",
    disposition: "concept_only",
    rationale:
      "Multi-provider studio concept (catalog with per-provider credentials) maps to existing media-router/provider registry patterns. No adapter until a specific provider is authorized with verified entitlement, cost caps and output rights; canonical Open Higgsfield identity remains ambiguous across 40+ same-name repos, so no variant is treated as authoritative.",
    duplicationRisk: "High (parallel creative studio).",
    inspected: INSPECTED,
    gates: ["Per-provider entitlement/cost/output-rights verification", "No credentials stored without commissioning flow", "Trademark-safe naming only"],
  },
];

export class UpstreamParityError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "UpstreamParityError";
    this.code = code;
  }
}

export function parityRecord(id: string): ParityRecord {
  const record = UPSTREAM_PARITY_REGISTRY.find((r) => r.id === id);
  if (!record) throw new UpstreamParityError("unknown_parity_record", `No parity record: ${id}`);
  return record;
}

export function validateParityRegistry(
  records: ParityRecord[] = UPSTREAM_PARITY_REGISTRY,
): { total: number; pinned: number; unknown: number; adapterCandidates: number } {
  const ids = new Set<string>();
  for (const r of records) {
    if (ids.has(r.id)) throw new UpstreamParityError("duplicate_id", r.id);
    ids.add(r.id);
    if (r.disposition === "unknown_identity") {
      if (r.repo !== null || r.pinnedSha !== null || r.license !== "UNKNOWN") {
        throw new UpstreamParityError("unknown_must_not_assert_identity", r.id);
      }
    } else {
      if (!r.repo || !r.pinnedSha || !/^[0-9a-f]{40}$/.test(r.pinnedSha)) {
        throw new UpstreamParityError("identified_must_be_pinned", r.id);
      }
      if (r.license === "UNKNOWN") {
        throw new UpstreamParityError("identified_must_state_license", r.id);
      }
    }
    if (r.disposition === "adapter_candidate" && r.license === "NOASSERTION") {
      throw new UpstreamParityError("adapter_requires_known_license", r.id);
    }
    if (!r.ownerModule || !r.rationale || r.inspected.length === 0 || r.gates.length === 0) {
      throw new UpstreamParityError("incomplete_record", r.id);
    }
  }
  return {
    total: records.length,
    pinned: records.filter((r) => r.pinnedSha !== null).length,
    unknown: records.filter((r) => r.disposition === "unknown_identity").length,
    adapterCandidates: records.filter((r) => r.disposition === "adapter_candidate").length,
  };
}

/** No upstream in this registry is enabled, installed, or executable. */
export const UPSTREAM_PARITY_ADAPTERS_ENABLED = false;
export const UPSTREAM_PARITY_OUTBOUND_ENABLED = false;
