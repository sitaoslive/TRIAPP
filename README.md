# TRIAPP — TRINITY REBIRTH

Greenfield, fail-closed, evidence-verified backend and domain foundation for **TRINITY REBIRTH**.

**Status (base main `c123226`, 2026-12-25):** sandbox/staging-verified
foundation. Current generated counts live in
[docs/operations/COUNTS.generated.json](./docs/operations/COUNTS.generated.json)
(routes, tables, migrations, tests, env variables); do not copy counts into
prose. Core routes are inventoried in `docs/contracts/route-manifest.json`,
direct server paths in `docs/contracts/server-surface.json`, and the mobile
contract is drift-checked against the manifest. Production is **NO-GO**
(`autoDeploy: false`), verified revenue **USD 0**; live commissioning,
Android physical-device acceptance, branch protection/tag and owner GO remain
blocked. See
[docs/REQUIREMENTS_TRACEABILITY_MATRIX.md](./docs/REQUIREMENTS_TRACEABILITY_MATRIX.md)
and [docs/RELEASE_DECISION_RECORD.md](./docs/RELEASE_DECISION_RECORD.md).

## Authoritative Documentation

- [AGENTS.md](./AGENTS.md) — Project constitution and non-negotiable engineering invariants
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — Canonical architecture and work-package sequence
- [docs/INFRASTRUCTURE_PRESERVATION_INVENTORY.md](./docs/INFRASTRUCTURE_PRESERVATION_INVENTORY.md) — Read-only Phase 0 infrastructure audit
- [docs/REQUIREMENTS_TRACEABILITY_MATRIX.md](./docs/REQUIREMENTS_TRACEABILITY_MATRIX.md) — Requirements traceability matrix
- [docs/CAPABILITY_REGISTRY.md](./docs/CAPABILITY_REGISTRY.md) — Truthful capability registry
- [docs/THREAT_MODEL.md](./docs/THREAT_MODEL.md) — Initial STRIDE threat model
- [docs/IMPLEMENTATION_LEDGER.md](./docs/IMPLEMENTATION_LEDGER.md) — Append-only verification ledger
- [docs/BACKUP_AND_RECOVERY.md](./docs/BACKUP_AND_RECOVERY.md) — Independent Git bundle backup & recovery

## Verification Commands

```bash
npm ci
npm run build
npm run typecheck
npm run test
npm run verify:organization
npm run backup:verify
```
