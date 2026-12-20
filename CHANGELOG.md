# Changelog

All notable changes are recorded here per release tag (see
docs/operations/RELEASE_AND_BRANCH_PROTECTION.md). No release has been
tagged yet; entries below are unreleased work on the remediation branch.

## Unreleased

- Phase-2 ops batch: observability (/metrics, access log, traceparent,
  alert hooks), env manifest single source of truth, parse-based Render
  validation, DB backup/restore dry-run + checksum, expand/contract
  migration guard, cron bounds, hot-query LIMITs, preflight artifact smoke.
- Phase-2 full: governed agent tools + unified model routing, approval
  binding/expiry/single-use, server-side verification, SSRF/injection
  defenses, RLS recursion fix verified on real ephemeral Postgres,
  executable workflow/schedule catalogs, 25-scenario sandbox E2E
  (23 automated, 2 blocked device/live), Android WorkManager/biometric/FCM
  fail-closed, deployment runbook. 65/88 findings closed in code+sandbox.
