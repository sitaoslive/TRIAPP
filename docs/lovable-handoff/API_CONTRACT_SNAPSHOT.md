# API Contract Snapshot — TRIAPP at main `23807a6`

Snapshot taken 2026-12-22 by inspecting route registrations read-only in
`apps/api/src/http/routes.ts` (plus health routes in
`apps/api/src/http/server.ts`). This is a **family-level snapshot, not a
generated OpenAPI document**. PR #41 (blueprint closure) carries the pending
OpenAPI/contract generation work — until it lands and is verified, treat
exact request/response schemas as **UNKNOWN** and read them from
`packages/contracts/` and the route handlers before wiring any screen.
Do not invent endpoints: if a route is not listed here or in source, it does
not exist for client purposes.

## Counts (verified by registration scan)

- `routes.ts`: **325 route registrations**, 297 unique paths, all under
  `/v1/*`. Methods: GET 107, POST 215, PATCH 2, DELETE 1.
- `server.ts`: 2 additional health routes, `GET /health/live` and
  `GET /health/ready` (ready returns 503 when not ready).
- Total HTTP surface at this SHA: **327 registrations**.

## Route families actually present

Family = first two path segments. Count = registrations in that family.

| Family | Count | Methods |
|---|---:|---|
| `/v1/revenue` | 46 | GET, POST |
| `/v1/acquisition` | 27 | GET, POST |
| `/v1/skill-factory` | 21 | GET, POST |
| `/v1/quant` | 20 | GET, POST |
| `/v1/wealth` | 19 | GET, PATCH, POST |
| `/v1/agent-manager` | 16 | GET, POST |
| `/v1/cinema` | 12 | POST |
| `/v1/intelligence` | 10 | GET, PATCH, POST |
| `/v1/hermes` | 8 | GET, POST |
| `/v1/integrity` | 8 | GET, POST |
| `/v1/showroom` | 8 | GET, POST |
| `/v1/ventures` | 8 | GET, POST |
| `/v1/memory` | 7 | GET, POST |
| `/v1/commerce` | 7 | GET, POST |
| `/v1/apex` | 6 | GET, POST |
| `/v1/learning` | 5 | GET, POST |
| `/v1/observability` | 5 | GET, POST |
| `/v1/voice` | 5 | POST |
| `/v1/auth` | 4 | GET, POST |
| `/v1/growth` | 4 | GET, POST |
| `/v1/nexus` | 4 | GET, POST |
| `/v1/platform` | 4 | GET, POST |
| `/v1/agentic-commerce` | 3 | GET, POST |
| `/v1/agents` | 3 | GET, POST |
| `/v1/approvals` | 3 | GET, POST |
| `/v1/assets` | 3 | GET, POST |
| `/v1/customers` | 3 | GET, POST |
| `/v1/devices` | 3 | DELETE, GET, POST |
| `/v1/funnels` | 3 | GET, POST |
| `/v1/ghl` | 3 | GET, POST |
| `/v1/inbox` | 3 | GET, POST |
| `/v1/model-gateway` | 3 | GET, POST |
| `/v1/protocol` | 3 | GET, POST |
| `/v1/attribution` | 1 | POST |
| `/v1/audit-logs` | 1 | GET |
| `/v1/budgets` | 1 | POST |
| `/v1/capabilities` | 1 | GET |
| `/v1/computer-control` | 1 | POST |
| `/v1/controls` | 1 | POST |
| `/v1/delegations` | 1 | POST |
| `/v1/events` | 1 | GET |
| `/v1/financial` | 1 | POST |
| `/v1/flags` | 2 | GET, POST |
| `/v1/integrations` | 1 | GET |
| `/v1/jarvis` | 1 | POST |
| `/v1/knowledge` | 1 | POST |
| `/v1/mcp` | 2 | GET, POST |
| `/v1/missions` | 2 | POST |
| `/v1/proactive` | 1 | POST |
| `/v1/projects` | 1 | POST |
| `/v1/render` | 1 | GET |
| `/v1/revenue-quant` | 1 | POST |
| `/v1/schedules` | 1 | GET |
| `/v1/search` | 1 | POST |
| `/v1/sentinel` | 2 | GET, POST |
| `/v1/skills` | 2 | POST |
| `/v1/software-factory` | 1 | POST |
| `/v1/teams` | 1 | GET |
| `/v1/webhooks` | 2 | POST |
| `/v1/workflows` | 1 | GET |
| `/v1/workspaces` | 2 | GET, POST |
| `/v1/youtube` | 2 | GET, POST |

Key entry points verified by name: `POST /v1/auth/login`,
`GET /v1/auth/session`, `POST /v1/auth/refresh`, `POST /v1/auth/logout`,
`GET|POST /v1/workspaces`, `GET|POST /v1/approvals`,
`POST /v1/approvals/decide`, `/v1/apex/{decision-cycle,decisions,delegate,briefing,briefing/model,lex-handoffs}`,
`/v1/voice/{sessions,utterance,interrupt-audio,cancel-operation,negotiate-mode}`.
All other exact paths: read from source at the pinned SHA; anything not
verified is UNKNOWN.

## Auth model

- The client is configured at **build time with a public API origin** only
  (staging origin for Lovable work). No service-role keys, provider keys, or
  database credentials ever ship in the client.
- **Owner session**: login issues a short-lived session (cookie/bearer per
  platform); refresh rotates; logout/revoke invalidates. Store session
  material only in platform secure storage (Keychain/Keystore or Expo
  SecureStore equivalent); clear cached data on logout.
- **Workspace discovery**: after login the client lists workspaces the owner
  is a member of (`GET /v1/workspaces`) and lets the owner pick — never ask
  the user to type a raw workspace ID. Workspace membership and role are
  enforced server-side on every request; switching to an unauthorized
  workspace must fail closed.
- CSRF/origin checks exist server-side (`403 CSRF_ORIGIN_REJECTED` in
  `server.ts`); a native client must send exactly the headers/origin the
  staging API is configured to accept — confirm against staging config,
  do not guess. Exact header contract: UNKNOWN until verified against a
  running staging API / PR #41 OpenAPI.

## Error semantics (from `apps/api/src/errors/app-error.ts` + `server.ts`)

Error envelope: `{ "error": { "code": "...", "message": "...",
"requestId": "...", "details": { } } }` (`details` optional).

| Status | Meaning in this API | Client behavior |
|---|---|---|
| 400 | `VALIDATION_ERROR` (schema/field validation) | Show field-level message; do not retry unchanged |
| 401 | `AUTHENTICATION_REQUIRED` / `AUTHENTICATION_INVALID` | Refresh once if a refresh token exists, else route to sign-in |
| 402 | Budget policy (`PREPAID_ONLY_VIOLATION`, `BUDGET_EXCEEDED`, `UNKNOWN_COST_BLOCKED`) | Show blocked-by-budget state; never offer to bypass |
| 403 | `AUTHORIZATION_DENIED` / `WORKSPACE_ACCESS_DENIED` / `CSRF_ORIGIN_REJECTED` | Policy/role denial; do not retry; surface reason |
| 404 | `NOT_FOUND` | Honest not-found/empty state |
| 409 | `CONFLICT` / `IDEMPOTENCY_CONFLICT`; also policy blocks (`APPROVAL_REQUIRED`, `EMERGENCY_HALT_ACTIVE`, `QUIET_HOURS_BLOCKED`, `RECIPIENT_SUPPRESSED`, `TRANSPORT_UNCONFIGURED`, `TOOL_NOT_REGISTERED`) default to 409 | Refresh state, show conflict/approval/halt state; a replayed mutation with a different payload is rejected |
| 422 | Used by specific handlers when an operation completes as not-completed/not-certified (envelope status ≠ completed, QA not passed) | Show the returned envelope's reasons; treat as a business result, not a transport failure |
| 429 | Rate limited (server rate-limit guard; provider adapters also surface 429) | Back off; show retry-after if provided |
| 500 | `INTERNAL_ERROR` (normalized unknown errors) | Generic failure state with requestId for support |
| 503 | `DATABASE_ERROR` / `SERVICE_UNAVAILABLE` / rate-limit store unavailable / health not ready | Blocked/unavailable state; bounded retry with backoff |

Note the honest correction to blueprint §18's shorthand: validation is
**400** in this codebase, and 422 is a narrower business-result signal —
wire the client to the table above, not to generic REST assumptions.

## Idempotency and approvals

- Many mutating routes require a client-supplied `idempotencyKey`
  (non-empty string) in the JSON body — verified across revenue, hermes,
  missions, apex, and other handlers in `routes.ts`. Generate one durable
  key per user intent; reuse it on retry of the same intent; never reuse a
  key for a different payload (server rejects with 409
  `IDEMPOTENCY_CONFLICT`). Which routes require it: per-route, UNKNOWN until
  PR #41 OpenAPI — check the handler schema before wiring each action.
- Consequential actions go through **server-issued approvals**
  (`/v1/approvals`, `/v1/approvals/decide`) with immutable artifact/revision
  and max spend. The client renders the approval request and decision UI; it
  never self-approves, and a network success is not final business truth —
  always read back status.
- Emergency halt (`/v1/controls`, `EMERGENCY_HALT_ACTIVE`) blocks paid,
  communication, and provider pathways server-side; the client must reflect
  halt state immediately and disable affected actions.

## Versioning

Pin the client to an API SHA/version and re-run this snapshot diff on every
backend release. Refresh this file from source; never hand-edit counts.
