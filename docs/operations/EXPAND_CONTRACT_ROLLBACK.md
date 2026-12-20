# Expand/Contract Migrations & Rollback (D-011)

Migrations are forward-only. Rollback safety comes from backward-compatible
schema changes, not down-migrations.

## Rules (enforced by `node scripts/migration-guard.mjs`)

1. **Expand first**: add tables/columns (nullable or with defaults), new
   indexes, new policies. Old code must keep working against the new schema.
2. **Migrate/backfill** data in a separate, idempotent step.
3. **Contract later** (drop/rename/retype/set-not-null) only in a subsequent
   release, after the old code path is gone, annotated in the migration:
   `-- expand-contract: contract-approved <reason + rollback note>`.
   The guard fails CI on any unannotated destructive statement not in
   `scripts/migration-baseline.json` (currently empty: no destructive
   statements exist in the 25 migrations as of 2026-12-20).
4. `DROP POLICY IF EXISTS` + recreate is idempotent and allowed.
5. Feature-flag risky behavior so rollback is a flag flip, not a deploy.

## Rollback procedure (app)

1. Render: redeploy the previous known-good deploy (autoDeploy is off;
   deploys are owner-triggered). Because of expand-first, previous code runs
   against the newer schema.
2. Verify `/health/ready` 200 and error rate on `/metrics` for 10 minutes.
3. If the bad release included a contract step, schema rollback = restore
   from backup (docs/BACKUP_AND_RECOVERY.md) into staging, validate, then
   owner-approved cutover. Never hand-edit production schema under pressure.

## Per-class rollback (D-011, `npm run migrations:rollback-plan`)

The classifier labels every migration expand / policy / data / contract /
mixed and prints its rollback action. Migrations from 20261221 onward
must carry `-- expand-contract: expand|contract-approved` and
`-- rollback:` header annotations; `scripts/migration-guard.mjs` fails
CI without them and also rejects unannotated DROP VIEW/FUNCTION/INDEX/
CONSTRAINT and DELETE FROM. The A-010 public-mirror drop is the worked
contract example: `supabase/contract/20261221_public_duplicate_drop.sql.gated`
(owner session flag + zero-row re-verification, outside migrations/,
never auto-executed).

## Not yet done (honest status)

- No staging rollback drill has been executed/timed (needs owner staging).
  Record date, from/to versions and duration here when done.
