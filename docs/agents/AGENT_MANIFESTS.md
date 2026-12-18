# Canonical Core Agent Manifests (Prompt 02 Sections 34–35)

Authoritative runtime definitions live in `apps/api/src/modules/agents/agent-registry.ts` and are validated against `AgentManifestSchema` (`packages/contracts/src/domain.ts`).

| Agent ID | Role | Max Autonomy | Budget Limit | Max Exec (s) | Max Delegation Depth | Max Tool Calls | Canonical Responsibilities |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `agent-apex-omni` | `APEX` | 3 | 200¢ | 180 | 2 | 15 | Executive intent decomposition, project & mission planning |
| `agent-trinity-personal` | `TRINITY` | 2 | 100¢ | 120 | 1 | 10 | Private Personal HQ assistance (isolated from commercial/client workspaces) |
| `agent-nexus-orchestrator` | `NEXUS` | 3 | 500¢ | 300 | 2 | 25 | Deterministic durable job leasing, retries, heartbeats, outbox |
| `agent-sentinel-verifier` | `SENTINEL` | 2 | 100¢ | 180 | 0 | 15 | Independent verification, security inspection, critical-defect blocking |
| `agent-finance-governor` | `FINANCE` | 2 | 50¢ | 120 | 0 | 10 | Prepaid budget enforcement (USD \$5/day) & exact P&L reconciliation |
