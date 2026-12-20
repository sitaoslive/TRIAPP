# Independent Backup and Recovery Procedure

## 1. Purpose

GitHub (`sitaoslive/TRIAPP`, private) is the primary remote origin, **not** the sole backup. This repository includes an independent, zero-dependency backup mechanism using native `git bundle` archives with SHA-256 integrity manifests stored outside the repository working tree.

## 2. Creating and Verifying a Backup

Run from the repository root:

```bash
npm run backup:verify
```

This executes `scripts/backup-repo.mjs`, which:
1. Creates a full `git bundle create <backup-dir>/triapp-<timestamp>-<shortsha>.bundle --all` snapshot containing all refs and history.
2. Runs `git bundle verify <bundle-path>` against the repository to prove the archive is intact and self-contained.
3. Computes and writes a `.sha256` checksum file alongside the bundle.
4. Stores backups in `../TRIAPP-backups/` by default (or the path in `TRIAPP_BACKUP_DIR`), strictly outside the Git working tree so backups are never accidentally committed or lost if the working tree is damaged.

## 3. Recovery Procedure

To restore the repository completely from an offline bundle without GitHub access:

```bash
sha256sum -c triapp-<timestamp>-<shortsha>.bundle.sha256
git clone triapp-<timestamp>-<shortsha>.bundle TRIAPP-restored
cd TRIAPP-restored
git log -n 5
```

## 4. Cadence

- Run `npm run backup:verify` after every verified phase/work-package milestone commit.
- Periodically copy `TRIAPP-backups/` to independent encrypted offline/cloud storage owned by the operator.

## 5. Database Backup & Restore (D-010)

```bash
# Dry-run (validates config + pg_dump presence, takes no dump):
DATABASE_URL=... node scripts/backup-db.mjs --dry-run
# Real dump (custom format) + .sha256 sidecar into ../TRIAPP-backups/:
DATABASE_URL=... npm run backup:db
# Verify a dump against its sidecar (fail-closed on mismatch/missing):
node scripts/backup-db.mjs --verify ../TRIAPP-backups/triapp-db-<stamp>.dump
# Restore dry-run (checksum + pg_restore --list; restores nothing):
node scripts/restore-db.mjs ../TRIAPP-backups/triapp-db-<stamp>.dump
# Real restore — owner-run, STAGING FIRST, explicit confirmation required:
TRIAPP_RESTORE_CONFIRM=RESTORE DATABASE_URL=<staging> \
  node scripts/restore-db.mjs ../TRIAPP-backups/triapp-db-<stamp>.dump --execute
```

Fail-closed rules: no `DATABASE_URL`, no `pg_dump`/`pg_restore`, missing or
mismatched checksum, or missing confirmation => exit 1, nothing written.
The connection URL is never printed.

Ephemeral dump/restore drill (D-010): `scripts/db-restore-drill.mjs`
refuses non-ephemeral database names, dumps the source, restores into a
fresh target, and exact-count-verifies every triapp table with measured
dump/restore durations:

```bash
TRIAPP_DRILL_EPHEMERAL=1 \
TRIAPP_DRILL_SOURCE_URL=postgres://.../triapp_ephemeral \
TRIAPP_DRILL_TARGET_URL=postgres://.../triapp_drill_target \
npm run db:restore-drill
```

**Honest status:** scripts + dry-run/checksum paths are sandbox-verified;
the ephemeral drill result is recorded in the phase-3 partition report.
No live backup or staging restore drill has been executed, so RPO/RTO are
NOT yet demonstrated. Owner drill: take a backup, restore to staging, time
it, and record date/duration/RPO/RTO here. Supabase PITR, if enabled on the
plan, is a separate owner-verified setting — not claimed by this repo.
