# TRIAPP — TRINITY REBIRTH

Greenfield, fail-closed, evidence-verified backend and domain foundation for **TRINITY REBIRTH**.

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
