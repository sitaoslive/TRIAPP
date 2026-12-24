# Enterprise native (Stage 4)

Ports the isolated Stage 4 RC (`80dd670`, enterprise-core 42 tests +
stage4-native 13 tests) into TRIAPP's real `DatabaseClient`.

- `enterprise-native.ts` — requirements registry + computed dashboard,
  requirement→mission, persistent missions (idempotent create, leased
  claim with fencing, heartbeat/checkpoint, budget fail-closed, retry→
  dead-letter→resume, cancel), exact-action approvals (hash + expiry +
  single-use), inbox/outbox duplicate + uncertain-effect reconciliation,
  synthetic-excluded ledger, learning recall, scoped service identities,
  authenticated MUSE bridge `dispatch()`, Jarvis reads from persisted
  rows only, owner-session Jarvis read helper.
- PostgreSQL claim uses `SELECT ... FOR UPDATE SKIP LOCKED`; SQLite
  (tests) uses `BEGIN IMMEDIATE` serialization.
- HTTP: `POST /v1/enterprise/dispatch`, `POST /v1/enterprise/missions`,
  `GET /v1/enterprise/mission`, `GET /v1/enterprise/jarvis/*`
  (service-token bearer; bootstrap identity = `INTERNAL_WORKER_SECRET`,
  hashed at rest, never sent to the frontend), plus owner-session
  `GET /v1/jarvis/enterprise/today|missions`.
- Schema: `supabase/migrations/20261224120000_triapp_enterprise_native.sql`
  (additive `enterprise_*` tables; service also `ensureSchema()`s).
- Tests: `apps/api/test/enterprise-native.test.ts` (SQLite always;
  real PostgreSQL when `TEST_DATABASE_URL` points at an isolated test DB).

Honest limits: no staging deploy or production GO in this change;
revenue USD 0; product certification, GHL attachment readback and live
commercial lifecycle remain separate gates.
