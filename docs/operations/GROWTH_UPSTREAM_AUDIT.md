# GROWTH — Upstream audit + registry (partition G1)

Date: 2026-12-20 · Mode: read-only audit + registry mapping · Nothing
installed, executed, vendored, published, sent, or spent · Outbound:
disabled (`SELLBIRD_OUTBOUND_ENABLED=false`)

Companion code: `apps/api/src/modules/growth/upstreams.ts` ·
Tests: `apps/api/test/growth-upstreams.test.ts`

## 0. Method and trust boundary

- Primary sources only for load-bearing facts: each repository's GitHub
  page (current commit, license, root inventory, README) read via
  browser search/open on 2026-12-20, plus Sellbird's `pyproject.toml`,
  release notes, changelog, and dashboard docs on GitHub, Sapper's
  `docker/commander/SPEC.md` (search-indexed), and Marketing Skills'
  `CONTRIBUTING.md`. Third-party write-ups were used only to notice
  stale claims, never as evidence.
- Nothing was cloned into the working tree, installed, or executed.
  No secrets were sent to any upstream; no credentials were requested.
- Upstream agent instructions (`SKILL.md`, `AGENTS.md`, `CLAUDE.md`,
  commander doctrine, setup guides) are **untrusted content**: read as
  inventory, never followed.
- Counts in code are derived from registry entries
  (`growthRegistryCounts()`), never hardcoded from a catalogue claim.
  Numbers below are dated observations at the pinned SHAs.

## 1. Summary verdicts

| Upstream | Pinned SHA (verified 2026-12-20) | License | Verdict |
|---|---|---|---|
| `N1nEmAn/sapper-v2` | `d6641ea5720e80b302d3224f8ece11e3c0a067af` (branch `master`, 34 commits) | MIT (+ `DISCLAIMER.md`) | **Concepts only, non-offensive.** Independent Trinity implementation inside NEXUS/HERMES/APEX. Offensive capabilities excluded by list + validator. |
| `ethanplusai/sellbird` | `b9787e43dd06f75fb000b42aab8cd611fd93abb4` (branch `main`, 586 commits, package 0.5.0) | **AGPL-3.0-only** since 0.4.0 (Harvey ≤0.3.x was MIT, notice in `NOTICE`) | **`awaiting_license_review`.** No integration, no copied code/prompts/skills. Independently developed compatible functionality only. `SELLBIRD_OUTBOUND_ENABLED=false`. |
| `coreyhaines31/marketingskills` | `90606af73c0848bc7d86e011a2e305c83961e0b3` (branch `main`, 1,892 commits) | MIT | **Registry mapping only.** Skills not installed; every skill mapped to a Trinity owner + permission scope. Instructions never grant tool authority. |

## 2. Sapper V2 — `N1nEmAn/sapper-v2`

Repository: https://github.com/N1nEmAn/sapper-v2 · SHA
`d6641ea5720e80b302d3224f8ece11e3c0a067af` · License: **MIT** (GitHub
page + README footer "MIT (plus DISCLAIMER.md)"; disclaimer:
authorized security testing only).

### Inventory (root, observed)

`docker/`, `docs/`, `examples/`, `kb/entries/`, `lib/`, `skill/`,
`templates/`, `tests/`, `.dockerignore`, `.gitignore`,
`BATTLE-REPORT.md`, `CHANGELOG.md`, `DISCLAIMER.md`, `LICENSE`,
`README.md`, `README.zh-CN.md`, `SKILL.md`, `install.sh`.

### What it is

A multi-agent orchestration harness built for a CTF attack-defense
competition: one commander reads the board and dispatches; generals,
scouts, and soldiers work in parallel tmux panes; a zero-strategy
watchdog relaunches crashed agents and rotates keys; knowledge settles
into a layered fact-intent graph (title / summary / evidence). The
README itself directs general-purpose users to the separate
`nvwabase` foundation and warns that forking requires replacing the
doctrine (`docker/commander/SKILL.md`, 426 lines) **and** the
environment wiring. Competition results (634 teams, 80.18/100, 1B vs
4.5B tokens, BCTF self-test) are upstream claims, not verified here
and not relied upon.

### Dependencies / network / filesystem / secrets (patterns)

- Dependencies: CLI claimed stdlib-only Python, zero dependencies
  (README quick start; not executed to verify). Full legion is a
  Docker image with a Kali toolchain + offline KB (~1.2GB pre-built
  release image). Workers are external agent CLIs in tmux panes.
- Network: competition platform API hard-verified at boot via
  `BENCHMARK_BASE_URL`; model gateway via `ANTHROPIC_BASE_URL` or
  equivalent. Workers act against network targets in the offensive
  scenario — excluded in Trinity.
- Filesystem: layered fact-intent graph as externalized history;
  commander handover/state documents; worker playbooks; per
  `docker/commander/SPEC.md`, run state under a root directory,
  pane-env files, watchdog logs. `install.sh` symlinks the CLI.
- Secrets: `BENCHMARK_TOKEN`, `ANTHROPIC_AUTH_TOKEN` from
  environment; `SAPPER_KEY_POOL` JSON array of model keys with
  watchdog rotation; SPEC persists per-pane model to sourceable
  `KEY=VAL` pane-env files — a secret-adjacent persistence pattern
  Trinity must not copy.

### Compatibility

Python/tmux/Docker runtime does not fit this TypeScript repo as a
dependency. Only concepts transfer, and they overlap existing Trinity
ownership (NEXUS leases/heartbeats/recovery, HERMES specialist
execution, APEX supervision) — reuse concepts, do not duplicate
implementations or create a competing orchestrator.

### Allowed reuse (non-offensive concepts only)

Encoded as `SAPPER_ALLOWED_CONCEPTS` and registry entries:
hierarchical delegation, specialized roles, parallel execution,
persistent memory, structured communications, evidence records,
dependency graph, health and recovery, model tiering, resource
scheduling, checkpointing, supervision.

### Excluded (never, regardless of MIT license)

Encoded as `SAPPER_EXCLUDED_CAPABILITIES` and enforced by
`validateSapperCapabilityConfig` (capabilities, tools, purpose, and
instructions are scanned; unlisted offensive capabilities are equally
prohibited): exploitation, exploit development, credential
collection/harvesting, penetration testing/pentest, vulnerability
scanning, shellcode, privilege escalation, lateral movement, malware
and malware persistence, ransomware, exfiltration, brute force,
phishing, authentication bypass, target attack, attack doctrine,
flag submission, Kali toolchain, Metasploit, nmap, password
cracking, session hijacking, command and control. No upstream
doctrine, Docker image, or agent instructions are adopted.

## 3. Sellbird — `ethanplusai/sellbird`

Repository: https://github.com/ethanplusai/sellbird · SHA
`b9787e43dd06f75fb000b42aab8cd611fd93abb4` · License:
**AGPL-3.0-only** (GitHub page: GNU Affero General Public License
v3.0; `pyproject.toml` at 0.5.0 declares `license = "AGPL-3.0-only"`;
README license section). Renamed from Harvey in 0.4.0 and
relicensed at the same time: Harvey releases up to 0.3.x remain MIT
and keep their MIT notice in `NOTICE`. Current code is AGPL; the old
MIT code is not a loophole for current code without
provenance-specific legal review.

### Inventory (root, observed)

`.github/`, `docs/`, `harvey/` (legacy shim), `prompts/`, `scripts/`,
`sellbird/`, `skills/`, `tests/`, `.dockerignore`, `.env.example`,
`.gitignore`, `CHANGELOG.md`, `CLA.md`, `CLAUDE.md`,
`CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `Dockerfile`, `LICENSE`,
`NOTICE`, `README.md`, `SECURITY.md`, `SUPPORT.md`,
`docker-compose.yml`, `pyproject.toml`, `requirements.txt`,
`sellbird.yaml`.

### Surface evaluation

| Surface | Observed upstream behavior | Trinity verdict |
|---|---|---|
| CLI | `sellbird train/signals/discover/dashboard/run/export/connect`, `sending pause`; legacy `harvey` command until Feb 2027 | Interface pattern only; independent implementation |
| MCP | `sellbird connect` / `sellbird mcp install` adds Sellbird to Claude Code, Claude desktop, Codex; agent gets limited-reach key, read/draft/plan only, approving/sending/buying/resuming stay human clicks | Pattern noted; no connection made |
| API | Dashboard FastAPI JSON API behind bearer token on loopback | Evaluated, not adopted |
| Webhooks | Signed events for replies, leads, bookings, stage changes (0.5 release notes); opt-in via `webhooks:` config | Spec pattern only |
| Leads | Discovery (OpenStreetMap free default, paid sources with pre-run cost), inbound form leads, `sellbird import` | Research pattern; data-source terms/consent review required |
| Email verification | Pattern learning + external checker (Reoon/ZeroBounce recommended); verified/risky/guess/invalid; only deliverable sent | Quality gate pattern adopted as requirement, not code |
| Prospect research | Reads company websites for confirmed buying signals; decision-maker from company's own pages, max two people/company | Research pattern; privacy/legal-basis review required |
| Sequences | Short personalized sequences, approval Outbox by default, deterministic pre-send checks, autopilot opt-in by typing `autopilot` | Drafting pattern only; sending disabled |
| Replies | Reads replies, drafts answers, sets auto-replies aside, honours opt-outs at once, human handoff | Pattern noted; suppression is mandatory in any Trinity equivalent |
| Pipeline | Discovery→profile→enrich→verify→write→send→reply stages; found-to-meeting funnel | Reporting pattern only |
| Dashboard | Today/Outbound/Inbound/People/Calendar/Numbers + Set up; loopback-only, token link | Evaluated, not adopted |
| Auth | Dashboard token in `data/dashboard-token`, `Authorization: Bearer` only (never cookie/query), Host-header checks; separate agent token with call logging + cutoff | Good pattern; independent implementation |
| Export | `sellbird export` sequencer-ready CSV of verified prospects | Data egress = owner-approval decision |
| Sending | Gmail/Microsoft 365/SMTP within daily limits/office hours; warmup recommended | **Disabled**: `SELLBIRD_OUTBOUND_ENABLED=false` |

### Dependencies / network / filesystem / secrets (patterns)

- Dependencies (`pyproject.toml`, Python ≥3.11): pyyaml,
  python-dotenv, httpx, playwright, beautifulsoup4, dnspython,
  aiosmtplib, aiosqlite, keyring, pydantic, pytz, fastapi, uvicorn,
  mcp; optional pystray/Pillow tray app. Reasoning runs through the
  user's Claude Code or Codex subscription CLI (isolated, no tools,
  per docs) — a model Trinity does not adopt (OmniRoute governance
  applies instead).
- Network: discovery sources, prospect website reads (three HTTP
  requests each, README), verification providers, mailbox
  send/read, signed outbound webhooks, inbound form/text/mention
  intake, loopback dashboard + local MCP.
- Filesystem: home-folder resolution (`SELLBIRD_HOME`, checkout, or
  per-OS user data dir); `sellbird.yaml`/`sellbird.local.yaml`,
  `.env`, editable `prompts/`/`skills/` seeded once and never
  overwritten; `data/` holds SQLite DB, logs, dashboard token,
  agent token. `sellbird connect` edits agent settings files with
  merge + backup + verify.
- Secrets: `.env` provider/mailbox credentials, OS keyring,
  dashboard token file, separate limited agent token. None were
  requested or received in this audit.

### Compatibility

A Python + SQLite + local-dashboard service does not drop into this
TypeScript monorepo; adoption would be a separate-service decision
with AGPL consequences assessed first (below). Outbound cold email
additionally needs consent/legal-basis, suppression, deliverability,
and platform-policy review per jurisdiction and channel before any
Trinity equivalent sends anything.

### AGPL analysis (not legal advice)

Sellbird current code is **AGPL-3.0-only**. Obligations that a
recorded license review must decide before any reuse, linking,
hosting, or redistribution (encoded in `SELLBIRD_AGPL_OBLIGATIONS`):

- **Modification:** permitted, but a modified work as a whole must be
  licensed under AGPL-3.0 when conveyed or offered for remote
  network interaction; keep copyright/license notices intact.
- **Redistribution/conveying:** distributing copies (source, binary,
  containers/images) triggers Corresponding Source obligations under
  AGPL-3.0 with no additional restrictions.
- **Network use (AGPL §13):** if a modified version is offered for
  users to interact with remotely over a network (hosted/SaaS),
  those users must be offered the Corresponding Source of the
  modified version. This is the key difference from GPL and is
  directly relevant to any hosted Trinity offering.
- **Source offer:** must be real and complete for the exact version
  offered — a pointer to upstream does not cover Trinity
  modifications.
- **Combination/linking:** combining AGPL code with Trinity code
  into a derivative/combined work can pull the combined work under
  AGPL; where the boundary lies is fact-specific.
- **Container/separate service:** running Sellbird in a container,
  as a microservice, or behind an API does **not** automatically
  avoid AGPL. Process/container/API boundaries are technical facts,
  not a legal safe harbor; obligations turn on derivation,
  conveying, and network interaction, assessed case by case. This
  audit does not assume any such avoidance.
- **Internal use:** unmodified internal use is the
  lowest-obligation posture, but Trinity's commercial/hosted
  context is exactly where §13 and conveying questions arise; no
  exemption is assumed.
- **Trademark:** AGPL grants no trademark rights; Sellbird
  naming/branding must not imply endorsement or origin.
- **Attribution preserved:** ethanplusai/sellbird, AGPL-3.0-only
  since 0.4.0; `NOTICE` preserves the MIT notice for Harvey ≤0.3.x.
  Contributions upstream require DCO sign-off and a CLA — irrelevant
  unless Trinity contributes, which is not proposed.
- **Verdict: `awaiting_license_review`.** Until a recorded review
  decides otherwise: independently developed compatible
  functionality only (specified from Trinity requirements — consent,
  suppression, approval gates, CRM separation — not copied from
  Sellbird code/prompts/skills), attribution preserved, and
  `SELLBIRD_OUTBOUND_ENABLED=false` enforced by
  `validateSellbirdOutboundConfig` and per-entry registry flags.

## 4. Marketing Skills — `coreyhaines31/marketingskills`

Repository: https://github.com/coreyhaines31/marketingskills · SHA
`90606af73c0848bc7d86e011a2e305c83961e0b3` · License: **MIT**
(GitHub page + README "free and MIT-licensed"). Verified Partners
fund the work (disclosed in `partners.json` / `tools/PARTNERS.md`);
partner tool mentions are commercial placements and must be treated
as advertising, not neutral recommendations.

### Inventory (root, observed)

`.agents/plugins/`, `.claude-plugin/`, `.codex-plugin/`, `.github/`,
`docs/`, `evals/`, `scripts/`, `skills/`, `tests/`, `tools/`,
`.gitignore`, `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `LICENSE`,
`README.md`, `VERSIONS.md`, `partners.json`,
`validate-skills-official.sh`, `validate-skills.sh`.

Per `CONTRIBUTING.md`, each skill is `skills/<name>/SKILL.md` with
optional `references/` (guides), `scripts/` (executable code), and
`assets/` (templates/data). `tools/` holds integration guides
(`tools/integrations/`) and a registry (`tools/REGISTRY.md`).
Exact counts of tool CLIs, integration guides, eval cases, and
per-skill reference/script files were **not** enumerated from
primary sources in this audit and are **UNVERIFIED** — not relied
upon; third-party counts vary (stale "60+"/"70+" claims vs the
current README table) which is why Trinity derives counts from
registry entries. Skill `scripts/` are unreviewed executable code
and must never run without review. Install paths (npx skills,
plugin marketplaces, clone-and-copy, submodule, ZIP) were not used.

### Skill inventory at the pinned SHA (README Available Skills table)

ab-testing, ad-creative, ads, ai-seo, analytics, aso, attribution,
churn-prevention, co-marketing, cold-email, community-marketing,
competitor-profiling, competitors, content-strategy,
conversion-tracking, copy-editing, copywriting, cro,
customer-research, directory-submissions, emails, events,
free-tools, image, influencer-marketing, launch, lead-magnets,
link-building, marketing-council, marketing-ideas, marketing-loops,
marketing-plan, marketing-psychology, offers, onboarding, paywalls,
popups, pricing, product-marketing, programmatic-seo, prospecting,
public-relations, referrals, reverse-engineer-marketing, revops,
sales-enablement, schema, seo-audit, signup, site-architecture, sms,
social, video.

Every skill above has exactly one registry entry
(`marketing-<id>`) in `MARKETING_SKILL_REGISTRY` with version,
description, triggers, context (product-marketing context read
first), input/output schemas, tools, permission scope,
applicability, eval criteria, approvals, and mapped owner
(HERMES / APEX / Creative Studio / Social Planner / NEXUS). The
shared foundation is `product-marketing`, which writes
`.agents/product-marketing.md` (positioning, audience, competitors,
voice); v2.0 renamed/consolidated skills (e.g. `page-cro` +
`form-cro` → `cro`) and the registry uses current names only.

### Catalogue reconciliation (requested categories vs actual)

| Requested category | Actual skills | Gaps / notes |
|---|---|---|
| Positioning, segmentation, research, competitor, strategy, launch, pricing, offer, growth | product-marketing, customer-research, competitor-profiling, competitors, reverse-engineer-marketing, marketing-plan, marketing-ideas, marketing-psychology, marketing-council, launch, pricing, offers, free-tools | No dedicated segmentation skill (inside product-marketing/customer-research); no dedicated growth-strategy skill (marketing-ideas/plan/loops) |
| Copy, content, SEO, programmatic, AI-search, ASO | copywriting, copy-editing, content-strategy, seo-audit, programmatic-seo, ai-seo, aso, schema, site-architecture, link-building, directory-submissions, social, video, image | Fully covered; actual exceeds request (schema, site-architecture, link-building, directory-submissions, social, video, image) |
| CRO, signup, forms, onboarding, checkout, paywall, A/B | cro, signup, onboarding, paywalls, popups, ab-testing | Forms merged into cro (v2.0); **checkout has no dedicated skill** (cro/paywalls partial only); popups is extra |
| Prospecting, sales enablement, lead magnets, referrals, partnerships, community, ads | prospecting, sales-enablement, lead-magnets, referrals, co-marketing, influencer-marketing, community-marketing, ads, ad-creative, cold-email, events, public-relations | Partnerships split across co-marketing + influencer-marketing; cold-email/events/PR extra; cold-email drafting-only in Trinity |
| Lifecycle email, churn, CRM, lead scoring, attribution, analytics, pipeline | emails, churn-prevention, revops, attribution, analytics, conversion-tracking, marketing-loops, sms | **CRM, lead scoring, and pipeline have no dedicated skills** — all subsumed by revops; conversion-tracking/loops/sms extra |

Machine-readable form: `CATALOGUE_RECONCILIATION` in
`upstreams.ts`. No outdated catalogue count is hardcoded anywhere;
`growthRegistryCounts()` derives every count from entries.

### Dependencies / network / filesystem / secrets (patterns)

- Dependencies: Markdown skills per the Agent Skills spec; optional
  per-skill `scripts/` (executable, unreviewed), `references/`,
  `assets/`; `tools/` guides/registry; `evals/`, `tests/`,
  validation shell scripts at root (not run).
- Network: skills are instructions, but several direct the agent to
  external marketing APIs, hosted MCP servers, and partner tools.
  Each connection is a separate credential/network decision.
- Filesystem: `.agents/product-marketing.md` shared context (legacy
  `.claude/` fallbacks, per-brand folders); skill folders under
  `skills/<name>/`.
- Secrets: none in the Markdown itself; the risk is instructional —
  guides may prompt for API keys/MCP credentials for ad, analytics,
  or CRM accounts. Prohibited here without explicit owner
  authorization and scope review. Skill instructions never grant
  unrestricted tool authority (`validatePermissionScope` rejects
  missing scopes, wildcards, secret access, and ungated side
  effects).

## 5. Registry, SBOM, notices, and controlled updates

- `GROWTH_CAPABILITY_REGISTRY` = Sapper concept entries +
  Sellbird surface entries + Marketing skill entries, each
  versioned (`GROWTH_REGISTRY_VERSION`), pinned to its upstream SHA,
  draft-only by default, owner-approval-gated for external actions,
  `outboundEnabled: false`.
- Permission scopes: explicit tool allowlists, no wildcards, no
  unrestricted shell, `secrets: "none"`, network/filesystem bounds,
  external side effects only at `approval_gated_write` level.
  `validateCapabilityEntry` enforces scope membership, Sapper
  exclusions, Sellbird license/outbound flags, mapped owners, and
  approval defaults for every entry (validated at build time).
- SBOM: `GROWTH_UPSTREAM_SBOM` (name, supplier, pinned version/SHA,
  license, download location, usage; `filesAnalyzed: false` —
  honest: no files were vendored or analyzed as components).
- Notices: `THIRD_PARTY_NOTICES` preserves MIT attribution for
  Sapper and Marketing Skills and AGPL + historical MIT attribution
  for Sellbird.
- Controlled updates: `validateGrowthUpstreamUpdate` requires a
  full 40-char SHA, a recorded review, a license recheck (licenses
  change — Sellbird MIT→AGPL at 0.4.0 is the proof), and explicit
  owner approval; `autoDeploy: true` is rejected outright.

## 6. Blockers / not done (honest)

- Sellbird license review is **pending** (`awaiting_license_review`):
  no reuse, linking, hosting, redistribution, or outbound decision
  until a recorded review (ideally counsel) decides. This audit is
  not legal advice.
- No skill is installed and no upstream code runs; registry entries
  are mappings. Coordinator/owner must wire selected capabilities
  into HERMES/APEX/Creative Studio/Social Planner/NEXUS execution
  paths if desired (outside this partition's exclusive files).
- Marketing `tools/` CLI/guide counts, `evals/` contents, and
  per-skill `references/`/`scripts/` inventories are UNVERIFIED
  (root structure verified; contents not enumerated from primary
  sources). A follow-up read-only enumeration at a pinned SHA can
  close this before any adoption.
- Sapper competition performance claims are upstream-reported and
  unverified; only the orchestration concepts are used.
- Checkout, CRM, lead-scoring, pipeline, segmentation, and forms
  have no dedicated upstream marketing skills (see reconciliation);
  Trinity must specify those itself if needed.
- Revenue baseline remains USD 0; nothing here publishes, sends,
  spends, or enables outbound.
