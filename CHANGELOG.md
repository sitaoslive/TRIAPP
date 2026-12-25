# Changelog

All notable changes are recorded here per release tag (see
docs/operations/RELEASE_AND_BRANCH_PROTECTION.md). No release has been
tagged yet; entries below are unreleased work on the remediation branch.

## Unreleased

- Emergency controls: owner-only mission pause/resume/cancel/recover
  (CAS transitions, halt-scoped resume, budget-hold release on cancel,
  recovery never auto-executes), supply-chain scan (lockfile integrity/
  registry provenance + npm audit high/critical gate in release:check;
  CI step owner-applied), consolidated negative test suite.

- Phase-3 partition C: concrete OmniRoute vision adapter (verified-free
  model only, paid fail-closed) with EXIF/XMP/text metadata stripping,
  PII-redacted notes, no-retention analysis contract, route-scoped photo
  body limit; FCM device-token registry (hash-only, sending
  uncommissioned) + Android login form/session meta/refresh/logout;
  strong PII filter + sanitized LEX summary boundary; HttpOnly session
  cookie + refresh rotation + logout revocation (web+Android); a11y/forms
  (login form semantics, labels/ids, focus-visible, reduced motion);
  docs-truth counts extended + generated certification; release-check
  dry-run automation; journey tests split by domain.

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
