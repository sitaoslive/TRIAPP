# Duplicate-module consolidation — equivalence map (2026-12-25)

Rule: similar names are not duplicates. A module is removed only after an
equivalence test proves the surviving module covers its behavior, routes,
tables and callers (Strategy C: security → consolidate → retire after
equivalence + owner confirm). No module was deleted in this layer.

| Pair | Canonical owner | Distinct responsibility kept |
|---|---|---|
| `agents` / `agent-fabric` / `agent-manager` | `agents` registry | fabric = execution substrate, manager = lifecycle; registry stays single identity source |
| `learning` / `learning-intelligence` | `learning` engine | intelligence = evidence levels, improvement, skill-factory packages (PR #125) |
| `revenue` / `revenue-engine` | `revenue-engine` | revenue = acquisition/profit engines consumed by apex/agents; engine = Layer-12 catalog/marketplaces |
| `company-brain` / `capability-brain` | `company-brain` | capability-brain = cards/GHL sandbox evidence, not memory |
| `commerce` / `commerce-readiness` | `commerce` ledger | readiness = sellable-gate checks only |

Enforcement: `apps/api/test/duplicate-module-consolidation.test.ts` asserts
CAPABILITIES.yaml module ids/paths are unique and every registered path
exists, so a future duplicate registration fails CI instead of silently
competing. Retirements require: caller grep = 0, route/table parity,
equivalence tests green, owner confirm.
