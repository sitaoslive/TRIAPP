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
