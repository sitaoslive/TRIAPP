# Canonical Schedule Registry (Prompt 02 Section 24)

One scheduling authority owns each operation to prevent duplicate commercial side effects.

| Schedule ID | Execution Owner | Trigger / Scope | Time Zone | Idempotency Strategy | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `SCH-NEXUS-WORKER-TICK` | `NEXUS` (`services/python-worker`) | Bounded job lease & execution per workspace (`POST /v1/nexus/tick`) | UTC | `(workspace_id, idempotency_key)` + `FOR UPDATE SKIP LOCKED` lease | `ACTIVE_LOCAL` |
| `SCH-NEXUS-OUTBOX-DRAIN` | `NEXUS` (`services/python-worker`) | Bounded event outbox delivery (`POST /v1/outbox/drain`) | UTC | `event_id` primary key + exponential backoff + `dead_letter` | `ACTIVE_LOCAL` |
| `SCH-N8N-EXTERNAL-SYNC` | `n8n` | Approved external integration workflows | UTC | Signed webhook `external_event_id` deduplication in `webhook_receipts` | `BLOCKED_EXTERNAL` |
| `SCH-GHL-NATIVE-CRM` | `GHL` | Designated native commercial follow-up automations | Account TZ | GHL contact + workflow enrollment guard | `BLOCKED_EXTERNAL` |
| `SCH-HERMES-REASONING` | `Hermes` | Bounded reasoning turns inside assigned NEXUS sessions | UTC | Session + `idempotency_key` + Financial Governor `reservation_id` | `ACTIVE_LOCAL` |
