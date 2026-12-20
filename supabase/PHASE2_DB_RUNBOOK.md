# PHASE2-DB Runbook — A-010 / A-017 / A-020

Status vocabulary (AGENTS rule 15): everything below is `implemented` +
`sandbox verified` on ephemeral PostgreSQL unless explicitly marked
`live verified`. Nothing here has been applied to Supabase live.

## Canonical schema (A-017 single source)

- **Source of truth:** `supabase/migrations/*.sql`, schema **`triapp`**
  (87 tables). New schema changes land as a new forward migration first.
- **Mirrors, not sources:** `apps/api/src/db/schema.ts` and
  `services/python-worker/src/triapp_worker/db.py` are SQLite test mirrors.
  They must be updated in the same change as any migration that adds a
  table/column (including `ALTER TABLE ... ADD COLUMN`).
- **Gate:** `node scripts/phase2-db-schema-check.mjs` enforces migration
  order/naming, exact table **and column** parity across SQL/TS/Python,
  RLS + policy coverage, zero `GRANT ... TO anon`, no permissive
  `USING(true)` in current migrations, non-destructive idempotent form
  for migrations from `20261220130000`, and the A-020 declarations below.
  `--strict` also fails on warnings (currently: `search_path` public
  fallback in app code — A-010 residual owned by the app batches; remove
  `,public` from `postgres.ts`/`db.py` once staging confirms no query
  relies on it, then enable `--strict`).
- Static checks are **not** RLS proof. Real proof is the ephemeral-PG
  verifier below. pg-mem/SQLite results must never be cited as RLS proof.

## A-010 legacy `public.*` duplication

Migrations `000001`/`000002` created 18 `public.*` tables; `000003`
recreated them as `triapp.*`. The public copies still exist wherever the
early migrations ran. Migration `20261220130000` isolates them without
dropping anything: RLS enabled with no policy, `ALL` revoked from
`PUBLIC`/`anon`/`authenticated`, legacy comment stamped. `triapp.*` is
the only readable copy for non-owner roles. The checker freezes the
duplication: any new `CREATE TABLE public.*` after `000002` fails.

### Owner reconciliation procedure (before any drop — destructive, needs
explicit owner approval per AGENTS rule 12)

1. Apply `20261220130000` to staging (procedure below); confirm app
   health with `DATABASE_SCHEMA=triapp`.
2. Inventory: `SELECT * FROM triapp.public_duplicate_inventory ORDER BY
   table_name;` (service_role/triapp_api only). `legacy_estimated_rows`
   is a planner estimate; for exact counts run per-table
   `SELECT count(*) FROM public.<table>` as owner during a quiet window.
3. For every mirror with rows: decide per table — data already in
   `triapp.*` (compare counts + max `created_at`/`updated_at`), data only
   in `public.*` (needs a reviewed, idempotent backfill migration with
   conflict rules), or disposable legacy.
4. Only after sign-off per table: a separate destructive migration
   `DROP TABLE public.<table>` (one PR, owner-approved, backup first via
   `npm run backup:verify` + Supabase PITR/backup confirmation).
5. After drops: remove `,public` from app `search_path`, enable checker
   `--strict`, update this runbook. A-010 closes only at step 5.

## RLS recursion fix (found by ephemeral PG, fixed in 20261220130000)

Before this migration, authenticated queries failed with `infinite
recursion detected in policy for relation "workspace_memberships"` —
every workspace policy subqueried `workspace_memberships`, whose policy
subqueried itself (fail-closed, but `authenticated` was unusable; legacy
`*_member_select` policies had the same defect and were OR-ed).
`20261220130000` installs `triapp.is_workspace_member()` (SECURITY
DEFINER, `search_path=''`) and one canonical policy set. Global tables
(`emergency_controls`, `feature_flags`, `mcp_servers`, `model_registry`,
`prepaid_wallets`) have RLS with no authenticated policy/grants —
server-side role only. `service_role` still bypasses RLS by Supabase
design: the API must keep enforcing workspace access in code and should
connect as the NOBYPASSRLS `triapp_api` role where possible (C-009).

## A-020 Edge / Realtime / Storage declaration

- **Storage:** implemented as fail-closed adapter
  (`apps/api/src/modules/integrations/storage-adapter.ts` +
  `BlockedStorageAdapter`). Without `SUPABASE_URL` +
  `SUPABASE_SERVICE_ROLE_KEY` every operation is an explicit blocked
  state; signed URLs come only from the provider. No bucket name is
  defined in code yet — the owner must provision a **private** bucket
  (name prefixed `triapp`, e.g. `triapp-private-assets`) before first
  use; migration `20261220130000` forces any `triapp%` bucket private.
  Live storage state is **not** verified.
- **Realtime:** declared **non-use**. No migration adds tables to the
  `supabase_realtime` publication (checker-enforced); the canonical
  event channel is the API's own SSE `GET /v1/events/stream`. The
  migration only `RAISE NOTICE`s current publication membership.
- **Edge Functions:** declared **non-use**. There is no
  `supabase/functions/` directory (checker reports if one appears);
  server logic runs in the API/worker on Render. Do not add Edge
  Functions without updating this declaration and the ownership ADR.

## Ephemeral PostgreSQL verification (sandbox proof)

`scripts/phase2-db-pg-verify.mjs` applies all migrations in order to a
throwaway database (Supabase stubs: `anon`/`authenticated`/`service_role`
roles + `auth.uid()` reading `request.jwt.claim.sub`), re-applies the
newest migration twice (idempotency), then asserts with real roles:
cross-workspace SELECT isolation, cross-workspace INSERT denied by RLS,
cross-workspace UPDATE 0 rows, own-workspace INSERT allowed, DELETE
denied (no grant), `anon` denied everywhere, legacy `public.*` denied,
global tables denied, inventory view correct and not readable by
`anon`/`authenticated`.

Safety rails: requires `PHASE2_DB_EPHEMERAL=1` + `PHASE2_DB_ADMIN_URL`,
database name must contain `ephemeral|test|sandbox`, refuses if schema
`triapp` already has tables. There is no default URL — it cannot point
at production by accident.

```bash
# Any throwaway Postgres works (local install, CI service, or a
# workspace-local embedded-postgres download). Example with a local PG:
createdb triapp_ephemeral
PHASE2_DB_EPHEMERAL=1 \
PHASE2_DB_ADMIN_URL=postgres://postgres@127.0.0.1:5432/triapp_ephemeral \
node scripts/phase2-db-pg-verify.mjs
dropdb triapp_ephemeral
```

Sandbox evidence (2026-12-20): PostgreSQL 19.0 (embedded-postgres
binaries in the workspace, run as `nobody`, data dir in `/tmp`, removed
after): **46/46 checks passed**, including re-applying
`20261220130000` twice. Before the fix the same harness reproduced the
RLS infinite-recursion failure (38/39, authenticated SELECT broken).

## Exact staging procedure (owner-authorized, not yet run)

Prerequisites: staging Supabase project (never production first),
`supabase` CLI linked to staging, DB backup/PITR confirmed, app deployed
with `DATABASE_SCHEMA=triapp`.

1. `node scripts/phase2-db-schema-check.mjs` — must pass (fix mirror
   drift first if it reports any).
2. Ephemeral proof against a throwaway DB (above) — must be 46/46
   (count grows with assertions; zero failures is the gate).
3. `supabase db push --dry-run` against staging; review that only
   pending migrations (incl. `20261220130000`) are listed.
4. `supabase db push` to staging. Watch for the `A-010:`/`A-020:`
   NOTICE lines; record the isolated-mirror count.
5. Smoke as `authenticated` (real staging user JWT via PostgREST or
   psql `SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','<uuid>',false)`):
   own-workspace `triapp.projects` SELECT returns rows; another
   workspace's rows are invisible; `public.workspaces` SELECT is denied;
   `SELECT * FROM triapp.public_duplicate_inventory` as service_role
   lists the mirrors with `anon_can_select=false`,
   `authenticated_can_select=false`.
6. App smoke: login, workspace list, project create/read on staging.
7. Only after staging passes: schedule production in a maintenance
   window with the same steps. Production application is a separate
   owner decision; this runbook does not authorize it.

Rollback: the migration is forward-only and non-destructive. To revert
behavior, restore grants/policies from migration `000024` definitions in
a new forward migration (note: that reintroduces the recursion defect);
there is no data rollback because no data is changed (except forcing
`triapp%` storage buckets private).

## CI proposal (do not edit `.github/workflows/ci.yml` from this batch)

Add a `db-verify` job alongside existing gates; the GitHub App currently
lacks `workflows` permission, so the owner/parent must land this YAML:

```yaml
  db-verify:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16
        env:
          POSTGRES_PASSWORD: ephemeral-only
        ports: ["5432:5432"]
        options: >-
          --health-cmd "pg_isready -U postgres"
          --health-interval 5s --health-timeout 5s --health-retries 10
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci
      - name: Static schema single-source check (A-010/A-017/A-020)
        run: node scripts/phase2-db-schema-check.mjs
      - name: Ephemeral PostgreSQL migration + RLS proof
        env:
          PGPASSWORD: ephemeral-only
          PHASE2_DB_EPHEMERAL: "1"
          PHASE2_DB_ADMIN_URL: postgres://postgres@127.0.0.1:5432/triapp_ephemeral  # password via PGPASSWORD above
        run: |
          psql -h 127.0.0.1 -U postgres -c "CREATE DATABASE triapp_ephemeral"
          node scripts/phase2-db-pg-verify.mjs
```

Notes: `psql` is preinstalled on GitHub-hosted runners. The verifier
creates the Supabase role/`auth.uid()` stubs itself. Keep this job
required for any PR touching `supabase/**`, `apps/api/src/db/**`, or
`services/python-worker/src/triapp_worker/db.py`.
