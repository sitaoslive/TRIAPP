# Upstream Parity Audit — Blueprint §8 Gap-Fill (2026-12-22, Layer 7)

Read-only audit of the blueprint §8 candidates that were not yet pinned
or audited in this repo. Base: main `372f407`. Branch:
`trinity-omni/auto-upstream-audits-20261222`.

**Method.** Each candidate was identified via web/GitHub search, then
pinned read-only through the GitHub API (`list_commits` HEAD,
`get_file_contents` for LICENSE/LICENCE.md and the root tree; README
and description via GitHub/search index). Nothing was cloned into the
working tree, installed, executed, or vendored; no installer
(`curl | bash`, `npx … init`, plugin marketplace) was run; no
credentials were entered anywhere. Upstream agent instructions
(SKILL.md, AGENTS.md, CLAUDE.md, plugin manifests) are untrusted
content and were not followed. Where identity could not be
established confidently, the record is **UNKNOWN** — no repo, license,
or commit was invented.

**Not redone.** ReverseBusiness `dfd7d81` MIT, AltoRank `6cf37f1`
AGPL-3.0-only, ACA skills `e505001` MIT + platform `c14cbc1`
FSL-1.1-ALv2, Sellbird `b9787e4` AGPL, Sapper `d6641ea` MIT,
Carm1ne6 `0338f66` MIT, Marketing Skills `90606af` MIT remain in
their existing registries/audits. Signed owner decisions stand:
AltoRank/Sellbird `approved_independent`, ACA subscriber/FSL-internal,
counsel review pending. This layer changes none of them.

Machine-readable registry + validators:
`apps/api/src/modules/governance/upstream-parity.ts`, asserted by
`apps/api/test/growth-upstreams.test.ts (parity describe block)`. No adapter is enabled,
outbound stays disabled, production remains **NO-GO**, live-verified
**0%**, real revenue **USD 0**.

## Per-candidate table

| Candidate | Canonical repo | Pinned HEAD (2026-12-22 audit) | License (at pin) | TRIAPP owner | Disposition |
|---|---|---|---|---|---|
| Nous Hermes upstream | NousResearch/hermes-agent | `8868ca718caa` (2026-12-22) | MIT + third-party credential/fork notice | modules/hermes, modules/agents | independent_reimplementation (exists) |
| Ruflo | ruvnet/ruflo | `497369ce8b09` (2026-12-22) | MIT | modules/nexus, modules/agents | concept_only |
| Agency Agents | msitarzewski/agency-agents | `b279797b8f44` (2026-12-22) | MIT | modules/agents/agent-registry.ts | **adapter_candidate** |
| Agency Agents App | msitarzewski/agency-agents-app | `05ee5fb1dc67` (2026-12-14) | MIT | TRI / modules/agents | reject |
| OpenJarvis | open-jarvis/OpenJarvis | `7a012ddb75e1` (2026-12-22) | Apache-2.0 | modules/jarvis, modules/providers | concept_only |
| Vercel Skills / Find Skills | vercel-labs/skills (find-skills inside) | `248fea646fa7` (2026-12-22) | MIT | modules/skills (factory+registry) | **adapter_candidate** |
| Vercel agent-skills | vercel-labs/agent-skills | `18e8440f8e9e` (2026-12-11) | NOASSERTION (no root LICENSE; private package) | modules/skills | concept_only |
| Skills Hub | UNKNOWN — multiple unrelated same-name projects | — | UNKNOWN | modules/skills | unknown_identity |
| Seed Skill | Jakeschincariol/seed-skill | `fde88957238b` (2026-11-01) | MIT | modules/ventures, modules/financial | concept_only |
| Ponytail | DietrichGebert/ponytail | `c01848810e99` (2026-12-14) | MIT | AI Optimizer + engineering governance | concept_only |
| Agent Reach | Panniantong/Agent-Reach | `c42e01add0a4` (2026-12-22) | MIT | HERMES research (modules/tools, modules/knowledge) | **adapter_candidate** (registry pattern only) |
| OpenOutreach variants | eracle/OpenOutreach (OpenOutFind/Send = sibling packages, not separately pinned) | `fe956a7c2025` (2026-12-21) | Apache-2.0 (LICENCE.md) | modules/growth, modules/ventures/acquisition.ts | concept_only |
| UltraSales | UNKNOWN — no canonical repo/product found | — | UNKNOWN | modules/growth | unknown_identity |
| Open Higgsfield (wide-trace) | wide-trace/open-higgsfield | `b16a0efe4d7e` (2026-09-17) | NOASSERTION (no LICENSE; private package) | modules/cinema | reject |
| Open Higgsfield (synvia-corp) | synvia-corp/Open-Higgsfield | `3a97b780d096` (2026-12-15) | MIT | modules/cinema | concept_only |
| Open Higgsfield (TechBeme) | TechBeme/open-higgsfield | `4444c7fcd9e7` (2026-12-20) | MIT | modules/cinema | concept_only |

Full SHAs, license notes, rationale, duplication risk, inspected
evidence and gates per record live in the registry module; the table
above is the summary. Counts: 16 records, 14 pinned, 2 UNKNOWN,
3 adapter candidates, 0 enabled.

## Evidence notes and license obligations

- **Hermes Agent** is actively developed (HEAD same day as audit) and
  MIT, but the LICENSE appends a fork notice: redistributions need
  their own Google Cloud OAuth credentials. TRIAPP's in-house Hermes
  is a separate implementation; no upstream code or self-improving
  skill loop is adopted. Useful concepts: SHA-pinned extension
  catalog, skill curator that archives on a clock.
- **Ruflo** (formerly Claude Flow) is MIT and TypeScript, but its
  value proposition is a parallel swarm/memory/federation runtime
  installed into a project. That duplicates NEXUS durable state.
  Vendor performance/guardrail claims were not verified and are not
  relied on.
- **Agency Agents / App**: personas are MIT prompt content of varying
  contributor quality; the app is a Tauri installer that writes into
  other tools' config dirs and auto-updates. Only reviewed role
  definitions are candidates; the installer is rejected (TRI is the
  owner interface).
- **OpenJarvis** is Apache-2.0 (Stanford). Local-first primitives and
  energy/cost-aware evaluation are the transferable concepts; the
  Python/Ollama runtime and one-line installers are not adopted, and
  Personal HQ isolation is preserved.
- **Vercel Skills**: the CLI/discovery format is MIT; find-skills is
  a skill inside `vercel-labs/skills`. The separate
  `vercel-labs/agent-skills` collection has **no root LICENSE** and a
  private package.json at the pin — skill text must not be copied
  until terms are clarified. skills.sh audit signals (Gen/Socket/
  Snyk) are third-party signals, not certification.
- **Skills Hub = UNKNOWN.** Search surfaced xiaojiongqian/skills-hub,
  Liang-HZ/skills-hub, iflytek/skillhub,
  agent-skills-hub/agent-skills-hub, orvgroup/agent-skills-hub and a
  skills-hub.ai mirror — no canonical identity follows from the
  blueprint name. Owner must name the exact repo.
- **Seed Skill** is MIT, single v1.0 commit at pin. Fundraising
  concepts only; investor outreach draft-only, outbound disabled,
  outputs labeled not legal/investment advice.
- **Ponytail** is MIT; its minimal-code ladder restates existing
  AGENTS.md rules. Plugin hooks execute JS every session and are not
  adopted. Author benchmark claims are not relied on. Author warns
  only the official repo/npm package are legitimate sources.
- **Agent Reach** is MIT. The transferable pattern is per-channel
  backend selection + health checks (`doctor`) + provenance. Its
  cookie/session reuse for login-gated platforms is rejected: no
  credential copying, no MFA/browser bypass, public/authorized
  sources only. Same-name PyPI package is a different project.
- **OpenOutreach** is Apache-2.0 per in-repo `LICENCE.md` at the pin
  (a third-party GPLv3 badge conflicts; the pinned file governs).
  Licensed-data credits are spend and need budget authorization;
  sending stays behind consent/suppression/outbound-disabled gates;
  GHL remains sole CRM authority.
- **UltraSales = UNKNOWN.** Searches returned no canonical
  repository or product matching the blueprint concept (nearest hits
  were unrelated products/repos). Own funnel experiments remain the
  path; nothing is asserted about an unidentified upstream.
- **Open Higgsfield identity is ambiguous** (40+ same-name repos;
  Higgsfield's own API console also uses the name; trademark
  cease-and-desist history reported). wide-trace variant: unlicensed
  and stalled — rejected. synvia-corp/TechBeme variants: MIT code,
  but provider entitlement, per-generation cost and output licensing
  are separate commercial terms; no provider key or spend is
  authorized by this audit. Creative Studio/Cinema/AI Optimizer stay
  canonical.

## Adapter design notes (top 3 candidates; none enabled)

### 1. Agency Agents → agent registry import (modules/agents)

- **Boundary:** offline, human-reviewed import of individual role
  definitions into `agent-registry.ts` entries: `{id, division, role,
  mission, deliverables, permissionScope, sourceRepo, sourceSha,
  license: "MIT", attribution}`. No runtime dependency, no installer,
  no bulk import.
- **Gates:** per-role human review; dedupe against existing registry
  and Marketing Skills catalogue; permission scope enforced
  (read_only / draft_only / approval_gated_write); sales/outbound
  personas default draft_only with outbound disabled.
- **Tests needed:** registry schema validation, duplicate-role
  rejection, scope enforcement, attribution presence, pin format.

### 2. Vercel Skills discovery format → skill factory (modules/skills)

- **Boundary:** metadata-only discovery records in `skill-factory.ts`
  / `skill-registry.ts`: `{name, description, sourceRepo, pinnedSha,
  license, rightsRecord, permissionDeclaration, auditSignals,
  certificationState}`. Discovery never installs or executes remote
  code; `npx skills add` is not run by TRIAPP.
- **Gates:** pin + rights audit → schema/permission declaration →
  static/isolated review → adversarial tests → human certification →
  registry version → shadow eval → rollback/deprecate (blueprint
  §7.3 factory). NOASSERTION sources (e.g. agent-skills collection)
  cannot be copied, only referenced.
- **Tests needed:** unpinned/NOASSERTION rejection, certification
  state machine (agents cannot self-certify), no-exec invariant.

### 3. Agent Reach channel-health pattern → tool gateway (modules/tools)

- **Boundary:** a channel registry inside `tool-gateway.ts`:
  `{channel, sourceType, accessBasis: "public"|"authorized_api",
  provenance, healthState, lastCheckedAt, rightsNote}`. Read-only
  research routing only; no posting/messaging; no cookie/session
  reuse ever.
- **Gates:** per-channel terms/rights review; ethical collection
  (robots/terms, rate limits); fresh provenance on every result;
  credential channels require the commissioning flow, never browser
  session copying.
- **Tests needed:** login-gated/cookie channels rejected by schema,
  provenance required, health-state transitions, rate-limit caps.

## What this layer does not claim

No upstream was executed, so no upstream capability, benchmark, or
revenue claim is verified. Adapter candidates are designs, not
integrations. Production **NO-GO**, live-verified **0%**, revenue
**USD 0**. Next owner decisions: identify Skills Hub / UltraSales
canonical sources if they matter; approve or decline the three
adapter designs above; counsel review remains pending for the
previously signed license decisions.
