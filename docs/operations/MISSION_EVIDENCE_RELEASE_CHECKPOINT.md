# P0-02 mission evidence release checkpoint

## Implementation
- The existing mission engine now reads a completed, workspace-scoped NEXUS job receipt; its input must reference the mission and its result must contain the private asset ID and full SHA-256 checksum. It verifies actual stored bytes, byte count, version, producer lease identity, and the independent evaluator's policy.
- The existing `POST /v1/sentinel/inspect` accepts `{ workspaceId, targetType: "mission_output", targetId, jobId }` for mission outputs. The caller must be a workspace owner. Raw caller-supplied mission payloads are rejected. Existing internal pre-completion job scans and non-mission inspection payloads remain compatible.
- Completion revalidates persisted evidence and its latest inspection within the locked transaction, and records a single durable completion event. Historical unbound passes do not authorize completion.
- Migration `20261219000101_triapp_mission_artifact_binding.sql` is additive; apply before starting the updated API. SQLite development schemas also converge additively. No historical inspections are deleted.

## Verification and remaining gates
- Unit/HTTP/vertical-slice regression tests cover unbound pass, missing pass, workspace and mission mismatch, stale failing inspection, changed bytes/version, soft deletion, owner boundary and real job receipt integration. The isolated PostgreSQL smoke suite additionally exercises concurrent inspection and changed stored bytes.
- The evaluator verifies supported UTF-8 text/JSON for the existing deterministic integrity criteria. A pass does not independently establish the truth of claims inside the artifact, validate external payments or publishing, or certify binary/visual artifacts. Domain-specific evidence must remain separately verified. Existing worker authentication and provider commissioning gates are not replaced by this change.
- Older clients submitting raw mission payloads must switch to the completed job receipt shape; unsupported/missing receipts remain blocked rather than reporting success.
- Do not promote the release until the new CI run has passed and real deployment commissioning is complete.
