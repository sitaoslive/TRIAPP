# TRIAPP — TRINITY REBIRTH

Greenfield, fail-closed, evidence-verified backend and domain foundation for **TRINITY REBIRTH**.

**Status (measured 2026-12-22, blueprint branch reconciled with main
`372f407`):** sandbox-verified foundation — 326 HTTP routes, 119 DB tables in
source (not live DB size), 29 migrations, 108 TS test files, 24 Android
tracked files. Production is **NO-GO**
(`autoDeploy: false`), verified revenue **USD 0**; live commissioning,
Android build on main and physical-device acceptance remain blocked. See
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
npm run typecheck
npm run test
npm run build
npm run backup:verify
```
