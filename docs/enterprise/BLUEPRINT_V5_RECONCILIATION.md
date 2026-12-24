# Blueprint V5 reconciliation — Claude-powered, replaceable provider

Date: 2026-12-24. Production NO-GO. Revenue USD 0 verified.

Source blueprint: `TRIAPP-V5-Claude-Autonomous-Enterprise-Full-Blueprint_1_vshp.md`
(9,150 lines, sha256 `aa310627f12dc5a775b8b05a7170fb4d63ec1c2de5ddff204f0921759b7b5277`).
Blueprint baseline `73c15fd` (PR #101) is superseded; reconciled against
main `62b3d62` (PR #102). Open PR #103 (structure phase 2) is a separate
lane and is not duplicated here.

The blueprint is a target specification, not implementation. Its 4,112
logical paths are mapping requirements: no empty scaffolding, duplicate
queues/ledgers, or competing runtimes were created.

## Role contract (adopted)

MUSE chooses objectives. Claude is a replaceable reasoning/tool-use
provider. NEXUS owns durable execution. SENTINEL independently checks
acceptance. FINANCE owns budgets/ledger. HERMES learns from verified
results. JARVIS is authenticated owner communication. APEX challenges
strategy. Claude receives no unrestricted credentials and never executes
irreversible actions independently. Interactive subscriptions are not
assumed to support unattended API execution. Free-first, prepaid only,
no auto top-ups. Atomé, LEX and personal environments stay excluded.

## Disposition map (blueprint → native TRIAPP)

| Blueprint area | Native equivalent on main | Disposition |
|---|---|---|
| Model gateway / Claude adapter | `apps/api/src/modules/providers/model-gateway.ts`, `model-routing.ts`, `http-adapters.ts` (`ClaudeHttpAdapter`, OmniRoute, Neokens, OpenAI-compatible), `qwen4.ts` | Retain; Claude already a replaceable adapter, fail-closed verified catalog |
| Typed tool proposals + policy boundary | **Missing** — adapters invoked text only | **Implemented this phase**: `claude-contract.ts` |
| Tenant-scoped context + provenance | Partial (intelligence/context-compiler) | Implemented scoped builder in `claude-contract.ts`; wire into mission context next |
| Commissioning evidence | Partial (catalog verification states) | Implemented evidence classifier; live commissioning still owner/provider gated |
| Durable missions, leases, fencing, DLQ, approvals, ledger | `enterprise-native` (PR #93), missions/nexus/financial modules | Retain; no second queue |
| Management responsibilities / dynamic workflow | enterprise-core reference merged (PR #95), structure registries (PR #101/#102), agent packs (PR #103 open) | Retain; dedupe with structure lane |
| 123 specialist registry | PR #103 differentiated agent packs (open) | External lane; not duplicated |
| 147 skills | Manifest + permitted bodies merged (PR #98/#99); 126 license-hold manifest-only | Retain; no unlicensed bodies in public repo |
| Revenue factories (6 workflows) | revenue-engine/commerce/ventures modules; product certification still NO | Partial; templates only after certified lifecycle |
| JARVIS | Cinematic V6 merged (PR #100), staging live, Samsung acceptance pending | Partial |
| 45 upstream candidates | Register only | Verify license/pin/security before any adoption; none adopted here |

## Implemented this phase

`apps/api/src/modules/providers/claude-contract.ts` — pure, deterministic,
fail-closed policy boundary:

- `classifyCommissioning` — blocked/sandbox/commissioned from evidence only.
- `selectProvider` — free-first replaceable selection; a preferred paid
  Claude never overrides a verified-free route; uncommissioned providers
  are never selected.
- `validateToolProposal` — business scope, excluded businesses
  (Atomé/LEX/personal), tool allowlist, idempotency key, budget
  reservation vs remaining prepaid budget, approval ref required for
  irreversible tools, secret-like argument rejection.
- `parseToolProposals` — strict JSON parsing; malformed model output is
  rejected, never repaired into an action.
- `buildScopedContext` — tenant-scoped context with provenance, trust
  labels (retrieved content = untrusted data), token budget, drop counts.

Tests folded into existing `apps/api/test/model-gateway.test.ts`
(4 new cases; no new test file, docs-truth counts unchanged).

## Remaining phases (not claimed)

1. Wire `claude-contract` into NEXUS mission execution + tool registry
   receipts/readback; persist proposals/decisions as events.
2. Live Claude commissioning in sandbox: authorized API runtime, cost
   readback, failure/restart behavior, fallback proof. Owner gate:
   provider account + secret drawer entry (never chat/repo).
3. One genuine customer lifecycle (payment → entitlement → delivery →
   reconciliation). Blocked on product certification + GHL readback.
4. Specialist competence benchmarks (blind with/without skill).
5. 24h/72h/7d unattended certification; Contabo host-key verification.
6. Requirement-by-requirement disposition for all 4,112 logical paths
   (this phase maps areas, not every path).
