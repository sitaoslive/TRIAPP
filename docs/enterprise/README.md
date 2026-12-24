# Trinity Enterprise — Canonical Structure

One authoritative repository: `sitaoslive/TRIAPP`. One governed execution
architecture. No duplicate agents, orchestration engines, or management layers.

Production: **NO-GO** until independently certified and explicitly authorized.
Verified revenue baseline: **USD 0** until settled transactions prove otherwise.

## Where things live

| Area | Canonical location | Notes |
|---|---|---|
| API / NEXUS / enterprise routes | `apps/api/` | Native TypeScript; enterprise registry, missions, approvals, Jarvis reads |
| Web / Jarvis PWA | `apps/web/`, Jarvis routes in API | Premium funnel design is source of truth; no mock metrics |
| Android | `apps/android/` | Physical Samsung acceptance required; PWA is preferred front app |
| Shared contracts | `packages/contracts/` | Schemas and isolation tests |
| Architecture & ops docs | `docs/` | `ARCHITECTURE.md`, backup/recovery, dated evidence |
| Enterprise intelligence | `docs/enterprise/` | This index, structure map, skills manifests |
| Enhanced skills (permitted) | `docs/enterprise/skills-enhanced/` | License-permitted bodies only; others manifest-only |
| Business lanes | `businesses/` (PR #97, pending) | Isolated configs; paused lanes stay dormant |
| Reference implementations | enterprise-core (merged PR #95) | Behavioral oracle / regression fixtures, not a second runtime |

## Control hierarchy

Owner (Dani) → MUSE executive intelligence → NEXUS sole execution authority →
specialist workers. SENTINEL independent veto. FINANCE budget/reconciliation.
HERMES / Business Brain persistent intelligence. JARVIS owner interface.
APEX external oversight. Agent Fabric must not become a parallel authority.

## Hard gates (never automated away)

- Identity/KYC/bank/tax, passwords/2FA: owner only.
- Spend beyond USD 5/day prepaid cap, paid plans, ads: explicit approval.
- Publishing: exact approved batch only. Outbound: consent + suppression.
- Stripe live switch, production deploy/GO: explicit approval.
- Personal, LEX, and Atomé data never enter Trinity business systems or this
  public repository. No secrets, customer records, or confidential assets here.
- Merge only when CI is green on the exact head; merge is not deployment.

## Lane ownership (dedupe)

- Jarvis V6 / design: merged PR #100 (`9bd3b3c`); further Jarvis work stacks on main.
- Businesses configs: PR #97 owned by its lane; do not duplicate `businesses/`.
- Skills/agents: PR #98/#99 merged; 126 license-hold skills stay manifest-only.
- Stale PRs (#50/#46/#45/#42/#35/#33/#15/#12, dependabot): semantic review
  before any merge; never merge stale bases blindly.

See `STRUCTURE.md` for the full map, evidence rules, and remaining gates.
