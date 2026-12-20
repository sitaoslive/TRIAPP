# P0-05 — APEX durable advisory planning

## Bound workflow
- An authorized owner requests an advisory plan for an approved/running mission through POST /v1/missions/plan with workspaceId, missionId, language and a UUID requestId. The mission objective is read from the database, not accepted as a replacement from the requester. Reusing the same mission, language and request UUID returns the same NEXUS job.
- The existing bilingual Jarvis commercial-planning command uses the same worker handler and advisory artifact pipeline; no competing executor was introduced.
- NEXUS HTTP lease and heartbeat writes now require the configured internal service credential, not a workspace user token. Read-only heartbeat access remains workspace-scoped.
- Only the explicitly commissioned workspace may send context to the canonical model gateway. The worker must have a current lease and the gateway must confirm a zero-cost OmniRoute receipt. No paid fallback, publishing, trading or external execution is authorized.
- SENTINEL scans the exact advisory JSON; the full digest, private asset and inspection ID are recorded in the completed worker receipt. GET /v1/apex/plans revalidates the stored bytes, mission, receipt and latest passing inspection before returning the plan. Legacy completed plans without this new durable receipt fail closed.
- Web console uses bounded polling and allows manual refresh; Android exposes a session-scoped manual refresh. Owner-authenticated API callers may request mission-specific plans. The existing Jarvis command UI handles general commercial advisory requests.
- Advisory planning is not mission execution. An advisory job cannot satisfy the mission completion evidence gate. Execution of approved domain actions and reconciliation of provider-side outcomes remain distinct steps.

## Verification
- API regression covers owner/membership, duplicate requests, reserved planner job type, zero-cost provider, worker lease, persisted artifact verification, cross-workspace rejection, tamper rejection, and refusal to complete a mission from an advisory plan.
- Python worker tests validate receipt fields and rejection of an incorrect checksum. Frontend action registry and API client wire the verified read endpoint.
- Remote GitHub CI must confirm Android compilation and PostgreSQL runtime; no production provider invocation or deployment was performed. If a provider completes but artifact persistence fails, the admitted optimizer dispatch fails closed rather than automatically repeating an ambiguous call. An owner may commission a new planning request explicitly after reconciliation.
